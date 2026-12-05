import assert from "node:assert/strict";
import test from "node:test";
import {
  LONG_OPERATION_TIMEOUT_MS,
  basketInspectionMessage,
  directDraftFailureMessage,
  isBasketId,
  isKnownNoWriteFailure,
  progressMessage,
  readPayload,
  recoveredDraftTarget,
  restoredDraftScreen,
  reconcileReviewState,
  reviewSubmissionBlockTransition,
  submitFailureCopy,
  viewerToolCallOptions,
} from "./product-viewer.js";
import type { Review } from "./viewer-page.js";

const draftReview = (): Review => ({
  basketMode: "direct-basket",
  draftId: "12345678-1234-4234-8234-123456789abc",
  reviewContextId: "12345678-1234-4234-8234-123456789def",
  draftExpiresAt: 1_800_000_000_000,
  destination: "ready",
  items: [
    {
      product_id: 7,
      quantity: 2,
      state: "ready",
      view: {
        context: "review",
        status: "complete",
        product: {
          id: 7,
          name: "Milk",
          price: 12.5,
          unit_price: 12.5,
          unit: "1 L",
          unit_size: "1 L",
          currency: "DKK",
          brand: undefined,
          available: true,
          is_organic: false,
          is_frozen: false,
          is_on_discount: false,
          image_url: undefined,
          labels: [],
          tags: [],
        },
      },
    },
  ],
});

test("uncertain draft inspection requests its exact durable operation without replay", () => {
  const review = draftReview();
  const message = basketInspectionMessage(review);
  assert.match(message, /show_my_basket/u);
  assert.ok(message.includes(`draft_id: "${review.draftId}"`));
  assert.match(message, /baseline.*approved.*delta/iu);
  assert.match(message, /existing products.*do not.*prove/iu);
  assert.match(message, /Do not retry or add anything/u);
  assert.ok(!message.includes(review.reviewContextId!));
});

test("inspection without a draft handle requests an honest generic basket read", () => {
  for (const review of [
    undefined,
    { basketMode: "direct-basket" as const },
    { basketMode: "native-list" as const, draftId: draftReview().draftId },
  ]) {
    const message = basketInspectionMessage(review);
    assert.match(message, /show_my_basket/u);
    assert.doesNotMatch(message, /draft_id|12345678/u);
    assert.match(message, /cannot verify.*addition/iu);
    assert.match(message, /Do not retry or add anything/u);
  }
});

test("submission recovery preserves only fixed bulk diagnostics and finite metadata", () => {
  const messages = [
    "Bulk basket write outcome is unconfirmed; inspect the basket and do not retry.",
    "Bulk basket write was sent, but readback is unconfirmed; inspect the basket and do not retry.",
    "Bulk basket readback did not confirm the exact additive quantities; inspect the basket and do not retry.",
    "Basket readback is ambiguous; inspect the basket and do not retry.",
    "A previous basket line was not preserved; inspect the basket and do not retry.",
  ];
  for (const message of messages) {
    assert.equal(submitFailureCopy(message), message);
    const diagnostic = `${message} Diagnostic: readback/http; HTTP 503.`;
    assert.equal(submitFailureCopy(diagnostic), diagnostic);
    assert.equal(
      submitFailureCopy(
        `Error code: INVALID_ARGUMENT; Error calling MCP tool: ${diagnostic}`,
      ),
      diagnostic,
    );
    assert.equal(
      submitFailureCopy(`${diagnostic} token=private-value`),
      undefined,
    );
  }
  for (const category of [
    "network",
    "timeout",
    "cancelled",
    "invalid_response",
    "readback_mismatch",
  ]) {
    const diagnostic = `${messages[0]} Diagnostic: dispatch/${category}.`;
    assert.equal(submitFailureCopy(diagnostic), diagnostic);
  }
  for (const unsafe of [
    "Network failure token=private-value",
    "Bulk basket failed token=private-value",
    `${messages[0]} token=private-value`,
    `${messages[0]} Diagnostic: dispatch/private-value.`,
    `${messages[0]} Diagnostic: readback/http; HTTP 999.`,
    `${messages[0]} Diagnostic: readback/http; HTTP 503. token=private-value`,
  ]) {
    assert.equal(submitFailureCopy(unsafe), undefined);
  }
});

test("viewer decodes the current shared review contract without losing draft expiry", () => {
  const review = draftReview();
  assert.deepEqual(readPayload({ structuredContent: { review } }), {
    kind: "review",
    review,
    active: true,
  });
});

test("an empty direct draft stays in its editor instead of opening saved-list picker", () => {
  const review = { ...draftReview(), items: [] };
  assert.deepEqual(readPayload({ structuredContent: { review } }), {
    kind: "review",
    review,
    active: true,
  });
});

