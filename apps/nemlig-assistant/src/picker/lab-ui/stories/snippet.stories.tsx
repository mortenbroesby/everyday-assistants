import type { Meta, StoryObj } from "@storybook/react-vite";
import { Snippet } from "../snippet.js";

const meta = {
  title: "Component suite/Content/Snippet",
  component: Snippet,
  args: { code: "pnpm build:storybook" },
} satisfies Meta<typeof Snippet>;
export default meta;
export const Default: StoryObj<typeof meta> = {};
export const MultipleLines: StoryObj<typeof meta> = {
  args: { code: "pnpm install --frozen-lockfile\npnpm build:storybook" },
};
