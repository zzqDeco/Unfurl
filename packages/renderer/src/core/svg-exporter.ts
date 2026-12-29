import type {
  DiffRollupCounts,
  DiffStatus,
  ElementShape,
  LayoutEdge,
  LayoutNode,
  LayoutScene,
  Point,
  TraceRole,
} from "@unfurl/contracts";
import { layoutEdgeLabels } from "./edge-label-layout.ts";
import {
  computeEdgeLabelAnchor,
  normalizeOrthogonalPolyline,
} from "./polyline.ts";
import {
  getCanvasPalette,
  type CanvasPalette,
  type CanvasThemeMode,
} from "./theme.ts";

export interface SvgExportOptions {
  readonly theme?: CanvasThemeMode;
  readonly padding?: number;
  readonly title?: string;
}

const SANS_FONT =
  "-apple-system, BlinkMacSystemFont, 'Inter', 'PingFang SC', 'Segoe UI', sans-serif";
const MONO_FONT = "'JetBrains Mono', ui-monospace, Menlo, monospace";

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function fmt(n: number): string {
  return Number.isFinite(n) ? (Math.round(n * 100) / 100).toString() : "0";
}

function measureUnits(text: string): number {
  let u = 0;
  for (let i = 0; i < text.length; i++) {
    u += text.charCodeAt(i) >= 0x2e80 ? 1.85 : 1;
  }
  return u;
}

function truncateByWidth(text: string, maxPx: number, charPx: number): string {
  const maxUnits = Math.max(2, maxPx / charPx);
  if (measureUnits(text) <= maxUnits) return text;
  let units = 0;
  let cut = 0;
  for (let i = 0; i < text.length; i++) {
    const step = text.charCodeAt(i) >= 0x2e80 ? 1.85 : 1;
    if (units + step + 1.2 > maxUnits) break;
    units += step;
    cut = i + 1;
  }
  return cut > 0 ? `${text.slice(0, cut)}…` : "…";
}

function wrapByWidth(
  text: string,
  maxPx: number,
  charPx: number,
  maxLines: number,
): string[] {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (!normalized || maxPx <= 12 || maxLines <= 0) return [];
  const maxUnits = Math.max(4, maxPx / charPx);
  const lines: string[] = [];
  let rem = normalized;

  while (rem.length > 0 && lines.length < maxLines) {
    if (measureUnits(rem) <= maxUnits) {
      lines.push(rem);
      break;
    }
    if (lines.length === maxLines - 1) {
      lines.push(truncateByWidth(rem, maxPx, charPx));
      break;
    }
    let units = 0;
    let cut = 0;
    for (let i = 0; i < rem.length; i++) {
      const step = rem.charCodeAt(i) >= 0x2e80 ? 1.85 : 1;
      if (units + step > maxUnits) break;
      units += step;
      cut = i + 1;
    }
    if (cut === 0) cut = 1;
    if (
      cut < rem.length &&
      rem.charCodeAt(cut - 1) < 0x2e80 &&
      rem.charCodeAt(cut) < 0x2e80 &&
      rem[cut] !== " "
    ) {
      const sp = rem.lastIndexOf(" ", cut);
      if (sp > Math.floor(cut * 0.45)) cut = sp;
    }
    lines.push(rem.slice(0, cut).trimEnd());
    rem = rem.slice(cut).trimStart();
  }
  return lines;
}

function resolveSemanticStroke(
  palette: CanvasPalette,
  fallback: string,
  traceRole?: TraceRole,
  diffStatus?: DiffStatus,
): { readonly color: string; readonly width: number; readonly dashed: boolean } {
  if (diffStatus === "added") {
    return { color: palette.diffAdded, width: 1.75, dashed: false };
  }
  if (diffStatus === "removed") {
    return { color: palette.diffRemoved, width: 1.6, dashed: true };
  }
  if (diffStatus === "modified") {
    return { color: palette.diffModified, width: 1.75, dashed: false };
  }
  if (traceRole === "upstream") {
    return { color: palette.traceUpstream, width: 1.85, dashed: false };
  }
  if (traceRole === "downstream") {
    return { color: palette.traceDownstream, width: 1.85, dashed: false };
  }
  if (
    traceRole === "origin" ||
    traceRole === "target" ||
    traceRole === "on-path" ||
    traceRole === "bidirectional"
  ) {
    return { color: palette.tracePath, width: 1.9, dashed: false };
  }
  return { color: fallback, width: 1, dashed: false };
}

