import { readBoundedBody } from "./bounded-response.js";
import {
  VIEWER_ASSET_ORIGIN,
  VIEWER_MANIFEST_LIMIT,
  VIEWER_MANIFEST_PATH,
} from "./viewer-asset-contract.js";

async function readIdentifier(
  fetcher: typeof fetch,
  path: string,
  field: string,
  pattern: RegExp,
): Promise<string | null> {
  try {
    const response = await fetcher(new URL(path, VIEWER_ASSET_ORIGIN), {
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return null;
    }
    const bytes = await readBoundedBody(response, VIEWER_MANIFEST_LIMIT);
    const identifier: unknown = JSON.parse(new TextDecoder().decode(bytes))?.[
      field
    ];
    return typeof identifier === "string" && pattern.test(identifier)
      ? identifier
      : null;
  } catch {
    return null;
  }
}

export async function readServedDiagnostics(
  fetcher: typeof fetch = globalThis.fetch,
) {
  const [backendRevision, viewerBuild] = await Promise.all([
    readIdentifier(fetcher, "/revision", "revision", /^[a-f0-9]{40}$/u),
    readIdentifier(fetcher, VIEWER_MANIFEST_PATH, "build", /^[a-f0-9]{64}$/u),
  ]);
  return { backendRevision, viewerBuild };
}
