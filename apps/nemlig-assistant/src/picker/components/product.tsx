import { VIEWER_ASSET_ORIGIN } from "../../viewer-asset-contract.js";
import { safeProductImageUrls, viewerPhotoPath } from "../../product-images.js";
import styled from "@emotion/styled";
import {
  Apple,
  Banana,
  Carrot,
  ChevronLeft,
  ChevronRight,
  Fish,
  Milk,
  Minus,
  Plus,
  ShoppingBasket,
  type LucideIcon,
} from "lucide-react";
import { Badge } from "../lab-ui/badge.js";
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import type { ProductView } from "../../product-presentation.js";
import { safeNemligImageUrl } from "../../product-presentation.js";
import { ViewerButton } from "./button.js";
import { isUsable, money, productName } from "./format.js";

type SummaryLayout = "row" | "list" | "detail";
type CompleteProductView = Extract<ProductView, { status: "complete" }>;
type CompleteProduct = CompleteProductView["product"];

const SummaryContent = styled.span<{ $layout: SummaryLayout }>(
  ({ $layout }) => ({
    display: "grid",
    width: "100%",
    minWidth: 0,
    gridTemplateColumns:
      $layout === "detail" ? "minmax(0, 1fr)" : "auto minmax(0, 1fr)",
    alignItems: $layout === "detail" ? "stretch" : "start",
    gap: $layout === "detail" ? "0" : "var(--space-3)",
    ...($layout === "list" && {
      gridTemplateColumns: "minmax(0, 1fr) minmax(0, 2fr)",
      alignItems: "stretch",
      gap: 0,
    }),
  }),
);
const ProductVisual = styled.span<{
  $layout: SummaryLayout;
}>(({ $layout }) => ({
  display: "grid",
  placeItems: "center",
  position: "relative",
  width: $layout === "detail" ? "100%" : 52,
  height:
    $layout === "detail" ? "clamp(96px, min(42vw, 28dvh), 200px)" : undefined,
  aspectRatio: $layout === "detail" ? "auto" : "1",
  justifySelf: $layout === "detail" ? "center" : "start",
  borderRadius: $layout === "detail" ? 0 : "var(--radius-control)",
  background: "#fff",
  "&[data-illustrated]": { background: "var(--lab-paper, var(--soft))" },
  color: "var(--lab-muted, var(--muted))",
  overflow: "hidden",
  "&[data-illustrated] svg":
    $layout === "detail" ? { width: 52, height: 52 } : {},
  ...($layout === "list" && {
    width: "100%",
    aspectRatio: "auto",
    borderRadius: 0,
    "& svg": { width: "min(45%, 56px)", height: "auto" },
  }),
}));
const ProductImage = styled.img({
  position: "absolute",
  inset: 0,
  display: "block",
  width: "100%",
  height: "100%",
  boxSizing: "border-box",
  padding: "var(--space-1)",
  border: 0,
  objectFit: "contain",
  fontSize: ".65rem",
});
const ProductCopy = styled.span<{ $layout: SummaryLayout }>(({ $layout }) => ({
  display: "grid",
  minWidth: 0,
  gap: "var(--space-1)",
  ...($layout === "detail" && {
    alignContent: "center",
    gap: "var(--space-2)",
    padding: "var(--space-4)",
    "& [data-product-name]": {
      display: "block",
      fontSize: "clamp(20px, 4vw, 28px)",
      lineHeight: 1.12,
    },
    '& [data-viewer-component="product-price"]': { fontSize: "1.25rem" },
  }),
  ...($layout === "list" && {
    alignContent: "center",
    padding: "var(--row-inset)",
  }),
}));
const ProductHeading = styled.span({
  display: "flex",
  alignItems: "baseline",
  justifyContent: "space-between",
  gap: "var(--space-2)",
  "& strong": {
    display: "-webkit-box",
    minWidth: 0,
    overflowWrap: "anywhere",
    overflow: "hidden",
    WebkitBoxOrient: "vertical",
    WebkitLineClamp: 2,
    fontSize: "var(--type-product)",
    letterSpacing: "var(--tracking-heading)",
    lineHeight: "20px",
    fontWeight: 600,
  },
});
const ProductPricing = styled.span({
  display: "flex",
  alignItems: "baseline",
  gap: "0 var(--space-2)",
  flexWrap: "wrap",
});
const ProductPrice = styled.span({
  fontSize: "1rem",
  fontWeight: 650,
  fontVariantNumeric: "tabular-nums",
});
const ProductMeta = styled.span({
  color: "var(--muted)",
  fontSize: "var(--type-meta)",
  lineHeight: 1.45,
  overflowWrap: "anywhere",
});
const ProductQuantity = styled.span({
  flex: "none",
  justifySelf: "start",
  fontSize: "var(--type-meta)",
  fontVariantNumeric: "tabular-nums",
  color: "var(--muted)",
});
const Chips = styled.span({
  display: "flex",
  flexWrap: "wrap",
  gap: "var(--space-1)",
});
const Fact = styled.details({
  padding: 0,
  borderBottom: "1px solid var(--line)",
});
const FactSummary = styled.summary({
  display: "flex",
  minHeight: 40,
  alignItems: "center",
  listStyle: "none",
  cursor: "pointer",
  fontSize: ".82rem",
  fontWeight: 650,
  "&::-webkit-details-marker": { display: "none" },
  "&::after": {
    marginLeft: "auto",
    content: '"+"',
    color: "var(--muted)",
    fontSize: "1.15rem",
    fontWeight: 400,
  },
  "details[open] > &::after": { content: '"−"' },
});
const FactBody = styled.p({
  margin: 0,
  padding: "0 0 var(--space-3)",
  color: "var(--muted)",
  fontSize: ".8rem",
  lineHeight: 1.45,
});
const FactList = styled.dl({
  display: "grid",
  gap: "var(--space-2)",
  margin: 0,
});
const FactListItem = styled.div({
  display: "grid",
  gap: "var(--space-1)",
  "& dt": { color: "var(--muted)", fontSize: ".8rem", fontWeight: 600 },
  "& dd": { margin: 0 },
});

