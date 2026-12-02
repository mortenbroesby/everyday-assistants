## ADDED Requirements

### Requirement: Inspect card diagnostics

The product viewer SHALL expose a copyable local report of its loaded build, served build information, and aggregate image outcomes for displayed product rows. Reports SHALL exclude product details, URLs, credentials, draft handles and raw errors.

#### Scenario: Investigating a missing photo
- **WHEN** a shopper opens diagnostics on the affected card
- **THEN** the report distinguishes missing URLs from images that loaded or failed
- **AND** a failure is attributed to content policy only when the browser supplies corresponding enforcement evidence
- **AND** the report remains readable when clipboard access or hosted metadata reads are unavailable