function formatDiffBadge(
  status?: DiffStatus,
  counts?: DiffRollupCounts | null,
): { readonly text: string; readonly colorKey: "added" | "removed" | "modified" } | null {
  if (counts && counts.added + counts.removed + counts.modified > 0) {
    const parts: string[] = [];
    if (counts.added > 0) parts.push(`+${counts.added}`);
    if (counts.modified > 0) parts.push(`~${counts.modified}`);
    if (counts.removed > 0) parts.push(`-${counts.removed}`);
    const colorKey =
      counts.added > 0 && counts.removed === 0 && counts.modified === 0
        ? "added"
        : counts.removed > 0 && counts.added === 0 && counts.modified === 0
          ? "removed"
          : "modified";
    return { text: parts.join(" "), colorKey };
  }
  if (status === "added") return { text: "+", colorKey: "added" };
  if (status === "removed") return { text: "−", colorKey: "removed" };
  if (status === "modified") return { text: "~", colorKey: "modified" };
  return null;
}

function renderShapeGlyphSvg(
  shape: ElementShape,
  cx: number,
  cy: number,
  color: string,
): string {
  const c = escapeXml(color);
  if (shape === "cylinder") {
    const rx = 4.8;
    const ry = 2;
    const topY = cy - 4;
    const midY = cy + 0.2;
    const botY = cy + 4.2;
    return [
      `<g fill="none" stroke="${c}" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round">`,
      `<ellipse cx="${fmt(cx)}" cy="${fmt(topY)}" rx="${rx}" ry="${ry}"/>`,
      `<path d="M ${fmt(cx - rx)} ${fmt(topY)} L ${fmt(cx - rx)} ${fmt(botY)} A ${rx} ${ry} 0 0 0 ${fmt(cx + rx)} ${fmt(botY)} L ${fmt(cx + rx)} ${fmt(topY)}"/>`,
      `<path d="M ${fmt(cx - rx)} ${fmt(midY)} A ${rx} ${ry} 0 0 0 ${fmt(cx + rx)} ${fmt(midY)}"/>`,
      `</g>`,
    ].join("");
  }
  if (shape === "person") {
    return [
      `<g fill="none" stroke="${c}" stroke-width="1.35" stroke-linecap="round">`,
      `<circle cx="${fmt(cx)}" cy="${fmt(cy - 2.6)}" r="2.3"/>`,
      `<path d="M ${fmt(cx - 3.9)} ${fmt(cy + 3.9)} A 4.6 4.6 0 0 1 ${fmt(cx + 3.9)} ${fmt(cy + 3.9)}"/>`,
      `</g>`,
    ].join("");
  }
  if (shape === "queue") {
    return [
      `<g fill="none" stroke="${c}" stroke-width="1.35" stroke-linecap="round">`,
      `<line x1="${fmt(cx - 5)}" y1="${fmt(cy - 3.2)}" x2="${fmt(cx + 5)}" y2="${fmt(cy - 3.2)}"/>`,
      `<line x1="${fmt(cx - 5)}" y1="${fmt(cy)}" x2="${fmt(cx + 5)}" y2="${fmt(cy)}"/>`,
      `<line x1="${fmt(cx - 5)}" y1="${fmt(cy + 3.2)}" x2="${fmt(cx + 2)}" y2="${fmt(cy + 3.2)}"/>`,
      `</g>`,
    ].join("");
  }
  if (shape === "browser") {
    return [
      `<g fill="none" stroke="${c}" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round">`,
      `<rect x="${fmt(cx - 5.5)}" y="${fmt(cy - 4.5)}" width="11" height="9" rx="2"/>`,
      `<line x1="${fmt(cx - 5.5)}" y1="${fmt(cy - 1.5)}" x2="${fmt(cx + 5.5)}" y2="${fmt(cy - 1.5)}"/>`,
      `</g>`,
    ].join("");
  }
  if (shape === "mobile") {
    return [
      `<g stroke="${c}" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round">`,
      `<rect x="${fmt(cx - 3.8)}" y="${fmt(cy - 5.5)}" width="7.6" height="11" rx="1.8" fill="none"/>`,
      `<circle cx="${fmt(cx)}" cy="${fmt(cy + 3.2)}" r="0.8" fill="${c}" stroke="none"/>`,
      `</g>`,
    ].join("");
  }
  return `<circle cx="${fmt(cx)}" cy="${fmt(cy)}" r="3" fill="${c}"/>`;
}

