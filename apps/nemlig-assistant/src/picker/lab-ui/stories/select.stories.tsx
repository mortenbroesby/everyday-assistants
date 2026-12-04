import type { Meta, StoryObj } from "@storybook/react-vite";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
  SelectGroup,
  SelectLabel,
} from "../select.js";

const meta = {
  title: "Component suite/Forms/Select",
  component: Select,
  args: { defaultValue: "produce", disabled: false },
  render: (args) => (
    <Select {...args}>
      <SelectTrigger aria-label="Category">
        <SelectValue placeholder="Choose a category" />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          <SelectLabel>Categories</SelectLabel>
          <SelectItem value="produce">Produce</SelectItem>
          <SelectItem value="dairy">Dairy</SelectItem>
          <SelectItem value="future" disabled>
            Coming soon
          </SelectItem>
        </SelectGroup>
      </SelectContent>
    </Select>
  ),
} satisfies Meta<typeof Select>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Default: Story = {};
export const Disabled: Story = { args: { disabled: true } };
