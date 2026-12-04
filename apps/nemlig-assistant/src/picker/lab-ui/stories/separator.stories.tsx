import type { Meta, StoryObj } from "@storybook/react-vite";
import { Separator } from "../separator.js";

const meta = {
  title: "Component suite/Content/Separator",
  component: Separator,
  args: { orientation: "horizontal", decorative: true },
  render: (args) => (
    <div className="catalog-stack">
      <p>Shopping list</p>
      <Separator {...args} />
      <p>Last edited today</p>
    </div>
  ),
} satisfies Meta<typeof Separator>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Default: Story = {};

export const Vertical: Story = {
  args: { orientation: "vertical" },
  render: (args) => (
    <div className="catalog-divider">
      <span>Overview</span>
      <Separator {...args} />
      <span>Activity</span>
    </div>
  ),
};
