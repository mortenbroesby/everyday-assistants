import type { ReviewItem } from "../review-schema.js";
import { money } from "./components/format.js";

export function summarizeDraft(
  items: ReviewItem[],
  quantities: ReadonlyMap<number, number>,
) {
  const ready: ReviewItem[] = [];
  const choices: ReviewItem[] = [];
  let units = 0;
  let subtotalCents = 0;
  let priced = true;
  for (const item of items) {
    const view = item.view;
    if (view.status !== "complete" || view.product.available !== true) {
      choices.push(item);
      continue;
    }
    ready.push(item);
    const quantity = quantities.get(item.product_id) ?? item.quantity;
    units += quantity;
    if (
      typeof view.product.price === "number" &&
      Number.isFinite(view.product.price)
    ) {
      subtotalCents += Math.round(view.product.price * 100) * quantity;
    } else {
      priced = false;
    }
  }
  const availability = choices.length ? " available" : "";
  const action = `Add ${units}${availability} ${units === 1 ? "item" : "items"}`;
  const estimate = priced ? money(subtotalCents / 100) : "Total unavailable";
  return {
    items: [...choices, ...ready],
    summary: choices.length
      ? `${ready.length} ready · ${choices.length} ${choices.length === 1 ? "needs" : "need"} a choice`
      : `${ready.length} ready`,
    action: `${action} to Nemlig basket`,
    estimate,
    units,
  };
}
