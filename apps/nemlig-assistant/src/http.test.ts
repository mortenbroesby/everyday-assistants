import assert from "node:assert/strict";
import type { OAuthMetadata } from "@modelcontextprotocol/server";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { createHttpApp } from "./http.js";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import {
  Auth0InfrastructureError,
  createAuth0Verifier,
  SERVICE_ACCEPTANCE_SCOPE,
  type Auth0Config,
} from "./auth0.js";
import { verifyServiceAcceptanceFeatures } from "./production-acceptance.js";
import {
  attachAdmissionCredential,
  handleGatewayRequest,
} from "./cloudflare-gateway.js";
import {
  admitPrincipalRequest,
  replaceCredentialRecord,
  type PrincipalStorage,
} from "./principal-records.js";
import { parsePrincipalPolicy } from "./principal-policy.js";
import type { ShoppingClient } from "./client.js";
import {
  encryptCredentials,
  type CredentialEnvelope,
} from "./credential-envelope.js";
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { NEMLIG_VERSION } from "./runtime.js";

const ownerSubject = "auth0|owner";
const principalPolicy = parsePrincipalPolicy(
  JSON.stringify({
    schema_version: 3,
    revision: "family-v3",
    owner_subject: ownerSubject,
    principals: [
      { subject: ownerSubject, principal_key: "a".repeat(32), enabled: true },
      { subject: "auth0|guest", principal_key: "b".repeat(32), enabled: true },
    ],
  }),
);

const config: Auth0Config = {
  issuer: new URL("https://tenant.example.test/"),
  audience: "https://nemlig.example.test/mcp",
  principalPolicy,
  requiredScope: "use:nemlig-assistant",
  publicUrl: new URL("https://mcp.example.test/mcp"),
  allowedOrigins: ["https://chatgpt.com"],
  revision: "test-revision",
  host: "127.0.0.1",
  port: 3333,
  credentialKey: Buffer.alloc(32, 9).toString("base64url"),
  credentialKeyVersion: "one",
  serviceAcceptance: { clientId: "service-client" },
};
const oauth: OAuthMetadata = {
  issuer: config.issuer.href,
  authorization_endpoint: new URL("authorize", config.issuer).href,
  token_endpoint: new URL("oauth/token", config.issuer).href,
  registration_endpoint: new URL("oidc/register", config.issuer).href,
  response_types_supported: ["code"],
};

const envelopeHeaders = (value: CredentialEnvelope) => ({
  "x-nemlig-principal-key": value.principal_key,
  "x-nemlig-policy-revision": value.policy_revision,
  "x-nemlig-credential-generation": String(value.generation),
  "x-nemlig-credential-envelope": btoa(JSON.stringify(value)),
});
const familyHeaders = async (token: string) => {
  const guest = token === "guest";
  const value = await encryptCredentials(
    {
      username: guest ? "guest@example.test" : "owner@example.test",
      password: guest ? "guest-secret" : "owner-secret",
    },
    {
      principalKey: (guest ? "b" : "a").repeat(32),
      policyRevision: principalPolicy.revision,
      keyVersion: config.credentialKeyVersion,
      generation: 1,
    },
    config.credentialKey,
  );
  return { authorization: `Bearer ${token}`, ...envelopeHeaders(value) };
};

const modernClient = (name: string) =>
  new Client(
    { name, version: "1.0.0" },
    {
      versionNegotiation: { mode: { pin: "2026-07-28" } },
    },
  );

