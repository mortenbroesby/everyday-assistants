# Unify local basket review

## Outcome

Replace separate To decide and Ready tabs with one accessible local basket list. Swiping a row from right to left replaces it with inline controls for local removal, quantity, and alternative search. Tapping a row opens full-screen details. Alternative search uses a dedicated full-page view and replacement remains a local review edit.

Every local basket item is Ready and is included in the single Submit to Nemlig action. Unavailable or incomplete lines stop preparation and require resolution; no line may be silently omitted. Provider writes continue through the existing exact authorization, fresh validation, single-use apply, and verified readback flow.

## Scope

- Nemlig Assistant picker, local review state transitions, review action descriptions, and feature documentation.
- Existing review service and tool behavior only where needed to keep all current items submission candidates and allow a Ready row to search alternatives and replace it without changing its Ready status or quantity.
- Use Radix Dialog for the details modal, TanStack React Virtual for long Local baskets, and @use-gesture/react for drag tracking and tap filtering. Keep reveal thresholds and explicit action activation in the app.
- Bound the viewer height and let its single native scroll region contain long content. Virtualize larger Local baskets.

## Non-goals

- Any change to actual Nemlig basket semantics, provider APIs, proposal protocol, authorization rules, or checkout behavior.
- Automatic swipe mutation, remote list persistence, unrelated redesign, or other dependency additions.

## Acceptance

- The review shows one list labeled “Local basket”; no To decide/Ready tabs or row-selection checkboxes.
- A right-to-left swipe replaces the product row with inline controls containing a left-aligned quantity stepper and right-aligned Find alternatives and trash icons. Left-to-right swipes, vertical scrolling, short drags, and canceled gestures do not open actions. Opening the controls changes no basket state. The close button, a deliberate right swipe on the controls, or Escape restores the product row; the surrounding basket stays visible.
- Tapping a row opens a near-full-screen details modal with the same delete, Find alternatives, and quantity controls below the product facts. The modal closes by ×, Escape, or outside activation. The inline controls open only on release, without activating a control.
- Long Local baskets stay within the bounded viewer, remain reachable through one scroll region, and preserve keyboard focus as virtual rows change.
- Keyboard users can focus a row and press Shift+F10 to reveal the same controls; Enter or Space opens details.
- Alternatives appear in a dedicated full-page view with Back, current product, search, option selection, and explicit “Use selected alternative”. Back leaves the local row unchanged. A Ready row can search and replacement preserves its Ready status and quantity while invalidating a prepared submission.
- Every item remains Ready; additions and replacements are immediately submission candidates. Submit prepares every current item as one exact recap. Any unavailable or incomplete line prevents preparation and remains visible for resolution. Exact confirmation, owner isolation, concurrency and uncertain-write gates, provider preflight, single-use write, and readback remain intact.

## Verification

Run focused service tests, the synthetic MCP and packaged-viewer browser smokes, typecheck, build, and the repository verification gates. Do not access a real basket or provider.
The bounded inline scroller departs from OpenAI's usual no-nested-scrolling card guidance; check real ChatGPT mobile scrolling after release.

ChatGPT mobile must also accept the right-to-left swipe without opening its side menu. If it cannot, [issue #283](https://github.com/mortenbroesby/everyday-assistants/issues/283) tracks the tap-to-actions fallback.