function buildRoundedPolylineSvgPath(pts: readonly Point[], radius: number): string {
  if (pts.length < 2) return "";
  if (pts.length === 2) {
    return `M ${fmt(pts[0]!.x)} ${fmt(pts[0]!.y)} L ${fmt(pts[1]!.x)} ${fmt(pts[1]!.y)}`;
  }
  const cmds: string[] = [`M ${fmt(pts[0]!.x)} ${fmt(pts[0]!.y)}`];
  for (let i = 1; i < pts.length - 1; i++) {
    const prev = pts[i - 1]!;
    const cur = pts[i]!;
    const next = pts[i + 1]!;
    const dx1 = cur.x - prev.x;
    const dy1 = cur.y - prev.y;
    const dx2 = next.x - cur.x;
    const dy2 = next.y - cur.y;
    const len1 = Math.hypot(dx1, dy1);
    const len2 = Math.hypot(dx2, dy2);
    const r = Math.min(radius, len1 * 0.45, len2 * 0.45);
    if (r > 0.5 && len1 > 0 && len2 > 0) {
      const p1x = cur.x - (dx1 / len1) * r;
      const p1y = cur.y - (dy1 / len1) * r;
      const p2x = cur.x + (dx2 / len2) * r;
      const p2y = cur.y + (dy2 / len2) * r;
      cmds.push(`L ${fmt(p1x)} ${fmt(p1y)} Q ${fmt(cur.x)} ${fmt(cur.y)} ${fmt(p2x)} ${fmt(p2y)}`);
    } else {
      cmds.push(`L ${fmt(cur.x)} ${fmt(cur.y)}`);
    }
  }
  const last = pts[pts.length - 1]!;
  cmds.push(`L ${fmt(last.x)} ${fmt(last.y)}`);
  return cmds.join(" ");
}

function buildOpenChevronPath(from: Point, to: Point, size: number): string {
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  const spread = Math.PI / 5.5;
  const x1 = to.x - size * Math.cos(angle - spread);
  const y1 = to.y - size * Math.sin(angle - spread);
  const x2 = to.x - size * Math.cos(angle + spread);
  const y2 = to.y - size * Math.sin(angle + spread);
  return `M ${fmt(x1)} ${fmt(y1)} L ${fmt(to.x)} ${fmt(to.y)} L ${fmt(x2)} ${fmt(y2)}`;
}

/**
 * Pure headless deterministic SVG renderer for any settled `LayoutScene`.
 * Zero DOM or Canvas dependencies — works identically in CLI, Node, Bun, and browsers.
 */