test("loopback MCP bursts use encrypted credential admission without usage limits or unapproved writes", async () => {
  const empty = {
    items: [],
    productsPrice: 0,
    deliveryPrice: 0,
    numberOfProducts: 0,
    deliveryTime: "",
  };
  let reads = 0;
  let writes = 0;
  let loggedIn = false;
  const shopper = {
    isLoggedIn: () => loggedIn,
    login: async (username: string, password: string) => {
      assert.deepEqual(
        { username, password },
        { username: "owner@example.test", password: "owner-secret" },
      );
      loggedIn = true;
    },
    getCart: async () => {
      reads += 1;
      return empty;
    },
    providerIdentity: () => {
      assert.equal(loggedIn, true);
      return "owner";
    },
    listShoppingLists: async () => {
      assert.equal(loggedIn, true);
      return [];
    },
    addToCart: async () => {
      writes += 1;
      throw new Error("unapproved write");
    },
  } as unknown as ShoppingClient;
  const app = createHttpApp(
    config,
    oauth,
    {
      verifyAccessToken: async (token) => ({
        token,
        clientId: "chatgpt",
        scopes: [config.requiredScope],
        expiresAt: Date.now() / 1000 + 300,
        extra: { subject: ownerSubject },
      }),
    },
    () => ({ client: shopper }),
  );
  const server = app.listen(0, config.host);
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const endpoint = new URL(
    `http://${config.host}:${(server.address() as AddressInfo).port}/mcp`,
  );
  const records = new Map<string, unknown>();
  let tail = Promise.resolve();
  const storage: PrincipalStorage = {
    transaction: async <T>(callback: () => Promise<T>) => {
      const result = tail.then(callback);
      tail = result.then(
        () => undefined,
        () => undefined,
      );
      return result;
    },
    get: async <T>(key: string) => records.get(key) as T | undefined,
    put: async (key, value) => {
      records.set(key, value);
    },
    delete: async (key) => records.delete(key),
  };
  const principal = principalPolicy.principals[0]!;
  await replaceCredentialRecord(
    storage,
    principal,
    await encryptCredentials(
      { username: "owner@example.test", password: "owner-secret" },
      {
        principalKey: principal.principal_key,
        policyRevision: principalPolicy.revision,
        keyVersion: config.credentialKeyVersion,
        generation: 1,
      },
      config.credentialKey,
    ),
    true,
  );
  let usefulAdmissions = 0;
  const edgeFetch = async (input: RequestInfo | URL, init?: RequestInit) =>
    handleGatewayRequest(
      new Request(input, init),
      {
        MCP_ENABLED: "true",
        MCP_AUTH_TIMEOUT_MS: "5000",
        MCP_CONTROL_TIMEOUT_MS: "3000",
        MCP_TOTAL_TIMEOUT_MS: "30000",
        MCP_BACKEND_TIMEOUT_MS: "25000",
        NEMLIG_MCP_AUTH0_ISSUER: config.issuer.href,
        NEMLIG_MCP_AUTH0_AUDIENCE: config.audience,
        NEMLIG_MCP_PRINCIPALS: JSON.stringify(principalPolicy),
        NEMLIG_MCP_PUBLIC_URL: config.publicUrl.href,
        NEMLIG_MCP_CREDENTIAL_KEY: config.credentialKey,
        NEMLIG_MCP_CREDENTIAL_KEY_VERSION: config.credentialKeyVersion,
      },
      {
        authenticate: async () => principalPolicy.principals[0],
        admit: async (operation, currentPrincipal) => {
          if (operation === "useful") {
            usefulAdmissions += 1;
          }
          return admitPrincipalRequest(
            storage,
            { principalKey: currentPrincipal.principal_key },
            { revision: principalPolicy.revision },
            operation === "useful",
          );
        },
        forward: async (request, _operation, _config, _deadline, admission) =>
          fetch(attachAdmissionCredential(request, admission)),
      },
    );
  const client = modernClient("burst-test");
  try {
    await client.connect(
      new StreamableHTTPClientTransport(endpoint, {
        requestInit: { headers: { authorization: "Bearer test" } },
        fetch: edgeFetch,
      }),
    );
    const initialLists = await client.callTool({
      name: "update_product_review",
      arguments: { action: { kind: "show" } },
    });
    assert.notEqual(initialLists.isError, true);
    assert.equal(
      (initialLists.structuredContent as { unavailable?: boolean })
        ?.unavailable,
      true,
      "an untargeted show does not infer native shopping lists",
    );
    for (let index = 0; index < 501; index += 1) {
      const result = await client.callTool({
        name: "show_my_basket",
        arguments: {},
      });
      assert.notEqual(result.isError, true);
    }
    for (let index = 0; index < 30; index += 1) {
      const result = await client.callTool({
        name: "submit_product_review_conversation",
        arguments: {
          review_id: "00000000-0000-4000-8000-000000000000",
          revision: 1,
          submission_id: "00000000-0000-4000-8000-000000000000",
        },
      });
      assert.equal(
        result.isError,
        true,
        "rate removal must not bypass exact approval",
      );
    }
    const lists = await client.callTool({
      name: "start_product_review",
      arguments: {},
    });
    assert.notEqual(lists.isError, true);
    assert.deepEqual(
      (lists.structuredContent as { shoppingLists?: unknown })?.shoppingLists,
      [],
    );
    assert.equal(reads, 501);
    assert.equal(writes, 0);
    assert.equal(usefulAdmissions, 533);
    assert.equal(records.has("usage"), false);
  } finally {
    await client.close();
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((error?: Error) => (error ? reject(error) : resolve())),
    );
  }
});