/** Full-width product summary with the same compact hierarchy in every view. */
export const ProductSummaryButton = styled(ViewerButton)({
  display: "block",
  width: "100%",
  minWidth: 0,
  minHeight: 62,
  padding: "0 0",
  border: 0,
  borderRadius: 12,
  color: "inherit",
  background: "transparent",
  textAlign: "left",
  whiteSpace: "normal",
  "&:hover:not(:active)": { background: "transparent" },
});

const StatusChip = styled(Badge)({
  minHeight: 20,
  fontSize: ".8rem",
  "&[data-tone=warning]": {
    color: "var(--lab-ink, var(--ink))",
    background: "var(--warm)",
    borderColor: "currentColor",
  },
});

function ProductStatusChips({ view }: { view: CompleteProductView }) {
  const product = view.product;
  const chips = [
    product.is_organic === true && "Organic",
    product.is_frozen === true && "Frozen",
    product.is_on_discount === true && "Offer",
  ].filter((chip): chip is string => Boolean(chip));
  if (product.available === true && chips.length === 0) {
    return null;
  }
  return (
    <Chips>
      {product.available !== true && (
        <StatusChip
          variant="outline"
          data-tone="warning"
          data-viewer-component="status-chip"
        >
          {product.available === false ? "Unavailable" : "Availability unknown"}
        </StatusChip>
      )}
      {chips.map((chip) => (
        <StatusChip
          variant="secondary"
          data-viewer-component="status-chip"
          key={chip}
        >
          {chip}
        </StatusChip>
      ))}
    </Chips>
  );
}

const groceryIllustrations: ReadonlyArray<[RegExp, LucideIcon]> = [
  [/^(?:bananas?|banan(?:er)?(?: (?:grøn|grønne|små))?)$/u, Banana],
  [/^(?:apples?|æble|æbler)$/u, Apple],
  [/^(?:carrots?|gulerod|gulerødder)$/u, Carrot],
  [/^(?:salmon|laks|lakse(?:filet|portioner)(?: m\. skind)?)$/u, Fish],
  [/^(?:(?:mini|let|sød|skummet)?mælk|(?:dairy |semi-skimmed )?milk)$/u, Milk],
];

