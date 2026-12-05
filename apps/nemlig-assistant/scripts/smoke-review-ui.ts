/** Loopback-only browser smoke host: real MCP adapter + review service, fake catalogue. */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { toNodeHandler } from "@modelcontextprotocol/node";
import { chromium } from "playwright";
import { createMcpServer } from "../src/mcp.js";
import type { Basket, Product, ShoppingClient } from "../src/client.js";
import { ProductReviewService } from "../src/product-review.js";
import { handleLocalBasketStateRequest } from "../src/local-basket-callback.js";
import {
  mutateOwnerLocalBasketInventory,
  type LocalBasketInventoryStorage,
} from "../src/local-basket-storage.js";
import { PRODUCT_VIEWER_RESOURCE_URI } from "../src/product-viewer.js";
import { readLocalViewerGeneration } from "./viewer-generation.js";
import {
  closeViewerSmokeServer,
  installViewerAssetFixture,
} from "./viewer-asset-fixture.js";

const viewerGeneration = await readLocalViewerGeneration(
  fileURLToPath(new URL("../dist/ui-static/", import.meta.url)),
);

let basketReads = 0,
  directWrites = 0,
  nativeTransfers = 0;
let shoppingListCreates = 0,
  shoppingListUpdates = 0,
  nativeListWrites = 0;
let simulatedSubmissions = 0;
let nextSubmissionStatus: "submitted" | "uncertain" = "submitted";
let unknownPriceScenario = false;
let providerAvailable = true;
let providerAuthCalls = 0;
let providerReads = 0;
let deferProductRead = false;
let notifyProductRead: (() => void) | undefined;
let releaseProductRead: (() => void) | undefined;
let deferredEdit: Promise<unknown> | undefined;
let deferredEditFailure: unknown;
let nextShoppingListId = 1;
const shoppingLists = new Map<
  number,
  { id: number; name: string; items: Map<number, number> }
>();
let currentBasket: Basket = {
  items: [],
  productsPrice: 0,
  deliveryPrice: 0,
  numberOfProducts: 0,
  deliveryTime: "smoke",
};
const denied = async (): Promise<never> => {
  directWrites++;
  throw new Error("Provider basket write forbidden in this smoke");
};
const product = (id: number): Product => ({
  id,
  name: `Smoke product ${id}`,
  price: unknownPriceScenario && id === 1 ? undefined : id * 5,
  available: id === 4 ? false : true,
  unit: "kr/kg",
  unitPrice: id * 5,
  unitSize: "1 kg",
  brand: "Fixture",
  category: "Test",
  subcategory: "Test",
  imageUrl: "",
  labels: [],
  description:
    id === 3
      ? "Long factual description for the alternatives comparison smoke."
      : undefined,
  declaration:
    id === 3
      ? "Ingredients and allergen facts for the alternatives comparison smoke."
      : undefined,
  details:
    id === 3
      ? [
          { key: "Country of origin", value: "Denmark" },
          { key: "Storage", value: "Keep chilled" },
        ]
      : undefined,
  isOrganic: id === 3,
  isFrozen: false,
  isRefrigerated: false,
  isDairy: false,
  isLactoseFree: false,
  isGlutenFree: false,
  isVegan: false,
  isOnDiscount: false,
});
const requireProvider = () => {
  if (!providerAvailable) {
    throw new Error("Synthetic provider authentication unavailable");
  }
};
const catalogue = {
  isLoggedIn: () => {
    providerAuthCalls++;
    requireProvider();
    return true;
  },
  providerIdentity: () => "smoke-account",
  login: async () => {
    providerAuthCalls++;
    requireProvider();
  },
  getProduct: async (id: number) => {
    providerReads++;
    requireProvider();
    if (deferProductRead && id === 2) {
      notifyProductRead?.();
      await new Promise<void>((resolve) => {
        releaseProductRead = resolve;
      });
    }
    return product(id);
  },
  getFreshProduct: async (id: number) => {
    providerReads++;
    requireProvider();
    return product(id);
  },
  searchProducts: async (query: string) => {
    providerReads++;
    requireProvider();
    if (query === "search-error") {
      throw new Error("Synthetic alternative search failure");
    }
    if (query === "empty") {
      return [];
    }
    if (query === "unavailable") {
      return [product(4)];
    }
    return [product(1), product(2), product(3), product(6)];
  },
  getCart: async () => {
    providerReads++;
    requireProvider();
    basketReads++;
    return structuredClone(currentBasket);
  },
  addToCart: denied,
  addManyToCart: async (
    additions: Array<{ productId: number; quantity: number }>,
    options: { beforeDispatch: (baseline: Basket) => Promise<void> },
  ) => {
    const baseline = structuredClone(currentBasket);
    await options.beforeDispatch(baseline);
    directWrites++;
    simulatedSubmissions++;
    const uncertain = nextSubmissionStatus === "uncertain";
    if (uncertain) {
      nextSubmissionStatus = "submitted";
    }
    const addedItems = additions.map(({ productId, quantity }) => {
      const view = product(productId);
      return {
        id: productId,
        name: view.name,
        quantity,
        total: quantity * (view.price ?? 0),
      };
    });
    currentBasket = {
      ...baseline,
      items: [...baseline.items, ...addedItems],
      numberOfProducts: [...baseline.items, ...addedItems].reduce(
        (total, item) => total + (item.quantity ?? 0),
        0,
      ),
    };
    if (uncertain) {
      throw new Error(
        "Synthetic ambiguous outcome; provider mutation may have occurred.",
      );
    }
    return structuredClone(currentBasket);
  },
  createShoppingListFromBasket: async (options: {
    beforeDispatch: (baseline: Basket) => Promise<void>;
  }) => {
    requireProvider();
    const baseline = structuredClone(currentBasket);
    await options.beforeDispatch(baseline);
    shoppingListCreates++;
    return structuredClone(currentBasket);
  },
  createShoppingList: async (name: string) => {
    requireProvider();
    shoppingListCreates++;
    nativeListWrites++;
    const id = nextShoppingListId++;
    shoppingLists.set(id, { id, name, items: new Map() });
    return id;
  },
  updateShoppingListProduct: async (
    listId: number,
    productId: number,
    quantity: number,
  ) => {
    requireProvider();
    shoppingListUpdates++;
    nativeListWrites++;
    const list = shoppingLists.get(listId);
    if (!list) {
      throw new Error("Synthetic shopping list is missing");
    }
    if (quantity === 0) {
      list.items.delete(productId);
      return;
    }
    list.items.set(productId, quantity);
  },
  listShoppingLists: async () =>
    (() => {
      providerReads++;
      requireProvider();
      return [...shoppingLists.values()].map((list) => ({
        id: list.id,
        name: list.name,
        productCount: list.items.size,
        totalAmount: 0,
      }));
    })(),
  getShoppingList: async (listId: number) => {
    providerReads++;
    requireProvider();
    const list = shoppingLists.get(listId);
    if (!list) {
      throw new Error("Synthetic shopping list is missing");
    }
    return {
      id: list.id,
      name: list.name,
      items: [...list.items].map(([productId, quantity]) => ({
        productId,
        quantity,
      })),
    };
  },
  deleteShoppingList: async (listId: number) => {
    requireProvider();
    nativeListWrites++;
    shoppingLists.delete(listId);
  },
  addShoppingListToCart: async (listId: number) => {
    requireProvider();
    const list = shoppingLists.get(listId);
    if (!list) {
      throw new Error("Synthetic shopping list is missing");
    }
    nativeTransfers++;
    nativeListWrites++;
    const items = [...list.items].map(([id, quantity]) => {
      const view = product(id);
      return {
        id,
        name: view.name,
        quantity,
        total: quantity * (view.price ?? 0),
      };
    });
    currentBasket = {
      ...currentBasket,
      items: [...currentBasket.items, ...items],
      productsPrice:
        (currentBasket.productsPrice ?? 0) +
        items.reduce((total, item) => total + (item.total ?? 0), 0),
      numberOfProducts:
        (currentBasket.numberOfProducts ?? 0) +
        items.reduce((total, item) => total + item.quantity, 0),
    };
  },
} as unknown as ShoppingClient;
// Keep durable storage across MCP restarts, just as the owner Durable Object does.
let stored = new Map<string, unknown>();
const storage: LocalBasketInventoryStorage = {
  get: async <T>(key: string) => structuredClone(stored.get(key)) as T,
  put: async (key, value) => {
    stored.set(key, structuredClone(value));
  },
  delete: async (key) => stored.delete(key),
  setAlarm: async () => {},
  deleteAlarm: async () => {},
  transaction: async (action) => {
    const before = structuredClone(stored);
    try {
      return await action(storage);
    } catch (error) {
      stored = before;
      throw error;
    }
  },
};
const originalFetch = globalThis.fetch;
globalThis.fetch = (async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input.toString());
  if (url.hostname !== "local-basket-state.internal") {
    return originalFetch(input, init);
  }
  return handleLocalBasketStateRequest(
    new Request(input, init),
    {
      idFromName: (owner) => owner,
      get: () => ({
        mutate: (owner, command) =>
          mutateOwnerLocalBasketInventory(storage, owner, command),
      }),
    },
    async (capability) =>
      capability === "smoke-capability" ? "smoke-owner" : undefined,
  );
}) as typeof fetch;
let reviews = new ProductReviewService(catalogue);
const makeServer = () =>
  createMcpServer(
    catalogue,
    async () => undefined,
    process.env,
    {
      kind: "synthetic",
      principalKey: "smoke-owner",
      policyRevision: "smoke-policy",
      localBasketCapability: "smoke-capability",
    },
    reviews,
  );
