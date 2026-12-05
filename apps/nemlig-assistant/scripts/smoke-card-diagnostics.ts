import { readFile } from "node:fs/promises";
import { VIEWER_ASSET_ORIGIN } from "../src/viewer-asset-contract.js";
import assert from "node:assert/strict";
import { PRODUCT_VIEWER_RESOURCE_DOMAINS } from "../src/product-viewer.js";
import type { Browser } from "playwright";
import {
  VIEWER_MANIFEST_PATH,
  type ViewerGeneration,
} from "../src/viewer-assets.js";
import {
  installViewerAssetFixture,
  type ViewerAssetOverride,
} from "./viewer-asset-fixture.js";

export async function verifyCardDiagnostics(
  browser: Browser,
  base: string,
  host: string,
  generation: ViewerGeneration,
) {
  const context = await browser.newContext({
    viewport: { width: 375, height: 667 },
  });
  try {
    const revision = "a".repeat(40);
    const served = "b".repeat(64);
    const overrides = new Map<string, ViewerAssetOverride>();
    overrides.set("/revision", { body: JSON.stringify({ revision }) });
    const external = await installViewerAssetFixture(
      context,
      generation,
      overrides,
    );
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    await page.route(base + "/diagnostics", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: host.replace(
          "hostCapabilities:{}",
          'hostCapabilities:{sandbox:{csp:{resourceDomains:["https://product-images.nemlig.io"]}}}',
        ),
      }),
    );
    const applePath = "/ui/nemlig/photos/2301197.webp";
    await page.route(VIEWER_ASSET_ORIGIN + applePath, async (route) =>
      route.fulfill({
        contentType: "image/webp",
        body: await readFile(
          new URL("../dist/ui-static" + applePath, import.meta.url),
        ),
      }),
    );
    let imageSources = "https://www.nemlig.com " + VIEWER_ASSET_ORIGIN;
    await page.route(base + "/resource", async (route) => {
      const response = await route.fetch();
      await route.fulfill({
        response,
        // A mounted pre-theme shell still carries this unlayered tag rule.
        body: (await response.text()).replace(
          "</head>",
          "<style>button{font:inherit;min-height:44px;padding:8px 16px;border:0;border-radius:8px;background:#426744;color:#fff}</style></head>",
        ),
        headers: {
          ...response.headers(),
          "content-security-policy": "img-src " + imageSources,
        },
      });
    });
    await page.route(
      /^https:\/\/(?:www\.nemlig\.com|product-images\.nemlig\.io)\/.*\.png$/u,
      (route) => {
        const ok = imageSources === PRODUCT_VIEWER_RESOURCE_DOMAINS.join(" ");
        return route.fulfill({
          status: ok ? 200 : 404,
          contentType: "image/png",
          body: ok
            ? Buffer.from(
                "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==",
                "base64",
              )
            : "",
        });
      },
    );
    await page.goto(base + "/diagnostics");
    const frame = page.frameLocator("iframe");
    const menu = frame.getByRole("button", { name: "Shopping list options" });
    const button = frame.getByRole("menuitem", { name: "Copy diagnostics" });
    await frame
      .getByRole("group", { name: "Synthetic milk", exact: true })
      .waitFor();
    await frame
      .locator(
        'meta[name="nemlig-viewer-bundle"][content="' +
          generation.manifest.build +
          '"]',
      )
      .waitFor({ state: "attached" });
    const primary = frame.locator(
      '.draft-submit-bar button[data-variant="default"]',
    );
    const firstRow = frame.getByRole("group", {
      name: "Synthetic milk",
      exact: true,
    });
    await firstRow
      .locator('[data-viewer-component="product-summary"]')
      .press("Shift+F10");
    const outline = firstRow.getByRole("button", {
      name: "Find alternatives",
      exact: true,
    });
    const primaryFill = await primary.evaluate(
      (node) => getComputedStyle(node).backgroundColor,
    );
    const outlineFill = await outline.evaluate(
      (node) => getComputedStyle(node).backgroundColor,
    );
    assert.notEqual(
      primaryFill,
      "rgb(66, 103, 68)",
      "cached shell overrode the Lab primary button",
    );
    assert.notEqual(
      outlineFill,
      primaryFill,
      "cached shell erased the Lab button hierarchy",
    );
    await firstRow.locator(".product-inline-actions").press("Escape");
    await page.waitForFunction(() => {
      const photos = document
        .querySelector("iframe")
        ?.contentDocument?.querySelectorAll<HTMLImageElement>(
          ".product-action-row img",
        );
      return (
        photos?.length === 3 &&
        Array.from(photos).every((photo) => photo.complete)
      );
    });
    overrides.set(VIEWER_MANIFEST_PATH, {
      body: JSON.stringify({ build: served }),
    });
    assert.equal(await frame.getByText("Details", { exact: true }).count(), 0);
    assert.equal(await button.count(), 0);
    assert.equal(
      await frame
        .locator(
          ".product-action-row [data-photo-failed] img[data-viewer-photo]:visible",
        )
        .count(),
      0,
    );
    const illustrations = frame.locator(
      '.product-action-row [data-viewer-component="product-illustration"]:visible',
    );
    assert.equal(
      await frame
        .locator(
          '[data-photo-failed] [data-viewer-component="product-illustration"]:visible',
        )
        .count(),
      2,
    );
    assert.equal(
      await illustrations.count(),
      (await frame.locator(".product-action-row").count()) - 1,
    );
    await menu.click();
    await button.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: undefined,
      });
    });
    const rendered = await frame.locator(".product-action-row").count();
    const calls = await page.evaluate(() => window.calls.length);
    await button.click();
    await frame.getByText("Select and copy the diagnostics below.").waitFor();
    const report = frame.getByRole("textbox", { name: "Diagnostics report" });
    await report.and(frame.locator(":focus")).waitFor();
    assert.ok(
      await report.evaluate((field) => {
        if (!(field instanceof HTMLTextAreaElement)) {
          return false;
        }
        const bounds = field.getBoundingClientRect();
        return (
          Boolean(field.closest(".basket-menu-options")) &&
          bounds.top >= 0 &&
          bounds.bottom <= innerHeight &&
          field.selectionStart === 0 &&
          field.selectionEnd === field.value.length
        );
      }),
    );
    assert.equal(
      await report.inputValue(),
      [
        "Backend revision: " + revision,
        "Loaded viewer build: " + generation.manifest.build,
        "Currently served viewer build: " + served,
        "Viewer build match: no",
        `Rendered rows with photo URL: 3 of ${rendered}`,
        `Photos in rendered rows: 1 loaded, ${rendered - 3} missing, 1 failed, 1 blocked by CSP, 0 pending`,
        "Blocked request targeted the product photo CDN: yes",
        "Blocking image source list explicitly names the CDN origin: no",
        "Blocking policy fell back to default-src: no",
        "Host-reported resource domains explicitly name the CDN origin: yes",
      ].join("\n"),
    );
    overrides.set("/revision", {
      body: JSON.stringify({ revision: "invalid private text" }),
    });
    overrides.set(VIEWER_MANIFEST_PATH, {
      body: JSON.stringify({ build: "invalid private text" }),
    });
    await context.grantPermissions(["clipboard-read", "clipboard-write"], {
      origin: base,
    });
    await button.evaluate(() => Reflect.deleteProperty(navigator, "clipboard"));
    await button.click();
    await frame.getByText("Diagnostics copied.").waitFor();
    assert.equal(
      await report.evaluate(() => navigator.clipboard.readText()),
      await report.inputValue(),
    );
    assert.match(await report.inputValue(), /^Backend revision: unknown\n/u);
    assert.match(
      await report.inputValue(),
      /Currently served viewer build: unknown\n/u,
    );
    assert.match(await report.inputValue(), /Viewer build match: unknown\n/u);
    const duringCopy = await page.evaluate(
      (start) => window.calls.slice(start),
      calls,
    );
    const draft = await page.evaluate(() => window.getReview());
    assert.ok(
      duringCopy.every(
        ({ name, args }) =>
          name === "update_product_review" &&
          args.action?.kind === "show" &&
          args.draft_id === draft.draftId &&
          args.review_context_id === draft.reviewContextId,
      ),
    );

    imageSources = PRODUCT_VIEWER_RESOURCE_DOMAINS.join(" ");
    overrides.delete(VIEWER_MANIFEST_PATH);
    await page.reload();
    const storefrontPhoto = frame.locator(
      '.product-action-row img[src^="https://product-images.nemlig.io"]',
    );
    await storefrontPhoto.waitFor();
    assert.ok(
      await storefrontPhoto.evaluate(async (element) => {
        const photo = element as HTMLImageElement;
        await photo.decode();
        return photo.naturalWidth > 0;
      }),
    );
    assert.equal(await frame.getByText("Details", { exact: true }).count(), 0);
    assert.deepEqual(external, []);
    console.log(
      "Synthetic card diagnostics passed build comparison, photo outcomes, clipboard readback and manual copying.",
    );
  } finally {
    await context.close();
  }
}