function groceryIllustration(product?: CompleteProduct) {
  const name = product?.name?.trim().toLowerCase() ?? "";
  const brand = product?.brand?.trim().toLowerCase();
  const unbranded =
    brand && name.startsWith(`${brand} `) ? name.slice(brand.length + 1) : name;
  // Match whole grocery names so a flavored or composite product keeps the neutral illustration.
  const grocery = unbranded
    .replace(
      /^(?:organic|øko\.?|økologiske?)\s+|\s+(?:organic|øko\.?|økologiske?)$/gu,
      "",
    )
    .trim();
  return (
    groceryIllustrations.find(([names]) => names.test(grocery))?.[1] ??
    ShoppingBasket
  );
}

export function ProductThumbnail({
  view,
  thumbnailSrc,
  layout = "row",
}: {
  view: ProductView;
  thumbnailSrc?: string;
  layout?: SummaryLayout;
}) {
  const product = view.status === "complete" ? view.product : undefined;
  const image =
    product && (thumbnailSrc ?? safeNemligImageUrl(product.image_url));
  return (
    <ProductVisualImage
      key={image}
      image={image}
      product={product}
      alt={product ? (product.name ?? "Product") : ""}
      layout={layout}
    />
  );
}

function ProductVisualImage({
  image,
  alt,
  product,
  layout,
}: {
  image?: string;
  alt: string;
  product?: CompleteProduct;
  layout: SummaryLayout;
}) {
  const [failedImage, setFailedImage] = useState<string>();
  const photoPath = image && viewerPhotoPath(image);
  const imageFailed = Boolean(image && failedImage === image);
  const Illustration =
    !image || imageFailed ? groceryIllustration(product) : undefined;
  return (
    <ProductVisual
      $layout={layout}
      data-illustrated={!image || imageFailed || undefined}
      data-photo-failed={imageFailed || undefined}
    >
      {image && (
        <ProductImage
          src={photoPath ? VIEWER_ASSET_ORIGIN + photoPath : image}
          draggable={false}
          alt={alt}
          style={imageFailed ? { display: "none" } : undefined}
          data-viewer-photo=""
          onError={() => setFailedImage(image)}
        />
      )}
      {Illustration && (
        <Illustration
          role="img"
          aria-label="Product illustration"
          data-viewer-component="product-illustration"
          size={28}
          strokeWidth={1.6}
        />
      )}
    </ProductVisual>
  );
}

function ProductLinePrice({
  price,
  quantity,
}: {
  price?: number;
  quantity?: number;
}) {
  const total = price === undefined ? undefined : price * (quantity ?? 1);
  return (
    <ProductPrice data-viewer-component="product-price">
      {money(total)}
    </ProductPrice>
  );
}

function productPackage(product: CompleteProduct) {
  return (
    [product.brand, product.unit_size].filter(Boolean).join(" · ") ||
    "Package details unavailable"
  );
}

function productUnitPrice(product: CompleteProduct) {
  if (product.unit_price === undefined) {
    return product.unit ?? "Unit price unavailable";
  }
  const unit = product.unit
    ?.trim()
    .replace(/^(?:[\d.,]+\s*)?(?:kr\.?|dkk)(?:\s*\/|$)\s*/iu, "")
    .replace(/\.$/u, "")
    .toLowerCase();
  const amount = money(product.unit_price);
  return unit ? `${amount}/${unit === "ltr" ? "l" : unit}` : amount;
}

function DetailPhotos({
  view,
  thumbnailSrc,
}: {
  view: CompleteProductView;
  thumbnailSrc?: string;
}) {
  const primary = safeNemligImageUrl(view.product.image_url);
  const photos = safeProductImageUrls([
    primary,
    ...(view.product.image_urls ?? []),
  ]);
  if (photos.length < 2) {
    return (
      <>
        <ProductThumbnail
          view={view}
          thumbnailSrc={thumbnailSrc ?? photos[0]}
          layout="detail"
        />
        {photos.length === 1 && (
          <span className="detail-photo-count">1 photo</span>
        )}
      </>
    );
  }
  return (
    <ProductPhotoGallery
      photos={photos.map((photo) =>
        photo === primary ? (thumbnailSrc ?? photo) : photo,
      )}
      product={view.product}
      label={productName(view)}
    />
  );
}

