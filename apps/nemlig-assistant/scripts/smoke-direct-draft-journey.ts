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

// These small text controls must remain legible on the composited card surface.
async function assertTextContrast(control: Locator) {
  const colors = await control.evaluate((element) => {
    const pixel = document.createElement("canvas").getContext("2d")!;
    pixel.fillStyle = "white";
    pixel.fillRect(0, 0, 1, 1);
    const layers: string[] = [];
    for (
      let ancestor: Element | null = element;
      ancestor;
      ancestor = ancestor.parentElement
    ) {
      layers.unshift(getComputedStyle(ancestor).backgroundColor);
    }
    for (const layer of layers) {
      pixel.fillStyle = layer;
      pixel.fillRect(0, 0, 1, 1);
    }
    const background = Array.from(pixel.getImageData(0, 0, 1, 1).data);
    pixel.fillStyle = getComputedStyle(element).color;
    pixel.fillRect(0, 0, 1, 1);
    return [background, Array.from(pixel.getImageData(0, 0, 1, 1).data)];
  });
  const luminances = colors.map((rgb) => {
    const linear = rgb.map((channel) => {
      const value = channel / 255;
      return value <= 0.04045
        ? value / 12.92
        : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * linear[0]! + 0.7152 * linear[1]! + 0.0722 * linear[2]!;
  });
  const ratio =
    (Math.max(...luminances) + 0.05) / (Math.min(...luminances) + 0.05);
  assert.ok(
    ratio >= 4.5,
    (await control.textContent()) + " contrast ratio is " + ratio,
  );
}

async function assertNarrowPhone(
  page: Page,
  frame: FrameLocator,
  control: Locator,
) {
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 320, height: size.height });
  try {
    await assertOnPhoneScreen(control);
    assert.ok(
      await frame
        .getByRole("main")
        .evaluate((main) => main.scrollWidth <= main.clientWidth),
    );
  } finally {
    await page.setViewportSize(size);
  }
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
  // Organic dairy milk is the last product in the server's original 12-line order.
  const swap = frame.getByRole("button", {
    name: "Swap Organic dairy milk",
    exact: true,
  });
  await assertOnPhoneScreen(swap);
  const edit = frame.getByRole("button", {
    name: "Edit Organic dairy milk",
    exact: true,
  });
  for (const control of [edit, swap]) {
    const bounds = await control.boundingBox();
    assert.deepEqual([bounds?.width, bounds?.height], [44, 44]);
    assert.equal(await control.innerText(), "");
    await control.locator('svg[aria-hidden="true"]').waitFor();
  }
  const milkPhoto = frame.getByRole("img", {
    name: "Organic dairy milk",
    exact: true,
  });
  await milkPhoto.waitFor();
  assert.ok(
    await milkPhoto.evaluate(async (node) => {
      const photo = node as HTMLImageElement;
      await photo.decode();
      return photo.naturalWidth > 0 && photo.getBoundingClientRect().width > 0;
    }),
  );
  const initialAction = frame.getByRole("button", {
    name: /^Add 11 available items to Nemlig basket.*207\.90 kr/u,
  });
  await assertNarrowPhone(page, frame, initialAction);
  await assertStickyAction(frame, initialAction);
  await capture("direct-draft-first-screen");

  const salmon = frame.locator('.product-action-row[data-product-id="100"]');
  const increase = salmon.getByRole("button", {
    name: "Increase quantity of Salmon",
  });
  await assertTextContrast(increase);
  await increase.click();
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
    name: "Replace with Organic oat drink",
  });
  await assertNarrowPhone(page, frame, replace);
  await assertOnPhoneScreen(replace);
  await assertTextContrast(replace);
  await assertOnPhoneScreen(
    frame.getByRole("button", { name: "Replace with Semi-skimmed milk" }),
  );
  const withoutPhoto = frame
    .locator(".product-comparison")
    .filter({ hasText: "Semi-skimmed milk" });
  await withoutPhoto
    .getByRole("img", { name: "Product illustration" })
    .waitFor();
  assert.equal(await withoutPhoto.locator("img[data-viewer-photo]").count(), 0);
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
