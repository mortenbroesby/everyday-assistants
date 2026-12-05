import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { toNodeHandler } from "@modelcontextprotocol/node";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import test from "node:test";
import {
  BasketAdditionError,
  NemligClient,
  NemligError,
  SEARCH_GATEWAY_URL,
  type Basket,
  type Product,
  type ShoppingClient,
  type ShoppingListClient,
} from "./client.js";
import { confirmDeletion, reviewDeletion } from "./basket-deletion.js";
import { createProgram } from "./cli.js";
import {
  createMcpServer,
  NEMLIG_CONNECT_URL,
  rankProducts,
  safeNemligImageUrl,
  serviceAcceptanceToolInventory,
} from "./mcp.js";
import {
  assertProductionInventory,
  productionToolInventory,
} from "./production-acceptance.js";
import {
  ProductReviewService,
  type ProductReviewSnapshot,
} from "./product-review.js";
import { handleLocalBasketStateRequest } from "./local-basket-callback.js";
import {
  mutateOwnerLocalBasketInventory,
  type LocalBasketInventoryStorage,
  type LocalBasketStorageAccess,
} from "./local-basket-storage.js";
import {
  PRODUCT_VIEWER_RESOURCE_DOMAINS,
  PRODUCT_VIEWER_RESOURCE_URI,
  readProductViewerArtifact,
} from "./product-viewer.js";
import {
  PREVIOUS_SHELL_URI,
  RETIRED_PRODUCT_VIEWER_RESOURCE_URIS,
} from "./product-viewer-identity.js";
import { NEMLIG_CODENAME, NEMLIG_VERSION } from "./runtime.js";

const expectedResourceDomains = [
  "https://nemlig-mcp.broesby.dk",
  "https://nemlig.com",
  "https://www.nemlig.com",
  "https://product-images.nemlig.io",
];
const expectedViewerMeta = {
  ui: {
    prefersBorder: true,
    csp: {
      connectDomains: ["https://nemlig-mcp.broesby.dk"],
      resourceDomains: expectedResourceDomains,
    },
  },
  "openai/widgetCSP": {
    connect_domains: ["https://nemlig-mcp.broesby.dk"],
    resource_domains: expectedResourceDomains,
  },
};
const expectedProductViewerResources = [
  {
    uri: PRODUCT_VIEWER_RESOURCE_URI,
    name: "nemlig-product-viewer",
    title: "Nemlig Assistant",
    description:
      "Products and the shared Local basket supplied by Nemlig Assistant.",
    mimeType: "text/html;profile=mcp-app",
    _meta: expectedViewerMeta,
  },
  {
    uri: PREVIOUS_SHELL_URI,
    name: "nemlig-previous-shell",
    title: "Nemlig Assistant",
    description:
      "Products and the shared Local basket supplied by Nemlig Assistant.",
    mimeType: "text/html;profile=mcp-app",
    _meta: expectedViewerMeta,
  },
  ...RETIRED_PRODUCT_VIEWER_RESOURCE_URIS.map((uri, index) => ({
    uri,
    name: `nemlig-retired-product-viewer-v${index}`,
    title: "Nemlig shopping list",
    description:
      "This older shopping-list card is unavailable and contains no shopping data.",
    mimeType: "text/html;profile=mcp-app",
  })),
];

const basket: Basket = {
  items: [{ name: "Milk", quantity: 1, total: 12.5 }],
  productsPrice: 12.5,
  deliveryPrice: 5,
  numberOfProducts: 1,
  deliveryTime: "Tomorrow",
};

const product: Product = {
  id: 7,
  name: "Økologisk mælk",
  price: 12.5,
  unit: "12,50 kr/l",
  unitPrice: 12.5,
  unitSize: "1 liter",
  brand: "Test",
  category: "Køl",
  subcategory: "Mejeri",
  imageUrl: "https://images.test/milk.jpg",
  available: true,
  labels: ["Øko"],
  isOrganic: true,
  isFrozen: false,
  isRefrigerated: true,
  isDairy: true,
  isLactoseFree: false,
  isGlutenFree: false,
  isVegan: false,
  isOnDiscount: false,
};

const fakeClient = (
  overrides: Partial<ShoppingClient & ShoppingListClient> = {},
): ShoppingClient & ShoppingListClient => {
  const lists = new Map<
    number,
    {
      id: number;
      name: string;
      items: Array<{ productId: number; quantity: number }>;
    }
  >();
  let nextListId = 1000;
  return {
    isLoggedIn: () => true,
    login: async () => {},
    searchProducts: async () => [product],
    getProduct: async () => product,
    getFreshProduct: async () => product,
    listFavorites: async () => [product],
    listDepartments: async () => [{ id: "/mejeri", name: "Mejeri" }],
    browseDepartment: async () => ({
      products: [product],
      page: 1,
      hasNext: false,
    }),
    getCart: async () => basket,
    addToCart: async () => basket,
    addManyToCart: async () => basket,
    providerIdentity: () => "test-account",
    listShoppingLists: async () =>
      [...lists.values()].map(({ id, name, items }) => ({
        id,
        name,
        productCount: items.length,
      })),
    createShoppingList: async (name) => {
      const id = nextListId++;
      lists.set(id, { id, name, items: [] });
      return id;
    },
    getShoppingList: async (id) => structuredClone(lists.get(id)!),
    updateShoppingListProduct: async (id, productId, quantity) => {
      const list = lists.get(id);
      if (!list) {
        throw new Error("Missing shopping list");
      }
      list.items = list.items.filter((item) => item.productId !== productId);
      if (quantity > 0) {
        list.items.push({ productId, quantity });
      }
    },
    deleteShoppingList: async (id) => {
      lists.delete(id);
    },
    addShoppingListToCart: async () => {},
    ...overrides,
  };
};

const testCredentials = async () => ({
  username: "person@example.test",
  password: "secret",
});

test("CLI exposes only supported commands and never accepts a password option", () => {
  const help = createProgram({ client: fakeClient() }).helpInformation();
  for (const command of [
    "login",
    "logout",
    "search",
    "favorites",
    "diagnostics",
    "add",
    "cart",
  ]) {
    assert.match(help, new RegExp(command));
  }
  assert.match(help, /\bremove\b/u);
  assert.match(help, /clear-basket/u);
  assert.doesNotMatch(help, /plan_my_shopping|\bplan\b/u);
  for (const forbidden of [
    "feature-request",
    "parse",
    "checkout",
    "--password",
  ]) {
    assert.doesNotMatch(help, new RegExp(forbidden));
  }
});

test("CLI favorites authenticates and prints the existing product format", async () => {
  const output: string[] = [];
  let requestedLimit: number | undefined;
  const client = fakeClient({
    listFavorites: async (limit, page) => {
      assert.equal(page, 2);
      requestedLimit = limit;
      return [product];
    },
    getCart: async () => {
      throw new Error("basket operation called");
    },
  });
  await createProgram({
    client,
    out: (message) => output.push(message),
  }).parseAsync(["node", "nemlig", "favorites", "--limit", "1", "--page", "2"]);
  assert.equal(requestedLimit, 1);
  assert.match(output.join("\n"), /Økologisk mælk/);
  assert.match(output.join("\n"), /7/);
});

test("CLI search and favorites preserve product list output and empty messages", async () => {
  const secondProduct: Product = {
    ...product,
    id: 8,
    name: "Bananer",
    price: 9,
    unitSize: "1 kg",
    available: false,
    brand: "",
    category: "",
    isRefrigerated: false,
    isOrganic: false,
    isDairy: false,
  };
  const expectedList = [
    "ID       Name                          Price    Size       Status",
    "7        Økologisk mælk                12.50    1 liter    ✓ In Stock",
    "         Test | Køl | [Køl] | [Øko] | [Dairy]",
    "8        Bananer                       9.00     1 kg       ✗ Sold Out",
  ].join("\n");
  const run = async (command: "search" | "favorites", products: Product[]) => {
    const output: string[] = [];
    const client = fakeClient({
      searchProducts: async () => products,
      listFavorites: async () => products,
    });
    await createProgram({
      client,
      out: (message) => output.push(message),
    }).parseAsync(
      command === "search"
        ? ["node", "nemlig", command, "mælk"]
        : ["node", "nemlig", command],
    );
    return output;
  };

  assert.deepEqual(await run("search", [product, secondProduct]), [
    expectedList,
  ]);
  assert.deepEqual(await run("favorites", [product, secondProduct]), [
    expectedList,
  ]);
  const [unknown] = await run("search", [
    { ...product, price: undefined, available: undefined },
  ]);
  assert.match(unknown!, /—.*Availability unknown/u);
  assert.deepEqual(await run("search", []), ["No products found."]);
  assert.deepEqual(await run("favorites", []), ["No favorites found."]);
});

test("CLI favorites searches Danish names without touching the basket", async () => {
  const output: string[] = [];
  let requestedLimit: number | undefined;
  const client = fakeClient({
    listFavorites: async (limit) => {
      requestedLimit = limit;
      return [product, { ...product, id: 8, name: "Økologiske bananer" }];
    },
    getCart: async () => {
      throw new Error("basket operation called");
    },
    addToCart: async () => {
      throw new Error("basket operation called");
    },
  });
  await createProgram({
    client,
    out: (message) => output.push(message),
  }).parseAsync(["node", "nemlig", "favorites", "BANAN", "--limit", "1"]);
  assert.equal(requestedLimit, undefined);
  assert.match(output.join("\n"), /Økologiske bananer/);
  assert.doesNotMatch(output.join("\n"), /Økologisk mælk/);
});

test("CLI add uses exact arguments and prints basket readback", async () => {
  const output: string[] = [];
  let received: [number, number] | undefined;
  const client = fakeClient({
    addToCart: async (id, quantity) => {
      received = [id, quantity ?? 1];
      return basket;
    },
  });
  await createProgram({
    client,
    out: (message) => output.push(message),
  }).parseAsync(["node", "nemlig", "add", "7", "--quantity", "2"]);
  assert.deepEqual(received, [7, 2]);
  assert.match(output.join("\n"), /SHOPPING BASKET/);
  assert.match(output.join("\n"), /Total: 17\.50 DKK/);
});

test("CLI add-many routes all exact lines through one client call", async () => {
  const output: string[] = [];
  let received: Array<{ productId: number; quantity: number }> | undefined;
  const client = fakeClient({
    addManyToCart: async (additions) => {
      received = additions;
      return basket;
    },
  });
  await createProgram({
    client,
    out: (message) => output.push(message),
  }).parseAsync(["node", "nemlig", "add-many", "7:2", "8:1"]);
  assert.deepEqual(received, [
    { productId: 7, quantity: 2 },
    { productId: 8, quantity: 1 },
  ]);
  assert.match(output.join("\n"), /2 products in one request/);
});

test("CLI login saves only when requested and uses the masked prompt seam", async () => {
  const saved: string[] = [];
  let prompted = false;
  await createProgram({
    client: fakeClient({ isLoggedIn: () => false }),
    credentials: async () => undefined,
    prompt: async (username) => {
      prompted = true;
      return {
        username: username ?? "person@example.test",
        password: "private",
      };
    },
    save: async (credentials) => {
      saved.push(credentials.username);
    },
    out: () => {},
  }).parseAsync([
    "node",
    "nemlig",
    "login",
    "--username",
    "person@example.test",
    "--save",
  ]);
  assert.equal(prompted, true);
  assert.deepEqual(saved, ["person@example.test"]);
});

test("retired CLI feature request is rejected without a side effect", async () => {
  const client = fakeClient({
    getCart: async () => {
      throw new Error("unexpected basket read");
    },
    addToCart: async () => {
      throw new Error("unexpected basket mutation");
    },
  });
  const program = createProgram({
    client,
    out: () => {},
  }).exitOverride();
  await assert.rejects(
    program.parseAsync([
      "node",
      "nemlig",
      "feature-request",
      "Prefer discounted favorites",
      "--summary",
      "Choose discounted favorites first.",
    ]),
    /unknown command|feature-request/iu,
  );
});

const withMcpClient = async <T>(
  server: ReturnType<typeof createMcpServer>,
  action: (client: Client) => Promise<T>,
  capabilities?: { elicitation?: { url?: Record<string, never> } },
): Promise<T> => {
  const handler = createMcpHandler(() => server, { legacy: "reject" });
  const nodeHandler = toNodeHandler(handler);
  const httpServer = createServer((req, res) => {
    void nodeHandler(req, res);
  });
  httpServer.listen(0, "127.0.0.1");
  await new Promise<void>((resolve, reject) => {
    httpServer.once("listening", resolve);
    httpServer.once("error", reject);
  });
  const endpoint = new URL(
    `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}/mcp`,
  );
  const client = new Client(
    { name: "test", version: "1.0.0" },
    {
      versionNegotiation: { mode: { pin: "2026-07-28" } },
      ...(capabilities ? { capabilities } : {}),
    },
  );
  const transport = new StreamableHTTPClientTransport(endpoint);
  await client.connect(transport);
  try {
    return await action(client);
  } finally {
    await client.close();
    await handler.close();
    httpServer.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      httpServer.close((error) => (error ? reject(error) : resolve())),
    );
  }
};

const toolText = (result: unknown): string =>
  (
    (result as { content?: unknown })?.content as
      Array<{ type?: string; text?: string }> | undefined
  )?.find(({ type }) => type === "text")?.text ?? "";

