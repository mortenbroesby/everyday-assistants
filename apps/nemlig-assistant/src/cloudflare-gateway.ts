import {
  loadGatewayConfig,
  type CloudflareEnv,
  type GatewayConfig,
} from "./cloudflare-config.js";
import {
  classifyGatewayMethod,
  classifyGatewayRoute,
  parseGatewayRequestEvent,
  parseViewerResourceReadEvent,
  shouldEmitGatewayRequestEvent,
  type GatewayOutcome,
  type GatewayRequestEvent,
  type ViewerResourceReadEvent,
} from "./cloudflare-observability.js";
import type { AdmissionResult } from "./principal-records.js";
import type { Principal } from "./principal-policy.js";
import { Auth0InfrastructureError, oauthReconnectChallenge } from "./auth0.js";
import {
  PRODUCT_VIEWER_RESOURCE_URI,
  PREVIOUS_SHELL_URI,
  RETIRED_PRODUCT_VIEWER_RESOURCE_URIS,
} from "./product-viewer-identity.js";
import { boundedDuration } from "./journey-timing.js";

export type OperationClass = "protocol" | "useful";
export type ViewerResourceClass = "current" | "retired" | "other";
const INTERNAL_VIEWER_ARTIFACT_HEADER = "x-nemlig-viewer-artifact-id";
const INTERNAL_CREDENTIAL_HEADERS = [
  "x-nemlig-credential-envelope",
  "x-nemlig-principal-key",
  "x-nemlig-policy-revision",
  "x-nemlig-credential-generation",
] as const;

/** Copies only controller-issued credential headers onto the internal request. */
export function attachAdmissionCredential(
  request: Request,
  admission: AdmissionResult,
  signal?: AbortSignal,
): Request {
  const headers = new Headers(request.headers);
  for (const name of INTERNAL_CREDENTIAL_HEADERS) {
    headers.delete(name);
  }
  if (admission.admitted && admission.credential) {
    headers.set(
      "x-nemlig-credential-envelope",
      btoa(JSON.stringify(admission.credential)),
    );
    headers.set("x-nemlig-principal-key", admission.credential.principal_key);
    headers.set(
      "x-nemlig-policy-revision",
      admission.credential.policy_revision,
    );
    headers.set(
      "x-nemlig-credential-generation",
      String(admission.credential.generation),
    );
  }
  return new Request(request, { headers, ...(signal ? { signal } : {}) });
}

/** Time budget and cancellation signal passed to one bounded gateway stage. */
export interface GatewayDeadline {
  readonly signal: AbortSignal;
  readonly remainingMs: number;
}

/** Provider seams used by the gateway; callers must keep authentication before wake/admission. */
export interface GatewayDependencies {
  authenticate(
    token: string,
    config: GatewayConfig,
    deadline: GatewayDeadline,
  ): Promise<Principal | undefined>;
  admit(
    operation: OperationClass,
    principal: Principal,
    config: GatewayConfig,
    deadline: GatewayDeadline,
  ): Promise<AdmissionResult>;
  forward(
    request: Request,
    operation: OperationClass,
    config: GatewayConfig,
    deadline: GatewayDeadline,
    admission: AdmissionResult,
    principal: Principal,
  ): Promise<Response>;
  event?(event: GatewayRequestEvent): void;
  viewerEvent?(event: ViewerResourceReadEvent): void;
  now?(): number;
  requestId?(): string;
}

class BoundaryTimeoutError extends Error {
  constructor(readonly outcome: GatewayOutcome) {
    super(outcome);
  }
}

const serviceTools = new Set(["find_groceries", "show_my_basket"]);
const serviceResources = new Set([
  PRODUCT_VIEWER_RESOURCE_URI,
  PREVIOUS_SHELL_URI,
  ...RETIRED_PRODUCT_VIEWER_RESOURCE_URIS,
]);

const isServiceRequestAllowed = async (request: Request): Promise<boolean> => {
  try {
    const message = (await request.clone().json()) as {
      method?: unknown;
      params?: unknown;
    };
    if (
      message.method === "server/discover" ||
      message.method === "ping" ||
      message.method === "tools/list" ||
      message.method === "resources/list"
    ) {
      return true;
    }
    if (message.method === "resources/read") {
      const uri =
        message.params && typeof message.params === "object"
          ? (message.params as { uri?: unknown }).uri
          : undefined;
      return typeof uri === "string" && serviceResources.has(uri);
    }
    if (message.method === "tools/call") {
      const name =
        message.params && typeof message.params === "object"
          ? (message.params as { name?: unknown }).name
          : undefined;
      return typeof name === "string" && serviceTools.has(name);
    }
  } catch {
    // Request parsing already succeeded in classifyRequest; retain fail-closed behavior if it cannot be read again.
  }
  return false;
};

