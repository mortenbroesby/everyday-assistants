#!/usr/bin/env node

import { Command, InvalidArgumentError } from "commander";
import { createInterface } from "node:readline/promises";
import { reviewDeletion, confirmDeletion } from "./basket-deletion.js";
import { realpathSync } from "node:fs";
import { basename } from "node:path";
import {
  matchFavorites,
  type BasketAddition,
  type ShoppingClient,
  type Basket,
  type Product,
} from "./client.js";
import {
  clearCredentials,
  getCredentials,
  saveCredentials,
  type Credentials,
} from "./config.js";
import { readServedDiagnostics } from "./diagnostics.js";
import { promptCredentials } from "./credential-prompt.js";
import { ensureLoggedIn, getClient, NEMLIG_VERSION } from "./runtime.js";

export { ensureLoggedIn, getClient, NEMLIG_VERSION } from "./runtime.js";
export type { ShoppingClient } from "./client.js";

interface CliDependencies {
  client: ShoppingClient;
  credentials: () => Promise<Credentials | undefined>;
  prompt: (username?: string) => Promise<Credentials>;
  save: (credentials: Credentials) => Promise<void>;
  clear: () => Promise<void>;
  confirm: (prompt: string) => Promise<boolean>;
  out: (message: string) => void;
}

const positiveInteger = (value: string): number => {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new InvalidArgumentError("must be a positive integer");
  }
  return parsed;
};

const basketAddition = (value: string): BasketAddition => {
  const parts = value.split(":");
  if (parts.length !== 2) {
    throw new InvalidArgumentError("use <product-id>:<quantity>");
  }
  return {
    productId: positiveInteger(parts[0] ?? ""),
    quantity: positiveInteger(parts[1] ?? ""),
  };
};

export const formatBasket = (basket: Basket): string => {
  if (!basket.items.length) {
    return "Your basket is empty.\nTotal: 0.00 DKK";
  }
  const lines = basket.items.map(
    (item) =>
      `  ${item.quantity ?? 0}x ${item.name ?? "Unknown"} - ${(item.total ?? 0).toFixed(2)} DKK`,
  );
  const products = basket.productsPrice ?? 0;
  const delivery = basket.deliveryPrice ?? 0;
  return [
    "SHOPPING BASKET",
    ...lines,
    `Products: ${basket.numberOfProducts ?? 0}`,
    `Subtotal: ${products.toFixed(2)} DKK`,
    `Delivery: ${delivery.toFixed(2)} DKK`,
    `Total: ${(products + delivery).toFixed(2)} DKK`,
    ...(basket.deliveryTime ? [`Delivery: ${basket.deliveryTime}`] : []),
  ].join("\n");
};

const formatProduct = (product: Product): string => {
  const tags = [
    product.isRefrigerated && "Køl",
    product.isFrozen && "Frost",
    product.isOrganic && "Øko",
    product.isDairy && "Dairy",
    product.isLactoseFree && "Laktosefri",
    product.isGlutenFree && "Glutenfri",
    product.isVegan && "Vegan",
    product.isOnDiscount && "Tilbud",
  ].filter(Boolean);
  const details = [
    product.brand,
    product.category,
    ...tags.map((tag) => `[${tag}]`),
  ]
    .filter(Boolean)
    .join(" | ");
  return [
    `${String(product.id ?? "").padEnd(8)} ${(product.name ?? "Unknown").slice(0, 28).padEnd(28)}  ${(product.price?.toFixed(2) ?? "—").padEnd(8)} ${product.unitSize.slice(0, 10).padEnd(10)} ${product.available === undefined ? "Availability unknown" : product.available ? "✓ In Stock" : "✗ Sold Out"}`,
    ...(details ? [`         ${details}`] : []),
  ].join("\n");
};

const formatProductList = (
  products: Product[],
  emptyMessage: string,
): string =>
  products.length
    ? [
        "ID       Name                          Price    Size       Status",
        ...products.map(formatProduct),
      ].join("\n")
    : emptyMessage;

