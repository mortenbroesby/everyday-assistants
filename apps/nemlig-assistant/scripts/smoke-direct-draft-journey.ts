import assert from "node:assert/strict";
import type { FrameLocator, Locator, Page } from "playwright";

async function assertOnPhoneScreen(control: Locator) {
  await control.waitFor();
  const inside = await control.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const card = element.closest("main")!.getBoundingClientRect();
    const topElement = document.elementFromPoint(
      rect.x + rect.width / 2,
      rect.y + rect.height / 2,
    );
    return (
      rect.left >= 0 &&
      rect.right <= innerWidth &&
      rect.top >= Math.max(0, card.top) &&
      rect.bottom <= Math.min(innerHeight, card.bottom) &&
      element.contains(topElement)
    );
  });
  assert.equal(
    inside,
    true,
    (await control.textContent()) + " was clipped, offscreen or covered",
  );
}

async function assertStickyAction(frame: FrameLocator, action: Locator) {
  await assertOnPhoneScreen(action);
  const card = frame.getByRole("main");
  const distance = await card.evaluate((element) => {
    element.scrollTop = 320;
    return element.scrollTop;
  });
  assert.ok(
    distance > 100,
    "long draft must scroll to exercise the sticky action",
  );
  await assertOnPhoneScreen(action);
  await card.evaluate((element) => (element.scrollTop = 0));
}

export async function verifyDirectDraftJourney(
  page: Page,
  base: string,
  capture: (name: string) => Promise<void>,
) {
  const viewport = page.viewportSize()!;
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto(base + "/host-decision-first");
  const frame = page.frameLocator('iframe[title="viewer"]');
  await frame.getByRole("heading", { name: "Your grocery draft" }).waitFor();
  await assertOnPhoneScreen(
    frame.getByText("11 ready · 1 needs a choice", { exact: true }),
  );
  // Whole milk is the last product in the server's original 12-line order.
  const swap = frame.getByRole("button", {
    name: "Swap Whole milk",
    exact: true,
  });
  await assertOnPhoneScreen(swap);
  const initialAction = frame.getByRole("button", {
    name: /^Add 11 available items to Nemlig basket.*207\.90 kr/u,
  });
  await assertStickyAction(frame, initialAction);
  await capture("direct-draft-first-screen");

  const salmon = frame.locator('.product-action-row[data-product-id="100"]');
  await salmon
    .getByRole("button", { name: "Increase quantity of Salmon" })
    .click();
  await salmon.getByText("175.80 kr", { exact: true }).waitFor();
  const changedAction = frame.getByRole("button", {
    name: /^Add 12 available items to Nemlig basket.*295\.80 kr/u,
  });
  await changedAction.waitFor();
  await page.waitForFunction(
    () =>
      window.getReview().items.find((item) => item.product_id === 100)
        ?.quantity === 2,
  );

  await swap.click();
  const replace = frame.getByRole("button", {
    name: "Replace with Organic whole milk",
  });
  await replace.waitFor();
  await frame
    .getByRole("button", { name: "Replace with Semi-skimmed milk" })
    .waitFor();
  await capture("direct-draft-milk-alternatives");
  await replace.click();
  const finalAction = frame.getByRole("button", {
    name: /^Add 13 items to Nemlig basket.*309\.75 kr/u,
  });
  await assertOnPhoneScreen(finalAction);
  await capture("direct-draft-ready-to-submit");
  assert.equal(await page.evaluate(() => window.submissionAttempts), 0);
  assert.deepEqual(await page.evaluate(() => window.getSimulatedBasket()), []);
  await finalAction.click();
  await frame
    .getByRole("heading", {
      name: "Nemlig confirmed the addition",
      exact: true,
    })
    .waitFor();
  const evidence = await page.evaluate(() => ({
    attempts: window.submissionAttempts,
    submitted: window.calls
      .filter((call) => call.name === "submit_product_review")
      .map((call) => call.args),
    contents: window.getSimulatedBasket(),
    draft: window.getReview().draftId,
  }));
  assert.equal(evidence.attempts, 1);
  assert.equal(evidence.submitted.length, 1);
  assert.equal(evidence.submitted[0]!.draft_id, evidence.draft);
  const expected = Array.from({ length: 12 }, (_, i) => ({
    product_id: i === 11 ? 200 : 100 + i,
    quantity: i === 0 ? 2 : 1,
  }));
  assert.deepEqual(evidence.submitted[0]?.reviewed_list?.items, expected);
  assert.deepEqual(
    evidence.contents,
    expected,
    "simulated basket readback did not match the reviewed change",
  );
  await page.setViewportSize(viewport);
  console.log(
    "375px direct draft: exception visible, salmon doubled, milk replaced, sticky 13-unit total verified and simulated basket read back.",
  );
}
