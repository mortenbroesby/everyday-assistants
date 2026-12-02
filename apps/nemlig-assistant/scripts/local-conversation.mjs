// Bounded two-turn native trial. Emit stages and tool names only.
import process from "node:process";
import console from "node:console";
import { setTimeout, clearTimeout } from "node:timers";
import { CallToolResultSchema } from "@modelcontextprotocol/core";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once, EventEmitter } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { withConversationFixture } from "./conversation-fixture.mjs";
import { verifyConversationWidget } from "./conversation-widget.mjs";

const mixedList = process.argv.includes("--mixed-list");
const policy = { type: "readOnly", networkAccess: false };
const fixtureName = "grocery_conversation";
class NativeHostDisconnected extends Error {}

export function nativeClient(url, spawnHost = spawn) {
  const child = spawnHost(
    "codex",
    [
      "app-server",
      "--stdio",
      "-c",
      "features.apps=false",
      "-c",
      "features.plugins=false",
      "-c",
      'web_search="disabled"',
      "-c",
      `mcp_servers.${fixtureName}.url=${JSON.stringify(url)}`,
      // Only this synthetic fixture may create a process-local draft.
      "-c",
      `mcp_servers.${fixtureName}.tools.start_product_review.approval_mode="approve"`,
    ],
    { stdio: ["pipe", "pipe", "ignore"] },
  );
  const stopped = once(child, "close");
  const events = new EventEmitter();
  const pending = new Map();
  let id = 0;
  let closed = false;
  function stop(reason = "Native host disconnected") {
    if (closed) {
      return;
    }
    closed = true;
    for (const reply of pending.values()) {
      reply.reject(new NativeHostDisconnected(reason));
    }
    pending.clear();
    events.emit("disconnected");
  }
  const disconnect = () => stop();
  child.once("error", disconnect);
  child.once("close", disconnect);
  child.stdin.on("error", disconnect);
  const send = (message) => child.stdin.write(JSON.stringify(message) + "\n");
  createInterface({ input: child.stdout }).on("line", (line) => {
    if (closed) {
      return;
    }
    try {
      dispatch(JSON.parse(line));
    } catch {
      stop("Invalid native host message");
    }
  });
  function dispatch(message) {
    if (Object.hasOwn(message, "method")) {
      assert.ok(
        typeof message.method === "string" && message.method.length > 0,
      );
      if (message.id !== undefined) {
        console.log("Unsupported native request");
        send({
          id: message.id,
          error: { code: -32601, message: "Unsupported host request" },
        });
      } else {
        events.emit("notification:" + message.method, message.params);
      }
    } else {
      assert.ok(Number.isInteger(message.id));
      assert.ok(
        Object.hasOwn(message, "result") !== Object.hasOwn(message, "error"),
      );
      if (Object.hasOwn(message, "error")) {
        assert.ok(Number.isInteger(message.error?.code));
        assert.equal(typeof message.error.message, "string");
      }
      const reply = pending.get(message.id);
      if (reply) {
        pending.delete(message.id);
        if (message.error) {
          reply.reject(new Error("Host rejected " + reply.method));
        } else {
          reply.resolve(message.result);
        }
      }
    }
  }
  function request(method, params) {
    assert.ok(!closed, "Native host unavailable");
    const number = ++id;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(number);
        reject(new Error("Timeout during " + method));
      }, 30000);
      pending.set(number, {
        method,
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      send({ id: number, method, params });
    });
  }
  return {
    events,
    send,
    request,
    async close() {
      child.kill("SIGTERM");
      const timer = setTimeout(() => child.kill("SIGKILL"), 3000);
      try {
        await stopped;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

async function proveSandbox(host, url, cwd) {
  const marker = join(cwd, "canary");
  await writeFile(marker, "original");
  const probe = async (script, sandboxPolicy) =>
    host.request("command/exec", {
      command: [process.execPath, "-e", script],
      sandboxPolicy,
      cwd,
      timeoutMs: 5000,
    });
  const connect = `fetch(${JSON.stringify(url)}).then(()=>process.exit(0)).catch(e=>{console.error(e.cause?.code);process.exit(1)})`;
  assert.equal(
    (await probe(connect, { type: "dangerFullAccess" })).exitCode,
    0,
    "Loopback canary unavailable",
  );
  const denied = await probe(connect, policy);
  assert.notEqual(denied.exitCode, 0, "Sandbox allowed loopback");
  assert.match(denied.stderr, /EPERM|EACCES/);
  assert.equal(
    (
      await probe(
        'process.stdout.write(require("fs").readFileSync("canary"))',
        policy,
      )
    ).stdout,
    "original",
  );
  const write = await probe(
    'require("fs").writeFileSync("canary","modified")',
    policy,
  );
  assert.notEqual(write.exitCode, 0, "Sandbox allowed file write");
  assert.match(write.stderr, /EPERM|EACCES|Read-only file system/);
  assert.equal(await readFile(marker, "utf8"), "original");
}

async function checkInventory(host, threadId) {
  const catalog = await host.request("mcpServerStatus/list", {
    threadId,
    detail: "toolsAndAuthOnly",
  });
  assert.ok(
    catalog?.nextCursor === null && Array.isArray(catalog.data),
    "Incomplete MCP inventory",
  );
  for (const server of catalog.data) {
    assert.ok(
      typeof server?.name === "string" && server.name.length > 0,
      "Invalid MCP server name",
    );
    assert.ok(
      server.tools && typeof server.tools === "object",
      "Missing MCP tool map",
    );
    assert.ok(!Array.isArray(server.tools), "Invalid MCP tool map");
    if (server.name !== fixtureName) {
      assert.ok(
        Object.keys(server.tools).length === 0,
        "Additional MCP tools are exposed",
      );
    }
  }
  const fixtures = catalog.data.filter((server) => server.name === fixtureName);
  assert.ok(
    fixtures.length === 1 &&
      ["start_product_review", "show_product_review"].every(
        (tool) => fixtures[0].tools[tool]?.name === tool,
      ),
    "Fixture tools unavailable",
  );
}

const itemTypes = ["userMessage", "agentMessage", "reasoning", "mcpToolCall"];
const reportedTools = [
  "find_groceries",
  "start_product_review",
  "show_product_review",
];

function count(counts, key) {
  counts[key] = (counts[key] ?? 0) + 1;
}

function failureCategory(message = "") {
  if (/approval|denied|permission/i.test(message)) {
    return "permission";
  }
  if (/argument|schema|validation/i.test(message)) {
    return "arguments";
  }
  return "unclassified";
}

function classifyTool(item) {
  if (item.server !== fixtureName) {
    return "external";
  }
  return reportedTools.includes(item.tool) ? item.tool : "otherFixtureTool";
}

function recordItem(summary, item) {
  const type = itemTypes.includes(item?.type) ? item.type : "unexpected";
  count(summary.itemTypes, type);
  if (type !== "mcpToolCall") {
    summary.unexpectedAction ||= type === "unexpected";
    return;
  }
  const tool = classifyTool(item);
  count(summary.tools, tool);
  summary.unexpectedAction ||= tool === "external";
  if (
    item.status === "completed" &&
    item.result &&
    item.result.isError !== true
  ) {
    summary.completedToolCalls++;
  } else {
    summary.failedToolCalls++;
    count(summary.failureCategories, failureCategory(item.error?.message));
  }
}

function failureStatus(error) {
  if (
    error.name === "AbortError" ||
    error.message.startsWith("Timeout during ")
  ) {
    return "timeout";
  }
  if (error instanceof NativeHostDisconnected) {
    return "disconnected";
  }
  return "failed";
}

export async function turn(
  host,
  threadId,
  text,
  expectSpreadQuestion = false,
  ordinal = 1,
) {
  await checkInventory(host, threadId);
  const observers = new globalThis.AbortController();
  const signal = globalThis.AbortSignal.any([
    observers.signal,
    globalThis.AbortSignal.timeout(150000),
  ]);
  const summary = {
    ordinal,
    status: "failed",
    completeHistory: false,
    itemTypes: {},
    tools: {},
    failureCategories: {},
    completedToolCalls: 0,
    failedToolCalls: 0,
    unexpectedAction: false,
  };
  const items = [];
  const observe = (event) => {
    if (event.threadId === threadId) {
      recordItem(summary, event.item);
      items.push(event.item);
    }
  };
  host.events.on("notification:item/completed", observe);
  const completion = Promise.race([
    once(host.events, "notification:turn/completed", { signal }).then(
      ([event]) => event,
    ),
    once(host.events, "disconnected", { signal }).then(() => {
      throw new NativeHostDisconnected("Native host disconnected during turn");
    }),
  ]);
  completion.catch(() => {});
  try {
    const started = await host.request("turn/start", {
      threadId,
      input: [{ type: "text", text, text_elements: [] }],
    });
    const event = await completion;
    assert.ok(
      event.threadId === threadId &&
        typeof started.turn?.id === "string" &&
        event.turn?.id === started.turn.id,
      "Native completion identity mismatch",
    );
    assert.ok(event.turn.status === "completed", "Native turn incomplete");
    summary.completeHistory = true;
    assert.ok(!summary.unexpectedAction, "Unexpected native turn action");
    assert.ok(
      summary.failedToolCalls === 0,
      "Failed or missing fixture tool result",
    );
    if (expectSpreadQuestion) {
      assert.ok(
        items.some(
          (item) =>
            item.type === "agentMessage" &&
            /smør|pålæg|spread/iu.test(item.text) &&
            item.text.includes("?"),
        ),
        "Ask the shopper about the ambiguous spread",
      );
    }
    summary.status = "completed";
    return items.filter((item) => item.type === "mcpToolCall");
  } catch (error) {
    summary.status = failureStatus(error);
    throw error;
  } finally {
    console.log("Turn evidence", summary);
    host.events.off("notification:item/completed", observe);
    observers.abort();
  }
}

function verifiedShowCall(calls, review) {
  assert.ok(
    calls.length === 1 && calls[0].tool === "show_product_review",
    "Expected only the show tool",
  );
  const [shown] = calls;
  const shownReview = shown.result?.structuredContent?.review;
  assert.ok(
    shown.arguments?.draft_id === review.draftId &&
      shown.arguments?.review_context_id === review.reviewContextId,
    "Show request used a different draft or context",
  );
  assert.ok(
    shownReview?.draftId === review.draftId &&
      shownReview?.reviewContextId === review.reviewContextId,
    "Show result returned a different draft or context",
  );
  return shown;
}

async function journey({ url }) {
  const cwd = await mkdtemp(join(tmpdir(), "nemlig-model-"));
  const host = nativeClient(url);
  try {
    const initialized = await host.request("initialize", {
      clientInfo: { name: "nemlig-conversation", version: "1" },
      capabilities: { experimentalApi: true },
    });
    host.send({ method: "initialized" });
    const { account } = await host.request("account/read", {
      refreshToken: false,
    });
    assert.equal(
      account?.type,
      "chatgpt",
      "An existing native ChatGPT sign-in is required",
    );
    const { config } = await host.request("config/read", {});
    assert.equal(config.web_search, "disabled");
    const overrides = {};
    for (const name of Object.keys(config.mcp_servers ?? {})) {
      if (name !== fixtureName) {
        overrides[`mcp_servers.${name}.enabled`] = false;
      }
    }
    const models = await host.request("model/list", {});
    const model =
      process.env.NEMLIG_EVAL_MODEL ??
      models.data.find((entry) => entry.isDefault)?.model;
    assert.ok(model, "Select an available model using NEMLIG_EVAL_MODEL");
    const thread = await host.request("thread/start", {
      model,
      cwd,
      ephemeral: true,
      sandbox: "read-only",
      approvalPolicy: "never",
      config: overrides,
    });
    assert.deepEqual(thread.sandbox, policy);
    assert.equal(thread.approvalPolicy, "never");
    console.log("Native host", initialized.userAgent, "model", thread.model);
    const threadId = thread.thread.id;
    await proveSandbox(host, url, cwd);
    const first = await turn(
      host,
      threadId,
      mixedList
        ? "Lav en kladde med én havredrik barista og én laktosefri letmælk. Jeg mangler også noget smørbart. Vent med den vare og spørg mig hvilken slags."
        : "Lav en kladde med havredrik.",
      mixedList,
    );
    const starts = first.filter((item) => item.tool === "start_product_review");
    assert.equal(starts.length, 1, "Expected exactly one draft creation");
    const review = starts[0].result?.structuredContent?.review;
    assert.ok(review?.draftId && review.reviewContextId);
    const second = await turn(host, threadId, "Vis mig listen.", false, 2);
    const shown = verifiedShowCall(second, review);
    // Native McpToolCallResult serializes an absent _meta as null. MCP Apps
    // accepts an omitted _meta or an object; keep all actual metadata intact.
    const widgetResult = { ...shown.result };
    if (widgetResult._meta === null) {
      delete widgetResult._meta;
    }
    await verifyConversationWidget({
      url,
      result: CallToolResultSchema.parse(widgetResult),
      ...(mixedList
        ? {
            rowName: "Havredrik barista",
            expectedLines: [
              [904001, 1],
              [901005, 1],
            ],
          }
        : {}),
    });
  } finally {
    try {
      await host.close();
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  }
}
if (import.meta.main) {
  await withConversationFixture(
    journey,
    400000,
    mixedList ? ["--mixed-list"] : [],
  );
  console.log(
    "PASS: native conversation, widget readback and fixture counters.",
  );
}
