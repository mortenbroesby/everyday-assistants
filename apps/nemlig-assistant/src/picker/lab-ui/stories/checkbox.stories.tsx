import { useId } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Checkbox } from "../checkbox.js";
import { Label } from "../label.js";

const meta = {
  title: "Component suite/Forms/Checkbox",
  component: Checkbox,
  args: { disabled: false, "aria-label": "Show available products" },
  render: function CheckboxStory(args) {
    const id = useId();
    return (
      <div className="catalog-label-row">
        <Checkbox {...args} id={id} />
        <Label htmlFor={id}>Show available products</Label>
      </div>
    );
  },
} satisfies Meta<typeof Checkbox>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Default: Story = {};
export const Checked: Story = { args: { defaultChecked: true } };
export const Disabled: Story = { args: { disabled: true } };
export const Indeterminate: Story = { args: { checked: "indeterminate" } };