test("HTTP MCP accepts a 2025-era ChatGPT initialize handshake", async () => {
  const app = createHttpApp(config, oauth, {
    verifyAccessToken: async (token) => ({
      token,
      clientId: "chatgpt",
      scopes: [config.requiredScope],
      expiresAt: Date.now() / 1000 + 300,
      extra: { subject: ownerSubject },
    }),
  });
  const server = app.listen(0, config.host);
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  try {
    const response = await fetch(
      `http://${config.host}:${(server.address() as AddressInfo).port}/mcp`,
      {
        method: "POST",
        headers: {
          authorization: "Bearer test",
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-06-18",
            capabilities: {},
            clientInfo: { name: "chatgpt-legacy", version: "1.0.0" },
          },
        }),
      },
    );
    assert.equal(response.status, 200, await response.text());
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((error?: Error) => (error ? reject(error) : resolve())),
    );
  }
});

test("HTTP MCP advertises Auth0, rejects anonymous and foreign origins, and preserves the MCP surface", async () => {
  const app = createHttpApp(config, oauth, {
    verifyAccessToken: async (token) => ({
      token,
      clientId: "chatgpt",
      scopes: token === "no-scope" ? [] : [config.requiredScope],
      expiresAt: Date.now() / 1000 + 300,
      extra: { subject: token === "guest" ? "auth0|guest" : ownerSubject },
    }),
  });
  const server = app.listen(0, config.host);
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const base = `http://${config.host}:${(server.address() as AddressInfo).port}`;
  try {
    const metadata = await fetch(
      `${base}/.well-known/oauth-protected-resource/mcp`,
    );
    assert.deepEqual(await metadata.json(), {
      resource: config.publicUrl.href,
      authorization_servers: [config.issuer.href],
      scopes_supported: [config.requiredScope],
      resource_name: "Nemlig Assistant",
    });
    const health = await (await fetch(`${base}/healthz`)).json();
    const readiness = await (await fetch(`${base}/readyz`)).json();
    const revision = await (await fetch(`${base}/revision`)).json();
    assert.deepEqual(health, { status: "ok" });
    assert.deepEqual(readiness, { status: "ready" });
    assert.deepEqual(revision, { revision: config.revision });
    assert.doesNotMatch(
      JSON.stringify({ health, readiness, revision }),
      /auth0\||credential|token|basket|proposal|session|path/iu,
    );
    const anonymous = await fetch(`${base}/mcp`, {
      method: "POST",
      body: "{}",
      headers: { "content-type": "application/json" },
    });
    assert.equal(anonymous.status, 401);
    assert.match(
      anonymous.headers.get("www-authenticate") ?? "",
      /oauth-protected-resource\/mcp/u,
    );
    const missingScope = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: { authorization: "Bearer no-scope" },
    });
    assert.equal(missingScope.status, 403);
    const foreign = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: { authorization: "Bearer test", origin: "https://evil.example" },
    });
    assert.equal(foreign.status, 403);

    const client = modernClient("http-test");
    const transport = new StreamableHTTPClientTransport(
      new URL(`${base}/mcp`),
      {
        requestInit: { headers: await familyHeaders("test") },
      },
    );
    await client.connect(transport);
    assert.equal(client.getServerVersion()?.name, "nemlig-assistant");
    const httpTools = await client.listTools();
    assert.ok(httpTools.tools.some((tool) => tool.name === "show_my_basket"));
    assert.equal(transport.sessionId, undefined);

    await client.close();
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((error?: Error) => (error ? reject(error) : resolve())),
    );
  }
});

