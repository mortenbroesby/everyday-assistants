import type { Meta, StoryObj } from "@storybook/react-vite";
import { Skeleton } from "../skeleton.js";

const meta = {
  title: "Component suite/Feedback/Skeleton",
  component: Skeleton,
  args: { className: "catalog-placeholder-title" },
} satisfies Meta<typeof Skeleton>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Default: Story = {};
export const CardPlaceholder: Story = {
  render: () => (
    <div role="status" aria-label="Loading products" className="catalog-stack">
      <Skeleton className="catalog-placeholder-image" />
      <Skeleton className="catalog-placeholder-title" />
      <Skeleton className="catalog-placeholder-line" />
    </div>
  ),
};
