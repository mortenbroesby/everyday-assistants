## Context

The viewer receives availability, price, quantity and identity for the reviewed product. Only the server can confirm current stock during submission.

## Decisions

Group unavailable and unknown availability ahead of ready products, keeping stable order within each group. Count distinct product rows in the heading and purchasable units in the basket action. Show the sum of available line estimates only when each eligible price is known. Missing price is never zero.

Resting rows show product details, quantity and line price. A left swipe or Shift+F10 reveals the action tray. A tap opens details with the same action controls. All icon buttons use the shared green theme and 44px targets. Price and quantity reflect pending edits together. Keep the final basket action explicit and preserve prepared, locked, uncertain and completed submission states.

## Verification

Exercise a twelve-product draft at phone width with a stock exception, a salmon quantity change, a replacement and a simulated basket addition. Native ChatGPT on a physical iPhone requires separate observation after release.

## Visual system and imagery

Use the relevant primitives from Frontend Lab's shared UI workspace with its attribution and local color tokens. Bundle the styles with the card. Show an allowed product photo first; an inline illustration keeps the product recognizable as a row when no photo is available. Preserve the observed photo outcome for diagnostics. Storybook photography exercises the actual image path in synthetic mobile captures.