export function ProductPhotoGallery({
  photos,
  product,
  label,
}: {
  photos: string[];
  product: CompleteProduct;
  label: string;
}) {
  const track = useRef<HTMLSpanElement>(null);
  const [index, setIndex] = useState(0);
  const showPhoto = (position: number) => {
    const strip = track.current;
    if (strip) {
      strip.scrollTo({ left: position * strip.clientWidth });
    }
  };
  return (
    <span className="detail-gallery" role="group" aria-label="Product photos">
      <span className="detail-gallery-stage">
        <span
          ref={track}
          className="detail-photo-track"
          onScroll={(event) => {
            const strip = event.currentTarget;
            if (strip.clientWidth) {
              setIndex(
                Math.max(
                  0,
                  Math.min(
                    photos.length - 1,
                    Math.round(strip.scrollLeft / strip.clientWidth),
                  ),
                ),
              );
            }
          }}
        >
          {photos.map((photo, position) => (
            <ProductVisualImage
              key={photo}
              image={photo}
              alt={`${label}, photo ${position + 1} of ${photos.length}`}
              product={product}
              layout="detail"
            />
          ))}
        </span>
        <span className="detail-photo-navigation">
          <ViewerButton
            iconOnly
            variant="ghost"
            aria-label="Previous photo"
            disabled={index === 0}
            onClick={() => showPhoto(index - 1)}
          >
            <ChevronLeft aria-hidden="true" />
          </ViewerButton>
          <ViewerButton
            iconOnly
            variant="ghost"
            aria-label="Next photo"
            disabled={index === photos.length - 1}
            onClick={() => showPhoto(index + 1)}
          >
            <ChevronRight aria-hidden="true" />
          </ViewerButton>
        </span>
      </span>
      <span className="detail-photo-dots">
        <span className="detail-photo-count">
          Photo {index + 1} of {photos.length}
        </span>
        {photos.map((photo, position) => (
          <button
            key={photo}
            type="button"
            aria-label={`Show photo ${position + 1} of ${photos.length}`}
            aria-current={index === position ? "true" : undefined}
            onClick={() => showPhoto(position)}
          />
        ))}
      </span>
    </span>
  );
}

function CompleteProductSummary({
  view,
  quantity,
  thumbnailSrc,
  layout,
}: {
  view: CompleteProductView;
  quantity?: number;
  thumbnailSrc?: string;
  layout: SummaryLayout;
}) {
  const product = view.product;
  return (
    <SummaryContent $layout={layout}>
      {layout === "detail" ? (
        <DetailPhotos
          key={product.id}
          view={view}
          thumbnailSrc={thumbnailSrc}
        />
      ) : (
        <ProductThumbnail
          view={view}
          thumbnailSrc={thumbnailSrc}
          layout={layout}
        />
      )}
      <ProductCopy $layout={layout}>
        <ProductHeading>
          <strong data-product-name>{productName(view)}</strong>
          {quantity !== undefined && layout !== "detail" && (
            <ProductQuantity data-viewer-component="product-quantity">
              {quantity} ×
            </ProductQuantity>
          )}
        </ProductHeading>
        <ProductMeta>{productPackage(product)}</ProductMeta>
        {layout === "detail" &&
          quantity !== undefined &&
          product.price !== undefined && (
            <ProductMeta>
              {quantity} × {money(product.price)}
            </ProductMeta>
          )}
        <ProductPricing>
          <ProductLinePrice price={product.price} quantity={quantity} />
          <ProductMeta>{productUnitPrice(product)}</ProductMeta>
        </ProductPricing>
        <ProductStatusChips view={view} />
      </ProductCopy>
    </SummaryContent>
  );
}

