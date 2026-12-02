import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import console from "node:console";
import { nativeClient, turn } from "./local-conversation.mjs";

function fixtureHost() {
  const child = new EventEmitter();
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.kill = () => child.emit("close", 0);
  const host = nativeClient("http://127.0.0.1", () => child);
  return { child, host };
}

for (const [label, invalid] of [
  ["invalid JSON", "private-sentinel"],
  ["null", "null"],
  ["null error", '{"id":1,"error":null}'],
  ["empty error", '{"id":1,"error":{}}'],
  [
    "noninteger error code",
    '{"id":1,"error":{"code":1.5,"message":"invalid"}}',
  ],
  ["missing error message", '{"id":1,"error":{"code":-32000}}'],
  ["invalid envelope", '{"private-sentinel":true}'],
]) {
  test(
    label + " disconnects the host and rejects pending requests",
    async () => {
      const { child, host } = fixtureHost();
      const replies = Promise.allSettled([
        host.request("initialize", {}),
        host.request("model/list", {}),
      ]);
      const disconnected = once(host.events, "disconnected");
      try {
        child.stdout.write(invalid + '\n{"id":1,"result":{}}\n');
        assert.throws(() => host.request("turn/start", {}), /unavailable/);
        await disconnected;
        for (const reply of await replies) {
          assert.equal(reply.status, "rejected");
          assert.equal(reply.reason.message, "Invalid native host message");
        }
      } finally {
        await host.close();
      }
    },
  );
}

test("a well-formed error rejects only its request", async () => {
  const { child, host } = fixtureHost();
  try {
    const rejected = host.request("initialize", {});
    child.stdout.write(
      '{"id":1,"error":{"code":-32000,"message":"private-sentinel"}}\n',
    );
    await assert.rejects(rejected, { message: "Host rejected initialize" });
    const next = host.request("model/list", {});
    child.stdout.write('{"id":2,"result":null}\n');
    assert.equal(await next, null);
  } finally {
    await host.close();
  }
});

test("invalid host input before the start response records a disconnected turn", async (t) => {
  const log = t.mock.method(console, "log", () => {});
  const { child, host } = fixtureHost();
  try {
    const tools = Object.fromEntries(
      ["start_product_review", "show_product_review"].map((name) => [
        name,
        { name },
      ]),
    );
    const result = {
      data: [{ name: "grocery_conversation", tools }],
      nextCursor: null,
    };
    child.stdin.on("data", (chunk) => {
      const { id, method } = JSON.parse(chunk);
      if (method === "mcpServerStatus/list") {
        child.stdout.write(JSON.stringify({ id, result }) + "\n");
      } else {
        assert.equal(method, "turn/start");
        child.stdout.write("private-sentinel\n");
      }
    });
    const run = turn(host, "test", "synthetic");
    await assert.rejects(run, { message: "Invalid native host message" });
    const evidence = log.mock.calls.find(
      (call) => call.arguments[0] === "Turn evidence",
    ).arguments[1];
    assert.equal(evidence.status, "disconnected");
    assert.equal(evidence.completeHistory, false);
  } finally {
    await host.close();
  }
});
