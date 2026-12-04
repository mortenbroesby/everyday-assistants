## ADDED Requirements

### Requirement: Decision-first temporary draft review

The viewer SHALL present availability exceptions first in editable direct drafts, expose row-level quantity and swap controls and show an explicit basket action with a quantity-aware price estimate. Unknown prices SHALL remain distinguishable from zero.

#### Scenario: Mixed availability at phone width

- **WHEN** a draft contains eleven available products and one with unavailable or unknown availability
- **THEN** the first screen identifies one decision and shows that product before the ready rows
- **AND** the shopper can inspect returned alternatives and select a replacement

#### Scenario: An inline quantity changes

- **WHEN** a shopper increases an editable product quantity in the row
- **THEN** the row reflects the quantity and line price and the basket action reflects the eligible units and estimated total
- **AND** the actual basket changes only after the shopper explicitly activates the basket action and the existing submission checks succeed
