import type { ReactNode } from "react";
import {
  Bookmark,
  Check,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  Monitor,
  Moon,
  Search,
  ShoppingBasket,
  SlidersHorizontal,
  Sun,
  X,
} from "lucide-react";
import { Accordion, AccordionItem, AccordionTrigger } from "../accordion.js";
import { Alert, AlertTitle } from "../alert.js";
import { Avatar, AvatarFallback, AvatarGroup } from "../avatar.js";
import { Badge } from "../badge.js";
import {
  Breadcrumb,
  BreadcrumbList,
  BreadcrumbItem,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "../breadcrumb.js";
import { Button } from "../button.js";
import { Card, CardHeader, CardTitle, CardDescription } from "../card.js";
import { Checkbox } from "../checkbox.js";
import { CodePreview } from "../code-preview.js";
import { DirectionPad } from "../direction-pad.js";
import { EmptyState } from "../empty-state.js";
import { Input } from "../input.js";
import { Kbd } from "../kbd.js";
import { Label } from "../label.js";
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationLink,
} from "../pagination.js";
import { Progress } from "../progress.js";
import { RadioGroup, RadioGroupItem } from "../radio-group.js";
import { ScrollArea } from "../scroll-area.js";
import { Select, SelectTrigger, SelectValue } from "../select.js";
import { Separator } from "../separator.js";
import { Skeleton } from "../skeleton.js";
import { Slider } from "../slider.js";
import { Snippet } from "../snippet.js";
import { Switch } from "../switch.js";
import { Table, TableBody, TableCell, TableRow } from "../table.js";
import { Tabs, TabsList, TabsTrigger } from "../tabs.js";
import { Textarea } from "../textarea.js";
import { Toggle } from "../toggle.js";
import { ToggleGroup, ToggleGroupItem } from "../toggle-group.js";

type Category =
  "Actions" | "Content" | "Feedback" | "Forms" | "Navigation" | "Overlays";
type Sample = {
  name: string;
  category: Category;
  description: string;
  preview: ReactNode;
};
const ignoreInput = () => {};

// Overlay previews stay inside their card. Their linked stories mount the real
// portaled controls, which would otherwise capture focus across the gallery.
function WindowSample({
  children,
  side,
}: {
  children: ReactNode;
  side?: boolean;
}) {
  return (
    <div className="specimen-window">
      <div className={side ? "specimen-sheet" : "specimen-dialog"}>
        {children}
      </div>
    </div>
  );
}

