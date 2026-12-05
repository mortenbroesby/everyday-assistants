import assert from "node:assert/strict";
import test from "node:test";
import { viewerPhotoPath } from "./product-images.js";
import { serveCataloguePhoto } from "./photo-proxy.js";

const prefix = "/ui/nemlig/photos/";
const source = "https://product-images.nemlig.io/";
const file = "103368_2.webp";
const request = (path: string) =>
  new Request("https://viewer.example" + prefix + path);

test("only catalogue WebP filenames are eligible for the viewer origin", () => {
  for (const name of ["2301138.webp", file]) {
    assert.equal(viewerPhotoPath(source + name), prefix + name);
  }
  for (const url of [
    source + file + "?url=x",
    source + "logo.webp",
    "https://example.com/" + file,
  ]) {
    assert.equal(viewerPhotoPath(url), undefined);
  }
});

test("photo handler validates before cache, strips caller headers and reuses a cached gallery image", async () => {
  let upstreamCalls = 0;
  let cached: Response | undefined;
  const cache = {
    match: async () => cached?.clone(),
    put: async (_key: string, value: Response) => {
      cached = value;
    },
  };
  const fetchPhoto = async (url: string, init: RequestInit) => {
    upstreamCalls++;
    assert.equal(url, source + file);
    assert.equal(init.redirect, "manual");
    assert.equal(new Headers(init.headers).has("cookie"), false);
    return new Response(new Uint8Array([1, 2, 3]), {
      headers: { "content-type": "image/webp", "set-cookie": "private=value" },
    });
  };
  for (const path of ["logo.webp", file + "?a=1"]) {
    assert.equal(
      (await serveCataloguePhoto(request(path), cache, fetchPhoto)).status,
      404,
    );
  }
  const req = new Request(request(file), {
    headers: { cookie: "private=user" },
  });
  const first = await serveCataloguePhoto(req, cache, fetchPhoto);
  assert.equal(first.headers.has("set-cookie"), false);
  assert.deepEqual([...new Uint8Array(await first.arrayBuffer())], [1, 2, 3]);
  assert.equal((await serveCataloguePhoto(req, cache, fetchPhoto)).status, 200);
  assert.equal(upstreamCalls, 1);
});

test("failed, oversized and non-image replies are never cached as photos", async () => {
  for (const upstream of [
    new Response("redirect", {
      status: 302,
      headers: { location: "https://example.com" },
    }),
    new Response("html", { headers: { "content-type": "text/html" } }),
    new Response(new Uint8Array(2 * 1024 * 1024 + 1), {
      headers: { "content-type": "image/webp" },
    }),
  ]) {
    const cache = {
      match: async () => undefined,
      put: async () => assert.fail("unexpected cache write"),
    };
    const result = await serveCataloguePhoto(
      request(file),
      cache,
      async () => upstream,
    );
    assert.equal(result.status, 502);
  }
});
