import assert from "node:assert/strict";
import test from "node:test";
import { observeVisibleDraft } from "./draft-revalidation.js";

test("visible checks stop while idle, offscreen, hidden, and after unmount", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const doc = Object.assign(new EventTarget(), {
    hidden: false,
    documentElement: {},
  });
  const win = new EventTarget();
  let intersect: (visible: boolean) => void = () =>
    assert.fail("Observer unavailable");
  class Observer {
    constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
      intersect = (visible) => callback([{ isIntersecting: visible }]);
    }
    observe() {}
    disconnect() {}
  }
  for (const [key, value] of Object.entries({
    document: doc,
    window: win,
    IntersectionObserver: Observer,
  })) {
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => Reflect.deleteProperty(globalThis, key));
  }
  let reads = 0;
  let editing = false;
  const { dispose } = observeVisibleDraft(
    () => {
      reads++;
    },
    () => editing,
  );
  intersect(true);
  t.mock.timers.tick(4000);
  t.mock.timers.tick(12000);
  t.mock.timers.tick(600000);
  assert.equal(reads, 2);
  intersect(false);
  win.dispatchEvent(new Event("focus"));
  t.mock.timers.tick(600000);
  assert.equal(reads, 2);
  intersect(true);
  win.dispatchEvent(new Event("pageshow"));
  win.dispatchEvent(new Event("online"));
  t.mock.timers.tick(250);
  assert.equal(reads, 3);
  doc.hidden = true;
  doc.dispatchEvent(new Event("visibilitychange"));
  t.mock.timers.tick(600000);
  assert.equal(reads, 3);
  doc.hidden = false;
  doc.dispatchEvent(new Event("visibilitychange"));
  t.mock.timers.tick(250);
  assert.equal(reads, 4);
  editing = true;
  t.mock.timers.tick(4000);
  t.mock.timers.tick(12000);
  t.mock.timers.tick(12000);
  assert.equal(
    reads,
    7,
    "an ongoing edit keeps its visible read after the initial window",
  );
  editing = false;
  t.mock.timers.tick(12000);
  assert.equal(reads, 7, "settled drafts stop reading");
  dispose();
  win.dispatchEvent(new Event("focus"));
  t.mock.timers.tick(600000);
  assert.equal(reads, 7);
});
