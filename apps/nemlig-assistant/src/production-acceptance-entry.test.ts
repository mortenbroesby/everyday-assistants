import assert from "node:assert/strict";
import test from "node:test";
import {
  productionResourceInventory,
  productionToolInventory,
  type AcceptanceClient,
} from "./production-acceptance.js";
import {
  serviceAcceptanceResourceInventory,
  serviceAcceptanceToolInventory,
} from "./mcp.js";
import {
  PRODUCT_VIEWER_CONNECT_DOMAINS,
  PRODUCT_VIEWER_MIME_TYPE,
  PRODUCT_VIEWER_RESOURCE_DOMAINS,
  PRODUCT_VIEWER_RESOURCE_URI,
  renderProductViewerHtml,
} from "./product-viewer.js";
import { NEMLIG_CODENAME, NEMLIG_VERSION } from "./runtime.js";
import { createViewerGeneration } from "./viewer-assets.js";

const userToolMetadata = {
  show_product_review: {
    ui: { resourceUri: PRODUCT_VIEWER_RESOURCE_URI, visibility: ["model"] },
    "openai/outputTemplate": PRODUCT_VIEWER_RESOURCE_URI,
  },
  start_product_review: { ui: { visibility: ["model"] } },
  update_product_review_conversation: { ui: { visibility: ["model"] } },
  submit_product_review_conversation: { ui: { visibility: ["model"] } },
  recover_product_review: {
    ui: { visibility: ["app"] },
    "openai/widgetAccessible": true,
  },
  update_product_review: {
    ui: { visibility: ["app"] },
    "openai/widgetAccessible": true,
  },
  submit_product_review: {
    ui: { visibility: ["app"] },
    "openai/widgetAccessible": true,
  },
};
const withUserToolMetadata = (tools: Array<{ name: string }>) =>
  tools.map((tool) => ({
    ...tool,
    ...(tool.name in userToolMetadata
      ? { _meta: userToolMetadata[tool.name as keyof typeof userToolMetadata] }
      : {}),
  }));

const allTools = Object.values(productionToolInventory)
  .flat()
  .map((name) => ({ name }));
const removedStorageTools = [
  "save_my_shopping_plan",
  "continue_my_shopping_plan",
  "show_my_shopping_lists",
  "save_my_shopping_list",
  "copy_my_shopping_list",
  "set_my_shopping_list_status",
  "shop_from_my_list",
  "migrate_my_saved_plan",
];
const retainedTools = allTools.filter(
  ({ name }) => !removedStorageTools.includes(name),
);

function edgeFetcher(
  calls: string[],
  origin = "https://nemlig-mcp.example.test/mcp",
  scopes = ["use:nemlig-assistant"],
): typeof fetch {
  return async (input, init) => {
    const request = new Request(input, init);
    calls.push(new URL(request.url).pathname);
    if (request.url.endsWith("/healthz")) {
      return Response.json({ status: "ok", enabled: true });
    }
    if (request.url.endsWith("/revision")) {
      return Response.json({ revision: "test-revision" });
    }
    if (request.url.includes("oauth-protected-resource")) {
      return Response.json({
        resource: origin,
        scopes_supported: scopes,
        bearer_methods_supported: ["header"],
      });
    }
    return new Response(null, {
      status: request.headers.has("origin") ? 403 : 401,
    });
  };
}

function serviceClient(): AcceptanceClient {
  return {
    listTools: async () => ({
      tools: serviceAcceptanceToolInventory.map((name) => ({ name })),
    }),
    listResources: async () => ({
      resources: serviceAcceptanceResourceInventory.map((uri) => ({ uri })),
    }),
    readResource: async ({ uri }) => ({
      contents: [
        {
          uri,
          mimeType: PRODUCT_VIEWER_MIME_TYPE,
          text: renderProductViewerHtml(),
          _meta: {
            ui: {
              csp: {
                connectDomains: [...PRODUCT_VIEWER_CONNECT_DOMAINS],
                resourceDomains: [...PRODUCT_VIEWER_RESOURCE_DOMAINS],
              },
              prefersBorder: true,
            },
          },
        },
      ],
    }),
    callTool: async ({ name }) => {
      if (
        [
          "start_product_review",
          "update_product_review_conversation",
          "submit_product_review_conversation",
        ].includes(name)
      ) {
        return { isError: true };
      }
      if (name === "find_groceries") {
        return { structuredContent: { result: [{ id: 7 }] } };
      }
      if (name === "show_my_basket") {
        return { structuredContent: { items: [] } };
      }
      return { structuredContent: { result: [] } };
    },
  };
}