export const samples: Sample[] = [
  {
    name: "Button",
    category: "Actions",
    description: "Trigger a single action.",
    preview: (
      <Button>
        <ShoppingBasket aria-hidden="true" /> Add to basket
      </Button>
    ),
  },
  {
    name: "Input",
    category: "Forms",
    description: "Enter a name or search term.",
    preview: <Input aria-label="Product search" value="Oat milk" readOnly />,
  },
  {
    name: "Badge",
    category: "Content",
    description: "Mark a product or its status.",
    preview: (
      <>
        <Badge>Organic</Badge>
        <Badge variant="outline">Offer</Badge>
      </>
    ),
  },
  {
    name: "Dialog",
    category: "Overlays",
    description: "Open a focused task over the page.",
    preview: (
      <WindowSample>
        <strong>Draft details</strong>
        <span>3 products</span>
        <Button variant="outline" size="sm">
          Done
        </Button>
      </WindowSample>
    ),
  },
  {
    name: "Checkbox",
    category: "Forms",
    description: "Select any number of options.",
    preview: (
      <div className="specimen-stack">
        <span>
          <Checkbox defaultChecked /> Available
        </span>
        <span>
          <Checkbox /> Organic
        </span>
      </div>
    ),
  },
  {
    name: "Tabs",
    category: "Navigation",
    description: "Switch views within a page.",
    preview: (
      <Tabs defaultValue="items">
        <TabsList>
          <TabsTrigger value="items">Items</TabsTrigger>
          <TabsTrigger value="details">Details</TabsTrigger>
        </TabsList>
      </Tabs>
    ),
  },
  {
    name: "Card",
    category: "Content",
    description: "Group related content and actions.",
    preview: (
      <Card className="specimen-card">
        <CardHeader>
          <CardTitle>Weekly groceries</CardTitle>
          <CardDescription>3 products</CardDescription>
        </CardHeader>
      </Card>
    ),
  },
  {
    name: "Select",
    category: "Forms",
    description: "Pick one value from a list.",
    preview: (
      <Select defaultValue="produce">
        <SelectTrigger aria-label="Category">
          <SelectValue>Produce</SelectValue>
        </SelectTrigger>
      </Select>
    ),
  },
  {
    name: "Slider",
    category: "Forms",
    description: "Adjust a value along a scale.",
    preview: <Slider aria-label="Maximum price" defaultValue={[60]} />,
  },
  {
    name: "Toggle",
    category: "Actions",
    description: "Turn one action on or off.",
    preview: (
      <Toggle defaultPressed variant="outline">
        <Bookmark aria-hidden="true" /> Saved
      </Toggle>
    ),
  },
  {
    name: "ToggleGroup",
    category: "Actions",
    description: "Choose among related actions.",
    preview: (
      <ToggleGroup type="single" defaultValue="all" variant="outline">
        <ToggleGroupItem value="all">All</ToggleGroupItem>
        <ToggleGroupItem value="offers">Offers</ToggleGroupItem>
      </ToggleGroup>
    ),
  },
  {
    name: "Theme control",
    category: "Actions",
    description: "Set light, dark or system appearance.",
    preview: (
      <ToggleGroup type="single" defaultValue="system" variant="outline">
        <ToggleGroupItem value="light" aria-label="Light">
          <Sun />
        </ToggleGroupItem>
        <ToggleGroupItem value="dark" aria-label="Dark">
          <Moon />
        </ToggleGroupItem>
        <ToggleGroupItem value="system" aria-label="System">
          <Monitor />
        </ToggleGroupItem>
      </ToggleGroup>
    ),
  },
  {
    name: "DirectionPad",
    category: "Actions",
    description: "Move focus with directional keys.",
    preview: (
      <DirectionPad
        label="Navigate"
        onDirection={ignoreInput}
        onSelect={ignoreInput}
        onBack={ignoreInput}
      />
    ),
  },
  {
    name: "Avatar",
    category: "Content",
    description: "Identify a person or group.",
    preview: (
      <AvatarGroup>
        {["AM", "SL", "JD"].map((initials) => (
          <Avatar key={initials}>
            <AvatarFallback>{initials}</AvatarFallback>
          </Avatar>
        ))}
      </AvatarGroup>
    ),
  },
  {
    name: "Keyboard key",
    category: "Content",
    description: "Show a keyboard shortcut.",
    preview: (
      <>
        <Kbd>Shift</Kbd>
        <span>+</span>
        <Kbd>F10</Kbd>
      </>
    ),
  },
  {
    name: "Separator",
    category: "Content",
    description: "Divide adjacent groups of content.",
    preview: (
      <div className="specimen-stack">
        <span>Groceries</span>
        <Separator />
        <span>Saved lists</span>
      </div>
    ),
  },
  {
    name: "Table",
    category: "Content",
    description: "Compare values across rows.",
    preview: (
      <Table>
        <TableBody>
          <TableRow>
            <TableCell>Milk</TableCell>
            <TableCell>2 ×</TableCell>
          </TableRow>
          <TableRow>
            <TableCell>Butter</TableCell>
            <TableCell>1 ×</TableCell>
          </TableRow>
        </TableBody>
      </Table>
    ),
  },
  {
    name: "ScrollArea",
    category: "Content",
    description: "Scroll within a bounded region.",
    preview: (
      <ScrollArea type="always" className="specimen-scroll">
        {["Dairy", "Fruit", "Vegetables", "Grains", "Drinks"].map((item) => (
          <div key={item}>{item}</div>
        ))}
      </ScrollArea>
    ),
  },
  {
    name: "Snippet",
    category: "Content",
    description: "Display a short, copyable command.",
    preview: <Snippet code="pnpm verify" />,
  },
  {
    name: "Code preview",
    category: "Content",
    description: "Read source with its filename.",
    preview: <CodePreview filename="draft.ts" code="const quantity = 2;" />,
  },
  {
    name: "Label",
    category: "Forms",
    description: "Give a field an accessible name.",
    preview: (
      <div className="specimen-stack">
        <Label htmlFor="sample-name">List name</Label>
        <Input id="sample-name" value="Weekly shop" readOnly />
      </div>
    ),
  },
  {
    name: "RadioGroup",
    category: "Forms",
    description: "Select one of several visible options.",
    preview: (
      <RadioGroup defaultValue="all">
        <span>
          <RadioGroupItem value="all" /> All products
        </span>
        <span>
          <RadioGroupItem value="offers" /> Offers only
        </span>
      </RadioGroup>
    ),
  },
  {
    name: "Switch",
    category: "Forms",
    description: "Enable or disable a setting.",
    preview: (
      <>
        <Switch defaultChecked aria-label="Show prices" />
        <span>Show prices</span>
      </>
    ),
  },
  {
    name: "Textarea",
    category: "Forms",
    description: "Write a note across multiple lines.",
    preview: (
      <Textarea
        readOnly
        aria-label="Shopping notes"
        rows={2}
        value={"Oat milk, please.\nTwo cartons."}
      />
    ),
  },
  {
    name: "Accordion",
    category: "Navigation",
    description: "Expand sections independently.",
    preview: (
      <Accordion type="single" collapsible>
        <AccordionItem value="facts">
          <AccordionTrigger>Ingredients</AccordionTrigger>
        </AccordionItem>
        <AccordionItem value="size">
          <AccordionTrigger>Package size</AccordionTrigger>
        </AccordionItem>
      </Accordion>
    ),
  },
  {
    name: "Breadcrumb",
    category: "Navigation",
    description: "Trace a page’s place in the hierarchy.",
    preview: (
      <Breadcrumb>
        <BreadcrumbList>
          <BreadcrumbItem>Lists</BreadcrumbItem>
          <BreadcrumbSeparator />
          <BreadcrumbItem>
            <BreadcrumbPage>Weekly</BreadcrumbPage>
          </BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>
    ),
  },
  {
    name: "Pagination",
    category: "Navigation",
    description: "Move between pages of results.",
    preview: (
      <Pagination>
        <PaginationContent>
          {[1, 2, 3].map((page) => (
            <PaginationItem key={page}>
              <PaginationLink size="sm" isActive={page === 2}>
                {page}
              </PaginationLink>
            </PaginationItem>
          ))}
        </PaginationContent>
      </Pagination>
    ),
  },
  {
    name: "Alert",
    category: "Feedback",
    description: "Surface an important status message.",
    preview: (
      <Alert>
        <CircleCheck />
        <AlertTitle>Draft saved</AlertTitle>
      </Alert>
    ),
  },
  {
    name: "Empty state",
    category: "Feedback",
    description: "Explain why a list has no results.",
    preview: (
      <EmptyState
        title="No products"
        description="Try another search."
        icon={<Search size={16} />}
      />
    ),
  },
  {
    name: "Progress",
    category: "Feedback",
    description: "Show how much work is complete.",
    preview: (
      <div className="specimen-stack">
        <span>
          Checking items <strong>65%</strong>
        </span>
        <Progress aria-label="Search progress" value={65} />
      </div>
    ),
  },
  {
    name: "Skeleton",
    category: "Feedback",
    description: "Reserve space while content loads.",
    preview: (
      <div className="specimen-loading">
        <Skeleton />
        <div>
          <Skeleton />
          <Skeleton />
        </div>
      </div>
    ),
  },
  {
    name: "AlertDialog",
    category: "Overlays",
    description: "Confirm a consequential action.",
    preview: (
      <WindowSample>
        <strong>Remove item?</strong>
        <div>
          <Button size="xs" variant="outline">
            Keep
          </Button>
          <Button size="xs" variant="destructive">
            Remove
          </Button>
        </div>
      </WindowSample>
    ),
  },
  {
    name: "DropdownMenu",
    category: "Overlays",
    description: "Group actions behind a menu.",
    preview: (
      <div className="specimen-menu">
        <span>
          <Check /> Show prices
        </span>
        <Separator />
        <span>
          <SlidersHorizontal /> Filters
        </span>
      </div>
    ),
  },
  {
    name: "Popover",
    category: "Overlays",
    description: "Attach a small panel to a control.",
    preview: (
      <div className="specimen-floating">
        <Button size="xs" variant="outline">
          Sort <ChevronDown />
        </Button>
        <div className="specimen-panel">
          <strong>Sort by</strong>
          <span>Price · Low to high</span>
        </div>
      </div>
    ),
  },
  {
    name: "Sheet",
    category: "Overlays",
    description: "Open a panel from a screen edge.",
    preview: (
      <WindowSample side>
        <strong>
          Filters <X size={12} />
        </strong>
        <span>Availability</span>
        <Badge variant="secondary">In stock</Badge>
      </WindowSample>
    ),
  },
  {
    name: "Tooltip",
    category: "Overlays",
    description: "Explain an unfamiliar control.",
    preview: (
      <div className="specimen-floating">
        <span className="specimen-tooltip">Next product</span>
        <Button variant="outline" size="xs" aria-label="Next product">
          <ChevronRight />
        </Button>
      </div>
    ),
  },
];
