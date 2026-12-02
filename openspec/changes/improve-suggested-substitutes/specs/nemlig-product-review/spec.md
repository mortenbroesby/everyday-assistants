## ADDED Requirements

### Requirement: Evidence-supported default substitutes

Default suggestions SHALL use affirmative product labels for supported dietary qualifiers (lactose-free, gluten-free and vegan). A candidate SHALL support every recognized qualifier on the source. Raw labels SHALL remain available. A missing or negated label cannot establish a positive claim.

#### Scenario: Oat drink with a Danish organic suffix

- **WHEN** a shopper opens alternatives for Havredrik Barista øko. under a broad catalogue department
- **THEN** the default search uses havredrik and offers identifiable oat drinks across departments in provider order
- **AND** an ingredient mention alone does not qualify a product as an oat drink

#### Scenario: Several dietary qualifiers

- **WHEN** a source carries more than one supported affirmative dietary label
- **THEN** the default list includes only products with supporting evidence for each qualifier
- **AND** an explicit product search remains available, including when no default candidate qualifies

#### Scenario: Choose a substitute

- **WHEN** the shopper chooses a returned available alternative
- **THEN** reopening the original draft shows the replacement with the same quantity and retains the other lines
- **AND** the real basket is untouched