function readonlyClient(): AcceptanceClient {
  return {
    listTools: async () => ({ tools: withUserToolMetadata(retainedTools) }),
    listResources: async () => ({
      resources: productionResourceInventory.map((uri) => ({ uri })),
    }),
    readResource: async ({ uri }) => ({
      contents: [
        {
          uri,
          mimeType: PRODUCT_VIEWER_MIME_TYPE,
          text: renderProductViewerHtml(),
          _meta: {
            ui: {
              csp: {
                connectDomains: [...PRODUCT_VIEWER_CONNECT_DOMAINS],
                resourceDomains: [...PRODUCT_VIEWER_RESOURCE_DOMAINS],
              },
              prefersBorder: true,
            },
          },
        },
      ],
    }),
    callTool: async ({ name }) => {
      if (name === "get_profile") {
        return {
          structuredContent: {
            id: "profile",
            release: { version: NEMLIG_VERSION, codename: NEMLIG_CODENAME },
          },
        };
      }
      if (name === "find_groceries") {
        return { structuredContent: { result: [{ id: 7 }] } };
      }
      return { structuredContent: { items: [] } };
    },
  };
}

test("importing the acceptance entry performs no work", async () => {
  const calls: string[] = [];
  const output: string[] = [];
  const originalLog = console.log;
  const originalError = console.error;
  const originalFetch = globalThis.fetch;
  console.log = (...args: unknown[]) => output.push(args.join(" "));
  console.error = (...args: unknown[]) => output.push(args.join(" "));
  globalThis.fetch = edgeFetcher(calls);
  try {
    await import("../scripts/production-acceptance.js");
  } finally {
    globalThis.fetch = originalFetch;
    console.log = originalLog;
    console.error = originalError;
  }
  assert.deepEqual(calls, []);
  assert.deepEqual(output, []);
});

test("default acceptance connects after edge, verifies read-only paths without quota endpoints, and closes", async () => {
  const calls: string[] = [];
  const events: string[] = [];
  const report = await (
    await import("../scripts/production-acceptance.js")
  ).main(
    [],
    {
      NEMLIG_PRODUCTION_MCP_URL: "https://nemlig-mcp.example.test/mcp",
      NEMLIG_MCP_ACCESS_TOKEN: "test-token",
    },
    {
      fetcher: edgeFetcher(calls),
      connect: async () => {
        events.push("connect");
        return {
          client: readonlyClient(),
          close: async () => {
            events.push("close");
          },
        };
      },
    },
  );
  assert.deepEqual(events, ["connect", "close"]);
  assert.deepEqual(calls, [
    "/healthz",
    "/revision",
    "/.well-known/oauth-protected-resource/mcp",
    "/mcp",
    "/mcp",
  ]);
  assert.deepEqual(report.required, ["edge", "live_user_features"]);
  assert.deepEqual(report.passed, ["edge", "live_user_features"]);
  assert.equal(report.lastCompletedBoundary, "live_user_features");
});

test("acceptance profiles never request removed usage or breaker endpoints", async () => {
  const entry = await import("../scripts/production-acceptance.js");
  for (const args of [[], ["--service"], ["--edge-only"]]) {
    let closed = 0;
    const report = await entry.main(
      args,
      {
        NEMLIG_PRODUCTION_MCP_URL: "https://nemlig-mcp.example.test/mcp",
        NEMLIG_MCP_ACCESS_TOKEN: "test-token",
        NEMLIG_MCP_SERVICE_ACCESS_TOKEN: "service-token",
      },
      {
        fetcher: async (input, init) => {
          const path = new URL(input instanceof Request ? input.url : input)
            .pathname;
          assert.notEqual(path, "/admin/usage");
          assert.notEqual(path, "/admin/reset-breaker");
          return await edgeFetcher([])(input, init);
        },
        connect: async () => ({
          client: args.includes("--service")
            ? serviceClient()
            : readonlyClient(),
          serverVersion: NEMLIG_VERSION,
          close: async () => {
            closed += 1;
          },
        }),
      },
    );
    assert.equal(closed, args.includes("--edge-only") ? 0 : 1);
    assert.equal(report.required.includes("owner_admin"), false);
    assert.equal(report.passed.includes("owner_admin"), false);
  }
});

