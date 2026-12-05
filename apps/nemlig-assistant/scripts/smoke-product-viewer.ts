import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type FrameLocator, type Page } from "playwright";
import { readProductViewerArtifact } from "../src/product-viewer.js";
import { verifyDirectDraftJourney } from "./smoke-direct-draft-journey.js";
import { verifyCardDiagnostics } from "./smoke-card-diagnostics.js";
import type { ProductReviewSnapshot } from "../src/product-review.js";
import { readLocalViewerGeneration } from "./viewer-generation.js";
import {
  closeViewerSmokeServer,
  installViewerAssetFixture,
} from "./viewer-asset-fixture.js";
import { VIEWER_MANIFEST_PATH } from "../src/viewer-assets.js";

declare global {
  interface Window {
    reportedViewerHeight?: number;
    calls: Array<{
      name: string;
      args: {
        action?: {
          kind?: string;
          product_id?: number;
          replacement_id?: number;
          quantity?: number;
          query?: string;
          product_ids?: number[];
        };
        shopping_list_id?: number;
        draft_id?: string;
        review_context_id?: string;
        creation_id?: string;
        submission_id?: string;
        reviewed_list?: {
          name: string;
          items: Array<{ product_id: number; quantity: number }>;
        };
      };
    }>;
    messages: string[];
    rejectRecovery?: boolean;
    storedCardState?: Record<string, unknown>;
    hostErrors: string[];
    providerWrites: number;
    failNext: boolean;
    failNoWriteNext: boolean;
    failGenericNext: boolean;
    nextReviewResponse?:
      | "tool"
      | "malformed"
      | "mismatched"
      | "unavailable"
      | "products"
      | "partial"
      | "uncertain";
    failMessageNext?: string;
    rejectRecoveryReads?: boolean;
    deferNextShow?: boolean;
    deferGenericNext: boolean;
    holdQuantityResponse?: boolean;
    releaseQuantityResponse?: () => void;
    deferSubmitNext: boolean;
    resolveDeferredSubmit: () => void;
    resolveDeferredShow: () => void;
    submissionAttempts: number;
    markNativeListDirty: boolean;
    getBasketState: () => { selected?: string; ids: string[] };
    sendPassive: () => void;
    sendPassivePicker: () => void;
    cancelPendingTool: () => void;
    rejectDeferredGeneric: () => void;
    getReview: () => ProductReviewSnapshot;
    getSimulatedBasket: () => Array<{ product_id: number; quantity: number }>;
  }
}

async function openBasket(
  page: Page,
  frame: FrameLocator,
  basketId: string,
  basketName: string,
  message: string,
) {
  await frame
    .getByRole("button", { name: `Open shopping list ${basketName}` })
    .click();
  await frame.getByRole("heading", { name: basketName, exact: true }).waitFor();
  assert.equal(
    await page.evaluate(() => window.calls.at(-1)?.args.shopping_list_id),
    Number(basketId),
    message,
  );
}

const html = readProductViewerArtifact().html;
const viewerGeneration = await readLocalViewerGeneration(
  fileURLToPath(new URL("../dist/ui-static/", import.meta.url)),
);
const screenshotDirectory = process.env.NEMLIG_UI_SCREENSHOT_DIR;
const longOatsName =
  "Synthetic oats with an intentionally long product name that must wrap safely";