test("HTTP Auth0 verifier infrastructure failures return a sanitized server error instead of an OAuth challenge", async () => {
  const app = createHttpApp(config, oauth, {
    verifyAccessToken: async () => {
      throw new Auth0InfrastructureError("unavailable");
    },
  });
  const server = app.listen(0, config.host);
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  try {
    const endpoint = `http://${config.host}:${(server.address() as AddressInfo).port}/mcp`;
    const response = await fetch(endpoint, {
      method: "POST",
      body: "{}",
      headers: {
        authorization: "Bearer token",
        "content-type": "application/json",
      },
    });
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), {
      error: "server_error",
      error_description: "Authentication unavailable.",
    });
    assert.equal(response.headers.get("www-authenticate"), null);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((error?: Error) => (error ? reject(error) : resolve())),
    );
  }
});

test("HTTP service acceptance uses signed machine identity and its fixed fixture without a human context", async () => {
  const serviceConfig = {
    ...config,
    serviceAcceptance: { clientId: "service-client" },
  };
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "service", alg: "RS256" };
  const verifier = createAuth0Verifier(
    serviceConfig,
    new URL("https://tenant.example.test/.well-known/jwks.json"),
    createLocalJWKSet({ keys: [jwk] }),
  );
  const token = await new SignJWT({
    scope: SERVICE_ACCEPTANCE_SCOPE,
    azp: "service-client",
  })
    .setProtectedHeader({ alg: "RS256", kid: "service" })
    .setIssuer(config.issuer.href)
    .setAudience(config.audience)
    .setSubject("service-client@clients")
    .setExpirationTime("5m")
    .sign(privateKey);
  for (const throughGateway of [true, false] as const) {
    const app = createHttpApp(serviceConfig, oauth, verifier, () => {
      throw new Error("service must not resolve a human context");
    });
    const server = app.listen(0, config.host);
    await new Promise<void>((resolve, reject) => {
      server.once("listening", resolve);
      server.once("error", reject);
    });
    try {
      const endpoint = new URL(
        `http://${config.host}:${(server.address() as AddressInfo).port}/mcp`,
      );
      const edgeFetch = async (
        input: RequestInfo | URL,
        init?: RequestInit,
      ): Promise<Response> =>
        await handleGatewayRequest(
          new Request(input, init),
          {
            MCP_ENABLED: "true",
            MCP_AUTH_TIMEOUT_MS: "5000",
            MCP_CONTROL_TIMEOUT_MS: "3000",
            MCP_TOTAL_TIMEOUT_MS: "30000",
            MCP_BACKEND_TIMEOUT_MS: "25000",
            NEMLIG_MCP_AUTH0_ISSUER: config.issuer.href,
            NEMLIG_MCP_AUTH0_AUDIENCE: config.audience,
            NEMLIG_MCP_PRINCIPALS: JSON.stringify(principalPolicy),
            NEMLIG_MCP_PUBLIC_URL: config.publicUrl.href,
            NEMLIG_MCP_CREDENTIAL_KEY: config.credentialKey,
            NEMLIG_MCP_CREDENTIAL_KEY_VERSION: config.credentialKeyVersion,
            NEMLIG_MCP_SERVICE_ACCEPTANCE_ENABLED: "true",
            NEMLIG_MCP_SERVICE_CLIENT_ID: "service-client",
          },
          {
            authenticate: async () => ({
              subject: "service-client@clients",
              principal_key: "s".repeat(32),
              enabled: true,
            }),
            admit: async () => ({ admitted: true }),
            forward: async (request) => fetch(request),
          },
        );
      const client = modernClient("service-test");
      const transport = new StreamableHTTPClientTransport(endpoint, {
        requestInit: { headers: { authorization: `Bearer ${token}` } },
        ...(throughGateway ? { fetch: edgeFetch } : {}),
      });
      await client.connect(transport);
      assert.equal(client.getServerVersion()?.version, NEMLIG_VERSION);
      const report = await verifyServiceAcceptanceFeatures({
        listTools: async () => client.listTools(),
        callTool: async (request) =>
          (await client.callTool(request)) as {
            isError?: boolean;
            structuredContent?: unknown;
          },
        listResources: async () => client.listResources(),
        readResource: async (request) => client.readResource(request),
      });
      assert.equal(report.requestCount, 8);
      await client.close();
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        server.close((error?: Error) => (error ? reject(error) : resolve())),
      );
    }
  }
});

