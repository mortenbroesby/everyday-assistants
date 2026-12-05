import assert from "node:assert/strict";
import type { FrameLocator, Locator, Page } from "playwright";

async function assertOnPhoneScreen(control: Locator) {
  await control.waitFor();
  await (await control.elementHandle())!.waitForElementState("stable");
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
    ((await control.getAttribute("aria-label")) ??
      (await control.textContent())) + " was clipped, offscreen or covered",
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
    await control.scrollIntoViewIfNeeded();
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

async function swipe(
  page: Page,
  target: Locator,
  delta: number,
  checkTracking = false,
  deltaY = 0,
) {
  await target.scrollIntoViewIfNeeded();
  const bounds = await target.boundingBox();
  assert.ok(bounds);
  const x = bounds.x + bounds.width * (delta < 0 ? 0.75 : 0.25);
  const y = bounds.y + bounds.height / 2;
  const touch = await page.context().newCDPSession(page);
  try {
    await touch.send("Emulation.setTouchEmulationEnabled", { enabled: true });
    await touch.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x, y }],
    });
    for (const fraction of [0.25, 0.5, 0.75, 1]) {
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x: x + delta * fraction, y: y + deltaY * fraction }],
      });
      if (checkTracking) {
        const distance = Math.abs(delta * fraction);
        const expected: number =
          Math.sign(delta) * Math.max(0, distance - bounds.width * 0.2) * 0.65;
        await target.evaluate(
          () =>
            new Promise<void>((resolve) =>
              requestAnimationFrame(() =>
                requestAnimationFrame(() => resolve()),
              ),
            ),
        );
        const actual = await target.boundingBox();
        assert.ok(
          actual && Math.abs(actual.x - bounds.x - expected) < 1,
          `Expected ${expected}px offset after ${distance}px of travel, measured ${actual && actual.x - bounds.x}px`,
        );
      }
    }
    await touch.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
  } finally {
    await touch.send("Emulation.setTouchEmulationEnabled", { enabled: false });
    await touch.detach();
  }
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
  await assertOnPhoneScreen(
    frame.getByRole("heading", { name: "Your grocery draft" }),
  );
  assert.equal(await frame.locator(".intro").count(), 0);
  await page.evaluate(() => {
    window.frames[0]!.postMessage(
      {
        jsonrpc: "2.0",
        method: "ui/notifications/host-context-changed",
        params: { containerDimensions: { maxHeight: 1600 } },
      },
      location.origin,
    );
  });
  await page.waitForFunction(() => {
    const card = document
      .querySelector("iframe")
      ?.contentDocument?.querySelector("main");
    if (!card) {
      return false;
    }
    const height =
      34 *
      parseFloat(getComputedStyle(card.ownerDocument.documentElement).fontSize);
    return (
      card.clientHeight === height && window.reportedViewerHeight === height
    );
  });
  await page.evaluate(() => {
    const iframe = document.querySelector("iframe")!;
    iframe.contentWindow!.postMessage(
      {
        jsonrpc: "2.0",
        method: "ui/notifications/host-context-changed",
        params: { containerDimensions: { height: iframe.clientHeight } },
      },
      location.origin,
    );
  });
  await page.waitForFunction(() => {
    const iframe = document.querySelector("iframe")!;
    return (
      iframe.contentDocument?.querySelector("main")?.clientHeight ===
      Math.min(
        iframe.clientHeight,
        34 *
          parseFloat(
            getComputedStyle(iframe.contentDocument!.documentElement).fontSize,
          ),
      )
    );
  });
  // Organic dairy milk is the last product in the server's original 12-line order.
  const milkRow = frame.getByRole("group", {
    name: "Organic dairy milk",
    exact: true,
  });
  await assertOnPhoneScreen(
    milkRow.locator('[data-viewer-component="product-summary"]'),
  );
  assert.equal(
    await milkRow.getByRole("button").count(),
    1,
    "edit controls leaked onto the resting row",
  );
  const milkPhoto = frame.getByRole("img", {
    name: "Organic dairy milk",
    exact: true,
  });
  await milkPhoto.waitFor();
  assert.ok(
    await milkPhoto.evaluate(async (node) => {
      const photo = node as HTMLImageElement;
      await photo.decode();
      return (
        photo.naturalWidth > 0 &&
        photo.getBoundingClientRect().width > 0 &&
        getComputedStyle(photo).objectFit === "contain" &&
        getComputedStyle(photo.parentElement!).backgroundColor ===
          "rgb(255, 255, 255)"
      );
    }),
  );
  await milkRow
    .getByRole("button", { name: "Show details for Organic dairy milk" })
    .click();
  const detail = frame.getByRole("dialog");
  await detail.getByRole("tabpanel").getByText("Synthetic detail.").waitFor();
  const gallery = detail.getByRole("group", { name: "Product photos" });
  const firstDot = gallery.getByRole("button", { name: "Show photo 1 of 2" });
  const secondDot = gallery.getByRole("button", { name: "Show photo 2 of 2" });
  const photoBox = (await gallery.getByRole("img").first().boundingBox())!;
  const dotBox = (await firstDot.boundingBox())!;
  const nameBox = (await detail.locator("[data-product-name]").boundingBox())!;
  assert.ok(photoBox.y + photoBox.height <= dotBox.y + 1);
  assert.ok(dotBox.y + dotBox.height <= nameBox.y + 1);
  const previousPhoto = gallery.getByRole("button", { name: "Previous photo" });
  const nextPhoto = gallery.getByRole("button", { name: "Next photo" });
  const previousBox = (await previousPhoto.boundingBox())!;
  const nextBox = (await nextPhoto.boundingBox())!;
  for (const buttonBox of [previousBox, nextBox]) {
    assert.ok(buttonBox.width >= 44 && buttonBox.height >= 44);
    const centerY = buttonBox.y + buttonBox.height / 2;
    assert.ok(Math.abs(centerY - (photoBox.y + photoBox.height / 2)) <= 2);
  }
  assert.ok(previousBox.x < photoBox.x + photoBox.width / 2);
  assert.ok(nextBox.x > photoBox.x + photoBox.width / 2);
  assert.equal(await previousPhoto.isDisabled(), true);
  await gallery.getByText("Photo 1 of 2").waitFor();
  await nextPhoto.click();
  await gallery.getByText("Photo 2 of 2").waitFor();
  await secondDot.and(gallery.locator('[aria-current="true"]')).waitFor();
  assert.equal(await nextPhoto.isDisabled(), true);
  await previousPhoto.focus();
  await previousPhoto.press("Enter");
  await firstDot.and(gallery.locator('[aria-current="true"]')).waitFor();
  await secondDot.click();
  await gallery.locator('button[aria-current="true"]').and(secondDot).waitFor();
  await capture("expanded-product-gallery");
  await swipe(
    page,
    gallery.locator(".detail-photo-track"),
    photoBox.width * 0.6,
  );
  await firstDot.and(gallery.locator('[aria-current="true"]')).waitFor();
  await swipe(page, gallery.locator(".detail-photo-track"), 0, false, -95);
  await page.waitForFunction(() => {
    const scroller = document
      .querySelector("iframe")
      ?.contentDocument?.querySelector(".product-overlay-scroll");
    return scroller && scroller.scrollTop > 0;
  });
  assert.equal(await firstDot.getAttribute("aria-current"), "true");
  await detail.getByRole("button", { name: "Back to shopping list" }).click();
  const spacing = await milkRow.evaluate((row) => {
    const viewer = row.closest(".viewer");
    const photo = row.querySelector("img");
    const name = row.querySelector("strong");
    if (!viewer || !photo || !name) {
      throw new Error("Missing draft row layout");
    }
    const image = photo.getBoundingClientRect();
    const bounds = row.getBoundingClientRect();
    return {
      edgeInset: Math.round(bounds.left - viewer.getBoundingClientRect().left),
      topInset: Math.round(image.top - bounds.top),
      bottomInset: Math.round(bounds.bottom - image.bottom),
      widthShare: Math.round((100 * image.width) / bounds.width),
      radius: getComputedStyle(photo.parentElement!).borderRadius,
      photoInset: Math.round(image.left - row.getBoundingClientRect().left),
      nameGap: Math.round(name.getBoundingClientRect().left - image.right),
    };
  });
  assert.deepEqual(spacing, {
    edgeInset: 0,
    topInset: 0,
    bottomInset: 1,
    widthShare: 33,
    radius: "0px",
    photoInset: 0,
    nameGap: 12,
  });
  const initialAction = frame.getByRole("button", {
    name: /^Add 11 available items to Nemlig basket.*207\.90 kr/u,
  });
  await assertNarrowPhone(page, frame, initialAction);
  await frame.getByRole("main").evaluate((el) => {
    el.scrollTop = 0;
  });
  assert.ok(
    await initialAction.evaluate(
      (button) =>
        button.getBoundingClientRect().top >=
        button.closest("main")!.getBoundingClientRect().bottom,
    ),
    "The submit action must scroll offscreen above the end of a long draft",
  );
  await capture("direct-draft-first-screen");

  const salmon = frame.locator('.product-action-row[data-product-id="100"]');
  const restingHeight = await salmon.evaluate(
    (row) => row.getBoundingClientRect().height,
  );
  assert.ok(restingHeight >= 168);
  const summary = salmon.locator('[data-viewer-component="product-summary"]');
  await swipe(page, summary, -84, true);
  assert.equal(await salmon.locator(".product-inline-actions").count(), 0);
  await swipe(page, summary, -112);
  const tray = salmon.getByRole("group", { name: "Actions for Salmon" });
  await tray.waitFor();
  assert.equal(
    await salmon.evaluate((row) => row.getBoundingClientRect().height),
    restingHeight,
  );
  assert.ok(
    await tray.evaluate((panel) => panel.scrollHeight <= panel.clientHeight),
  );
  const toggle = tray.getByRole("button", { name: /^Quantity of Salmon/ });
  await tray.scrollIntoViewIfNeeded();
  await toggle.click({ trial: true });
  assert.equal(
    await tray.getByRole("button", { name: "Remove product" }).count(),
    0,
  );
  const toggleBounds = (await toggle.boundingBox())!;
  assert.equal(toggleBounds.width, 48);
  assert.equal(toggleBounds.height, 48);
  const left = toggleBounds.x;
  await toggle.click();
  const plus = tray.getByRole("button", {
    name: "Increase quantity of Salmon",
  });
  await plus.click({ trial: true });
  const minus = tray.getByRole("button", {
    name: "Decrease quantity of Salmon",
  });
  assert.equal((await minus.boundingBox())!.x, left);
  assert.equal(
    (await toggle.boundingBox())!.x,
    (left + (await plus.boundingBox())!.x) / 2,
  );
  const trash = tray.getByRole("button", { name: "Remove product" });
  assert.equal(
    await trash.evaluate((button) => getComputedStyle(button).borderTopWidth),
    "0px",
  );
  await plus.focus();
  await plus.press("Tab");
  assert.ok(
    await trash.evaluate(
      (button) =>
        button.matches(":focus-visible") &&
        getComputedStyle(button).boxShadow !== "none",
    ),
  );
  await tray.evaluate((panel) => panel.scrollIntoView({ block: "center" }));
  const actionGaps = await tray
    .locator(".product-action-controls")
    .evaluate((controls) => {
      const quantity = controls
        .querySelector(
          ".product-action-quantity > .quantity-options:first-child",
        )!
        .getBoundingClientRect();
      const swap = controls
        .querySelector('[aria-label="Find alternatives"]')!
        .getBoundingClientRect();
      const remove = controls
        .querySelector('[aria-label="Remove product"]')!
        .getBoundingClientRect();
      const bounds = controls.getBoundingClientRect();
      return {
        leftInset: Math.round(quantity.left - bounds.left),
        centerGap: Math.round(swap.left - remove.right),
        iconGap: Math.round(
          remove.left -
            controls
              .querySelector('[aria-label^="Increase quantity"]')!
              .getBoundingClientRect().right,
        ),
        rightInset: Math.round(bounds.right - swap.right),
      };
    });
  assert.equal(actionGaps.leftInset, 0);
  assert.ok(actionGaps.centerGap >= 8);
  assert.equal(actionGaps.iconGap, 8);
  assert.equal(actionGaps.rightInset, 0);
  for (const label of [
    "Close product actions",
    "Remove product",
    "Find alternatives",
    "Decrease quantity of Salmon",
    "Increase quantity of Salmon",
  ]) {
    const icon = tray.getByRole("button", { name: label, exact: true });
    if (await icon.isEnabled()) {
      await assertOnPhoneScreen(icon);
    }
    assert.equal(await icon.getAttribute("data-slot"), "button");
    assert.equal(await icon.getAttribute("data-size"), "icon");
    const size = await icon.evaluate((element) => {
      const style = getComputedStyle(element);
      return [style.width, style.height];
    });
    const expectedSize = label.includes("quantity") ? "48px" : "36px";
    assert.deepEqual(size, [expectedSize, expectedSize]);
    assert.equal((await icon.innerText()).trim(), "");
    await icon.locator('svg[aria-hidden="true"]').waitFor();
  }
  await capture("direct-draft-swipe-actions");
  await tray.getByRole("button", { name: "Close product actions" }).click();
  await summary.and(salmon.locator(":focus")).waitFor();
  await summary.press("Shift+F10");
  await tray.waitFor();
  await toggle.click();
  const increase = tray.getByRole("button", {
    name: "Increase quantity of Salmon",
  });
  await assertTextContrast(increase);
  const viewer = frame.locator("main.viewer");
  await toggle.scrollIntoViewIfNeeded();
  const scrollBefore = await viewer.evaluate((el) => el.scrollTop);
  await swipe(page, toggle, 0, false, -90);
  await page.waitForFunction((before) => {
    const scroller = document
      .querySelector("iframe")
      ?.contentDocument?.querySelector("main.viewer");
    return scroller && scroller.scrollTop > before;
  }, scrollBefore);
  assert.ok(await tray.isVisible());
  await page.evaluate(() => {
    window.holdQuantityResponse = true;
  });
  await increase.click();

  const changedAction = frame.getByRole("button", {
    name: /^Add 12 available items to Nemlig basket.*295\.80 kr/u,
  });
  await changedAction.waitFor();
  await page.waitForFunction(
    () =>
      window.getReview().items.find((item) => item.product_id === 100)
        ?.quantity === 2,
  );

  await page.waitForFunction(() => Boolean(window.releaseQuantityResponse));
  assert.equal(await increase.isDisabled(), true);
  await swipe(page, toggle, 112);
  await tray.waitFor({ state: "detached" });
  await page.evaluate(() => window.releaseQuantityResponse!());
  await frame.locator('main:not([aria-busy="true"])').waitFor();
  await summary.press("Shift+F10");
  await tray.waitFor();
  await swipe(page, tray, 84, true);
  assert.ok(await tray.isVisible());
  const alternatives = tray.getByRole("button", { name: "Find alternatives" });
  const control = (await alternatives.boundingBox())!;
  const toRightEdge = 375 - (control.x + control.width * 0.25) - 5;
  assert.ok(toRightEdge > 24 && toRightEdge < 88);
  await swipe(page, alternatives, toRightEdge);
  await tray.waitFor({ state: "detached" });
  await summary.and(salmon.locator(":focus")).waitFor();
  assert.equal(
    await page.evaluate(
      () =>
        window.calls.filter(({ args }) => args.action?.kind === "quantity")
          .length,
    ),
    1,
  );
  assert.equal(
    await page.evaluate(
      () =>
        window.calls.filter(({ args }) => args.action?.kind === "alternatives")
          .length,
    ),
    0,
  );
  await salmon.getByText("175.80 kr", { exact: true }).waitFor();
  assert.match(
    await salmon
      .locator('[data-viewer-component="product-quantity"]')
      .innerText(),
    /^2 ×$/u,
  );
  await milkRow.evaluate((row) => row.scrollIntoView({ block: "start" }));
  await milkRow
    .locator('[data-viewer-component="product-summary"]')
    .press("Shift+F10");
  await milkRow.getByRole("button", { name: "Find alternatives" }).click();
  const replace = frame.getByRole("button", {
    name: "Replace with Organic oat drink",
  });
  await assertNarrowPhone(page, frame, replace);
  await assertOnPhoneScreen(replace);
  await assertTextContrast(replace);
  const secondReplacement = frame.getByRole("button", {
    name: "Replace with Semi-skimmed milk",
  });
  await secondReplacement.scrollIntoViewIfNeeded();
  await assertOnPhoneScreen(secondReplacement);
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
  // The replacement remounts virtual rows. Scroll to the measured end as their
  // estimates settle, so the complete submit button is on screen.
  await finalAction.waitFor();
  await page.waitForFunction(() => {
    const doc = document.querySelector("iframe")?.contentDocument;
    const viewer = doc?.querySelector("main");
    const button = viewer?.querySelector(".draft-submit-bar button");
    if (!doc || !viewer || !button) {
      return false;
    }
    viewer.scrollTop = viewer.scrollHeight;
    const bounds = viewer.getBoundingClientRect();
    const rect = button.getBoundingClientRect();
    return (
      rect.top >= bounds.top &&
      rect.bottom <= bounds.bottom &&
      button.contains(
        doc.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2),
      )
    );
  });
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
    "375px direct draft: exception visible, salmon doubled, milk replaced, end-of-list 13-unit total verified and simulated basket read back.",
  );
}
