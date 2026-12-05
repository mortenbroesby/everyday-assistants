import { Label } from "./lab-ui/label.js";
import { Input } from "./lab-ui/input.js";
import { summarizeDraft } from "./draft-summary.js";
import { useViewerDiagnostics } from "./viewer-diagnostics.js";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import { useDrag } from "@use-gesture/react";
import {
  ArrowLeft,
  ArrowLeftRight,
  Trash2,
  X,
  Layers3,
  LoaderCircle,
  Search,
  ShoppingBasket,
} from "lucide-react";
import type { ProductView } from "../product-presentation.js";
import type { ReviewItem, ViewerReview } from "../review-schema.js";
import {
  ActionFooter,
  ShoppingListStarters,
  isUsable,
  money,
  OutcomeSurface,
  ProductFacts,
  productName,
  ProductSummary,
  ProductThumbnail,
  ProductSummaryButton,
  QuantityControl,
  ViewerButton as Button,
  ViewerShell,
} from "./components/index.js";

export type { ReviewItem } from "../review-schema.js";
export type Review = ViewerReview;
export type BasketSummary = {
  basketId: string;
  nativeShoppingList?: true;
  shoppingListName?: string;
  createdAt?: number;
  lastActivityAt?: number;
  expiresAt?: number;
  revision?: number;
  productCount: number;
  submissionAttempted: boolean;
};
export type PresentationDestination = Review["destination"];
export type ViewerPayload = {
  views?: ProductView[];
  products?: ProductView[];
  result?: ProductView[];
  items?: unknown[];
  detail_limit?: number;
  unenriched_count?: number;
  review?: Review;
  baskets?: BasketSummary[];
  selectedBasketId?: string;
  selectionRequired?: boolean;
  unavailable?: boolean;
  ended?: boolean;
};
export type CompletedReplayReceipt = {
  status: "completed";
  operation: "additions";
  replayed: true;
  basket: Record<string, unknown>;
};
export type ViewerScreen =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "cancelled" }
  | { kind: "products"; payload: ViewerPayload; views: ProductView[] }
  | {
      kind: "review";
      review: Review;
      active: boolean;
      exactDraftUnavailable?: boolean;
    }
  | { kind: "replayed"; result: CompletedReplayReceipt }
  | { kind: "picker"; baskets: BasketSummary[]; selectedBasketId?: string }
  | { kind: "unavailable"; review?: Review }
  | { kind: "empty"; message?: string };

export type ViewerPageModel = {
  screen: ViewerScreen;
  maxWidth?: number;
  presentationDestination?: PresentationDestination;
  reviewDisclosures: ReadonlyMap<number, ReadonlySet<string>>;
  pendingQuantities: ReadonlyMap<number, number>;
  thumbnails: ReadonlyMap<ProductView, string>;
  message: string;
  recreation?: {
    prompt: string;
    status: "ready" | "sending" | "sent" | "manual" | "unknown";
  };
  connectionMessage?: string;
  busy: boolean;
  submitting?: boolean;
  continueSubmitted: boolean;
  submitBlocked: boolean;
  knownNoWrite: boolean;
  submitErrorOpen: boolean;
  recoveryOperation?: "submit" | "update" | "list";
  baskets: BasketSummary[];
  selectedBasketId?: string;
};

export function toggleReviewDisclosure(
  previous: ViewerPageModel["reviewDisclosures"],
  productId: number,
  factKey: string,
  expanded: boolean,
): ViewerPageModel["reviewDisclosures"] {
  const next = new Map(previous);
  const facts = new Set(previous.get(productId));
  if (expanded) {
    facts.add(factKey);
  } else {
    facts.delete(factKey);
  }
  next.set(productId, facts);
  return next;
}

export type ViewerPageActions = {
  onNavigate: (destination: PresentationDestination) => void;
  onFactExpandedChange: (
    productId: number,
    factKey: string,
    expanded: boolean,
  ) => void;
  onRefresh: () => void;
  onRecreateDraft?: () => void;
  onOpenPicker: () => void;
  onAbandonDraft: () => void;
  onSaveCurrentBasketAsShoppingList: () => void;
  onSelectBasket: (basketId: string) => void;
  onQuantity: (item: ReviewItem, quantity: number) => void;
  onRemove: (item: ReviewItem) => void;
  onOpenAlternatives: (item: ReviewItem, query: string) => void;
  onSearchAlternatives: (productId: number, query: string) => void;
  onReplace: (
    productId: number,
    replacementId: number,
  ) => void | Promise<boolean | void>;
  onDiscardPendingUpdate: () => void;
  onUseConfirmedProducts: () => void;
  onSubmit: () => void;
  onConfirmSubmit: () => void;
  onContinueSubmitted: () => void;
  onInspectBasket: () => void;
  onDismissSubmitError: () => void;
  onSendFollowUp: (text: string) => void;
};

export type ViewerPageProps = {
  hostResources?: readonly string[] | undefined;
  model: ViewerPageModel;
  actions: ViewerPageActions;
};

function swapPriceDifference(
  current: ReviewItem | undefined,
  candidate: ProductView,
) {
  if (current?.view.status !== "complete" || candidate.status !== "complete") {
    return undefined;
  }
  const original = current.view.product.price;
  const replacement = candidate.product.price;
  if (original === undefined || replacement === undefined) {
    return undefined;
  }
  const cents =
    (Math.round(replacement * 100) - Math.round(original * 100)) *
    current.quantity;
  return cents === 0
    ? "Same total price"
    : `${money(Math.abs(cents) / 100)} ${cents < 0 ? "less" : "more"} for ${current.quantity}`;
}

