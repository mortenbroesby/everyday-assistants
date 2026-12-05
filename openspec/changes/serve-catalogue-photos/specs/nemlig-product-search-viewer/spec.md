## ADDED Requirements

### Requirement: Viewer-origin catalogue photos

The viewer SHALL render canonical numbered Nemlig CDN WebP photos through the viewer origin, including gallery angles. The public route SHALL accept only a catalogue filename, enforce bounded upstream access, and operate independently of baskets and credentials.

#### Scenario: An iPhone card displays a catalogue photo

- **WHEN** a product supplies a numbered CDN WebP filename
- **THEN** the card requests it from the viewer origin and can reuse a cached response

#### Scenario: An unsupported image request reaches the route

- **WHEN** the request specifies an external target or an unsupported filename
- **THEN** the route rejects it without an upstream request
