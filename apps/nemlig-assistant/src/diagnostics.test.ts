import assert from "node:assert/strict";
import test from "node:test";
import { readServedDiagnostics } from "./diagnostics.js";
import {
  VIEWER_ASSET_ORIGIN,
  VIEWER_MANIFEST_PATH,
} from "./viewer-asset-contract.js";

test("served diagnostics request only public identity fields without host context", async () => {
  const backendRevision = "a".repeat(40);
  const viewerBuild = "b".repeat(64);
  const paths: string[] = [];
  const result = await readServedDiagnostics(async (input, options) => {
    const url = new URL(String(input));
    assert.equal(url.origin, VIEWER_ASSET_ORIGIN);
    paths.push(url.pathname);
    assert.equal(options?.credentials, "omit");
    assert.equal(options?.redirect, "error");
    assert.equal(options?.cache, "no-store");
    return Response.json({
      revision: backendRevision,
      build: viewerBuild,
      private: "excluded",
    });
  });
  assert.deepEqual(paths.sort(), ["/revision", VIEWER_MANIFEST_PATH].sort());
  assert.deepEqual(result, { backendRevision, viewerBuild });
});

test("served diagnostics preserve independent results and discard arbitrary or oversized fields", async () => {
  const backendRevision = "a".repeat(40);
  for (const manifest of [
    () => Response.json({ build: "private" }),
    () =>
      new Response(
        " ".repeat(17000) + JSON.stringify({ build: "b".repeat(64) }),
      ),
    () => new Response(null, { status: 503 }),
    () => {
      throw Error("private");
    },
  ]) {
    const result = await readServedDiagnostics(async (input) =>
      new URL(String(input)).pathname === "/revision"
        ? Response.json({ revision: backendRevision })
        : manifest(),
    );
    assert.deepEqual(result, { backendRevision, viewerBuild: null });
  }
});