test("HTTP MCP creates bounded isolated clients, credentials, and favourites per principal", async () => {
  const logins: string[] = [];
  const clients = new Set<ShoppingClient>();
  const app = createHttpApp(
    config,
    oauth,
    {
      verifyAccessToken: async (token) => ({
        token,
        clientId: "chatgpt",
        scopes: [config.requiredScope],
        expiresAt: Date.now() / 1000 + 300,
        extra: { subject: token === "guest" ? "auth0|guest" : ownerSubject },
      }),
    },
    (principal) => {
      let loggedIn = false;
      const product = {
        id: principal.subject === ownerSubject ? 1 : 2,
        name:
          principal.subject === ownerSubject
            ? "owner-favourite"
            : "guest-favourite",
        price: 1,
        unit: "1 kr/stk.",
        unitPrice: 1,
        unitSize: "1 stk.",
        brand: "Test",
        category: "Test",
        subcategory: "Test",
        imageUrl: "",
        available: true,
        labels: [],
        isOrganic: false,
        isFrozen: false,
        isRefrigerated: false,
        isDairy: false,
        isLactoseFree: false,
        isGlutenFree: false,
        isVegan: false,
        isOnDiscount: false,
      };
      const client: ShoppingClient = {
        isLoggedIn: () => loggedIn,
        login: async (username, password) => {
          loggedIn = true;
          logins.push(`${username}:${password}`);
        },
        searchProducts: async () => [],
        getProduct: async () => product,
        getFreshProduct: async () => {
          throw new Error("unused");
        },
        listFavorites: async () => [product],
        listDepartments: async () => [],
        browseDepartment: async () => ({
          products: [],
          page: 1,
          hasNext: false,
        }),
        getCart: async () => ({
          items: [],
          productsPrice: 0,
          deliveryPrice: 0,
          numberOfProducts: 0,
          deliveryTime:
            principal.subject === ownerSubject
              ? "owner-basket"
              : "guest-basket",
        }),
        addToCart: async () => {
          throw new Error("unused");
        },
      };
      clients.add(client);
      return { client };
    },
  );
  const server = app.listen(0, config.host);
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const endpoint = new URL(
    `http://${config.host}:${(server.address() as AddressInfo).port}/mcp`,
  );
  const connect = async (token: string) => {
    const client = modernClient(`${token}-test`);
    await client.connect(
      new StreamableHTTPClientTransport(endpoint, {
        requestInit: { headers: await familyHeaders(token) },
      }),
    );
    return client;
  };
  try {
    const owner = await connect("owner");
    const guest = await connect("guest");
    const ownerBasket = await owner.callTool({
      name: "show_my_basket",
      arguments: {},
    });
    const guestBasket = await guest.callTool({
      name: "show_my_basket",
      arguments: {},
    });
    assert.match(
      JSON.stringify(ownerBasket.structuredContent),
      /owner-basket/u,
    );
    assert.match(
      JSON.stringify(guestBasket.structuredContent),
      /guest-basket/u,
    );
    assert.deepEqual(logins.sort(), [
      "guest@example.test:guest-secret",
      "owner@example.test:owner-secret",
    ]);
    assert.equal(clients.size, 2);
    await owner.close();
    await guest.close();
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((error?: Error) => (error ? reject(error) : resolve())),
    );
  }
});