let current = makeServer();
const handler = createMcpHandler(() => current, { legacy: "reject" });
const mcpHandler = toNodeHandler(handler);
const concurrentHandler = createMcpHandler(() => makeServer(), {
  legacy: "reject",
});
const concurrentMcpHandler = toNodeHandler(concurrentHandler);
const client = new Client(
  { name: "review-ui-smoke", version: "1" },
  { versionNegotiation: { mode: { pin: "2026-07-28" } } },
);
const page = `<!doctype html><html><head><meta charset="utf-8"></head><body><h1>Selection recovery smoke</h1>
<button id="start">Start sample selection</button><button id="reset">Simulate server restart</button><button id="replace">Create current selection without updating card</button>
<button id="run">Run regression smoke</button><button id="cached">Run cached draft outage smoke</button><button id="flow">Run continuous local flow</button><button id="alternatives">Run alternatives comparison smoke</button><button id="uncertain">Run uncertain submission smoke</button><output id="status">Ready</output><iframe id="viewer" src="/viewer" style="width:100%;height:760px"></iframe>
<script>
const frame = document.getElementById('viewer'), status = document.getElementById('status');
let transcript, offline = false, initialized = false, conversationMessages = 0;
window.setSmokeTranscript = value => { transcript = value; };
let pendingSubmission;
const widgetCalls = [], widgetResults = [];
const publish = () => frame.contentWindow.postMessage({jsonrpc:'2.0',method:'ui/notifications/tool-result',params:transcript},location.origin);
const call = args => fetch('/call', {method:'POST',body:JSON.stringify(args)}).then(r=>r.json());
const display = async prepared => {
 const review=prepared.structuredContent?.review;
 if(!review?.draftId||!review?.reviewContextId)return prepared;
 return call({name:'show_product_review',arguments:{draft_id:review.draftId,review_context_id:review.reviewContextId}});
};
const waitForStats=async predicate=>{const until=Date.now()+15000;while(Date.now()<until){const stats=await fetch('/stats').then(r=>r.json());if(predicate(stats))return stats;await new Promise(r=>setTimeout(r,25));}throw new Error('Timed out waiting for provider stats');};
document.getElementById('start').onclick = async () => {
 transcript = await display(await call({name:'start_product_review',arguments:{items:[{product_id:1,quantity:1},{product_id:2,quantity:2}],creation_id:'00000000-0000-4000-8000-000000000001'}}));
 publish();
 status.textContent='Selection shown';
};
document.getElementById('replace').onclick = async () => { await call({name:'start_product_review',arguments:{items:[{product_id:3,quantity:4}],creation_id:'00000000-0000-4000-8000-000000000002'}}); status.textContent='Current native list created; old card retained'; };
document.getElementById('reset').onclick = async () => { await fetch('/reset',{method:'POST'}); status.textContent='Server restarted; old card retained'; };
window.addEventListener('message',async event=>{
 if(event.source!==frame.contentWindow || event.origin!==location.origin)return;
 const m=event.data;
 if(m.method==='ui/initialize')frame.contentWindow.postMessage({jsonrpc:'2.0',id:m.id,result:{protocolVersion:m.params.protocolVersion,hostInfo:{name:'synthetic-mcp-host',version:'1'},hostCapabilities:{},hostContext:{theme:'light',containerDimensions:{height:frame.clientHeight}}}},location.origin);
 if(m.method==='ui/notifications/initialized'){ initialized=true; frame.dataset.initialized='true'; if(transcript)publish(); }
 if(m.method==='ui/message'){ window.lastConversationMessage=m.params.content.map(block=>block.text).join(''); conversationMessages++; status.textContent='Retired current-list message received'; frame.contentWindow.postMessage({jsonrpc:'2.0',id:m.id,result:{}},location.origin); }
 if(m.method==='tools/call'){
  frame.dataset.toolCallInFlight='true';
  try {
   widgetCalls.push(m.params);
   if(m.params.name==="submit_product_review" && pendingSubmission) await pendingSubmission;
   const result=offline ? {isError:true,content:[{type:'text',text:'Service Unavailable: private trace'}]} : await call(m.params);
   widgetResults.push({name:m.params.name,isError:result.isError===true,structuredContent:result.structuredContent,text:(result.content||[]).filter(content=>content.type==='text').map(content=>content.text).join(' ')});
   // Reproduce ChatGPT wrapping a tool error as a JSON-RPC exception.
   const response=result.isError ? {error:{code:-32602,message:'Error code: INVALID_ARGUMENT; Error calling MCP tool: '+result.content.map(c=>c.text||'').join(' ')}} : {result};
   frame.contentWindow.postMessage({jsonrpc:'2.0',id:m.id,...response},location.origin);
   if (!result.isError) frame.contentWindow.postMessage({jsonrpc:'2.0',method:'ui/notifications/tool-result',params:result},location.origin);
  } finally { frame.dataset.toolCallInFlight='false'; }
 }
});
document.getElementById('cached').onclick = async () => {
 const run=document.getElementById('cached'); run.disabled=true;
 const doc=()=>frame.contentDocument, title=()=>doc()?.querySelector('#title')?.textContent;
 const check=(ok,message)=>{if(!ok)throw new Error(message);};
 const quantityText=id=>doc()?.querySelector('.product-action-row[data-product-id="'+id+'"] [data-viewer-component="product-quantity"]')?.textContent?.trim();
 const wait=async predicate=>{const until=Date.now()+15000;while(!predicate()){if(Date.now()>until)throw new Error('Timed out: '+(doc()?.querySelector('main')?.innerText||'no viewer main'));await new Promise(r=>setTimeout(r,25));}};
 try {
  await fetch('/reset',{method:'POST'}); widgetCalls.length=0; widgetResults.length=0; initialized=false;
  const prepared=await call({name:'start_product_review',arguments:{items:[{product_id:1,quantity:2},{product_id:3,quantity:1}]}});
  const exact=prepared.structuredContent?.review;
  check(exact?.draftId&&exact?.reviewContextId,'Could not prepare exact cached draft');
  const before=await fetch('/stats').then(r=>r.json());
  await fetch('/provider-unavailable',{method:'POST'});
  transcript=await display(prepared);
  check(!transcript.isError&&transcript.structuredContent?.review?.draftId===exact.draftId&&transcript.structuredContent.review.reviewContextId===exact.reviewContextId,'Cached display did not preserve the exact draft');
  frame.src='/viewer'; await wait(()=>initialized); publish();
  await wait(()=>widgetResults.some(result=>result.name==='update_product_review'&&!result.isError&&result.structuredContent?.review?.draftId===exact.draftId&&result.structuredContent.review.reviewContextId===exact.reviewContextId));
  await wait(()=>title()==='Your grocery draft'&&quantityText(1)==='2 ×');
  const wrong=await call({name:'update_product_review',arguments:{action:{kind:'show'},draft_id:'00000000-0000-4000-8000-000000000099',review_context_id:exact.reviewContextId}});
  check(wrong.isError===true,'Wrong cached draft target was accepted');
  const after=await fetch('/stats').then(r=>r.json());
  check(after.providerAuthCalls===before.providerAuthCalls&&after.providerReads===before.providerReads,'Cached display attempted a provider authentication or read');
  check(after.basketWrites===before.basketWrites&&after.nativeListWrites===before.nativeListWrites,'Cached display wrote to the provider');
  const widgetCallCount=widgetCalls.length;
  await fetch('/restart',{method:'POST'});
  const refresh=[...doc().querySelectorAll('button')].find(button=>button.textContent.trim()==='Refresh this draft');
  check(refresh&&!refresh.disabled,'Cached card was missing its refresh action'); refresh.click();
  await wait(()=>widgetResults.at(-1)?.structuredContent?.unavailable===true);
  const recreate=()=>[...doc().querySelectorAll('[role="dialog"] button')].find(button=>button.textContent.trim()==='Recreate draft in conversation');
  await wait(()=>recreate());
  check(conversationMessages===0&&widgetCalls.length===widgetCallCount+1,'Missing draft dispatched recreation without a tap');
  recreate().click(); recreate()?.click();
  await wait(()=>conversationMessages===1);
  check(widgetCalls.length===widgetCallCount+1,'Card made an extra tool call while handing off recreation');
  const handoff=window.lastConversationMessage;
  const items=JSON.parse(handoff.split('Items: ')[1]);
  check(JSON.stringify(items)===JSON.stringify(exact.items.map(({product_id,quantity})=>({product_id,quantity}))),'Recreation handoff changed the displayed selection');
  check(!handoff.includes(exact.draftId)&&!handoff.includes(exact.reviewContextId)&&handoff.includes('Do not access or modify the real basket'),'Recreation handoff carried old authority');
  const recreated=await call({name:'start_product_review',arguments:{items}});
  const shown=await display(recreated);
  check(shown.structuredContent?.review?.draftId!==exact.draftId&&shown.structuredContent?.review?.reviewContextId!==exact.reviewContextId&&JSON.stringify(shown.structuredContent?.review?.items.map(({product_id,quantity})=>({product_id,quantity})))===JSON.stringify(items),'Host follow-up did not open a new exact draft');
  const finalStats=await fetch('/stats').then(r=>r.json());
  check(finalStats.basketWrites===0&&finalStats.nativeListWrites===0&&finalStats.basketReads===0,'Recreation consulted the real basket or changed a saved list');
  status.textContent='PASS: cached read survived outage; expired draft recreated by explicit host handoff';
 } catch(error){status.textContent='FAIL: '+error.message+' | screen: '+(title()||'unavailable')+' | calls: '+JSON.stringify(widgetCalls.map(call=>({name:call.name,action:call.arguments.action?.kind,draft_id:call.arguments.draft_id})))+' | results: '+JSON.stringify(widgetResults.map(result=>({name:result.name,isError:result.isError,text:result.text})));} finally{run.disabled=false;}
};
// Runs against the actual iframe DOM, MCP transport, and fake native-list provider.
document.getElementById('run').onclick = async () => {
 const run=document.getElementById('run'); run.disabled=true;
 status.textContent='Checking saved-list draft loading';
 const doc=()=>frame.contentDocument, title=()=>doc()?.querySelector('#title')?.textContent;
 const text=()=>doc()?.querySelector('main')?.textContent||'';
 const buttons=()=>[...doc().querySelectorAll('button')], button=label=>buttons().find(b=>b.textContent.trim()===label);
 const check=(ok,message)=>{if(!ok)throw new Error(message);};
 const wait=async predicate=>{const until=Date.now()+15000;while(!predicate()){if(Date.now()>until)throw new Error('Timed out: '+(doc()?.querySelector('main')?.innerText||'no viewer main'));await new Promise(r=>setTimeout(r,25));}};
 try {
  await fetch('/reset',{method:'POST'}); widgetCalls.length=0; widgetResults.length=0; initialized=false;
  transcript=await display(await call({name:'start_product_review',arguments:{shopping_list_id:77}}));
  frame.src='/viewer'; await wait(()=>initialized); publish();
  await wait(()=>widgetResults.some(result=>result.name==='update_product_review'&&!result.isError&&result.structuredContent?.review?.draftId===transcript.structuredContent.review.draftId));
  await wait(()=>title()==='Your grocery draft'&&doc().querySelectorAll('.product-list .product-card').length===2&&button('Add 3 items to Nemlig basket · 25.00 kr')&&!button('Add 3 items to Nemlig basket · 25.00 kr').disabled);
  await wait(()=>doc().querySelectorAll('.product-action-row').length===2);
  const review=transcript.structuredContent.review;
  check(review.basketMode==='direct-basket'&&review.draftId,'Saved list was not copied into a temporary direct draft');
  check(JSON.stringify(review.items.map(item=>[item.product_id,item.quantity]))===JSON.stringify([[1,1],[2,2]]),'Loaded source contents changed');
  const stats=await fetch('/stats').then(r=>r.json());
  check(stats.nativeListWrites===0&&stats.nativeTransfers===0&&stats.basketWrites===0,'Loading a saved list wrote to Nemlig');
  check(JSON.stringify(stats.sourceItems)===JSON.stringify([[1,1],[2,2]]),'Read-only source list changed during draft load');
  check(JSON.stringify(stats.basketItems.map(item=>[item.id,item.quantity]))===JSON.stringify([[90,3]]),'Source loading changed existing basket rows');
  const row=[...doc().querySelectorAll('.product-action-row')].find(item=>item.textContent.includes('Smoke product 2'));
  const summary=row?.querySelector('[data-viewer-component="product-summary"]');
  check(summary,'Loaded source product row missing');
  check(row.querySelectorAll('button').length===1,'Draft row exposed edit actions before opening the tray');
  summary.dispatchEvent(new KeyboardEvent('keydown',{key:'F10',shiftKey:true,bubbles:true,cancelable:true}));
  await wait(()=>row.querySelector('.product-inline-actions'));
  await wait(()=>doc().activeElement===row.querySelector('.product-inline-actions'));
  doc().activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
  await wait(()=>doc().activeElement===summary);
  summary.click();
  await wait(()=>doc().querySelector('[role="dialog"]'));
  doc().querySelector('[role="dialog"] [aria-label="Back to shopping list"]').click();
  await wait(()=>!doc().querySelector('[role="dialog"]')&&doc().activeElement===summary);
  summary.dispatchEvent(new KeyboardEvent('keydown',{key:'F10',shiftKey:true,bubbles:true,cancelable:true}));
  await wait(()=>row.querySelector('.product-inline-actions'));
  row.querySelector(".product-action-quantity [aria-expanded]").click();
  const plus=()=>[...doc().querySelectorAll('.product-action-row')].find(item=>item.textContent.includes('Smoke product 2'))?.querySelector('.product-inline-actions [data-viewer-component="quantity-control"] button[aria-label^="Increase quantity"]');
  await wait(()=>plus()&&!plus().disabled);
  plus().click();
  await wait(()=>button('Refresh this draft'));
  check(button('Refresh this draft').disabled,'Refresh must preserve a queued quantity change');
  await wait(()=>widgetResults.some(result=>result.name==='update_product_review'&&result.structuredContent.review.items.some(item=>item.product_id===2&&item.quantity===3)));
  transcript.structuredContent.review=widgetResults.findLast(result=>result.name==='update_product_review').structuredContent.review;
  const editedStats=await fetch('/stats').then(r=>r.json());
  check(editedStats.nativeListWrites===0&&JSON.stringify(editedStats.sourceItems)===JSON.stringify([[1,1],[2,2]]),'Draft edit changed its read-only source');
  status.textContent='PASS: saved-list rows loaded and edited in a temporary draft; source and basket unchanged';
 } catch(error) {status.textContent='FAIL: '+error.message+' | viewer: '+(doc()?.body?.innerText||'no iframe document')+' | rows: '+JSON.stringify([...doc().querySelectorAll('.product-list .product-card')].map(row=>row.outerHTML.slice(0,250)))+' | widget calls: '+JSON.stringify(widgetCalls.map(call=>({name:call.name,action:call.arguments.action?.kind,draft_id:call.arguments.draft_id,shopping_list_id:call.arguments.shopping_list_id})))+' | results: '+JSON.stringify(widgetResults.map(result=>({name:result.name,isError:result.isError,text:result.text})));} finally {run.disabled=false;}
};
document.getElementById('flow').onclick = async () => {
 const run=document.getElementById('flow'); run.disabled=true;
 status.textContent='Checking direct bulk submission and optional save';
 const doc=()=>frame.contentDocument, title=()=>doc()?.querySelector('#title')?.textContent;
 const buttons=()=>[...doc().querySelectorAll('button')], button=label=>buttons().find(b=>b.textContent.trim()===label);
 const check=(ok,message)=>{if(!ok)throw new Error(message);};
 const quantityText=id=>doc()?.querySelector('.product-action-row[data-product-id="'+id+'"] [data-viewer-component="product-quantity"]')?.textContent?.trim();
 const wait=async predicate=>{const until=Date.now()+15000;while(!predicate()){if(Date.now()>until)throw new Error('Timed out: '+(doc()?.querySelector('main')?.innerText||'no viewer main'));await new Promise(r=>setTimeout(r,25));}};
 const click=label=>{const b=button(label);check(b&&!b.disabled,'Missing enabled control: '+label);b.click();};
 try {
  check(transcript?.structuredContent?.review?.draftId,'Run source-load smoke first');
  const draft=transcript.structuredContent.review;
  const edited=await call({name:'update_product_review_conversation',arguments:{draft_id:draft.draftId,review_context_id:draft.reviewContextId,action:{kind:'quantity',product_id:1,quantity:2}}});
  check(!edited.isError&&edited.structuredContent?.review?.draftId===draft.draftId&&edited.structuredContent.review.reviewContextId===draft.reviewContextId,'Conversation edit did not retain the exact draft identity');
  const added=await call({name:'update_product_review_conversation',arguments:{draft_id:draft.draftId,review_context_id:draft.reviewContextId,action:{kind:'add',items:[{product_id:3,quantity:1}]}}});
  check(!added.isError&&added.structuredContent?.review?.items.some(item=>item.product_id===3),'Conversation did not add the new row');
  const originalCard=doc(), originalCalls=widgetCalls.length;
  check(quantityText(1)==='1 ×'&&!quantityText(3),'Original card should still show the preceding quantities and rows');
  await wait(()=>button('Refresh this draft'));
  click('Refresh this draft');
  await wait(()=>quantityText(1)==='2 ×');
  check(doc()===originalCard&&quantityText(2)==='3 ×'&&quantityText(3)==='1 ×','Refreshed rows or quantities did not match the same draft');
  const refreshCalls=widgetCalls.slice(originalCalls);
  check(refreshCalls.length===1&&refreshCalls[0].name==='update_product_review'&&refreshCalls[0].arguments.action.kind==='show'&&refreshCalls[0].arguments.draft_id===draft.draftId&&refreshCalls[0].arguments.review_context_id===draft.reviewContextId,'Refresh did not read the exact draft once');
  const redisplayed=await call({name:'show_product_review',arguments:{draft_id:draft.draftId,review_context_id:draft.reviewContextId}});
  check(!redisplayed.isError&&redisplayed.structuredContent?.review?.draftId===draft.draftId&&redisplayed.structuredContent.review.reviewContextId===draft.reviewContextId,'Exact conversation draft could not be shown again');
  const beforeRemount=widgetResults.length;
  transcript=redisplayed; initialized=false; frame.src='/viewer'; await wait(()=>initialized); publish();
  await wait(()=>widgetResults.slice(beforeRemount).some(result=>result.name==='update_product_review'&&!result.isError&&result.structuredContent?.review?.items?.some(item=>item.product_id===1&&item.quantity===2)));
  await wait(()=>quantityText(1)==='2 ×'&&quantityText(3)==='1 ×');
  const before=await fetch('/stats').then(r=>r.json());
  click('Add 6 items to Nemlig basket · 55.00 kr');
  await wait(()=>widgetResults.some(result=>result.name==='submit_product_review'&&result.structuredContent?.result?.status==='completed'));
  const submission=widgetResults.findLast(result=>result.name==='submit_product_review');
  check(submission.structuredContent.review.submission?.status==='submitted','Bulk basket acknowledgement was not returned');
  let stats=await waitForStats(value=>value.basketWrites===1);
  check(stats.nativeListWrites===0&&stats.nativeTransfers===0,'Submit mutated a saved shopping list');
  check(stats.shoppingListCreates===0,'Submit implicitly created a shopping list');
  check(JSON.stringify(stats.basketItems.map(item=>[item.id,item.quantity]))===JSON.stringify([[90,3],[1,2],[2,3],[3,1]]),'Single bulk submit did not preserve old basket rows and add the exact reviewed rows');
  check(before.basketWrites===0&&stats.basketWrites===1,'Submit did not use exactly one bulk mutation');
  const save=button('Save current basket as shopping list');
  check(save&&!save.disabled,'Verified submit did not offer an explicit separate basket save');
  save.click();
  await wait(()=>widgetResults.some(result=>result.name==='save_basket_as_shopping_list'&&!result.isError));
  stats=await fetch('/stats').then(r=>r.json());
  check(stats.shoppingListCreates===1&&stats.nativeListWrites===0,'Explicit save did not call only the basket-to-list endpoint');
  check(stats.basketWrites===1&&JSON.stringify(stats.basketItems.map(item=>[item.id,item.quantity]))===JSON.stringify([[90,3],[1,2],[2,3],[3,1]]),'Saving the whole basket changed or cleared its contents');
  check(JSON.stringify(stats.sourceItems)===JSON.stringify([[1,1],[2,2]]),'Submission or save changed the loaded source list');
  status.textContent='PASS: one additive bulk submit preserved the basket; separate save preserved it again';
 } catch(error){status.textContent='FAIL: '+error.message+' | screen: '+(doc()?.body?.innerText||'unavailable')+' | calls: '+JSON.stringify(widgetCalls.map(call=>call.name))+' | results: '+JSON.stringify(widgetResults.map(result=>({name:result.name,isError:result.isError,text:result.text,review:result.structuredContent?.review?.submission})));} finally{run.disabled=false;}
};
document.getElementById('alternatives').onclick = async () => {
 const run=document.getElementById('alternatives'); run.disabled=true;
 status.textContent='Checking alternatives comparison';
 const doc=()=>frame.contentDocument, title=()=>doc()?.querySelector('#title')?.textContent;
 const buttons=()=>[...doc().querySelectorAll('button')], button=label=>buttons().find(b=>b.textContent.trim()===label);
 const check=(ok,message)=>{if(!ok)throw new Error(message);};
 const wait=async predicate=>{const until=Date.now()+15000;while(!predicate()){if(Date.now()>until)throw new Error('Timed out: '+(doc()?.querySelector('main')?.innerText||'no viewer main'));await new Promise(r=>setTimeout(r,25));}};
 const click=label=>{const b=button(label);check(b&&!b.disabled,'Missing enabled control: '+label);b.click();};
 try {
  await fetch('/reset',{method:'POST'}); widgetCalls.length=0; initialized=false;
  transcript=await display(await call({name:'start_product_review',arguments:{items:[{product_id:1,quantity:2},{product_id:2,quantity:1}]}})); frame.src='/viewer'; await wait(()=>initialized&&doc()?.querySelector('main.viewer')); publish();
  await wait(()=>title()==='Your grocery draft'&&doc().querySelectorAll('.product-list .product-card').length===2);
  const draft=transcript.structuredContent.review;
  const targetArgs={draft_id:draft.draftId,review_context_id:draft.reviewContextId};
  const before=await call({name:'update_product_review',arguments:{...targetArgs,action:{kind:'show'}}});
  const target=[...doc().querySelectorAll('.product-list .product-card')].find(row=>row.textContent.includes('Smoke product 1')); check(target,'Product missing');
  const row=target.closest('.product-action-row'); check(row,'Product row missing'); const trigger=row.querySelector('[data-viewer-component="product-summary"]'); check(trigger,'Product summary missing'); trigger.dispatchEvent(new KeyboardEvent('keydown',{key:'F10',shiftKey:true,bubbles:true,cancelable:true})); await wait(()=>doc().querySelector('.product-inline-actions'));
  const beforeMenu=widgetCalls.length; const find=[...doc().querySelectorAll('.product-inline-actions button')].find(item=>item.getAttribute('aria-label')==='Find alternatives'); check(find,'Find alternative action missing'); find.click(); await wait(()=>title()==='Find an alternative');
  check(widgetCalls.length===beforeMenu+1&&widgetCalls.at(-1).arguments.action.kind==='alternatives','Alternative view did not use the read-only search action');
  const unchanged=(await call({name:'update_product_review',arguments:{...targetArgs,action:{kind:'show'}}})).structuredContent.review;
  check(JSON.stringify(unchanged.items.map(i=>[i.product_id,i.quantity,i.state]))===JSON.stringify(before.structuredContent.review.items.map(i=>[i.product_id,i.quantity,i.state])),'Opening alternatives changed the temporary draft');
  const query=doc().querySelector('#alternative-query'); check(query,'Alternative search missing');
  Object.getOwnPropertyDescriptor(doc().defaultView.HTMLInputElement.prototype,'value').set.call(query,'unavailable');
  query.dispatchEvent(new Event('input',{bubbles:true})); query.form.requestSubmit();
  await wait(()=>doc().querySelector('.alternative-options')?.textContent.includes('Smoke product 4'));
  const back=button('Back to draft'); check(back,'Back control missing'); back.click(); await wait(()=>title()==='Your grocery draft');
  const original=[...doc().querySelectorAll('.product-action-row')].find(item=>item.getAttribute('data-product-id')==='1');
  const originalSummary=original?.querySelector('[data-viewer-component="product-summary"]'); check(originalSummary,'Original product summary missing after alternatives');
  originalSummary.dispatchEvent(new KeyboardEvent('keydown',{key:'F10',shiftKey:true,bubbles:true,cancelable:true}));
  await wait(()=>original.querySelector('.product-inline-actions'));
  original.querySelector(".product-action-quantity [aria-expanded]").click();
  await wait(()=>original.querySelector('[aria-label="Remove product"]'));
  original.querySelector('[aria-label="Remove product"]').click();
  await wait(()=>!doc().querySelector('.product-action-row[data-product-id="1"]'));
  check(doc().activeElement?.isConnected&&doc().activeElement?.closest('.viewer'),'Removing a product lost focus outside the viewer');
  check((await fetch('/stats').then(r=>r.json())).basketWrites===0,'Alternative navigation wrote to Nemlig');
  status.textContent='PASS: alternative search/navigation leaves the temporary draft unchanged; provider basket writes 0';
 } catch(error){status.textContent='FAIL: '+error.message+' | screen: '+(title()||'unavailable')+' | widget calls: '+JSON.stringify(widgetCalls);} finally{run.disabled=false;}
};
document.getElementById('uncertain').onclick = async () => {
 const run=document.getElementById('uncertain'); run.disabled=true;
 status.textContent='Checking uncertain direct Submit';
 const doc=()=>frame.contentDocument, text=()=>doc()?.querySelector('main')?.textContent||'';
 const wait=async predicate=>{const until=Date.now()+15000;while(!predicate()){if(Date.now()>until)throw new Error('Timed out: '+text());await new Promise(r=>setTimeout(r,25));}};
 const check=(ok,message)=>{if(!ok)throw new Error(message);};
 try {
  await fetch('/reset',{method:'POST'}); widgetCalls.length=0; widgetResults.length=0; initialized=false;
  transcript=await display(await call({name:'start_product_review',arguments:{items:[{product_id:1,quantity:1}]}}));
  frame.src='/viewer'; await wait(()=>initialized&&doc()?.querySelector('main.viewer')); publish();
  await wait(()=>doc()?.querySelectorAll('.product-list .product-card').length===1&&text().includes('Smoke product 1'));
  const stale=transcript;
  await fetch('/uncertain-next',{method:'POST'});
  await wait(()=>[...doc().querySelectorAll('button')].some(button=>button.textContent.trim().startsWith('Add 1 item to Nemlig basket')&&!button.disabled));
  const submit=[...doc().querySelectorAll('button')].find(button=>button.textContent.trim().startsWith('Add 1 item to Nemlig basket'));
  check(submit&&!submit.disabled,'Direct draft did not offer Submit');
  const frameHeight=frame.style.height;
  let release;
  pendingSubmission=new Promise(resolve=>{release=resolve;});
  try {
   frame.style.height='220px';
   submit.scrollIntoView({block:'end'});
   submit.click();
   await wait(()=>widgetCalls.some(call=>call.name==='submit_product_review'));
   check(submit.disabled&&submit.textContent.trim()==='Adding to Nemlig basket…'&&submit.querySelector('.progress-spinner'),'Pending Submit lost progress at the action');
   const bounds=submit.getBoundingClientRect();
   check(bounds.top>=0&&bounds.bottom<=frame.contentWindow.innerHeight+1,'Pending Submit scrolled out of view');
   check(doc().querySelectorAll('[role="status"][aria-live="polite"]').length===1,'Pending Submit needs one live announcement');
  } finally {release(); pendingSubmission=undefined; frame.style.height=frameHeight;}
  await wait(()=>widgetResults.some(result=>result.name==='submit_product_review'));
  const stats=await fetch('/stats').then(r=>r.json());
  check(stats.basketWrites===1&&stats.simulatedSubmissions===1,'Uncertain Submit did not make exactly one provider attempt');
  await wait(()=>doc()?.querySelector('.submission-recovery-dialog')?.textContent.includes('Check your Nemlig basket')&&!doc()?.querySelector('main.viewer[aria-busy="true"]'));
  let staleDelivered=false;
  const child=frame.contentWindow;
  const onStale=event=>{
   if(event.source===window&&event.data?.method==='ui/notifications/tool-result'&&event.data.params?.structuredContent?.review?.draftId===stale.structuredContent.review.draftId)staleDelivered=true;
  };
  child.addEventListener('message',onStale);
  publish(); await wait(()=>staleDelivered);
  child.removeEventListener('message',onStale);
  await new Promise(resolve=>child.requestAnimationFrame(()=>child.requestAnimationFrame(resolve)));
  check(doc()?.querySelector('.submission-recovery-dialog')?.textContent.includes('Check your Nemlig basket'),'Stale passive output dismissed uncertain recovery');
  const repeat=[...doc().querySelectorAll('button')].find(button=>button.textContent.trim().startsWith('Add 1 item to Nemlig basket'));
  check(!repeat||repeat.disabled,'Stale passive output re-enabled an uncertain Submit');
  check((await fetch('/stats').then(r=>r.json())).basketWrites===1,'Passive output retried an uncertain Submit');
  initialized=false; frame.src='/viewer'; await wait(()=>initialized&&doc()?.querySelector('main.viewer')); transcript=stale; publish();
  await wait(()=>text().includes('A previous addition needs checking'));
  const remounted=[...doc().querySelectorAll('button')].find(button=>button.textContent.trim().startsWith('Add 1 item to Nemlig basket'));
  check(!remounted||remounted.disabled,'Remount re-enabled an uncertain Submit');
  check((await fetch('/stats').then(r=>r.json())).basketWrites===1,'Remount retried an uncertain Submit');
  status.textContent='PASS: uncertain direct Submit attempted once; stale output and remount could not replay it';
 } catch(error){status.textContent='FAIL: '+error.message+' | screen: '+text()+' | calls: '+JSON.stringify(widgetCalls.map(call=>call.name))+' | results: '+JSON.stringify(widgetResults.map(result=>({name:result.name,isError:result.isError,text:result.text})));} finally{run.disabled=false;}
};
</script></body></html>`;
const server = createServer((req, res) => {
  if (req.url === "/mcp") {
    void mcpHandler(req, res);
    return;
  }
  if (req.url === "/mcp-concurrent") {
    void concurrentMcpHandler(req, res);
    return;
  }
  // Fixture routes share reset counters and durable storage; MCP owns the behavior under test.
  // fallow-ignore-next-line complexity
  void (async () => {
    if (req.url === "/") {
      res.setHeader("content-type", "text/html; charset=utf-8");
      res.end(page);
      return;
    }
    if (req.url === "/viewer") {
      const resource = (
        await client.readResource({ uri: PRODUCT_VIEWER_RESOURCE_URI })
      ).contents[0];
      res.setHeader("content-type", "text/html");
      res.end(
        resource && "text" in resource ? resource.text : "Missing viewer",
      );
      return;
    }
    if (req.url === "/restart" && req.method === "POST") {
      reviews = new ProductReviewService(catalogue);
      current = makeServer();
      basketReads = 0;
      directWrites = 0;
      simulatedSubmissions = 0;
      nextSubmissionStatus = "submitted";
      unknownPriceScenario = false;
      providerAvailable = true;
      providerAuthCalls = 0;
      providerReads = 0;
      res.end("restart");
      return;
    }
    if (req.url === "/reset" && req.method === "POST") {
      stored.clear();
      releaseProductRead?.();
      deferProductRead = false;
      notifyProductRead = undefined;
      releaseProductRead = undefined;
      deferredEdit = undefined;
      deferredEditFailure = undefined;
      reviews = new ProductReviewService(catalogue);
      current = makeServer();
      basketReads = 0;
      directWrites = 0;
      nativeTransfers = 0;
      shoppingListCreates = 0;
      shoppingListUpdates = 0;
      nativeListWrites = 0;
      simulatedSubmissions = 0;
      nextSubmissionStatus = "submitted";
      unknownPriceScenario = false;
      providerAvailable = true;
      providerAuthCalls = 0;
      providerReads = 0;
      nextShoppingListId = 1;
      shoppingLists.clear();
      shoppingLists.set(77, {
        id: 77,
        name: "Read-only source",
        items: new Map([
          [1, 1],
          [2, 2],
        ]),
      });
      currentBasket = {
        items: [
          { id: 90, name: "Existing basket item", quantity: 3, total: 30 },
        ],
        productsPrice: 30,
        deliveryPrice: 0,
        numberOfProducts: 3,
        deliveryTime: "smoke",
      };
      res.end("reset");
      return;
    }
    if (req.url === "/defer-edit" && req.method === "POST") {
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(Buffer.from(chunk));
        if (Buffer.concat(chunks).length > 16384) {
          throw new Error("Input too large");
        }
      }
      const input = JSON.parse(Buffer.concat(chunks).toString()) as {
        name: string;
        arguments: Record<string, unknown>;
      };
      const started = new Promise<void>((resolve) => {
        notifyProductRead = resolve;
      });
      const failBeforeHydration = (failure: unknown) => {
        if (deferredEditFailure !== undefined) {
          return;
        }
        deferredEditFailure = failure;
        notifyProductRead?.();
      };
      const startTimeout = setTimeout(() => {
        failBeforeHydration(
          new Error("Deferred edit did not begin product hydration"),
        );
      }, 5_000);
      deferProductRead = true;
      deferredEdit = callConcurrentTool(input);
      void deferredEdit.then(
        (result) => {
          const toolResult = result as {
            content?: Array<{ text?: unknown; type?: unknown }>;
            isError?: unknown;
          };
          if (toolResult.isError === true) {
            const detail = toolResult.content
              ?.filter((entry) => entry.type === "text")
              .map((entry) =>
                typeof entry.text === "string" ? entry.text : "",
              )
              .filter(Boolean)
              .join(" ");
            failBeforeHydration(
              new Error(
                `Deferred edit MCP error: ${detail || "unknown error"}`,
              ),
            );
            return;
          }
          if (releaseProductRead === undefined) {
            failBeforeHydration(
              new Error("Deferred edit completed before product hydration"),
            );
          }
        },
        (error: unknown) => {
          failBeforeHydration(error);
        },
      );
      await started;
      clearTimeout(startTimeout);
      if (deferredEditFailure) {
        deferProductRead = false;
        notifyProductRead = undefined;
        releaseProductRead = undefined;
        res.statusCode = 500;
        res.end(
          `Deferred edit failed before hydration: ${deferredEditFailure instanceof Error ? deferredEditFailure.message : "unknown error"}`,
        );
        return;
      }
      res.end("deferred");
      return;
    }
    if (req.url === "/release-edit" && req.method === "POST") {
      releaseProductRead?.();
      const result = await deferredEdit;
      deferProductRead = false;
      notifyProductRead = undefined;
      releaseProductRead = undefined;
      deferredEdit = undefined;
      deferredEditFailure = undefined;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(result));
      return;
    }
    if (req.url === "/provider-unavailable" && req.method === "POST") {
      providerAvailable = false;
      res.end("disabled");
      return;
    }
    if (req.url === "/unknown-price" && req.method === "POST") {
      unknownPriceScenario = true;
      res.end("enabled");
      return;
    }
    if (req.url === "/change-list" && req.method === "POST") {
      const list = shoppingLists.get(1);
      if (!list) {
        throw new Error("Synthetic shopping list is missing");
      }
      list.items.set(2, 3);
      res.end("changed");
      return;
    }
    if (req.url === "/uncertain-next" && req.method === "POST") {
      nextSubmissionStatus = "uncertain";
      res.end("enabled");
      return;
    }
    if (req.url === "/stats") {
      res.setHeader("content-type", "application/json");
      res.end(
        JSON.stringify({
          providerBasketCalls: basketReads + directWrites + nativeTransfers,
          basketReads,
          basketWrites: directWrites,
          nativeTransfers,
          basketItems: currentBasket.items,
          sourceItems: [...(shoppingLists.get(77)?.items ?? [])],
          shoppingListCount: shoppingLists.size,
          shoppingListCreates,
          shoppingListUpdates,
          nativeListWrites,
          simulatedSubmissions,
          providerAuthCalls,
          providerReads,
        }),
      );
      return;
    }
    if (req.url === "/call" && req.method === "POST") {
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(Buffer.from(chunk));
        if (Buffer.concat(chunks).length > 16384) {
          throw new Error("Input too large");
        }
      }
      const input = JSON.parse(Buffer.concat(chunks).toString()) as {
        name: string;
        arguments: Record<string, unknown>;
      };
      if (
        ![
          "start_product_review",
          "show_product_review",
          "update_product_review",
          "submit_product_review",
          "update_product_review_conversation",
          "submit_product_review_conversation",
          "save_basket_as_shopping_list",
        ].includes(input.name)
      ) {
        throw new Error("Unexpected tool call in this smoke");
      }
      const result = await client.callTool({
        ...input,
        _meta: { "openai/session": "review-ui-smoke-conversation" },
      });
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(result));
      return;
    }
    res.statusCode = 404;
    res.end();
  })().catch(() => {
    res.statusCode = 500;
    res.end("Smoke request failed");
  });
});
server.listen(0, "127.0.0.1");
await new Promise<void>((resolve) => server.once("listening", resolve));
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const isSmokeCallResponse = (response: {
  request(): { method(): string };
  url(): string;
}) =>
  [
    response.url() === `${origin}/call`,
    response.request().method() === "POST",
  ].every(Boolean);
