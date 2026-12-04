import type { Meta, StoryObj } from "@storybook/react-vite";
import { Label } from "../label.js";
import { Textarea } from "../textarea.js";

const meta = {
  title: "Component suite/Forms/Textarea",
  component: Textarea,
  args: {
    "aria-label": "Shopping notes",
    placeholder: "Add a note about your shopping list",
    disabled: false,
    rows: 4,
    maxLength: 280,
  },
} satisfies Meta<typeof Textarea>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Default: Story = {};
export const Disabled: Story = { args: { disabled: true } };
export const Invalid: Story = {
  args: {
    "aria-invalid": true,
    "aria-describedby": "description-error",
    id: "description-invalid",
  },
  render: (args) => (
    <div className="catalog-field">
      <Label htmlFor="description-invalid">Shopping notes</Label>
      <Textarea {...args} />
      <p id="description-error" className="catalog-error">
        Enter a description before continuing.
      </p>
    </div>
  ),
};