test("service acceptance uses only its in-memory token, closes the MCP client, and skips quota endpoints", async () => {
  const calls: string[] = [];
  const tokens: string[] = [];
  const events: string[] = [];
  const report = await (
    await import("../scripts/production-acceptance.js")
  ).main(
    ["--service"],
    {
      NEMLIG_PRODUCTION_MCP_URL: "https://nemlig-mcp.example.test/mcp",
      NEMLIG_MCP_SERVICE_ACCESS_TOKEN: "service-token",
      NEMLIG_MCP_ACCESS_TOKEN: "owner-token-must-not-be-used",
    },
    {
      fetcher: edgeFetcher(calls, "https://nemlig-mcp.example.test/mcp", [
        "use:nemlig-assistant",
      ]),
      connect: async (_origin, token) => {
        tokens.push(token);
        events.push("connect");
        return {
          client: serviceClient(),
          serverVersion: NEMLIG_VERSION,
          close: async () => {
            events.push("close");
          },
        };
      },
    },
  );
  assert.deepEqual(tokens, ["service-token"]);
  assert.deepEqual(events, ["connect", "close"]);
  assert.equal(calls.includes("/admin/usage"), false);
  assert.equal(calls.includes("/admin/reset-breaker"), false);
  assert.equal(calls.filter((path) => path === "/mcp").length, 2);
  assert.deepEqual(report.required, ["edge", "service_fixture"]);
  assert.deepEqual(report.passed, ["edge", "service_fixture"]);
  assert.equal(report.profile, "service");
});

test("service initialization wakes and version-checks the backend without calling tools or reading resources", async () => {
  const events: string[] = [];
  const edgeCalls: string[] = [];
  const client = serviceClient();
  client.listTools = async () => {
    events.push("list-tools");
    throw new Error("preflight must not list tools");
  };
  client.listResources = async () => {
    events.push("list-resources");
    throw new Error("preflight must not list resources");
  };
  client.callTool = async () => {
    events.push("call-tool");
    throw new Error("preflight must not call tools");
  };
  const entry = await import("../scripts/production-acceptance.js");
  const report = await entry.main(
    ["--service", "--initialize-only"],
    {
      NEMLIG_PRODUCTION_MCP_URL: "https://nemlig-mcp.example.test/mcp",
      NEMLIG_MCP_SERVICE_ACCESS_TOKEN: "service-token",
    },
    {
      fetcher: edgeFetcher(edgeCalls),
      connect: async () => ({
        serverVersion: NEMLIG_VERSION,
        client,
        close: async () => {
          events.push("close");
        },
      }),
    },
  );
  assert.deepEqual(events, ["close"]);
  assert.deepEqual(edgeCalls, []);
  assert.deepEqual(report.required, ["service_runtime"]);
  assert.deepEqual(report.passed, ["service_runtime"]);
  assert.equal(report.lastCompletedBoundary, "service_runtime_version_read");
});

test("service wake only connects and closes an earlier backend without treating it as accepted", async () => {
  const events: string[] = [];
  const client = serviceClient();
  client.listTools = async () => {
    events.push("list-tools");
    throw new Error("wake must not list tools");
  };
  client.listResources = async () => {
    events.push("list-resources");
    throw new Error("wake must not list resources");
  };
  const entry = await import("../scripts/production-acceptance.js");
  const report = await entry.main(
    ["--service", "--initialize-only", "--wake-only"],
    {
      NEMLIG_PRODUCTION_MCP_URL: "https://nemlig-mcp.example.test/mcp",
      NEMLIG_MCP_SERVICE_ACCESS_TOKEN: "service-token",
    },
    {
      fetcher: edgeFetcher([]),
      connect: async () => ({
        serverVersion: "0.0.1",
        client,
        close: async () => {
          events.push("close");
        },
      }),
    },
  );
  assert.deepEqual(events, ["close"]);
  assert.deepEqual(report.required, ["service_wake"]);
  assert.deepEqual(report.passed, ["service_wake"]);
  assert.equal(report.lastCompletedBoundary, "service_runtime_version_read");
});