/** Separates protocol handling from shopping operations. */
export function classifyMcpMessage(value: unknown): OperationClass {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return "useful";
  }
  const message = value as { method?: unknown };
  if (typeof message.method !== "string") {
    return "useful";
  }
  if (message.method !== "tools/call") {
    return "protocol";
  }
  return "useful";
}

/** Classifies only known resource identities; the raw URI never leaves this function. */
export function classifyViewerResourceRead(
  value: unknown,
): ViewerResourceClass | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const message = value as { method?: unknown; params?: unknown };
  if (
    message.method !== "resources/read" ||
    !message.params ||
    typeof message.params !== "object" ||
    Array.isArray(message.params)
  ) {
    return undefined;
  }
  const uri = (message.params as { uri?: unknown }).uri;
  if (uri === PRODUCT_VIEWER_RESOURCE_URI) {
    return "current";
  }
  if (
    typeof uri === "string" &&
    RETIRED_PRODUCT_VIEWER_RESOURCE_URIS.includes(
      uri as (typeof RETIRED_PRODUCT_VIEWER_RESOURCE_URIS)[number],
    )
  ) {
    return "retired";
  }
  return "other";
}

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const unauthorized = (config: GatewayConfig): Response =>
  new Response("Unauthorized", {
    status: 401,
    headers: { "www-authenticate": oauthReconnectChallenge(config.publicUrl) },
  });

const readBoundedBody = async (
  request: Request,
  signal: AbortSignal,
): Promise<string | Response> => {
  const reader = request.body?.getReader();
  if (!reader) {
    return "";
  }
  const cancel = () => {
    void reader.cancel();
  };
  signal.addEventListener("abort", cancel, { once: true });
  const decoder = new TextDecoder();
  let size = 0;
  let body = "";
  try {
    while (true) {
      if (signal.aborted) {
        throw new DOMException("Request deadline exceeded", "AbortError");
      }
      const { done, value } = await reader.read();
      if (done) {
        return body + decoder.decode();
      }
      size += value.byteLength;
      if (size > 1_048_576) {
        await reader.cancel();
        return new Response("Request too large", { status: 413 });
      }
      body += decoder.decode(value, { stream: true });
    }
  } finally {
    signal.removeEventListener("abort", cancel);
  }
};

const withRequestId = (response: Response, requestId: string): Response => {
  const headers = new Headers(response.headers);
  headers.set("x-nemlig-request-id", requestId);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
};

const withoutInternalViewerArtifactHeader = (response: Response): Response => {
  if (!response.headers.has(INTERNAL_VIEWER_ARTIFACT_HEADER)) {
    return response;
  }
  const headers = new Headers(response.headers);
  headers.delete(INTERNAL_VIEWER_ARTIFACT_HEADER);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
};