export function renderSceneToSvg(
  scene: LayoutScene,
  options: SvgExportOptions = {},
): string {
  const palette = getCanvasPalette(options.theme ?? "dark");
  const padding = options.padding ?? 48;

  const hasContent = scene.orderedNodeIds.length > 0 && scene.bounds.width > 0;
  const minX = hasContent ? scene.bounds.x - padding : 0;
  const minY = hasContent ? scene.bounds.y - padding : 0;
  const width = hasContent ? scene.bounds.width + padding * 2 : 320;
  const height = hasContent ? scene.bounds.height + padding * 2 : 180;

  const allNodes: LayoutNode[] = scene.orderedNodeIds
    .map((id) => scene.nodes[id])
    .filter((n): n is LayoutNode => Boolean(n))
    .sort((a, b) => {
      const ra = a.mode === "container" ? 0 : 1;
      const rb = b.mode === "container" ? 0 : 1;
      if (ra !== rb) return ra - rb;
      if (a.depth !== b.depth) return a.depth - b.depth;
      return a.id.localeCompare(b.id);
    });

  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(width)}" height="${fmt(height)}" viewBox="${fmt(minX)} ${fmt(minY)} ${fmt(width)} ${fmt(height)}">`,
    options.title ? `<title>${escapeXml(options.title)}</title>` : "",
    `<defs>`,
    `<pattern id="unfurl-grid" width="28" height="28" patternUnits="userSpaceOnUse">`,
    `<rect x="0" y="0" width="1.25" height="1.25" fill="${escapeXml(palette.gridDot)}"/>`,
    `</pattern>`,
    `</defs>`,
    `<rect x="${fmt(minX)}" y="${fmt(minY)}" width="${fmt(width)}" height="${fmt(height)}" fill="${escapeXml(palette.background)}"/>`,
    `<rect x="${fmt(minX)}" y="${fmt(minY)}" width="${fmt(width)}" height="${fmt(height)}" fill="url(#unfurl-grid)"/>`,
  ];

  // 1. Containers back-to-front
  for (const node of allNodes) {
    if (node.mode !== "container") continue;
    const f = node.frontier;
    const tone = palette.tones[f.element.style.color] ?? palette.defaultTone;
    const r = node.worldRect;
    const baseAlpha = (f.isSpotlighted ? 1 : 0.14) * (f.diffStatus === "removed" ? 0.68 : 1);
    const strokeSpec = resolveSemanticStroke(
      palette,
      tone.stroke,
      f.traceRole,
      f.diffStatus,
    );
    const hdrY = r.y + Math.min(node.headerHeight, r.height) / 2 + 2;
    const title = truncateByWidth(f.element.title, Math.max(40, r.width - 76), 7.2);
    const dashAttr = strokeSpec.dashed ? ` stroke-dasharray="5 4"` : "";

    parts.push(
      `<g opacity="${fmt(baseAlpha)}">`,
      `<rect x="${fmt(r.x)}" y="${fmt(r.y)}" width="${fmt(r.width)}" height="${fmt(r.height)}" rx="10" fill="${escapeXml(tone.containerFill)}" stroke="${escapeXml(strokeSpec.color)}" stroke-width="${fmt(strokeSpec.width)}"${dashAttr}/>`,
      `<circle cx="${fmt(r.x + 14)}" cy="${fmt(hdrY)}" r="3" fill="${escapeXml(tone.accent)}"/>`,
      `<text x="${fmt(r.x + 24)}" y="${fmt(hdrY)}" fill="${escapeXml(tone.text)}" font-family="${SANS_FONT}" font-size="12" font-weight="600" dominant-baseline="central">${escapeXml(title)}</text>`,
      `</g>`,
    );
  }

  // 2. Edge polylines & open chevron arrowheads
  const preparedEdges: Array<{
    readonly edge: LayoutEdge;
    readonly pts: readonly Point[];
    readonly anchor: Point;
  }> = [];

  for (const edge of scene.edges) {
    const pts = normalizeOrthogonalPolyline(edge.points);
    if (pts.length < 2) continue;
    const anchor = computeEdgeLabelAnchor(pts);
    preparedEdges.push({ edge, pts, anchor });

    const pe = edge.edge;
    const alpha = (pe.isSpotlighted ? 1 : 0.1) * (pe.diffStatus === "removed" ? 0.68 : 1);
    const strokeSpec = resolveSemanticStroke(
      palette,
      palette.edgeStroke,
      pe.traceRole,
      pe.diffStatus,
    );
    const isDashed =
      strokeSpec.dashed || pe.line === "dashed" || pe.line === "dotted";
    const dashAttr = isDashed ? ` stroke-dasharray="5 4"` : "";
    const lineW = strokeSpec.width > 1 ? strokeSpec.width : 1.3;
    const start = pts[0]!;
    const n = pts.length;
    const pathD = buildRoundedPolylineSvgPath(pts, 8);
    const arrowD = buildOpenChevronPath(pts[n - 2]!, pts[n - 1]!, 6.4);

    parts.push(
      `<g opacity="${fmt(alpha)}">`,
      `<path d="${pathD}" fill="none" stroke="${escapeXml(strokeSpec.color)}" stroke-width="${fmt(lineW)}" stroke-linecap="round" stroke-linejoin="round"${dashAttr}/>`,
      `<circle cx="${fmt(start.x)}" cy="${fmt(start.y)}" r="2" fill="${escapeXml(strokeSpec.color)}"/>`,
      `<path d="${arrowD}" fill="none" stroke="${escapeXml(strokeSpec.color)}" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"/>`,
      `</g>`,
    );
  }

  // 3. Leaf & collapsed cards
  for (const node of allNodes) {
    if (node.mode === "container") continue;
    const f = node.frontier;
    const el = f.element;
    const tone = palette.tones[el.style.color] ?? palette.defaultTone;
    const r = node.worldRect;
    const alpha = (f.isSpotlighted ? 1 : 0.14) * (f.diffStatus === "removed" ? 0.68 : 1);
    const strokeSpec = resolveSemanticStroke(
      palette,
      tone.stroke,
      f.traceRole,
      f.diffStatus,
    );
    const isDashed = strokeSpec.dashed || el.style.border === "dashed";
    const isDotted = !isDashed && el.style.border === "dotted";
    const dashAttr = isDashed
      ? ` stroke-dasharray="5 4"`
      : isDotted
        ? ` stroke-dasharray="2 3"`
        : "";

    const hasSubline = Boolean(el.description || el.technology);
    const titleY = hasSubline ? r.y + 21 : r.y + r.height / 2;
    const isIconShape = el.style.shape !== "rectangle";
    const titleX = r.x + (isIconShape ? 30 : 25);
    const rightReserve = node.mode === "collapsed" ? 56 : 16;
    const title = truncateByWidth(
      el.title,
      Math.max(32, r.x + r.width - rightReserve - titleX),
      7.6,
    );

    const cardParts: string[] = [
      `<g opacity="${fmt(alpha)}">`,
      `<rect x="${fmt(r.x)}" y="${fmt(r.y)}" width="${fmt(r.width)}" height="${fmt(r.height)}" rx="8" fill="${escapeXml(tone.fill)}" stroke="${escapeXml(strokeSpec.color)}" stroke-width="${fmt(strokeSpec.width)}"${dashAttr}/>`,
      renderShapeGlyphSvg(
        el.style.shape,
        r.x + (isIconShape ? 18 : 15),
        titleY,
        tone.accent,
      ),
      `<text x="${fmt(titleX)}" y="${fmt(titleY)}" fill="${escapeXml(tone.text)}" font-family="${SANS_FONT}" font-size="13" font-weight="600" dominant-baseline="central">${escapeXml(title)}</text>`,
    ];

    if (node.mode === "collapsed") {
      const pillW = 44;
      const pillH = 20;
      const pillX = r.x + r.width - 52;
      const pillY = titleY - pillH / 2;
      cardParts.push(
        `<rect x="${fmt(pillX)}" y="${fmt(pillY)}" width="${pillW}" height="${pillH}" rx="6" fill="${escapeXml(palette.badgeBg)}"/>`,
        `<text x="${fmt(pillX + pillW / 2)}" y="${fmt(pillY + pillH / 2 + 0.5)}" fill="${escapeXml(palette.badgeText)}" font-family="${MONO_FONT}" font-size="10.5" font-weight="500" text-anchor="middle" dominant-baseline="central">+${f.hiddenDescendantCount}</text>`,
      );
    }

    const diffBadge = formatDiffBadge(f.diffStatus, f.diffCounts);
    if (diffBadge) {
      const bColor =
        diffBadge.colorKey === "added"
          ? palette.diffAdded
          : diffBadge.colorKey === "removed"
            ? palette.diffRemoved
            : palette.diffModified;
      const bw = Math.max(18, Math.ceil(diffBadge.text.length * 6.5 + 10));
      const bx = r.x + r.width - bw - 8;
      const by = r.y + r.height - 20;
      cardParts.push(
        `<rect x="${fmt(bx)}" y="${fmt(by)}" width="${bw}" height="15" rx="4" fill="${escapeXml(palette.edgePillBg)}" stroke="${escapeXml(bColor)}" stroke-width="1"/>`,
        `<text x="${fmt(bx + bw / 2)}" y="${fmt(by + 7.5)}" fill="${escapeXml(bColor)}" font-family="${MONO_FONT}" font-size="9.5" font-weight="600" text-anchor="middle" dominant-baseline="central">${escapeXml(diffBadge.text)}</text>`,
      );
    } else if (f.hopDistance && f.hopDistance > 0) {
      const hopTxt = `#${f.hopDistance}`;
      const bx = r.x + r.width - 30;
      const by = r.y + r.height - 20;
      cardParts.push(
        `<rect x="${fmt(bx)}" y="${fmt(by)}" width="22" height="15" rx="4" fill="${escapeXml(palette.badgeBg)}"/>`,
        `<text x="${fmt(bx + 11)}" y="${fmt(by + 7.5)}" fill="${escapeXml(strokeSpec.color)}" font-family="${MONO_FONT}" font-size="9.5" font-weight="600" text-anchor="middle" dominant-baseline="central">${hopTxt}</text>`,
      );
    }

    if (hasSubline) {
      const contentW = r.width - 28;
      const startY = titleY + 18;
      if (el.description) {
        const lines = wrapByWidth(el.description, contentW, 6.4, 2);
        let y = startY;
        for (const line of lines) {
          cardParts.push(
            `<text x="${fmt(r.x + 14)}" y="${fmt(y)}" fill="${escapeXml(tone.subtext)}" font-family="${SANS_FONT}" font-size="11" dominant-baseline="hanging">${escapeXml(line)}</text>`,
          );
          y += 15;
        }
      } else if (el.technology) {
        const tech = truncateByWidth(el.technology, contentW, 6.4);
        cardParts.push(
          `<text x="${fmt(r.x + 14)}" y="${fmt(startY)}" fill="${escapeXml(tone.subtext)}" font-family="${MONO_FONT}" font-size="10.5" dominant-baseline="hanging">${escapeXml(tech)}</text>`,
        );
      }
    }

    cardParts.push(`</g>`);
    parts.push(cardParts.join(""));
  }

  // 4. Collision-free edge labels above cards
  const resolvedSvgLabels = layoutEdgeLabels(
    allNodes.map((n) => ({
      id: n.id,
      mode: n.mode,
      rect: n.worldRect,
      headerHeight: n.headerHeight,
      opacity: 1,
    })),
    preparedEdges.map(({ edge, pts }) => ({
      id: edge.id,
      points: pts,
      edge: edge.edge,
      opacity: 1,
      isSpotlighted: edge.edge.isSpotlighted,
    })),
    0,
    1,
  );

  for (const { edge } of preparedEdges) {
    const resolved = resolvedSvgLabels.get(edge.id);
    if (!resolved || resolved.mode === "hidden" || resolved.text.length === 0) {
      continue;
    }
    const pe = edge.edge;
    const anchor = resolved.anchor;
    const alpha =
      (pe.isSpotlighted ? 1 : 0.1) * (pe.diffStatus === "removed" ? 0.68 : 1);
    const isCompact = resolved.mode === "compact";
    const isBundled = pe.count > 1;
    const truncated = resolved.text;
    const estW = Math.ceil(measureUnits(truncated) * (isCompact ? 6.6 : 6.2));

    if (isBundled || isCompact) {
      const pillW = Math.max(isCompact ? 28 : 0, estW + (isCompact ? 12 : 14));
      const pillH = isCompact ? 19 : 20;
      const font = isCompact ? MONO_FONT : SANS_FONT;
      parts.push(
        `<g opacity="${fmt(alpha)}">`,
        `<rect x="${fmt(anchor.x - pillW / 2)}" y="${fmt(anchor.y - pillH / 2)}" width="${pillW}" height="${pillH}" rx="6" fill="${escapeXml(palette.edgePillBg)}" stroke="${escapeXml(palette.edgePillBorder)}" stroke-width="1"/>`,
        `<text x="${fmt(anchor.x)}" y="${fmt(anchor.y + 0.5)}" fill="${escapeXml(palette.edgePillText)}" font-family="${font}" font-size="10.5" font-weight="500" text-anchor="middle" dominant-baseline="central">${escapeXml(truncated)}</text>`,
        `</g>`,
      );
    } else {
      const haloW = estW + 10;
      const haloH = 16;
      parts.push(
        `<g opacity="${fmt(alpha)}">`,
        `<rect x="${fmt(anchor.x - haloW / 2)}" y="${fmt(anchor.y - haloH / 2)}" width="${haloW}" height="${haloH}" rx="4" fill="${escapeXml(palette.background)}" opacity="0.92"/>`,
        `<text x="${fmt(anchor.x)}" y="${fmt(anchor.y + 0.5)}" fill="${escapeXml(palette.edgeLabelText)}" font-family="${SANS_FONT}" font-size="10.5" text-anchor="middle" dominant-baseline="central">${escapeXml(truncated)}</text>`,
        `</g>`,
      );
    }
  }

  parts.push(`</svg>`);
  return parts.filter(Boolean).join("\n");
}
