## Purpose

Provide a temporary In Review and Ready selection shared by conversation and
touch, with an explicit, safely approved later transfer to the Nemlig basket.

## ADDED Requirements

### Requirement: Shared private product review
The system SHALL maintain the same principal-and-conversation-bound temporary review snapshot for
voice and touch. In Review SHALL contain unresolved products; Ready SHALL
contain only locally accepted products. Local acceptance, quantity change,
replacement, removal and navigation SHALL NOT modify the Nemlig basket.

#### Scenario: Accept some products
- **WHEN** the user accepts selected exact products by voice or touch
- **THEN** those products move to Ready and unresolved products remain
  In Review, with no provider mutation

#### Scenario: Conflicting or foreign state
- **WHEN** a caller changes a stale revision or accesses another principal's draft
- **THEN** the action fails without changing state and a stale authorized caller
  can refresh the latest snapshot

#### Scenario: Draft lifetime ends
- **WHEN** the user finishes shopping, its process restarts, or bounded memory eviction removes it
- **THEN** the system reports that the temporary draft is unavailable without
  recreating it silently or changing the provider basket

### Requirement: Contextual alternatives and reversible navigation
The system SHALL show alternatives for one identified local product, reuse the
same expandable product presentation, allow keeping or replacing the product,
and allow returning to the In Review list without resolving it. Replacing or keeping an
unresolved product SHALL leave it In Review. Removing a product SHALL
remove it locally, without provider writes. Alternative results SHALL survive
temporary list navigation within the current draft when its target still exists.

#### Scenario: Cancel an alternative choice
- **WHEN** the user opens alternatives for an In Review product then cancels
- **THEN** the unchanged local product remains In Review

#### Scenario: Inspect alternatives and return
- **WHEN** the user temporarily navigates to Ready while considering alternatives and returns
- **THEN** the same target and returned alternatives remain available

### Requirement: Explicit protected submission
The system SHALL submit only the local resolved lines through an exact provider
review and valid user authorization.

#### Scenario: Scope of authorization

- **GIVEN** a shopper asks about or authorizes submission
- **THEN** A clear conversational instruction to add the current Ready selection SHALL
  itself authorize only that unchanged exact prepared payload; the viewer's Send action
  SHALL retain its on-screen exact confirmation.
- **AND** Ready acceptance alone SHALL NOT authorize a provider write.
- **AND** Editing a Ready product ID or quantity SHALL invalidate its pending
  submission; To decide-only changes MAY preserve it when the Ready IDs and quantities
  remain identical.
- **AND** Unresolved lines SHALL never be submitted implicitly.
- **AND** All existing freshness, single-use, principal, mutation-lock and readback
  safeguards SHALL remain effective.
- **AND** Unrelated real basket lines SHALL remain unchanged.

#### Scenario: Local selection is complete
- **WHEN** the user requests submission of Ready products
- **THEN** the system prepares exact current quantities, estimated prices and effects for
  approval without applying them

#### Scenario: Approved submission succeeds
- **WHEN** the user approves the unchanged current submission review
- **THEN** the system applies it once, returns verified Nemlig basket readback,
  retains the local draft and marks the submission outcome truthfully

#### Scenario: Clear conversational Ready instruction
- **WHEN** the user clearly instructs the assistant to add the current Ready
  selection and the Ready IDs/quantities remain unchanged during preparation
- **THEN** the protected apply path uses only that exact prepared payload without
  another redundant conversational approval question
- **AND** if scope is ambiguous or a Ready ID/quantity changes after intent, no
  provider write occurs until the user clarifies the exact current lines

#### Scenario: Submission fails or becomes uncertain
- **WHEN** application or readback fails
- **THEN** the local draft remains intact, the outcome is explicitly uncertain or
  failed, and the system does not automatically retry the submission

### Requirement: Active conversation selection
The system SHALL retain one active temporary draft per authenticated conversation
without a fixed time expiry.

#### Scenario: Conversation and revision boundaries

- **GIVEN** a client accesses or changes a selection
- **THEN** New conversations SHALL NOT access another conversation's draft.
- **AND** Hosted requests without conversation context SHALL fail closed.
- **AND** Repeated starts SHALL preserve the active draft; explicit additions SHALL
  append unresolved products without resetting resolved products.
- **AND** Finish shopping SHALL discard only the local draft.
- **AND** Reconsidering an accepted product SHALL move it back to In Review and
  invalidate pending submission approval.

#### Scenario: Continue a long shopping conversation
- **WHEN** the user returns to the active draft more than an hour after starting
- **THEN** time alone has not removed the local selection

#### Scenario: Two conversations share an account
- **WHEN** one conversation supplies the other conversation's review reference
- **THEN** the system refuses access without modifying either local selection

#### Scenario: Finish and start again
- **WHEN** the user ends a review and later begins another
- **THEN** the old reference is unavailable and the new draft starts independently

