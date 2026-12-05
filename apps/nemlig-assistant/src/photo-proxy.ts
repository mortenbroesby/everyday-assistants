import {
  cataloguePhotoFilename,
  CATALOGUE_PHOTO_ORIGIN,
  VIEWER_PHOTO_PREFIX,
} from "./product-images.js";

const maxBytes = 2 * 1024 * 1024;
type PhotoCache = Pick<Cache, "match" | "put">;

async function readPhoto(response: Response) {
  if (
    response.headers.get("content-type")?.split(";")[0] !== "image/webp" ||
    Number(response.headers.get("content-length")) > maxBytes ||
    !response.body
  ) {
    await response.body?.cancel();
    return undefined;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) {
      break;
    }
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(new Uint8Array(value));
  }
  return size ? new Blob(chunks, { type: "image/webp" }) : undefined;
}

export async function serveCataloguePhoto(
  request: Request,
  cache: PhotoCache,
  fetchPhoto: (url: string, init: RequestInit) => Promise<Response> = fetch,
): Promise<Response> {
  const url = new URL(request.url);
  const filename = url.pathname.slice(VIEWER_PHOTO_PREFIX.length);
  if (request.method !== "GET") {
    return new Response(null, { status: 405, headers: { Allow: "GET" } });
  }
  if (url.search || !cataloguePhotoFilename.test(filename)) {
    return new Response(null, { status: 404 });
  }
  const cached = await cache.match(url.href);
  if (cached) {
    return cached;
  }
  try {
    const upstream = await fetchPhoto(CATALOGUE_PHOTO_ORIGIN + "/" + filename, {
      redirect: "manual",
      signal: AbortSignal.timeout(5000),
    });
    let response: Response;
    if (upstream.status === 404) {
      await upstream.body?.cancel();
      response = new Response(null, {
        status: 404,
        headers: { "cache-control": "public, max-age=60" },
      });
    } else {
      if (upstream.status !== 200) {
        await upstream.body?.cancel();
        return new Response(null, { status: 502 });
      }
      const photo = await readPhoto(upstream);
      if (!photo) {
        return new Response(null, { status: 502 });
      }
      response = new Response(photo, {
        headers: {
          "cache-control": "public, max-age=14400",
          "x-content-type-options": "nosniff",
        },
      });
    }
    try {
      await cache.put(url.href, response.clone());
    } catch {
      /* The photo is still usable if the edge cache is unavailable. */
    }
    return response;
  } catch {
    return new Response(null, { status: 502 });
  }
}