const friendlyCatalog = [
  ["check_nemlig_connection", "Check my Nemlig connection", true, false, []],
  [
    "confirm_basket_deletion",
    "Confirm a basket deletion",
    false,
    true,
    ["review_id", "confirmed"],
  ],
  [
    "find_groceries",
    "Search Nemlig products",
    true,
    false,
    ["search_term", "result_count"],
  ],
  ["get_nemlig_diagnostics", "Check hosted Nemlig versions", true, false, []],
  ["get_profile", "Get my Nemlig profile", true, false, []],
  [
    "review_basket_deletion",
    "Review a basket deletion",
    true,
    false,
    ["action", "product_id"],
  ],
  ["show_my_basket", "Show my Nemlig basket", true, false, ["draft_id"]],
  [
    "show_product_review",
    "Show my temporary draft",
    true,
    false,
    ["draft_id", "review_context_id", "view"],
  ],
  [
    "start_product_review",
    "Review products before a basket addition",
    false,
    false,
    ["items", "shopping_list_id", "shopping_list_name", "creation_id"],
  ],
  [
    "submit_product_review_conversation",
    "Submit the reviewed products to Nemlig",
    false,
    false,
    [
      "draft_id",
      "shopping_list_id",
      "submission_id",
      "reviewed_list",
      "review_context_id",
    ],
  ],
  [
    "update_product_review_conversation",
    "Edit the temporary basket draft",
    false,
    false,
    ["action", "draft_id", "shopping_list_id", "review_context_id"],
  ],
] as const;

const formerToolNames = [
  "search_products",
  "list_favorites",
  "plan_shopping_list",
  "list_departments",
  "browse_department",
  "save_shopping_plan",
  "load_shopping_plan",
  "create_feature_request",
  "view_cart",
  "prepare_cart_additions",
  "apply_cart_additions",
  "prepare_cart_removal",
  "apply_cart_removal",
  "prepare_cart_replacement",
  "apply_cart_replacement",
  "prepare_cart_clear",
  "apply_cart_clear",
  "pick_products",
  "suggest_an_improvement",
  "choose_products_visually",
  "show_my_basket_visually",
  "review_items_to_add",
  "add_approved_items",
  "reconnect_nemlig_assistant",
  "get_grocery_details",
  "show_my_favorites",
  "show_grocery_sections",
  "browse_grocery_section",
  "save_my_shopping_plan",
  "continue_my_shopping_plan",
  "show_my_shopping_lists",
  "save_my_shopping_list",
  "copy_my_shopping_list",
  "set_my_shopping_list_status",
  "shop_from_my_list",
  "migrate_my_saved_plan",
] as const;

test("product tags retain only positively supported organic facts", () => {
  const ranked = rankProducts(
    [
      { ...product, id: 1, price: 20, name: "Frossen mælk", isFrozen: true },
      {
        ...product,
        id: 2,
        price: 12,
        name: "Frisk mælk",
        isOrganic: false,
        labels: [],
      },
      { ...product, id: 3, price: 5, name: "Udsolgt mælk", available: false },
    ],
    "mælk",
  );
  assert.deepEqual(ranked.find((item) => item.id === 2)?.tags, []);
  assert.deepEqual(ranked.find((item) => item.id === 1)?.tags, ["organic"]);
  assert.deepEqual(ranked.find((item) => item.id === 3)?.tags, ["organic"]);
  assert.deepEqual(rankProducts([], "mælk"), []);
});

test("profile exposes the live runtime release without provider access", async () => {
  let providerCalls = 0;
  const client = fakeClient({
    isLoggedIn: () => {
      providerCalls += 1;
      return true;
    },
    login: async () => {
      providerCalls += 1;
    },
    getCart: async () => {
      providerCalls += 1;
      return basket;
    },
  });
  await withMcpClient(
    createMcpServer(client, testCredentials, undefined, {
      principalKey: "auth0|profile-owner",
      policyRevision: "test-v1",
    }),
    async (mcp) => {
      const tool = (await mcp.listTools()).tools.find(
        ({ name }) => name === "get_profile",
      );
      assert.deepEqual(tool?._meta, {
        "openai/profile": true,
        securitySchemes: [{ type: "oauth2", scopes: ["use:nemlig-assistant"] }],
      });
      const result = await mcp.callTool({ name: "get_profile", arguments: {} });
      assert.equal(result.isError, undefined);
      assert.deepEqual(result.structuredContent, {
        id: "auth0|profile-owner",
        release: { version: NEMLIG_VERSION, codename: NEMLIG_CODENAME },
      });
    },
  );
  assert.equal(providerCalls, 0);
});

test("direct draft catalog exposes its input contract and loading status", async () => {
  await withMcpClient(
    createMcpServer(fakeClient(), testCredentials),
    async (mcp) => {
      const tool = (await mcp.listTools()).tools.find(
        ({ name }) => name === "start_product_review",
      );
      const display = (await mcp.listTools()).tools.find(
        ({ name }) => name === "show_product_review",
      );
      assert.ok(tool);
      assert.ok(display);
      const startProperties = tool.inputSchema.properties;
      assert.ok(startProperties);
      assert.deepEqual(tool.inputSchema.anyOf, [
        {
          properties: {
            items: startProperties.items,
            shopping_list_name: startProperties.shopping_list_name,
          },
          required: ["items"],
          not: {
            anyOf: [
              { required: ["shopping_list_id"] },
              { required: ["creation_id"] },
            ],
          },
        },
        {
          properties: {
            shopping_list_id: startProperties.shopping_list_id,
            shopping_list_name: startProperties.shopping_list_name,
          },
          required: ["shopping_list_id"],
          not: {
            anyOf: [{ required: ["items"] }, { required: ["creation_id"] }],
          },
        },
        {
          properties: {
            shopping_list_name: startProperties.shopping_list_name,
          },
          not: {
            anyOf: [
              { required: ["items"] },
              { required: ["shopping_list_id"] },
              { required: ["creation_id"] },
            ],
          },
        },
      ]);
      assert.match(tool.description ?? "", /temporary process-local draft/u);
      assert.doesNotMatch(tool.description ?? "", /creation_id UUID/u);
      assert.match(
        display.description ?? "",
        /^Use this when the user wants to show, display, open, browse, review, or compare/u,
      );
      assert.match(display.description ?? "", /vis mig listen|åbn kladden/u);
      assert.match(display.description ?? "", /actual Nemlig basket/u);
      assert.equal(
        tool._meta?.["openai/toolInvocation/invoking"],
        "Preparing your Nemlig basket draft…",
      );
      assert.equal(
        tool._meta?.["openai/toolInvocation/invoked"],
        "Draft prepared; display it to review",
      );
      // Union renderers must not have to merge parent properties into branches.
      const displayProperties = display.inputSchema.properties;
      assert.ok(displayProperties);
      assert.ok(displayProperties.draft_id);
      assert.ok(displayProperties.review_context_id);
      assert.deepEqual(display.inputSchema.anyOf, [
        {
          properties: {
            view: { const: "draft" },
            draft_id: displayProperties.draft_id,
            review_context_id:
              display.inputSchema.properties?.review_context_id,
          },
          required: ["draft_id", "review_context_id"],
        },
        {
          properties: { view: { const: "draft" } },
          not: {
            anyOf: [
              { required: ["draft_id"] },
              { required: ["review_context_id"] },
            ],
          },
        },
        {
          properties: { view: { const: "saved_lists" } },
          not: {
            anyOf: [
              { required: ["draft_id"] },
              { required: ["review_context_id"] },
            ],
          },
        },
      ]);
      const tools = (await mcp.listTools()).tools;
      const modelTools = tools.filter((candidate) =>
        (
          candidate._meta?.ui as { visibility?: string[] } | undefined
        )?.visibility?.includes("model"),
      );
      const appTools = tools.filter((candidate) =>
        (
          candidate._meta?.ui as { visibility?: string[] } | undefined
        )?.visibility?.includes("app"),
      );
      assert.deepEqual(appTools.map(({ name }) => name).sort(), [
        "recover_product_review",
        "save_basket_as_shopping_list",
        "submit_product_review",
        "update_product_review",
      ]);
      assert.equal(
        modelTools.some(({ name }) => name === "save_basket_as_shopping_list"),
        false,
      );
      const update = modelTools.find(
        ({ name }) => name === "update_product_review_conversation",
      );
      const submit = modelTools.find(
        ({ name }) => name === "submit_product_review_conversation",
      );
      assert.ok(update);
      assert.ok(submit);
      const updateProperties = update.inputSchema.properties as Record<
        string,
        { description?: string }
      >;
      const submitProperties = submit.inputSchema.properties as Record<
        string,
        { description?: string }
      >;
      assert.match(
        updateProperties.review_context_id.description ?? "",
        /draft review/u,
      );
      assert.match(
        submitProperties.reviewed_list.description ?? "",
        /product IDs and quantities/u,
      );
      assert.doesNotMatch(
        modelTools.map(({ description }) => description).join("\n"),
        /load_saved_shopping_list|automatically saved shopping list/iu,
      );
    },
  );
});

test("hosted display is the only review renderer and returns exact read-only draft data", async () => {
  let productReads = 0;
  let basketWrites = 0;
  let listWrites = 0;
  const client = fakeClient({
    getFreshProduct: async () => {
      productReads += 1;
      return product;
    },
    getCart: async () => basket,
    addToCart: async () => {
      basketWrites += 1;
      return basket;
    },
    addManyToCart: async () => {
      basketWrites += 1;
      return basket;
    },
    createShoppingList: async () => {
      listWrites += 1;
      return 1001;
    },
    updateShoppingListProduct: async () => {
      listWrites += 1;
    },
  });
  const requestContext = {
    principalKey: "hosted-review-owner",
    policyRevision: "test-v1",
  };

  await withMcpClient(
    createMcpServer(client, testCredentials, undefined, requestContext),
    async (mcp) => {
      const tools = (await mcp.listTools()).tools;
      const start = tools.find(({ name }) => name === "start_product_review");
      const update = tools.find(
        ({ name }) => name === "update_product_review_conversation",
      );
      const show = tools.find(({ name }) => name === "show_product_review");
      const appUpdate = tools.find(
        ({ name }) => name === "update_product_review",
      );
      assert.ok(start);
      assert.ok(update);
      assert.ok(show);
      assert.ok(appUpdate);
      assert.deepEqual(start._meta?.ui, { visibility: ["model"] });
      assert.deepEqual(update._meta?.ui, {
        visibility: ["model"],
      });
      assert.deepEqual(show._meta?.ui, {
        resourceUri: PRODUCT_VIEWER_RESOURCE_URI,
        visibility: ["model"],
      });
      assert.equal(
        show._meta?.["openai/outputTemplate"],
        PRODUCT_VIEWER_RESOURCE_URI,
      );
      assert.deepEqual(appUpdate._meta?.ui, {
        visibility: ["app"],
      });
      assert.equal(appUpdate._meta?.["openai/widgetAccessible"], true);

      const created = await mcp.callTool({
        name: "start_product_review",
        arguments: { items: [{ product_id: 7, quantity: 2 }] },
      });
      assert.equal(created.isError, undefined, toolText(created));
      const review = (
        created.structuredContent as { review: ProductReviewSnapshot }
      ).review;
      const readsAfterCreate = productReads;
      const shown = await mcp.callTool({
        name: "show_product_review",
        arguments: {
          draft_id: review.draftId,
          review_context_id: review.reviewContextId,
        },
      });
      assert.equal(shown.isError, undefined, toolText(shown));
      assert.deepEqual(
        (shown.structuredContent as { review: ProductReviewSnapshot }).review,
        review,
      );
      assert.equal(
        productReads,
        readsAfterCreate,
        "display does not recreate a draft",
      );
      assert.equal(basketWrites, 0, "show does not change the basket");
      assert.equal(listWrites, 0, "show does not create or edit a saved list");
      assert.ok(review.draftId);
      assert.match(toolText(shown), new RegExp(review.draftId, "u"));
      assert.match(toolText(shown), /"quantity":2/u);
    },
  );

  await withMcpClient(
    createMcpServer(fakeClient(), testCredentials),
    async (mcp) => {
      const tools = (await mcp.listTools()).tools;
      const start = tools.find(({ name }) => name === "start_product_review");
      const update = tools.find(
        ({ name }) => name === "update_product_review_conversation",
      );
      const show = tools.find(({ name }) => name === "show_product_review");
      const appUpdate = tools.find(
        ({ name }) => name === "update_product_review",
      );
      assert.ok(start);
      assert.ok(update);
      assert.ok(show);
      assert.ok(appUpdate);
      const startUi = start._meta?.ui as { resourceUri?: string } | undefined;
      const updateUi = update._meta?.ui as { resourceUri?: string } | undefined;
      const showUi = show._meta?.ui as { resourceUri?: string } | undefined;
      assert.equal(startUi?.resourceUri, undefined);
      assert.equal(updateUi?.resourceUri, undefined);
      assert.equal(showUi?.resourceUri, undefined);
      assert.equal(start._meta?.["openai/outputTemplate"], undefined);
      assert.equal(update._meta?.["openai/outputTemplate"], undefined);
      assert.equal(show._meta?.["openai/outputTemplate"], undefined);
      assert.deepEqual(appUpdate._meta?.ui, {
        visibility: ["app"],
      });
    },
  );
});

