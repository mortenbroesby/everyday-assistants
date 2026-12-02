## Historical cloud hosting delta

Historical delta: tier/budget and legacy-policy clauses below are superseded by
`remove-nemlig-local-rate-limits` and its synced durable family contract. Do not
apply this older delta over that implementation; remaining onboarding needs
its own coherent re-baseline.

## Current owner recovery design (2026-09-28)

Implement only section 12. Anonymous /connect renders a native sign-in link,
without provider/storage work. Explicit sign-in uses the installed MCP client
SDK's authorization-code/PKCE flow and issuer discovery with a pre-registered
public client; do not dynamically register clients from web requests. Promote
that existing package from development to runtime dependencies, adding no new
package. Only the configured HTTPS issuer origin may receive OAuth fetches;
redirects are rejected using manual fetch plus explicit 3xx rejection (the
Worker runtime rejects fetch redirect:error), the whole OAuth leg has one bounded auth deadline and
code exchange is never automatically retried.

Use response_mode=form_post, the configured Auth0 audience as well as MCP resource,
and the exact /connect/callback URI. A short-lived
authenticated HttpOnly Secure SameSite=None transaction cookie binds random state,
PKCE verifier, issuer and client; only this transaction cookie permits the
cross-site provider POST. The existing portal cookie remains SameSite=Lax.
Reject wrong method/origin, duplicate/missing fields, tampering, expiry and
configuration drift before exchange. The library validates discovery/issuer and
PKCE; existing resource-token verification then requires the exact enabled
owner. Consume the transaction through existing authenticated CSRF replay
storage before creating the portal session. One callback request makes at most
one exchange. A separate replay may attempt an exchange but cannot issue a
second session, and no automatic retry occurs. Discard OAuth tokens; request no
offline_access/openid and accept no ID token as authority. Return only sanitized
errors and clean /connect redirects. No code/token is included in HTML or URLs.

Credential changes still require the existing portal session, origin, bounded
form, one-use CSRF and one read-only validation before atomic sealed replacement.
MCP and onboarding switches remain independent and no sign-in changes either.
One public browser client plus a portal-session secret are separate live setup
prerequisites; preserve the credential key and private schema-v3 identity/key/
revision bindings. No auth client is created, secret changed or production enabled
by implementation. Each sign-in adds bounded issuer discovery/code-exchange work
and one authenticated replay-storage write; no polling, keep-warm calls or new
paid service. With app-local quotas intentionally absent, aggregate requests can
still incur usage and cost until disabled; this is not a hard billing cap.

The remaining design below is historical, not an alternative implementation.

## Context

Historical design: its tier/budget and schema-v1/v2 compatibility decisions are
superseded by `remove-nemlig-local-rate-limits`. Only the current schema-v3
configured-family contract is supported. Do not implement the old migration or
dynamic-enrollment paths below without a separately re-baselined plan.

See `proposal.md` for motivation and the delta specs for observable behavior.
The current schema stores subject, principal key, tier, enablement, and plaintext
Nemlig credentials together inside one encrypted Worker secret. Both the Worker
and the fixed Node Container parse that policy; the Container creates one
principal context and obtains credentials directly from the policy. The Worker
already calls the fixed Container controller Durable Object once for atomic
admission before it forwards an MCP request.

The installed MCP SDK supports URL-mode elicitation, but ChatGPT support must be
capability-detected rather than assumed. The existing Auth0 dynamic client flow
authenticates ChatGPT to the MCP resource; it cannot safely authenticate a
separate browser form. The separate onboarding application can use the current
Auth0 Free database/social login, but Organizations are trial-only and would
raise the continuing cost to at least $1,750/month. Provider configuration,
encryption-key provisioning, credential migration, the first invitation, and
production rollout are human checkpoints.

## Goals / Non-Goals

**Goals:**

- Let an invited user own credential entry, rotation, status, and revocation
  without giving the password to the operator or ChatGPT.
- Bind the verified-email browser identity and later MCP identity to the same
  Auth0 subject and accepted principal record.
