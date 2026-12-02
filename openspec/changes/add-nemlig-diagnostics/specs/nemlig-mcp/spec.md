## ADDED Requirements

### Requirement: Read served diagnostics

The MCP tool `get_nemlig_diagnostics` and CLI command `diagnostics` SHALL report the hosted backend revision and served viewer build on demand, without accessing grocery data. Each unavailable or malformed identifier SHALL be reported as unknown independently.

#### Scenario: Only the viewer manifest is available
- **WHEN** the hosted manifest contains a valid build and revision lookup fails
- **THEN** the report shows the served viewer build and an unknown backend revision
- **AND** the report makes no assertion about the build on a shopper’s device
