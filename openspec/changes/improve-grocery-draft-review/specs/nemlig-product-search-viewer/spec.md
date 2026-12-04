## ADDED Requirements

### Requirement: Decision-first temporary draft review

The viewer SHALL present availability exceptions first in editable direct drafts, show quantities and line prices at rest and reveal editing controls on a left swipe, Shift+F10, or in product details and show an explicit basket action with a quantity-aware price estimate. Unknown prices SHALL remain distinguishable from zero.

#### Scenario: Mixed availability at phone width

- **WHEN** a draft contains eleven available products and one with unavailable or unknown availability
- **THEN** the first screen identifies one decision and shows that product before the ready rows
- **AND** the shopper can inspect returned alternatives and select a replacement

#### Scenario: An inline quantity changes

- **WHEN** a shopper increases an editable product quantity in the revealed controls
- **THEN** the row reflects the quantity and line price and the basket action reflects the eligible units and estimated total
- **AND** the actual basket changes only after the shopper explicitly activates the basket action and the existing submission checks succeed

#### Scenario: Product imagery in the review and replacement screens

- **WHEN** a product row, candidate or detail view renders
- **THEN** the viewer displays the allowed product photo or an identifiable generic illustration when a photo is missing or fails
- **AND** diagnostics distinguish the original photo outcome from the illustration
- **AND** representative mobile previews exercise both product photos and the fallback

#### Scenario: Review across appearance settings

- **WHEN** the viewer renders in light or dark mode
- **THEN** its Frontend Lab components use the corresponding green-tinted theme while preserving visible focus and readable status and action labels


#### Scenario: Consistent component spacing

- **WHEN** a shopper moves between product rows, their action trays and replacement options
- **THEN** the screens share spacing tokens for product text, control gaps, row insets and screen gutters
- **AND** the resting product list spans the viewer width, with a square-cornered photo or fallback filling the left third from the top edge to the bottom divider
- **AND** a draft row reserves at least 144px of height and preserves its resting height when its action tray opens or closes
- **AND** the component catalog demonstrates the same primitives and tokens used in the grocery viewer
