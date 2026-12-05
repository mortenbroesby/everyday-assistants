import { Textarea } from "./lab-ui/textarea.js";
import { useEffect, useRef, useState } from "react";
import { readServedDiagnostics } from "../diagnostics.js";

const photoSelector = "img[data-viewer-photo]";

const photoCdn = "https://product-images.nemlig.io";
type Observation = "yes" | "no" | "unknown" | "mixed";

function combine(
  previous: Observation | undefined,
  current: Observation,
): Observation {
  if (previous && previous !== current) {
    return "mixed";
  }
  return current;
}

// Keep only bounded observations. A policy or blocked URI can contain private paths.
const violations = new WeakMap<
  HTMLImageElement,
  { cdn: Observation; listed: Observation; fallback: Observation }
>();

function imageSources(policy: string) {
  const directives = policy
    .split(";")
    .map((part) => part.trim().toLowerCase().split(/\s+/u));
  const sources =
    directives.find(([name]) => name === "img-src") ??
    directives.find(([name]) => name === "default-src");
  return sources;
}

function explicitCdnSource(
  sources: readonly string[] | undefined,
): Observation {
  if (!sources) {
    return "unknown";
  }
  return sources.some(
    (source) =>
      source === photoCdn ||
      source === photoCdn + "/" ||
      source === photoCdn + ":443" ||
      source === photoCdn + ":443/",
  )
    ? "yes"
    : "no";
}

export function observePhotoPolicy(doc: Document) {
  doc.addEventListener("securitypolicyviolation", (event) => {
    if (
      event.effectiveDirective !== "img-src" ||
      event.disposition !== "enforce"
    ) {
      return;
    }
    let cdn: Observation = "unknown";
    try {
      cdn = new URL(event.blockedURI).origin === photoCdn ? "yes" : "no";
    } catch {
      // The browser may omit or redact the blocked URI.
    }
    const sources = imageSources(event.originalPolicy);
    const listed = explicitCdnSource(sources?.slice(1));
    const fallback = sources
      ? sources[0] === "default-src"
        ? "yes"
        : "no"
      : "unknown";
    for (const image of doc.querySelectorAll<HTMLImageElement>(photoSelector)) {
      if (event.target === image || image.src === event.blockedURI) {
        image.dataset.policyBlocked = "true";
        const prior = violations.get(image);
        violations.set(image, {
          cdn: combine(prior?.cdn, cdn),
          listed: combine(prior?.listed, listed),
          fallback: combine(prior?.fallback, fallback),
        });
      }
    }
  });
}

function photoCounts(doc: Document) {
  const counts = {
    loaded: 0,
    missing: 0,
    failed: 0,
    blockedByCsp: 0,
    pending: 0,
  };
  let cdn: Observation | undefined;
  let listed: Observation | undefined;
  let fallback: Observation | undefined;
  for (const row of doc.querySelectorAll(".product-action-row")) {
    const photo = row.querySelector<HTMLImageElement>(photoSelector);
    if (!photo) {
      counts.missing++;
    } else if (!photo.complete) {
      counts.pending++;
    } else if (photo.naturalWidth > 0) {
      counts.loaded++;
    } else if (photo.dataset.policyBlocked === "true") {
      counts.blockedByCsp++;
      const observation = violations.get(photo);
      cdn = combine(cdn, observation?.cdn ?? "unknown");
      listed = combine(listed, observation?.listed ?? "unknown");
      fallback = combine(fallback, observation?.fallback ?? "unknown");
    } else {
      counts.failed++;
    }
  }
  return { ...counts, cdn, listed, fallback };
}

async function diagnosticReport(hostResources?: readonly string[]) {
  const meta = document.querySelector<HTMLMetaElement>(
    'meta[name="nemlig-viewer-bundle"]',
  );
  const loaded = meta?.content ?? "";
  const loadedBuild = /^[a-f0-9]{64}$/.test(loaded) ? loaded : null;
  const counts = photoCounts(document);
  const served = await readServedDiagnostics();
  let match = "unknown";
  if (loadedBuild && served.viewerBuild) {
    match = loadedBuild === served.viewerBuild ? "yes" : "no";
  }
  const withUrl =
    counts.loaded + counts.failed + counts.pending + counts.blockedByCsp;
  return [
    `Backend revision: ${served.backendRevision ?? "unknown"}`,
    `Loaded viewer build: ${loadedBuild ?? "unknown"}`,
    `Currently served viewer build: ${served.viewerBuild ?? "unknown"}`,
    `Viewer build match: ${match}`,
    `Rendered rows with photo URL: ${withUrl} of ${withUrl + counts.missing}`,
    `Photos in rendered rows: ${counts.loaded} loaded, ${counts.missing} missing, ${counts.failed} failed, ${counts.blockedByCsp} blocked by CSP, ${counts.pending} pending`,
    ...(counts.blockedByCsp
      ? [
          `Blocked request targeted the product photo CDN: ${counts.cdn}`,
          `Blocking image source list explicitly names the CDN origin: ${counts.listed}`,
          `Blocking policy fell back to default-src: ${counts.fallback}`,
          `Host-reported resource domains explicitly name the CDN origin: ${explicitCdnSource(hostResources)}`,
        ]
      : []),
  ].join("\n");
}

const manualCopy = "Select and copy the diagnostics below.";

async function writeReport(report: Promise<string>) {
  try {
    if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
      // Safari requires clipboard access to begin during the click.
      const content = report.then(
        (text) => new Blob([text], { type: "text/plain" }),
      );
      await navigator.clipboard.write([
        new ClipboardItem({ "text/plain": content }),
      ]);
    } else {
      await navigator.clipboard.writeText(await report);
    }
    return "Diagnostics copied.";
  } catch {
    return manualCopy;
  }
}

export function useViewerDiagnostics(hostResources?: readonly string[]) {
  const reportField = useRef<HTMLTextAreaElement>(null);
  const [report, setReport] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (report && !busy) {
      reportField.current?.focus({ preventScroll: true });
      reportField.current?.scrollIntoView({
        block: "center",
        inline: "nearest",
      });
    }
  }, [busy, report]);
  async function copy() {
    setBusy(true);
    try {
      const snapshot = diagnosticReport(hostResources);
      const copying = writeReport(snapshot);
      setReport(await snapshot);
      setStatus(await copying);
    } finally {
      setBusy(false);
    }
  }
  const label = busy ? "Reading diagnostics…" : "Copy diagnostics";
  const panel = report && (
    <section className="viewer-diagnostics" aria-label="Diagnostics">
      <p role="status">{status}</p>
      <Textarea
        ref={reportField}
        aria-label="Diagnostics report"
        readOnly
        rows={6}
        value={report}
        onFocus={(event) => event.currentTarget.select()}
      />
    </section>
  );
  return { copy, label, busy, panel };
}