test("service initialization rejects a previous server release without touching fixture tools", async () => {
  const entry = await import("../scripts/production-acceptance.js");
  const client = serviceClient();
  client.listTools = async () => {
    throw new Error("fixture must not run");
  };
  let closed = 0;
  const report = await entry.run(
    ["--service", "--initialize-only"],
    {
      NEMLIG_PRODUCTION_MCP_URL: "https://nemlig-mcp.example.test/mcp",
      NEMLIG_MCP_SERVICE_ACCESS_TOKEN: "test-token",
    },
    {
      fetcher: edgeFetcher([]),
      connect: async () => ({
        client,
        serverVersion: "4.17.0",
        close: async () => {
          closed += 1;
        },
      }),
    },
  );
  assert.equal(closed, 1);
  assert.equal(report.failureCategory, "feature_failed");
  assert.equal(report.lastCompletedBoundary, "service_runtime_version_read");
  assert.deepEqual(report.failed, ["service_runtime_version_mismatch"]);
  assert.doesNotMatch(JSON.stringify(report), /4\.17\.0|test-token/u);
});

test("service acceptance rejects a previous backend release before listing tools", async () => {
  const entry = await import("../scripts/production-acceptance.js");
  const client = serviceClient();
  client.listTools = async () => {
    throw new Error("old backend must not list tools");
  };
  let closed = 0;
  const report = await entry.run(
    ["--service"],
    {
      NEMLIG_PRODUCTION_MCP_URL: "https://nemlig-mcp.example.test/mcp",
      NEMLIG_MCP_SERVICE_ACCESS_TOKEN: "test-token",
    },
    {
      fetcher: edgeFetcher([]),
      connect: async () => ({
        client,
        serverVersion: "4.17.0",
        close: async () => {
          closed += 1;
        },
      }),
    },
  );
  assert.equal(closed, 1);
  assert.equal(report.failureCategory, "feature_failed");
  assert.equal(report.lastCompletedBoundary, "service_runtime_version_read");
  assert.deepEqual(report.failed, ["service_runtime_version_mismatch"]);
  assert.doesNotMatch(JSON.stringify(report), /4\.17\.0|test-token/u);
  assert.notEqual(NEMLIG_VERSION, "4.17.0");
});

test("service acceptance can verify a recorded restored package version", async () => {
  const entry = await import("../scripts/production-acceptance.js");
  const report = await entry.main(
    ["--service", "--initialize-only"],
    {
      NEMLIG_MCP_SERVICE_ACCESS_TOKEN: "service-token",
      NEMLIG_EXPECTED_SERVICE_VERSION: "6.0.0",
    },
    {
      fetcher: edgeFetcher([]),
      connect: async () => ({
        client: serviceClient(),
        serverVersion: "6.0.0",
        close: async () => undefined,
      }),
    },
  );
  assert.deepEqual(report.passed, ["service_runtime"]);
});

test("service acceptance does not depend on legacy expired-session recovery", async () => {
  const sessionRequests: string[] = [];
  const calls: string[] = [];
  const report = await (
    await import("../scripts/production-acceptance.js")
  ).main(
    ["--service"],
    {
      NEMLIG_PRODUCTION_MCP_URL: "https://nemlig-mcp.example.test/mcp",
      NEMLIG_MCP_SERVICE_ACCESS_TOKEN: "service-token",
    },
    {
      fetcher: async (input, init) => {
        const request = new Request(input, init);
        if (request.headers.has("mcp-session-id")) {
          sessionRequests.push(request.headers.get("mcp-session-id") ?? "");
          return new Response(null, { status: 400 });
        }
        return edgeFetcher(calls)(input, init);
      },
      connect: async () => ({
        client: serviceClient(),
        serverVersion: NEMLIG_VERSION,
        close: async () => undefined,
      }),
    },
  );
  assert.deepEqual(sessionRequests, []);
  assert.equal(calls.filter((path) => path === "/mcp").length, 2);
  assert.equal(report.profile, "service");
});

