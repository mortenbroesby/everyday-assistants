import type { Meta, StoryObj } from "@storybook/react-vite";
import { Alert, AlertTitle, AlertDescription } from "../alert.js";

const meta = {
  title: "Component suite/Feedback/Alert",
  component: Alert,
  args: { variant: "default" },
  render: (args) => (
    <Alert {...args}>
      <AlertTitle>Draft saved</AlertTitle>
      <AlertDescription>Your changes are ready to preview.</AlertDescription>
    </Alert>
  ),
} satisfies Meta<typeof Alert>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Default: Story = {};
export const Error: Story = {
  args: { variant: "destructive" },
  render: (args) => (
    <Alert {...args}>
      <AlertTitle>Search unavailable</AlertTitle>
      <AlertDescription>Try searching for products again.</AlertDescription>
    </Alert>
  ),
};