#### Scenario: A host retains a card after the draft is lost
- **WHEN** an old card sends an action after restart, eviction, or explicit end
- **THEN** the action is not replayed; a bounded read can find this conversation's current draft
- **AND** if no active draft remains, the viewer offers an explicit fresh review of the displayed exact products and quantities, with refreshed product data and no restored acceptance or submission authority
- **AND** a previously submitted or uncertain snapshot directs the user to inspect the actual basket instead of offering automatic recovery

### Requirement: Persistent local review interaction
An explicitly activated review frame SHALL remain active across confirmed
same-review edits while it stays mounted.

#### Scenario: Viewer navigation and revision recovery

- **GIVEN** a shopper opens or interacts with the local review
- **THEN** Its To decide, Ready, and currently available alternatives destinations SHALL
  be browser-presentational state and switch synchronously without an MCP call or a
  quantity flush.
- **AND** Initial, remounted and retired cards SHALL remain inactive until their
  explicit current-conversation activation.
- **AND** A foreign-review snapshot SHALL NOT activate an inactive frame or displace a
  different draft already confirmed in an active frame.
- **AND** Older host snapshots SHALL NOT replace a newer confirmed review revision.

#### Scenario: Local change returns a host result
- **WHEN** an activated frame accepts products, changes quantities, or resolves
  alternatives and receives a matching current snapshot
- **THEN** the same frame renders the updated destination without requiring
  `Open current selection` again

#### Scenario: A household member switches local destinations
- **WHEN** an activated frame switches between To decide, Ready, and an already
  available alternatives context
- **THEN** the mounted frame updates immediately without an MCP call, provider
  read/write, or quantity flush
- **AND** the local selection, disclosure, and scroll/focus state remain where
  practical until a server snapshot makes them inapplicable

#### Scenario: A household member rapidly changes a quantity
- **WHEN** a user makes repeated +/- changes to one product and then leaves it
  unchanged for 2.5 seconds
- **THEN** the visible quantity and totals update immediately and exactly one
  revision-checked local quantity update persists the final value
- **AND** a subsequent business mutation, prepare, submit, or end flushes the
  final quantity before it proceeds

#### Scenario: An optimistic quantity loses its active frame
- **WHEN** an unconfirmed quantity edit loses the active frame through
  cancellation, remount, or recovery
- **THEN** the browser does not send it in the background or replay it later
- **AND** the next visible quantity comes from the authoritative snapshot

#### Scenario: Old draft notification follows explicit activation
- **WHEN** an inactive historical card for A explicitly fetches current draft B
  and then receives an unsolicited A snapshot
- **THEN** B remains the active visible selection; A cannot fold the frame or
  restore its old product controls

#### Scenario: Confirm exact submission in the viewer
- **WHEN** the user explicitly confirms the current prepared lines, quantities,
  prices and effect in the review UI
- **THEN** the existing protected submit operation applies that exact unchanged
  review once and reports verified or uncertain outcome without automatic retry
- **AND** cancellation or merely opening the prepared review performs no write

### Requirement: In Review and Ready refinement
The review contract SHALL represent In Review as unresolved and Ready as exact
accepted products. It SHALL use `ready` without a `basket` alias or
representation selector. Alternatives SHALL only open for In Review products. Choosing
an alternative SHALL leave the replacement In Review. Ready SHALL remain
independently submittable while other products remain In Review.

#### Scenario: Select and accept in one action
- **WHEN** the user checks one or more In Review rows and chooses Add to Ready
- **THEN** one revision-checked local update accepts exactly those products,
  stays in In Review and makes no provider mutation
- **AND** selecting rows or opening product/factual disclosures alone makes no
  tool or provider call

#### Scenario: Reconsider a Ready product
- **WHEN** a Ready product is moved back to In Review
- **THEN** it can be offered alternatives there; no direct alternative action
  is offered in Ready
- **AND** choosing a replacement does not implicitly accept it

#### Scenario: Remove all Ready products
- **WHEN** the user confirms removal of all Ready products
- **THEN** one local action removes those exact products from the selection,
  retains any In Review products, and leaves the actual Nemlig basket unchanged

#### Scenario: Empty and completed workspace
- **WHEN** the local selection has no products or its draft is ended
- **THEN** the viewer shows conversational starting actions without empty
  In Review and Ready navigation
- **AND** a verified provider submission shows a distinct success state while
  an uncertain submission never offers an automatic retry

#### Scenario: Obsolete review action
- **WHEN** an already-cached older card sends `basket` navigation
- **THEN** the new contract rejects the action without changing the review or
  the real Nemlig basket

### Requirement: Clear, staged review presentation
The viewer SHALL present the server-authoritative temporary Draft list with one
destination-appropriate primary action and compact, accessible product rows.

#### Scenario: Staged draft editing

- **GIVEN** a shopper reviews products or edits the selection
- **THEN** To decide acceptance SHALL remain batch-only; its quantity, local removal and
  alternative controls SHALL appear only after the product row is expanded.
- **AND** Ready rows SHALL keep quantity controls directly visible and expose their
  existing local return-to-To-decide and remove operations through an explicit per-row
  expansion; Ready SHALL not offer alternatives.
- **AND** Opening a product, factual disclosure, or presentational selection control
  SHALL make no tool or provider call.