test("edge-only skips credentials and connect", async () => {
  const calls: string[] = [];
  let connected = false;
  await (
    await import("../scripts/production-acceptance.js")
  ).main(
    ["--edge-only"],
    {},
    {
      fetcher: edgeFetcher(calls, "https://nemlig-mcp.broesby.dk/mcp"),
      connect: async () => {
        connected = true;
        throw new Error("must not connect");
      },
    },
  );
  assert.equal(connected, false);
  assert.equal(calls.length, 5);
});

test("edge-only viewer acceptance verifies the candidate manifest and public assets", async () => {
  const generation = createViewerGeneration(
    Buffer.from("window.viewer = true;"),
    Buffer.from("body {}"),
  );
  const calls: string[] = [];
  const report = await (
    await import("../scripts/production-acceptance.js")
  ).main(
    ["--edge-only", "--viewer-assets"],
    {},
    {
      expectedViewer: async () => generation,
      fetcher: async (input, init) => {
        const request = new Request(input, init);
        const url = new URL(request.url);
        calls.push(url.pathname);
        if (url.pathname === "/healthz") {
          return Response.json({ status: "ok", enabled: true });
        }
        if (url.pathname === "/revision") {
          return Response.json({ revision: "test-revision" });
        }
        if (url.pathname.endsWith("oauth-protected-resource/mcp")) {
          return Response.json({
            resource: "https://nemlig-mcp.broesby.dk/mcp",
            scopes_supported: ["use:nemlig-assistant"],
            bearer_methods_supported: ["header"],
          });
        }
        if (url.pathname === "/mcp") {
          return new Response(null, {
            status: request.headers.has("origin") ? 403 : 401,
          });
        }
        if (url.pathname === "/ui/nemlig/manifest.json") {
          return new Response(`${JSON.stringify(generation.manifest)}\n`, {
            headers: {
              "access-control-allow-origin": "*",
              "cache-control": "no-store",
              "content-type": "application/json",
            },
          });
        }
        const body = generation.assets.get(url.pathname);
        assert.ok(body);
        return new Response(Buffer.from(body), {
          headers: {
            "access-control-allow-origin": "*",
            "cache-control": "public, max-age=31536000, immutable",
            "content-type": url.pathname.endsWith(".js")
              ? "text/javascript"
              : "text/css",
          },
        });
      },
      connect: async () => {
        throw new Error("edge acceptance must not connect");
      },
    },
  );
  assert.deepEqual(report.passed, ["edge", "viewer_assets"]);
  assert.equal(
    calls.filter((path) => path.startsWith("/ui/nemlig/")).length,
    3,
  );
});

test("acceptance preserves observed revision evidence without exposing arbitrary provider text", async () => {
  const entry = await import("../scripts/production-acceptance.js");
  for (const revision of ["a".repeat(40), "private-provider-marker"]) {
    const report = await entry.main(
      ["--edge-only"],
      {},
      {
        fetcher: async (input, init) =>
          String(input).endsWith("/revision")
            ? Response.json({ revision })
            : edgeFetcher([], "https://nemlig-mcp.broesby.dk/mcp")(input, init),
        connect: async () => {
          throw new Error("must not connect");
        },
      },
    );
    assert.equal(
      report.observedRevision,
      revision.length === 40 ? revision : undefined,
    );
    assert.equal(
      JSON.stringify(report).includes("private-provider-marker"),
      false,
    );
  }
});

test("removed production basket mutation mode is unavailable before network or connect", async () => {
  const calls: string[] = [];
  let connected = false;
  const dependencies = {
    fetcher: edgeFetcher(calls),
    connect: async () => {
      connected = true;
      throw new Error("must not connect");
    },
  };
  const entry = await import("../scripts/production-acceptance.js");
  await assert.rejects(
    entry.main(["--mutation"], {}, dependencies),
    /Unknown acceptance argument/u,
  );
  await assert.rejects(
    entry.main(["--edge-only", "--edge-only"], {}, dependencies),
    /must not be repeated/u,
  );
  await assert.rejects(
    entry.main(["--viewer-assets"], {}, dependencies),
    /requires --edge-only/u,
  );
  await assert.rejects(
    entry.main(
      ["--edge-only", "--viewer-assets", "--viewer-assets"],
      {},
      dependencies,
    ),
    /must not be repeated/u,
  );
  await assert.rejects(
    entry.main(["--initialize-only"], {}, dependencies),
    /requires --service/u,
  );
  await assert.rejects(
    entry.main(["--service", "--wake-only"], {}, dependencies),
    /requires --service --initialize-only/u,
  );
  await assert.rejects(
    entry.main(
      ["--edge-only", "--service", "--initialize-only"],
      {},
      dependencies,
    ),
    /cannot be combined/u,
  );
  await assert.rejects(
    entry.main(["--unknown"], {}, dependencies),
    /Unknown acceptance argument/u,
  );
  await assert.rejects(
    entry.main(["positional"], {}, dependencies),
    /Unknown acceptance argument/u,
  );
  assert.equal(connected, false);
  assert.deepEqual(calls, []);
});

