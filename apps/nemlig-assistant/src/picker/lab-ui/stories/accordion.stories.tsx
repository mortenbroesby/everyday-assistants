import type { Meta, StoryObj } from "@storybook/react-vite";
import {
  Accordion,
  AccordionItem,
  AccordionTrigger,
  AccordionContent,
} from "../accordion.js";

const meta = {
  title: "Component suite/Navigation/Accordion",
  component: Accordion,
  args: { type: "single", collapsible: true },
  render: (args) => (
    <Accordion {...args}>
      <AccordionItem value="run">
        <AccordionTrigger>How do I edit a quantity?</AccordionTrigger>
        <AccordionContent>
          Swipe left on a product to reveal the quantity controls.
        </AccordionContent>
      </AccordionItem>
      <AccordionItem value="build">
        <AccordionTrigger>Where can I see the total?</AccordionTrigger>
        <AccordionContent>
          The basket action shows the estimated total for available items.
        </AccordionContent>
      </AccordionItem>
      <AccordionItem value="soon" disabled>
        <AccordionTrigger>Coming soon</AccordionTrigger>
        <AccordionContent>Not available yet.</AccordionContent>
      </AccordionItem>
    </Accordion>
  ),
} satisfies Meta<typeof Accordion>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Default: Story = {};