test("current family stateless requests decrypt credentials and isolate credential generations and principals", async () => {
  const key = Buffer.alloc(32, 9).toString("base64url");
  const guestKey = "c".repeat(32);
  const familyPolicy = parsePrincipalPolicy(
    JSON.stringify({
      ...principalPolicy,
      principals: principalPolicy.principals.map((principal) =>
        principal.subject === "auth0|guest"
          ? { ...principal, principal_key: "c".repeat(32) }
          : principal,
      ),
    }),
  );
  const familyConfig: Auth0Config = {
    ...config,
    principalPolicy: familyPolicy,
    credentialKey: key,
    credentialKeyVersion: "one",
  };
  const envelope = await encryptCredentials(
    { username: "guest@example.test", password: "guest-secret" },
    {
      principalKey: guestKey,
      policyRevision: familyPolicy.revision,
      keyVersion: "one",
      generation: 1,
    },
    key,
  );
  const internalHeaders = (value: CredentialEnvelope) => ({
    authorization: "Bearer guest",
    "x-nemlig-principal-key": value.principal_key,
    "x-nemlig-policy-revision": value.policy_revision,
    "x-nemlig-credential-generation": String(value.generation),
    "x-nemlig-credential-envelope": btoa(JSON.stringify(value)),
  });
  const logins: string[] = [];
  const client: ShoppingClient = {
    isLoggedIn: () => false,
    login: async (username, password) => {
      logins.push(`${username}:${password}`);
    },
    searchProducts: async () => [],
    getProduct: async () => {
      throw new Error("unused");
    },
    getFreshProduct: async () => {
      throw new Error("unused");
    },
    listFavorites: async () => [],
    listDepartments: async () => [],
    browseDepartment: async () => ({ products: [], page: 1, hasNext: false }),
    getCart: async () => ({
      items: [],
      productsPrice: 0,
      deliveryPrice: 0,
      numberOfProducts: 0,
      deliveryTime: "guest-current",
    }),
    addToCart: async () => {
      throw new Error("unused");
    },
  };
  const app = createHttpApp(
    familyConfig,
    oauth,
    {
      verifyAccessToken: async (token) => ({
        token,
        clientId: "chatgpt",
        scopes: [config.requiredScope],
        expiresAt: Date.now() / 1000 + 300,
        extra: { subject: "auth0|guest" },
      }),
    },
    () => ({ client }),
  );
  const server = app.listen(0, config.host);
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const endpoint = new URL(
    `http://${config.host}:${(server.address() as AddressInfo).port}/mcp`,
  );
  try {
    const mcp = modernClient("current-test");
    const transport = new StreamableHTTPClientTransport(endpoint, {
      requestInit: { headers: internalHeaders(envelope) },
    });
    await mcp.connect(transport);
    await mcp.callTool({ name: "show_my_basket", arguments: {} });
    assert.deepEqual(logins, ["guest@example.test:guest-secret"]);
    const next = await encryptCredentials(
      { username: "guest@example.test", password: "new-secret" },
      {
        principalKey: guestKey,
        policyRevision: familyPolicy.revision,
        keyVersion: "one",
        generation: 2,
      },
      key,
    );
    const wrongPrincipal = await fetch(endpoint, {
      method: "POST",
      body: "{}",
      headers: {
        ...internalHeaders({ ...envelope, principal_key: "d".repeat(32) }),
        "content-type": "application/json",
      },
    });
    assert.equal(wrongPrincipal.status, 403);
    const rotated = modernClient("current-rotated-test");
    const rotatedTransport = new StreamableHTTPClientTransport(endpoint, {
      requestInit: { headers: internalHeaders(next) },
    });
    await rotated.connect(rotatedTransport);
    await rotated.callTool({ name: "show_my_basket", arguments: {} });
    assert.deepEqual(logins, [
      "guest@example.test:guest-secret",
      "guest@example.test:new-secret",
    ]);
    await rotated.close();
    await mcp.close();
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((error?: Error) => (error ? reject(error) : resolve())),
    );
  }
});

