import assert from "node:assert/strict";
import console from "node:console";
import { URL } from "node:url";
// Deterministic control for the widget handoff when a model trial fails.
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { verifyConversationWidget } from "./conversation-widget.mjs";

import { withConversationFixture } from "./conversation-fixture.mjs";

await withConversationFixture(
  async ({ url }) => {
    const client = new Client({ name: "conversation-control", version: "1" });
    try {
      await client.connect(new StreamableHTTPClientTransport(new URL(url)));
      // "Havredrik barista, laktosefri letmælk og noget smørbart."
      // Leave the ambiguous spread out until the shopper chooses.
      const search = await client.callTool({
        name: "find_groceries",
        arguments: {
          search_term:
            "havredrik barista, laktosefri letmælk og noget smørbart",
        },
      });
      const products = search.structuredContent.result;
      const oat = products.find((item) => item.name === "Havredrik barista");
      const milk = products.find(
        (item) =>
          item.name?.endsWith("letmælk") && item.labels?.includes("Laktosefri"),
      );
      assert.ok(oat && milk);
      const expectedLines = [
        [904001, 1],
        [901005, 1],
      ];
      const started = await client.callTool({
        name: "start_product_review",
        arguments: {
          items: [oat, milk].map(({ id }) => ({ product_id: id, quantity: 1 })),
        },
      });
      const { draftId, reviewContextId } = started.structuredContent.review;
      const handles = { draft_id: draftId, review_context_id: reviewContextId };
      const update = (action) =>
        client.callTool({
          name: "update_product_review",
          arguments: { ...handles, action },
        });
      const alternatives = await update({
        kind: "alternatives",
        product_id: oat.id,
        query: "Øvrig mælk",
        suggested: true,
      });
      assert.deepEqual(
        alternatives.structuredContent.review.alternatives.views.map(
          (view) => view.product.id,
        ),
        [904002, 904003],
      );
      const back = await update({ kind: "navigate", destination: "ready" });
      assert.notEqual(back.isError, true);
      const result = await client.callTool({
        name: "show_product_review",
        arguments: { draft_id: draftId, review_context_id: reviewContextId },
      });
      await verifyConversationWidget({
        url,
        result,
        expectedLines,
        rowName: oat.name,
      });
    } finally {
      await client.close();
    }
  },
  120000,
  ["--mixed-list"],
);
console.log(
  "PASS: built widget displayed the MCP result and persisted its edit on the original draft.",
);
