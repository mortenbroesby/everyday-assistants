import assert from "node:assert/strict";
import test from "node:test";
import { checkSample, journeyFetch, journeyTarget } from "./journey-client.ts";
import { cleanupJourneyResources } from "./journey-local.mjs";
import { installJourneyIssuer } from "./journey-issuer.mjs";

const { AbortSignal, Response } = globalThis;
const local = {
  NEMLIG_JOURNEY_TOKEN: "test",
  NEMLIG_JOURNEY_ENDPOINT: "https://127.0.0.1:4000/mcp",
};

test("client sends tokens only to exact TLS loopback endpoints", async () => {
  for (const target of [
    "https://nemlig-mcp.broesby.dk/mcp",
    "https://another.invalid/mcp",
    "http://127.0.0.1:4000/mcp",
    "https://u@127.0.0.1:4000/mcp",
    "https://127.0.0.1:4000/mcp?q=1",
  ]) {
    assert.throws(() =>
      journeyTarget({ ...local, NEMLIG_JOURNEY_ENDPOINT: target }),
    );
  }
  const config = journeyTarget(local);
  const evidence = [];
  const send = journeyFetch(
    config,
    AbortSignal.timeout(2000),
    (e) => evidence.push(e),
    async (_url, init) => {
      assert.equal(init.headers.get("authorization"), "Bearer test");
      assert.equal(init.redirect, "error");
      return new Response("ok", {
        headers: {
          "server-timing": "auth;dur=11, private;desc=test",
        },
      });
    },
  );
  assert.equal(await (await send(config.endpoint)).text(), "ok");
  assert.deepEqual(evidence.at(-1), { http_status: 200, auth_ms: 11 });
  await assert.rejects(send("https://another.invalid/mcp"));
});

test("local sample requires actual cold then warm state with all phase timings", () => {
  const first = {
    container_state: "cold",
    auth_ms: 0,
    ready_ms: 1,
    mcp_headers_ms: 2,
  };
  checkSample(first, "first");
  assert.throws(() => checkSample(first, "second"));
  assert.throws(() => checkSample({ ...first, auth_ms: undefined }, "first"));
  checkSample({ ...first, container_state: "warm" }, "second");
});

test("local issuer serves a public discovery document and key to both verifiers", async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response("other");
    const jwk = { kty: "RSA", kid: "test" };
    installJourneyIssuer(jwk);
    const doc = await (
      await globalThis.fetch(
        "https://journey-issuer.invalid/.well-known/openid-configuration",
      )
    ).json();
    assert.deepEqual(await (await globalThis.fetch(doc.jwks_uri)).json(), {
      keys: [jwk],
    });
    assert.equal(
      (await globalThis.fetch("https://journey-issuer.invalid/login")).status,
      404,
    );
    assert.equal(
      await (await globalThis.fetch("https://elsewhere.invalid")).text(),
      "other",
    );
  } finally {
    globalThis.fetch = original;
  }
});

test("cleanup removes only the owned application and proxy before its image", () => {
  const calls = [];
  const owner = "0123456789abcdef";
  const prefix =
    "workerd-nemlig-journey-" +
    owner +
    "-LocalJourneyContainer-" +
    "0".repeat(64);
  const resources = [
    ["a".repeat(64), prefix],
    ["b".repeat(64), prefix + "-proxy"],
    ["c".repeat(64), prefix.replace(owner, "fedcba9876543210")],
    ["d".repeat(64), prefix + "-proxy-other"],
  ];
  cleanupJourneyResources(
    owner,
    { WRANGLER_DOCKER_BIN: "configured" },
    (engine, args, options) => {
      assert.equal(engine, "configured");
      assert.equal(options.timeout, 10000);
      calls.push(args);
      if (args[1] === "ls" && args[0] === "container") {
        return resources.map((row) => row.join(" ")).join("\n");
      }
      if (args[0] === "image" && args[1] === "ls") {
        assert.ok(args.includes("label=dk.broesby.nemlig.journey=" + owner));
        return "shared:current\ncloudflare-dev/localjourneycontainer:0011aabb\ncloudflare-dev/other:0011aabb\n<none>:<none>";
      }
      return "";
    },
  );
  assert.deepEqual(
    calls.filter((args) => args[1] === "rm"),
    [
      ["container", "rm", "--force", resources[0][0], resources[1][0]],
      ["image", "rm", "cloudflare-dev/localjourneycontainer:0011aabb"],
    ],
  );
});

test("cleanup refuses an invalid run identifier before contacting Docker", () => {
  assert.throws(
    () =>
      cleanupJourneyResources(".*", {}, () =>
        assert.fail("unexpected Docker command"),
      ),
    /Invalid journey cleanup scope/,
  );
});

test("network diagnostics retain only a recognized transport failure code", async () => {
  const target = journeyTarget(local);
  const events = [];
  const send = journeyFetch(
    target,
    AbortSignal.timeout(2000),
    (value) => events.push(value),
    async () => {
      throw new TypeError("private detail", { cause: { code: "ECONNRESET" } });
    },
  );
  await assert.rejects(send(target.endpoint));
  assert.deepEqual(events.at(-1), { transport_error: "ECONNRESET" });
});