test("stale Local basket requests without credentials cannot reach native inventory", async () => {
  let legacyStorageRequests = 0;
  const basketId = "00000000-0000-4000-8000-000000000099";
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    if (url !== "http://local-basket-state.internal/inventory") {
      return originalFetch(input, init);
    }
    legacyStorageRequests += 1;
    throw new Error("Legacy Local basket storage must stay unused");
  };

  let providerTouches = 0;
  const app = createHttpApp(
    config,
    oauth,
    {
      verifyAccessToken: async (token) => ({
        token,
        clientId: "chatgpt",
        scopes: [config.requiredScope],
        expiresAt: Date.now() / 1000 + 300,
        extra: { subject: ownerSubject },
      }),
    },
    () => {
      const client = {
        isLoggedIn: () => {
          providerTouches += 1;
          return false;
        },
        getProduct: async () => {
          providerTouches += 1;
          throw new Error("provider must stay asleep");
        },
        getCart: async () => {
          providerTouches += 1;
          throw new Error("provider must stay asleep");
        },
      } as unknown as ShoppingClient;
      return { client };
    },
  );
  const server = app.listen(0, config.host);
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const endpoint = new URL(
    `http://${config.host}:${(server.address() as AddressInfo).port}/mcp`,
  );
  const connect = async (capability: string) => {
    const client = modernClient(`local-only-${capability}`);
    await client.connect(
      new StreamableHTTPClientTransport(endpoint, {
        requestInit: {
          headers: {
            authorization: "Bearer owner",
            "x-nemlig-local-basket-capability": capability,
          },
        },
      }),
    );
    return client;
  };
  const first = await connect("request-capability-one");
  const second = await connect("request-capability-two");
  try {
    for (const client of [first, second]) {
      for (const request of [
        {
          name: "update_product_review",
          arguments: { action: { kind: "show" } },
        },
        ...["select", "heartbeat", "delete"].map((kind) => ({
          name: "update_product_review",
          arguments: { basket_id: basketId, action: { kind } },
        })),
        {
          name: "update_product_review",
          arguments: {
            basket_id: basketId,
            action: { kind: "add", items: [{ product_id: 1, quantity: 1 }] },
          },
        },
        {
          name: "submit_product_review",
          arguments: {
            basket_id: basketId,
            submission_id: crypto.randomUUID(),
          },
        },
      ]) {
        await assert.rejects(
          client.callTool(request),
          (error: unknown) =>
            (error as { data?: { status?: number } }).data?.status === 403,
        );
      }
    }

    assert.equal(legacyStorageRequests, 0);
    assert.equal(providerTouches, 0);
  } finally {
    await Promise.all([first.close(), second.close()]);
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((error?: Error) => (error ? reject(error) : resolve())),
    );
    globalThis.fetch = originalFetch;
  }
});

test("private validation route decrypts once and exposes no MCP or credential data", async () => {
  const key = Buffer.alloc(32, 4).toString("base64url");
  const familyPolicy = parsePrincipalPolicy(
    JSON.stringify({
      ...principalPolicy,
      principals: principalPolicy.principals.map((principal) =>
        principal.subject === "auth0|guest"
          ? { ...principal, principal_key: "c".repeat(32) }
          : principal,
      ),
    }),
  );
  const validationConfig: Auth0Config = {
    ...config,
    principalPolicy: familyPolicy,
    credentialKey: key,
    credentialKeyVersion: "one",
  };
  const binding = {
    principalKey: "c".repeat(32),
    policyRevision: familyPolicy.revision,
    keyVersion: "one",
    generation: 1,
  };
  const envelope = await encryptCredentials(
    { username: "guest@example.test", password: "private-password" },
    binding,
    key,
  );
  let calls = 0;
  const app = createHttpApp(
    validationConfig,
    oauth,
    {
      verifyAccessToken: async () => {
        throw new Error("unused");
      },
    },
    undefined,
    () => ({
      validateCredentials: async (username, password) => {
        calls += 1;
        assert.deepEqual(
          { username, password },
          { username: "guest@example.test", password: "private-password" },
        );
      },
    }),
  );
  const server = app.listen(0, config.host);
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const base = `http://${config.host}:${(server.address() as AddressInfo).port}`;
  const headers = {
    "x-nemlig-principal-key": binding.principalKey,
    "x-nemlig-policy-revision": binding.policyRevision,
    "x-nemlig-credential-generation": "1",
    "x-nemlig-credential-envelope": btoa(JSON.stringify(envelope)),
  };
  try {
    const accepted = await fetch(`${base}/__credential-validation`, {
      method: "POST",
      headers,
    });
    assert.equal(accepted.status, 204);
    assert.equal(await accepted.text(), "");
    assert.equal(calls, 1);
    const rejected = await fetch(`${base}/__credential-validation`, {
      method: "POST",
      headers: { ...headers, "x-nemlig-principal-key": "d".repeat(32) },
    });
    assert.equal(rejected.status, 403);
    assert.deepEqual(await rejected.json(), { error: "validation_rejected" });
    assert.equal(calls, 1);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((error?: Error) => (error ? reject(error) : resolve())),
    );
  }
});