test("display reads exact cached drafts without provider login and rejects unsafe targets", async () => {
  let providerCalls = 0;
  const source = fakeClient({ getFreshProduct: async () => product });
  const reviews = new ProductReviewService(source);
  const requestContext = {
    principalKey: "auth0|cached-display-owner",
    policyRevision: "test-v1",
  };
  let review: ProductReviewSnapshot | undefined;
  await withMcpClient(
    createMcpServer(
      source,
      testCredentials,
      undefined,
      requestContext,
      reviews,
    ),
    async (mcp) => {
      const created = await mcp.callTool({
        name: "start_product_review",
        arguments: { items: [{ product_id: 7, quantity: 2 }] },
      });
      assert.equal(created.isError, undefined, toolText(created));
      review = (created.structuredContent as { review: ProductReviewSnapshot })
        .review;
    },
  );
  if (!review?.draftId || !review.reviewContextId) {
    throw new Error("Could not create an exact draft for cached-display test");
  }
  const exactReview = review;
  const unavailableProvider = fakeClient({
    isLoggedIn: () => {
      providerCalls += 1;
      throw new Error("display must not authenticate");
    },
    listShoppingLists: async () => {
      providerCalls += 1;
      throw new Error("display must not read saved lists");
    },
  });
  await withMcpClient(
    createMcpServer(
      unavailableProvider,
      async () => {
        providerCalls += 1;
        throw new Error("display must not load credentials");
      },
      undefined,
      requestContext,
      reviews,
    ),
    async (mcp) => {
      const shown = await mcp.callTool({
        name: "show_product_review",
        arguments: {
          draft_id: exactReview.draftId,
          review_context_id: exactReview.reviewContextId,
        },
      });
      assert.equal(shown.isError, undefined, toolText(shown));
      assert.equal(
        (shown.structuredContent as { review: ProductReviewSnapshot }).review
          .draftId,
        exactReview.draftId,
      );
      const refreshed = await mcp.callTool({
        name: "update_product_review",
        arguments: {
          action: { kind: "show" },
          draft_id: exactReview.draftId,
          review_context_id: exactReview.reviewContextId,
        },
      });
      assert.equal(refreshed.isError, undefined, toolText(refreshed));
      assert.deepEqual(
        (refreshed.structuredContent as { review: ProductReviewSnapshot })
          .review,
        exactReview,
      );
      const wrongRefreshTarget = await mcp.callTool({
        name: "update_product_review",
        arguments: {
          action: { kind: "show" },
          draft_id: randomUUID(),
          review_context_id: exactReview.reviewContextId,
        },
      });
      assert.equal(wrongRefreshTarget.isError, true);
      const partial = await mcp.callTool({
        name: "show_product_review",
        arguments: { draft_id: exactReview.draftId },
      });
      assert.equal(partial.isError, true);
      const mismatched = await mcp.callTool({
        name: "show_product_review",
        arguments: {
          draft_id: exactReview.draftId,
          review_context_id: randomUUID(),
        },
      });
      assert.equal(mismatched.isError, true);
      const savedWithDraft = await mcp.callTool({
        name: "show_product_review",
        arguments: {
          view: "saved_lists",
          draft_id: exactReview.draftId,
          review_context_id: exactReview.reviewContextId,
        },
      });
      assert.equal(savedWithDraft.isError, true);
    },
  );
  assert.equal(providerCalls, 0);
});

test("display preserves an exact direct draft while another request hydrates an edit", async () => {
  let deferProductRead = false;
  let productReadStarted: (() => void) | undefined;
  let releaseProductRead: (() => void) | undefined;
  let providerReads = 0;
  let providerWrites = 0;
  const source = fakeClient({
    getProduct: async (id) => {
      providerReads++;
      if (deferProductRead && id === 8) {
        productReadStarted?.();
        await new Promise<void>((resolve) => {
          releaseProductRead = resolve;
        });
      }
      return { ...product, id, name: `Exact product ${id}` };
    },
    addManyToCart: async () => {
      providerWrites++;
      return basket;
    },
  });
  const reviews = new ProductReviewService(source);
  const context = {
    principalKey: "auth0|deferred-edit-owner",
    policyRevision: "test-v1",
  };
  // Each HTTP request gets its own MCP server while sharing the review service.
  const server = () =>
    createMcpServer(source, testCredentials, undefined, context, reviews);

  await withMcpClient(server(), async (editor) => {
    const created = await editor.callTool({
      name: "start_product_review",
      arguments: { items: [{ product_id: 7, quantity: 1 }] },
    });
    assert.equal(created.isError, undefined, toolText(created));
    const createdReview = (
      created.structuredContent as {
        review: ProductReviewSnapshot;
      }
    ).review;
    const emptied = await editor.callTool({
      name: "update_product_review_conversation",
      arguments: {
        draft_id: createdReview.draftId,
        review_context_id: createdReview.reviewContextId,
        action: { kind: "remove", product_ids: [7] },
      },
    });
    assert.equal(emptied.isError, undefined, toolText(emptied));
    const initial = (
      emptied.structuredContent as { review: ProductReviewSnapshot }
    ).review;
    assert.deepEqual(initial.items, []);
    const hydrated = new Promise<void>((resolve) => {
      productReadStarted = resolve;
    });
    deferProductRead = true;
    const pendingEdit = editor.callTool({
      name: "update_product_review_conversation",
      arguments: {
        draft_id: initial.draftId,
        review_context_id: initial.reviewContextId,
        action: { kind: "add", items: [{ product_id: 8, quantity: 1 }] },
      },
    });
    await hydrated;
    const readsBeforeDisplay = providerReads;
    await withMcpClient(server(), async (display) => {
      const shown = await display.callTool({
        name: "show_product_review",
        arguments: {
          draft_id: initial.draftId,
          review_context_id: initial.reviewContextId,
        },
      });
      assert.equal(shown.isError, undefined, toolText(shown));
      const snapshot = (
        shown.structuredContent as {
          review: ProductReviewSnapshot;
        }
      ).review;
      assert.equal(snapshot.draftId, initial.draftId);
      assert.equal(snapshot.reviewContextId, initial.reviewContextId);
      assert.equal(snapshot.operationStatus, "editing");
      assert.deepEqual(
        snapshot.items.map(({ product_id, quantity }) => [
          product_id,
          quantity,
        ]),
        [],
      );
      const refreshed = await display.callTool({
        name: "update_product_review",
        arguments: {
          draft_id: initial.draftId,
          review_context_id: initial.reviewContextId,
          action: { kind: "show" },
        },
      });
      assert.equal(refreshed.isError, undefined, toolText(refreshed));
      assert.equal(
        (refreshed.structuredContent as { review: ProductReviewSnapshot })
          .review.operationStatus,
        "editing",
      );
    });
    assert.equal(providerReads, readsBeforeDisplay, "display did not hydrate");
    assert.equal(providerWrites, 0, "display did not write to the provider");
    releaseProductRead?.();
    const edited = await pendingEdit;
    assert.equal(edited.isError, undefined, toolText(edited));
    assert.deepEqual(
      (
        edited.structuredContent as { review: ProductReviewSnapshot }
      ).review.items.map(({ product_id, quantity }) => [product_id, quantity]),
      [[8, 1]],
    );
    await withMcpClient(server(), async (display) => {
      const refreshed = await display.callTool({
        name: "update_product_review",
        arguments: {
          draft_id: initial.draftId,
          review_context_id: initial.reviewContextId,
          action: { kind: "show" },
        },
      });
      assert.equal(refreshed.isError, undefined, toolText(refreshed));
      const settled = (
        refreshed.structuredContent as { review: ProductReviewSnapshot }
      ).review;
      assert.equal(settled.draftId, initial.draftId);
      assert.equal(settled.reviewContextId, initial.reviewContextId);
      assert.equal(settled.operationStatus, undefined);
      assert.deepEqual(
        settled.items.map(({ product_id, quantity }) => [product_id, quantity]),
        [[8, 1]],
      );
    });
    assert.equal(providerWrites, 0, "local edit did not write to the provider");
  });
});

test("display only selects an omitted target from its trusted current session", async () => {
  let providerCalls = 0;
  const source = fakeClient({
    isLoggedIn: () => {
      providerCalls += 1;
      return true;
    },
    getProduct: async () => {
      providerCalls += 1;
      return product;
    },
    getCart: async () => {
      providerCalls += 1;
      return basket;
    },
  });
  const reviews = new ProductReviewService(source);
  const context = {
    principalKey: "auth0|display-owner",
    policyRevision: "test-v1",
  };
  let exact: ProductReviewSnapshot | undefined;
  await withMcpClient(
    createMcpServer(source, testCredentials, undefined, context, reviews),
    async (mcp) => {
      const sessionA = { "openai/session": "display-session-a" };
      const created = await mcp.callTool({
        name: "start_product_review",
        arguments: { items: [{ product_id: 7, quantity: 2 }] },
        _meta: sessionA,
      });
      assert.equal(created.isError, undefined, toolText(created));
      exact = (created.structuredContent as { review: ProductReviewSnapshot })
        .review;
      providerCalls = 0;

      const currentSession = await mcp.callTool({
        name: "show_product_review",
        arguments: {},
        _meta: sessionA,
      });
      assert.equal(currentSession.isError, undefined, toolText(currentSession));
      assert.deepEqual(
        (currentSession.structuredContent as { review: ProductReviewSnapshot })
          .review,
        exact,
      );

      for (const _meta of [
        undefined,
        { "openai/session": "display-session-b" },
      ]) {
        const unavailable = await mcp.callTool({
          name: "show_product_review",
          arguments: {},
          ...(_meta ? { _meta } : {}),
        });
        assert.equal(unavailable.isError, undefined, toolText(unavailable));
        assert.deepEqual(unavailable.structuredContent, { unavailable: true });
      }

      const exactStateless = await mcp.callTool({
        name: "show_product_review",
        arguments: {
          draft_id: exact.draftId,
          review_context_id: exact.reviewContextId,
        },
      });
      assert.equal(exactStateless.isError, undefined, toolText(exactStateless));
      assert.deepEqual(
        (exactStateless.structuredContent as { review: ProductReviewSnapshot })
          .review,
        exact,
      );
    },
  );
  assert.equal(providerCalls, 0, "display did not perform provider work");
  if (!exact?.draftId || !exact.reviewContextId) {
    throw new Error("Could not create an exact draft for owner isolation");
  }
  const foreignExact = exact;

  await withMcpClient(
    createMcpServer(
      source,
      testCredentials,
      undefined,
      { principalKey: "auth0|foreign-owner", policyRevision: "test-v1" },
      reviews,
    ),
    async (mcp) => {
      const foreign = await mcp.callTool({
        name: "show_product_review",
        arguments: {
          draft_id: foreignExact.draftId,
          review_context_id: foreignExact.reviewContextId,
        },
        _meta: { "openai/session": "display-session-a" },
      });
      assert.equal(foreign.isError, true, toolText(foreign));
      assert.doesNotMatch(toolText(foreign), /Økologisk mælk/u);
    },
  );
  assert.equal(providerCalls, 0, "foreign display did not fall back or read");
});

test("display preserves empty drafts and reports expired or restarted drafts without recreation", async () => {
  let now = 0;
  let providerCalls = 0;
  const source = fakeClient({
    isLoggedIn: () => {
      providerCalls += 1;
      return true;
    },
    getProduct: async () => {
      providerCalls += 1;
      return product;
    },
  });
  const context = {
    principalKey: "auth0|display-expiry-owner",
    policyRevision: "test-v1",
  };
  const reviews = new ProductReviewService(source, { now: () => now });
  let exact: ProductReviewSnapshot | undefined;
  await withMcpClient(
    createMcpServer(source, testCredentials, undefined, context, reviews),
    async (mcp) => {
      const session = { "openai/session": "display-expiry-session" };
      const created = await mcp.callTool({
        name: "start_product_review",
        arguments: { items: [{ product_id: 7, quantity: 1 }] },
        _meta: session,
      });
      assert.equal(created.isError, undefined, toolText(created));
      exact = (created.structuredContent as { review: ProductReviewSnapshot })
        .review;
      const removed = await mcp.callTool({
        name: "update_product_review_conversation",
        arguments: {
          draft_id: exact.draftId,
          review_context_id: exact.reviewContextId,
          action: { kind: "remove", product_ids: [7] },
        },
        _meta: session,
      });
      assert.equal(removed.isError, undefined, toolText(removed));
      const shownEmpty = await mcp.callTool({
        name: "show_product_review",
        arguments: {
          draft_id: exact.draftId,
          review_context_id: exact.reviewContextId,
        },
        _meta: session,
      });
      assert.equal(shownEmpty.isError, undefined, toolText(shownEmpty));
      const empty = (
        shownEmpty.structuredContent as {
          review: ProductReviewSnapshot;
        }
      ).review;
      assert.equal(empty.draftId, exact.draftId);
      assert.equal(empty.reviewContextId, exact.reviewContextId);
      assert.deepEqual(empty.items, []);
      providerCalls = 0;
    },
  );
  if (!exact?.draftId || !exact.reviewContextId) {
    throw new Error("Could not create an exact draft for expiry display");
  }
  const expiredExact = exact;

  now += 2 * 60 * 60 * 1000;
  await withMcpClient(
    createMcpServer(source, testCredentials, undefined, context, reviews),
    async (mcp) => {
      const expired = await mcp.callTool({
        name: "show_product_review",
        arguments: {
          draft_id: expiredExact.draftId,
          review_context_id: expiredExact.reviewContextId,
        },
      });
      assert.equal(expired.isError, true, toolText(expired));
      assert.match(toolText(expired), /expired|unavailable/iu);
    },
  );

  await withMcpClient(
    createMcpServer(
      source,
      testCredentials,
      undefined,
      context,
      new ProductReviewService(source, { now: () => now }),
    ),
    async (mcp) => {
      const restarted = await mcp.callTool({
        name: "show_product_review",
        arguments: {},
        _meta: { "openai/session": "display-expiry-session" },
      });
      assert.equal(restarted.isError, undefined, toolText(restarted));
      assert.deepEqual(restarted.structuredContent, { unavailable: true });
    },
  );
  assert.equal(providerCalls, 0, "display loss never recreates a draft");
});

