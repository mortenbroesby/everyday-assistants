import assert from "node:assert/strict";
import test from "node:test";
import { URL } from "node:url";
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { withConversationFixture } from "./conversation-fixture.mjs";

test("preserves the journey failure and the fixture counter failure", async () => {
  const primary = new Error("Scripted journey failure");
  await assert.rejects(
    withConversationFixture(async ({ url }) => {
      const client = new Client({ name: "fixture-cleanup-test", version: "1" });
      try {
        await client.connect(new StreamableHTTPClientTransport(new URL(url)));
        const blocked = await client.callTool({
          name: "show_my_basket",
          arguments: {},
        });
        assert.equal(blocked.isError, true);
      } finally {
        await client.close();
      }
      throw primary;
    }),
    (error) => {
      assert.ok(error instanceof AggregateError);
      assert.equal(error.cause, primary);
      assert.equal(error.errors.length, 2);
      assert.equal(error.errors[0], primary);
      assert.match(error.errors[1].message, /forbidden provider access/);
      return true;
    },
  );
});

test("clean fixture shutdown preserves the original journey error", async () => {
  const primary = new Error("Scripted journey failure");
  await assert.rejects(
    withConversationFixture(() => {
      throw primary;
    }),
    (error) => error === primary,
  );
});