test("family HTTP denies unknown, disabled and mismatched identities before creating provider contexts", async () => {
  let contexts = 0;
  const familyPolicy = parsePrincipalPolicy(
    JSON.stringify({
      ...principalPolicy,
      principals: [
        ...principalPolicy.principals,
        {
          subject: "auth0|disabled",
          principal_key: "d".repeat(32),
          enabled: false,
        },
      ],
    }),
  );
  const app = createHttpApp(
    { ...config, principalPolicy: familyPolicy },
    oauth,
    {
      verifyAccessToken: async (token) => ({
        token,
        clientId: "chatgpt",
        scopes: [config.requiredScope],
        expiresAt: Date.now() / 1000 + 300,
        extra: {
          subject:
            token === "unknown"
              ? "auth0|unknown"
              : token === "disabled"
                ? "auth0|disabled"
                : ownerSubject,
        },
      }),
    },
    () => {
      contexts += 1;
      throw new Error("denied request must not create provider context");
    },
  );
  const server = app.listen(0, config.host);
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const endpoint = `http://${config.host}:${(server.address() as AddressInfo).port}/mcp`;
  const ownerHeaders = await familyHeaders("owner");
  const guestHeaders = await familyHeaders("guest");
  try {
    const deniedHeaders: Array<Record<string, string>> = [
      { authorization: "Bearer unknown" },
      { ...guestHeaders, authorization: "Bearer unknown" },
      { ...guestHeaders, authorization: "Bearer disabled" },
      { authorization: "Bearer owner" },
      { ...guestHeaders, authorization: "Bearer owner" },
      {
        authorization: "Bearer owner",
        "x-nemlig-principal-key": "a".repeat(32),
      },
      { ...ownerHeaders, "x-nemlig-policy-revision": "previous-policy" },
      { ...ownerHeaders, "x-nemlig-credential-generation": "2" },
    ];
    for (const headers of deniedHeaders) {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          ...headers,
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "show_my_basket", arguments: {} },
        }),
      });
      assert.equal(response.status, 403);
      assert.deepEqual(await response.json(), {
        error: "principal_not_allowed",
      });
    }
    for (const [name, args] of [
      ["start_product_review", {}],
      ["update_product_review_conversation", { action: { kind: "list" } }],
    ] as const) {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          authorization: "Bearer owner",
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name, arguments: args },
        }),
      });
      assert.equal(response.status, 403);
      assert.deepEqual(await response.json(), {
        error: "principal_not_allowed",
      });
    }
    assert.equal(contexts, 0);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((error?: Error) => (error ? reject(error) : resolve())),
    );
  }
});

test("synthetic shopper reopens the edited draft across stateless MCP requests", async () => {
  const { createJourneyShopper } = await import("./journey-shopper.js");
  const { runShoppingJourney } = await import("../scripts/shopping-journey.js");
  const { VIEWER_ASSET_ORIGIN } = await import("./viewer-asset-contract.js");
  const app = createHttpApp(
    config,
    oauth,
    {
      verifyAccessToken: async (token) => ({
        token,
        clientId: "journey",
        scopes: [config.requiredScope],
        expiresAt: Date.now() / 1000 + 300,
        extra: { subject: ownerSubject },
      }),
    },
    undefined,
    undefined,
    {},
    createJourneyShopper,
  );
  const server = app.listen(0, config.host);
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const endpoint = new URL(
    `http://${config.host}:${(server.address() as AddressInfo).port}/mcp`,
  );
  const client = modernClient("journey-test");
  try {
    await client.connect(
      new StreamableHTTPClientTransport(endpoint, {
        requestInit: {
          headers: {
            authorization: "Bearer test",
            // Exercise independent stateless connections, including exact draft readback.
            connection: "close",
            "x-nemlig-local-basket-capability": "test-only",
          },
        },
      }),
    );
    const diagnostics = await client.callTool({
      name: "get_nemlig_diagnostics",
      arguments: {},
    });
    assert.deepEqual(diagnostics.structuredContent, {
      backendRevision: null,
      viewerBuild: null,
    });
    await runShoppingJourney(client, VIEWER_ASSET_ORIGIN);
    const validation = await fetch(
      new URL("/__credential-validation", endpoint),
      { method: "POST" },
    );
    assert.equal(validation.status, 403);
  } finally {
    await client.close();
    await app.locals.mcpHandler.close();
    server.close();
  }
});
