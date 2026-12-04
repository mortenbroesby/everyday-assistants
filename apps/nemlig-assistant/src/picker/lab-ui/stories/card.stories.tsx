import type { Meta, StoryObj } from "@storybook/react-vite";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  CardFooter,
} from "../card.js";
import { useState } from "react";
import { Button } from "../button.js";

const meta = {
  title: "Component suite/Content/Card",
  component: Card,
  render: function CardExample(args) {
    const [expanded, setExpanded] = useState(false);
    return (
      <Card {...args}>
        <CardHeader>
          <CardTitle>Weekly groceries</CardTitle>
          <CardDescription>Three products</CardDescription>
        </CardHeader>
        {expanded && <CardContent>Milk, butter and pasta.</CardContent>}
        <CardFooter>
          <Button
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? "Hide products" : "Show products"}
          </Button>
        </CardFooter>
      </Card>
    );
  },
} satisfies Meta<typeof Card>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Default: Story = {};
