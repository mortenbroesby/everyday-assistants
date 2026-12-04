import type { Meta, StoryObj } from "@storybook/react-vite";
import {
  Sheet,
  SheetTrigger,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetFooter,
  SheetClose,
} from "../sheet.js";
import { Button } from "../button.js";

const meta = {
  title: "Component suite/Overlays/Sheet",
  component: SheetContent,
  args: { side: "right" },
  argTypes: {
    side: { control: "select", options: ["top", "right", "bottom", "left"] },
  },
  render: (args) => (
    <Sheet>
      <SheetTrigger asChild>
        <Button>Open sheet</Button>
      </SheetTrigger>
      <SheetContent {...args}>
        <SheetHeader>
          <SheetTitle>Draft details</SheetTitle>
          <SheetDescription>
            Three products are ready to review.
          </SheetDescription>
        </SheetHeader>
        <SheetFooter>
          <SheetClose asChild>
            <Button variant="outline">Done</Button>
          </SheetClose>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  ),
} satisfies Meta<typeof SheetContent>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Default: Story = {};