test("viewer recognizes a verified result-only replay receipt", () => {
  assert.deepEqual(
    readPayload({
      result: {
        status: "completed",
        operation: "additions",
        replayed: true,
        basket: { items: [] },
      },
    }),
    {
      kind: "replayed",
      result: {
        status: "completed",
        operation: "additions",
        replayed: true,
        basket: { items: [] },
      },
    },
  );
});

test("viewer rejects corrupt review data and keeps cached optional fields compatible", () => {
  const review = draftReview();
  assert.equal(
    readPayload({
      review: { ...review, items: [{ ...review.items[0], quantity: 0 }] },
    }),
    undefined,
  );
  assert.equal(
    readPayload({
      review: {
        ...review,
        submission: {
          submission_id: "12345678-1234-4234-8234-123456789abc",
          status: "submitted",
          expires_at: "2026-10-17T00:00:00Z",
          review: { lines: [{ product_id: 7, quantity: -1 }] },
        },
      },
    }),
    undefined,
  );
  assert.equal(
    readPayload({ review: { ...review, draftId: undefined } }),
    undefined,
  );
  const cached = {
    ...review,
    alternatives: { product_id: 7, query: "milk", views: [] },
    submission: {
      submission_id: "12345678-1234-4234-8234-123456789abc",
      status: "submitted",
      review: {},
    },
  };
  assert.equal(readPayload({ review: cached })?.kind, "review");
});

test("submission transition preserves a pending local fence until the correlated result", () => {
  const draft = draftReview();
  assert.equal(reviewSubmissionBlockTransition(undefined, draft, false), false);
  assert.equal(reviewSubmissionBlockTransition(draft, draft, true), undefined);
  const uncertain = {
    ...draft,
    submission: {
      submission_id: "12345678-1234-4234-8234-123456789abc",
      status: "uncertain" as const,
      review: {},
    },
  };
  assert.equal(reviewSubmissionBlockTransition(draft, uncertain, true), true);
  assert.equal(
    reviewSubmissionBlockTransition(
      uncertain,
      { ...uncertain, submissionAttempted: true },
      true,
    ),
    true,
  );
  assert.equal(
    reviewSubmissionBlockTransition(
      uncertain,
      {
        ...uncertain,
        submission: { ...uncertain.submission, status: "submitted" },
      },
      true,
    ),
    false,
  );
});

test("review transition preserves partial list evidence until explicitly acknowledged", () => {
  const partial: Review = {
    ...draftReview(),
    basketMode: "native-list",
    draftId: undefined,
    shoppingListId: 77,
    saveStatus: "partial",
    saveProgress: { completed: 1, total: 2 },
    actionNotice: "One line was not confirmed",
  };
  const next: Review = {
    ...partial,
    saveStatus: "saved",
    saveProgress: undefined,
    actionNotice: undefined,
  };
  const input = {
    previousVisible: partial,
    previousConfirmed: partial,
    next,
    current: true,
  };
  const protectedState = reconcileReviewState({
    ...input,
    acknowledgePartialList: false,
  });
  assert.equal(protectedState.sameReview, true);
  assert.equal(protectedState.state.review.saveStatus, "partial");
  assert.deepEqual(protectedState.state.review.saveProgress, {
    completed: 1,
    total: 2,
  });
  assert.equal(protectedState.state.review.actionNotice, partial.actionNotice);
  assert.equal(
    reconcileReviewState({ ...input, acknowledgePartialList: true }).state
      .review.saveStatus,
    "saved",
  );
});

test("review transition separates a new draft from an older submission", () => {
  const submitted: Review = {
    ...draftReview(),
    submission: {
      submission_id: "12345678-1234-4234-8234-123456789abc",
      status: "submitted",
      review: {},
    },
  };
  assert.equal(
    reconcileReviewState({
      previousVisible: submitted,
      previousConfirmed: submitted,
      next: submitted,
      current: true,
      acknowledgePartialList: false,
    }).preserveContinuation,
    true,
  );
  const next = {
    ...draftReview(),
    draftId: "22345678-1234-4234-8234-123456789abc",
  };
  const result = reconcileReviewState({
    previousVisible: submitted,
    previousConfirmed: submitted,
    next,
    current: true,
    acknowledgePartialList: false,
  });
  assert.equal(result.sameReview, false);
  assert.equal(result.submitBlocked, false);
  assert.equal(result.preserveContinuation, false);
  assert.equal(result.state.active, true);
  assert.equal(result.state.review, next);
});

test("viewer actions allow long native-list work and retain cancellation", () => {
  const controller = new AbortController();
  const options = viewerToolCallOptions(controller.signal);

  assert.deepEqual(options, {
    signal: controller.signal,
    timeout: LONG_OPERATION_TIMEOUT_MS,
    maxTotalTimeout: LONG_OPERATION_TIMEOUT_MS,
  });
  assert.equal(options.timeout, 660_000);
});

