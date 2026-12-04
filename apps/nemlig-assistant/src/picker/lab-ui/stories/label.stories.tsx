import type { Meta, StoryObj } from "@storybook/react-vite";
import { Label } from "../label.js";
import { Input } from "../input.js";

const meta = {
  title: "Component suite/Forms/Label",
  component: Label,
  args: { children: "List name", htmlFor: "list-name" },
  render: (args) => (
    <div className="catalog-field">
      <Label {...args} />
      <Input id="list-name" placeholder="Weekly groceries" />
    </div>
  ),
} satisfies Meta<typeof Label>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Default: Story = {};