- Let an owner-recorded exact-email invitation create the recipient's Tier 1
  principal without manual subject copying or a second owner enable step.
- Make rotation and revocation effective on the next MCP request, including an
  already-open session.
- Reuse the existing Worker, Auth0 tenant, fixed controller Durable Object, and
  single Container while adding no package or external storage service.
- Keep migration disabled-first, reversible, bounded, and independently
  observable without secret-bearing evidence.

**Non-Goals:**

- Public self-signup, end-user invitation issuance, user-selected tiers, Nemlig
  password recovery, shared accounts, or selecting another principal.
- Auth0 Organizations, changing ChatGPT's third-party OAuth client, automating
  Auth0 Management API invitations, or adding an email service.
- Giving the browser direct access to stored ciphertext, Durable Object APIs, or
  the Container.
- Expanding Nemlig mutation behavior or using a basket read/write as credential
  validation.
- Guaranteeing cryptographic erasure from Cloudflare backups; revocation removes
  the active record and encryption-key rotation handles compromise recovery.

## Decisions

### 1. Use fixed-URL exact-email invitations with an Auth0 Free web session

`https://nemlig-mcp.broesby.dk/connect` is constant and contains no email,
subject, token, state, credential, or preauthenticated capability. A new
confidential Auth0 Regular Web Application in the existing EU tenant uses
authorization code with PKCE and an exact Worker callback. In the owner portal,
the owner enters one exact email and receives only confirmation to share the
same fixed URL through an existing channel. The controller stores a
domain-separated HMAC-SHA-256 digest of the normalized email, a random opaque
invitation id, creation/expiry timestamps, and status; it never stores or
returns the email. The existing browser-session key also keys the digest, so no
new secret is needed. Pending invitations expire after seven days, are capped at
fifteen, and can be cancelled by the owner.

The Worker keeps a short-lived, server-authenticated, `Secure`, `HttpOnly`,
`SameSite=Lax` browser session and a single-use CSRF value. After Auth0 login it
requires `email_verified=true`, recomputes the digest, and atomically consumes a
matching invitation while binding the verified `sub` to one pending Tier 1
principal. Missing, expired, cancelled, reused, and wrong-email cases return one
constant denial shape. Later, ChatGPT's dynamically registered client presents
the same authoritative `sub`, which the gateway resolves against that record.
This avoids paid Organizations, a guessable stored email hash, an application
bearer-token link, a Management API machine client, and an email provider.

### 2. Prefer URL elicitation, but make the fixed page independently usable

When a client declares URL elicitation, the MCP server requests the fixed
connection page through that capability. Otherwise a connection-status result
provides non-secret manual navigation guidance. The server never sends form-mode
elicitation for either field. The page authenticates the human again, so copying
the public URL cannot bind a victim's credential to an attacker's session.

This avoids waiting for a ChatGPT-specific feature while still using the MCP
standard when available. The implementation will use the already-installed SDK;
no compatibility shim or new package is needed.

### 3. Split static operator policy from accepted principals and credentials

Principal-policy schema version 2 contains the Tier 0 owner, tier rules, budgets,
revision, and invitation defaults. Pending invitation digests and accepted
invitees live in separate records inside the existing controller Durable Object.
Accepted records contain subject, random opaque principal key, Tier 1 assignment,
status, invitation id, and timestamps. Credentials live in separate records keyed
by the opaque principal key. Unknown Auth0 users cannot create either record.

Issuing an invitation is the owner's explicit conditional Tier 1 grant. Exact-
email redemption creates a pending principal; successful credential validation
and automated isolation prerequisites activate it without a second manual owner
step. The owner retains disable/revoke control, while the invited user controls
only their own Nemlig connection. This removes manual subject copying without
creating public registration or user-selected access.

During migration, the runtime supports the current version-1 owner credential
as an explicit legacy fallback only for that owner. Version 2 never falls back
between principals. The fallback is removed after record-based owner acceptance.

### 4. Use authenticated encryption with explicit binding and rotation

