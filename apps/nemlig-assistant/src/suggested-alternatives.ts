import type { Product } from "./client.js";
import { dietaryLabelEvidence } from "./provider-response.js";
import type { ProductCandidate } from "./product-presentation.js";

// Recognize stand-alone drink names and common variants. An ingredient mention
// (e.g. "kaffe med havredrik") is insufficient evidence for a substitution.
const oatDrinkName =
  /^(?:(?:økologisk|organic|barista) )*(?:havredrik|oat drink)(?: (?:barista|original|økologisk|øko\.?|organic|usødet|unsweetened))*$/iu;

function isOatDrink(product: Pick<ProductCandidate, "name" | "brand">) {
  let name = product.name?.trim().toLocaleLowerCase("da-DK") ?? "";
  const brand = product.brand?.trim().toLocaleLowerCase("da-DK");
  if (brand && name.startsWith(brand + " ")) {
    name = name.slice(brand.length + 1);
  }
  return oatDrinkName.test(name);
}

export function suggestedQuery(product: ProductCandidate) {
  return isOatDrink(product) ? "havredrik" : undefined;
}

export function matchesSuggestedAlternative(
  source: ProductCandidate,
  candidate: Product,
) {
  const required = dietaryLabelEvidence(source.labels);
  if (
    (required.isLactoseFree && !candidate.isLactoseFree) ||
    (required.isGlutenFree && !candidate.isGlutenFree) ||
    (required.isVegan && !candidate.isVegan)
  ) {
    return false;
  }
  if (isOatDrink(source)) {
    return isOatDrink(candidate);
  }
  // A draft stores the chosen product, but not whether the shopper would
  // accept another biscuit brand. Keep automatic suggestions conservative.
  if (
    source.subcategory?.toLowerCase().endsWith("kiks") &&
    source.brand &&
    candidate.brand.trim().toLowerCase() !== source.brand.trim().toLowerCase()
  ) {
    return false;
  }
  const group = source.subcategory?.trim() ? "subcategory" : "category";
  const value = source[group]?.trim().toLocaleLowerCase("da-DK");
  return (
    !value || candidate[group]?.trim().toLocaleLowerCase("da-DK") === value
  );
}
