import { useEffect, useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import "./catalog-index.css";

type StoryEntry = { id: string; title: string; type: string };
type Section = Map<string, Map<string, string>>;

function componentLinks(entries: StoryEntry[]): Section {
  const groups: Section = new Map();
  for (const { id, title, type } of entries) {
    const [library, category, component] = title.split("/");
    if (type !== "story" || library !== "Component suite" || !component) {
      continue;
    }
    const group = groups.get(category!) ?? new Map<string, string>();
    if (!group.has(component)) {
      group.set(component, id);
    }
    groups.set(category!, group);
  }
  return groups;
}

function Catalog() {
  const [sections, setSections] = useState<Section>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    async function readIndex() {
      const response = await fetch("./index.json", {
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error("Cannot read the Storybook index");
      }
      const { entries } = (await response.json()) as {
        entries: Record<string, StoryEntry>;
      };
      setSections(componentLinks(Object.values(entries)));
    }
    void readIndex().catch(() => {
      if (!controller.signal.aborted) {
        setFailed(true);
      }
    });
    return () => controller.abort();
  }, []);
  return (
    <article className="suite-directory">
      <header>
        <h1>Nemlig component suite</h1>
        <nav aria-label="Foundations">
          <a
            target="_top"
            href="./?path=/story/component-suite-foundations--spacing"
          >
            Spacing
          </a>
          <a
            target="_top"
            href="./?path=/story/component-suite-foundations--palette"
          >
            Color roles
          </a>
          <a
            target="_top"
            href="./?path=/story/picker-visual-contract--grocery-draft-with-photos"
          >
            Grocery draft
          </a>
        </nav>
      </header>
      {failed && (
        <p role="status">Open a component from the Storybook sidebar.</p>
      )}
      {!failed && !sections && <p role="status">Loading components…</p>}
      {sections &&
        Array.from(sections)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([group, components]) => (
            <section key={group}>
              <h2>{group}</h2>
              <ul>
                {Array.from(components)
                  .sort(([a], [b]) => a.localeCompare(b))
                  .map(([name, id]) => (
                    <li key={id}>
                      <a target="_top" href={`./?path=/story/${id}`}>
                        {name.replace(/([a-z])([A-Z])/g, "$1 $2")}
                      </a>
                    </li>
                  ))}
              </ul>
            </section>
          ))}
    </article>
  );
}

export default {
  title: "Component suite/Catalog",
  component: Catalog,
} satisfies Meta<typeof Catalog>;
export const Overview: StoryObj<typeof Catalog> = {};