test("saved-list display returns readable names and exact identities without loading a draft", async () => {
  let listReads = 0;
  let writes = 0;
  const source = fakeClient({
    listShoppingLists: async () => {
      listReads += 1;
      return [
        { id: 12, name: "Weekend breakfast", productCount: 2 },
        { id: 34, name: "School lunch", productCount: 3 },
      ];
    },
    createShoppingList: async () => {
      writes += 1;
      return 99;
    },
    updateShoppingListProduct: async () => {
      writes += 1;
    },
  });
  await withMcpClient(createMcpServer(source, testCredentials), async (mcp) => {
    const displayed = await mcp.callTool({
      name: "show_product_review",
      arguments: { view: "saved_lists" },
    });
    assert.equal(displayed.isError, undefined, toolText(displayed));
    assert.deepEqual(displayed.structuredContent, {
      shoppingLists: [
        { id: 12, name: "Weekend breakfast", productCount: 2 },
        { id: 34, name: "School lunch", productCount: 3 },
      ],
      selectedShoppingListId: null,
      selectionRequired: true,
    });
    assert.match(toolText(displayed), /Weekend breakfast/u);
    assert.match(toolText(displayed), /School lunch/u);
    assert.match(toolText(displayed), /"id":12/u);
    assert.match(toolText(displayed), /"id":34/u);
  });
  assert.equal(listReads, 1);
  assert.equal(writes, 0);
});

test("conversation guidance skips unsupported preparation and binds fresh submit IDs", async () => {
  await withMcpClient(
    createMcpServer(fakeClient(), testCredentials),
    async (mcp) => {
      const tools = (await mcp.listTools()).tools;
      const update = tools.find(
        ({ name }) => name === "update_product_review_conversation",
      );
      const submit = tools.find(
        ({ name }) => name === "submit_product_review_conversation",
      );
      const appUpdate = tools.find(
        ({ name }) => name === "update_product_review",
      );
      assert.ok(update);
      assert.ok(submit);
      assert.ok(appUpdate);
      const modelProperties = update.inputSchema.properties;
      const appProperties = appUpdate.inputSchema.properties;
      const submitProperties = submit.inputSchema.properties;
      assert.ok(modelProperties);
      assert.ok(appProperties);
      assert.ok(submitProperties);
      const modelAction = JSON.stringify(modelProperties.action);
      assert.doesNotMatch(modelAction, /prepare_submission/u);
      assert.doesNotMatch(modelAction, /discard_pending_update/u);
      assert.doesNotMatch(update.description ?? "", /submission preparation/u);
      const appAction = JSON.stringify(appProperties.action);
      assert.match(appAction, /prepare_submission/u);
      assert.match(appAction, /discard_pending_update/u);
      const submitId = submitProperties.submission_id as {
        description?: string;
      };
      assert.match(submitId.description ?? "", /fresh.*UUID/iu);
      assert.doesNotMatch(
        submitId.description ?? "",
        /prepared submission reference/iu,
      );
      assert.match(
        submit.description ?? "",
        /never retry an uncertain result/iu,
      );
    },
  );
});

test("CLI and MCP diagnostics report only the currently served identifiers without a shopper session", async (t) => {
  const backendRevision = "a".repeat(40);
  const viewerBuild = "b".repeat(64);
  const paths: string[] = [];
  const originalFetch = globalThis.fetch;
  t.mock.method(
    globalThis,
    "fetch",
    (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = new URL(
        input instanceof Request ? input.url : input.toString(),
      );
      if (url.hostname === "127.0.0.1") {
        return originalFetch(input, init);
      }
      assert.equal(url.origin, "https://nemlig-mcp.broesby.dk");
      paths.push(url.pathname);
      if (url.pathname === "/revision") {
        return Promise.resolve(
          Response.json({ revision: backendRevision, private: "excluded" }),
        );
      }
      assert.equal(url.pathname, "/ui/nemlig/manifest.json");
      return Promise.resolve(
        Response.json({ build: viewerBuild, private: "excluded" }),
      );
    },
  );
  const provider = fakeClient({
    isLoggedIn: () => assert.fail("unexpected provider session access"),
  });
  const credentials = async (): Promise<never> =>
    assert.fail("unexpected credential read");
  const output: string[] = [];
  await createProgram({
    client: provider,
    credentials,
    out: (value) => output.push(value),
  }).parseAsync(["node", "nemlig", "diagnostics"]);
  assert.deepEqual(output, [
    `Currently served in production\nBackend revision: ${backendRevision}\nViewer build: ${viewerBuild}`,
  ]);
  await withMcpClient(createMcpServer(provider, credentials), async (mcp) => {
    const result = await mcp.callTool({
      name: "get_nemlig_diagnostics",
      arguments: {},
    });
    assert.equal(result.isError, undefined, toolText(result));
    assert.deepEqual(result.structuredContent, {
      backendRevision,
      viewerBuild,
    });
    assert.match(toolText(result), /currently served in production/iu);
    assert.doesNotMatch(toolText(result), /excluded/u);
  });
  assert.deepEqual(paths.sort(), [
    "/revision",
    "/revision",
    "/ui/nemlig/manifest.json",
    "/ui/nemlig/manifest.json",
  ]);
});

test("MCP exposes the complete friendly catalog and clean missing-credential errors", async () => {
  const client = fakeClient({ isLoggedIn: () => false });
  await withMcpClient(
    createMcpServer(client, async () => undefined),
    async (mcp) => {
      const tools = (await mcp.listTools()).tools
        .filter((tool) => {
          const visibility = (
            tool._meta?.ui as { visibility?: string[] } | undefined
          )?.visibility;
          return !visibility || visibility.includes("model");
        })
        .sort((left, right) => left.name.localeCompare(right.name));
      assert.deepEqual(
        tools.map(({ name }) => name),
        friendlyCatalog.map(([name]) => name),
      );
      for (const [
        name,
        title,
        readOnlyHint,
        destructiveHint,
        inputs,
      ] of friendlyCatalog) {
        const tool = tools.find((candidate) => candidate.name === name);
        assert.ok(tool, `${name} is missing`);
        assert.equal(tool.title, title, name);
        assert.ok(tool.description, `${name} needs a description`);
        assert.deepEqual(
          tool.annotations,
          {
            readOnlyHint,
            destructiveHint,
            ...(name === "start_product_review" ||
            name === "update_product_review_conversation"
              ? { idempotentHint: false }
              : name === "show_product_review"
                ? { idempotentHint: true }
                : {}),
            openWorldHint: name !== "get_profile",
          },
          name,
        );
        assert.deepEqual(
          tool._meta?.securitySchemes,
          [{ type: "oauth2", scopes: ["use:nemlig-assistant"] }],
          name,
        );
        const properties =
          (
            tool.inputSchema as {
              properties?: Record<string, { description?: string }>;
            }
          ).properties ?? {};
        assert.deepEqual(
          Object.keys(properties).sort(),
          [...inputs].sort(),
          `${name} inputs drifted`,
        );
        for (const input of inputs) {
          assert.ok(
            properties[input]?.description,
            `${name}.${input} needs plain-language guidance`,
          );
        }
      }
      // Tool descriptions must explain protocol formats; user-facing titles need not.
      assert.doesNotMatch(
        tools.map(({ title }) => title).join("\n"),
        /\buuid\b/iu,
      );
      const catalogText = tools
        .flatMap(({ name, title, description, inputSchema }) => {
          const properties =
            (
              inputSchema as {
                properties?: Record<string, { description?: string }>;
              }
            ).properties ?? {};
          return [
            name,
            title,
            description,
            ...Object.entries(properties).flatMap(([input, schema]) => [
              input,
              schema.description,
            ]),
          ];
        })
        .join("\n");
      for (const name of formerToolNames) {
        assert.equal(
          tools.some((tool) => tool.name === name),
          false,
          name,
        );
      }
      assert.doesNotMatch(
        catalogText,
        /\b(?:immutable snapshot|department_id|internal status)\b/iu,
      );
      assert.equal(
        tools.some((tool) =>
          /recipe|checkout|order|pay|purchase/iu.test(tool.name),
        ),
        false,
      );
      const result = await mcp.callTool({
        name: "show_my_basket",
        arguments: {},
      });
      assert.equal(result.isError, true);
      const content = result.content as Array<{ type: string; text?: string }>;
      assert.match(content[0]?.text ?? "", /credentials configured/);
    },
  );
});

test("direct basket mode routes selection and abandon without shopping-list calls", async () => {
  let listCalls = 0;
  let mutations = 0;
  const provider = fakeClient({
    listShoppingLists: async () => {
      listCalls++;
      throw new Error("direct mode must not list shopping lists");
    },
    createShoppingList: async () => {
      listCalls++;
      throw new Error("direct mode must not create shopping lists");
    },
    updateShoppingListProduct: async () => {
      listCalls++;
      throw new Error("direct mode must not edit shopping lists");
    },
    deleteShoppingList: async () => {
      listCalls++;
      throw new Error("direct mode must not delete shopping lists");
    },
    addManyToCart: async () => {
      mutations++;
      throw new Error("selection and abandon must not mutate basket");
    },
  });
  await withMcpClient(
    createMcpServer(provider, testCredentials),
    async (mcp) => {
      const started = await mcp.callTool({
        name: "start_product_review",
        arguments: {
          items: [{ product_id: 7, quantity: 2 }],
        },
      });
      assert.equal(started.isError, undefined, toolText(started));
      const review = (
        started.structuredContent as {
          review: ProductReviewSnapshot;
        }
      ).review;
      assert.equal(review.basketMode, "direct-basket");
      assert.ok(review.draftId);
      assert.ok(review.reviewContextId);
      const staleContext = await mcp.callTool({
        name: "update_product_review_conversation",
        arguments: {
          draft_id: review.draftId,
          review_context_id: randomUUID(),
          action: { kind: "show" },
        },
      });
      assert.equal(staleContext.isError, true);
      assert.equal(listCalls, 0);
      assert.equal(mutations, 0);
      const abandoned = await mcp.callTool({
        name: "update_product_review",
        arguments: {
          draft_id: review.draftId,
          review_context_id: review.reviewContextId,
          action: { kind: "abandon_draft" },
        },
      });
      assert.equal(abandoned.isError, undefined, toolText(abandoned));
      assert.deepEqual(abandoned.structuredContent, { ended: true });
      const lost = await mcp.callTool({
        name: "start_product_review",
        arguments: { items: [{ product_id: 8, quantity: 1 }] },
      });
      assert.equal(lost.isError, undefined, toolText(lost));
      const lostDraft = (
        lost.structuredContent as { review: ProductReviewSnapshot }
      ).review;
      await withMcpClient(
        createMcpServer(provider, testCredentials),
        async (restarted) => {
          const stale = await restarted.callTool({
            name: "update_product_review_conversation",
            arguments: {
              draft_id: lostDraft.draftId,
              review_context_id: lostDraft.reviewContextId,
              action: { kind: "show" },
            },
          });
          assert.equal(stale.isError, true);
        },
      );
    },
  );
  assert.equal(listCalls, 0);
  assert.equal(mutations, 0);
});

test("production MCP inventory is exact", async () => {
  const expected = Object.values(productionToolInventory).flat().sort();
  await withMcpClient(
    createMcpServer(fakeClient(), testCredentials, process.env, {
      principalKey: "production-inventory-test",
      policyRevision: "test",
      localBasketCapability: "test-capability",
    }),
    async (mcp) => {
      const tools = (await mcp.listTools()).tools;
      assert.deepEqual(tools.map((tool) => tool.name).sort(), expected);
      const resources = (await mcp.listResources()).resources;
      assertProductionInventory(tools, resources);
    },
  );
});

test("retired MCP calls reject before the Nemlig client", async () => {
  let calls = 0;
  const unexpected = async (): Promise<never> => {
    calls += 1;
    throw new Error("unexpected Nemlig call");
  };
  const client = fakeClient({
    isLoggedIn: () => {
      calls += 1;
      return true;
    },
    login: unexpected,
    searchProducts: unexpected,
    getProduct: unexpected,
    getFreshProduct: unexpected,
    listFavorites: unexpected,
    listDepartments: unexpected,
    browseDepartment: unexpected,
    getCart: unexpected,
    addToCart: unexpected,
  });
  await withMcpClient(createMcpServer(client, testCredentials), async (mcp) => {
    for (const name of formerToolNames) {
      await assert.rejects(
        mcp.callTool({ name, arguments: {} }),
        /not found/iu,
        name,
      );
    }
  });
  assert.equal(calls, 0);
});

