import type { Meta, StoryObj } from "@storybook/react-vite";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "../tabs.js";

const meta = {
  title: "Component suite/Navigation/Tabs",
  component: Tabs,
  args: { defaultValue: "overview", orientation: "horizontal" },
  render: (args) => (
    <Tabs {...args}>
      <TabsList aria-label="Draft details">
        <TabsTrigger value="overview">Products</TabsTrigger>
        <TabsTrigger value="settings">Preferences</TabsTrigger>
        <TabsTrigger value="history" disabled>
          History
        </TabsTrigger>
      </TabsList>
      <TabsContent value="overview">
        Three products are ready to review.
      </TabsContent>
      <TabsContent value="settings">
        Appearance follows your device setting.
      </TabsContent>
    </Tabs>
  ),
} satisfies Meta<typeof Tabs>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Default: Story = {};
export const Vertical: Story = { args: { orientation: "vertical" } };
