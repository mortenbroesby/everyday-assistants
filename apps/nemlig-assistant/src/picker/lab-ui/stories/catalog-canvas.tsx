import type { Decorator } from "@storybook/react-vite";
import "./catalog-canvas.css";

export const catalogCanvas: Decorator = (Story, context) =>
  context.title.startsWith("Component suite/") ? (
    <main className="catalog-canvas" aria-label="Component example">
      <Story />
    </main>
  ) : (
    <Story />
  );