test("acceptance uses one deadline, aborts hanging transport, and never continues after a late response", async () => {
  const calls: string[] = [];
  let aborts = 0;
  let callsAfterTimeout = 0;
  const entry = await import("../scripts/production-acceptance.js");
  await assert.rejects(
    entry.main(
      [],
      {
        NEMLIG_PRODUCTION_MCP_URL: "https://nemlig-mcp.example.test/mcp",
        NEMLIG_MCP_ACCESS_TOKEN: "test-token",
      },
      {
        fetcher: edgeFetcher(calls),
        totalTimeoutMs: 5,
        connect: async (_origin, _token, signal) => {
          signal.addEventListener(
            "abort",
            () => {
              aborts += 1;
            },
            { once: true },
          );
          await new Promise((resolve) => setTimeout(resolve, 20));
          callsAfterTimeout += 1;
          return { client: readonlyClient(), close: async () => undefined };
        },
      },
    ),
    /deadline/u,
  );
  assert.equal(aborts, 1);
  assert.equal(callsAfterTimeout, 0);
});

test(
  "deadline aborts a hanging feature call and cleanup without issuing later tool calls",
  { timeout: 1_000 },
  async () => {
    const edgeCalls: string[] = [];
    const toolCalls: string[] = [];
    let closes = 0;
    const entry = await import("../scripts/production-acceptance.js");
    await assert.rejects(
      entry.main(
        [],
        {
          NEMLIG_PRODUCTION_MCP_URL: "https://nemlig-mcp.example.test/mcp",
          NEMLIG_MCP_ACCESS_TOKEN: "test-token",
        },
        {
          fetcher: edgeFetcher(edgeCalls),
          totalTimeoutMs: 5,
          connect: async () => ({
            client: {
              // A hanging call must not race the deadline with another real timer.
              listTools: async () => await new Promise(() => {}),
              listResources: async () => ({ resources: [] }),
              readResource: async () => ({ contents: [] }),
              callTool: async ({ name }) => {
                toolCalls.push(name);
                return { structuredContent: {} };
              },
            },
            close: async () => {
              closes += 1;
              await new Promise(() => {});
            },
          }),
        },
      ),
      /deadline/u,
    );
    assert.ok(closes >= 1);
    assert.deepEqual(toolCalls, []);
  },
);

test("rejecting cleanup is surfaced without an unhandled abort cleanup rejection", async () => {
  const entry = await import("../scripts/production-acceptance.js");
  await assert.rejects(
    entry.main(
      [],
      {
        NEMLIG_PRODUCTION_MCP_URL: "https://nemlig-mcp.example.test/mcp",
        NEMLIG_MCP_ACCESS_TOKEN: "test-token",
      },
      {
        fetcher: edgeFetcher([]),
        connect: async () => ({
          client: readonlyClient(),
          close: async () => {
            throw new Error("cleanup refused");
          },
        }),
      },
    ),
    /cleanup refused/u,
  );
});

test("missing token is rejected before connect", async () => {
  const calls: string[] = [];
  let connected = false;
  const entry = await import("../scripts/production-acceptance.js");
  await assert.rejects(
    entry.main(
      [],
      {},
      {
        fetcher: edgeFetcher(calls, "https://nemlig-mcp.broesby.dk/mcp"),
        connect: async () => {
          connected = true;
          throw new Error("must not connect");
        },
      },
    ),
    /NEMLIG_MCP_ACCESS_TOKEN is required/u,
  );
  assert.equal(connected, false);
  assert.equal(calls.length, 5);
});

