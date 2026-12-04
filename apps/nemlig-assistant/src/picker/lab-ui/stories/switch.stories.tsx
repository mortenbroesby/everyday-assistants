import { useId } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Switch } from "../switch.js";
import { Label } from "../label.js";

const meta = {
  title: "Component suite/Forms/Switch",
  component: Switch,
  args: { disabled: false, "aria-label": "Show available products" },
  render: function SwitchStory(args) {
    const id = useId();
    return (
      <div className="catalog-label-row">
        <Switch {...args} id={id} />
        <Label htmlFor={id}>Show available products</Label>
      </div>
    );
  },
} satisfies Meta<typeof Switch>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Default: Story = {};
export const Checked: Story = { args: { defaultChecked: true } };
export const Disabled: Story = { args: { disabled: true } };
