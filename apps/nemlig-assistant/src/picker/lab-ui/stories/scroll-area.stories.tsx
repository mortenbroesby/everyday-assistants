import type { Meta, StoryObj } from "@storybook/react-vite";
import { ScrollArea } from "../scroll-area.js";

const meta = {
  title: "Component suite/Content/ScrollArea",
  component: ScrollArea,
  args: {
    className: "catalog-scrollbox",
    viewportProps: { "aria-label": "Activity log" },
  },
  render: (args) => (
    <ScrollArea {...args}>
      <div className="catalog-log">
        {Array.from({ length: 20 }, (_, index) => (
          <p key={index}>Activity {index + 1}: saved a draft.</p>
        ))}
      </div>
    </ScrollArea>
  ),
} satisfies Meta<typeof ScrollArea>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Default: Story = {};