// Kept as one component because its swipe gesture, details, and controls share one product row.
// fallow-ignore-next-line complexity
function ProductCard({
  view,
  item,
  disabled,
  thumbnailSrc,
  onQuantity,
  onRemove,
  onChoice,
  onOpenAlternatives,
  expandedFacts,
  onFactExpandedChange,
  priceDifference,
  onDetailsChange,
  comparison = false,
}: {
  view: ProductView;
  item?: ReviewItem;
  disabled: boolean;
  thumbnailSrc?: string;
  onQuantity?: (quantity: number) => void;
  onRemove?: () => void;
  onChoice?: () => void;
  onOpenAlternatives?: (trigger: HTMLButtonElement) => void;
  expandedFacts?: ReadonlySet<string>;
  onFactExpandedChange?: (factKey: string, expanded: boolean) => void;
  priceDifference?: string;
  onDetailsChange?: (open: boolean) => void;
  comparison?: boolean;
}) {
  const [overlayOpen, setOpen] = useState(false);
  function setOverlayOpen(open: boolean) {
    setOpen(open);
    onDetailsChange?.(open);
  }
  const [actionsOpen, setActionsOpen] = useState(false);
  const [swipeOffset, setSwipeOffset] = useState(0);
  const cancelSwipe = useRef<(() => void) | undefined>(undefined);
  const actionsRef = useRef<HTMLDivElement | null>(null);
  const rowRef = useRef<HTMLDivElement | null>(null);
  const summaryRef = useRef<HTMLButtonElement | null>(null);
  const actionsOpener = useRef<HTMLButtonElement | null>(null);
  const restoreActionsFocus = useRef(false);
  const openActions = (trigger: HTMLButtonElement | null) => {
    actionsOpener.current = trigger;
    setActionsOpen(true);
  };
  const closeActions = () => {
    restoreActionsFocus.current = true;
    setActionsOpen(false);
  };
  useLayoutEffect(() => {
    if (actionsOpen) {
      actionsRef.current?.focus({ preventScroll: true });
    } else if (restoreActionsFocus.current) {
      restoreActionsFocus.current = false;
      const opener = actionsOpener.current;
      (opener?.disabled ? rowRef.current : opener)?.focus({
        preventScroll: true,
      });
    }
  }, [actionsOpen]);
  useLayoutEffect(() => {
    if (disabled && !actionsOpen) {
      cancelSwipe.current?.();
      setSwipeOffset(0);
    }
  }, [disabled, actionsOpen]);
  const bindSwipe = useDrag(
    ({
      active,
      down,
      last,
      cancel,
      canceled,
      event,
      xy: [x, y],
      initial: [startX, startY],
    }) => {
      cancelSwipe.current = down && !canceled ? cancel : undefined;
      const dx = x - startX;
      const dy = Math.abs(y - startY);
      const travel = actionsOpen ? dx : -dx;
      const horizontal = travel > dy * 1.5;
      const rowDeadZone = (rowRef.current?.clientWidth ?? 0) * 0.2;
      // Near the right edge, leave room to finish the return swipe on the screen.
      const closeScale = actionsOpen
        ? Math.min(
            1,
            ((rowRef.current?.getBoundingClientRect().right ??
              window.innerWidth) -
              startX) /
              (Math.max(88, rowDeadZone) + 24),
          )
        : 1;
      const beyondDeadZone = travel - rowDeadZone * closeScale;
      setSwipeOffset(
        active && horizontal && beyondDeadZone > 0
          ? Math.sign(dx) * beyondDeadZone * 0.65
          : 0,
      );
      // The library also ends drags on cancellation or lost capture; only a deliberate release switches sides.
      if (
        last &&
        !canceled &&
        ["pointerup", "touchend", "mouseup"].includes(event.type) &&
        beyondDeadZone > 0 &&
        travel >= Math.max(24, 88 * closeScale) &&
        horizontal
      ) {
        if (actionsOpen) {
          closeActions();
        } else {
          openActions(summaryRef.current);
        }
      }
    },
    {
      enabled: Boolean(item) && !comparison && (actionsOpen || !disabled),
      axis: "x",
      axisThreshold: { mouse: 10, touch: 10, pen: 10 },
      threshold: 10,
      filterTaps: true,
      // Capture cancellation even before the movement threshold is crossed.
      triggerAllEvents: true,
      tapsThreshold: 10,
      pointer: { keys: false, capture: !actionsOpen },
    },
  );
  const quantity =
    item?.quantity ??
    (view.status === "complete"
      ? view.context === "basket"
        ? view.basket?.quantity
        : view.context === "review"
          ? view.review?.quantity
          : undefined
      : undefined);
  const count = quantity ?? 0;
  const quantityControl = item && (
    <QuantityControl
      label={productName(view, item.product_id)}
      quantity={count}
      disabled={disabled}
      onQuantity={onQuantity}
    >
      <Button
        iconOnly
        variant="ghost"
        aria-label="Remove product"
        title="Remove product"
        disabled={!onRemove || disabled}
        onClick={() => {
          setOverlayOpen(false);
          rowRef.current?.closest<HTMLElement>(".viewer")?.focus();
          onRemove?.();
        }}
      >
        <Trash2 aria-hidden="true" />
      </Button>
    </QuantityControl>
  );
  const actionControls = (
    <div className="product-action-controls">
      {quantityControl}
      <Button
        iconOnly
        aria-label="Find alternatives"
        title="Find alternatives"
        disabled={!onOpenAlternatives || disabled}
        onClick={(event) => {
          setActionsOpen(false);
          setOverlayOpen(false);
          onOpenAlternatives?.(event.currentTarget);
        }}
      >
        <ArrowLeftRight aria-hidden="true" />
      </Button>
    </div>
  );
  const summary = (
    <ProductSummary
      layout={comparison && !onChoice ? "row" : "list"}
      view={view}
      quantity={comparison ? undefined : quantity}
      thumbnailSrc={thumbnailSrc}
    />
  );
  const detailSummary = (
    <ProductSummary
      view={view}
      quantity={comparison ? undefined : quantity}
      thumbnailSrc={thumbnailSrc}
      layout="detail"
    />
  );
  const details =
    view.status === "complete" ? (
      <>
        <ProductFacts
          view={view}
          expandedFacts={expandedFacts}
          onFactExpandedChange={onFactExpandedChange}
          variant="tabs"
        />
      </>
    ) : (
      <>{item && <p>{item.quantity} ×</p>}</>
    );
  return (
    <div
      className="product-action-row"
      data-actions-open={actionsOpen || undefined}
      data-swiping={swipeOffset !== 0 || undefined}
      data-product-id={item?.product_id}
      role={item && !comparison ? "group" : undefined}
      aria-label={
        item && !comparison ? productName(view, item.product_id) : undefined
      }
      ref={rowRef}
      tabIndex={item && !comparison ? -1 : undefined}
      onKeyDown={(event) => {
        if (event.key === "Escape" && actionsOpen) {
          event.stopPropagation();
          closeActions();
        }
      }}
    >
      <Dialog.Root open={overlayOpen} onOpenChange={setOverlayOpen}>
        <article
          className={`product-card${comparison ? " product-comparison" : ""}`}
          inert={actionsOpen}
          style={{
            transform: `translateX(${actionsOpen ? `calc(-100% + ${swipeOffset}px)` : `${swipeOffset}px`})`,
          }}
        >
          <div className="product-details">
            {comparison ? (
              onChoice ? (
                <div className="product-comparison-summary alternative-choice">
                  <ProductSummaryButton
                    ref={summaryRef}
                    color="secondary"
                    variant="ghost"
                    data-viewer-component="product-summary"
                    aria-label={`Show details for ${productName(view)}`}
                    disabled={disabled}
                    onClick={() => setOverlayOpen(true)}
                  >
                    {summary}
                  </ProductSummaryButton>
                  <div className="swap-choice-footer">
                    {priceDifference && (
                      <span className="swap-price-difference">
                        {priceDifference}
                      </span>
                    )}
                    <Button
                      color="primary"
                      aria-label={`Replace with ${productName(view)}`}
                      aria-description={priceDifference}
                      disabled={disabled || !isUsable(view)}
                      onClick={onChoice}
                    >
                      <ArrowLeftRight aria-hidden="true" />
                      Replace
                    </Button>
                  </div>
                </div>
              ) : (
                <ProductSummaryButton
                  ref={summaryRef}
                  color="secondary"
                  variant="ghost"
                  className="product-comparison-summary"
                  data-viewer-component="product-summary"
                  aria-label={`Show details for ${productName(view)}`}
                  disabled={disabled}
                  onClick={() => setOverlayOpen(true)}
                >
                  {summary}
                </ProductSummaryButton>
              )
            ) : (
              <ProductSummaryButton
                ref={summaryRef}
                color="secondary"
                variant="ghost"
                data-viewer-component="product-summary"
                aria-label={`Show details for ${productName(view, item?.product_id)}`}
                aria-keyshortcuts={item ? "Shift+F10" : undefined}
                aria-description={
                  item
                    ? "Swipe from right to left for actions or press Shift+F10"
                    : undefined
                }
                disabled={disabled}
                {...bindSwipe()}
                onContextMenu={(event) => event.preventDefault()}
                onKeyDown={(event) => {
                  if (
                    item &&
                    (event.key === "ContextMenu" ||
                      (event.shiftKey && event.key === "F10"))
                  ) {
                    event.preventDefault();
                    openActions(event.currentTarget);
                  }
                }}
                onClick={() => setOverlayOpen(true)}
              >
                {summary}
              </ProductSummaryButton>
            )}
          </div>
        </article>
        {actionsOpen && (
          <div
            className="product-inline-actions"
            role="group"
            aria-label={`Actions for ${productName(view, item?.product_id)}`}
            tabIndex={-1}
            aria-description="Swipe right or press Escape to return to the product"
            aria-keyshortcuts="Escape"
            {...bindSwipe()}
            style={{ transform: `translateX(${swipeOffset}px)` }}
            ref={actionsRef}
          >
            <div className="product-inline-header">
              <ProductThumbnail view={view} thumbnailSrc={thumbnailSrc} />
              <strong>{productName(view, item?.product_id)}</strong>
              <Button
                iconOnly
                aria-label="Close product actions"
                title="Close product actions"
                onClick={closeActions}
              >
                <X aria-hidden="true" />
              </Button>
            </div>
            {actionControls}
          </div>
        )}
        <Dialog.Portal>
          <Dialog.Overlay className="product-overlay-backdrop" />
          <Dialog.Content
            className="product-detail-modal"
            aria-describedby={undefined}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              if (actionsOpen) {
                actionsRef.current?.focus({ preventScroll: true });
              } else {
                summaryRef.current?.focus();
              }
            }}
          >
            <div className="product-overlay-header">
              <Dialog.Title className="visually-hidden">
                {productName(view, item?.product_id)}
              </Dialog.Title>
              <Dialog.Close asChild>
                <Button
                  variant="ghost"
                  aria-label={
                    comparison
                      ? "Back to alternatives"
                      : "Back to shopping list"
                  }
                >
                  <ArrowLeft aria-hidden="true" />
                  Back
                </Button>
              </Dialog.Close>
            </div>
            <div className="product-overlay-details">
              <div className="product-overlay-scroll">
                {detailSummary}
                {details}
              </div>
              {item && actionControls}
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}

