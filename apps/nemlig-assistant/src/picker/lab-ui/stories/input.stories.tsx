import type { Meta, StoryObj } from "@storybook/react-vite";
import { Input } from "../input.js";

const meta = {
  title: "Component suite/Forms/Input",
  component: Input,
  args: {
    "aria-label": "List name",
    placeholder: "Name your shopping list",
    disabled: false,
  },
} satisfies Meta<typeof Input>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Default: Story = {};
export const Disabled: Story = { args: { disabled: true } };
export const Invalid: Story = {
  args: { "aria-invalid": true, "aria-describedby": "name-error" },
  render: (args) => (
    <div className="catalog-field">
      <Input {...args} />
      <p id="name-error" className="catalog-error">
        Enter a name before continuing.
      </p>
    </div>
  ),
};
