import type { Meta, StoryObj } from "@storybook/react-vite";
import { Search } from "lucide-react";
import { EmptyState } from "../empty-state.js";

const meta = {
  title: "Component suite/Feedback/Empty state",
  component: EmptyState,
  args: {
    title: "No matching products",
    description: "Try a different product name.",
    icon: <Search aria-hidden="true" />,
  },
} satisfies Meta<typeof EmptyState>;
export default meta;
export const Default: StoryObj<typeof meta> = {};
