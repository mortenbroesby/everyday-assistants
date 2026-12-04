import { useSyncExternalStore } from "react";
import { ToggleGroup, ToggleGroupItem } from "./toggle-group.js";

const storageKey = "nemlig-ui-theme";
type Theme = "system" | "light" | "dark";
const isTheme = (value: unknown): value is Theme =>
  value === "light" || value === "dark" || value === "system";

function readPreference(): Theme {
  try {
    const value = localStorage.getItem(storageKey);
    return isTheme(value) ? value : "system";
  } catch {
    return "system";
  }
}

let preference = readPreference();

function applyTheme() {
  const dark =
    preference === "dark" ||
    (preference === "system" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
}

function subscribe(notify: () => void) {
  applyTheme();
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  const update = () => {
    applyTheme();
    notify();
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key === storageKey || event.key === null) {
      preference = readPreference();
      update();
    }
  };
  media.addEventListener("change", update);
  window.addEventListener("storage", onStorage);
  window.addEventListener("nemlig-ui-theme-change", update);
  return () => {
    media.removeEventListener("change", update);
    window.removeEventListener("storage", onStorage);
    window.removeEventListener("nemlig-ui-theme-change", update);
  };
}

function setTheme(value: string) {
  if (!isTheme(value)) {
    return;
  }
  preference = value;
  try {
    localStorage.setItem(storageKey, value);
  } catch {
    /* Keep the choice for this page. */
  }
  applyTheme();
  window.dispatchEvent(new Event("nemlig-ui-theme-change"));
}

/** @public Reads and changes the shared appearance preference. */
export function useTheme() {
  const theme = useSyncExternalStore(
    subscribe,
    () => preference,
    () => "system" as Theme,
  );
  return { theme, setTheme };
}

export function ThemeControl() {
  const { theme, setTheme } = useTheme();
  return (
    <ToggleGroup
      type="single"
      value={theme}
      onValueChange={setTheme}
      variant="outline"
      aria-label="Colour theme"
    >
      <ToggleGroupItem value="light">Light</ToggleGroupItem>
      <ToggleGroupItem value="dark">Dark</ToggleGroupItem>
      <ToggleGroupItem value="system">System</ToggleGroupItem>
    </ToggleGroup>
  );
}
