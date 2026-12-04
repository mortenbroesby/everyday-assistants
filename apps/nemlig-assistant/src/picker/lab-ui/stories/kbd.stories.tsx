import type { Meta, StoryObj } from "@storybook/react-vite";
import { Kbd } from "../kbd.js";

const meta = {
  title: "Component suite/Content/Keyboard key",
  component: Kbd,
  args: { children: "Enter" },
} satisfies Meta<typeof Kbd>;
export default meta;
export const Default: StoryObj<typeof meta> = {};
export const Shortcut: StoryObj<typeof meta> = {
  render: () => (
    <p>
      Product actions <Kbd>Shift</Kbd> + <Kbd>F10</Kbd>
    </p>
  ),
};
