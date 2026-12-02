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

function scriptedHost(inventories) {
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
