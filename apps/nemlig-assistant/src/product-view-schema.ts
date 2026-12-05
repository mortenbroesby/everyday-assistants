import { z } from "zod";
import { MAX_PRODUCT_PHOTOS } from "./product-images.js";

export const candidateSchema = z.object({
  id: z.number().int().positive().optional(),
  name: z.string().optional(),
  price: z.number().optional(),
  unit_price: z.number().optional(),
  unit: z.string().optional(),
  unit_size: z.string().optional(),
  category: z.string().optional(),
  subcategory: z.string().optional(),
  currency: z.literal("DKK").optional(),
  description: z.string().max(2_000).optional(),
  declaration: z.string().max(4_000).optional(),
  details: z.array(z.object({ key: z.string(), value: z.string() })).optional(),
  brand: z.string().optional(),
  available: z.boolean().optional(),
  is_organic: z.boolean().optional(),
  is_frozen: z.boolean().optional(),
  is_on_discount: z.boolean().optional(),
  image_url: z.string().optional(),
  image_urls: z.array(z.string()).max(MAX_PRODUCT_PHOTOS).optional(),
  labels: z.array(z.string()),
  tags: z.array(z.string()),
  source: z.enum(["favorite", "catalog"]).optional(),
  dietary: z
    .object({
      organic: z.boolean(),
      vegan: z.boolean(),
      gluten_free: z.boolean(),
      lactose_free: z.boolean(),
    })
    .optional(),
  constraint_outcomes: z.record(z.string(), z.boolean()).optional(),
  basket_quantity: z.number().nonnegative().optional(),
  remaining_quantity: z.number().int().nonnegative().optional(),
});

export const productViewSchema = z.discriminatedUnion("status", [
  z.object({
    context: z.enum(["search", "details", "result", "basket", "review"]),
    status: z.literal("complete"),
    product: candidateSchema,
    basket: z
      .object({
        kind: z.literal("basket").optional(),
        quantity: z.number().optional(),
        line_total: z.number().optional(),
      })
      .optional(),
    review: z
      .object({
        kind: z.literal("review").optional(),
        quantity: z.number().int().positive().optional(),
        line_total: z.number().optional(),
        approved: z.boolean(),
      })
      .optional(),
  }),
  z.object({
    context: z.enum(["search", "details", "result", "basket", "review"]),
    status: z.literal("unavailable"),
    product_id: z.number().int().positive().optional(),
    missing: z.boolean().optional(),
  }),
]);