function ProgressStatus({
  message,
  visuallyHidden = false,
}: {
  message: string;
  visuallyHidden?: boolean;
}) {
  return (
    <p
      className={visuallyHidden ? "visually-hidden" : "status progress-status"}
      role="status"
      aria-live="polite"
    >
      <LoaderCircle className="progress-spinner" size={18} aria-hidden="true" />
      <span>{message}</span>
    </p>
  );
}

function BasketList({
  items,
  renderItem,
  title,
}: {
  items: ReviewItem[];
  renderItem: (
    item: ReviewItem,
    onDetailsChange?: (open: boolean) => void,
  ) => ReactNode;
  title?: string;
}) {
  // Keep virtual rows mounted as the basket shrinks so removal does not drop focus.
  const [virtual, setVirtual] = useState(() => items.length > 8);
  useEffect(() => {
    if (items.length > 8) {
      setVirtual(true);
    }
  }, [items.length]);
  const listRef = useRef<HTMLElement>(null);
  const [scrollMargin, setScrollMargin] = useState(0);
  useLayoutEffect(() => {
    if (!virtual) {
      return;
    }
    const list = listRef.current;
    const scroller = list?.closest<HTMLElement>(".viewer");
    if (list && scroller) {
      setScrollMargin(
        list.getBoundingClientRect().top -
          scroller.getBoundingClientRect().top +
          scroller.scrollTop,
      );
    }
  }, [virtual]);
  const [detailProductId, setDetailProductId] = useState<number>();
  const detailIndex = items.findIndex(
    (item) => item.product_id === detailProductId,
  );
  const virtualizer = useVirtualizer({
    rangeExtractor(range) {
      const indexes = defaultRangeExtractor(range);
      if (detailIndex >= 0 && !indexes.includes(detailIndex)) {
        indexes.push(detailIndex);
        indexes.sort((a, b) => a - b);
      }
      return indexes;
    },
    count: virtual ? items.length : 0,
    getScrollElement: () =>
      listRef.current?.closest<HTMLElement>(".viewer") ?? null,
    estimateSize: () => 140,
    getItemKey: (index) => items[index]?.product_id ?? index,
    scrollMargin,
    overscan: 3,
    useFlushSync: false,
  });
  return (
    <section
      ref={listRef}
      className="product-list"
      aria-label="Shopping list products"
    >
      {title && <h2>{title}</h2>}
      {virtual ? (
        <div
          style={{ height: virtualizer.getTotalSize(), position: "relative" }}
        >
          {virtualizer.getVirtualItems().map((row) => (
            <div
              key={row.key}
              ref={virtualizer.measureElement}
              data-index={row.index}
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                width: "100%",
                transform: `translateY(${row.start - scrollMargin}px)`,
              }}
            >
              {renderItem(items[row.index]!, (open) =>
                setDetailProductId(
                  open ? items[row.index]!.product_id : undefined,
                ),
              )}
            </div>
          ))}
        </div>
      ) : (
        items.map((item) => renderItem(item))
      )}
    </section>
  );
}