async function withinBoundary<T>(
  work: (deadline: GatewayDeadline) => Promise<T>,
  maximumMs: number,
  remainingMs: () => number,
  totalSignal: AbortSignal,
  boundaryOutcome: GatewayOutcome,
): Promise<T> {
  const remaining = remainingMs();
  if (remaining <= 0 || totalSignal.aborted) {
    throw new BoundaryTimeoutError("request_timeout");
  }
  const budget = Math.max(1, Math.min(maximumMs, remaining));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), budget);
  const signal = AbortSignal.any([totalSignal, controller.signal]);
  try {
    return await Promise.race([
      work({ signal, remainingMs: budget }),
      new Promise<never>((_resolve, reject) =>
        signal.addEventListener(
          "abort",
          () => {
            reject(
              new BoundaryTimeoutError(
                totalSignal.aborted || remaining <= maximumMs
                  ? "request_timeout"
                  : boundaryOutcome,
              ),
            );
          },
          { once: true },
        ),
      ),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

interface ClassifiedRequest {
  operation: OperationClass;
  request: Request;
  viewerResource?: ViewerResourceClass;
}

const classifyRequest = async (
  request: Request,
  signal: AbortSignal,
): Promise<ClassifiedRequest | Response> => {
  if (request.method === "GET" || request.method === "DELETE") {
    return { operation: "protocol", request };
  }
  if (request.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }
  const length = Number(request.headers.get("content-length") ?? "0");
  if (!Number.isFinite(length) || length < 0 || length > 1_048_576) {
    return new Response("Request too large", { status: 413 });
  }
  if (
    !request.headers
      .get("content-type")
      ?.toLowerCase()
      .startsWith("application/json")
  ) {
    return new Response("JSON content type required", { status: 415 });
  }
  try {
    const body = await readBoundedBody(request, signal);
    if (body instanceof Response) {
      return body;
    }
    const message = JSON.parse(body);
    return {
      operation: classifyMcpMessage(message),
      request: new Request(request, { body }),
      viewerResource: classifyViewerResourceRead(message),
    };
  } catch (error) {
    if (signal.aborted) {
      throw error;
    }
    return new Response("Invalid JSON", { status: 400 });
  }
};

/** Enforces the fail-closed edge pipeline before forwarding an admitted request. */
export async function handleGatewayRequest(
  request: Request,
  env: CloudflareEnv,
  dependencies: GatewayDependencies,
): Promise<Response> {
  const now = dependencies.now ?? Date.now;
  const startedAt = now();
  const requestId = dependencies.requestId?.() ?? crypto.randomUUID();
  const url = new URL(request.url);
  const route = classifyGatewayRoute(url.pathname);
  const method = classifyGatewayMethod(request.method);
  let revision = env.NEMLIG_MCP_REVISION?.trim() || "unconfigured";
  let operation: GatewayRequestEvent["operation"] = "none";
  let denialReason: GatewayRequestEvent["denial_reason"] = "none";
  let emitted = false;
  let authStartedAt: number | undefined;
  let authDuration: number | undefined;
  const finish = (response: Response, outcome: GatewayOutcome): Response => {
    if (!emitted) {
      emitted = true;
      const event = parseGatewayRequestEvent({
        schema_version: 2,
        event: "gateway_request_terminal",
        request_id: requestId,
        revision,
        route,
        method,
        operation,
        denial_reason: denialReason,
        outcome,
        status: response.status,
        elapsed_ms: Math.min(
          120_000,
          Math.max(0, Math.round(now() - startedAt)),
        ),
      });
      if (shouldEmitGatewayRequestEvent(event)) {
        dependencies.event?.(event);
      }
    }
    const result = withRequestId(response, requestId);
    if (authStartedAt !== undefined) {
      result.headers.append(
        "server-timing",
        `auth;dur=${authDuration ?? boundedDuration(now() - authStartedAt)}`,
      );
    }
    return result;
  };

  if (env.MCP_ENABLED !== "true") {
    denialReason = "mcp_disabled";
    return finish(
      new Response("MCP temporarily disabled", { status: 503 }),
      "disabled",
    );
  }

  let config: GatewayConfig;
  try {
    config = loadGatewayConfig(env);
    revision = config.revision;
  } catch {
    denialReason = "configuration_invalid";
    return finish(
      new Response("MCP configuration invalid", { status: 503 }),
      "configuration_rejected",
    );
  }

  const totalController = new AbortController();
  const totalTimer = setTimeout(
    () => totalController.abort(),
    config.totalTimeoutMs,
  );
  const remainingMs = () => config.totalTimeoutMs - (now() - startedAt);
  try {
    if (url.pathname === "/healthz") {
      return finish(
        json({ status: "ok", enabled: true }),
        "protocol_completed",
      );
    }
    if (url.pathname === "/revision") {
      const response = json({ revision: config.revision });
      response.headers.set("Access-Control-Allow-Origin", "*");
      response.headers.set("Cache-Control", "no-store");
      return finish(response, "protocol_completed");
    }
    if (
      url.pathname ===
      `/.well-known/oauth-protected-resource${config.publicUrl.pathname}`
    ) {
      return finish(
        json({
          resource: config.publicUrl.href,
          resource_name: "Nemlig Assistant",
          authorization_servers: [config.issuer.href],
          scopes_supported: [config.requiredScope],
          bearer_methods_supported: ["header"],
        }),
        "protocol_completed",
      );
    }
    if (url.pathname !== "/mcp") {
      denialReason = "request_invalid";
      return finish(
        new Response("Not found", { status: 404 }),
        "request_rejected",
      );
    }

    const origin = request.headers.get("origin");
    if (origin && !config.allowedOrigins.includes(origin)) {
      denialReason = "origin_not_allowed";
      return finish(
        json({ error: "origin_not_allowed" }, 403),
        "request_rejected",
      );
    }
    const classified = await withinBoundary(
      (deadline) => classifyRequest(request, deadline.signal),
      remainingMs(),
      remainingMs,
      totalController.signal,
      "request_timeout",
    );
    if (classified instanceof Response) {
      denialReason = "request_invalid";
      return finish(classified, "request_rejected");
    }
    operation = classified.operation;
    const authorization = request.headers.get("authorization");
    const match = authorization?.match(/^Bearer\s+([^\s]+)$/iu);
    if (!match?.[1]) {
      denialReason = "authentication_required";
      return finish(unauthorized(config), "authentication_rejected");
    }
    let principal: Principal;
    try {
      if (env.NEMLIG_JOURNEY_TIMING === "true") {
        authStartedAt = now();
      }
      const authenticated = await withinBoundary(
        (deadline) =>
          dependencies.authenticate(match[1] as string, config, deadline),
        config.authTimeoutMs,
        remainingMs,
        totalController.signal,
        "authentication_timeout",
      );
      if (authStartedAt !== undefined) {
        authDuration = boundedDuration(now() - authStartedAt);
      }
      if (!authenticated) {
        denialReason = "principal_not_allowed";
        return finish(
          json({ error: "principal_not_allowed" }, 403),
          "request_rejected",
        );
      }
      principal = authenticated;
    } catch (error) {
      if (error instanceof BoundaryTimeoutError) {
        return finish(json({ error: error.outcome }, 504), error.outcome);
      }
      if (error instanceof Auth0InfrastructureError) {
        const outcome =
          error.kind === "timeout"
            ? "authentication_timeout"
            : "authentication_unavailable";
        return finish(
          json({ error: outcome }, error.kind === "timeout" ? 504 : 503),
          outcome,
        );
      }
      denialReason = "authentication_failed";
      return finish(unauthorized(config), "authentication_rejected");
    }
    if (
      config.serviceAcceptance &&
      principal.subject === `${config.serviceAcceptance.clientId}@clients` &&
      !(await isServiceRequestAllowed(classified.request))
    ) {
      denialReason = "principal_not_allowed";
      return finish(
        json({ error: "principal_not_allowed" }, 403),
        "request_rejected",
      );
    }
    let admission: AdmissionResult;
    try {
      admission = await withinBoundary(
        (deadline) =>
          dependencies.admit(classified.operation, principal, config, deadline),
        config.controlTimeoutMs,
        remainingMs,
        totalController.signal,
        "control_timeout",
      );
    } catch (error) {
      const outcome =
        error instanceof BoundaryTimeoutError
          ? error.outcome
          : "backend_failed";
      return finish(
        json({ error: outcome }, outcome.endsWith("timeout") ? 504 : 502),
        outcome,
      );
    }
    if (!admission.admitted) {
      denialReason = admission.reason;
      return finish(
        json(
          {
            error: "connection_required",
            connection_url: "https://nemlig-mcp.broesby.dk/connect",
          },
          admission.status,
        ),
        "connection_required",
      );
    }
    try {
      const response = await withinBoundary(
        (deadline) =>
          dependencies.forward(
            classified.request,
            classified.operation,
            config,
            deadline,
            admission,
            principal,
          ),
        config.backendTimeoutMs,
        remainingMs,
        totalController.signal,
        "backend_timeout",
      );
      if (classified.viewerResource) {
        const candidate =
          classified.viewerResource === "current"
            ? response.headers.get(INTERNAL_VIEWER_ARTIFACT_HEADER)
            : null;
        dependencies.viewerEvent?.(
          parseViewerResourceReadEvent({
            schema_version: 1,
            event: "viewer_resource_read",
            correlation_id: requestId,
            uri_class: classified.viewerResource,
            artifact_id:
              candidate && /^[a-f0-9]{64}$/u.test(candidate) ? candidate : null,
          }),
        );
      }
      const publicResponse = withoutInternalViewerArtifactHeader(response);
      return finish(
        publicResponse,
        publicResponse.status >= 400
          ? "backend_rejected"
          : classified.operation === "protocol"
            ? "protocol_completed"
            : "completed",
      );
    } catch (error) {
      const outcome =
        error instanceof BoundaryTimeoutError
          ? error.outcome
          : error instanceof DOMException &&
              (error.name === "TimeoutError" || error.name === "AbortError")
            ? "backend_timeout"
            : "backend_failed";
      return finish(
        json({ error: outcome }, outcome.endsWith("timeout") ? 504 : 502),
        outcome,
      );
    }
  } catch (error) {
    const outcome =
      error instanceof BoundaryTimeoutError ? error.outcome : "backend_failed";
    return finish(
      json({ error: outcome }, outcome.endsWith("timeout") ? 504 : 502),
      outcome,
    );
  } finally {
    clearTimeout(totalTimer);
  }
}
