## Purpose

Define the owner-visible lifecycle of temporary Local baskets independently of
ChatGPT transcript and MCP-container lifetime, while retaining strict real-basket safety.

## ADDED Requirements

### Requirement: Durable owner Local basket inventory
The system SHALL maintain Local baskets for one authenticated owner independently
of ChatGPT conversation identity.

#### Scenario: Owner inventory lifecycle

- **GIVEN** a Local basket is created, accessed, or expired
- **THEN** Each Local basket SHALL have an opaque stable identifier, creation time,
  last-activity time, expiry time, and current normalized product snapshot, including
  all known presentation fields or an explicit unavailable state tied to the exact
  product identifier.
- **AND** Missing facts SHALL remain unknown; restoration SHALL NOT fabricate a complete
  or available product.
- **AND** An owner SHALL be able to create a Local basket, list its unexpired Local
  baskets, select one as current, and explicitly delete one.
- **AND** One Local basket SHALL contain no more than 500 product lines.
- **AND** The owner SHALL retain no more than 50 Local baskets; creating another SHALL
  silently evict the least-recently-used basket.
- **AND** The inventory SHALL display a short non-secret prefix of the stable
  identifier, last-active date, and unique-product count.
- **AND** It SHALL NOT require a user-editable or generated human-readable basket name.

#### Scenario: Owner resumes from another chat
- **WHEN** the owner selects an unexpired Local basket from a supported new or old chat
- **THEN** the same current products and quantities are available
- **AND** no Nemlig basket operation occurs

#### Scenario: An unavailable product is restored
- **WHEN** an owner restores a line with an explicit unavailable product view
- **THEN** the same exact product identifier, quantity, and unavailable state are retained
- **AND** no missing presentation fields or provider-write authority are fabricated
- **AND** fresh submission preparation still skips confirmed unavailable products and blocks unresolved identity or availability

#### Scenario: Owner deletes a Local basket
- **WHEN** the owner explicitly deletes one Local basket
- **THEN** that Local basket is unavailable to subsequent reads or edits
- **AND** other Local baskets and the real Nemlig basket remain unchanged

#### Scenario: Line limit is exceeded
- **WHEN** a create or update would make a Local basket contain more than 500 product lines
- **THEN** the operation fails without partially persisting the attempted change

#### Scenario: Appending an exact product already in the basket
- **WHEN** an append contains the exact product ID of an existing Local basket line
- **THEN** the system increases that line's quantity instead of creating a duplicate
- **AND** it does not merge distinct product variants

#### Scenario: Inventory reaches its capacity
- **WHEN** an owner creates a fifty-first Local basket
- **THEN** the Local basket with the oldest last-activity time is removed before
  the new Local basket is retained
- **AND** an old card for the removed basket offers the same select-or-create
  landing state as an expired or manually deleted basket

### Requirement: Activity-based one-day retention
Every Local basket SHALL expire 24 hours after its most recent intentional
basket interaction. Explicit basket open, selection, local edits, and an active
mounted-viewer heartbeat no more frequent than hourly SHALL refresh that
lifetime; passive ChatGPT conversation opening or restored card rendering SHALL
NOT. Reads, edits, selection, and recovery SHALL enforce expiry; expired records
SHALL be removed from active inventory and eventually deleted from durable storage.

#### Scenario: Expiry is reached
- **WHEN** the owner opens or edits a Local basket at or after its expiry time
- **THEN** the system reports that it expired and offers an explicit new Local basket path
- **AND** it does not silently recreate prior products or alter the Nemlig basket

#### Scenario: Active viewer remains open
- **WHEN** an active mounted viewer remains open for more than one hour
- **THEN** it refreshes the Local basket lifetime no more than once per hour
- **AND** it stops refreshing when the viewer is inactive or unmounted

### Requirement: Local basket ownership survives credential reconnection
An authenticated owner's Local baskets SHALL remain available after that owner
reconnects or rotates Nemlig credentials. Credential state SHALL NOT provide
authorization to read another owner's Local baskets or restore provider-write
authority.

#### Scenario: Owner reconnects Nemlig
- **WHEN** the same authenticated ChatGPT owner reconnects Nemlig credentials
- **THEN** the owner's unexpired Local baskets remain selectable
- **AND** any provider action still requires fresh validation, preparation, and approval

### Requirement: Restored Local baskets carry no write authority
A restored Local basket SHALL preserve only local shopping state and, when a
provider write was attempted, a non-authorizing uncertainty fence. It SHALL NOT
preserve a prepared payload, approval, or reusable provider operation. A real
Nemlig addition SHALL require fresh validation, a newly prepared exact effect,
explicit authorization, and existing verified readback safeguards unless the
uncertainty fence requires inspection of the real Nemlig basket first.

#### Scenario: Basket is resumed after a process restart
- **WHEN** an owner resumes a Local basket after a container restart
- **THEN** they can inspect and edit local products
- **AND** any real-basket submission must be freshly prepared before it can be authorized or applied

#### Scenario: Provider write may have completed before restart
- **WHEN** a container is replaced after the submission-attempt fence is stored
  but before verified provider readback and Local basket deletion
- **THEN** the recovered Local basket directs the owner to inspect the real
  Nemlig basket and blocks preparation or automatic retry