const fixtureView = (id: number, name: string) => ({
  context: "review",
  status: "complete",
  product: {
    id,
    name,
    price: 12,
    unit_price: 24,
    unit: "kr/kg",
    unit_size: "500 g",
    currency: "DKK",
    brand: "Fixture",
    available: true,
    is_organic: true,
    is_frozen: false,
    is_on_discount: true,
    image_url: "https://example.invalid/image.png",
    image_urls: [] as string[],
    description: "Synthetic detail.",
    declaration: "Synthetic declaration.",
    details: [{ key: "Origin", value: "Fixture" }],
    labels: [],
    tags: ["organic"],
  },
  review: { kind: "review", quantity: 1, approved: false },
});
const initialReview = {
  shoppingListId: 44,
  shoppingListName: "Synthetic saved list",
  reviewContextId: "12345678-1234-4234-8234-123456789def",
  saveStatus: "saved",
  submissionAttempted: false,
  destination: "ready",
  items: [1, 2, 3, 4, 5].map((id) => ({
    product_id: id,
    quantity: 1,
    state: "ready",
    view: fixtureView(id, id === 1 ? "Synthetic milk" : longOatsName),
  })),
};
const fixtureJson = JSON.stringify(initialReview);
const directFixture = {
  ...initialReview,
  basketMode: "direct-basket",
  draftId: "12345678-1234-4234-8234-123456789abc",
  shoppingListId: undefined,
  shoppingListName: undefined,
  saveStatus: undefined,
};
const directFixtureJson = JSON.stringify(directFixture);
const nativeFixtureJson = fixtureJson;
// Only these products have matching local images in the repository.
const draftPhotoFiles = new Map([
  ["Organic dairy milk", "storybook-dairy-milk.png"],
  ["Organic lasagne sheets", "storybook-lasagne-sheets.png"],
  ["Organic oat drink", "storybook-oat-milk.png"],
]);
const photoFixtureOrigin = "https://product-images.nemlig.io/";
const decisionReview = {
  ...directFixture,
  items: [
    "Salmon",
    "Organic lasagne sheets",
    "Lemon",
    "Broccoli",
    "Carrots",
    "Butter",
    "Potatoes",
    "Tomatoes",
    "Onions",
    "Spinach",
    "Oats",
    "Organic dairy milk",
  ].map((name, index) => {
    const id = 100 + index;
    const view = fixtureView(id, name);
    view.product.brand = "";
    view.product.unit_size =
      name === "Organic dairy milk" ? "1 litre" : "500 g";
    view.product.unit = name === "Organic dairy milk" ? "kr/l" : "kr/kg";
    view.product.price = name === "Salmon" ? 87.9 : 12;
    view.product.unit_price =
      name === "Organic dairy milk"
        ? view.product.price
        : view.product.price * 2;
    view.product.available = name !== "Organic dairy milk";
    view.product.is_on_discount = false;
    view.product.is_organic = false;
    view.product.tags = [];
    return { product_id: id, quantity: 1, state: "ready", view };
  }),
};
const milkAlternatives = [
  fixtureView(200, "Organic oat drink"),
  fixtureView(201, "Semi-skimmed milk"),
];
for (const alternative of milkAlternatives) {
  alternative.product.brand = "";
  alternative.product.is_on_discount = false;
  alternative.product.is_organic = alternative.product.id === 200;
  alternative.product.unit_size = "1 litre";
  alternative.product.price = alternative.product.id === 200 ? 13.95 : 11.5;
  alternative.product.unit_price = alternative.product.price;
  alternative.product.unit = "kr/l";
}
for (const view of [
  ...decisionReview.items.map((item) => item.view),
  ...milkAlternatives,
]) {
  const file = draftPhotoFiles.get(view.product.name);
  if (file) {
    view.product.image_url = photoFixtureOrigin + file;
    if (view.product.name === "Organic dairy milk") {
      view.product.description = "Synthetic detail. ".repeat(100).trimEnd();
      view.product.image_urls = [
        view.product.image_url,
        view.product.image_url + "?angle=2",
      ];
    }
  }
}
const partialFixtureJson = JSON.stringify({
  ...initialReview,
  shoppingListId: 46,
  shoppingListName: "Synthetic partial creation",
  items: initialReview.items.slice(0, 2),
  saveStatus: "partial",
  actionNotice:
    "Only 2 of 3 selected products were confirmed in this Nemlig list. Review the confirmed rows before continuing.",
  saveProgress: { completed: 2, total: 3 },
});
const unknownCreationFixtureJson = JSON.stringify({
  ...initialReview,
  shoppingListId: undefined,
  reviewContextId: undefined,
  shoppingListName: undefined,
  saveStatus: "uncertain",
  items: initialReview.items.slice(0, 3),
  actionNotice:
    "Nemlig may have created this selection, but no list ID was confirmed. Keep these rows and inspect your lists before starting again.",
});
const longFixtureJson = JSON.stringify({
  ...initialReview,
  items: Array.from({ length: 12 }, (_, index) => {
    const id = index + 1;
    return {
      product_id: id,
      quantity: 1,
      state: "ready",
      view: fixtureView(id, `Synthetic product ${id}`),
    };
  }),
});
const basketIds = ["44", "45"];
const parentDocument = (
  reviewJson: string,
  mode:
    | "normal"
    | "picker"
    | "idless"
    | "restored"
    | "unavailable"
    | "reconnect"
    | "delayed"
    | "partial-create" = "normal",
  alternatives = [fixtureView(6, "Synthetic alternative")],
) => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>synthetic MCP host</title>
<style>body{margin:0}</style><iframe title="viewer" src="/resource" style="display:block;width:100%;height:100vh;border:0"></iframe>
<script>
window.calls=[]; window.messages=[]; window.providerWrites=0; window.hostErrors=[]; window.submissionAttempts=0; window.failNext=false; window.failNoWriteNext=false; window.failGenericNext=false; window.failMessageNext=undefined; window.deferGenericNext=false;
const mode=${JSON.stringify(mode)}; const basketIds=${JSON.stringify(basketIds)}; let selectedBasketId; let delayedShowPending=mode==='delayed'; let unavailableShowPending=mode==='unavailable';
const hostSnapshot=JSON.parse(${JSON.stringify(reviewJson)}); let review=JSON.parse(JSON.stringify(hostSnapshot)); if(mode==='restored') review={...review,shoppingListId:Number(basketIds[0]),shoppingListName:'Synthetic saved list',reviewContextId:'12345678-1234-4234-8234-123456789def',saveStatus:'saved'}; if(mode==='partial-create') review={...review,saveStatus:'saved',actionNotice:undefined,saveProgress:undefined}; if(mode==='idless'){delete review.shoppingListId;delete review.reviewContextId;delete review.revision;delete review.submissionAttempted}
const inventoryIds=mode==='partial-create'?[...basketIds,'46']:basketIds; const inventory=inventoryIds.map((id,index)=>({id:Number(id),name:'Synthetic saved list '+(index+1),productCount:index+2}));
const alternativeViews=${JSON.stringify(alternatives)};
const frame=document.querySelector('iframe');
const post=(event,message)=>event.source.postMessage(message,location.origin);
const result=(review)=>({structuredContent:{review,...(mode==='normal'?{}:{shoppingLists:inventory,selectedShoppingListId:selectedBasketId?Number(selectedBasketId):null})}});
const payload=(data)=>({structuredContent:data});
const apply=(action,args)=>{
 if(action.kind==='list') return payload({shoppingLists:inventory,selectedShoppingListId:null,selectionRequired:true});
 if(action.kind==='select'){selectedBasketId=String(args.shopping_list_id);if(Number(selectedBasketId)!==Number(review.shoppingListId))review={...review,items:[{product_id:8,quantity:1,state:'ready',view:${JSON.stringify(fixtureView(8, "Foreign list product"))}}]};review={...review,shoppingListId:Number(selectedBasketId),shoppingListName:inventory.find(list=>String(list.id)===selectedBasketId)?.name,reviewContextId:'12345678-1234-4234-8234-123456789def',saveStatus:'saved',saveProgress:undefined};return result(review)}
 if(review.basketMode==='direct-basket' && (args.draft_id!==review.draftId || args.review_context_id!==review.reviewContextId))throw new Error('Synthetic exact-draft mismatch');
 if(action.kind==='show'){if(args.shopping_list_id!==review.shoppingListId)throw new Error('Synthetic exact-list mismatch');return result(review)}
 if(action.kind==='navigate') review.destination=action.destination;
 if(action.kind==='quantity'){review.items.find(item=>item.product_id===action.product_id).quantity=action.quantity;window.providerWrites++}
 if(action.kind==='remove'){review.items=review.items.filter(item=>!action.product_ids.includes(item.product_id));window.providerWrites++}
 if(action.kind==='alternatives'){ review.destination='alternatives'; review.alternatives={product_id:action.product_id,query:action.query,views:alternativeViews}; }
 if(action.kind==='replace'){ const target=review.items.find(item=>item.product_id===action.product_id); target.view=alternativeViews.find(view=>view.product.id===action.replacement_id);if(!target.view)throw Error('Unknown synthetic replacement'); target.product_id=action.replacement_id; target.state='ready'; review.destination='ready'; review.alternatives=undefined; window.providerWrites++ }
 if(action.kind!=='navigate' && action.kind!=='alternatives') delete review.submission;
 return result(review);
};
const simulatedBasket=new Map();window.getSimulatedBasket=()=>Array.from(simulatedBasket,([product_id,quantity])=>({product_id,quantity}));
window.getReview=()=>JSON.parse(JSON.stringify(review)); window.getBasketState=()=>({selected:selectedBasketId,ids:inventory.map(list=>String(list.id))});
window.sendPassive=()=>frame.contentWindow.postMessage({jsonrpc:'2.0',method:'ui/notifications/tool-result',params:result(hostSnapshot)},location.origin);
window.sendPassivePicker=()=>frame.contentWindow.postMessage({jsonrpc:'2.0',method:'ui/notifications/tool-result',params:payload({shoppingLists:inventory,selectedShoppingListId:null,selectionRequired:true})},location.origin);
let deferredSubmit; window.resolveDeferredSubmit=()=>{const complete=deferredSubmit;deferredSubmit=undefined;complete?.()}; let deferredShow; window.resolveDeferredShow=()=>{const complete=deferredShow;deferredShow=undefined;complete?.()};
let deferredGeneric; window.cancelPendingTool=()=>frame.contentWindow.postMessage({jsonrpc:'2.0',method:'ui/notifications/tool-cancelled',params:{reason:'synthetic cancellation'}},location.origin); window.rejectDeferredGeneric=()=>{if(deferredGeneric){const {event,message}=deferredGeneric;deferredGeneric=undefined;post(event,{jsonrpc:'2.0',id:message.id,error:{code:-32000,message:'Temporary synthetic failure'}})}};
window.addEventListener('message',event=>{
 if(event.source!==frame.contentWindow || event.origin!==location.origin) return;
 const message=event.data; if(!message || message.jsonrpc!=='2.0') return;
 if(message.method==='ui/notifications/size-changed') {window.reportedViewerHeight=message.params.height;return;}
 if(message.method==='ui/initialize' && mode==='reconnect' && !document.body.dataset.retryAllowed){document.body.dataset.rejected='true'; return post(event,{jsonrpc:'2.0',id:message.id,error:{code:-32000,message:'Synthetic host offline'}})}
 if(message.method==='ui/initialize') return post(event,{jsonrpc:'2.0',id:message.id,result:{protocolVersion:message.params.protocolVersion,hostInfo:{name:'synthetic-host',version:'1'},hostCapabilities:{},hostContext:{theme:'light',containerDimensions:{height:frame.clientHeight}}}});
 if(message.method==='ui/notifications/initialized'){const initial=mode==='picker'?payload({shoppingLists:inventory,selectionRequired:true}):mode==='idless'?payload({review:hostSnapshot,shoppingLists:inventory,selectionRequired:true}):result(hostSnapshot);return post(event,{jsonrpc:'2.0',method:'ui/notifications/tool-result',params:initial})}
 if(message.method==='ui/message'){const text=message.params.content.map(block=>block.type==='text'?block.text:'').join('');window.messages.push(text);post(event,{jsonrpc:'2.0',id:message.id,result:{}});return}
 if(message.method==='tools/call'){
  const {name,arguments:args}=message.params; window.calls.push({name,args});
  if(name==='update_product_review' && args.action?.kind==='show' && (delayedShowPending || window.deferNextShow)){delayedShowPending=false;window.deferNextShow=false;deferredShow=()=>post(event,{jsonrpc:'2.0',id:message.id,result:result(review)});return}
  if(name==='update_product_review' && args.action?.kind==='show' && unavailableShowPending){unavailableShowPending=false;return post(event,{jsonrpc:'2.0',id:message.id,result:payload({unavailable:true})})}
  if(name==='recover_product_review'){
   if(window.rejectRecovery)return post(event,{jsonrpc:'2.0',id:message.id,error:{code:-32000,message:'Recovery could not be confirmed'}});
   review={...review,draftId:'12345678-1234-4234-8234-123456789bbb',reviewContextId:'12345678-1234-4234-8234-123456789ccc'};
   return post(event,{jsonrpc:'2.0',id:message.id,result:result(review)});
  }
  if(name==='submit_product_review'){
   window.submissionAttempts++;
   if(window.deferSubmitNext){window.deferSubmitNext=false;deferredSubmit=()=>post(event,{jsonrpc:'2.0',id:message.id,result:result({...review,submissionAttempted:true,submission:{submission_id:args.submission_id,status:'submitted',review:{}}})});return}
   if(window.failNoWriteNext){window.failNoWriteNext=false;return post(event,{jsonrpc:'2.0',id:message.id,error:{code:-32000,message:'Could not verify the saved list. No basket write was sent.'}})}
   if(window.failNext){window.failNext=false;review.submission={submission_id:args.submission_id,status:'uncertain',review:{}};return post(event,{jsonrpc:'2.0',id:message.id,error:{code:-32000,message:'Write outcome uncertain'}})}
   for(const item of args.reviewed_list.items)simulatedBasket.set(item.product_id,(simulatedBasket.get(item.product_id)??0)+item.quantity);
   return post(event,{jsonrpc:'2.0',id:message.id,result:result({...review,submissionAttempted:true,submission:{submission_id:args.submission_id,status:'submitted',review:{}}})});
  }
  if(name==='update_product_review' && window.nextReviewResponse && !(window.failMessageNext && window.nextReviewResponse==='tool' && args.action?.kind!=='quantity')){
    const kind=window.nextReviewResponse;
    window.nextReviewResponse=undefined;
    const responses={
      products:payload({views:[]}),
      unavailable:payload({unavailable:true}),
      malformed:payload({unexpected:true}),
      mismatched:result({...review,reviewContextId:'12345678-1234-4234-8234-123456789aaa'}),
      tool:{isError:true,content:[{type:'text',text:window.failMessageNext??'Temporary synthetic failure'}]},
      partial:result({...review,updateStatus:'partial',actionNotice:'Nemlig did not confirm this shopping-list change. Refresh the exact list before editing again.'}),
      uncertain:result({...review,updateStatus:'uncertain',actionNotice:'Nemlig may have applied this shopping-list change. Refresh the exact list before editing again.'}),
    };
    if(kind==='tool') window.failMessageNext=undefined;
    return post(event,{jsonrpc:'2.0',id:message.id,result:responses[kind]});
  }
  if(window.rejectRecoveryReads && args.action?.kind==='show' && !window.failMessageNext){
    return post(event,{jsonrpc:'2.0',id:message.id,result:{isError:true,content:[{type:'text',text:'Temporary draft connection failed'}]}});
  }
  if(name==='update_product_review' && window.failGenericNext){window.failGenericNext=false;if(window.deferGenericNext){window.deferGenericNext=false;deferredGeneric={event,message};return}const failure=window.failMessageNext??'Temporary synthetic failure';window.failMessageNext=undefined;return post(event,{jsonrpc:'2.0',id:message.id,error:{code:-32000,message:failure}})}
  try {
   const response=name==='update_product_review'?apply(args.action,args):result(review);
   const reply=()=>post(event,{jsonrpc:'2.0',id:message.id,result:response});
   if(args.action?.kind==='quantity' && window.holdQuantityResponse){window.holdQuantityResponse=false;window.releaseQuantityResponse=reply;return}
   return reply();
  }
  catch(error){window.hostErrors.push(String(error));return post(event,{jsonrpc:'2.0',id:message.id,error:{code:-32603,message:String(error)}})}
 }
});
</script>`;

const hostDocuments = new Map([
  ["/host", parentDocument(fixtureJson)],
  ["/host-direct", parentDocument(directFixtureJson)],
  ["/host-reconnect", parentDocument(directFixtureJson, "reconnect")],
  [
    "/host-decision-first",
    parentDocument(JSON.stringify(decisionReview), "normal", milkAlternatives),
  ],
  ["/host-native", parentDocument(nativeFixtureJson)],
  ["/host-native-cached", parentDocument(fixtureJson)],
  ["/host-unavailable", parentDocument(fixtureJson, "unavailable")],
  [
    "/host-partial-dirty",
    parentDocument(
      JSON.stringify({
        ...JSON.parse(partialFixtureJson),
        shoppingListDirty: true,
      }),
    ),
  ],
  ["/host-partial", parentDocument(partialFixtureJson)],
  [
    "/host-partial-create",
    parentDocument(partialFixtureJson, "partial-create"),
  ],
  ["/host-unknown-creation", parentDocument(unknownCreationFixtureJson)],
  ["/host-delayed", parentDocument(fixtureJson, "delayed")],
  ["/host-long", parentDocument(longFixtureJson)],
  ["/host-picker", parentDocument(fixtureJson, "picker")],
  ["/host-idless", parentDocument(fixtureJson, "idless")],
  ["/host-restored", parentDocument(fixtureJson, "restored")],
]);
const server = createServer((request, response) => {
  const pathname = new URL(request.url ?? "/", "http://localhost").pathname;
  const hostDocument = hostDocuments.get(pathname);
  if (pathname === "/resource") {
    response
      .writeHead(200, { "Content-Type": "text/html; charset=utf-8" })
      .end(html);
  } else if (hostDocument) {
    response
      .writeHead(200, { "Content-Type": "text/html; charset=utf-8" })
      .end(hostDocument);
  } else {
    response.writeHead(404).end();
  }
});
await new Promise<void>((resolve, reject) => {
  server.once("error", reject);
  server.listen(0, "127.0.0.1", resolve);
});
const address = server.address();
if (!address || typeof address === "string") {
  throw new Error("Could not start synthetic browser host.");
}
const browser = await chromium.launch({ headless: true, channel: "chrome" });
console.log("Synthetic viewer smoke: browser launched");
try {
  // Hold CSS until Chrome requests the module. A sequential loader cannot
  // satisfy this ordering, regardless of machine speed.
  const preloadContext = await browser.newContext();
  let releaseStylesheet!: () => void;
  const stylesheet = new Promise<void>((resolve) => {
    releaseStylesheet = resolve;
  });
  try {
    await installViewerAssetFixture(preloadContext, viewerGeneration);
    const page = await preloadContext.newPage();
    await page.route(
      (url) => url.pathname === viewerGeneration.manifest.css.url,
      async (route) => {
        await stylesheet;
        await route.fallback();
      },
    );
    let moduleRequests = 0;
    page.on("request", (request) => {
      if (
        new URL(request.url()).pathname === viewerGeneration.manifest.js.url
      ) {
        moduleRequests += 1;
      }
    });
    await Promise.all([
      page.waitForRequest(
        (request) =>
          new URL(request.url()).pathname === viewerGeneration.manifest.js.url,
        { timeout: 10_000 },
      ),
      page.goto(`http://127.0.0.1:${address.port}/host`, {
        waitUntil: "commit",
      }),
    ]);
    releaseStylesheet();
    await page
      .frameLocator('iframe[title="viewer"]')
      .locator("#title")
      .waitFor({ timeout: 10_000 });
    assert.equal(moduleRequests, 1, "the module should download once");
  } finally {
    releaseStylesheet();
    await preloadContext.close();
  }
  const verifyLoaderRecovery = async (
    path: string,
    override: { body?: string | Uint8Array; delayMs?: number },
    waitForLateResponse = false,
  ) => {
    const overrides = new Map([[path, override]]);
    const recoveryContext = await browser.newContext();
    await installViewerAssetFixture(
      recoveryContext,
      viewerGeneration,
      overrides,
    );
    const recoveryPage = await recoveryContext.newPage();
    let manifestRequests = 0;
    recoveryPage.on("request", (request) => {
      if (new URL(request.url()).pathname === VIEWER_MANIFEST_PATH) {
        manifestRequests += 1;
      }
    });
    await recoveryPage.goto(`http://127.0.0.1:${address.port}/host`);
    const recoveryFrame = recoveryPage.frameLocator('iframe[title="viewer"]');
    await recoveryFrame.locator("#load-error").waitFor({ state: "visible" });
    if (waitForLateResponse) {
      await recoveryPage.waitForTimeout(1_000);
      assert.equal(
        await recoveryFrame.locator("#root").innerText(),
        "",
        "a timed-out stale bundle mounted after its request completed",
      );
    }
    overrides.delete(path);
    overrides.set(VIEWER_MANIFEST_PATH, { delayMs: 100 });
    await recoveryFrame.getByRole("button", { name: "Try again" }).click();
    await recoveryFrame
      .locator("#retry")
      .evaluate((button: HTMLButtonElement) => button.click());
    await recoveryFrame.locator("#title").waitFor();
    assert.equal(
      manifestRequests,
      2,
      "retry clicks started concurrent load attempts",
    );
    await recoveryContext.close();
  };
  await verifyLoaderRecovery(VIEWER_MANIFEST_PATH, { body: "{" });
  await verifyLoaderRecovery(viewerGeneration.manifest.js.url, {
    body: Buffer.from("corrupt JavaScript asset"),
  });
  await verifyLoaderRecovery(
    viewerGeneration.manifest.js.url,
    { delayMs: 5_500 },
    true,
  );
  console.log(
    "Synthetic viewer smoke: malformed, corrupt, and timed-out bundle recovery passed",
  );

  const context = await browser.newContext({
    viewport: { width: 375, height: 860 },
    colorScheme: "light",
  });
  const viewerOverrides = new Map();
  const externalRequests = await installViewerAssetFixture(
    context,
    viewerGeneration,
    viewerOverrides,
  );
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  page.setDefaultNavigationTimeout(10_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") {
      errors.push(message.text());
    }
  });
  const base = `http://127.0.0.1:${address.port}`;
  const diagnosticsReview = structuredClone(directFixture);
  for (let id = 6; id <= 12; id++) {
    diagnosticsReview.items.push({
      ...diagnosticsReview.items[0],
      product_id: id,
      view: fixtureView(id, "Synthetic diagnostic product " + id),
    });
  }
  const photoPaths = [
    "https://product-images.nemlig.io/2301197.webp",
    "https://www.nemlig.com/broken.png",
    "https://product-images.nemlig.io/blocked.png",
  ];
  photoPaths.forEach((url, index) => {
    diagnosticsReview.items[index].view.product.image_url = url;
  });
  await verifyCardDiagnostics(
    browser,
    base,
    parentDocument(JSON.stringify(diagnosticsReview)),
    viewerGeneration,
  );

  const frame = page.frameLocator('iframe[title="viewer"]');
  const currentRows = async () =>
    page.evaluate(() =>
      window
        .getReview()
        .items.map(({ product_id, quantity }) => [product_id, quantity]),
    );
  const openRowActions = async (
    targetFrame: FrameLocator,
    productId: number,
  ) => {
    const row = targetFrame.locator(
      `.product-action-row[data-product-id="${productId}"]`,
    );
    await row
      .locator('[data-viewer-component="product-summary"]')
      .press("Shift+F10");
    await row.locator(".product-inline-actions").waitFor();
    return row;
  };
  const clickQuantityIncrease = async (
    targetFrame: FrameLocator,
    productId: number,
    label: string,
  ) => {
    const row = await openRowActions(targetFrame, productId);
    await row
      .locator('.product-action-quantity [aria-expanded="false"]')
      .click();
    await row
      .getByRole("button", { name: `Increase quantity of ${label}` })
      .click();
  };
  const incrementQuantity = async (
    targetFrame: FrameLocator,
    productId: number,
    label: string,
    expectedQuantity: number,
  ) => {
    await clickQuantityIncrease(targetFrame, productId, label);
    await page.waitForFunction(
      ({ id, quantity }) =>
        window.getReview().items.find((item) => item.product_id === id)
          ?.quantity === quantity,
      { id: productId, quantity: expectedQuantity },
    );
  };
  const waitForActionCall = async (kind: string) =>
    page.waitForFunction(
      (actionKind) =>
        window.calls.some(({ args }) => args.action?.kind === actionKind),
      kind,
    );
  const countActionCalls = async (kind: string) =>
    page.evaluate(
      (actionKind) =>
        window.calls.filter(({ args }) => args.action?.kind === actionKind)
          .length,
      kind,
    );
  const refreshShoppingList = async (targetFrame: FrameLocator) => {
    const previousShows = await countActionCalls("show");
    const dialog = targetFrame.getByRole("dialog");
    await dialog.getByRole("button", { name: "Refresh shopping list" }).click();
    // Closing the dialog does not mean the asynchronous readback has completed.
    await page.waitForFunction(
      (previousCount) =>
        window.calls.filter(({ args }) => args.action?.kind === "show").length >
        previousCount,
      previousShows,
    );
    await targetFrame.locator('main:not([aria-busy="true"])').waitFor();
    await dialog.waitFor({ state: "detached" });
  };
  const open = async (path: string) => {
    await page.goto(`${base}${path}`, { waitUntil: "domcontentloaded" });
    const targetFrame = page.frameLocator('iframe[title="viewer"]');
    await targetFrame.locator("#title").waitFor();
    return targetFrame;
  };
  const capture = async (name: string) => {
    if (!screenshotDirectory) {
      return;
    }
    await mkdir(screenshotDirectory, { recursive: true });
    const path = resolve(screenshotDirectory, `${name}.png`);
    await page.screenshot({ path });
    console.log(`Synthetic viewer mockup: ${path}`);
  };

  for (const file of draftPhotoFiles.values()) {
    await page.route(photoFixtureOrigin + file + "*", (route) =>
      route.fulfill({
        path: fileURLToPath(
          new URL("../src/picker/fixtures/" + file, import.meta.url),
        ),
      }),
    );
  }
  await page.addInitScript((review) => {
    if (
      location.pathname === "/resource" &&
      document.referrer.endsWith("/host-reconnect")
    ) {
      window.openai = {
        toolOutput: { review: { ...review, items: review.items.slice(0, 1) } },
      };
    }
  }, directFixture);
  const reconnectFrame = await open("/host-reconnect");
  await page.locator("body[data-rejected]").waitFor();
  await reconnectFrame
    .getByText(
      "The card could not connect. It will check this draft again automatically.",
    )
    .waitFor();
  assert.equal(
    await reconnectFrame.locator(".product-list article").count(),
    1,
  );
  assert.equal(await page.evaluate(() => window.calls.length), 0);
  await page.evaluate(() => {
    document.body.dataset.retryAllowed = "true";
  });

  await reconnectFrame
    .getByRole("button", { name: /^Add .* to Nemlig basket/u })
    .waitFor();
  assert.equal(
    await reconnectFrame.locator(".product-list article").count(),
    directFixture.items.length,
  );
  assert.deepEqual(await page.evaluate(() => window.calls), [
    {
      name: "update_product_review",
      args: {
        action: { kind: "show" },
        draft_id: directFixture.draftId,
        review_context_id: directFixture.reviewContextId,
      },
    },
  ]);
  await verifyDirectDraftJourney(page, base, capture);
  // A failed direct edit keeps its exact target through failed and successful reads.
  const directFrame = await open("/host-direct");
  await directFrame
    .getByRole("button", { name: /^Add .* to Nemlig basket/u })
    .waitFor();
  await directFrame.locator('main:not([aria-busy="true"])').waitFor();
  const initialShows = await countActionCalls("show");
  await page.evaluate(() => {
    window.deferNextShow = true;
  });
  await directFrame
    .locator("body")
    .evaluate(() => window.dispatchEvent(new Event("pageshow")));
  await page.waitForFunction(
    (count) =>
      window.calls.filter((c) => c.args.action?.kind === "show").length > count,
    initialShows,
  );
  await directFrame
    .getByRole("button", { name: /^Add .* to Nemlig basket/u })
    .click();
  await page.evaluate(() => window.resolveDeferredShow());
  assert.equal(await page.evaluate(() => window.submissionAttempts), 0);
  await page.evaluate(() => {
    window.rejectRecoveryReads = true;
    window.nextReviewResponse = "tool";
    window.failMessageNext =
      "This direct basket draft is unavailable. token=synthetic-private-value";
  });
  await clickQuantityIncrease(directFrame, 1, "Synthetic milk");
  const directRecovery = directFrame.getByRole("dialog", {
    name: "Temporary draft needs review",
  });
  await directRecovery.waitFor();
  assert.match(await directRecovery.innerText(), /temporary draft/u);
  assert.doesNotMatch(
    await directRecovery.innerText(),
    /synthetic-private-value/u,
  );
  assert.equal(await directFrame.locator(".product-list article").count(), 5);
  assert.equal(await countActionCalls("quantity"), 1);
  await page.evaluate(() => window.sendPassive());
  assert.equal(
    await directFrame
      .getByRole("button", { name: /^Add .* to Nemlig basket/u })
      .count(),
    0,
    "passive payload re-enabled a failed direct draft",
  );
  const recreate = directRecovery.getByRole("button", {
    name: "Recover draft here",
  });
  assert.equal(
    await recreate.count(),
    0,
    "A failed edit cannot confirm draft expiry",
  );
  for (const response of ["malformed", "products", "mismatched"] as const) {
    await page.evaluate((kind) => {
      window.nextReviewResponse = kind;
    }, response);
    const previousShows = await countActionCalls("show");
    await directFrame
      .locator("body")
      .evaluate(() => window.dispatchEvent(new Event("pageshow")));
    await page.waitForFunction(
      (count) =>
        window.calls.filter((c) => c.args.action?.kind === "show").length >
        count,
      previousShows,
    );
    await directFrame.locator('main:not([aria-busy="true"])').waitFor();
    assert.equal(await recreate.count(), 0, "Invalid read enabled recreation");
    assert.equal(await directFrame.locator(".product-list article").count(), 5);
    assert.equal(
      await countActionCalls("quantity"),
      1,
      "recovery retried a draft edit",
    );
  }
  await page.evaluate(() => {
    window.rejectRecoveryReads = false;
  });
  await directFrame
    .locator("body")
    .evaluate(() => window.dispatchEvent(new Event("pageshow")));
  await directRecovery.waitFor({ state: "detached" });
  await directFrame.locator('main:not([aria-busy="true"])').waitFor();
  const recoveredDraftCalls = await page.evaluate(() => window.calls);
  assert.ok(
    recoveredDraftCalls.every(
      ({ name, args }) =>
        name === "update_product_review" &&
        args.draft_id === directFixture.draftId &&
        args.review_context_id === directFixture.reviewContextId &&
        args.shopping_list_id === undefined,
    ),
  );
  assert.equal(await countActionCalls("quantity"), 1);
  assert.equal(await page.evaluate(() => window.providerWrites), 0);
  await clickQuantityIncrease(directFrame, 1, "Synthetic milk");
  await page.waitForFunction(() => window.getReview().items[0]?.quantity === 2);
  assert.equal(await countActionCalls("quantity"), 2);
  assert.equal(await page.evaluate(() => window.submissionAttempts), 0);

  await page.addInitScript(() => {
    if (
      location.pathname === "/resource" &&
      document.referrer.endsWith("/host-direct")
    ) {
      window.openai = {
        widgetState: window.parent.storedCardState,
        setWidgetState(state) {
          window.parent.storedCardState = state;
          window.openai!.widgetState = state;
        },
      };
    }
  });
  const expiredFrame = await open("/host-direct");
  await expiredFrame
    .getByRole("button", { name: /^Add .* to Nemlig basket/u })
    .waitFor();
  await expiredFrame.locator('main:not([aria-busy="true"])').waitFor();
  await page.evaluate(() => {
    window.nextReviewResponse = "unavailable";
  });
  await expiredFrame
    .locator("body")
    .evaluate(() => window.dispatchEvent(new Event("pageshow")));
  const expiredDialog = expiredFrame.getByRole("dialog", {
    name: "Temporary draft needs review",
  });
  await expiredDialog
    .getByRole("button", { name: "Recover draft here" })
    .click();
  await expiredDialog.waitFor({ state: "detached" });
  await expiredFrame
    .getByRole("heading", { name: "Your grocery draft" })
    .waitFor();
  const recoveredTarget = await page.evaluate(() => window.getReview());
  assert.notEqual(recoveredTarget.draftId, directFixture.draftId);
  assert.notEqual(
    recoveredTarget.reviewContextId,
    directFixture.reviewContextId,
  );
  assert.equal(await page.evaluate(() => window.messages.length), 0);
  assert.equal(
    await page.evaluate(
      () =>
        window.calls.filter((c) => c.name === "recover_product_review").length,
    ),
    1,
  );
  await page.evaluate(() => window.sendPassive());
  await clickQuantityIncrease(expiredFrame, 1, "Synthetic milk");
  await page.waitForFunction(
    ({ draftId, contextId }) =>
      window.calls.some(
        (c) =>
          c.args.action?.kind === "quantity" &&
          c.args.draft_id === draftId &&
          c.args.review_context_id === contextId,
      ),
    {
      draftId: recoveredTarget.draftId,
      contextId: recoveredTarget.reviewContextId,
    },
  );
  assert.equal(await page.evaluate(() => window.submissionAttempts), 0);
  await page.waitForFunction(
    () =>
      window.getReview().items[0]?.quantity === 2 && !!window.storedCardState,
  );
  const oldShowCount = await countActionCalls("show");
  await page.locator('iframe[title="viewer"]').evaluate((el) => {
    const iframe = el as HTMLIFrameElement;
    iframe.contentWindow!.location.reload();
  });
  await page.waitForFunction(
    ({ before, id }) =>
      window.calls.filter((c) => c.args.action?.kind === "show").length >
        before &&
      window.calls.filter((c) => c.args.action?.kind === "show").at(-1)?.args
        .draft_id === id,
    { before: oldShowCount, id: recoveredTarget.draftId },
  );
  await expiredFrame.getByText("2 ×", { exact: true }).first().waitFor();
  assert.equal(
    await page.evaluate(
      () =>
        window.calls.filter((c) => c.name === "recover_product_review").length,
    ),
    1,
  );
  const failedFrame = await open("/host-direct");
  await failedFrame
    .getByRole("button", { name: /^Add .* to Nemlig basket/u })
    .waitFor();
  await failedFrame.locator('main:not([aria-busy="true"])').waitFor();
  await page.evaluate(() => {
    window.nextReviewResponse = "unavailable";
    window.rejectRecovery = true;
  });
  await failedFrame
    .locator("body")
    .evaluate(() => window.dispatchEvent(new Event("pageshow")));
  const failedDialog = failedFrame.getByRole("dialog", {
    name: "Temporary draft needs review",
  });
  await failedDialog
    .getByRole("button", { name: "Recover draft here" })
    .click();
  await page.waitForFunction(() =>
    window.calls.some((c) => c.name === "recover_product_review"),
  );
  assert.equal(
    await failedFrame
      .getByRole("button", { name: /^Add .* to Nemlig basket/u })
      .count(),
    0,
  );
  assert.equal(await page.evaluate(() => window.messages.length), 0);
  const activeFrame = await open("/host");
  await activeFrame
    .getByRole("heading", { name: "Synthetic saved list", exact: true })
    .waitFor();
  await activeFrame
    .getByRole("button", { name: "Add to Nemlig basket", exact: true })
    .waitFor();
  assert.equal(
    await activeFrame.locator(".product-list article").count(),
    5,
    "the original five native-list rows were not shown",
  );
  assert.equal(
    await activeFrame
      .getByRole("button", { name: /Save|Update shopping list/u })
      .count(),
    0,
    "retired manual Save/Update control rendered",
  );
  assert.equal(
    await page.evaluate(() => window.calls[0]?.args.shopping_list_id),
    44,
    "initial native refresh did not use the exact list ID",
  );
  assert.equal(
    await page.evaluate(() => window.providerWrites),
    0,
    "mount/show wrote or cleaned up a native list",
  );
  await capture("native-shopping-list");
  const basketAction = activeFrame.getByRole("button", {
    name: "Add to Nemlig basket",
    exact: true,
  });
  await basketAction.scrollIntoViewIfNeeded();
  const basketActionBounds = await basketAction.boundingBox();
  assert.ok(
    basketActionBounds &&
      basketActionBounds.y >= 0 &&
      basketActionBounds.y + basketActionBounds.height <= 860,
    "Add to Nemlig basket was not reachable by scrolling the native list",
  );

  // Persist quantity, removal, and replacement, then replay the original host snapshot on remount.
  await incrementQuantity(activeFrame, 1, "Synthetic milk", 2);
  let row = await openRowActions(activeFrame, 1);
  const increase = row.getByRole("button", {
    name: "Increase quantity of Synthetic milk",
  });
  await increase.click();
  await increase.click();
  await page.waitForFunction(
    () =>
      window.getReview().items.find((item) => item.product_id === 1)
        ?.quantity === 4,
  );
  row = await openRowActions(activeFrame, 5);
  await row.getByRole("button", { name: /^Quantity of/ }).click();
  await row.getByRole("button", { name: "Remove product" }).click();
  await page.waitForFunction(() => window.getReview().items.length === 4);
  await page.setViewportSize({ width: 320, height: 860 });
  row = activeFrame.locator('.product-action-row[data-product-id="4"]');
  const summary = row.locator('[data-viewer-component="product-summary"]');
  const callsBeforeEdit = await page.evaluate(() => window.calls.length);
  assert.equal(await row.getByRole("button").count(), 1);
  await summary.press("Shift+F10");
  const alternatives = row.getByRole("button", { name: "Find alternatives" });
  await alternatives.press("Escape");
  await summary.and(row.locator(":focus")).waitFor();
  assert.equal(await page.evaluate(() => window.calls.length), callsBeforeEdit);
  await summary.press("Shift+F10");
  await row.getByRole("button", { name: "Find alternatives" }).click();
  await activeFrame
    .getByRole("heading", { name: "Find an alternative", level: 1 })
    .waitFor();
  const writesBeforeSearch = await page.evaluate(() => window.providerWrites);
  const search = activeFrame.locator("#alternative-query");
  await search.fill("oats");
  await search.press("Enter");
  const replacement = activeFrame.getByRole("button", {
    name: "Replace with Synthetic alternative",
  });
  await replacement.waitFor();
  assert.equal(await replacement.innerText(), "Replace");
  const bounds = await replacement.boundingBox();
  assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 320);
  await replacement.click();
  await page.setViewportSize({ width: 375, height: 860 });
  await activeFrame
    .getByRole("heading", { name: "Synthetic saved list", exact: true })
    .waitFor();
  await page.waitForFunction(() =>
    window.getReview().items.some((item) => item.product_id === 6),
  );
  assert.equal(
    await page.evaluate(() => window.providerWrites),
    writesBeforeSearch + 1,
    "read-only alternatives search changed the provider list",
  );
  assert.deepEqual(
    await currentRows(),
    [
      [1, 4],
      [2, 1],
      [3, 1],
      [6, 1],
    ],
    "native edits did not preserve current rows and quantities",
  );
  await page.evaluate(() => window.sendPassive());
  await page.waitForTimeout(50);
  assert.deepEqual(
    await currentRows(),
    [
      [1, 4],
      [2, 1],
      [3, 1],
      [6, 1],
    ],
    "passive original host snapshot rolled back current native contents",
  );
  const beforeRemount = await page.evaluate(() => window.calls.length);
  await page.evaluate(() =>
    document
      .querySelector<HTMLIFrameElement>('iframe[title="viewer"]')
      ?.contentWindow?.location.reload(),
  );
  await page.waitForFunction(
    (count) =>
      window.calls
        .slice(count)
        .some(({ args }) => args.action?.kind === "show"),
    beforeRemount,
  );
  await activeFrame
    .getByRole("heading", { name: "Synthetic saved list", exact: true })
    .waitFor();
  await activeFrame.locator(".product-list article").first().waitFor();
  assert.deepEqual(
    await currentRows(),
    [
      [1, 4],
      [2, 1],
      [3, 1],
      [6, 1],
    ],
    "remount of the original five-product card rolled back current native contents",
  );
  assert.equal(
    await page.evaluate(
      (count) =>
        window.calls
          .slice(count)
          .every(({ args }) => args.shopping_list_id === 44),
      beforeRemount,
    ),
    true,
    "remount refresh guessed another list",
  );

  // Remount blocks every edit until the exact-list read completes.
  const delayedFrame = await open("/host-delayed");
  await delayedFrame
    .getByRole("heading", { name: "Synthetic saved list", exact: true })
    .waitFor();
  await page.waitForFunction(() =>
    window.calls.some(({ args }) => args.action?.kind === "show"),
  );
  assert.equal(
    await delayedFrame
      .getByRole("button", { name: "Increase quantity of Synthetic milk" })
      .count(),
    0,
    "quantity control appeared before direct-draft refresh completed",
  );
  assert.equal(
    await delayedFrame
      .getByRole("button", { name: "Add to Nemlig basket" })
      .isDisabled(),
    true,
    "basket action enabled before direct-draft refresh completed",
  );
  await delayedFrame
    .getByRole("status")
    .filter({ hasText: "Refreshing your temporary basket draft…" })
    .waitFor();
  assert.equal(
    await delayedFrame.locator(".progress-spinner").isVisible(),
    true,
  );
  assert.equal(
    await delayedFrame.getByRole("main").getAttribute("aria-busy"),
    "true",
  );
  await capture("direct-draft-loading");
  await page.evaluate(() => window.resolveDeferredShow());
  await delayedFrame.locator(".progress-spinner").waitFor({ state: "hidden" });
  const refreshed = await openRowActions(delayedFrame, 1);
  await refreshed.getByRole("button", { name: /^Quantity of/ }).click();
  await delayedFrame
    .getByRole("button", { name: "Increase quantity of Synthetic milk" })
    .waitFor({ state: "visible" });
  assert.equal(
    await delayedFrame
      .getByRole("button", { name: "Increase quantity of Synthetic milk" })
      .isDisabled(),
    false,
    "exact-list refresh did not enable current controls",
  );

  // An unavailable exact read preserves the cached rows and offers an exact retry.
  const unavailableFrame = await open("/host-unavailable");
  await unavailableFrame
    .getByRole("dialog", { name: "Shopping list change needs review" })
    .waitFor();
  assert.equal(
    await unavailableFrame.locator(".product-list article").count(),
    5,
    "unavailable refresh erased the cached rows",
  );
  await refreshShoppingList(unavailableFrame);
  assert.equal(
    await page.evaluate(() => window.calls.at(-1)?.args.shopping_list_id),
    44,
    "retry did not target the same native list",
  );
  assert.equal(
    await unavailableFrame.locator(".product-list article").count(),
    5,
    "successful exact retry did not retain the list rows",
  );

  // A partial creation keeps its warning until the user explicitly adopts the confirmed rows.
  const partialCreateFrame = await open("/host-partial-create");
  const partialCreateDialog = partialCreateFrame.getByRole("dialog", {
    name: "Shopping list change needs review",
  });
  await partialCreateDialog.waitFor();
  assert.equal(
    await partialCreateFrame.locator(".product-list article").count(),
    2,
    "partial creation invented an unconfirmed third row",
  );
  await partialCreateFrame
    .getByText(/Only 2 of 3 selected products were confirmed/u)
    .waitFor();
  assert.match(
    await partialCreateFrame.locator("main").innerText(),
    /Only 2 of 3 selected products were confirmed/u,
    "refresh erased the partial-creation warning",
  );
  await capture("native-partial-create");
  const partialBasketAction = partialCreateFrame.getByRole("button", {
    name: "Add to Nemlig basket",
  });
  assert.equal(
    (await partialBasketAction.count()) === 0 ||
      (await partialBasketAction.isDisabled()),
    true,
    "partial creation exposed basket submission before acknowledgement",
  );
  await partialCreateDialog
    .getByRole("button", { name: "Use confirmed products" })
    .click();
  await partialCreateDialog.waitFor({ state: "detached" });
  assert.equal(
    await page.evaluate(() => window.calls.at(-1)?.args.shopping_list_id),
    46,
    "partial creation acknowledgement refreshed a different native list",
  );
  assert.equal(
    await partialCreateFrame.locator(".product-list article").count(),
    2,
    "partial creation acknowledgement invented the missing third product",
  );
  await partialCreateFrame
    .getByText(/Only 2 of 3 selected products were confirmed/u)
    .waitFor({ state: "detached" });
  await incrementQuantity(partialCreateFrame, 1, "Synthetic milk", 2);
  assert.equal(
    await partialCreateFrame
      .getByRole("button", { name: "Add to Nemlig basket" })
      .isDisabled(),
    false,
    "explicitly adopted confirmed products could not be submitted",
  );
  assert.equal(
    await partialCreateFrame.locator(".product-list article").count(),
    2,
    "editing adopted partial creation reintroduced the missing product",
  );
  const unknownCreationFrame = await open("/host-unknown-creation");
  const unknownCreationDialog = unknownCreationFrame.getByRole("dialog", {
    name: "Shopping list change needs review",
  });
  await unknownCreationDialog.waitFor();
  assert.equal(
    await unknownCreationFrame.locator(".product-list article").count(),
    3,
    "uncertain no-ID creation discarded its selected context",
  );
  assert.equal(
    await unknownCreationFrame
      .getByRole("heading", { name: "Shopping lists" })
      .count(),
    0,
    "uncertain no-ID creation silently fell back to the unrelated-list picker",
  );
  await unknownCreationDialog.getByText(/no list ID was confirmed/u).waitFor();
  await capture("native-creation-unknown-id");

  // Partial and uncertain tool results are successful JSON-RPC responses that open recovery without replay.
  for (const kind of ["partial", "uncertain"] as const) {
    const recoveryFrame = await open("/host");
    await recoveryFrame
      .getByRole("heading", { name: "Synthetic saved list", exact: true })
      .waitFor();
    await page.evaluate((response) => {
      window.nextReviewResponse = response;
    }, kind);
    await clickQuantityIncrease(recoveryFrame, 1, "Synthetic milk");
    const recoveryDialog = recoveryFrame.getByRole("dialog", {
      name: "Shopping list change needs review",
    });
    await recoveryDialog.waitFor();
    assert.equal(
      await countActionCalls("quantity"),
      1,
      `${kind} edit was replayed automatically`,
    );
    if (kind === "uncertain") {
      await recoveryDialog
        .getByRole("button", {
          name: "Discard pending changes and use current list",
        })
        .click();
      await recoveryDialog.waitFor({ state: "detached" });
      await recoveryFrame
        .getByRole("heading", { name: "Synthetic saved list", exact: true })
        .waitFor();
      await recoveryFrame
        .getByRole("button", { name: "Find alternatives" })
        .first()
        .click();
      await recoveryFrame
        .getByRole("heading", { name: "Find an alternative", level: 1 })
        .waitFor();
      assert.equal(
        await countActionCalls("quantity"),
        1,
        "discarded quantity was resent during navigation",
      );
      await recoveryFrame
        .getByRole("button", { name: "Back to shopping list" })
        .click();
      await recoveryFrame
        .getByRole("heading", { name: "Synthetic saved list", exact: true })
        .waitFor();
      await incrementQuantity(recoveryFrame, 1, "Synthetic milk", 2);
      assert.equal(
        await countActionCalls("quantity"),
        2,
        "a later explicit edit replayed the discarded quantity",
      );
      assert.equal(
        await page.evaluate(() => window.calls.at(-1)?.args.shopping_list_id),
        44,
        "post-discard edit changed native-list identity",
      );
    } else {
      await refreshShoppingList(recoveryFrame);
      assert.equal(
        await page.evaluate(() => window.calls.at(-1)?.args.shopping_list_id),
        44,
        `${kind} recovery refreshed a different list`,
      );
    }
  }

  // A rejected quantity requires exact-list readback before later edits can proceed.
  const failedQuantityFrame = await open("/host");
  await failedQuantityFrame
    .getByRole("heading", { name: "Synthetic saved list", exact: true })
    .waitFor();
  await page.evaluate(() => {
    window.failGenericNext = true;
    window.deferGenericNext = true;
  });
  await clickQuantityIncrease(failedQuantityFrame, 1, "Synthetic milk");
  await waitForActionCall("quantity");
  await failedQuantityFrame
    .getByText("Quantity change pending; waiting for Nemlig to confirm it.", {
      exact: true,
    })
    .waitFor();
  await page.evaluate(() => window.rejectDeferredGeneric());
  const failedQuantityDialog = failedQuantityFrame.getByRole("dialog", {
    name: "Shopping list change needs review",
  });
  await failedQuantityDialog.waitFor();
  assert.equal(
    await countActionCalls("quantity"),
    1,
    "failed quantity edit was retried before recovery",
  );
  await refreshShoppingList(failedQuantityFrame);
  assert.equal(
    await page.evaluate(() => window.calls.at(-1)?.args.action?.kind),
    "show",
    "failed quantity recovery did not read back current native contents",
  );
  assert.equal(
    await page.evaluate(() => window.calls.at(-1)?.args.shopping_list_id),
    44,
    "failed quantity recovery refreshed a different native list",
  );
  const recoveredQuantityRow = await openRowActions(failedQuantityFrame, 1);
  await recoveredQuantityRow
    .getByRole("button", { name: "Find alternatives" })
    .click();
  await failedQuantityFrame
    .getByRole("heading", { name: "Find an alternative", level: 1 })
    .waitFor();
  assert.equal(
    await countActionCalls("quantity"),
    1,
    "failed quantity was resent during navigation after readback",
  );
  await failedQuantityFrame
    .getByRole("button", { name: "Back to shopping list" })
    .click();
  await failedQuantityFrame
    .getByRole("heading", { name: "Synthetic saved list", exact: true })
    .waitFor();
  await incrementQuantity(failedQuantityFrame, 1, "Synthetic milk", 2);
  assert.equal(
    await countActionCalls("quantity"),
    2,
    "later explicit edit resent the failed quantity instead of its new intent",
  );
  assert.equal(
    await page.evaluate(() => window.calls.at(-1)?.args.shopping_list_id),
    44,
    "post-discard quantity edit changed native-list identity",
  );

  // Host cancellation leaves the visible context and never retries the edit.
  const cancelledFrame = await open("/host");
  await cancelledFrame
    .getByRole("heading", { name: "Synthetic saved list", exact: true })
    .waitFor();
  await page.evaluate(() => {
    window.failGenericNext = true;
    window.deferGenericNext = true;
  });
  await clickQuantityIncrease(cancelledFrame, 1, "Synthetic milk");
  await waitForActionCall("quantity");
  await page.evaluate(() => window.cancelPendingTool());
  const cancelledDialog = cancelledFrame.getByRole("dialog", {
    name: "Shopping list change needs review",
  });
  await cancelledDialog.waitFor();
  await page.evaluate(() => {
    window.rejectDeferredGeneric();
    window.sendPassive();
  });
  await refreshShoppingList(cancelledFrame);
  assert.equal(
    await countActionCalls("quantity"),
    1,
    "cancelled edit was retried",
  );
  assert.equal(
    await page.evaluate(() => window.calls.at(-1)?.args.shopping_list_id),
    44,
    "cancellation recovery refreshed a different native list",
  );
  assert.equal(
    await page.evaluate(() => window.calls.at(-1)?.args.action?.kind),
    "show",
    "cancellation recovery did not read back the native list before resuming",
  );

  // Selecting a second native list scopes all future edits to that ID.
  const pickerPage = await context.newPage();
  await installViewerAssetFixture(
    await pickerPage.context(),
    viewerGeneration,
    new Map(),
  );
  await pickerPage.goto(`${base}/host-picker`);
  const pickerFrame = pickerPage.frameLocator('iframe[title="viewer"]');
  await openBasket(
    pickerPage,
    pickerFrame,
    "45",
    "Synthetic saved list 2",
    "selection did not use the exact foreign list ID",
  );
  const selectWriteCount = await pickerPage.evaluate(
    () => window.providerWrites,
  );
  assert.equal(
    selectWriteCount,
    0,
    "show/select changed or cleaned up a native list",
  );
  const foreignRow = await openRowActions(pickerFrame, 8);
  await foreignRow
    .locator('.product-action-quantity [aria-expanded="false"]')
    .click();
  await foreignRow
    .getByRole("button", { name: "Increase quantity of Foreign list product" })
    .click();
  await pickerPage.waitForFunction(
    (kind) => window.calls.some(({ args }) => args.action?.kind === kind),
    "quantity",
  );
  assert.equal(
    await pickerPage.evaluate(() => window.calls.at(-1)?.args.shopping_list_id),
    45,
    "foreign-list edit escaped its selected list",
  );
  assert.deepEqual(
    await pickerPage.evaluate(() =>
      window.getReview().items.map(({ product_id }) => product_id),
    ),
    [8],
    "foreign-list selection leaked rows from the original list",
  );
  await pickerPage.close();

  // Keep a no-write failure retry and an uncertain basket result with no replay path.
  const basketFailureFrame = await open("/host-native");
  await basketFailureFrame
    .getByRole("heading", { name: "Synthetic saved list", exact: true })
    .waitFor();
  await page.evaluate(() => {
    window.failNoWriteNext = true;
  });
  await basketFailureFrame
    .getByRole("button", { name: "Add to Nemlig basket" })
    .click();
  const noWriteDialog = basketFailureFrame.getByRole("dialog", {
    name: "Submission was not sent",
  });
  await noWriteDialog.waitFor();
  assert.equal(
    await page.evaluate(() => window.submissionAttempts),
    1,
    "known no-write failure was retried",
  );
  const firstBasketAttempt = await page.evaluate(
    () =>
      window.calls
        .slice()
        .reverse()
        .find((call) => call.name === "submit_product_review")?.args,
  );
  assert.ok(firstBasketAttempt?.reviewed_list);
  assert.equal(
    firstBasketAttempt?.shopping_list_id,
    44,
    "basket attempt did not target the exact reviewed native list",
  );
  assert.deepEqual(
    firstBasketAttempt?.reviewed_list?.items,
    [
      { product_id: 1, quantity: 1 },
      { product_id: 2, quantity: 1 },
      { product_id: 3, quantity: 1 },
      { product_id: 4, quantity: 1 },
      { product_id: 5, quantity: 1 },
    ],
    "basket attempt did not carry the exact reviewed native-list contents",
  );
  await noWriteDialog
    .getByRole("button", { name: "Review shopping list" })
    .click();
  await noWriteDialog.waitFor({ state: "detached" });
  await basketFailureFrame
    .getByRole("button", { name: "Add to Nemlig basket" })
    .click();
  await basketFailureFrame
    .getByText(/Nemlig confirmed the addition/u)
    .waitFor();
  assert.equal(
    await page.evaluate(() => window.submissionAttempts),
    2,
    "explicit retry did not submit exactly once",
  );
  const basketAttempts = await page.evaluate(() =>
    window.calls.filter((call) => call.name === "submit_product_review"),
  );
  assert.equal(
    basketAttempts.length,
    2,
    "basket retry changed the attempt count",
  );
  const secondBasketAttempt = basketAttempts[1];
  assert.ok(secondBasketAttempt?.args.reviewed_list);
  assert.deepEqual(
    secondBasketAttempt.args.reviewed_list.items,
    firstBasketAttempt.reviewed_list.items,
    "explicit retry changed the reviewed native-list payload",
  );
  const uncertainFrame = await open("/host-native");
  await uncertainFrame
    .getByRole("heading", { name: "Synthetic saved list", exact: true })
    .waitFor();
  await page.evaluate(() => {
    window.failNext = true;
  });
  await uncertainFrame
    .getByRole("button", { name: "Add to Nemlig basket" })
    .click();
  const uncertainDialog = uncertainFrame.getByRole("dialog", {
    name: "Check your Nemlig basket",
  });
  await uncertainDialog.waitFor();
  assert.equal(
    await page.evaluate(() => window.submissionAttempts),
    1,
    "uncertain transfer retried",
  );
  const uncertainSubmitButton = uncertainFrame.getByRole("button", {
    name: "Add to Nemlig basket",
  });
  assert.equal(
    (await uncertainSubmitButton.count()) === 0 ||
      (await uncertainSubmitButton.isDisabled()),
    true,
    "uncertain result allowed another basket submission",
  );
  await page.evaluate(() => window.sendPassive());
  assert.equal(
    await page.evaluate(() => window.submissionAttempts),
    1,
    "passive payload replayed uncertain transfer",
  );

  // NEM-CHATGPT-004: the real iframe sends the exact operation for read-only recovery.
  const directSubmitFrame = await open("/host-direct");
  await directSubmitFrame
    .getByRole("button", { name: /^Add .* to Nemlig basket/u })
    .waitFor();
  await page.evaluate(() => {
    window.failNext = true;
  });
  await directSubmitFrame
    .getByRole("button", { name: /^Add .* to Nemlig basket/u })
    .click();
  const directSubmitDialog = directSubmitFrame.getByRole("dialog", {
    name: "Check your Nemlig basket",
  });
  await directSubmitDialog.waitFor();
  await directSubmitDialog
    .getByRole("button", { name: "Inspect Nemlig basket in conversation" })
    .click();
  await page.waitForFunction(() => window.messages.length === 1);
  const inspection = await page.evaluate(() => window.messages[0]);
  assert.ok(inspection?.includes(`draft_id: "${directFixture.draftId}"`));
  assert.match(inspection!, /baseline.*approved.*delta/iu);
  assert.match(inspection!, /Do not retry or add anything/u);
  assert.equal(await page.evaluate(() => window.submissionAttempts), 1);

  assert.deepEqual(
    externalRequests,
    [],
    "viewer requested a resource outside the synthetic host",
  );
  assert.deepEqual(errors, [], "React UI raised browser errors");
  assert.equal(
    await page.evaluate(() => window.providerWrites),
    0,
    "basket recovery performed an unexpected native-list edit",
  );
  assert.equal(
    await frame
      .locator("body")
      .evaluate((node) => node.scrollWidth <= node.clientWidth),
    true,
    "viewer overflows 375px viewport",
  );
  await page.setViewportSize({ width: 320, height: 860 });
  assert.equal(
    await frame
      .locator("body")
      .evaluate((node) => node.scrollWidth <= node.clientWidth),
    true,
    "viewer overflows 320px viewport",
  );
  // An accommodating host must not make a long draft expand into the conversation.
  for (const [count, hostHeight] of [
    [1, 400],
    [8, 400],
    [24, 400],
    [1, 1600],
    [48, 1600],
  ] as const) {
    const items = Array.from({ length: count }, (_, index) => {
      const id = index + 1;
      const view = fixtureView(id, "Layout product " + id);
      view.product.description =
        "Long description. ".repeat(120) + "End of description.";
      return { product_id: id, quantity: 1, state: "ready", view };
    });
    const path = "/host-layout-" + count + "-" + hostHeight;
    hostDocuments.set(
      path,
      parentDocument(JSON.stringify({ ...directFixture, items })),
    );
    const layout = await open(path);
    await page.evaluate(
      (maxHeight) =>
        window.frames[0]!.postMessage(
          {
            jsonrpc: "2.0",
            method: "ui/notifications/host-context-changed",
            params: { containerDimensions: { maxHeight } },
          },
          location.origin,
        ),
      hostHeight,
    );
    const viewer = layout.locator(".viewer");
    const expectedHeight = await viewer.evaluate(
      (el, host) =>
        Math.min(
          host,
          34 *
            parseFloat(
              getComputedStyle(el.ownerDocument.documentElement).fontSize,
            ),
        ),
      hostHeight,
    );
    await page.waitForFunction(
      ({ hostHeight, expectedHeight }) => {
        const doc = document.querySelector("iframe")?.contentDocument;
        return (
          doc?.documentElement.style.getPropertyValue("--host-card-height") ===
            hostHeight + "px" &&
          doc.querySelector("main")?.clientHeight === expectedHeight &&
          window.reportedViewerHeight === expectedHeight
        );
      },
      { hostHeight, expectedHeight },
    );
    if (count === 48) {
      await capture("48-product-draft");
    }
    await viewer.evaluate((el) => (el.scrollTop = el.scrollHeight));
    const last = layout.locator(
      '.product-action-row[data-product-id="' + count + '"]',
    );
    await last.waitFor();
    // Virtual rows replace estimated sizes after rendering. Follow the actual
    // end while they settle, then verify both the gap and the visible footer.
    await page.waitForFunction((id) => {
      const doc = document.querySelector("iframe")?.contentDocument;
      const main = doc?.querySelector("main");
      const row = main?.querySelector(
        '.product-action-row[data-product-id="' + id + '"]',
      );
      const footer = main?.querySelector(".draft-submit-bar");
      if (!main || !row || !footer) {
        return false;
      }
      main.scrollTop = main.scrollHeight;
      const rowBounds = row.getBoundingClientRect();
      const bounds = main.getBoundingClientRect();
      const action = footer.getBoundingClientRect();
      return (
        rowBounds.top >= bounds.top &&
        action.bottom <= bounds.bottom + 1 &&
        action.top - rowBounds.bottom >= 12
      );
    }, count);
    await last
      .getByRole("button", { name: "Show details for Layout product " + count })
      .click();
    const modal = layout.getByRole("dialog");
    assert.equal(
      await modal
        .getByRole("button", { name: /^(Quantity of|Find alternatives)/ })
        .count(),
      0,
    );
    const modalBounds = (await modal.boundingBox())!;
    assert.ok(
      modalBounds.height === expectedHeight &&
        (await viewer.boundingBox())!.height === expectedHeight,
      "dialog exceeds the reported host height",
    );
    if (count === 24) {
      // Moving the virtual window away from the owner must preserve the open dialog.
      await viewer.evaluate((el) => {
        el.scrollTop = 0;
      });
      await layout.locator('.product-list [data-index="0"]').waitFor();
      assert.equal(await modal.count(), 1);
    }
    const scroller = modal.locator(".product-overlay-scroll");
    await scroller.hover();
    await page.mouse.wheel(0, 3200);
    await page.waitForFunction(() => {
      const scroll = document
        .querySelector("iframe")
        ?.contentDocument?.querySelector(".product-overlay-scroll");
      return (
        scroll &&
        scroll.scrollTop > 0 &&
        Math.ceil(scroll.clientHeight + scroll.scrollTop) >=
          scroll.scrollHeight - 1
      );
    });
    const back = modal.getByRole("button", { name: "Back to shopping list" });
    await back.click();
    assert.equal(await modal.count(), 0);
    assert.equal((await viewer.boundingBox())!.height, expectedHeight);
  }
  const longFrame = await open("/host-long");
  await longFrame.locator('.product-list [data-index="0"]').waitFor();
  await longFrame.locator(".viewer").evaluate((viewer) => {
    viewer.scrollTop = viewer.scrollHeight;
  });
  await longFrame.locator('.product-list [data-index="11"]').waitFor();
  assert.equal(
    await longFrame
      .getByRole("group", { name: "Synthetic product 12" })
      .count(),
    1,
    "virtualized list did not render its last product after scrolling",
  );
  const lastSummary = longFrame.locator(
    '[data-product-id="12"] [data-viewer-component="product-summary"]',
  );
  const lastSummaryBox = await lastSummary.boundingBox();
  assert.ok(lastSummaryBox);
  const pointerX = lastSummaryBox.x + lastSummaryBox.width / 2;
  const pointerY = lastSummaryBox.y + lastSummaryBox.height / 2;
  await page.mouse.move(pointerX, pointerY);
  await page.mouse.down();
  await page.mouse.move(pointerX - 24, pointerY, { steps: 4 });
  await page.mouse.up();
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  assert.equal(
    await longFrame.locator(".product-inline-actions").count(),
    0,
    "a short swipe opened destructive product actions",
  );
  await context.close();

  const touchContext = await browser.newContext({
    hasTouch: true,
    viewport: { width: 375, height: 860 },
  });
  await installViewerAssetFixture(touchContext, viewerGeneration);
  const touchPage = await touchContext.newPage();
  await touchPage.goto(`${base}/host`);
  const touchFrame = touchPage.frameLocator('iframe[title="viewer"]');
  await touchFrame
    .getByRole("button", { name: "Show details for Synthetic milk" })
    .tap();
  const details = touchFrame.getByRole("dialog", { name: "Synthetic milk" });
  await details.waitFor();
  await details.getByRole("button", { name: "Back to shopping list" }).tap();
  await details.waitFor({ state: "detached" });
  assert.equal(
    await touchPage.evaluate(() => window.providerWrites),
    0,
    "opening product details by touch changed provider state",
  );
  await touchContext.close();
} finally {
  await browser.close();
  await closeViewerSmokeServer(server);
}

console.log(
  "Built React viewer passed supplemental synthetic legacy-list rendering smoke; direct-flow acceptance is covered by the MCP adapter smoke.",
);
