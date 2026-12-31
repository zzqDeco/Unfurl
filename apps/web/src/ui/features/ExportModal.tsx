import { useEffect, useMemo, useState } from "react";
import type { CanvasThemeMode } from "@unfurl/renderer";
import type { UnfurlSnapshot, UnfurlStore } from "../../state/unfurl-store.ts";
import { HudButton } from "../primitives/HudPrimitives.tsx";
import { CloseIcon, DownloadIcon } from "../primitives/Icons.tsx";
import { ModalDialog } from "../primitives/ModalDialog.tsx";
import {
  SegmentedControl,
  type SegmentedOption,
} from "../primitives/SegmentedControl.tsx";

interface ExportModalProps {
  readonly snapshot: UnfurlSnapshot;
  readonly store: UnfurlStore;
}

type ExportThemeChoice = "current" | CanvasThemeMode;

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function rasterizeSvgToPngBlob(svg: string, scale = 2): Promise<Blob> {
  const svgBlob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(svgBlob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Failed to rasterize SVG"));
      el.src = url;
    });

    const w = Math.max(1, Math.round(img.naturalWidth || 1200));
    const h = Math.max(1, Math.round(img.naturalHeight || 800));
    const canvas = document.createElement("canvas");
    canvas.width = w * scale;
    canvas.height = h * scale;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D context unavailable");
    ctx.scale(scale, scale);
    ctx.drawImage(img, 0, 0, w, h);

    const pngBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/png"),
    );
    if (!pngBlob) throw new Error("PNG export failed");
    return pngBlob;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function ExportModal({ snapshot, store }: ExportModalProps) {
  const { exportOpen, theme, scene } = snapshot;
  const [themeChoice, setThemeChoice] = useState<ExportThemeChoice>("current");
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (exportOpen) {
      setStatusMsg(null);
    }
  }, [exportOpen]);

  const themeOptions = useMemo<readonly SegmentedOption<ExportThemeChoice>[]>(
    () => [
      { value: "current", label: `Current (${theme})` },
      { value: "dark", label: "Matte Ink Dark" },
      { value: "light", label: "Warm Paper Light" },
    ],
    [theme],
  );

  const resolvedTheme: CanvasThemeMode =
    themeChoice === "current" ? theme : themeChoice;

  const handleDownloadSvg = () => {
    const svg = store.exportSvg({
      theme: resolvedTheme,
      title: "Unfurl Architecture Diagram",
    });
    if (!svg) return;
    const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
    triggerDownload(blob, `unfurl-${resolvedTheme}.svg`);
    setStatusMsg(`Exported vector SVG (${Math.round(svg.length / 1024)} KB)`);
  };

  const handleCopySvg = async () => {
    const svg = store.exportSvg({
      theme: resolvedTheme,
      title: "Unfurl Architecture Diagram",
    });
    if (!svg) return;
    try {
      await navigator.clipboard.writeText(svg);
      setStatusMsg("Copied SVG markup to clipboard");
    } catch {
      setStatusMsg("Clipboard unavailable in this browser context");
    }
  };

  const handleDownloadPng = async () => {
    const svg = store.exportSvg({
      theme: resolvedTheme,
      title: "Unfurl Architecture Diagram",
    });
    if (!svg) return;
    setBusy(true);
    try {
      const pngBlob = await rasterizeSvgToPngBlob(svg, 2);
      triggerDownload(pngBlob, `unfurl-${resolvedTheme}-2x.png`);
      setStatusMsg(
        `Exported 2× Retina PNG (${Math.round(pngBlob.size / 1024)} KB)`,
      );
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : "PNG export failed");
    } finally {
      setBusy(false);
    }
  };

  const nodeCount = scene?.orderedNodeIds.length ?? 0;
  const edgeCount = scene?.edges.length ?? 0;

  return (
    <ModalDialog
      open={exportOpen}
      onClose={() => store.setExportOpen(false)}
      ariaLabel="Export Architecture Diagram"
      testId="export-modal"
      className="export-modal"
    >
      <div className="popover-header">
        <div>
          <div className="popover-title">Export Current Canvas</div>
          <div className="popover-meta">
            {nodeCount} visible nodes · {edgeCount} edges · crisp vector &amp;
            Retina output
          </div>
        </div>
        <HudButton
          iconOnly
          aria-label="Close export modal"
          onClick={() => store.setExportOpen(false)}
        >
          <CloseIcon />
        </HudButton>
      </div>

      <div className="export-row">
        <span className="export-label">Theme</span>
        <SegmentedControl
          value={themeChoice}
          options={themeOptions}
          onChange={setThemeChoice}
        />
      </div>

      <div className="export-actions">
        <HudButton
          variant="primary"
          data-testid="export-svg-btn"
          disabled={!scene || busy}
          onClick={handleDownloadSvg}
        >
          <DownloadIcon size={13} />
          <span>Download Vector SVG</span>
        </HudButton>

        <HudButton
          variant="subtle"
          data-testid="export-png-btn"
          disabled={!scene || busy}
          onClick={() => void handleDownloadPng()}
        >
          <DownloadIcon size={13} />
          <span>{busy ? "Rendering 2× PNG…" : "Download 2× PNG"}</span>
        </HudButton>

        <HudButton
          variant="subtle"
          data-testid="copy-svg-btn"
          disabled={!scene || busy}
          onClick={() => void handleCopySvg()}
        >
          <span>Copy SVG</span>
        </HudButton>
      </div>

      {statusMsg && (
        <div className="export-status" data-testid="export-status">
          {statusMsg}
        </div>
      )}
    </ModalDialog>
  );
}