export function ProductSummary({
  view,
  quantity,
  thumbnailSrc,
  layout = "row",
}: {
  view: ProductView;
  quantity?: number;
  thumbnailSrc?: string;
  layout?: SummaryLayout;
}) {
  if (view.status !== "complete") {
    return (
      <SummaryContent $layout={layout}>
        <ProductThumbnail view={view} layout={layout} />
        <ProductCopy $layout={layout}>
          <span data-product-name>
            Product {view.product_id ?? "details"} details unavailable.
          </span>
          {quantity !== undefined && <ProductLinePrice />}
          {quantity !== undefined && (
            <ProductQuantity data-viewer-component="product-quantity">
              {quantity} ×
            </ProductQuantity>
          )}
        </ProductCopy>
      </SummaryContent>
    );
  }
  return (
    <CompleteProductSummary
      view={view}
      quantity={quantity}
      thumbnailSrc={thumbnailSrc}
      layout={layout}
    />
  );
}

export function QuantityControl({
  label,
  quantity,
  disabled,
  onQuantity,
  children,
}: {
  children: ReactNode;
  label: string;
  quantity: number;
  disabled: boolean;
  onQuantity?: (quantity: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const element = root.current;
    if (!open || !element) {
      return;
    }
    const dismiss = (event: PointerEvent) => {
      if (!event.composedPath().includes(element)) {
        setOpen(false);
      }
    };
    element.ownerDocument.addEventListener("pointerdown", dismiss);
    return () =>
      element.ownerDocument.removeEventListener("pointerdown", dismiss);
  }, [open]);
  return (
    <div
      ref={root}
      className="product-action-quantity"
      data-viewer-component="quantity-control"
      data-open={open}
      onBlur={(event) => {
        if (
          event.relatedTarget &&
          !event.currentTarget.contains(event.relatedTarget)
        ) {
          setOpen(false);
        }
      }}
      onKeyDown={(event) => {
        if (open && event.key === "Escape") {
          event.stopPropagation();
          setOpen(false);
          toggle.current?.focus();
        }
      }}
    >
      <div className="quantity-options" inert={!open}>
        <ViewerButton
          iconOnly
          color="primary"
          aria-label={`Decrease quantity of ${label}`}
          disabled={disabled || quantity <= 1}
          onClick={() => onQuantity?.(quantity - 1)}
        >
          <Minus aria-hidden="true" />
        </ViewerButton>
      </div>
      <ViewerButton
        ref={toggle}
        iconOnly
        disabled={disabled}
        aria-expanded={open}
        aria-label={`Quantity of ${label}: ${quantity}`}
        onClick={() => setOpen(!open)}
      >
        {quantity}
      </ViewerButton>
      <div className="quantity-options" inert={!open}>
        <ViewerButton
          iconOnly
          color="primary"
          aria-label={`Increase quantity of ${label}`}
          disabled={disabled || quantity >= Number.MAX_SAFE_INTEGER}
          onClick={() => onQuantity?.(quantity + 1)}
        >
          <Plus aria-hidden="true" />
        </ViewerButton>
      </div>
      {open && <div className="quantity-remove">{children}</div>}
    </div>
  );
}

type ProductFact = { key: string; tabLabel: string; content: ReactNode };

function ProductDescription({ text }: { text: string }) {
  return (
    <div className="product-description">
      {text
        .split(/\n+/u)
        .filter(Boolean)
        .map((line, index) => {
          const heading = /^#{1,6}\s+(.+)$/u.exec(line);
          if (heading) {
            return <h3 key={index}>{heading[1]}</h3>;
          }
          return (
            <FactBody key={index}>
              {line
                .split(/(\*\*[^*]+\*\*)/u)
                .map((part, partIndex) =>
                  part.startsWith("**") && part.endsWith("**") ? (
                    <strong key={partIndex}>{part.slice(2, -2)}</strong>
                  ) : (
                    part
                  ),
                )}
            </FactBody>
          );
        })}
    </div>
  );
}