export function createProgram(
  overrides: Partial<CliDependencies> = {},
): Command {
  const dependencies: CliDependencies = {
    client: getClient(),
    credentials: getCredentials,
    prompt: promptCredentials,
    save: saveCredentials,
    clear: clearCredentials,
    confirm: async (prompt) => {
      if (!process.stdin.isTTY) {
        throw new Error(
          "An interactive terminal is required for basket deletion.",
        );
      }
      const reader = createInterface({
        input: process.stdin,
        output: process.stdout,
      });
      try {
        return (await reader.question(prompt)) === "DELETE";
      } finally {
        reader.close();
      }
    },
    out: console.log,
    ...overrides,
  };
  const program = new Command()
    .name("nemlig-assistant")
    .description(
      "Search Nemlig products and manage an explicitly approved basket.",
    )
    .version(NEMLIG_VERSION);

  program
    .command("diagnostics")
    .description(
      "Show the backend revision and viewer build currently served in production.",
    )
    .action(async () => {
      const { backendRevision, viewerBuild } = await readServedDiagnostics();
      dependencies.out(
        [
          "Currently served in production",
          `Backend revision: ${backendRevision ?? "unavailable"}`,
          `Viewer build: ${viewerBuild ?? "unavailable"}`,
        ].join("\n"),
      );
    });

  program
    .command("login")
    .description(
      "Log in interactively without exposing the password in process arguments.",
    )
    .option("-u, --username <email>", "Nemlig.com email")
    .option(
      "--save",
      "Save credentials locally with owner-only permissions",
      false,
    )
    .action(async (options: { username?: string; save: boolean }) => {
      const saved = await dependencies.credentials();
      const credentials =
        saved && (!options.username || options.username === saved.username)
          ? {
              username: options.username ?? saved.username,
              password: saved.password,
            }
          : await dependencies.prompt(options.username);
      await dependencies.client.login(
        credentials.username,
        credentials.password,
      );
      if (options.save) {
        await dependencies.save(credentials);
      }
      dependencies.out(
        `✓ Login successful${options.save ? "; credentials saved" : ""}.`,
      );
    });

  program
    .command("logout")
    .description(
      "Remove saved local credentials; this does not change the remote basket.",
    )
    .action(async () => {
      await dependencies.clear();
      dependencies.out("✓ Saved credentials cleared.");
    });

  program
    .command("search")
    .description("Search Nemlig products using Danish terms.")
    .argument("<query>", "Product query")
    .option(
      "-l, --limit <number>",
      "Ask Nemlig for this many results",
      positiveInteger,
    )
    .action(async (query: string, options: { limit?: number }) => {
      const products = await dependencies.client.searchProducts(
        query,
        options.limit,
      );
      dependencies.out(formatProductList(products, "No products found."));
    });

  program
    .command("cart")
    .description("View the current basket and totals.")
    .action(async () => {
      await ensureLoggedIn(dependencies.client, dependencies.credentials);
      dependencies.out(formatBasket(await dependencies.client.getCart()));
    });

  const deleteReviewed = async (productId?: number) => {
    await ensureLoggedIn(dependencies.client, dependencies.credentials);
    const edit =
      productId === undefined
        ? { kind: "clear" as const }
        : { kind: "remove" as const, productId };
    const review = await reviewDeletion(dependencies.client, "cli", edit);
    dependencies.out(review.prompt);
    if (!(await dependencies.confirm("Type DELETE to confirm: "))) {
      dependencies.out("Cancelled.");
      return;
    }
    dependencies.out(
      formatBasket(
        await confirmDeletion(dependencies.client, "cli", review.review_id),
      ),
    );
  };
  program
    .command("remove <product-id>")
    .description("Review and remove a whole basket line.")
    .action(async (id: string) => deleteReviewed(positiveInteger(id)));
  program
    .command("clear-basket")
    .description("Review and clear the entire basket.")
    .action(async () => deleteReviewed());

  program
    .command("favorites")
    .description(
      "List or search current Nemlig favorites without changing favorites or the basket.",
    )
    .argument("[query]", "Danish product name")
    .option(
      "-l, --limit <number>",
      "Maximum results per requested page",
      positiveInteger,
      10,
    )
    .option("-p, --page <number>", "Results page", positiveInteger, 1)
    .action(
      async (
        query: string | undefined,
        options: { limit: number; page: number },
      ) => {
        await ensureLoggedIn(dependencies.client, dependencies.credentials);
        const products =
          query === undefined
            ? await dependencies.client.listFavorites(
                options.limit,
                options.page,
              )
            : matchFavorites(
                await dependencies.client.listFavorites(),
                query,
              ).slice(
                (options.page - 1) * options.limit,
                options.page * options.limit,
              );
        dependencies.out(formatProductList(products, "No favorites found."));
      },
    );

  program
    .command("departments")
    .description("List current Nemlig department IDs.")
    .action(async () => {
      const departments = await dependencies.client.listDepartments();
      dependencies.out(
        departments.length
          ? departments.map((item) => `${item.id}\t${item.name}`).join("\n")
          : "No departments found.",
      );
    });

  program
    .command("browse")
    .description("Browse one freshly validated Nemlig department.")
    .argument("<department-id>")
    .option("-l, --limit <number>", "Page size", positiveInteger, 20)
    .option("-p, --page <number>", "Results page", positiveInteger, 1)
    .action(
      async (
        departmentId: string,
        options: { limit: number; page: number },
      ) => {
        const result = await dependencies.client.browseDepartment(
          departmentId,
          options.limit,
          options.page,
        );
        dependencies.out(
          [
            formatProductList(result.products, "No products found."),
            ...(result.hasNext ? [`Next page: ${result.page + 1}`] : []),
          ].join("\n"),
        );
      },
    );

  program
    .command("add")
    .description(
      "Add more units of an already reviewed and explicitly authorized product, then verify the basket.",
    )
    .argument("<product-id>", "Numeric Nemlig product ID", positiveInteger)
    .option(
      "-q, --quantity <number>",
      "Additional units to add (not the final quantity)",
      positiveInteger,
      1,
    )
    .action(async (productId: number, options: { quantity: number }) => {
      await ensureLoggedIn(dependencies.client, dependencies.credentials);
      const basket = await dependencies.client.addToCart(
        productId,
        options.quantity,
      );
      dependencies.out(
        `✓ Added ${options.quantity}x product ${productId}.\n${formatBasket(basket)}`,
      );
    });

  program
    .command("add-many")
    .description(
      "Add multiple reviewed products in one provider request, then verify the basket.",
    )
    .argument("<items...>", "Additional units, for example 123:2 456:1")
    .action(async (items: string[]) => {
      const additions = items.map(basketAddition);
      if (
        new Set(additions.map(({ productId }) => productId)).size !==
        additions.length
      ) {
        throw new InvalidArgumentError("product IDs must be unique");
      }
      if (!dependencies.client.addManyToCart) {
        throw new Error("Bulk basket addition is unavailable.");
      }
      await ensureLoggedIn(dependencies.client, dependencies.credentials);
      const basket = await dependencies.client.addManyToCart(additions);
      dependencies.out(
        `✓ Added ${additions.length} products in one request.\n${formatBasket(basket)}`,
      );
    });

  return program;
}

export async function main(argv = process.argv): Promise<void> {
  try {
    await createProgram().parseAsync(argv);
  } catch (error) {
    console.error(
      `✗ ${error instanceof Error ? error.message : "Nemlig command failed."}`,
    );
    process.exitCode = 1;
  }
}

if (
  process.argv[1] &&
  ["cli.js", "cli.ts"].includes(basename(realpathSync(process.argv[1])))
) {
  void main();
}
