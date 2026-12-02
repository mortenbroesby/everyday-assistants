## MODIFIED Requirements

### Requirement: Authentication protects backend wake-up

The gateway SHALL authenticate the configured private-family Auth0 token,
authorize the subject as either the static Tier 0 owner or an enabled record in
the invitation-gated principal registry,
confirm that principal has a current credential generation through the existing
atomic admission boundary, and apply tier admission before forwarding a useful
request, touching the MCP Container, or contacting Nemlig.

#### Scenario: Gateway admission and denial

- **GIVEN** a request reaches the production gateway
- **THEN** The default production policy SHALL contain only the existing Tier 0 owner;
  the system SHALL NOT add public registration.
- **AND** An owner-recorded exact-email invitation SHALL be the conditional Tier 1
  grant, and the invitee SHALL become enabled only after verified-email redemption,
  credential validation, and required isolation prerequisites succeed.

#### Scenario: Unauthenticated Internet request arrives

- **WHEN** a caller lacks valid owner authorization
- **THEN** the gateway rejects the request without reading credential or usage
  state, waking or calling the MCP Container, or contacting Nemlig

#### Scenario: Unknown authenticated principal arrives

- **WHEN** a valid token belongs to a subject absent from the static owner and
  invitation-gated principal registry
- **THEN** the gateway returns a stable non-sensitive denial without reading
  credential or usage state, waking or calling the MCP Container, or contacting
  Nemlig

#### Scenario: Authenticated owner sends a valid request

- **WHEN** the configured Tier 0 owner presents valid authorization, has a
  current credential generation, and the global and tier usage controls permit
  the request
- **THEN** the gateway forwards only the validated request and that owner's
  current sealed credential generation to the fixed MCP Container for the
  owner's isolated account and state

#### Scenario: Allowed invitee sends a valid request

- **WHEN** an enabled configured principal presents valid authorization, has a
  current credential generation, and the global and tier usage controls permit
  the request
- **THEN** the gateway forwards only the validated request and that principal's
  current sealed credential generation to the fixed MCP Container for that
  principal's isolated account and state

#### Scenario: Credential is absent or revoked

- **WHEN** an authenticated configured principal has no current credential
  generation
- **THEN** admission fails closed before Container wake or Nemlig access and
  returns only sanitized connection-required guidance

## ADDED Requirements

### Requirement: Bounded owner browser authentication adapter

The owner portal SHALL use the installed maintained OAuth client with an exact
configured HTTPS issuer/resource, pre-registered public browser client and
fixed POST callback.

#### Scenario: Browser transaction boundaries

- **GIVEN** the owner authentication adapter handles a browser transaction
- **THEN** Its authenticated expiring transaction cookie SHALL bind state, PKCE
  verifier, issuer and client.
- **AND** OAuth fetches SHALL be bounded to the issuer origin, reject redirects and
  never automatically replay code exchange.
- **AND** After existing token verification, exact enabled owner authorization and
  authenticated one-use transaction consumption SHALL precede portal authority.
- **AND** No OAuth code/token SHALL enter URLs, rendered HTML, logs or tool results.

#### Scenario: Invalid callback or identity arrives

- **WHEN** transaction binding, expiry, method, origin, fields, issuer, client,
  owner authorization or one-use consumption fails
- **THEN** no portal session, credential replacement or Container wake occurs,
  and only a sanitized failure is returned

#### Scenario: Migration is not yet accepted

- **WHEN** the browser client, portal secret, private v3 policy or owner credential
  validation is unverified
- **THEN** release remains held or MCP disabled; machine fixtures do not count as
  real owner credential or native ChatGPT acceptance

### Requirement: Exact-email invitation and principal-registration boundary

The onboarding web application SHALL accept new principals only through an
unexpired pending invitation recorded by the owner for the exact authenticating
email address.

#### Scenario: Invitation storage and redemption

- **GIVEN** enrollment uses a private-beta invitation
- **THEN** Storage SHALL contain only a domain-separated keyed digest of the normalized
  email plus bounded non-secret invitation metadata, and redemption SHALL require a
  matching verified Auth0 email before atomically consuming the invitation and binding
  the authoritative subject.
- **AND** The connection URL SHALL stay fixed and contain no invitation secret, email,
  subject, or preauthenticated capability.
- **AND** Accepted principal records SHALL be stored in the existing fixed controller
  boundary; the service SHALL NOT add Auth0 Organizations, an invitation-token system,
  Management API machine client, email provider, database, secret, or Durable Object
  namespace.

#### Scenario: Valid exact-email invitation is redeemed

- **WHEN** the invited recipient opens the fixed page and authenticates with a
  verified email whose keyed digest matches one current pending invitation
- **THEN** the service atomically creates or resumes one pending Tier 1 principal
  bound to the verified subject, consumes the invitation, and never persists or
  returns the email

#### Scenario: Invalid invitation redemption occurs

- **WHEN** the invitation is missing, expired, cancelled, already consumed, or
  belongs to a different verified email
- **THEN** enrollment fails closed with a constant-shape denial without creating a
  principal, reading credential state, waking the Container, or contacting Nemlig

#### Scenario: Existing ChatGPT client authenticates