test("service acceptance exposes only its fixed read-only tool inventory", async () => {
  assert.equal(
    (serviceAcceptanceToolInventory as readonly string[]).includes(
      "show_my_basket",
    ),
    true,
  );
  assert.equal(
    (serviceAcceptanceToolInventory as readonly string[]).includes(
      "choose_products_visually",
    ),
    false,
  );
  let calls = 0;
  const unexpected = async (): Promise<never> => {
    calls += 1;
    throw new Error("unexpected Nemlig call");
  };
  const client = fakeClient({
    isLoggedIn: () => {
      calls += 1;
      return true;
    },
    login: unexpected,
    searchProducts: unexpected,
    getProduct: unexpected,
    getFreshProduct: unexpected,
    listFavorites: unexpected,
    listDepartments: unexpected,
    browseDepartment: unexpected,
    getCart: unexpected,
    addToCart: unexpected,
  });
  for (const expectedVariant of [
    serviceAcceptanceToolInventory,
    serviceAcceptanceToolInventory,
  ] as const) {
    await withMcpClient(
      createMcpServer(client, testCredentials, undefined, {
        principalKey: "s".repeat(32),
        policyRevision: "service",
        kind: "service",
      }),
      async (mcp) => {
        const expected = expectedVariant;
        assert.deepEqual(
          (await mcp.listTools()).tools.map(({ name }) => name).sort(),
          [...expected].sort(),
        );
        assert.deepEqual(
          (await mcp.listResources()).resources,
          expectedProductViewerResources,
        );
        await assert.rejects(
          mcp.readResource({ uri: "ui://nemlig/product-viewer-v-old.html" }),
          /resource/iu,
        );
        await assert.rejects(
          mcp.callTool({ name: "get_nemlig_diagnostics", arguments: {} }),
          /not found/iu,
        );
        await assert.rejects(
          mcp.callTool({
            name: "add_approved_items",
            arguments: {
              approved_review: "00000000-0000-4000-8000-000000000000",
            },
          }),
          /not found/iu,
        );
      },
    );
  }
  assert.equal(calls, 0);
});

test("MCP hides generic provider failure details", async () => {
  const providerSecret = "provider-secret-should-not-reach-mcp";
  await withMcpClient(
    createMcpServer(
      fakeClient({
        searchProducts: async () => {
          throw new Error(providerSecret);
        },
      }),
      testCredentials,
    ),
    async (mcp) => {
      const result = await mcp.callTool({
        name: "find_groceries",
        arguments: { search_term: "mælk", result_count: 1 },
      });
      assert.equal(result.isError, true);
      assert.equal(toolText(result), "find_groceries failed.");
      assert.doesNotMatch(toolText(result), new RegExp(providerSecret));
    },
  );
});

test("connection guidance uses URL elicitation only when explicitly supported", async () => {
  await withMcpClient(
    createMcpServer(fakeClient(), async () => undefined),
    async (mcp) => {
      const result = await mcp.callTool({
        name: "check_nemlig_connection",
        arguments: {},
      });
      assert.deepEqual(
        result.structuredContent,
        { status: "connection_required", connection_url: NEMLIG_CONNECT_URL },
        JSON.stringify(result),
      );
    },
  );

  let elicitation: unknown;
  await withMcpClient(
    createMcpServer(fakeClient(), async () => undefined),
    async (client) => {
      client.setRequestHandler("elicitation/create", async (request) => {
        elicitation = request.params;
        return { action: "accept" };
      });
      const result = await client.callTool({
        name: "check_nemlig_connection",
        arguments: {},
      });
      assert.deepEqual(
        result.structuredContent,
        { status: "connection_required", connection_url: NEMLIG_CONNECT_URL },
        JSON.stringify(result),
      );
      assert.deepEqual(elicitation, {
        mode: "url",
        message:
          "Open the secure Nemlig connection page. Do not enter your password in chat.",
        url: NEMLIG_CONNECT_URL,
      });
    },
    { elicitation: { url: {} } },
  );
});

test("connection status verifies Nemlig and does not trust OAuth context alone", async () => {
  const client = fakeClient({
    getCart: async () => {
      throw new NemligError("Nemlig unavailable");
    },
  });
  await withMcpClient(
    createMcpServer(client, testCredentials, undefined, {
      principalKey: "p".repeat(32),
      policyRevision: "test",
    }),
    async (mcp) => {
      const result = await mcp.callTool({
        name: "check_nemlig_connection",
        arguments: {},
      });
      assert.deepEqual(result.structuredContent, {
        status: "provider_unavailable",
        connection_url: NEMLIG_CONNECT_URL,
      });
    },
  );

  await withMcpClient(
    createMcpServer(fakeClient(), async () => ({
      username: "owner@example.test",
      password: "secret",
    })),
    async (mcp) => {
      const result = await mcp.callTool({
        name: "check_nemlig_connection",
        arguments: {},
      });
      assert.deepEqual(result.structuredContent, {
        status: "connected",
        connection_url: NEMLIG_CONNECT_URL,
      });
    },
  );
});

test("MCP find_groceries authenticates first and retries once on a later expired-session response", async () => {
  let calls = 0;
  let logins = 0;
  const client = fakeClient({
    isLoggedIn: () => true,
    login: async () => {
      logins += 1;
    },
    searchProducts: async () => {
      calls += 1;
      if (calls === 1) {
        throw new NemligError("Search failed", 401);
      }
      return [product];
    },
  });
  await withMcpClient(createMcpServer(client, testCredentials), async (mcp) => {
    const result = await mcp.callTool({
      name: "find_groceries",
      arguments: { search_term: "mælk", result_count: 1 },
    });
    assert.notEqual(result.isError, true, toolText(result));
    const returned = (
      result.structuredContent as { result: Array<{ id: number }> }
    ).result;
    assert.deepEqual(
      returned.map(({ id }) => id),
      [7],
    );
  });
  assert.equal(calls, 2);
  assert.equal(logins, 1);
});

test("MCP distinguishes a successful empty salmiak search from an upstream HTTP 500", async () => {
  const callSearch = async (status: number) => {
    const calls: string[] = [];
    const fetcher: typeof fetch = async (input) => {
      const url = new URL(String(input));
      calls.push(url.href);
      const json = (value: unknown, responseStatus = 200) =>
        new Response(JSON.stringify(value), {
          status: responseStatus,
          headers: { "content-type": "application/json" },
        });
      if (url.pathname.endsWith("/AntiForgery")) {
        const headers = new Headers({ "content-type": "application/json" });
        headers.append("set-cookie", "XSRF-TOKEN=fixture-xsrf; Path=/; Secure");
        headers.append(
          "set-cookie",
          "XSRF-COOKIE-TOKEN=fixture-cookie; Path=/; Secure",
        );
        return new Response(
          JSON.stringify({ Header: "X-XSRF-TOKEN", Value: "fixture-xsrf" }),
          { headers },
        );
      }
      if (url.pathname.endsWith("/login")) {
        return json({ RedirectUrl: "/" });
      }
      if (url.pathname.endsWith("/Token")) {
        return json({ access_token: "fixture-token" });
      }
      if (url.pathname.endsWith("/v2/AppSettings/Website")) {
        return json({
          CombinedProductsAndSitecoreTimestamp: "fixture-products",
          SitecorePublishedStamp: "fixture-site",
        });
      }
      if (url.pathname.endsWith("/user/GetCurrentUser")) {
        return json({ DebitorId: 42 });
      }
      if (url.pathname.endsWith("/basket/GetBasket")) {
        return json({
          TimeslotUtc: "2026092915-60-240",
          DeliveryTimeSlot: { Id: "7" },
          DeliveryZoneId: 9,
        });
      }
      if (
        url.origin + url.pathname ===
        "https://webapi.prod.knl.nemlig.it/productbff/api/v2/web/search/products"
      ) {
        assert.equal(url.searchParams.get("query"), "salmiak");
        return json({ searchResult: { items: [] } }, status);
      }
      if (url.origin + url.pathname === `${SEARCH_GATEWAY_URL}/quick`) {
        return json({ Categories: [] });
      }
      throw new Error(`Unexpected fixture request: ${url.pathname}`);
    };
    return withMcpClient(
      createMcpServer(new NemligClient(fetcher), testCredentials),
      async (mcp) => {
        const tool = (await mcp.listTools()).tools.find(
          (item) => item.name === "find_groceries",
        );
        assert.match(
          tool?.description ?? "",
          /not tied to the current temporary draft or an alternative target/u,
        );
        return {
          result: await mcp.callTool({
            name: "find_groceries",
            arguments: { search_term: "salmiak" },
          }),
          calls,
        };
      },
    );
  };

  const empty = await callSearch(200);
  assert.equal(empty.result.isError, undefined, toolText(empty.result));
  assert.deepEqual(
    (empty.result.structuredContent as { result: unknown[] }).result,
    [],
  );
  assert.match(toolText(empty.result), /No products found/u);
  assert.equal(
    empty.calls.filter((url) => url.includes("/search/products?")).length,
    1,
  );
  assert.equal(empty.calls.filter((url) => url.includes("/quick?")).length, 1);

  const failed = await callSearch(500);
  assert.equal(failed.result.isError, true);
  assert.equal(toolText(failed.result), "Search products failed (HTTP 500).");
  assert.equal(
    failed.calls.filter((url) => url.includes("/search/products?")).length,
    1,
  );
  assert.equal(
    failed.calls.filter((url) => url.includes("/quick?")).length,
    0,
    "a primary HTTP failure is not retried as a different search or converted to empty",
  );
});

test("every MCP tool has complete schemas, accurate annotations, and safe server instructions", async () => {
  await withMcpClient(
    createMcpServer(fakeClient(), testCredentials),
    async (mcp) => {
      const tools = (await mcp.listTools()).tools;
      for (const tool of tools) {
        assert.ok(tool.title, `${tool.name} needs a title`);
        assert.ok(tool.description, `${tool.name} needs a description`);
        assert.ok(tool.inputSchema, `${tool.name} needs an input schema`);
        assert.ok(tool.outputSchema, `${tool.name} needs an output schema`);
        assert.ok(tool.annotations, `${tool.name} needs annotations`);
      }
      const byName = new Map(tools.map((tool) => [tool.name, tool]));
      for (const name of [
        "start_product_review",
        "update_product_review",
        "submit_product_review",
      ]) {
        const advertised = JSON.stringify(byName.get(name)?.outputSchema);
        assert.match(advertised, /"draftExpiresAt"/u, name);
        assert.match(advertised, /"reviewContextId"/u, name);
        assert.match(advertised, /"items"/u, name);
      }
      for (const name of [
        "find_groceries",
        "check_nemlig_connection",
        "show_my_basket",
      ]) {
        assert.equal(byName.get(name)?.annotations?.readOnlyHint, true, name);
        assert.equal(
          byName.get(name)?.annotations?.destructiveHint,
          false,
          name,
        );
      }
      for (const name of [
        "start_product_review",
        "update_product_review_conversation",
        "submit_product_review_conversation",
      ]) {
        assert.equal(byName.get(name)?.annotations?.readOnlyHint, false, name);
        assert.equal(
          byName.get(name)?.annotations?.destructiveHint,
          false,
          name,
        );
      }
      assert.match(
        mcp.getInstructions() ?? "",
        /^Search Nemlig products with find_groceries/u,
      );
      assert.equal(
        (mcp.getInstructions() ?? "").includes("Current release:"),
        false,
      );
      assert.equal(
        (mcp.getInstructions() ?? "").includes(NEMLIG_VERSION),
        false,
      );
      assert.equal(
        (mcp.getInstructions() ?? "").includes(NEMLIG_CODENAME),
        false,
      );
      assert.match(
        mcp.getInstructions() ?? "",
        /wait for separate explicit confirmation/u,
      );
      assert.match(mcp.getInstructions() ?? "", /Edits affect only the draft/u);
      assert.match(
        mcp.getInstructions() ?? "",
        /When users choose exact products and quantities.*temporary process-local draft/u,
      );
      assert.match(
        mcp.getInstructions() ?? "",
        /Saved Nemlig shopping lists are read-only sources/u,
      );
      assert.doesNotMatch(
        JSON.stringify({ tools, instructions: mcp.getInstructions() }),
        /password|cookie|bearer|access[_-]?token|api[_-]?key|session[_-]?id/iu,
      );
    },
  );
});

test("authenticated HTTP request context preserves stdio tool and resource metadata", async () => {
  await withMcpClient(
    createMcpServer(fakeClient(), testCredentials),
    async (stdio) => {
      await withMcpClient(
        createMcpServer(fakeClient(), testCredentials, undefined, {
          principalKey: "auth0|owner",
          policyRevision: "test-v1",
        }),
        async (http) => {
          const stdioTools = await stdio.listTools();
          const httpTools = await http.listTools();
          assert.deepEqual(
            httpTools.tools.map(({ name }) => name),
            stdioTools.tools.map(({ name }) => name),
          );
          const stdioShow = stdioTools.tools.find(
            ({ name }) => name === "show_product_review",
          );
          const httpShow = httpTools.tools.find(
            ({ name }) => name === "show_product_review",
          );
          assert.equal(
            (stdioShow?._meta as { ui?: { resourceUri?: string } } | undefined)
              ?.ui?.resourceUri,
            undefined,
          );
          assert.equal(
            (httpShow?._meta as { ui?: { resourceUri?: string } } | undefined)
              ?.ui?.resourceUri,
            PRODUCT_VIEWER_RESOURCE_URI,
          );
          const expectedResources = expectedProductViewerResources;
          assert.deepEqual(
            (await stdio.listResources()).resources,
            expectedResources,
          );
          assert.deepEqual(
            (await http.listResources()).resources,
            expectedResources,
          );
          assert.equal(http.getInstructions(), stdio.getInstructions());
        },
      );
    },
  );
});