test("read-only failure after connect still closes the client", async () => {
  const calls: string[] = [];
  let closed = 0;
  const entry = await import("../scripts/production-acceptance.js");
  await assert.rejects(
    entry.main(
      [],
      {
        NEMLIG_PRODUCTION_MCP_URL: "https://nemlig-mcp.example.test/mcp",
        NEMLIG_MCP_ACCESS_TOKEN: "test-token",
      },
      {
        fetcher: edgeFetcher(calls),
        connect: async () => ({
          client: {
            listTools: async () => {
              throw new Error("provider detail with secret");
            },
            listResources: async () => ({ resources: [] }),
            readResource: async () => ({ contents: [] }),
            callTool: async () => ({}),
          },
          close: async () => {
            closed += 1;
          },
        }),
      },
    ),
    /provider detail with secret/u,
  );
  assert.equal(closed, 1);
});

test("CLI report is allowlisted when a hostile provider failure occurs", async () => {
  const output: string[] = [];
  const originalLog = console.log;
  console.log = (value: string) => output.push(value);
  try {
    const entry = await import("../scripts/production-acceptance.js");
    const report = await entry.run(
      [],
      {
        GITHUB_SHA: "0123456789012345678901234567890123456789",
        NEMLIG_PRODUCTION_MCP_URL: "https://nemlig-mcp.example.test/mcp",
        NEMLIG_MCP_ACCESS_TOKEN: "private-token",
      },
      {
        fetcher: edgeFetcher([]),
        connect: async () => ({
          client: {
            listTools: async () => {
              throw new Error(
                "provider assertion private-token basket details",
              );
            },
            listResources: async () => ({ resources: [] }),
            readResource: async () => ({ contents: [] }),
            callTool: async () => ({}),
          },
          close: async () => undefined,
        }),
      },
    );
    assert.equal(report.failureCategory, "authentication_failed");
    assert.deepEqual(Object.keys(JSON.parse(output[0] ?? "{}")).sort(), [
      "completedAt",
      "correlationIds",
      "failed",
      "failureCategory",
      "lastCompletedBoundary",
      "passed",
      "profile",
      "required",
      "schema",
      "sourceSha",
      "startedAt",
      "unavailable",
    ]);
    assert.doesNotMatch(
      output[0] ?? "",
      /private-token|basket details|assertion/iu,
    );
  } finally {
    console.log = originalLog;
  }
});

test("stale viewer HTML produces bounded feature evidence instead of parsing HTML as an input error", async () => {
  const output: string[] = [];
  const originalLog = console.log;
  console.log = (value: string) => output.push(value);
  try {
    const entry = await import("../scripts/production-acceptance.js");
    const client = serviceClient();
    client.readResource = async ({ uri }) => ({
      contents: [
        {
          uri,
          mimeType: PRODUCT_VIEWER_MIME_TYPE,
          text: "<html>required arguments private-viewer-content</html>",
        },
      ],
    });
    const report = await entry.run(
      ["--service"],
      {
        NEMLIG_PRODUCTION_MCP_URL: "https://nemlig-mcp.example.test/mcp",
        NEMLIG_MCP_SERVICE_ACCESS_TOKEN: "test-token",
      },
      {
        fetcher: edgeFetcher([]),
        connect: async () => ({
          client,
          serverVersion: NEMLIG_VERSION,
          close: async () => undefined,
        }),
      },
    );
    assert.equal(report.failureCategory, "feature_failed");
    assert.equal(report.lastCompletedBoundary, "product_viewer_resource_read");
    assert.deepEqual(report.failed, ["product_viewer_html_mismatch"]);
    assert.doesNotMatch(
      output.join(""),
      /private-viewer-content|<html>|test-token/u,
    );
  } finally {
    console.log = originalLog;
  }
});

