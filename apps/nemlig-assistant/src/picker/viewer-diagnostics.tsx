import { Textarea } from "./lab-ui/textarea.js";
import { useEffect, useRef, useState } from "react";
import { readServedDiagnostics } from "../diagnostics.js";

const photoSelector = "img[data-viewer-photo]";

export function observePhotoPolicy(doc: Document) {
  doc.addEventListener("securitypolicyviolation", (event) => {
    if (
      event.effectiveDirective !== "img-src" ||
      event.disposition !== "enforce"
    ) {
      return;
    }
    for (const image of doc.querySelectorAll<HTMLImageElement>(photoSelector)) {
      if (event.target === image || image.src === event.blockedURI) {
        image.dataset.policyBlocked = "true";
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
    } else {
      counts.failed++;
    }
  }
  return counts;
}

async function diagnosticReport() {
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

export function useViewerDiagnostics() {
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
      const snapshot = diagnosticReport();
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
