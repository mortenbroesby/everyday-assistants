## Context

The viewer receives availability, price, quantity and identity for the reviewed product. Only the server can confirm current stock during submission.

## Decisions

Group unavailable and unknown availability ahead of ready products, keeping stable order within each group. Count distinct product rows in the heading and purchasable units in the basket action. Show the sum of available line estimates only when each eligible price is known. Missing price is never zero.

Inline controls reuse existing draft edit and alternative actions. Price and quantity reflect pending edits together. Keep the final basket action explicit and preserve prepared, locked, uncertain and completed submission states.

## Verification

Exercise a twelve-product draft at phone width with a stock exception, a salmon quantity change, a replacement and a simulated basket addition. Native ChatGPT on a physical iPhone requires separate observation after release.
