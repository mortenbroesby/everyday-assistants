# Viewer component suite

This is the private React component library for the Nemlig Assistant picker.
It owns reusable viewer presentation only: native controls, product summaries,
supplied factual disclosures, navigation, outcome/entry surfaces, and layout helpers.

Components receive server-owned snapshots and callbacks. They must not call MCP
tools, fetch providers, own review membership or quantity state, or
weaken the protected submission boundary. `ViewerPage` composes those components
for both the production adapter and Storybook; `product-viewer.tsx` retains
host/MCP orchestration and protected submission authority. Export reusable
components through `index.ts`.

## Using the component suite

The general-purpose components live in [lab-ui](../lab-ui). They are adapted from Frontend Lab's shared UI at revision `1f7ac856` and retain its [MIT notice](../lab-ui/LICENSE.md). Import the module you need, for example `import { Button } from "../lab-ui/button.js"`. The catalog also includes overlays, accessible form controls, navigation, tables, feedback and code presentation.

The viewer imports the suite stylesheet once. Reuse its [foundation tokens](../lab-ui/theme.css) in CSS and Emotion. The shared 4px step drives both Tailwind utilities and `--space-1` through `--space-6`. Grocery rows use 4px between text lines, 8px between controls, 12px inside the row and 16px around the screen. Product photos and fallback illustrations occupy the same column. Appearance follows the device by default.

Run `pnpm --filter nemlig-assistant storybook` and open **Component suite → Catalog → Overview**. The directory uses the Storybook index to link every component family; Foundations shows the live spacing and color tokens. Picker stories exercise the same primitives in shopping workflows. Examples, developer tools and code highlighting load through their own imports.

The suite is private to the picker. Its production components retain their existing server-owned data and host callbacks.