// The existing screen state machine is rendered here so production and Storybook cannot drift.
// fallow-ignore-next-line complexity
export function ViewerPage({ model, actions, hostResources }: ViewerPageProps) {
  const [replacementPendingId, setReplacementPendingId] = useState<
    number | undefined
  >();
  const diagnostics = useViewerDiagnostics(hostResources);
  const [basketMenuOpen, setBasketMenuOpen] = useState(false);
  const alternativeOpener = useRef<HTMLElement | null>(null);
  const alternativeProductId = useRef<number | undefined>(undefined);
  const alternativeHeading = useRef<HTMLHeadingElement | null>(null);
  const wasShowingAlternatives = useRef(false);
  const removalFocus = useRef<{ removedId: number; nextId?: number } | null>(
    null,
  );
  const {
    screen,
    maxWidth,
    presentationDestination,
    reviewDisclosures,
    pendingQuantities,
    thumbnails,
    message,
    connectionMessage,
    busy,
    submitting,
    continueSubmitted,
    submitBlocked,
    knownNoWrite,
    submitErrorOpen,
    recoveryOperation,
    baskets,
    selectedBasketId,
  } = model;
  const review = screen.kind === "review" ? screen.review : undefined;
  const directDraft = review?.basketMode === "direct-basket";
  useEffect(() => {
    setBasketMenuOpen(false);
  }, [selectedBasketId]);
  const active = screen.kind === "review" && screen.active;
  useLayoutEffect(() => {
    const pending = removalFocus.current;
    if (
      !pending ||
      review?.items.some((item) => item.product_id === pending.removedId)
    ) {
      return;
    }
    removalFocus.current = null;
    const nextRow =
      pending.nextId === undefined
        ? null
        : document.querySelector<HTMLElement>(
            `.product-list [data-product-id="${pending.nextId}"]`,
          );
    const next = nextRow?.querySelector<HTMLElement>(
      '.product-inline-actions, article:not([inert]) [data-viewer-component="product-summary"]',
    );
    (next ?? document.querySelector<HTMLElement>(".viewer"))?.focus();
  }, [review?.items]);
  const destination = review
    ? (presentationDestination ?? review.destination)
    : undefined;
  const safeTitle =
    destination === "alternatives"
      ? "Find an alternative"
      : review?.basketMode === "direct-basket"
        ? "Your grocery draft"
        : (review?.shoppingListName ?? "Shopping list");
  const draftSummary =
    directDraft && review
      ? summarizeDraft(review.items, pendingQuantities)
      : undefined;
  const visibleItems = draftSummary?.items ?? review?.items ?? [];
  const visibleProductCount = review?.items.length ?? 0;
  const preparedProductCount =
    review?.submission?.review.lines?.reduce(
      (total, line) => total + line.quantity,
      0,
    ) ?? 0;
  const hasUnreadyItem = review?.items.some(({ view }) =>
    view.status === "unavailable"
      ? view.missing !== true
      : view.product.available === undefined,
  );
  const hasUnavailableItem = review?.items.some(({ view }) =>
    view.status === "unavailable"
      ? view.missing === true
      : view.product.available === false,
  );
  const canSubmitList = Boolean(
    (review?.basketMode === "direct-basket"
      ? review.draftId !== undefined && review.reviewContextId !== undefined
      : review?.shoppingListId !== undefined &&
        review.saveStatus === "saved" &&
        !review.shoppingListDirty) && review?.updateStatus === undefined,
  );
  const alternatives = review?.alternatives;
  const currentSwapItem =
    alternatives &&
    review?.items.find((item) => item.product_id === alternatives.product_id);
  const showingAlternatives = Boolean(
    review && active && destination === "alternatives" && alternatives,
  );
  useEffect(() => {
    if (showingAlternatives && !wasShowingAlternatives.current) {
      alternativeHeading.current?.focus();
    } else if (!showingAlternatives && wasShowingAlternatives.current) {
      const opener = alternativeOpener.current;
      if (opener?.isConnected) {
        opener.focus();
      } else {
        const source = alternativeProductId.current;
        const sourceControl =
          source === undefined
            ? null
            : document.querySelector<HTMLButtonElement>(
                `.product-list [data-product-id="${source}"] [data-viewer-component="product-summary"]`,
              );
        (
          sourceControl ??
          document.querySelector<HTMLButtonElement>(
            '.product-list [data-viewer-component="product-summary"]',
          )
        )?.focus();
      }
    }
    wasShowingAlternatives.current = showingAlternatives;
  }, [showingAlternatives]);
  useEffect(() => {
    if (!showingAlternatives) {
      setReplacementPendingId(undefined);
    }
  }, [showingAlternatives]);
  const productPayload =
    screen.kind === "products" ? screen.payload : undefined;
  const basket =
    productPayload?.detail_limit !== undefined &&
    Array.isArray(productPayload.items);
  const partialSubmission = review?.submission?.status === "partial";
  const confirmedSubmission = review?.submission?.status === "submitted";
  const operationStatus = review?.operationStatus;
  const uncertainSubmission =
    review?.submission?.status === "uncertain" ||
    (submitBlocked && !busy && !partialSubmission && !confirmedSubmission);
  const editsBlocked =
    busy ||
    operationStatus !== undefined ||
    !active ||
    (review?.shoppingListId === undefined &&
      !(review?.basketMode === "direct-basket" && review.draftId)) ||
    review?.saveStatus === "partial" ||
    review?.saveStatus === "uncertain" ||
    review?.updateStatus === "partial" ||
    review?.updateStatus === "uncertain" ||
    submitBlocked ||
    uncertainSubmission ||
    partialSubmission ||
    (confirmedSubmission && !continueSubmitted);
  const terminalSubmission =
    uncertainSubmission ||
    partialSubmission ||
    (confirmedSubmission && !continueSubmitted);
  const recreation = model.recreation;
  const recreateOffer = recreation && (
    <section aria-label="New temporary draft">
      {recreation.status === "ready" ? (
        <>
          <p>
            Start a new temporary draft with the products and quantities shown
            here. The new card will appear in this conversation for review.
          </p>
          <Button color="primary" onClick={actions.onRecreateDraft}>
            Recreate draft in conversation
          </Button>
        </>
      ) : (
        <p role="status">
          {
            {
              sending: "Sending the request to this conversation…",
              sent: "Request sent. Look for the new draft in this conversation.",
              manual:
                "The card could not send a message. Copy the request into this conversation to create the draft.",
              unknown:
                "Delivery is unconfirmed. Check this conversation for the request.",
            }[recreation.status]
          }
        </p>
      )}
      {recreation.status === "manual" && (
        <textarea
          readOnly
          aria-label="New draft request"
          value={recreation.prompt}
        />
      )}
    </section>
  );
  const editableReview = Boolean(review && !editsBlocked);
  const basketMenu = (
    <div className="basket-menu">
      <Button
        iconOnly
        aria-label={editableReview ? "Shopping list options" : "Card options"}
        aria-expanded={basketMenuOpen}
        onClick={() => setBasketMenuOpen((open) => !open)}
      >
        <Layers3 aria-hidden="true" />
      </Button>
      {basketMenuOpen && (
        <div
          className="basket-menu-options"
          role="menu"
          aria-label="Shopping list actions"
        >
          {editableReview && (
            <p>
              {review?.basketMode === "direct-basket"
                ? "Temporary basket draft"
                : "Shopping list"}
            </p>
          )}
          {editableReview && directDraft && (
            <p>
              Edits stay in this draft until you add them to your basket. The
              draft can expire after two hours of inactivity or a restart.
            </p>
          )}
          <Button
            color="secondary"
            role="menuitem"
            disabled={diagnostics.busy}
            onClick={() => {
              void diagnostics.copy();
            }}
          >
            {diagnostics.label}
          </Button>
          {editableReview && review?.basketMode !== "direct-basket" && (
            <Button
              color="secondary"
              role="menuitem"
              onClick={() => {
                setBasketMenuOpen(false);
                actions.onOpenPicker();
              }}
            >
              <Layers3 aria-hidden="true" size={16} />
              Choose another shopping list
            </Button>
          )}
          {editableReview && review?.basketMode === "direct-basket" && (
            <Button
              color="secondary"
              role="menuitem"
              onClick={() => {
                setBasketMenuOpen(false);
                actions.onAbandonDraft();
              }}
            >
              Discard temporary draft
            </Button>
          )}
          {diagnostics.panel}
        </div>
      )}
    </div>
  );
  const pickerIsEmpty = screen.kind === "picker" && baskets.length === 0;
  const title =
    screen.kind === "replayed"
      ? "Nemlig basket update"
      : review && active && terminalSubmission
        ? review.submission?.status === "submitted"
          ? review.submission.skipped_products?.length
            ? "Nemlig basket update"
            : "Added to Nemlig basket"
          : partialSubmission
            ? "Addition stopped early"
            : "Check your Nemlig basket"
        : review && active
          ? review.items.length
            ? safeTitle
            : "What should we shop for?"
          : basket
            ? "Actual Nemlig basket"
            : screen.kind === "picker"
              ? "Shopping lists"
              : screen.kind === "unavailable"
                ? "Shopping list unavailable"
                : screen.kind === "review"
                  ? directDraft
                    ? "Temporary draft needs review"
                    : review?.shoppingListId !== undefined
                      ? "Your shopping list"
                      : "Shopping list unavailable"
                  : "Products";
  const intro = !terminalSubmission
    ? review && active
      ? review.items.length === 0
        ? "Start a shopping list in conversation."
        : safeTitle === "Find an alternative"
          ? undefined
          : review.basketMode === "direct-basket"
            ? [
                draftSummary?.summary,
                "Tap for details or swipe left for actions.",
              ]
                .filter(Boolean)
                .join(" · ")
            : "Changes save to this Nemlig shopping list automatically. Tap a product for details or swipe left for actions."
      : basket
        ? "Your current Nemlig basket. This view cannot change it."
        : screen.kind === "picker"
          ? undefined
          : "Inspect product details here or continue in conversation."
    : undefined;
  const outcomeOnly =
    terminalSubmission ||
    screen.kind === "replayed" ||
    screen.kind === "empty" ||
    pickerIsEmpty ||
    (review && active && review.items.length === 0);
  const disclosureProps = (productId: number) => ({
    expandedFacts: reviewDisclosures.get(productId),
    onFactExpandedChange: (factKey: string, expanded: boolean) =>
      actions.onFactExpandedChange(productId, factKey, expanded),
  });
  const thumbnailsByProductId = new Map<number, string>();
  for (const [view, image] of thumbnails) {
    if (view.status === "complete" && view.product.id !== undefined) {
      thumbnailsByProductId.set(view.product.id, image);
    }
  }
  const thumbnail = (view: ProductView) =>
    thumbnails.get(view) ??
    (view.status === "complete" && view.product.id !== undefined
      ? thumbnailsByProductId.get(view.product.id)
      : undefined);
  const replaceAlternative = (replacementId: number) => {
    const alternatives = review?.alternatives;
    if (!alternatives) {
      return;
    }
    setReplacementPendingId(replacementId);
    void Promise.resolve(
      actions.onReplace(alternatives.product_id, replacementId),
    )
      .catch(() => undefined)
      .finally(() => setReplacementPendingId(undefined));
  };
  return (
    <ViewerShell
      title={outcomeOnly ? undefined : title}
      intro={outcomeOnly ? undefined : intro}
      maxWidth={maxWidth}
      headerActions={basketMenu}
      busy={busy || screen.kind === "loading"}
    >
      {busy && message && (
        <ProgressStatus message={message} visuallyHidden={submitting} />
      )}
      {screen.kind === "picker" &&
        (pickerIsEmpty ? (
          <ShoppingListStarters
            message={
              screen.selectedBasketId
                ? "That Nemlig shopping list is unavailable. Choose another list or create a new list in conversation."
                : undefined
            }
            onChoose={actions.onSendFollowUp}
          />
        ) : (
          <section className="basket-picker" aria-label="Shopping lists">
            <ul>
              {baskets.map((basket) => (
                <li key={basket.basketId}>
                  <strong>
                    {basket.shoppingListName ??
                      `Basket ${basket.basketId.slice(0, 8)}`}
                  </strong>
                  <span className="basket-picker-meta">
                    {basket.lastActivityAt !== undefined && (
                      <>
                        Last active{" "}
                        {new Date(basket.lastActivityAt).toLocaleDateString()}{" "}
                        ·{" "}
                      </>
                    )}
                    {basket.productCount} products
                  </span>
                  {basket.submissionAttempted && (
                    <span className="basket-picker-status" role="status">
                      Check the Nemlig basket before continuing.
                    </span>
                  )}
                  <Button
                    color="primary"
                    aria-label={`Open shopping list ${basket.shoppingListName ?? basket.basketId.slice(0, 8)}`}
                    disabled={busy}
                    onClick={() => actions.onSelectBasket(basket.basketId)}
                  >
                    Open
                  </Button>
                </li>
              ))}
            </ul>
            {message && <p role="status">{message}</p>}
          </section>
        ))}
      {screen.kind === "loading" &&
        (connectionMessage?.startsWith("Could not") ? (
          <p className="status" role="status">
            {connectionMessage}
          </p>
        ) : (
          <ProgressStatus
            message={connectionMessage ?? "Loading your Nemlig shopping list…"}
          />
        ))}
      {screen.kind === "error" && (
        <section className="status">
          <p role="alert">{screen.message}</p>
          <p>Continue in conversation to inspect your current shopping list.</p>
          <Button color="primary" disabled={busy} onClick={actions.onRefresh}>
            Refresh shopping list
          </Button>
        </section>
      )}
      {screen.kind === "cancelled" && (
        <section className="status">
          <p>
            Request cancelled. Continue in conversation to confirm the current
            shopping list before continuing.
          </p>
        </section>
      )}
      {screen.kind === "review" && review && !active && !terminalSubmission && (
        <section className="status">
          <p>
            {directDraft
              ? "This temporary draft is read only until its current contents are confirmed."
              : "This shopping list is read only until Nemlig confirms its current contents."}
          </p>
          {!directDraft && review.items.length > 0 && (
            <Button color="primary" disabled={busy} onClick={actions.onRefresh}>
              Refresh shopping list
            </Button>
          )}
          {message && <p role="status">{message}</p>}
          {!submitErrorOpen && recreateOffer}
        </section>
      )}
      {review && !active && !terminalSubmission && review.items.length > 0 && (
        <section
          className="product-list"
          aria-label={
            directDraft
              ? "Temporary draft, read only"
              : "Current shopping list, read only"
          }
        >
          {review.items.map((item) => (
            <ProductCard
              key={item.product_id}
              view={item.view}
              thumbnailSrc={thumbnail(item.view)}
              item={item}
              disabled
            />
          ))}
        </section>
      )}
      {screen.kind === "unavailable" && (
        <section className="status">
          <p>
            Nemlig could not find this exact shopping list. Choose another list
            or create a new list in conversation. Previous choices and basket
            approval are not restored.
          </p>
          <Button color="secondary" disabled={busy} onClick={actions.onRefresh}>
            Refresh shopping list
          </Button>
          <Button
            color="secondary"
            disabled={busy}
            onClick={actions.onOpenPicker}
          >
            Choose another shopping list
          </Button>
        </section>
      )}
      {review &&
        (active || (submitErrorOpen && recoveryOperation === "update")) &&
        !terminalSubmission &&
        visibleProductCount === 0 &&
        review.actionNotice && (
          <p className="status" role="status">
            {review.actionNotice}
          </p>
        )}
      {review &&
        active &&
        !terminalSubmission &&
        destination === "alternatives" &&
        review.alternatives && (
          <section className="alternatives" aria-label="Find an alternative">
            <div className="alternatives-scroll">
              <Button
                className="alternatives-back"
                variant="ghost"
                disabled={uncertainSubmission}
                onClick={() => actions.onNavigate("ready")}
              >
                <ArrowLeft aria-hidden="true" size={18} />
                {review.basketMode === "direct-basket"
                  ? "Back to draft"
                  : "Back to shopping list"}
              </Button>
              <section
                className="alternatives-current"
                aria-labelledby="current-product-title"
              >
                <h2
                  ref={alternativeHeading}
                  id="current-product-title"
                  tabIndex={-1}
                >
                  Current product
                  {currentSwapItem && (
                    <span>Qty {currentSwapItem.quantity}</span>
                  )}
                </h2>
                {currentSwapItem && (
                  <ProductCard
                    comparison
                    view={currentSwapItem.view}
                    thumbnailSrc={thumbnail(currentSwapItem.view)}
                    disabled={busy}
                    {...disclosureProps(currentSwapItem.product_id)}
                  />
                )}
              </section>
              <form
                key={`${review.alternatives.product_id}:${review.alternatives.query}`}
                onSubmit={(event) => {
                  event.preventDefault();
                  const query = String(
                    new FormData(event.currentTarget).get("query") ?? "",
                  );
                  if (query.trim()) {
                    actions.onSearchAlternatives(
                      review.alternatives!.product_id,
                      query.slice(0, 200),
                    );
                  }
                }}
              >
                <Label htmlFor="alternative-query">
                  Search for more products
                </Label>
                <Input
                  id="alternative-query"
                  name="query"
                  type="search"
                  maxLength={200}
                  defaultValue={review.alternatives.query}
                />
                <Button
                  iconOnly
                  aria-label="Search"
                  title="Search"
                  type="submit"
                  disabled={editsBlocked}
                >
                  <Search aria-hidden="true" />
                </Button>
              </form>
              <section
                className="alternative-options"
                aria-labelledby="alternative-options-title"
                aria-busy={replacementPendingId !== undefined || undefined}
              >
                <h2 id="alternative-options-title">
                  Alternatives <span>{review.alternatives.views.length}</span>
                </h2>
                {review.alternatives.views.length === 0 ? (
                  <p className="alternatives-empty" role="status">
                    No matches for “{review.alternatives.query}”. Try a
                    different name or brand.
                  </p>
                ) : (
                  <div>
                    {review.alternatives.views.map((view, index) => {
                      const id =
                        view.status === "complete"
                          ? view.product.id
                          : view.product_id;
                      return (
                        <ProductCard
                          key={`${id}:${index}`}
                          view={view}
                          thumbnailSrc={thumbnail(view)}
                          disabled={
                            editsBlocked || replacementPendingId !== undefined
                          }
                          comparison
                          priceDifference={swapPriceDifference(
                            currentSwapItem,
                            view,
                          )}
                          {...(id === undefined ? {} : disclosureProps(id))}
                          onChoice={() => {
                            if (id !== undefined) {
                              replaceAlternative(id);
                            }
                          }}
                        />
                      );
                    })}
                  </div>
                )}
              </section>
            </div>
          </section>
        )}
      {screen.kind === "products" && screen.views.length > 0 && (
        <section className="product-list" aria-label="Product results">
          {screen.views.map((view, index) => (
            <ProductCard
              key={`${view.status === "complete" ? view.product.id : view.product_id}:${index}`}
              view={view}
              thumbnailSrc={thumbnail(view)}
              disabled={busy}
            />
          ))}
        </section>
      )}
      {review && active && !terminalSubmission && operationStatus && (
        <OutcomeSurface tone="warning" title="Draft update in progress">
          <p role="status">
            {operationStatus === "submitting"
              ? "This draft is being added in another card. This card checks for the result automatically."
              : "This draft is being updated in another card. This card checks for the result automatically."}
          </p>
        </OutcomeSurface>
      )}
      {review &&
        active &&
        !terminalSubmission &&
        visibleProductCount > 0 &&
        destination !== "alternatives" && (
          <BasketList
            items={visibleItems}
            renderItem={(item, onDetailsChange) => {
              const alternativeQuery =
                item.view.status === "complete"
                  ? (
                      item.view.product.subcategory ??
                      item.view.product.name ??
                      String(item.product_id)
                    ).slice(0, 200)
                  : String(item.product_id);
              return (
                <ProductCard
                  key={item.product_id}
                  {...(onDetailsChange && { onDetailsChange })}
                  view={item.view}
                  thumbnailSrc={thumbnail(item.view)}
                  {...disclosureProps(item.product_id)}
                  item={{
                    ...item,
                    quantity:
                      pendingQuantities.get(item.product_id) ?? item.quantity,
                  }}
                  disabled={editsBlocked}
                  onQuantity={(quantity) => actions.onQuantity(item, quantity)}
                  onRemove={() => {
                    const index = visibleItems.findIndex(
                      (current) => current.product_id === item.product_id,
                    );
                    const neighbor =
                      visibleItems[index + 1] ?? visibleItems[index - 1];
                    removalFocus.current = {
                      removedId: item.product_id,
                      nextId: neighbor?.product_id,
                    };
                    actions.onRemove(item);
                  }}
                  onOpenAlternatives={(trigger) => {
                    alternativeProductId.current = item.product_id;
                    alternativeOpener.current = trigger;
                    actions.onOpenAlternatives(item, alternativeQuery);
                  }}
                />
              );
            }}
          />
        )}
      {review &&
        terminalSubmission &&
        review.submission?.status === "submitted" && (
          <OutcomeSurface
            tone={
              review.submission.skipped_products?.length ||
              review.submission.cleanup_warning
                ? "warning"
                : "success"
            }
            title={
              review.submission.verified_additions === 0
                ? "No products were added"
                : "Nemlig confirmed the addition"
            }
          >
            <p role="status">
              {review.submission.skipped_products?.length
                ? `${review.submission.verified_additions === 0 ? "No approved products were added" : `${review.submission.verified_additions} approved product additions were verified`}. Unavailable products were skipped: ${review.submission.skipped_products.map(({ name }) => name).join(", ")}. Check the actual Nemlig basket before trying them again.`
                : "Only the prepared products were added. Your real Nemlig basket was verified after the addition."}
            </p>
            {review.submission.cleanup_warning && (
              <p role="status">{review.submission.cleanup_warning}</p>
            )}
            {review.actionNotice && <p role="status">{review.actionNotice}</p>}
            {review.basketMode === "direct-basket" &&
              review.submission.verified_additions !== 0 &&
              !review.actionNotice?.startsWith("Basket save acknowledged") &&
              !review.actionNotice?.startsWith(
                "Basket save may have completed",
              ) && (
                <Button
                  color="secondary"
                  disabled={busy}
                  onClick={actions.onSaveCurrentBasketAsShoppingList}
                >
                  Save current basket as shopping list
                </Button>
              )}
            <Button
              color="secondary"
              disabled={busy}
              onClick={actions.onContinueSubmitted}
            >
              {review.submissionAttempted
                ? "Choose saved shopping lists"
                : "Continue shopping"}
            </Button>
          </OutcomeSurface>
        )}
      {review && terminalSubmission && uncertainSubmission && (
        <OutcomeSurface
          tone="warning"
          title={
            model.knownNoWrite
              ? "Addition stopped before sending"
              : review.submissionAttempted
                ? "A previous addition needs checking"
                : "We could not verify the addition"
          }
        >
          {message && !busy && <p role="status">{message}</p>}
          <p role="status">
            {model.knownNoWrite
              ? "The known result is that no product was sent. This submission remains fenced and cannot be retried; inspect the basket before continuing."
              : review.submissionAttempted
                ? "A prior addition may have reached Nemlig. Inspect the actual basket before continuing; this submission cannot be repeated."
                : "Inspect the actual Nemlig basket before making another request. Nemlig Assistant will not retry automatically."}
          </p>
          <Button
            color="secondary"
            disabled={busy}
            onClick={actions.onInspectBasket}
          >
            Inspect Nemlig basket in conversation
          </Button>
        </OutcomeSurface>
      )}
      {review && terminalSubmission && partialSubmission && (
        <OutcomeSurface tone="warning" title="Some additions were confirmed">
          <p role="status">
            {review.submission?.verified_additions === 1
              ? "One product was confirmed in your Nemlig basket."
              : `${review.submission?.verified_additions ?? "Some"} products were confirmed in your Nemlig basket.`}{" "}
            No later product was sent after the safety check stopped the
            addition.
          </p>
          <p>
            Inspect the actual Nemlig basket before preparing another request.
            Nemlig Assistant will not retry automatically.
          </p>
          <Button
            color="secondary"
            disabled={busy}
            onClick={actions.onInspectBasket}
          >
            Inspect Nemlig basket in conversation
          </Button>
        </OutcomeSurface>
      )}
      {review &&
        active &&
        !terminalSubmission &&
        visibleProductCount > 0 &&
        destination !== "alternatives" && (
          <>
            {pendingQuantities.size > 0 && (
              <p className="status" role="status" aria-live="polite">
                Quantity change pending; waiting for Nemlig to confirm it.
              </p>
            )}
            {review.actionNotice && (
              <p className="status" role="status">
                {review.actionNotice}
              </p>
            )}
            {review.conflictItems && (
              <OutcomeSurface title="Current Nemlig shopping list">
                {review.conflictItems.map((item) => (
                  <p key={item.product_id}>
                    {item.quantity} × {productName(item.view)}
                  </p>
                ))}
                <p>
                  These current rows may differ from the pending changes below.
                </p>
                {review.updateStatus === "partial" && (
                  <Button
                    color="secondary"
                    disabled={busy}
                    onClick={actions.onDiscardPendingUpdate}
                  >
                    Discard pending changes and use current list
                  </Button>
                )}
              </OutcomeSurface>
            )}
            {review.saveProgress && review.saveStatus === "saving" && (
              <p className="status" role="status" aria-live="polite">
                {review.basketMode === "direct-basket"
                  ? "Saving the entire current basket as a shopping list…"
                  : `Creating list: ${review.saveProgress.completed} of ${review.saveProgress.total} products.`}
              </p>
            )}
            {review.saveStatus === "partial" &&
              review.shoppingListId !== undefined &&
              review.saveProgress &&
              review.saveProgress.completed > 0 && (
                <>
                  <p className="status">
                    Nemlig confirmed only the products shown below. Other
                    selected products are not in this list.
                  </p>
                  <Button
                    color="secondary"
                    block
                    disabled={busy}
                    onClick={() =>
                      actions.onSelectBasket(String(review.shoppingListId))
                    }
                  >
                    Review products currently in the list
                  </Button>
                </>
              )}
            <ActionFooter
              sticky={directDraft && review.submission?.status !== "prepared"}
            >
              {review.submission?.status !== "prepared" && (
                <Button
                  color="primary"
                  block
                  disabled={
                    !canSubmitList ||
                    review.shoppingListDirty === true ||
                    review.updateStatus !== undefined ||
                    editsBlocked ||
                    hasUnreadyItem ||
                    (directDraft && !draftSummary?.units)
                  }
                  aria-label={
                    draftSummary && !submitting
                      ? `${draftSummary.action} · ${draftSummary.estimate}`
                      : undefined
                  }
                  onClick={actions.onSubmit}
                >
                  {submitting ? (
                    <>
                      <LoaderCircle
                        className="progress-spinner"
                        size={18}
                        aria-hidden="true"
                      />
                      Adding to Nemlig basket…
                    </>
                  ) : (
                    <>
                      <ShoppingBasket aria-hidden="true" size={18} />
                      {draftSummary ? (
                        <>
                          <span className="draft-submit-label">
                            {draftSummary.action}
                          </span>
                          <span className="draft-submit-price">
                            <span className="visually-hidden"> · </span>
                            {draftSummary.estimate}
                          </span>
                        </>
                      ) : (
                        "Add to Nemlig basket"
                      )}
                    </>
                  )}
                </Button>
              )}
              {!directDraft && review.shoppingListId === undefined && (
                <p className="status" role="status">
                  Choose products in conversation to add to this temporary
                  basket draft.
                </p>
              )}
              {hasUnreadyItem && review.submission?.status !== "prepared" && (
                <p className="status" role="status">
                  Resolve products with missing details before submitting.
                </p>
              )}
              {hasUnavailableItem &&
                !hasUnreadyItem &&
                review.submission?.status !== "prepared" && (
                  <p className="status" role="status">
                    Products Nemlig confirms are unavailable will be skipped.
                  </p>
                )}
              {review.submission?.status === "prepared" && (
                <OutcomeSurface title="Ready to add to Nemlig basket">
                  {review.submission.review.lines?.map((line) => (
                    <p key={line.product_id}>
                      {line.quantity} ×{" "}
                      {line.name ?? `Product ${line.product_id}`} ·{" "}
                      {money(line.item_price)} each · {money(line.line_total)}
                    </p>
                  ))}
                  {review.submission.review.skipped_products?.length ? (
                    <p role="status">
                      Currently unavailable and excluded:{" "}
                      {review.submission.review.skipped_products
                        .map(({ name }) => name)
                        .join(", ")}
                      .
                    </p>
                  ) : null}
                  <p>
                    Estimated product total:{" "}
                    {money(review.submission.review.expected_products_price)}
                  </p>
                  <p>
                    Prices may change. Check the actual Nemlig basket afterward.
                  </p>
                  {submitBlocked ? (
                    <p>
                      {submitting
                        ? "Adding the reviewed products to your Nemlig basket…"
                        : "Inspect the actual Nemlig basket in conversation before preparing another change."}
                    </p>
                  ) : (
                    <Button
                      color="primary"
                      disabled={busy || operationStatus !== undefined}
                      onClick={actions.onConfirmSubmit}
                    >
                      Submit {preparedProductCount}{" "}
                      {preparedProductCount === 1 ? "product" : "products"} to
                      Nemlig basket
                    </Button>
                  )}
                </OutcomeSurface>
              )}
              {message &&
                !busy &&
                review.submission?.status !== "uncertain" &&
                review.submission?.status !== "partial" && (
                  <p className="status" role="status">
                    {message}
                  </p>
                )}
            </ActionFooter>
          </>
        )}
      {review && active && !terminalSubmission && review.items.length === 0 && (
        <ShoppingListStarters onChoose={actions.onSendFollowUp} />
      )}
      {screen.kind === "empty" && (
        <ShoppingListStarters
          message={screen.message}
          onChoose={actions.onSendFollowUp}
        />
      )}
      {screen.kind === "replayed" && (
        <OutcomeSurface tone="success" title="Previous submission completed">
          <p role="status">
            Previous submission completed; nothing was added again.
          </p>
          <p>
            Unavailable products may have been skipped. Inspect the current
            Nemlig basket for its contents.
          </p>
        </OutcomeSurface>
      )}
      {screen.kind === "products" && screen.views.length === 0 && (
        <div className="empty" role="status">
          {basket ? "Your Nemlig basket is empty." : "No products found."}
        </div>
      )}
      {productPayload?.unenriched_count ? (
        <p className="status">
          {productPayload.unenriched_count} basket lines do not have current
          product details.
        </p>
      ) : null}
      {message &&
        screen.kind !== "error" &&
        !(screen.kind === "review" && !active) &&
        destination !== "ready" && (
          <p className="status" role="status">
            {message}
          </p>
        )}
      <Dialog.Root
        open={submitErrorOpen}
        onOpenChange={(open) => {
          if (!open) {
            actions.onDismissSubmitError();
          }
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="product-overlay-backdrop" />
          <Dialog.Content
            className="submission-recovery-dialog"
            aria-describedby="submission-recovery-description"
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              (
                document.getElementById("title") ??
                document.querySelector<HTMLElement>(".viewer")
              )?.focus({ preventScroll: true });
            }}
          >
            <Dialog.Title>
              {recoveryOperation === "update" || recoveryOperation === "list"
                ? directDraft && recoveryOperation === "update"
                  ? "Temporary draft needs review"
                  : "Shopping list change needs review"
                : knownNoWrite
                  ? "Submission was not sent"
                  : "Check your Nemlig basket"}
            </Dialog.Title>
            <Dialog.Description id="submission-recovery-description">
              {message ||
                (recoveryOperation === "update"
                  ? "Refresh this exact list before continuing. Do not replay an update whose result is uncertain."
                  : recoveryOperation === "list"
                    ? "Nemlig did not confirm which selected products were saved. Keep this selection for review; refresh or choose a list explicitly before continuing."
                    : knownNoWrite
                      ? "No basket write was sent. Review the current list before submitting again."
                      : "Nemlig did not confirm the basket addition. Do not submit this list again until you inspect the actual basket.")}
            </Dialog.Description>
            {recoveryOperation === "update" && recreateOffer}
            <div className="submission-recovery-actions">
              {recoveryOperation === "update" ||
              recoveryOperation === "list" ? (
                <>
                  {!(directDraft && recoveryOperation === "update") && (
                    <Button
                      color="primary"
                      disabled={busy}
                      onClick={() => {
                        actions.onDismissSubmitError();
                        actions.onRefresh();
                      }}
                    >
                      Refresh shopping list
                    </Button>
                  )}
                  <Button
                    color="secondary"
                    disabled={busy}
                    onClick={() => {
                      actions.onDismissSubmitError();
                      actions.onOpenPicker();
                    }}
                  >
                    {directDraft && recoveryOperation === "update"
                      ? "Browse saved lists"
                      : "Choose another shopping list"}
                  </Button>
                  {recoveryOperation === "update" &&
                    (review?.updateStatus === "partial" ||
                      review?.updateStatus === "uncertain") && (
                      <Button
                        color="secondary"
                        disabled={busy}
                        onClick={() => {
                          actions.onDismissSubmitError();
                          actions.onDiscardPendingUpdate();
                        }}
                      >
                        Discard pending changes and use current list
                      </Button>
                    )}
                  {recoveryOperation === "update" &&
                    review?.saveStatus === "partial" &&
                    review.updateStatus === undefined && (
                      <Button
                        color="secondary"
                        disabled={busy}
                        onClick={actions.onUseConfirmedProducts}
                      >
                        Use confirmed products
                      </Button>
                    )}
                </>
              ) : knownNoWrite ? (
                <Button
                  color="primary"
                  disabled={busy}
                  onClick={() => {
                    actions.onDismissSubmitError();
                    actions.onRefresh();
                  }}
                >
                  Review shopping list
                </Button>
              ) : (
                <Button
                  color="primary"
                  disabled={busy}
                  onClick={() => {
                    actions.onDismissSubmitError();
                    actions.onInspectBasket();
                  }}
                >
                  Inspect Nemlig basket in conversation
                </Button>
              )}
              <Dialog.Close asChild>
                <Button color="secondary">Close</Button>
              </Dialog.Close>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </ViewerShell>
  );
}
