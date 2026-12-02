import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { nativeClient } from "./local-conversation.mjs";

for (const [label, invalid] of [
  ["invalid JSON", "private-sentinel"],
  ["null", "null"],
  ["invalid envelope", '{"private-sentinel":true}'],
]) {
  test(
    label + " disconnects the host and rejects pending requests",
    async () => {
      const child = new EventEmitter();
      child.stdin = new PassThrough();
      child.stdout = new PassThrough();
      child.kill = () => child.emit("close", 0);
      const host = nativeClient("http://127.0.0.1", () => child);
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
