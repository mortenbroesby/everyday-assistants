import type { Meta, StoryObj } from "@storybook/react-vite";
import { ProductPhotoGallery } from "./product.js";

const meta = {
  title: "Picker/Product photos",
  component: ProductPhotoGallery,
  decorators: [
    (Story) => (
      <div style={{ maxWidth: 375, marginInline: "auto" }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof ProductPhotoGallery>;

export default meta;
type Story = StoryObj<typeof meta>;

// Local copies of the three catalogue photos supplied for product 5038780.
export const Gallery: Story = {
  args: {
    label: "Heineken (dåse)",
    product: {
      id: 5038780,
      name: "Heineken (dåse)",
      brand: "Heineken",
      unit_size: "18 × 0,33 l",
      price: undefined,
      unit_price: undefined,
      unit: undefined,
      currency: "DKK",
      available: undefined,
      is_organic: undefined,
      is_frozen: undefined,
      is_on_discount: undefined,
      image_url: undefined,
      labels: [],
      tags: [],
    },
    photos: [
      new URL("../fixtures/storybook-heineken-1.webp", import.meta.url).href,
      new URL("../fixtures/storybook-heineken-2.webp", import.meta.url).href,
      new URL("../fixtures/storybook-heineken-3.webp", import.meta.url).href,
    ],
  },
};