test("hosted review binds the fresh URI by default and the previous shell stays compatible", async () => {
  const trialUri = "ui://nemlig/shell-v2.html";
  await withMcpClient(
    createMcpServer(
      fakeClient(),
      testCredentials,
      {},
      { principalKey: "trial-owner", policyRevision: "test-v1" },
    ),
    async (mcp) => {
      const tools = (await mcp.listTools()).tools;
      const show = tools.find(({ name }) => name === "show_product_review");
      assert.deepEqual(show?._meta?.ui, {
        resourceUri: trialUri,
        visibility: ["model"],
      });
      assert.equal(show?._meta?.["openai/outputTemplate"], trialUri);
      const original = await mcp.readResource({
        uri: "ui://nemlig/shell.html",
      });
      const trial = await mcp.readResource({ uri: trialUri });
      assert.deepEqual(trial.contents[0]?._meta, expectedViewerMeta);
      assert.deepEqual(trial.contents, [
        { ...original.contents[0], uri: trialUri },
      ]);
    },
  );
});

test("MCP distinguishes the Local basket from the actual Nemlig basket", async () => {
  await withMcpClient(
    createMcpServer(fakeClient(), testCredentials),
    async (mcp) => {
      const tools = new Map(
        (await mcp.listTools()).tools.map((tool) => [
          tool.name,
          tool.description ?? "",
        ]),
      );
      const instructions = mcp.getInstructions() ?? "";
      assert.match(
        instructions,
        /Saved Nemlig shopping lists are read-only sources/u,
      );
      assert.match(instructions, /temporary process-local draft/u);
      assert.match(instructions, /wait for separate explicit confirmation/u);
      assert.match(
        instructions,
        /Never partially decrease, replace, swap, check out, pay, order/u,
      );
      assert.match(
        instructions,
        /Only explicit Submit may add products to the actual basket/u,
      );
      assert.match(
        tools.get("find_groceries") ?? "",
        /current Nemlig catalogue independently/u,
      );
      assert.match(tools.get("show_my_basket") ?? "", /actual Nemlig basket/u);
      assert.match(
        tools.get("start_product_review") ?? "",
        /temporary process-local draft/u,
      );
      assert.match(
        tools.get("update_product_review_conversation") ?? "",
        /Update the exact temporary draft/u,
      );
      assert.match(
        tools.get("submit_product_review_conversation") ?? "",
        /Use only after the user clearly requests or explicitly approves adding the exact reviewed draft products and quantities/u,
      );
      assert.equal(
        (await mcp.listResources()).resources[0]?.uri,
        PRODUCT_VIEWER_RESOURCE_URI,
      );
      const viewer = await mcp.readResource({
        uri: PRODUCT_VIEWER_RESOURCE_URI,
      });
      assert.deepEqual(viewer.contents[0]?._meta?.["openai/widgetCSP"], {
        connect_domains: ["https://nemlig-mcp.broesby.dk"],
        resource_domains: [
          "https://nemlig-mcp.broesby.dk",
          "https://nemlig.com",
          "https://www.nemlig.com",
          "https://product-images.nemlig.io",
        ],
      });
      assert.equal(viewer.contents[0]?.mimeType, "text/html;profile=mcp-app");
      assert.ok(viewer.contents[0] && "text" in viewer.contents[0]);
      if (viewer.contents[0] && "text" in viewer.contents[0]) {
        assert.match(viewer.contents[0].text, /nemlig-viewer-shell/u);
        assert.equal(viewer.contents[0].text, readProductViewerArtifact().html);
      }
      for (const uri of RETIRED_PRODUCT_VIEWER_RESOURCE_URIS) {
        const retiredViewer = await mcp.readResource({ uri });
        assert.equal(
          retiredViewer.contents[0]?.mimeType,
          "text/html;profile=mcp-app",
          uri,
        );
        assert.ok(
          retiredViewer.contents[0] && "text" in retiredViewer.contents[0],
          uri,
        );
        if (retiredViewer.contents[0] && "text" in retiredViewer.contents[0]) {
          assert.match(retiredViewer.contents[0].text, /read-only/u, uri);
          assert.doesNotMatch(
            retiredViewer.contents[0].text,
            /<button|tools\/call|callTool|fetch\(/iu,
            uri,
          );
        }
      }
      assert.match(
        JSON.stringify(
          (await mcp.listTools()).tools.find(
            (tool) => tool.name === "find_groceries",
          )?.inputSchema,
        ),
        /concise Danish catalogue phrase/u,
      );
    },
  );
});

test("visual product discovery routes exact fixture results into the local selection viewer", async () => {
  const fixtureProducts = [
    {
      ...product,
      id: 401,
      name: "Conference pear",
      isDairy: false,
      isRefrigerated: false,
    },
    {
      ...product,
      id: 402,
      name: "Organic banana",
      isDairy: false,
      isRefrigerated: false,
    },
  ];
  let searchCalls = 0;
  let startCalls = 0;
  let basketReads = 0;
  let basketWrites = 0;
  const provider = fakeClient({
    searchProducts: async (query) => {
      searchCalls++;
      assert.equal(query, "pear and banana");
      return fixtureProducts;
    },
    getProduct: async (id) =>
      fixtureProducts.find(({ id: candidateId }) => candidateId === id) ??
      fixtureProducts[0],
    getCart: async () => {
      basketReads++;
      throw new Error("visual selection must not read the actual basket");
    },
    addToCart: async () => {
      basketWrites++;
      throw new Error("visual selection must not write to the actual basket");
    },
  });

  await withMcpClient(
    createMcpServer(provider, testCredentials),
    async (mcp) => {
      const originalCallTool = mcp.callTool.bind(mcp);
      mcp.callTool = async (params, options) => {
        if (params.name === "start_product_review") {
          startCalls++;
        }
        return originalCallTool(params, options);
      };
      const found = await mcp.callTool({
        name: "find_groceries",
        arguments: { search_term: "pear and banana" },
      });
      assert.equal(found.isError, undefined, toolText(found));
      const ids = (
        found.structuredContent as { result: Array<{ id: number }> }
      ).result.map(({ id }) => id);
      assert.deepEqual(ids, [401, 402]);
      const searchTool = (await mcp.listTools()).tools.find(
        ({ name }) => name === "find_groceries",
      );
      const startTool = (await mcp.listTools()).tools.find(
        ({ name }) => name === "start_product_review",
      );
      assert.equal(
        (searchTool?._meta as { ui?: { resourceUri?: string } } | undefined)?.ui
          ?.resourceUri,
        undefined,
      );
      assert.equal(
        (startTool?._meta as { ui?: { resourceUri?: string } } | undefined)?.ui
          ?.resourceUri,
        undefined,
      );
      assert.deepEqual(
        (startTool?._meta as { ui?: { visibility?: string[] } } | undefined)?.ui
          ?.visibility,
        ["model"],
      );

      const started = await mcp.callTool({
        name: "start_product_review",
        arguments: {
          items: ids.map((product_id) => ({ product_id, quantity: 1 })),
        },
      });
      assert.equal(started.isError, undefined, toolText(started));
      const initial = (
        started.structuredContent as { review: ProductReviewSnapshot }
      ).review;
      assert.deepEqual(
        initial.items.map(({ product_id, state }) => [product_id, state]),
        [
          [401, "ready"],
          [402, "ready"],
        ],
      );
      assert.match(toolText(started), /Green pear|pear/u);
      const shown = await mcp.callTool({
        name: "update_product_review_conversation",
        arguments: {
          draft_id: initial.draftId,
          review_context_id: initial.reviewContextId,
          action: { kind: "show" },
        },
      });
      assert.equal(shown.isError, undefined, toolText(shown));
      const current = (
        shown.structuredContent as { review: ProductReviewSnapshot }
      ).review;
      assert.deepEqual(
        current.items.map(({ product_id, state }) => [product_id, state]),
        [
          [401, "ready"],
          [402, "ready"],
        ],
      );
    },
  );
  assert.equal(searchCalls, 1);
  assert.equal(startCalls, 1);
  assert.equal(basketReads, 0);
  assert.equal(basketWrites, 0);
});

test("MCP basket viewer uses basket summaries without fetching product details", async () => {
  let productReads = 0;
  const client = fakeClient({
    getCart: async () => ({
      ...basket,
      items: [{ id: 44, name: "Banan", quantity: 3, total: 7.5 }],
    }),
    getProduct: async () => {
      productReads += 1;
      throw new Error("product lookup must not run while rendering a basket");
    },
  });
  await withMcpClient(createMcpServer(client, testCredentials), async (mcp) => {
    const result = await mcp.callTool({
      name: "show_my_basket",
      arguments: {},
    });
    assert.notEqual(result.isError, true, toolText(result));
    const views = (
      result.structuredContent as {
        views: Array<{
          context: string;
          product: { id: number; price?: number; available?: boolean };
          basket: { quantity: number; line_total: number };
        }>;
      }
    ).views;
    assert.equal(views[0]?.context, "basket");
    assert.equal(views[0]?.product.id, 44);
    assert.equal(views[0]?.product.price, undefined);
    assert.equal(views[0]?.product.available, undefined);
    assert.equal(views[0]?.basket.quantity, 3);
    assert.equal(views[0]?.basket.line_total, 7.5);
  });
  assert.equal(productReads, 0);
});

test("retired Local Basket targets and actions reject without provider access", async () => {
  let providerReads = 0;
  let providerWrites = 0;
  const client = {
    ...fakeClient(),
    providerIdentity: () => "account-1",
    listShoppingLists: async () => {
      providerReads += 1;
      return [{ id: 44, name: "Family", productCount: 2 }];
    },
    getShoppingList: async () => {
      providerReads += 1;
      throw new Error("unexpected saved-list read");
    },
    addShoppingListToCart: async () => {
      providerWrites += 1;
      throw new Error("unexpected transfer");
    },
  };
  await withMcpClient(createMcpServer(client, testCredentials), async (mcp) => {
    const retiredCalls = [
      [
        "update_product_review",
        {
          basket_id: "00000000-0000-4000-8000-000000000099",
          action: { kind: "show" },
        },
      ],
      [
        "update_product_review",
        { shopping_list_id: 44, action: { kind: "delete" } },
      ],
      [
        "update_product_review_conversation",
        {
          draft_id: "00000000-0000-4000-8000-000000000099",
          action: { kind: "heartbeat" },
        },
      ],
      [
        "submit_product_review",
        {
          basket_id: "00000000-0000-4000-8000-000000000099",
          submission_id: "00000000-0000-4000-8000-000000000002",
        },
      ],
    ] as const;
    for (const [name, arguments_] of retiredCalls) {
      const result = await mcp.callTool({ name, arguments: arguments_ });
      assert.equal(result.isError, true, `${name}: ${toolText(result)}`);
    }
  });
  assert.equal(providerReads, 0);
  assert.equal(providerWrites, 0);
});

test("explicit list action opens native list discovery without a provider write", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    if (!url.startsWith("http://local-basket-state.internal/")) {
      return originalFetch(input, init);
    }
    const command = JSON.parse(String(init?.body)) as { kind?: string };
    if (command.kind === "selection") {
      return Response.json(null);
    }
    if (command.kind === "list") {
      return Response.json([]);
    }
    throw new Error(`unexpected local basket command: ${command.kind}`);
  };
  const context = {
    principalKey: "p".repeat(32),
    policyRevision: "policy-1",
    localBasketCapability: "capability-for-this-request",
  };
  const requestMeta = { "openai/session": "fresh-session" };
  const provider = Object.assign(fakeClient(), {
    providerIdentity: () => "account-1",
    listShoppingLists: async () => [],
  });

  try {
    await withMcpClient(
      createMcpServer(provider, async () => undefined, undefined, context),
      async (mcp) => {
        const nativeLists = await mcp.callTool({
          name: "start_product_review",
          _meta: requestMeta,
          arguments: {},
        });
        assert.equal(nativeLists.isError, undefined, toolText(nativeLists));
        assert.deepEqual(nativeLists.structuredContent, {
          shoppingLists: [],
          selectedShoppingListId: null,
          selectionRequired: true,
        });

        const picker = await mcp.callTool({
          name: "update_product_review_conversation",
          _meta: requestMeta,
          arguments: { action: { kind: "show" } },
        });
        assert.equal(picker.isError, undefined, toolText(picker));
        assert.deepEqual(picker.structuredContent, { unavailable: true });
        const explicitPicker = await mcp.callTool({
          name: "update_product_review_conversation",
          _meta: requestMeta,
          arguments: { action: { kind: "list" } },
        });
        assert.equal(
          explicitPicker.isError,
          undefined,
          toolText(explicitPicker),
        );
        assert.deepEqual(explicitPicker.structuredContent, {
          shoppingLists: [],
          selectedShoppingListId: null,
          selectionRequired: true,
        });
      },
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("model-visible product images allow only observed Nemlig HTTPS origins", () => {
  assert.equal(
    safeNemligImageUrl("https://nemlig.com/scommerce/images/milk.jpg?i=1"),
    "https://nemlig.com/scommerce/images/milk.jpg?i=1",
  );
  assert.equal(
    safeNemligImageUrl("https://www.nemlig.com/scommerce/images/milk.jpg?i=1"),
    "https://www.nemlig.com/scommerce/images/milk.jpg?i=1",
  );
  const storefrontImage = "https://product-images.nemlig.io/103368.webp";
  assert.equal(safeNemligImageUrl(storefrontImage), storefrontImage);
  assert.ok(
    PRODUCT_VIEWER_RESOURCE_DOMAINS.includes(new URL(storefrontImage).origin),
  );
  for (const value of [
    "https://product-images.nemlig.io.example.org/103368.webp",
    "http://product-images.nemlig.io/103368.webp",
    "http://www.nemlig.com/image.jpg",
    "https://nemlig.com.evil.test/image.jpg",
    "https://images.test/image.jpg",
    "not a url",
    undefined,
  ]) {
    assert.equal(safeNemligImageUrl(value), undefined);
  }
});

test("retired MCP feature request is unavailable and has no Nemlig side effect", async () => {
  const client = fakeClient({
    getCart: async () => {
      throw new Error("unexpected basket read");
    },
    addToCart: async () => {
      throw new Error("unexpected basket mutation");
    },
  });
  await withMcpClient(
    createMcpServer(client, async () => undefined, undefined),
    async (mcp) => {
      assert.equal(
        (await mcp.listTools()).tools.some(
          (tool) => tool.name === "suggest_an_improvement",
        ),
        false,
      );
      await assert.rejects(
        mcp.callTool({
          name: "suggest_an_improvement",
          arguments: {
            title: "Prefer discounted favorites",
            summary: "Choose discounted favorites first.",
            acceptance_criteria: ["Search favorites first"],
          },
        }),
        /not found/iu,
      );
    },
  );
});

test("legacy raw visual chooser is unavailable", async () => {
  await withMcpClient(
    createMcpServer(fakeClient(), testCredentials),
    async (mcp) => {
      await assert.rejects(
        mcp.callTool({
          name: "choose_products_visually",
          arguments: { search_term: "mælk", result_count: 5 },
        }),
        /not found/iu,
      );
    },
  );
});

test("direct draft loads a read-only source, submits once, and saves the basket separately", async () => {
  let basketWrites = 0;
  let basketListSaves = 0;
  let deferFreshProduct = false;
  let releaseFreshProduct: (() => void) | undefined;
  let notifyFreshProduct: (() => void) | undefined;
  let uncertainNextSubmission = false;
  const sourceItems = new Map([[7, 2]]);
  let current: Basket = {
    items: [{ id: 99, name: "Existing", quantity: 1, total: 2 }],
    productsPrice: 2,
    deliveryPrice: 0,
    numberOfProducts: 1,
    deliveryTime: undefined,
  };
  const state = new Map<string, unknown>();
  const storage: LocalBasketInventoryStorage = {
    async get<T>(key: string) {
      return structuredClone(state.get(key)) as T | undefined;
    },
    async put<T>(key: string, value: T) {
      state.set(key, structuredClone(value));
    },
    async delete(key: string) {
      state.delete(key);
    },
    async setAlarm() {},
    async deleteAlarm() {},
    async transaction<T>(action: (tx: LocalBasketStorageAccess) => Promise<T>) {
      return action(storage);
    },
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    if (!url.startsWith("http://local-basket-state.internal/")) {
      return originalFetch(input, init);
    }
    return handleLocalBasketStateRequest(
      new Request(input, init),
      {
        idFromName: (ownerId) => ownerId,
        get: () => ({
          mutate: (ownerId, command) =>
            mutateOwnerLocalBasketInventory(storage, ownerId, command),
        }),
      },
      async (capability) =>
        capability === "direct-review-capability"
          ? "direct-review-owner"
          : undefined,
    );
  };
  const provider = Object.assign(
    fakeClient({
      getCart: async () => structuredClone(current),
      getFreshProduct: async () => {
        if (deferFreshProduct) {
          notifyFreshProduct?.();
          await new Promise<void>((resolve) => {
            releaseFreshProduct = resolve;
          });
        }
        return product;
      },
      addManyToCart: async (
        additions: Array<{ productId: number; quantity: number }>,
        options?: { beforeDispatch?: (baseline: Basket) => Promise<void> },
      ) => {
        await options?.beforeDispatch?.(structuredClone(current));
        basketWrites++;
        const lines = new Map(current.items.map((item) => [item.id!, item]));
        for (const addition of additions) {
          lines.set(addition.productId, {
            id: addition.productId,
            name: product.name,
            quantity:
              (lines.get(addition.productId)?.quantity ?? 0) +
              addition.quantity,
            total: addition.quantity * product.price!,
          });
        }
        current = { ...current, items: [...lines.values()] };
        if (uncertainNextSubmission) {
          uncertainNextSubmission = false;
          throw new BasketAdditionError(
            "Bulk basket write was sent, but readback is unconfirmed; inspect the basket and do not retry.",
            {
              stage: "readback",
              category: "http",
              httpStatus: 503,
              validationFailuresPresent: true,
            },
          );
        }
        return structuredClone(current);
      },
      listShoppingLists: async () => [
        { id: 55, name: "Read-only source", productCount: 1, totalAmount: 0 },
      ],
      getShoppingList: async (id: number) => ({
        id,
        name: "Read-only source",
        items: [...sourceItems].map(([productId, quantity]) => ({
          productId,
          quantity,
        })),
      }),
      createShoppingListFromBasket: async (options: {
        beforeDispatch?: (baseline: Basket) => Promise<void>;
      }) => {
        await options.beforeDispatch?.(structuredClone(current));
        basketListSaves++;
        return structuredClone(current);
      },
    }),
    { providerIdentity: () => "account-1" },
  );
  const server = (reviews?: ProductReviewService) =>
    createMcpServer(
      provider,
      testCredentials,
      undefined,
      {
        principalKey: "direct-review-owner",
        policyRevision: "direct-review-test",
        localBasketCapability: "direct-review-capability",
      },
      reviews,
    );
  let submittedDraftId: string | undefined;
  let uncertainDraftId: string | undefined;
  try {
    const sharedReviews = new ProductReviewService(provider);
    await withMcpClient(server(sharedReviews), async (mcp) => {
      const loaded = await mcp.callTool({
        name: "start_product_review",
        arguments: { shopping_list_id: 55 },
      });
      assert.equal(loaded.isError, undefined, toolText(loaded));
      let review = (
        loaded.structuredContent as { review: ProductReviewSnapshot }
      ).review;
      submittedDraftId = review.draftId;
      assert.equal(review.basketMode, "direct-basket");
      assert.equal(review.shoppingListId, undefined);
      assert.equal(basketWrites, 0);
      assert.equal(basketListSaves, 0);
      const edited = await mcp.callTool({
        name: "update_product_review_conversation",
        arguments: {
          draft_id: review.draftId,
          review_context_id: review.reviewContextId,
          action: { kind: "quantity", product_id: 7, quantity: 3 },
        },
      });
      assert.equal(edited.isError, undefined, toolText(edited));
      review = (edited.structuredContent as { review: ProductReviewSnapshot })
        .review;
      assert.deepEqual([...sourceItems], [[7, 2]]);
      assert.equal(basketWrites, 0);
      const submissionId = randomUUID();
      const freshProductStarted = new Promise<void>((resolve) => {
        notifyFreshProduct = resolve;
      });
      deferFreshProduct = true;
      const pendingSubmission = mcp.callTool({
        name: "submit_product_review_conversation",
        arguments: {
          draft_id: review.draftId,
          review_context_id: review.reviewContextId,
          submission_id: submissionId,
          reviewed_list: {
            name: review.shoppingListName ?? "Read-only source",
            items: review.items.map(({ product_id, quantity }) => ({
              product_id,
              quantity,
            })),
          },
        },
      });
      await freshProductStarted;
      await withMcpClient(server(sharedReviews), async (displayClient) => {
        const displayedDuringSubmit = await displayClient.callTool({
          name: "show_product_review",
          arguments: {
            draft_id: review.draftId,
            review_context_id: review.reviewContextId,
          },
        });
        assert.equal(
          displayedDuringSubmit.isError,
          undefined,
          toolText(displayedDuringSubmit),
        );
        const pending = (
          displayedDuringSubmit.structuredContent as {
            review: ProductReviewSnapshot;
          }
        ).review;
        assert.equal(pending.draftId, review.draftId);
        assert.equal(pending.reviewContextId, review.reviewContextId);
        assert.equal(pending.operationStatus, "submitting");
        const refreshed = await displayClient.callTool({
          name: "update_product_review",
          arguments: {
            draft_id: review.draftId,
            review_context_id: review.reviewContextId,
            action: { kind: "show" },
          },
        });
        assert.equal(refreshed.isError, undefined, toolText(refreshed));
        assert.equal(
          (refreshed.structuredContent as { review: ProductReviewSnapshot })
            .review.operationStatus,
          "submitting",
        );
      });
      assert.equal(
        basketWrites,
        0,
        "display did not dispatch a pending submit",
      );
      deferFreshProduct = false;
      releaseFreshProduct?.();
      const submitted = await pendingSubmission;
      assert.equal(submitted.isError, undefined, toolText(submitted));
      assert.equal(basketWrites, 1);
      assert.equal(basketListSaves, 0);
      assert.deepEqual(
        current.items.map(({ id, quantity }) => [id, quantity]),
        [
          [99, 1],
          [7, 3],
        ],
      );
      assert.deepEqual([...sourceItems], [[7, 2]]);
      const displayedAfterSubmit = await mcp.callTool({
        name: "show_product_review",
        arguments: {
          draft_id: review.draftId,
          review_context_id: review.reviewContextId,
        },
      });
      assert.equal(
        displayedAfterSubmit.isError,
        undefined,
        toolText(displayedAfterSubmit),
      );
      const confirmed = (
        displayedAfterSubmit.structuredContent as {
          review: ProductReviewSnapshot;
        }
      ).review;
      assert.equal(confirmed.draftId, review.draftId);
      assert.equal(confirmed.reviewContextId, review.reviewContextId);
      assert.equal(confirmed.operationStatus, undefined);
      assert.equal(confirmed.submission?.status, "submitted");
      const displayedAgain = await mcp.callTool({
        name: "show_product_review",
        arguments: {
          draft_id: review.draftId,
          review_context_id: review.reviewContextId,
        },
      });
      assert.deepEqual(
        (displayedAgain.structuredContent as { review: ProductReviewSnapshot })
          .review,
        confirmed,
      );
      assert.equal(
        basketWrites,
        1,
        "display did not renew submission authority",
      );
      const replayedSave = await mcp.callTool({
        name: "save_basket_as_shopping_list",
        arguments: {
          draft_id: review.draftId,
          review_context_id: review.reviewContextId,
          save_id: randomUUID(),
        },
      });
      assert.equal(replayedSave.isError, undefined, toolText(replayedSave));
      assert.equal(
        (replayedSave.structuredContent as { replayed: boolean }).replayed,
        false,
      );
      assert.equal(basketListSaves, 1);
      const saved = await mcp.callTool({
        name: "save_basket_as_shopping_list",
        arguments: {
          draft_id: review.draftId,
          review_context_id: review.reviewContextId,
          save_id: randomUUID(),
        },
      });
      assert.equal(saved.isError, undefined, toolText(saved));
      assert.equal((saved.structuredContent as { saved: boolean }).saved, true);
      assert.equal(
        (saved.structuredContent as { replayed: boolean }).replayed,
        true,
      );
      assert.equal(basketListSaves, 1);
      assert.equal(basketWrites, 1);
      assert.deepEqual(
        current.items.map(({ id, quantity }) => [id, quantity]),
        [
          [99, 1],
          [7, 3],
        ],
      );
      assert.deepEqual([...sourceItems], [[7, 2]]);
      const replayedAfterDraftLoss = await mcp.callTool({
        name: "submit_product_review",
        arguments: {
          draft_id: review.draftId,
          review_context_id: review.reviewContextId,
          submission_id: randomUUID(),
          reviewed_list: {
            name: review.shoppingListName ?? "Read-only source",
            items: review.items.map(({ product_id, quantity }) => ({
              product_id,
              quantity,
            })),
          },
        },
      });
      assert.equal(
        replayedAfterDraftLoss.isError,
        undefined,
        toolText(replayedAfterDraftLoss),
      );
      const replayReceipt = replayedAfterDraftLoss.structuredContent as {
        review?: ProductReviewSnapshot;
        result?: { status: string; operation: string; replayed: boolean };
      };
      assert.equal(replayReceipt.review, undefined);
      assert.equal(replayReceipt.result?.status, "completed");
      assert.equal(replayReceipt.result?.operation, "additions");
      assert.equal(replayReceipt.result?.replayed, true);
      assert.equal(
        basketWrites,
        1,
        "a durable completed receipt did not repeat the provider write",
      );
    });
    await withMcpClient(server(), async (mcp) => {
      const loaded = await mcp.callTool({
        name: "start_product_review",
        arguments: { shopping_list_id: 55 },
      });
      assert.equal(loaded.isError, undefined, toolText(loaded));
      const review = (
        loaded.structuredContent as { review: ProductReviewSnapshot }
      ).review;
      uncertainDraftId = review.draftId;
      uncertainNextSubmission = true;
      const uncertain = await mcp.callTool({
        name: "submit_product_review_conversation",
        arguments: {
          draft_id: review.draftId,
          review_context_id: review.reviewContextId,
          submission_id: randomUUID(),
          reviewed_list: {
            name: review.shoppingListName ?? "Read-only source",
            items: review.items.map(({ product_id, quantity }) => ({
              product_id,
              quantity,
            })),
          },
        },
      });
      assert.equal(uncertain.isError, true, toolText(uncertain));
      assert.match(
        toolText(uncertain),
        /Diagnostic: readback\/http; HTTP 503\./u,
      );
      assert.equal(
        basketWrites,
        2,
        "synthetic uncertain submit attempted once",
      );
      const displayed = await mcp.callTool({
        name: "show_product_review",
        arguments: {
          draft_id: review.draftId,
          review_context_id: review.reviewContextId,
        },
      });
      assert.equal(displayed.isError, undefined, toolText(displayed));
      const uncertainReview = (
        displayed.structuredContent as {
          review: ProductReviewSnapshot;
        }
      ).review;
      assert.equal(uncertainReview.draftId, review.draftId);
      assert.equal(uncertainReview.reviewContextId, review.reviewContextId);
      assert.equal(uncertainReview.submission?.status, "uncertain");
      const replay = await mcp.callTool({
        name: "submit_product_review_conversation",
        arguments: {
          draft_id: review.draftId,
          review_context_id: review.reviewContextId,
          submission_id: randomUUID(),
          reviewed_list: {
            name: review.shoppingListName ?? "Read-only source",
            items: review.items.map(({ product_id, quantity }) => ({
              product_id,
              quantity,
            })),
          },
        },
      });
      assert.equal(replay.isError, true, toolText(replay));
      assert.equal(
        basketWrites,
        2,
        "display did not permit an uncertain replay",
      );
    });
    await withMcpClient(server(), async (mcp) => {
      const inspected = await mcp.callTool({
        name: "show_my_basket",
        arguments: { draft_id: uncertainDraftId },
      });
      assert.equal(inspected.isError, undefined, toolText(inspected));
      const recovery = (
        inspected.structuredContent as {
          recovery: {
            status: string;
            comparison: string;
            retry_allowed: boolean;
            failure: unknown;
            lines: unknown[];
          };
        }
      ).recovery;
      assert.equal(recovery.status, "unconfirmed");
      assert.equal(recovery.comparison, "matches_expected");
      assert.equal(recovery.retry_allowed, false);
      assert.deepEqual(recovery.failure, {
        stage: "readback",
        category: "http",
        httpStatus: 503,
        validationFailuresPresent: true,
      });
      assert.equal(recovery.lines.length, 1);
      assert.equal(
        basketWrites,
        2,
        "restart recovery is read-only even when quantities match",
      );
      const recoveryArgs = {
        review_context_id: randomUUID(),
        items: [{ product_id: 7, quantity: 3 }],
      };
      const fenced = await mcp.callTool({
        name: "recover_product_review",
        arguments: { ...recoveryArgs, draft_id: uncertainDraftId },
      });
      assert.equal(fenced.isError, true);
      assert.match(toolText(fenced), /submission record/u);
      const oldPair = { ...recoveryArgs, draft_id: randomUUID() };
      const recoverInCard = () =>
        mcp.callTool({ name: "recover_product_review", arguments: oldPair });
      const recovered = await recoverInCard();
      assert.equal(recovered.isError, undefined, toolText(recovered));
      const reconnect = await recoverInCard();
      assert.equal(reconnect.isError, undefined, toolText(reconnect));
      assert.deepEqual(
        reconnect.structuredContent,
        recovered.structuredContent,
      );
      const loadedAgain = await mcp.callTool({
        name: "start_product_review",
        arguments: { shopping_list_id: 55 },
      });
      assert.equal(loadedAgain.isError, undefined, toolText(loadedAgain));
      const fresh = (
        loadedAgain.structuredContent as { review: ProductReviewSnapshot }
      ).review;
      assert.ok(fresh.draftId);
      assert.notEqual(fresh.draftId, submittedDraftId);
      assert.deepEqual(
        fresh.items.map(({ product_id, quantity }) => [product_id, quantity]),
        [[7, 2]],
      );
      assert.equal(basketWrites, 2);
      assert.equal(basketListSaves, 1);
      assert.deepEqual([...sourceItems], [[7, 2]]);
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("product search is read-only and selection starts a temporary draft", async () => {
  let creates = 0;
  let basketWrites = 0;
  const provider = Object.assign(
    fakeClient({
      searchProducts: async () => [],
      getCart: async () => {
        basketWrites++;
        throw new Error("unexpected basket access");
      },
      addToCart: async () => {
        basketWrites++;
        throw new Error("unexpected basket write");
      },
    }),
    {
      addShoppingListToCart: async () => {
        basketWrites++;
        throw new Error("unexpected basket transfer");
      },
      createShoppingList: async () => {
        creates++;
        return 99;
      },
    },
  );
  await withMcpClient(
    createMcpServer(provider, testCredentials),
    async (mcp) => {
      const found = await mcp.callTool({
        name: "find_groceries",
        arguments: { search_term: "missing product", result_count: 3 },
      });
      assert.equal(found.isError, undefined, toolText(found));
      assert.deepEqual(
        (found.structuredContent as { result: unknown[] }).result,
        [],
      );
      const started = await mcp.callTool({
        name: "start_product_review",
        arguments: { items: [{ product_id: 7, quantity: 1 }] },
      });
      assert.equal(started.isError, undefined, toolText(started));
      const rejectedStarts = [
        {
          items: [{ product_id: 7, quantity: 1 }],
          creation_id: randomUUID(),
        },
        {
          items: [{ product_id: 7, quantity: 1 }],
          shopping_list_id: 55,
        },
      ];
      for (const arguments_ of rejectedStarts) {
        const rejected = await mcp.callTool({
          name: "start_product_review",
          arguments: arguments_,
        });
        assert.equal(rejected.isError, true, toolText(rejected));
      }
      const missingTarget = await mcp.callTool({
        name: "update_product_review_conversation",
        arguments: { action: { kind: "quantity", product_id: 7, quantity: 2 } },
      });
      assert.equal(missingTarget.isError, true);
      const retiredTarget = await mcp.callTool({
        name: "update_product_review_conversation",
        arguments: { basket_id: randomUUID(), action: { kind: "show" } },
      });
      assert.equal(retiredTarget.isError, true);
      const missingSubmitIdentity = await mcp.callTool({
        name: "submit_product_review_conversation",
        arguments: {
          draft_id: randomUUID(),
          submission_id: randomUUID(),
          reviewed_list: {
            name: "Basket draft",
            items: [{ product_id: 7, quantity: 1 }],
          },
        },
      });
      assert.equal(missingSubmitIdentity.isError, true);
      const retiredDraft = await mcp.callTool({
        name: "update_product_review_conversation",
        arguments: {
          draft_id: randomUUID(),
          action: { kind: "show" },
        },
      });
      assert.equal(retiredDraft.isError, true);
      assert.match(
        mcp.getInstructions() ?? "",
        /temporary process-local draft/u,
      );
      assert.match(mcp.getInstructions() ?? "", /never the source list/u);
    },
  );
  assert.equal(creates, 0);
  assert.equal(basketWrites, 0);
});

test("basket deletion requires a review and consumes confirmation before dispatch", async () => {
  let writes = 0;
  const provider = fakeClient({
    reviewBasketEdit: async () => ({ basket, fingerprint: "reviewed" }),
    applyReviewedBasketEdit: async (edit, fingerprint) => {
      writes++;
      assert.deepEqual(edit, { kind: "clear" });
      assert.equal(fingerprint, "reviewed");
      throw new NemligError("Uncertain write");
    },
  });
  await withMcpClient(
    createMcpServer(provider, testCredentials),
    async (mcp) => {
      const prepare = await mcp.callTool({
        name: "review_basket_deletion",
        arguments: { action: "clear" },
      });
      assert.equal(prepare.isError, undefined, toolText(prepare));
      assert.equal(writes, 0);
      const review_id = (prepare.structuredContent as { review_id: string })
        .review_id;
      const args = { review_id, confirmed: true };
      const declined = await mcp.callTool({
        name: "confirm_basket_deletion",
        arguments: { ...args, confirmed: false },
      });
      assert.equal(declined.isError, true);
      assert.equal(writes, 0);
      const result = await mcp.callTool({
        name: "confirm_basket_deletion",
        arguments: args,
      });
      assert.equal(result.isError, true);
      assert.equal(writes, 1);
      const replay = await mcp.callTool({
        name: "confirm_basket_deletion",
        arguments: args,
      });
      assert.equal(replay.isError, true);
      assert.equal(writes, 1);
    },
  );
});

test("CLI displays the affected line and honors rejection before a removal", async () => {
  const calls: string[] = [];
  const fixture = {
    ...basket,
    items: [{ id: 7, name: "Milk", quantity: 2, total: 25 }],
  };
  const provider = fakeClient({
    reviewBasketEdit: async (edit) => {
      assert.deepEqual(edit, { kind: "remove", productId: 7 });
      return { basket: fixture, fingerprint: "exact" };
    },
    applyReviewedBasketEdit: async () => {
      calls.push("apply");
      return { ...fixture, items: [] };
    },
  });
  for (const approved of [false, true]) {
    const output: string[] = [];
    const program = createProgram({
      client: provider,
      out: (message) => output.push(message),
      confirm: async () => {
        assert.match(output.join("\n"), /2 × Milk \(#7\)/u);
        return approved;
      },
    });
    await program.parseAsync(["remove", "7"], { from: "user" });
    assert.equal(calls.length, approved ? 1 : 0);
    assert.match(output.at(-1) ?? "", approved ? /empty/u : /Cancelled/u);
  }
});

test("hosted basket deletion requires the reviewing conversation", async () => {
  let writes = 0;
  const provider = fakeClient({
    reviewBasketEdit: async () => ({ basket, fingerprint: "exact" }),
    applyReviewedBasketEdit: async () => {
      writes++;
      return basket;
    },
  });
  await withMcpClient(
    createMcpServer(
      provider,
      testCredentials,
      {},
      { principalKey: "owner", policyRevision: "current" },
    ),
    async (mcp) => {
      const prepare = {
        name: "review_basket_deletion",
        arguments: { action: "clear" },
      };
      const missing = await mcp.callTool(prepare);
      assert.equal(missing.isError, true);
      const reviewed = await mcp.callTool({
        ...prepare,
        _meta: { "openai/session": "one" },
      });
      const review_id = (reviewed.structuredContent as { review_id: string })
        .review_id;
      const confirm = {
        name: "confirm_basket_deletion",
        arguments: { confirmed: true, review_id },
      };
      const wrong = await mcp.callTool({
        ...confirm,
        _meta: { "openai/session": "two" },
      });
      assert.equal(wrong.isError, true);
      assert.equal(writes, 0);
      const exact = await mcp.callTool({
        ...confirm,
        _meta: { "openai/session": "one" },
      });
      assert.equal(exact.isError, undefined, toolText(exact));
      assert.equal(writes, 1);
    },
  );
});

test("basket deletion reviews expire before a provider write", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 10000 });
  let writes = 0;
  const provider = fakeClient({
    reviewBasketEdit: async () => ({ basket, fingerprint: "exact" }),
    applyReviewedBasketEdit: async () => {
      writes++;
      return basket;
    },
  });
  const { review_id } = await reviewDeletion(provider, "owner", {
    kind: "clear",
  });
  await assert.rejects(
    confirmDeletion(provider, "owner", randomUUID()),
    /unavailable/u,
  );
  t.mock.timers.tick(300001);
  await assert.rejects(
    confirmDeletion(provider, "owner", review_id),
    /unavailable/u,
  );
  assert.equal(writes, 0);
});

test("the recovery tool returns one editable replacement for an exact unavailable card", async () => {
  const reads: number[] = [];
  const provider = fakeClient({
    getFreshProduct: async (id) => {
      reads.push(id);
      return { ...product, id };
    },
  });
  const server = createMcpServer(provider, testCredentials);
  await withMcpClient(server, async (mcp) => {
    const source = { draft_id: randomUUID(), review_context_id: randomUUID() };
    const args = { ...source, items: [{ product_id: 7, quantity: 3 }] };
    const recover = () =>
      mcp.callTool({ name: "recover_product_review", arguments: args });
    const first = await recover();
    assert.equal(first.isError, undefined, toolText(first));
    const { review } = first.structuredContent as {
      review: ProductReviewSnapshot;
    };
    assert.notEqual(review.draftId, source.draft_id);
    assert.notEqual(review.reviewContextId, source.review_context_id);
    assert.equal(review.items[0]?.quantity, 3);
    const replay = await recover();
    assert.equal(replay.isError, undefined, toolText(replay));
    assert.deepEqual(replay.structuredContent, first.structuredContent);
    assert.deepEqual(reads, [7]);
    const edit = await mcp.callTool({
      name: "update_product_review",
      arguments: {
        draft_id: review.draftId,
        review_context_id: review.reviewContextId,
        action: { kind: "quantity", product_id: 7, quantity: 2 },
      },
    });
    assert.equal(edit.isError, undefined, toolText(edit));
    const stale = await recover();
    assert.equal(stale.isError, true);
    assert.equal(
      (
        await mcp.callTool({
          name: "recover_product_review",
          arguments: { ...args, draft_id: review.draftId },
        })
      ).isError,
      true,
    );
    assert.equal(
      (
        await mcp.callTool({
          name: "recover_product_review",
          arguments: { ...args, review_context_id: review.reviewContextId },
        })
      ).isError,
      true,
    );
    assert.deepEqual(reads, [7]);
  });
});