The Worker validates inputs, creates a monotonically increasing generation and a
fresh 96-bit nonce, and encrypts the normalized JSON credential pair using
AES-256-GCM from the platform Web Crypto API. A 32-byte Cloudflare secret is the
key; authenticated additional data includes envelope schema, policy revision,
principal key, and generation. The stored record contains only those non-secret
fields plus nonce and ciphertext. Decryption accepts only the current schema and
configured key version and returns one generic failure class.

This uses the platform implementation rather than a crypto dependency. Passwords
are never normalized or trimmed; the username follows the existing bounded
schema. Key versioning permits deliberate re-encryption later without building a
general key-management framework now.

### 5. Reuse the fixed controller admission operation

Encrypted credential records live beside usage state in the existing fixed
controller Durable Object, under principal-scoped keys. The existing atomic
admission RPC checks enablement, quota, breaker, credential presence, and current
generation together. On admission it returns the small sealed envelope and
generation to the Worker; the Worker replaces any client-supplied internal
headers and forwards that sealed value only over the existing internal Container
request. The Container receives the same key as a secret, verifies/decrypts the
envelope, and binds each MCP session and principal context to its generation.

A missing or changed generation, disabled principal, or revoked principal
rejects the next request and closes the obsolete session. This makes revocation
immediate without polling or a second Durable
Object call per request. A separate namespace or database would duplicate the
existing serialized admission boundary and add cost and failure modes.

### 6. Validate before an atomic replace

The connection POST encrypts the candidate in memory and sends it through a
private Worker-to-Container validation route. That route performs one bounded
Nemlig login and one cheapest authenticated read, returns only an allowlisted
outcome, and cannot invoke MCP tools or basket operations. The Worker writes the
new generation only after success. Failure discards the candidate and leaves the
previous generation active.

Validation is disabled independently by `MCP_CREDENTIAL_ONBOARDING_ENABLED`,
bounded by existing total/backend timeouts, and limited conservatively per
principal and globally before Container wake. There is no automatic retry; the
human may retry after a sanitized result.

### 7. Keep the portal server-rendered and deliberately boring

The Worker returns minimal semantic HTML with native owner-only invitation input
and username/password inputs, password-manager autocomplete attributes, no
stored-value preload, no third-party assets or JavaScript, and `Cache-Control:
no-store`. CSP, frame denial, referrer restriction, MIME protection, permissions
policy, origin checks, bounded body parsing, POST-only changes, generic errors,
and constant-shape status responses reduce disclosure and phishing surfaces.

Only credential-present state and non-secret timestamps are displayed. Neither
username nor any masked password fragment is returned, because even partial
values create an unnecessary account-discovery surface.

### 8. Preserve the existing cost envelope

Ordinary MCP requests still make one controller admission call and address at
most the fixed single Container. The sealed envelope adds bounded bytes to that
existing internal request but no extra storage RPC. Portal GETs stop at the
Worker/Auth0 boundary; successful management operations add a small number of
controller reads/writes. `remove-nemlig-local-rate-limits` supersedes the former
validation-rate gates. There is no polling, alarm, queue, scheduled work, log drain,
keep-awake request, extra namespace, or autoscaling.

The onboarding switch, authorization, CSRF, request deadlines and existing
one-Container ceiling remain. Removing validation rates allows more provider
login traffic outside MCP usage caps, and replay history grows with actions
until signed-token expiry. This is not a hard billing or request-count cap.
Any measured usage outside the existing
Cloudflare/Auth0 allowances requires a new human cost decision.

### Implementation map

- `principal-policy.ts` keeps schema-v1 owner migration support and parses the
  credential-free schema-v2 owner, budgets, and invite defaults.
- `credential-envelope.ts` uses platform Web Crypto for the bounded sealed
  credential value; no crypto package is added.
- `cloudflare-worker.ts`, `cloudflare-gateway.ts`, and `cloudflare-usage.ts`
  extend the existing fixed controller admission/storage boundary and Worker
  routes; no namespace, Container, or per-request storage call is added.
