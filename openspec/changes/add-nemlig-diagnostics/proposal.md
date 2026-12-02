## Why

A shopper saw missing photos in a freshly generated draft even though the deployed service returned working image URLs. Support needs evidence from the affected iframe as well as a way to identify the currently served build.

## What Changes

Add on-demand, copyable diagnostics inside the product viewer and read-only hosted identity checks in the CLI and MCP.

## Capabilities

### Modified Capabilities

- `nemlig-product-search-viewer` gains local card diagnostics.
- `nemlig-mcp` gains a diagnostics tool with a CLI equivalent.

## Impact

The viewer observes its own image outcomes. The card, CLI and tool can read existing public build metadata. Reports contain only build identifiers and fixed diagnostic fields.
