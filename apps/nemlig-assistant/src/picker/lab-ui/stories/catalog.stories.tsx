import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { ArrowUpRight, Search } from "lucide-react";
import { Input } from "../input.js";
import { samples } from "./catalog-samples.js";
import "./catalog-index.css";

const categories = [
  ...new Set(samples.map((sample) => sample.category)),
].sort();

function Catalog() {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const terms = query.trim().toLowerCase();
  const matches = samples.filter(
    (sample) =>
      (!category || category === sample.category) &&
      `${sample.name.replace(/([a-z])([A-Z])/g, "$1 $2")} ${sample.description} ${sample.category}`
        .toLowerCase()
        .includes(terms),
  );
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
            Grocery draft <ArrowUpRight />
          </a>
        </nav>
      </header>
      <div className="suite-filters">
        <label>
          <Search aria-hidden="true" />
          <Input
            type="search"
            aria-label="Search components"
            placeholder="Search components"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <select
          aria-label="Component category"
          value={category}
          onChange={(event) => setCategory(event.target.value)}
        >
          <option value="">All categories</option>
          {categories.map((group) => (
            <option key={group}>{group}</option>
          ))}
        </select>
        <span role="status">
          {matches.length} {matches.length === 1 ? "component" : "components"}
        </span>
      </div>
      <ul className="suite-grid">
        {matches.map(({ name, category, preview, description }) => {
          const displayName = name.replace(/([a-z])([A-Z])/g, "$1 $2");
          const slug = name.toLowerCase().replaceAll(" ", "-");
          return (
            <li key={name}>
              <div className="suite-specimen" inert aria-hidden="true">
                <div className="specimen-inner" data-sample={slug}>
                  {preview}
                </div>
              </div>
              <div className="suite-caption">
                <h2>
                  <a
                    href={`./?path=/story/component-suite-${category.toLowerCase()}-${slug}--default`}
                    target="_top"
                  >
                    {displayName}
                    <ArrowUpRight aria-hidden="true" />
                  </a>
                </h2>
                <p>{description}</p>
              </div>
            </li>
          );
        })}
      </ul>
      {matches.length === 0 && (
        <p className="suite-no-results">
          Try another name or choose a different category.
        </p>
      )}
    </article>
  );
}

export default {
  title: "Component suite/Catalog",
  component: Catalog,
} satisfies Meta<typeof Catalog>;
export const Overview: StoryObj<typeof Catalog> = {};