function productFacts(product: CompleteProduct): ProductFact[] {
  const suppliedDetails =
    product.details?.filter((fact) => fact.key.trim() && fact.value.trim()) ??
    [];
  const facts: ProductFact[] = [];
  if (product.description) {
    facts.push({
      key: "Varebeskrivelse",
      tabLabel: "Beskrivelse",
      content: <ProductDescription text={product.description} />,
    });
  }
  if (product.declaration) {
    facts.push({
      key: "Varedeklaration",
      tabLabel: "Deklaration",
      content: <FactBody>{product.declaration}</FactBody>,
    });
  }
  if (suppliedDetails.length > 0) {
    facts.push({
      key: "Detaljer om varen",
      tabLabel: "Detaljer",
      content: (
        <FactList>
          {suppliedDetails.map(({ key, value }) => (
            <FactListItem key={`${key}:${value}`}>
              <dt>{key}</dt>
              <dd>{value}</dd>
            </FactListItem>
          ))}
        </FactList>
      ),
    });
  }
  return facts;
}

function selectAdjacentFact(
  event: KeyboardEvent<HTMLButtonElement>,
  index: number,
  facts: ProductFact[],
  setActiveFact: (key: string) => void,
) {
  const direction =
    event.key === "ArrowRight" || event.key === "ArrowDown"
      ? 1
      : event.key === "ArrowLeft" || event.key === "ArrowUp"
        ? -1
        : 0;
  if (direction === 0) {
    return;
  }
  event.preventDefault();
  const nextIndex = (index + direction + facts.length) % facts.length;
  setActiveFact(facts[nextIndex]!.key);
  document.getElementById(`product-fact-tab-${nextIndex}`)?.focus();
}

function ProductFactTabs({ facts }: { facts: ProductFact[] }) {
  const [activeFact, setActiveFact] = useState<string>();
  const selectedFact =
    facts.find((fact) => fact.key === activeFact) ?? facts[0];
  if (!selectedFact) {
    return (
      <p className="product-facts-unavailable">
        Product information is unavailable for this item.
      </p>
    );
  }
  const selectedIndex = facts.indexOf(selectedFact);
  return (
    <section className="product-fact-tabs" aria-label="Product information">
      <div
        className="product-fact-tablist"
        role="tablist"
        aria-orientation="horizontal"
        aria-label="Product information sections"
      >
        {facts.map((fact, index) => {
          const selected = fact.key === selectedFact.key;
          return (
            <button
              key={fact.key}
              className="product-fact-tab"
              id={`product-fact-tab-${index}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls="product-fact-panel"
              tabIndex={selected ? 0 : -1}
              onClick={() => setActiveFact(fact.key)}
              onKeyDown={(event) =>
                selectAdjacentFact(event, index, facts, setActiveFact)
              }
            >
              {fact.tabLabel}
            </button>
          );
        })}
      </div>
      <div
        id="product-fact-panel"
        className="product-fact-panel"
        role="tabpanel"
        aria-labelledby={`product-fact-tab-${selectedIndex}`}
      >
        {selectedFact.content}
      </div>
    </section>
  );
}

function ProductFactDisclosures({
  facts,
  expandedFacts,
  onFactExpandedChange,
}: {
  facts: ProductFact[];
  expandedFacts?: ReadonlySet<string>;
  onFactExpandedChange?: (factKey: string, expanded: boolean) => void;
}) {
  return (
    <>
      {facts.map((fact) => (
        <Fact
          key={fact.key}
          data-viewer-component="product-fact"
          open={expandedFacts?.has(fact.key)}
          onToggle={
            onFactExpandedChange
              ? (event) =>
                  onFactExpandedChange(fact.key, event.currentTarget.open)
              : undefined
          }
        >
          <FactSummary>{fact.key}</FactSummary>
          {fact.content}
        </Fact>
      ))}
    </>
  );
}

export function ProductFacts({
  view,
  expandedFacts,
  onFactExpandedChange,
  variant = "disclosures",
}: {
  view: ProductView;
  expandedFacts?: ReadonlySet<string>;
  onFactExpandedChange?: (factKey: string, expanded: boolean) => void;
  variant?: "disclosures" | "tabs";
}) {
  if (view.status !== "complete") {
    return null;
  }
  const facts = productFacts(view.product);
  return variant === "tabs" ? (
    <ProductFactTabs facts={facts} />
  ) : (
    <ProductFactDisclosures
      facts={facts}
      expandedFacts={expandedFacts}
      onFactExpandedChange={onFactExpandedChange}
    />
  );
}

export { isUsable, money, productName };