- **WHEN** an accepted principal uses the existing third-party ChatGPT OAuth
  client and presents the same authoritative Auth0 subject
- **THEN** the gateway resolves the principal registry record without requiring
  an invitation or email claim or changing the ChatGPT client configuration

#### Scenario: Owner creates or cancels an invitation

- **WHEN** the authenticated owner records or cancels an exact-email invitation
- **THEN** the service stores or removes only its keyed digest and bounded expiry
  metadata, returns no reusable capability, and leaves the fixed connection URL
  unchanged

### Requirement: Encrypted principal credential records

The hosted service SHALL store each accepted principal in a bounded record and
each Nemlig credential pair as a versioned authenticated-encryption envelope
scoped to one opaque principal key.
The encryption key SHALL be a separately managed hosted secret. Plaintext
credentials and encryption keys MUST NOT be persisted in Durable Object storage,
principal policy, logs, metrics, traces, responses, URLs, source control, or
deployment artifacts.

#### Scenario: Credential is stored

- **WHEN** bounded validation succeeds for an invited principal
- **THEN** storage contains only a schema version, credential generation,
  authenticated ciphertext, nonce, and non-secret timestamps bound to that
  principal's opaque key, while the separate principal record contains only
  subject, opaque key, Tier 1 status, invitation metadata, and timestamps

#### Scenario: Stored record is copied to another principal

- **WHEN** a credential envelope is read or presented under a different
  principal key, schema, or generation than its authenticated binding
- **THEN** decryption fails closed and no Nemlig request is made

#### Scenario: Principal credential changes during an MCP session

- **WHEN** the current credential generation is rotated or revoked
- **THEN** subsequent requests cannot continue using a session bound to the old
  generation and must establish a new valid principal session or reconnect

### Requirement: Secure credential-management web boundary

The credential-management surface SHALL use a separate disabled-by-default
configuration switch, authoritative Auth0 browser authentication, server-side
session protection, CSRF defense, restrictive security headers, HTTPS, bounded
request bodies, and no third-party scripts. It SHALL reject client-supplied
internal credential headers and SHALL NOT rely on an identity or secret carried
in a connection URL.

#### Scenario: Credential onboarding is disabled

- **WHEN** the onboarding switch is not exactly enabled
- **THEN** connection, validation, rotation, and revocation requests fail closed
  before credential storage, Container wake, or Nemlig access while the ordinary
  MCP kill-switch behavior remains unchanged

#### Scenario: Cross-site or oversized submission arrives

- **WHEN** a credential request lacks valid browser-session and CSRF binding,
  violates the allowed origin, or exceeds the bounded input size
- **THEN** it is rejected before credential parsing, storage, Container wake, or
  Nemlig access

#### Scenario: Connection page is rendered

- **WHEN** an invited principal opens the authenticated connection page
- **THEN** it renders password-manager-compatible username and password fields,
  does not preload stored values, and uses no cacheable or third-party content

### Requirement: Bounded credential validation and cost

Credential validation SHALL perform at most one bounded Nemlig authentication
attempt and one bounded authenticated read, SHALL perform no basket, favorite,
profile, address, order, delivery-slot, or payment mutation, and SHALL retain
authorization and CSRF replay protection before Container access without an
app-owned request-rate gate, as superseded by `remove-nemlig-local-rate-limits`.

#### Scenario: Credential validation limits

- **GIVEN** the service validates or retrieves a principal's credentials
- **THEN** Credential lookup for ordinary MCP traffic SHALL reuse the existing
  controller admission operation and SHALL NOT add polling, a recurring job, another
  Container, another Durable Object namespace, or another per-request storage round
  trip.

#### Scenario: Repeated invalid submissions occur

- **WHEN** an eligible principal submits distinct authenticated, CSRF-protected
  validations beyond the former minute thresholds
- **THEN** each performs bounded read-only validation without a rate denial;
  failures preserve the previous credential and replayed actions are rejected

#### Scenario: Maximum ordinary MCP workload occurs

- **WHEN** ordinary authenticated traffic reaches the existing hard operation
  ceilings
- **THEN** credential generation checks remain part of the existing bounded
  admission path and do not create request amplification, autoscaling, or
  unbounded storage growth

### Requirement: Credential migration is reversible

Production migration SHALL begin disabled, preserve a recorded pre-migration
rollback target, support the legacy owner credential only during the bounded
migration window, and remove credentials from the principal policy only after
the owner record passes read-only acceptance. No invitee SHALL be activated until
their exact-email invitation, credential record, and isolation prerequisites
pass; recording the invitation SHALL constitute the owner's explicit conditional
activation grant.

#### Scenario: Owner migration fails

- **WHEN** the owner cannot authenticate through the migrated credential record
  or any privacy, isolation, cost, or rollback check fails
- **THEN** the service remains disabled or returns to the recorded safe version
  without enabling an invitee or deleting the last known-good owner path

#### Scenario: Migration acceptance succeeds

- **WHEN** the owner record, one invitee record, generation invalidation,
  revocation, read-only ChatGPT access, logs, and cost controls all pass
- **THEN** the operator may remove legacy credentials from the principal policy,
  and the accepted invitee may activate under the owner-issued invitation grant
  without a second manual subject or enablement action
