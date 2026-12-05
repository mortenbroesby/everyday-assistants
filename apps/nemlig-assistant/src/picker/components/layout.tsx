import styled from "@emotion/styled";
import type { ReactNode } from "react";

const ViewerRoot = styled.div({
  minWidth: 0,
  padding:
    "env(safe-area-inset-top, 0px) env(safe-area-inset-right, 0px) env(safe-area-inset-bottom, 0px) env(safe-area-inset-left, 0px)",
});
const Viewer = styled.main({
  width: "min(100%, 560px)",
  height:
    "calc(var(--card-height) - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px))",
  margin: "0 auto",
  overflowY: "auto",
  overscrollBehaviorY: "contain",
  padding: "var(--space-4)",
  background: "var(--surface)",
});
const ScreenHeading = styled.h1({
  margin: 0,
  fontSize: 20,
  lineHeight: 1.15,
  letterSpacing: "-.035em",
  fontWeight: 650,
});
const HeadingRow = styled.div({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "var(--space-2)",
  "& h1": { minWidth: 0 },
  "& + .product-list": { marginBlockStart: "var(--space-4)" },
});
const ScreenIntro = styled.p({
  maxWidth: "42ch",
  margin: "var(--space-1) 0 var(--space-4)",
  color: "var(--muted)",
  fontSize: "var(--type-meta)",
});
const Footer = styled.footer({
  display: "grid",
  gap: "var(--space-2)",
  paddingTop: "var(--space-3)",
  "& > button": { width: "100%" },
});

/** Shared visual shell for every viewer state; it does not own shopping state or host effects. */
export function ViewerShell({
  title,
  intro,
  children,
  maxWidth,
  headerActions,
  busy,
}: {
  title?: string;
  intro?: ReactNode;
  children: ReactNode;
  maxWidth?: number;
  headerActions?: ReactNode;
  busy?: boolean;
}) {
  return (
    <ViewerRoot className="app-frame" data-viewer-component="viewer-shell">
      <Viewer
        className="viewer"
        tabIndex={-1}
        aria-busy={busy || undefined}
        aria-label={title ? undefined : "Nemlig Assistant Shopping list"}
        aria-labelledby={title ? "title" : undefined}
        style={maxWidth ? { maxWidth } : undefined}
      >
        {(title || headerActions) && (
          <HeadingRow>
            {title && (
              <ScreenHeading id="title" tabIndex={-1}>
                {title}
              </ScreenHeading>
            )}
            {headerActions}
          </HeadingRow>
        )}
        {intro && <ScreenIntro className="intro">{intro}</ScreenIntro>}
        {children}
      </Viewer>
    </ViewerRoot>
  );
}

export function ActionFooter({
  children,
  draftSubmit,
}: {
  children: ReactNode;
  draftSubmit?: boolean;
}) {
  return (
    <Footer
      className={draftSubmit ? "draft-submit-bar" : undefined}
      data-viewer-component="action-footer"
    >
      {children}
    </Footer>
  );
}
