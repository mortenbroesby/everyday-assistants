export const MAX_PRODUCT_PHOTOS = 8;

export const IMAGE_ORIGINS = [
  "https://nemlig.com",
  "https://www.nemlig.com",
  "https://product-images.nemlig.io",
] as const;

/** Keep provider-hosted images safe for model-visible product output. */
export const safeNemligImageUrl = (value: unknown): string | undefined => {
  if (typeof value !== "string") {
    return undefined;
  }
  try {
    const url = new URL(value);
    return !url.username &&
      !url.password &&
      url.protocol === "https:" &&
      IMAGE_ORIGINS.includes(url.origin as (typeof IMAGE_ORIGINS)[number])
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
};

/** Canonical, distinct product photos in provider order, within the card's payload budget. */
export function safeProductImageUrls(values: readonly unknown[]): string[] {
  const urls = new Set<string>();
  for (const value of values) {
    const url = safeNemligImageUrl(value);
    if (url) {
      urls.add(url);
    }
    if (urls.size === MAX_PRODUCT_PHOTOS) {
      break;
    }
  }
  return [...urls];
}

export const CATALOGUE_PHOTO_ORIGIN = "https://product-images.nemlig.io";
export const VIEWER_PHOTO_PREFIX = "/ui/nemlig/photos/";
export const cataloguePhotoFilename = /^[1-9]\d{0,9}(?:_[1-9]\d?)?\.webp$/u;

export function viewerPhotoPath(image: string): string | undefined {
  const prefix = CATALOGUE_PHOTO_ORIGIN + "/";
  const filename = image.slice(prefix.length);
  if (image.startsWith(prefix) && cataloguePhotoFilename.test(filename)) {
    return VIEWER_PHOTO_PREFIX + filename;
  }
  return undefined;
}
