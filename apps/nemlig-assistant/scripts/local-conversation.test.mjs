import console from "node:console";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { turn } from "./local-conversation.mjs";

const fixture = {
  name: "grocery_conversation",
  tools: {
    start_product_review: { name: "start_product_review" },
    show_product_review: { name: "show_product_review" },
  },
};
const disabled = { name: "disabled", tools: {} };
const valid = { data: [fixture, disabled], nextCursor: null };

function scriptedHost(inventories, onStart) {
  const events = new EventEmitter();
  const requests = [];
  return {
    events,
    requests,
    async request(method, params) {
      requests.push(method);
      if (method === "mcpServerStatus/list") {
        assert.deepEqual(params, {
          threadId: "test",
          detail: "toolsAndAuthOnly",
        });
        const inventory = inventories.shift();
        if (inventory instanceof Error) {
          throw inventory;
        }
        return inventory;
      }
      assert.equal(method, "turn/start");
      if (onStart) {
        return onStart(events);
      }
      const result = { id: "turn", status: "completed" };
      events.emit("notification:turn/completed", {
        threadId: "test",
        turn: result,
      });
      return { turn: result };
    },
  };
}

const list = "mcpServerStatus/list";
const start = "turn/start";
test("valid inventories allow two turns", async () => {
  const host = scriptedHost([valid, valid]);
  await turn(host, "test", "first");
  await turn(host, "test", "second");
  assert.deepEqual(host.requests, [list, start, list, start]);
});

for (const [label, invalid] of Object.entries({
  unavailable: new Error("unavailable"),
  paginated: { ...valid, nextCursor: "more" },
  missingFixture: { ...valid, data: [disabled] },
  unusableFixture: { ...valid, data: [{ ...fixture, tools: {} }] },
  unexpectedTools: {
    ...valid,
    data: [fixture, { ...disabled, tools: fixture.tools }],
  },
  malformed: { ...valid, data: [fixture, { ...disabled, tools: false }] },
})) {
  test(label + " inventory prevents the next turn", async () => {
    const host = scriptedHost([valid, invalid]);
    await turn(host, "test", "first");
    await assert.rejects(turn(host, "test", "second"));
    assert.deepEqual(host.requests, [list, start, list]);
  });
}

test("initial inventory failure prevents all turns", async () => {
  const host = scriptedHost([null]);
  await assert.rejects(turn(host, "test", "first"));
  assert.deepEqual(host.requests, [list]);
});

const secret = "sensitive-host-field";
const fixtureCall = {
  type: "mcpToolCall",
  server: fixture.name,
  tool: "start_product_review",
  status: "completed",
  result: { private: secret },
  arguments: { private: secret },
};

for (const outcome of [
  "completed",
  "failed",
  "disconnected",
  "timeout",
  "unexpected",
]) {
  test("retains sanitized evidence when " + outcome, async (t) => {
    const log = t.mock.method(console, "log", () => {});
    const host = scriptedHost([valid, valid], (events) => {
      const observe = (item) =>
        events.emit("notification:item/completed", { threadId: "test", item });
      if (outcome === "failed" || outcome === "unexpected") {
        observe({ type: secret, text: secret });
        observe({
          ...fixtureCall,
          server: secret,
          tool: secret,
          status: "failed",
        });
      }
      observe(fixtureCall);
      if (outcome === "disconnected") {
        events.emit("disconnected");
      } else if (outcome === "timeout") {
        throw new Error("Timeout during turn/start");
      } else {
        events.emit("notification:turn/completed", {
          threadId: "test",
          turn: {
            id: secret,
            status: outcome === "failed" ? "failed" : "completed",
          },
        });
      }
      return { turn: { id: secret } };
    });
    const run = async () => {
      await turn(host, "test", secret);
      if (outcome !== "completed") {
        await turn(host, "test", secret);
      }
    };
    if (outcome === "completed") {
      await run();
    } else {
      await assert.rejects(run(), (error) => !String(error).includes(secret));
    }
    assert.deepEqual(host.requests, [list, start]);
    const calls = log.mock.calls.map((call) => call.arguments);
    assert.ok(!JSON.stringify(calls).includes(secret));
    const summary = calls.find(([name]) => name === "Turn evidence")?.[1];
    assert.ok(summary);
    assert.equal(summary.ordinal, 1);
    assert.equal(summary.status, outcome === "unexpected" ? "failed" : outcome);
    assert.equal(
      summary.completeHistory,
      ["completed", "unexpected"].includes(outcome),
    );
    assert.equal(summary.tools.start_product_review, 1);
    assert.equal(summary.completedToolCalls, 1);
    const unexpected = ["failed", "unexpected"].includes(outcome);
    assert.equal(summary.failedToolCalls, unexpected ? 1 : 0);
    assert.equal(summary.unexpectedAction, unexpected);
    assert.equal(summary.itemTypes.mcpToolCall, unexpected ? 2 : 1);
    assert.equal(summary.tools.external ?? 0, unexpected ? 1 : 0);
    assert.equal(host.events.listenerCount("notification:item/completed"), 0);
  });
}

test("completion deadline with zero observations leaves history partial", async (t) => {
  const log = t.mock.method(console, "log", () => {});
  const deadline = new globalThis.AbortController();
  t.mock.method(globalThis.AbortSignal, "timeout", () => deadline.signal);
  const host = scriptedHost([valid], () => {
    deadline.abort();
    return { turn: { id: "test" } };
  });
  await assert.rejects(turn(host, "test", secret, false, 2), {
    name: "AbortError",
  });
  const [, summary] = log.mock.calls.at(-1).arguments;
  assert.equal(summary.ordinal, 2);
  assert.equal(summary.status, "timeout");
  assert.equal(summary.completeHistory, false);
  assert.deepEqual(summary.itemTypes, {});
  assert.deepEqual(host.events.eventNames(), []);
});
