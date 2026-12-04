import type { Meta, StoryObj } from "@storybook/react-vite";
import { Progress } from "../progress.js";

const meta = {
  title: "Component suite/Feedback/Progress",
  component: Progress,
  args: { value: 40, max: 100, "aria-label": "Product search progress" },
} satisfies Meta<typeof Progress>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Default: Story = {};
export const Indeterminate: Story = { args: { value: null } };
export const CustomMaximum: Story = { args: { value: 5, max: 20 } };