- **AND** The viewer SHALL not duplicate a destination count in a redundant summary
  banner.

#### Scenario: A household member inspects a Ready row
- **WHEN** the user views a Ready product
- **THEN** its quantity controls remain directly visible, and expansion exposes
  the available local move-back or remove controls without an alternative
  action or real-basket mutation

#### Scenario: A household member compares alternatives
- **WHEN** the viewer displays alternatives for a To decide product
- **THEN** each returned alternative visibly identifies the product, pack/size,
  price, unit price and available relevant badges before selection
- **AND** factual long-form disclosures may remain separately controllable
- **AND** choosing the alternative still leaves it To decide

#### Scenario: The selection is empty
- **WHEN** no local products remain or a draft is ended
- **THEN** the viewer presents clearly labelled conversational starter
  suggestions that do not call a provider, create a local product mutation, or
  claim an unsupported host action

#### Scenario: A local outcome is shown
- **WHEN** a prepared, verified, unavailable, or uncertain local outcome is
  rendered
- **THEN** only its relevant actions are shown, verified success remains a
  distinct outcome, and uncertainty does not offer automatic retry

### Requirement: Shared presentational review pages
Every visible Draft-list page state SHALL render through one shared,
effect-free presentational composition supplied with snapshot-derived data and
intent callbacks.

#### Scenario: Presentation and host responsibilities

- **GIVEN** a shared review page is rendered or connected to its host
- **THEN** The production MCP adapter SHALL remain responsible for host connection,
  validation, revision authority and tool calls.
- **AND** Local visual review SHALL render that same composition with deterministic
  fixture data and no host, provider or basket access.
- **AND** The embedded viewer SHALL not duplicate the host's app identity with its own
  icon-and-name header; it SHALL retain an accessible page title or landmark.

#### Scenario: A fixture mirrors a visible viewer state
- **WHEN** a reviewer opens a full-page Storybook fixture for a supported
  Draft-list state
- **THEN** the fixture renders the same page composition, product rows,
  alternatives, actions and outcome markup used by the production viewer
- **AND** rendering the fixture makes no MCP tool, provider or basket call

#### Scenario: Product imagery is available or unavailable
- **WHEN** a complete product includes a validated production image source or
  a deterministic local visual-review fixture image
- **THEN** its page renders the product thumbnail in the shared product row
- **AND** when no usable source exists or image loading fails, the existing
  honest image fallback is rendered instead
- **AND** fixture image sources do not broaden the production accepted-image
  policy

#### Scenario: The viewer is embedded in an identified host
- **WHEN** the host already displays the app identity around the viewer
- **THEN** the viewer begins with its page content rather than a duplicate
  app icon-and-name header
- **AND** the page remains correctly labelled for assistive technology

### Requirement: Complete and refinable contextual alternatives
For an In Review product, an alternatives search without a user-requested
count SHALL expose every distinct candidate returned by the provider response
that is not already in the local selection.

#### Scenario: Alternative results and refinement

- **GIVEN** the shopper requests or refines possible substitutes
- **THEN** It SHALL preserve provider order, identify unavailable or incomplete product
  facts, and SHALL NOT silently cap the result at a small application default.
- **AND** The review SHALL retain the exact target while offering a further search when
  returned candidates are empty or irrelevant.
- **AND** A refinement SHALL replace the current candidate set; only a candidate in that
  current authoritative set can be chosen.
- **AND** The review SHALL NOT claim that one provider response exhausts the catalogue.

#### Scenario: More than ten alternatives are returned
- **WHEN** an uncapped search returns more than ten distinct candidates
- **THEN** every eligible returned candidate is available in provider order,
  and a candidate with unavailable details is identified rather than silently omitted

#### Scenario: No relevant new alternative appears
- **WHEN** a search returns no new candidates or the user rejects those shown
- **THEN** the target remains In Review and the user can search again with a
  different phrase or return without changing the selection or real basket

#### Scenario: A search replaces earlier alternatives
- **WHEN** a further search replaces the alternatives for the same target
- **THEN** a candidate shown only by the earlier search cannot be selected
  until it appears in the current authoritative alternatives context

#### Scenario: A returned alternative is chosen
- **WHEN** the user chooses an available current candidate
- **THEN** it replaces the exact target at its existing quantity, remains In
  Review, and requires separate local acceptance before it enters Ready

### Requirement: Shopping workspace language
The viewer SHALL identify the temporary workspace as **Draft list**, label
unresolved products **To decide** and accepted products **Ready**, and offer a
clear Draft-list activation action for inactive cards. It SHALL identify the
real Nemlig basket separately so a local edit is not mistaken for a provider
mutation. These labels SHALL NOT change review state values or approval rules.

#### Scenario: User returns to an inactive historical card
- **WHEN** the card needs explicit activation before showing current products
- **THEN** its action identifies the Draft list and the resulting workspace
  shows To decide and Ready for the two local product states

#### Scenario: User sees the real basket
- **WHEN** the actual provider basket is displayed or changed through its
  protected tools
- **THEN** the interface calls it the Nemlig basket, distinct from the
  temporary selection and its Ready products