type SmokeReviewTarget = {
  draftId: string;
  reviewContextId: string;
};
type SmokeToolCallRequest = {
  arguments?: {
    action?: { kind?: unknown };
    draft_id?: unknown;
    review_context_id?: unknown;
  };
  name?: unknown;
};
const isExactDraftShowRequest = (
  request: SmokeToolCallRequest,
  target: SmokeReviewTarget,
) => {
  if (request.name !== "update_product_review" || !request.arguments) {
    return false;
  }
  return [
    request.arguments.action?.kind === "show",
    request.arguments.draft_id === target.draftId,
    request.arguments.review_context_id === target.reviewContextId,
  ].every(Boolean);
};
const callConcurrentTool = async (input: {
  name: string;
  arguments: Record<string, unknown>;
}) => {
  const concurrentClient = new Client(
    { name: "review-ui-smoke-concurrent", version: "1" },
    { versionNegotiation: { mode: { pin: "2026-07-28" } } },
  );
  await concurrentClient.connect(
    new StreamableHTTPClientTransport(new URL("/mcp-concurrent", origin)),
  );
  try {
    return await concurrentClient.callTool({
      ...input,
      _meta: { "openai/session": "review-ui-smoke-conversation" },
    });
  } finally {
    await concurrentClient.close();
  }
};
await client.connect(
  new StreamableHTTPClientTransport(new URL("/mcp", origin)),
);
console.log(`Review UI smoke: ${origin}`);
const browser = await chromium.launch({ headless: true, channel: "chrome" });
try {
  const browserContext = await browser.newContext({
    viewport: { width: 375, height: 860 },
  });
  await installViewerAssetFixture(browserContext, viewerGeneration);
  const browserPage = await browserContext.newPage();
  browserPage.on("pageerror", (error) =>
    console.error("browser page error", error),
  );
  browserPage.on("console", (message) => {
    if (message.type() === "error") {
      console.error("browser console error", message.text());
    }
  });
  browserPage.setDefaultTimeout(10_000);
  browserPage.setDefaultNavigationTimeout(10_000);
  await browserPage.goto(origin, { waitUntil: "domcontentloaded" });
  const status = browserPage.locator("#status");
  const waitForResult = async (phase: string) => {
    await browserPage.waitForFunction(
      () =>
        /^(PASS|FAIL):/.test(
          document.querySelector("#status")?.textContent ?? "",
        ),
      undefined,
      { timeout: 90_000 },
    );
    const result = await status.textContent();
    if (!result?.startsWith("PASS:")) {
      throw new Error(`${phase} failed: ${result}`);
    }
    console.log(`${phase}: ${result}`);
  };
  await browserPage.locator("#cached").click();
  await waitForResult("MCP adapter cached direct-draft outage flow");
  await browserPage.locator("#run").click();
  await waitForResult("MCP adapter saved-list load flow");
  await browserPage.emulateMedia({ reducedMotion: "reduce" });
  const reducedMotionTransition = await browserPage
    .frameLocator("#viewer")
    .locator(".product-action-row > .product-card")
    .first()
    .evaluate((card) => getComputedStyle(card).transitionDuration);
  if (reducedMotionTransition !== "0s") {
    throw new Error(
      `Product action motion ignored reduced-motion preference: ${reducedMotionTransition}`,
    );
  }
  await browserPage.emulateMedia({ reducedMotion: "no-preference" });
  await browserPage.locator("#flow").click();
  await waitForResult("MCP adapter continuous flow");
  await browserPage.locator("#alternatives").click();
  await waitForResult("MCP adapter alternatives comparison");
  const stats = await browserPage.evaluate(async () =>
    fetch("/stats").then(
      async (response) =>
        (await response.json()) as {
          providerBasketCalls: number;
          basketWrites: number;
        },
    ),
  );
  if (stats.basketWrites !== 0 || directWrites !== 0) {
    throw new Error(
      `Fake provider basket write boundary crossed: ${JSON.stringify(stats)}`,
    );
  }
  await browserPage.locator("#uncertain").click();
  await waitForResult("MCP adapter uncertain submission");
  await fetch(new URL("/reset", origin), { method: "POST" });
  const directReview = (result: { structuredContent?: unknown }) =>
    (
      result.structuredContent as
        | {
            review?: {
              draftId?: string;
              reviewContextId?: string;
              operationStatus?: "editing" | "submitting";
              items?: Array<{ product_id: number; quantity: number }>;
            };
          }
        | undefined
    )?.review;
  const mountViewer = async (result: unknown) => {
    await browserPage.evaluate((toolOutput) => {
      const frame = document.querySelector<HTMLIFrameElement>("#viewer");
      if (!frame) {
        throw new Error("Viewer iframe is missing");
      }
      (
        window as typeof window & {
          setSmokeTranscript?: (value: unknown) => void;
        }
      ).setSmokeTranscript?.(toolOutput);
      frame.dataset.initialized = "";
      frame.src = "/viewer";
    }, result);
    await browserPage.waitForFunction(
      () =>
        document.querySelector<HTMLIFrameElement>("#viewer")?.dataset
          .initialized === "true",
    );
    await browserPage.frameLocator("#viewer").locator("main.viewer").waitFor();
  };
  const startedBusy = await client.callTool({
    name: "start_product_review",
    arguments: { items: [{ product_id: 1, quantity: 1 }] },
    _meta: { "openai/session": "review-ui-smoke-conversation" },
  });
  const startedBusyReview = directReview(startedBusy);
  if (!startedBusyReview?.draftId || !startedBusyReview.reviewContextId) {
    throw new Error("In-progress display smoke could not start a direct draft");
  }
  const emptiedBusy = await client.callTool({
    name: "update_product_review_conversation",
    arguments: {
      draft_id: startedBusyReview.draftId,
      review_context_id: startedBusyReview.reviewContextId,
      action: { kind: "remove", product_ids: [1] },
    },
    _meta: { "openai/session": "review-ui-smoke-conversation" },
  });
  const busyReview = directReview(emptiedBusy);
  if (!busyReview?.draftId || !busyReview.reviewContextId) {
    throw new Error(
      "In-progress display smoke could not empty the exact draft",
    );
  }
  const busyTarget: SmokeReviewTarget = {
    draftId: busyReview.draftId,
    reviewContextId: busyReview.reviewContextId,
  };
  const shownBusy = await client.callTool({
    name: "show_product_review",
    arguments: {
      draft_id: busyReview.draftId,
      review_context_id: busyReview.reviewContextId,
    },
    _meta: { "openai/session": "review-ui-smoke-conversation" },
  });
  await mountViewer(shownBusy);
  const deferredResponse = await fetch(new URL("/defer-edit", origin), {
    method: "POST",
    body: JSON.stringify({
      name: "update_product_review_conversation",
      arguments: {
        draft_id: busyReview.draftId,
        review_context_id: busyReview.reviewContextId,
        action: { kind: "add", items: [{ product_id: 2, quantity: 1 }] },
      },
    }),
  });
  if (!deferredResponse.ok) {
    throw new Error(await deferredResponse.text());
  }
  const duringEdit = await client.callTool({
    name: "update_product_review",
    arguments: {
      draft_id: busyReview.draftId,
      review_context_id: busyReview.reviewContextId,
      action: { kind: "show" },
    },
    _meta: { "openai/session": "review-ui-smoke-conversation" },
  });
  if (directReview(duringEdit)?.draftId !== busyReview.draftId) {
    throw new Error("In-progress display returned a different draft");
  }
  await mountViewer(duringEdit);
  const busyFrame = browserPage.frameLocator("#viewer");
  await busyFrame.getByText("Draft update in progress").waitFor();
  const pendingAdd = busyFrame.getByRole("button", {
    name: /^Add .*to Nemlig basket/u,
  });
  if ((await pendingAdd.count()) !== 0) {
    throw new Error("Empty in-progress draft rendered a basket addition");
  }
  const refresh = busyFrame.getByRole("button", { name: "Refresh this draft" });
  if (await refresh.isDisabled()) {
    throw new Error("In-progress draft hid its exact refresh action");
  }
  const firstRefreshResponse = browserPage.waitForResponse(
    (response) => {
      if (!isSmokeCallResponse(response)) {
        return false;
      }
      return isExactDraftShowRequest(
        response.request().postDataJSON() as SmokeToolCallRequest,
        busyTarget,
      );
    },
    { timeout: 10_000 },
  );
  await refresh.click();
  const firstRefresh = (await firstRefreshResponse).json() as Promise<{
    structuredContent?: unknown;
  }>;
  const pendingRefresh = directReview(await firstRefresh);
  if (pendingRefresh?.operationStatus !== "editing") {
    throw new Error(
      "First exact refresh did not return the pending edit state",
    );
  }
  await browserPage.waitForFunction(
    () =>
      document.querySelector<HTMLIFrameElement>("#viewer")?.dataset
        .toolCallInFlight === "false",
  );
  await fetch(new URL("/release-edit", origin), { method: "POST" });
  await refresh.click();
  await busyFrame.locator('.product-action-row[data-product-id="2"]').waitFor();
  const settledSubmit = busyFrame.getByRole("button", {
    name: /^Add .*to Nemlig basket/u,
  });
  if (
    (await settledSubmit.count()) !== 1 ||
    (await settledSubmit.isDisabled())
  ) {
    throw new Error(
      "Completed exact refresh did not enable the single Add action",
    );
  }
  const settled = await client.callTool({
    name: "show_product_review",
    arguments: {
      draft_id: busyReview.draftId,
      review_context_id: busyReview.reviewContextId,
    },
    _meta: { "openai/session": "review-ui-smoke-conversation" },
  });
  const settledReview = directReview(settled);
  if (!settledReview?.items) {
    throw new Error(
      "In-progress display smoke could not refresh the exact draft",
    );
  }
  const completedElsewhere = await client.callTool({
    name: "submit_product_review_conversation",
    arguments: {
      draft_id: busyReview.draftId,
      review_context_id: busyReview.reviewContextId,
      submission_id: "88888888-8888-4888-8888-888888888888",
      reviewed_list: {
        name: "Smoke draft",
        items: settledReview.items.map(({ product_id, quantity }) => ({
          product_id,
          quantity,
        })),
      },
    },
    _meta: { "openai/session": "review-ui-smoke-conversation" },
  });
  if (
    directReview(completedElsewhere) === undefined ||
    (
      completedElsewhere.structuredContent as {
        result?: { replayed?: boolean };
      }
    ).result?.replayed !== false
  ) {
    throw new Error("Second-card direct submission was not confirmed");
  }
  await busyFrame
    .getByRole("button", { name: /^Add .*to Nemlig basket/u })
    .click();
  await busyFrame
    .getByText("Previous submission completed; nothing was added again.")
    .waitFor();
  if (
    await busyFrame
      .getByText("We could not verify the addition")
      .isVisible()
      .catch(() => false)
  ) {
    throw new Error("Verified replay opened uncertain submission recovery");
  }
  const replayStats = (await fetch(new URL("/stats", origin)).then((response) =>
    response.json(),
  )) as { basketWrites: number; simulatedSubmissions: number };
  if (
    replayStats.basketWrites !== 1 ||
    replayStats.simulatedSubmissions !== 1
  ) {
    throw new Error(
      `Verified replay repeated the provider write: ${JSON.stringify(replayStats)}`,
    );
  }
  console.log(
    "MCP adapter in-progress display and durable replay: disabled conflicting controls, exact refresh, one provider write",
  );
  await fetch(new URL("/reset", origin), { method: "POST" });
  await fetch(new URL("/uncertain-next", origin), { method: "POST" });
  const started = await client.callTool({
    name: "start_product_review",
    arguments: { items: [{ product_id: 7, quantity: 2 }] },
    _meta: { "openai/session": "review-ui-smoke-conversation" },
  });
  const startedReview = (
    started.structuredContent as
      | {
          review?: {
            draftId: string;
            reviewContextId: string;
            shoppingListName?: string;
          };
        }
      | undefined
  )?.review;
  if (!startedReview?.draftId || !startedReview.reviewContextId) {
    throw new Error("Ambiguous submission smoke could not start a draft");
  }
  const displayed = await client.callTool({
    name: "show_product_review",
    arguments: {
      draft_id: startedReview.draftId,
      review_context_id: startedReview.reviewContextId,
    },
    _meta: { "openai/session": "review-ui-smoke-conversation" },
  });
  const displayedReview = (
    displayed.structuredContent as
      | {
          review?: {
            draftId: string;
            reviewContextId: string;
            shoppingListName?: string;
          };
        }
      | undefined
  )?.review;
  if (!displayedReview?.draftId || !displayedReview.reviewContextId) {
    throw new Error("Ambiguous submission smoke could not start a draft");
  }
  const edited = await client.callTool({
    name: "update_product_review_conversation",
    arguments: {
      draft_id: displayedReview.draftId,
      review_context_id: displayedReview.reviewContextId,
      action: { kind: "quantity", product_id: 7, quantity: 3 },
    },
    _meta: { "openai/session": "review-ui-smoke-conversation" },
  });
  const editedReview = (
    edited.structuredContent as
      | {
          review?: {
            draftId: string;
            reviewContextId: string;
            shoppingListName?: string;
          };
        }
      | undefined
  )?.review;
  if (!editedReview?.draftId || !editedReview.reviewContextId) {
    throw new Error("Ambiguous submission smoke could not edit a draft");
  }
  const redisplayed = await client.callTool({
    name: "show_product_review",
    arguments: {
      draft_id: editedReview.draftId,
      review_context_id: editedReview.reviewContextId,
    },
    _meta: { "openai/session": "review-ui-smoke-conversation" },
  });
  const review = (
    redisplayed.structuredContent as
      | {
          review?: {
            draftId: string;
            reviewContextId: string;
            shoppingListName?: string;
          };
        }
      | undefined
  )?.review;
  if (!review?.draftId || !review.reviewContextId) {
    throw new Error("Ambiguous submission smoke could not redisplay a draft");
  }
  const submit = () =>
    client.callTool({
      name: "submit_product_review_conversation",
      arguments: {
        draft_id: review.draftId,
        review_context_id: review.reviewContextId,
        submission_id: "77777777-7777-4777-8777-777777777777",
        reviewed_list: {
          name: review.shoppingListName ?? "Smoke draft",
          items: [{ product_id: 7, quantity: 3 }],
        },
      },
      _meta: { "openai/session": "review-ui-smoke-conversation" },
    });
  if (!(await submit()).isError || !(await submit()).isError) {
    throw new Error("Ambiguous submission or its replay was not fenced");
  }
  const afterUncertain = (await fetch(new URL("/stats", origin)).then(
    (response) => response.json(),
  )) as { basketWrites: number; basketItems: Basket["items"] };
  if (
    afterUncertain.basketWrites !== 1 ||
    JSON.stringify(
      afterUncertain.basketItems.map(({ id, quantity }) => [id, quantity]),
    ) !==
      JSON.stringify([
        [90, 3],
        [7, 3],
      ])
  ) {
    throw new Error(
      `Ambiguous MCP submission replayed or lost basket rows: ${JSON.stringify(afterUncertain)}`,
    );
  }
  console.log(
    "MCP adapter ambiguous submit: one provider write, replay fenced",
  );
} finally {
  await browser.close();
  await client.close();
  await closeViewerSmokeServer(server);
  globalThis.fetch = originalFetch;
}
console.log(
  "MCP adapter browser smoke passed: read-only saved-list load, one bulk basket add, separate whole-basket save, basket preservation, alternatives, and uncertain no-replay in both UI and MCP.",
);
