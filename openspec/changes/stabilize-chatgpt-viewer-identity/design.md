## Context

See proposal.md for motivation and the delta specification for behavioral
requirements.

Baseline main `7c79bddc47801ddbc4b0bd1d7110a4a50ffaf7d8` records v16 deployment but a
fresh native card displaying the retired-resource notice. That observation does
not establish which URI was requested or whether a resource read occurred.

The existing viewer uses server-owned snapshots, card-scoped current-view
tokens, revision checks, bounded stale-state recovery, and protected
submission. The card-scoped authority is the demonstrated source of a card
that first renders correctly then becomes unusable after a host remount or a
later rendered card. Replace only that authority layer with one active list per
authenticated conversation. The current build is self-contained; the new
resource is a stable shell with a narrowly validated fixed-origin manifest and
content-addressed UI bundle.

Source context:

- `../../specs/nemlig-chatgpt-integration/spec.md`
- `../voice-first-product-review/design.md`
- `../voice-first-product-review/tasks.md`
- `../voice-first-product-review/specs/nemlig-chatgpt-integration/spec.md`

## Goals / Non-Goals

**Goals:**

- One permanent identity, explicit forward-only cutover, observable resource
  binding, and separate proof of current data and loaded code.
- Let every supported card act on the one current, conversation-owned Draft
  list without an application-generated card identifier.
- Preserve exact prepared submission binding and all real-basket safeguards.

**Non-Goals:**

- Recovering old chats/cards, migrating draft state or approval, automatic
  reconnect, new OAuth registration, third-party code loading, a new asset
  service, background polling, durable draft storage, or basket operations.
- Hot-swapping an already-mounted predecessor bundle, client-authoritative
  shopping state, operation queues, or a durable-object migration.

## Decisions

### One identity for new cards

Bind new cards to `ui://nemlig/shell-v2.html` after the native photo-policy cutover.
Keep `ui://nemlig/shell.html` readable with the same shell and policy for existing cards. Retire the previously
current `ui://nemlig/draft-list.html` as well as the unversioned product-viewer
URI and v1-v16. Keep both descriptor aliases equal and retain the existing MIME
type.

At implementation, enumerate the published inventory at the integration base
and retire every prior identity, including any concurrently published identity.
Keep those registrations inert permanently; do not alias them to live controls.

The shell URI remains stable across releases. Release/package versions follow
normal policy but are not cache workarounds. If compatibility cannot be
maintained, stop for an explicit contract/cutover decision; do not silently
rotate the URI.

### Bounded static bundle generations

Use Vite's emitted manifest and existing Zod, crypto, zlib, and fetch APIs;
add no package. Validate exact content-addressed paths, SRI digests, build
digest, MIME, CORS, cache policy, bounded bodies and request deadlines. Cap one
generation at 1.5 MB raw and 350 KB gzip; cap the candidate plus its retained
predecessor at twice those totals.

Before the existing Worker deploy, read the starting Worker's source revision
to identify its published viewer identity. Only a recognized pre-shell
identity permits an empty predecessor. A shell-era predecessor must be fetched
and fully validated from the public manifest and assets; missing assets abort
the deployment. Verify that the starting Worker version has not changed after
capture, then package the candidate manifest with both content-addressed asset
pairs. After deployment, public acceptance verifies the candidate manifest and
assets; the deployment path separately verifies the predecessor URLs remain
available. Keep only one predecessor and use no new workflow or storage.

### One implicit active Draft list per authenticated conversation

The server keeps one bounded, temporary Draft list keyed by the existing
principal-and-conversation owner. `start` preserves that list, `show` reads it,
and local actions act on it directly. There is no caller-supplied review ID,
view ID, or revision. A second rendered card does not revoke the first; a
sequential action from either updates the same list.

Keep the existing owner derivation, busy lock, bounded LRU capacity, product
validation, clone-then-commit updates, terminal-outcome handling, and
conversation isolation. Concurrent operations fail cleanly through the busy
lock rather than being queued or silently reordered. End, eviction, and
process loss discard temporary state; the server never reconstructs acceptance
or submission authority from a card.

The only client-supplied state binding that remains is `submission_id`. A
prepared submission has the exact Ready products and quantities. Any Ready
change invalidates it, and submit checks the exact ID before provider work.
To-decide-only changes preserve a still-valid prepared Ready payload. The
submission ID is not a card token and cannot select another conversation's
list.

### Current state does not imply current code

Rendering starts from authenticated, conversation-scoped server state. A
supported remount can read that state without activation. Browser state and
retained results cannot grant authority or restore approval.

A mounted shell reads `/ui/nemlig/manifest.json` with `no-store`, omitted
credentials, a five-second timeout, and redirects rejected. It accepts only
fixed-origin `/ui/nemlig/assets/<sha256>.js` and `.css` paths whose SRI digests
match their content-addressed names. Those assets are bundled into the existing
Worker's static-assets directory; MCP and connection routes remain worker-first
and unchanged, and asset requests do not wake the Container. The manifest and
assets are deployed with the Worker version, with no separate storage service.