- `auth0.ts` and the Worker portal code use the existing issuer plus one
  human-configured Free web application; the existing ChatGPT dynamic client
  remains unchanged.
- `http.ts` and `mcp.ts` consume only the controller-supplied credential
  generation and existing MCP SDK URL elicitation support.
- Existing focused tests, production acceptance/deploy checks, privacy scripts,
  and `docs/cloudflare-operations.md` provide the runnable evidence and runbook.

This map adds no dependency, storage service, Durable Object namespace,
Container, autoscaling, polling, scheduler, queue, or paid service. Ordinary MCP
traffic retains one controller admission and at most one fixed Container wake.

## Risks / Trade-offs

- [A compromised Worker secret can decrypt every active record] -> Keep the key
  separate from stored envelopes, restrict provider access, version it, document
  emergency rotation, and never expose ciphertext through public routes.
- [A stored plain email hash would be guessable] -> Key a domain-separated HMAC
  with the existing browser-session secret, store no email, and return only an
  opaque invitation id and constant-shape status.
- [A second Auth0 application adds configuration drift] -> Use exact issuer,
  callback, logout, grant, and secret checks in the runbook; create it only at
  the human provider checkpoint and record non-secret identifiers.
- [A manually shared invitation lacks automatic email delivery] -> The owner
  records the email and shares only the fixed URL through an existing channel;
  add delivery automation only if repeated use justifies a reviewed provider.
- [ChatGPT may not advertise URL elicitation] -> Keep the same fixed HTTPS page
  as a manual fallback and verify real client capabilities during acceptance.
- [Credential validation wakes the fixed Container] -> Keep onboarding off by
  default, authorize before wake, make one attempt with no retry, and never use
  validation as a health poll.
- [Rotation interrupts an open conversation] -> Reject the obsolete generation
  immediately and return concise reconnect guidance instead of continuing with
  stale credentials.
- [Durable Object point-in-time recovery may retain deleted ciphertext] -> Treat
  deletion as access revocation, document provider retention, and rotate the
  encryption key if cryptographic compromise recovery is required.
- [A dual-read migration fallback could outlive migration] -> Accept legacy
  credentials only for the single owner under schema version 1, test its absence
  in version 2, and make fallback removal an acceptance gate.

## Migration Plan

1. Implement schema-v1 compatibility, schema-v2 credential-free policy parsing,
   encryption envelopes, controller records/admission, portal routes, Container
   generation binding, validation, tests, and operations documentation without
   provider mutation.
2. Run focused tests, strict OpenSpec validation, privacy checks, `pnpm verify`,
   package smoke, and the credential-free Cloudflare dry run; commit, push, and
   require exact-head CI.
3. At the human checkpoint, create one ordinary Auth0 Free web application, keep
   the ChatGPT third-party client unchanged, set exact callbacks, and provision
   the browser-session, OAuth-client, and encryption secrets without recording
   their values.
4. Record the enabled pre-migration Worker version, deploy the exact commit with
   both `MCP_ENABLED=false` and onboarding disabled, and prove both public routes
   fail closed without Container activity.
5. Enable onboarding only, authenticate as the owner, submit the owner's
   credential directly in the portal, and pass bounded read-only validation.
   Keep the legacy policy secret and rollback target intact.
6. Switch to schema-v2 policy with the owner record, enable MCP, and prove owner
   read-only ChatGPT access, generation rotation, stale-session rejection,
   revocation/reconnect, privacy-safe logs, breaker state, and Container ceiling.
7. At the human checkpoint, record the boss's exact email in the owner portal and
   share only the fixed connection URL through an existing secure channel. Have
   the boss authenticate with that verified email, consume the invitation, store
   their own credential, and verify account/state isolation. Treat the invitation
   as the owner's conditional Tier 1 grant and activate only after credential
   validation and automated isolation prerequisites pass; then verify the same
   subject works through the unchanged ChatGPT client.
8. Remove the version-1 credential fallback only after both principals pass
   acceptance. If any gate fails, disable onboarding and MCP, restore the
   recorded version/policy, and verify owner read-only access before proceeding.
