// Some hosts leave an old card mounted without forwarding later conversation
// results. Check briefly while it is visible; never keep an idle draft alive.
export function observeVisibleDraft(
  check: () => void,
  isEditing: () => boolean,
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let visible = false;
  let firstAppearance = true;
  const cancel = () => clearTimeout(timer);
  const schedule = (delays: readonly number[]) => {
    cancel();
    if (!visible || document.hidden) {
      return;
    }
    timer = setTimeout(() => {
      if (visible && !document.hidden && (delays.length > 0 || isEditing())) {
        check();
        schedule(delays.slice(1));
      }
    }, delays[0] ?? 12000);
  };
  const resume = () => schedule([250, 4000, 12000]);
  const observer = new IntersectionObserver(([entry]) => {
    const returned = !visible && entry.isIntersecting;
    visible = entry.isIntersecting;
    if (returned) {
      // The initial connection already reads the exact draft.
      schedule(firstAppearance ? [4000, 12000] : [250, 4000, 12000]);
      firstAppearance = false;
    } else if (!visible) {
      cancel();
    }
  });
  observer.observe(document.documentElement);
  document.addEventListener("visibilitychange", resume);
  document.addEventListener("pointerenter", resume);
  window.addEventListener("pageshow", resume);
  window.addEventListener("focus", resume);
  window.addEventListener("online", resume);
  return {
    resume,
    dispose() {
      cancel();
      observer.disconnect();
      document.removeEventListener("visibilitychange", resume);
      document.removeEventListener("pointerenter", resume);
      window.removeEventListener("pageshow", resume);
      window.removeEventListener("focus", resume);
      window.removeEventListener("online", resume);
    },
  };
}
