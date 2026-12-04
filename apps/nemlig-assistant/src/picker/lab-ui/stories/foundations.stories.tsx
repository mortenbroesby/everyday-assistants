import type { Meta, StoryObj } from "@storybook/react-vite";
import "./foundations.css";

const meta = {
  title: "Component suite/Foundations",
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Spacing: Story = {
  render: () => (
    <section className="suite-foundations">
      <h2>Spacing</h2>
      <ul>
        {[4, 8, 12, 16, 20, 24].map((pixels, index) => {
          const token = `--space-${index + 1}`;
          return (
            <li key={token}>
              <code>{token}</code>
              <span
                className="space-sample"
                style={{ width: `var(${token})` }}
              />
              <span>{pixels}px</span>
            </li>
          );
        })}
      </ul>
    </section>
  ),
};

export const Palette: Story = {
  render: () => (
    <section className="suite-foundations">
      <h2>Color roles</h2>
      <ul>
        {[
          "paper",
          "surface",
          "line",
          "control-border",
          "hover",
          "selected",
          "accent",
          "accent-foreground",
          "focus",
          "ink",
          "muted",
          "danger",
        ].map((role) => (
          <li key={role}>
            <span
              className="color-sample"
              style={{ background: `var(--lab-${role})` }}
            />
            <code>--lab-{role}</code>
          </li>
        ))}
      </ul>
    </section>
  ),
};