test("service inventory drift identifies the failed list without exposing its contents", async () => {
  const entry = await import("../scripts/production-acceptance.js");
  for (const [kind, failed, boundary] of [
    [
      "tool",
      "service_tool_inventory_mismatch",
      "service_tool_inventory_read_m3_x1",
    ],
    [
      "resource",
      "service_resource_inventory_mismatch",
      "service_resource_inventory_read_missing_20_unexpected_1",
    ],
  ] as const) {
    const client = serviceClient();
    if (kind === "tool") {
      client.listTools = async () => ({ tools: [{ name: "private-token" }] });
      client.listResources = async () => {
        throw new Error("resource inventory must not be requested");
      };
    } else {
      client.listResources = async () => ({
        resources: [{ uri: "private-token" }],
      });
    }
    const output: string[] = [];
    const originalLog = console.log;
    console.log = (value: string) => output.push(value);
    try {
      const report = await entry.run(
        ["--service"],
        {
          NEMLIG_PRODUCTION_MCP_URL: "https://nemlig-mcp.example.test/mcp",
          NEMLIG_MCP_SERVICE_ACCESS_TOKEN: "test-token",
        },
        {
          fetcher: edgeFetcher([]),
          connect: async () => ({
            client,
            serverVersion: NEMLIG_VERSION,
            close: async () => undefined,
          }),
        },
      );
      assert.equal(report.failureCategory, "feature_failed");
      assert.equal(report.lastCompletedBoundary, boundary);
      assert.deepEqual(report.failed, [failed]);
      assert.doesNotMatch(output.join(""), /private-token|test-token/u);
    } finally {
      console.log = originalLog;
    }
  }
});

test("service inventory evidence distinguishes a missing basket tool from an unexpected tool", async () => {
  const entry = await import("../scripts/production-acceptance.js");
  const client = serviceClient();
  client.listTools = async () => ({
    tools: serviceAcceptanceToolInventory
      .filter((name) => name !== "show_my_basket")
      .map((name) => ({ name })),
  });
  const report = await entry.run(
    ["--service"],
    {
      NEMLIG_PRODUCTION_MCP_URL: "https://nemlig-mcp.example.test/mcp",
      NEMLIG_MCP_SERVICE_ACCESS_TOKEN: "test-token",
    },
    {
      fetcher: edgeFetcher([]),
      connect: async () => ({
        client,
        serverVersion: NEMLIG_VERSION,
        close: async () => undefined,
      }),
    },
  );
  assert.equal(
    report.lastCompletedBoundary,
    "service_tool_inventory_read_m2_x0",
  );
  assert.deepEqual(report.failed, ["service_tool_inventory_mismatch"]);
});

test("service failure keeps the last completed MCP boundary and primary error", async () => {
  const entry = await import("../scripts/production-acceptance.js");
  const client = serviceClient();
  client.listResources = async () => {
    throw new Error("MCP resource stream failed private-data");
  };
  const output: string[] = [];
  const originalLog = console.log;
  console.log = (value: string) => output.push(value);
  try {
    const report = await entry.run(
      ["--service"],
      {
        NEMLIG_PRODUCTION_MCP_URL: "https://nemlig-mcp.example.test/mcp",
        NEMLIG_MCP_SERVICE_ACCESS_TOKEN: "test-token",
      },
      {
        fetcher: edgeFetcher([]),
        connect: async () => ({
          client,
          serverVersion: NEMLIG_VERSION,
          close: async () => {
            throw new Error("close failed");
          },
        }),
      },
    );
    assert.equal(report.failureCategory, "transport_failed");
    assert.equal(report.lastCompletedBoundary, "service_tool_inventory_read");
    assert.doesNotMatch(
      output.join(""),
      /private-data|test-token|close failed/u,
    );
  } finally {
    console.log = originalLog;
  }
});

test("service timeout reports the last completed MCP boundary", async () => {
  const entry = await import("../scripts/production-acceptance.js");
  const client = serviceClient();
  client.listResources = async () => await new Promise(() => undefined);
  const originalLog = console.log;
  console.log = () => undefined;
  try {
    const report = await entry.run(
      ["--service"],
      {
        NEMLIG_PRODUCTION_MCP_URL: "https://nemlig-mcp.example.test/mcp",
        NEMLIG_MCP_SERVICE_ACCESS_TOKEN: "test-token",
      },
      {
        fetcher: edgeFetcher([]),
        connect: async () => ({
          client,
          serverVersion: NEMLIG_VERSION,
          close: async () => undefined,
        }),
        totalTimeoutMs: 25,
      },
    );
    assert.equal(report.failureCategory, "deadline_exceeded");
    assert.equal(report.lastCompletedBoundary, "service_tool_inventory_read");
  } finally {
    console.log = originalLog;
  }
});
