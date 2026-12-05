import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fireEvent, userEvent, within } from "storybook/test";
import { GroceryDraftWithPhotos } from "./visual-contract.stories.js";

const meta = {
  title: "Picker/Quantity picker",
  render: GroceryDraftWithPhotos.render,
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const ProductRow: Story = {};

async function openRowActions(canvasElement: HTMLElement) {
  const canvas = within(canvasElement);
  const summary = await canvas.findByRole("button", {
    name: "Show details for Arla ØKO Minimælk",
  });
  await fireEvent.keyDown(summary, { key: "F10", shiftKey: true });
  const actions = await canvas.findByRole("group", {
    name: "Actions for Arla ØKO Minimælk",
  });
  return within(actions).getByRole("button", { name: /^Quantity of/ });
}

export const Collapsed: Story = {
  play: async ({ canvasElement }) => {
    const quantity = await openRowActions(canvasElement);
    await expect(quantity).toHaveAttribute("aria-expanded", "false");
  },
};

export const Expanded: Story = {
  play: async ({ canvasElement }) => {
    const quantity = await openRowActions(canvasElement);
    await userEvent.click(quantity);
    await expect(quantity).toHaveAttribute("aria-expanded", "true");
  },
};