test("viewer progress describes temporary drafts and separate provider actions", () => {
  assert.equal(
    progressMessage("start_product_review", {
      items: [{ product_id: 7, quantity: 2 }],
    }),
    "Preparing a temporary basket draft…",
  );
  assert.equal(
    progressMessage("update_product_review_conversation", {
      action: { kind: "quantity", product_id: 7, quantity: 3 },
    }),
    "Updating your temporary basket draft…",
  );
  assert.equal(
    progressMessage("submit_product_review_conversation", {}),
    "Adding the reviewed products to your Nemlig basket…",
  );
  assert.equal(
    progressMessage("save_basket_as_shopping_list", {}),
    "Saving the entire current Nemlig basket as a shopping list…",
  );
});

test("only an explicit pre-dispatch result is classified as a known no-write", () => {
  assert.equal(
    isKnownNoWriteFailure(
      "The basket changed before an addition; no provider write was sent.",
    ),
    true,
  );
  assert.equal(isKnownNoWriteFailure("No transfer was sent."), true);
  assert.equal(
    isKnownNoWriteFailure(
      "Operation recovery storage is full. No Nemlig write was sent for this attempt; inspect any earlier uncertain operation before retrying.",
    ),
    false,
  );
  assert.equal(
    isKnownNoWriteFailure(
      "The update could not be recorded safely. No products were changed in Nemlig; refresh this list before continuing.",
    ),
    false,
  );
  assert.equal(
    isKnownNoWriteFailure(
      "Could not record this save safely. No Nemlig shopping list was created or changed.",
    ),
    false,
  );
  assert.equal(
    isKnownNoWriteFailure(
      "Cannot confirm whether the update did not reach Nemlig.",
    ),
    false,
  );
  assert.equal(
    isKnownNoWriteFailure(
      "A previous basket transfer may have completed. Inspect the actual basket; this transfer will not be retried.",
    ),
    false,
  );
  assert.equal(
    isKnownNoWriteFailure(
      "Nemlig returned HTTP 503 for the shopping-list transfer. Inspect the basket; do not retry.",
    ),
    false,
  );
  assert.equal(
    isKnownNoWriteFailure(
      "Nemlig responded to the transfer, but basket readback did not confirm the full addition.",
    ),
    false,
  );
});

test("review target validation accepts native list IDs and legacy basket UUIDs", () => {
  assert.equal(isBasketId("44"), true);
  assert.equal(isBasketId("00000000-0000-4000-8000-000000000001"), true);
  assert.equal(isBasketId("0"), false);
  assert.equal(isBasketId("not-a-list"), false);
});

test("draft recovery explains that exact refresh cannot restore an expired draft", () => {
  for (const detail of [
    "Unsaved draft expired.",
    "Draft unavailable",
    "Draft changed",
    "Network timeout",
  ]) {
    const message = directDraftFailureMessage(
      new Error(detail + " token=private"),
    );
    assert.match(message, /The card checks this exact draft automatically/u);
    assert.match(message, /last confirmed products remain visible/u);
    assert.match(message, /It will not repeat your change/u);
    assert.doesNotMatch(
      message,
      /private|Refresh this exact draft before continuing/u,
    );
  }
});

test("recovery accepts only new handles for the exact unsubmitted products", () => {
  const prior = draftReview();
  const source = {
    draftId: prior.draftId!,
    reviewContextId: prior.reviewContextId!,
  };
  const fresh = {
    draftId: "44000000-0000-4000-8000-000000000001",
    reviewContextId: "44000000-0000-4000-8000-000000000002",
  };
  const result = (review: Review) =>
    recoveredDraftTarget(
      { kind: "review", active: true, review },
      source,
      prior,
    );
  assert.deepEqual(result({ ...prior, ...fresh }), fresh);
  assert.equal(result({ ...prior, draftId: fresh.draftId }), undefined);
  assert.equal(result({ ...prior, ...fresh, items: [] }), undefined);
  assert.equal(
    result({
      ...prior,
      ...fresh,
      items: prior.items.map((item) => ({
        ...item,
        quantity: item.quantity + 1,
      })),
    }),
    undefined,
  );
  assert.equal(
    result({ ...prior, ...fresh, submissionAttempted: true }),
    undefined,
  );
});

test("widget state binds only the original card and restores a read-only target until confirmed", () => {
  const prior = draftReview();
  const source = {
    draftId: prior.draftId!,
    reviewContextId: prior.reviewContextId!,
  };
  const current = {
    draftId: "44000000-0000-4000-8000-000000000001",
    reviewContextId: "44000000-0000-4000-8000-000000000002",
  };
  const restore = (review: Review) =>
    restoredDraftScreen(
      { kind: "review", active: true, review },
      { nemligDraftRecovery: { source, current } },
    );
  assert.deepEqual(restore(prior), {
    kind: "review",
    active: false,
    review: {
      basketMode: "direct-basket",
      destination: "ready",
      ...current,
      items: [],
    },
  });
  assert.equal(
    restore({ ...prior, reviewContextId: current.reviewContextId }),
    undefined,
  );
  assert.equal(restore({ ...prior, submissionAttempted: true }), undefined);
});