Each fresh mount loads the bundle selected by the current manifest once. The
mounted card never polls, swaps bundles, or remounts shopping work. A cached
shell therefore gets current compatible code when it is mounted, while active
quantity edits, selection, typed searches, preparation, confirmation, and
uncertain outcomes remain with the code that started them. The browser reports
the shell marker and executing bundle digest separately. Native loaded-build
acceptance remains separate from deployment and resource-read success.

### Minimal diagnostic evidence

Observe authenticated `resources/read` at the existing application boundary.
Emit at most one small event per handled read using a strict allowlist:

- `uri_class`: `current`, `retired`, or `other`
- `artifact_id`: SHA-256 of exact returned current HTML, otherwise null
- `correlation_id`: server-generated request-scoped diagnostic identifier

A fixed event name/schema identifier is permitted. Do not serialize raw URI
input, request bodies, response bodies, errors, headers, principal/session/chat
identifiers, or shopping data. Reuse an existing trustworthy diagnostic
correlation where available; otherwise generate a request-local identifier.
Never derive it from identity or shopping data.

Reuse existing diagnostic output and retention; add no telemetry service,
storage, polling, or provider requests. Diagnostics must not affect tool
authority or protocol correctness. Keep stdout clean for stdio MCP.

Provide a non-secret shell marker and expose the manifest's bundle digest in the
mounted document for native inspection. The acceptance record pairs these with
the shell HTML digest and exact asset integrity digests. None is an
authorization token or independent proof of every rendered byte.

Record missing host-read evidence honestly. A prefetch can precede the tool
call; a cached render can produce no read. Do not fabricate a
tool-to-resource correlation from timing alone.

### Preserve server safety

Do not change tool authority or submission semantics as a side effect of URI
retirement. A URI or build marker is not an authentication credential.

Keep principal/conversation ownership, fresh product/basket validation, exact
prepared authorization, single-use application, additive writes, readback,
and uncertain-write no-retry behavior. Remove only view/revision authority for
local Draft list actions. Retain cancellation and unavailable-state handling.

Passive host payloads are presentation data, not new server authority. After a
local operation returns a correlated snapshot, a delayed passive payload must
not visually roll it back. Use the existing local-call/cancellation lifecycle
for that ordering; do not replace removed server revisions with another public
business identifier. A user can explicitly read the current list when later
server state is needed.

Old fetched resources are inert. Already-cached code cannot be remotely erased;
it is unsupported and remains subject to server checks. A predecessor bundle
that requires the removed identifiers cannot be made compatible in-place; it
needs a supported remount. Do not promise that reconnection revokes every old
host session or destroys old server memory.

### Operator cutover

After separately accepted code delivery and deployment, the operator performs
the approved clean installation/reconnection for the intended MCP endpoint.
Do not automate disconnect, replacement, consent, credentials, or OAuth client
changes. Do not change the endpoint or provider architecture.

The supported entry point is a new chat. No old draft, view token, prepared
submission, or approval is imported. Existing temporary state may expire under
its existing lifecycle; the plan does not add a bulk deletion mechanism.

## Risks / Trade-offs

- Host retains old metadata or code → capture the boundary and leave delivery
  pending; do not automatically reconnect or churn URIs.
- A stable URI hides an incompatible code update → require compatibility
  evidence and native build acceptance; stable naming alone is not an update
  mechanism.
- Legacy code remains in old chats → those chats are unsupported, and current
  server checks remain mandatory.
- A delayed passive host payload can visually undo a local action → preserve
  the existing correlated-call/cancellation ordering and test the regression
  without inventing a replacement revision field.
- Process restart or eviction loses the temporary list → show unavailable state
  and require an explicit fresh start; never restore selections or approval.
- Diagnostics leak arbitrary input or increase logging → use strict fields, one
  bounded event per read, existing retention, and privacy/call-count tests.

## Migration Plan

1. Implement and verify identity, retirement, diagnostic evidence, and focused
   synthetic regressions.
2. Reconcile the competing URI policies in `voice-first-product-review` and
   connector recovery documentation without rewriting historical evidence.
3. Complete normal review, exact-head CI, release-note/version policy, and
   separately authorized deployment.
4. Operator performs clean cutover; capture installed binding and both native
   acceptance runs.
5. Sync/archive only after applicable evidence passes. Keep old native gaps
   marked superseded by this cutover, never retrospectively passed.

Rollback must preserve the permanent identity and retired-resource policy.
Use a compatible artifact under the permanent identity or text-only fallback;
do not restore a pre-cutover release that advertises old live viewers.
Any provider rollback remains an operator-controlled production action.

## Open Questions

None. The host's cache behavior remains an empirical acceptance result rather
than a design assumption.
