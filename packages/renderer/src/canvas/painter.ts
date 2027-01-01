import type {
  DisplayBoundaryLink,
  DisplayEdgeItem,
  DisplayList,
  DisplayNodeItem,
  ElementShape,
  Fqn,
  LodTier,
  Point,
} from "@unfurl/contracts";
import {
  formatDiffSummaryBadge,
  resolveElementTone,
  resolveSemanticStroke,
  UNFURL_FONTS,
  UNFURL_RADII,
} from "../core/design-tokens.ts";
import {
  ACTIVE_MAX_TEXT_PX,
  formatEdgeDisplayLabel,
  RESTING_MAX_TEXT_PX,
} from "../core/edge-label-layout.ts";
import {
  computeMinimapLayout,
  projectWorldRectToMinimap,
} from "../core/minimap.ts";
import {
  getCanvasPalette,
  type CanvasPalette,
  type CanvasThemeMode,
  type SemanticTone,
} from "./theme.ts";

const SANS_FONT = UNFURL_FONTS.sans;
const MONO_FONT = UNFURL_FONTS.mono;

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function truncateText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string {
  if (maxWidth <= 8) return "";
  if (ctx.measureText(text).width <= maxWidth) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (ctx.measureText(`${text.slice(0, mid)}…`).width <= maxWidth) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return lo > 0 ? `${text.slice(0, lo)}…` : "…";
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  if (maxWidth <= 12 || maxLines <= 0 || text.length === 0) return [];
  const normalized = text.replace(/\s+/g, " ").trim();
  const lines: string[] = [];
  let remaining = normalized;

  while (remaining.length > 0 && lines.length < maxLines) {
    if (ctx.measureText(remaining).width <= maxWidth) {
      lines.push(remaining);
      break;
    }
    if (lines.length === maxLines - 1) {
      lines.push(truncateText(ctx, remaining, maxWidth));
      break;
    }

    let lo = 1;
    let hi = remaining.length;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (ctx.measureText(remaining.slice(0, mid)).width <= maxWidth) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }

    let splitAt = lo;
    const nextCode = remaining.charCodeAt(splitAt);
    const prevCode = remaining.charCodeAt(splitAt - 1);
    if (prevCode < 0x2e80 && nextCode < 0x2e80 && remaining[splitAt] !== " ") {
      const lastSpace = remaining.lastIndexOf(" ", splitAt);
      if (lastSpace > Math.floor(splitAt * 0.45)) {
        splitAt = lastSpace;
      }
    }

    lines.push(remaining.slice(0, splitAt).trimEnd());
    remaining = remaining.slice(splitAt).trimStart();
  }

  return lines;
}

function drawRoundedPolyline(
  ctx: CanvasRenderingContext2D,
  pts: readonly Point[],
  radius: number,
): void {
  if (pts.length < 2) return;
  ctx.beginPath();
  ctx.moveTo(pts[0]!.x, pts[0]!.y);
  if (pts.length === 2) {
    ctx.lineTo(pts[1]!.x, pts[1]!.y);
    return;
  }
  for (let i = 1; i < pts.length - 1; i++) {
    const prev = pts[i - 1]!;
    const cur = pts[i]!;
    const next = pts[i + 1]!;
    const len1 = Math.hypot(cur.x - prev.x, cur.y - prev.y);
    const len2 = Math.hypot(next.x - cur.x, next.y - cur.y);
    const r = Math.min(radius, len1 * 0.45, len2 * 0.45);
    if (r > 0.5) {
      ctx.arcTo(cur.x, cur.y, next.x, next.y, r);
    } else {
      ctx.lineTo(cur.x, cur.y);
    }
  }
  const last = pts[pts.length - 1]!;
  ctx.lineTo(last.x, last.y);
}

function drawOpenChevronArrow(
  ctx: CanvasRenderingContext2D,
  from: Point,
  to: Point,
  size: number,
): void {
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  const spread = Math.PI / 5.5;
  ctx.beginPath();
  ctx.moveTo(
    to.x - size * Math.cos(angle - spread),
    to.y - size * Math.sin(angle - spread),
  );
  ctx.lineTo(to.x, to.y);
  ctx.lineTo(
    to.x - size * Math.cos(angle + spread),
    to.y - size * Math.sin(angle + spread),
  );
  ctx.stroke();
}

function resolveTone(palette: CanvasPalette, colorKey: string): SemanticTone {
  return resolveElementTone(palette, colorKey);
}

function drawShapeGlyph(
  ctx: CanvasRenderingContext2D,
  shape: ElementShape,
  cx: number,
  cy: number,
  color: string,
): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 1.35;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  if (shape === "cylinder") {
    const rx = 4.8;
    const ry = 2.0;
    const topY = cy - 4.0;
    const midY = cy + 0.2;
    const botY = cy + 4.2;

    ctx.beginPath();
    ctx.ellipse(cx, topY, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(cx - rx, topY);
    ctx.lineTo(cx - rx, botY);
    ctx.ellipse(cx, botY, rx, ry, 0, Math.PI, 0, true);
    ctx.lineTo(cx + rx, topY);
    ctx.stroke();

    ctx.beginPath();
    ctx.ellipse(cx, midY, rx, ry, 0, Math.PI, 0, true);
    ctx.stroke();
  } else if (shape === "storage") {
    // Horizontal storage drum (distinct from vertical database cylinder)
    const rx = 1.8;
    const ry = 4.1;
    const leftX = cx - 3.6;
    const rightX = cx + 3.8;

    ctx.beginPath();
    ctx.ellipse(leftX, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(leftX, cy - ry);
    ctx.lineTo(rightX, cy - ry);
    ctx.ellipse(rightX, cy, rx, ry, 0, -Math.PI / 2, Math.PI / 2, false);
    ctx.lineTo(leftX, cy + ry);
    ctx.stroke();

    ctx.beginPath();
    ctx.ellipse(cx + 0.4, cy, rx, ry, 0, -Math.PI / 2, Math.PI / 2, false);
    ctx.stroke();
  } else if (shape === "bucket") {
    // Tapered cloud object bucket with top rim
    const topY = cy - 3.4;
    const botY = cy + 4.4;
    ctx.beginPath();
    ctx.ellipse(cx, topY, 4.8, 1.5, 0, 0, Math.PI * 2);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(cx - 4.8, topY);
    ctx.lineTo(cx - 3.3, botY);
    ctx.lineTo(cx + 3.3, botY);
    ctx.lineTo(cx + 4.8, topY);
    ctx.stroke();
  } else if (shape === "document") {
    // Folded-corner document outline
    ctx.beginPath();
    ctx.moveTo(cx - 4.2, cy - 5.0);
    ctx.lineTo(cx + 1.6, cy - 5.0);
    ctx.lineTo(cx + 4.2, cy - 2.4);
    ctx.lineTo(cx + 4.2, cy + 5.0);
    ctx.lineTo(cx - 4.2, cy + 5.0);
    ctx.closePath();
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(cx + 1.6, cy - 5.0);
    ctx.lineTo(cx + 1.6, cy - 2.4);
    ctx.lineTo(cx + 4.2, cy - 2.4);
    ctx.stroke();
  } else if (shape === "person") {
    ctx.beginPath();
    ctx.arc(cx, cy - 2.6, 2.3, 0, Math.PI * 2);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy + 6.4, 4.6, Math.PI * 1.18, Math.PI * 1.82);
    ctx.stroke();
  } else if (shape === "queue") {
    ctx.beginPath();
    ctx.moveTo(cx - 5, cy - 3.2);
    ctx.lineTo(cx + 5, cy - 3.2);
    ctx.moveTo(cx - 5, cy);
    ctx.lineTo(cx + 5, cy);
    ctx.moveTo(cx - 5, cy + 3.2);
    ctx.lineTo(cx + 2, cy + 3.2);
    ctx.stroke();
  } else if (shape === "browser") {
    roundRectPath(ctx, cx - 5.5, cy - 4.5, 11, 9, 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - 5.5, cy - 1.5);
    ctx.lineTo(cx + 5.5, cy - 1.5);
    ctx.stroke();
  } else if (shape === "mobile") {
    roundRectPath(ctx, cx - 3.8, cy - 5.5, 7.6, 11, 1.8);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy + 3.2, 0.7, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.arc(cx, cy, 3, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

const MAX_TEXT_CACHE_ENTRIES = 4096;
const MAX_GRID_PATTERN_ENTRIES = 64;

export class Canvas2DPainter {
  private themeMode: CanvasThemeMode = "dark";
  private minimapVisible = true;
  private readonly truncateCache = new Map<string, string>();
  private readonly wrapCache = new Map<string, readonly string[]>();
  private readonly edgeLabelCache = new Map<
    string,
    { readonly truncated: string; readonly width: number }
  >();
  private readonly gridPatternCache = new Map<string, CanvasPattern | null>();

  setTheme(mode: CanvasThemeMode): void {
    this.themeMode = mode;
  }

  setMinimapVisible(visible: boolean): void {
    this.minimapVisible = visible;
  }

  isMinimapVisible(): boolean {
    return this.minimapVisible;
  }

  private cachedTruncate(
    ctx: CanvasRenderingContext2D,
    text: string,
    maxWidth: number,
  ): string {
    const widthKey = Math.floor(maxWidth);
    const key = `${ctx.font}\0${widthKey}\0${text}`;
    const hit = this.truncateCache.get(key);
    if (hit !== undefined) return hit;
    const result = truncateText(ctx, text, widthKey);
    if (this.truncateCache.size >= MAX_TEXT_CACHE_ENTRIES) {
      this.truncateCache.clear();
    }
    this.truncateCache.set(key, result);
    return result;
  }

  private cachedWrap(
    ctx: CanvasRenderingContext2D,
    text: string,
    maxWidth: number,
    maxLines: number,
  ): readonly string[] {
    const widthKey = Math.floor(maxWidth);
    const key = `${ctx.font}\0${widthKey}\0${maxLines}\0${text}`;
    const hit = this.wrapCache.get(key);
    if (hit !== undefined) return hit;
    const result = wrapTextLines(ctx, text, widthKey, maxLines);
    if (this.wrapCache.size >= MAX_TEXT_CACHE_ENTRIES) {
      this.wrapCache.clear();
    }
    this.wrapCache.set(key, result);
    return result;
  }

  private cachedEdgeLabel(
    ctx: CanvasRenderingContext2D,
    label: string,
    maxWidth: number,
  ): { readonly truncated: string; readonly width: number } {
    const key = `${ctx.font}\0${maxWidth}\0${label}`;
    const hit = this.edgeLabelCache.get(key);
    if (hit !== undefined) return hit;
    const truncated = truncateText(ctx, label, maxWidth);
    const width = ctx.measureText(truncated).width;
    if (this.edgeLabelCache.size >= MAX_TEXT_CACHE_ENTRIES) {
      this.edgeLabelCache.clear();
    }
    const entry = { truncated, width };
    this.edgeLabelCache.set(key, entry);
    return entry;
  }

  paint(
    ctx: CanvasRenderingContext2D,
    displayList: DisplayList,
    dpr: number,
  ): void {
    const palette = getCanvasPalette(this.themeMode);
    const { camera, lod, viewportWidth, viewportHeight } = displayList;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // 1. Matte background
    ctx.fillStyle = palette.background;
    ctx.fillRect(0, 0, viewportWidth, viewportHeight);

    // 2. Whisper-subtle architectural dot grid (cached CanvasPattern tile)
    this.drawGrid(
      ctx,
      palette,
      camera.panX,
      camera.panY,
      camera.zoom,
      viewportWidth,
      viewportHeight,
      dpr,
    );

    // 3. World camera transform
    ctx.translate(camera.panX, camera.panY);
    ctx.scale(camera.zoom, camera.zoom);

    // 4. Compound Containers first (back-to-front)
    let boundaryCounts: Map<Fqn, number> | null = null;
    if (displayList.boundaryLinks && displayList.boundaryLinks.length > 0) {
      boundaryCounts = new Map<Fqn, number>();
      for (const link of displayList.boundaryLinks) {
        boundaryCounts.set(
          link.containerId,
          (boundaryCounts.get(link.containerId) ?? 0) + link.count,
        );
      }
    }
    for (const node of displayList.nodes) {
      if (node.mode === "container") {
        this.drawContainer(
          ctx,
          palette,
          node,
          lod,
          boundaryCounts?.get(node.id) ?? 0,
        );
      }
    }

    // 5. Edge polylines, boundary tethers & arrowheads (below cards)
    for (const edge of displayList.edges) {
      this.drawEdgePath(ctx, palette, edge);
    }
    if (displayList.boundaryLinks && displayList.boundaryLinks.length > 0) {
      for (const link of displayList.boundaryLinks) {
        this.drawBoundaryLink(ctx, palette, link);
      }
    }

    // 6. Leaf & Collapsed Cards
    for (const node of displayList.nodes) {
      if (node.mode !== "container") {
        this.drawCard(ctx, palette, node, lod);
      }
    }

    // 7. Edge labels & active boundary link labels (resting first, active on top)
    for (const edge of displayList.edges) {
      if (!edge.isHovered && !edge.isSelected) {
        this.drawEdgeLabel(ctx, palette, edge, lod, camera.zoom);
      }
    }
    for (const edge of displayList.edges) {
      if (edge.isHovered || edge.isSelected) {
        this.drawEdgeLabel(ctx, palette, edge, lod, camera.zoom);
      }
    }
    if (displayList.boundaryLinks && displayList.boundaryLinks.length > 0) {
      for (const link of displayList.boundaryLinks) {
        if (link.isHighlighted && link.label.length > 0 && camera.zoom >= 0.25) {
          this.drawBoundaryLinkLabel(ctx, palette, link);
        }
      }
    }

    // 8. Zero-React screen-space Canvas 2D Minimap radar
    if (this.minimapVisible) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.drawMinimap(ctx, palette, displayList);
    }

    ctx.restore();
  }

  private drawMinimap(
    ctx: CanvasRenderingContext2D,
    palette: CanvasPalette,
    displayList: DisplayList,
  ): void {
    const nodes = displayList.minimapNodes;
    if (!nodes || nodes.length === 0) return;
    const layout = computeMinimapLayout(
      displayList.worldBounds,
      displayList.camera,
      displayList.viewportWidth,
      displayList.viewportHeight,
    );
    if (!layout) return;

    const p = layout.panelRect;
    ctx.save();

    // Recessed architectural glass panel
    roundRectPath(ctx, p.x, p.y, p.width, p.height, UNFURL_RADII.lg);
    ctx.fillStyle = palette.hudGlass;
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = palette.hudBorder;
    ctx.stroke();

    // Clip silhouettes and viewport lens cleanly inside the radar frame
    if (typeof ctx.clip === "function") {
      roundRectPath(
        ctx,
        p.x + 1,
        p.y + 1,
        p.width - 2,
        p.height - 2,
        UNFURL_RADII.md,
      );
      ctx.clip();
    }

    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i]!;
      const r = projectWorldRectToMinimap(layout, node.rect);
      const tone = resolveTone(palette, node.color);
      const sem = resolveSemanticStroke(
        palette,
        tone.accent,
        1,
        node.traceRole,
        node.diffStatus,
      );

      if (node.mode === "container") {
        ctx.globalAlpha = node.isSpotlighted ? 0.85 : 0.2;
        ctx.fillStyle = tone.containerFill;
        ctx.fillRect(r.x, r.y, r.width, r.height);
        ctx.lineWidth = 0.85;
        ctx.strokeStyle = node.isSelected
          ? palette.selectionRing
          : sem.active
            ? sem.color
            : palette.hudBorderStrong;
        ctx.strokeRect(r.x, r.y, r.width, r.height);
      } else {
        ctx.globalAlpha = node.isSpotlighted ? 0.85 : 0.2;
        ctx.fillStyle = node.isSelected
          ? palette.selectionRing
          : sem.active
            ? sem.color
            : tone.accent;
        ctx.fillRect(r.x, r.y, r.width, r.height);
      }
    }

    // Active camera frustum lens
    const vp = layout.clampedViewportRect;
    ctx.globalAlpha = 1;
    ctx.fillStyle = palette.hudHover;
    ctx.fillRect(vp.x, vp.y, vp.width, vp.height);
    ctx.lineWidth = 1.25;
    ctx.strokeStyle = palette.selectionRing;
    ctx.strokeRect(vp.x, vp.y, vp.width, vp.height);

    ctx.restore();
  }

  private getOrCreateGridPattern(
    ctx: CanvasRenderingContext2D,
    dotColor: string,
    tilePx: number,
    dotPx: number,
  ): CanvasPattern | null {
    if (
      typeof ctx.createPattern !== "function" ||
      typeof DOMMatrix === "undefined"
    ) {
      return null;
    }
    const key = `${dotColor}\0${tilePx}`;
    const cached = this.gridPatternCache.get(key);
    if (cached !== undefined) return cached;

    let tile: OffscreenCanvas | HTMLCanvasElement | null = null;
    if (typeof OffscreenCanvas !== "undefined") {
      tile = new OffscreenCanvas(tilePx, tilePx);
    } else if (typeof document !== "undefined") {
      const el = document.createElement("canvas");
      el.width = tilePx;
      el.height = tilePx;
      tile = el;
    }
    if (!tile) return null;

    const tileCtx = tile.getContext("2d") as
      | CanvasRenderingContext2D
      | OffscreenCanvasRenderingContext2D
      | null;
    if (!tileCtx) return null;

    tileCtx.fillStyle = dotColor;
    tileCtx.fillRect(0, 0, dotPx, dotPx);

    const pattern = ctx.createPattern(tile as CanvasImageSource, "repeat");
    if (this.gridPatternCache.size >= MAX_GRID_PATTERN_ENTRIES) {
      this.gridPatternCache.clear();
    }
    this.gridPatternCache.set(key, pattern);
    return pattern;
  }

  private drawGrid(
    ctx: CanvasRenderingContext2D,
    palette: CanvasPalette,
    panX: number,
    panY: number,
    zoom: number,
    vw: number,
    vh: number,
    dpr: number,
  ): void {
    const baseStep = zoom < 0.25 ? 112 : zoom < 0.55 ? 56 : 28;
    let step = baseStep * zoom;
    if (step < 11) return;
    while ((vw / step) * (vh / step) > 9000) {
      step *= 2;
    }

    const offsetX = ((panX % step) + step) % step;
    const offsetY = ((panY % step) + step) % step;

    const tilePx = Math.max(12, Math.round(step * Math.max(1, dpr)));
    const scale = step / tilePx;
    const dotPx = Math.max(1, 1.25 / scale);
    const pattern = this.getOrCreateGridPattern(
      ctx,
      palette.gridDot,
      tilePx,
      dotPx,
    );
    if (pattern && typeof pattern.setTransform === "function") {
      pattern.setTransform(
        new DOMMatrix().translate(offsetX, offsetY).scale(scale, scale),
      );
      ctx.fillStyle = pattern;
      ctx.fillRect(0, 0, vw, vh);
      return;
    }

    ctx.fillStyle = palette.gridDot;
    const dotSize = 1.25;
    ctx.beginPath();
    for (let x = offsetX; x < vw; x += step) {
      for (let y = offsetY; y < vh; y += step) {
        ctx.rect(x, y, dotSize, dotSize);
      }
    }
    ctx.fill();
  }

  private drawContainer(
    ctx: CanvasRenderingContext2D,
    palette: CanvasPalette,
    node: DisplayNodeItem,
    lod: LodTier,
    boundaryRelCount = 0,
  ): void {
    const tone = resolveTone(palette, node.frontier.element.style.color);
    const { rect } = node;
    const removedMult = node.frontier.diffStatus === "removed" ? 0.68 : 1;
    const alpha = node.opacity * (node.isSpotlighted ? 1 : 0.14) * removedMult;
    const sem = resolveSemanticStroke(
      palette,
      tone.stroke,
      1,
      node.frontier.traceRole,
      node.frontier.diffStatus,
    );

    ctx.save();
    ctx.globalAlpha = alpha;

    // Subtle recessed architectural frame (no heavy header band, no dashed clutter)
    roundRectPath(ctx, rect.x, rect.y, rect.width, rect.height, UNFURL_RADII.xl);
    ctx.fillStyle = tone.containerFill;
    ctx.fill();

    if (sem.dashed) {
      ctx.setLineDash([5, 4]);
    }
    ctx.lineWidth = node.isSelected
      ? 1.75
      : sem.active
        ? sem.width
        : node.isHovered
          ? 1.4
          : 1;
    ctx.strokeStyle = node.isSelected
      ? palette.selectionRing
      : sem.active
        ? sem.color
        : node.isHovered
          ? palette.hoverRing
          : tone.stroke;
    ctx.stroke();
    ctx.setLineDash([]);

    // Clean inline top-left header
    const hdrH = Math.min(node.headerHeight, rect.height);
    const hdrCenterY = rect.y + hdrH / 2 + 2;

    ctx.fillStyle = tone.accent;
    ctx.beginPath();
    ctx.arc(rect.x + 14, hdrCenterY, 3, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = tone.text;
    ctx.font = `600 ${lod === 2 ? 14 : 12}px ${SANS_FONT}`;
    ctx.textBaseline = "middle";
    const showBoundaryBadge = boundaryRelCount > 0 && lod <= 1;
    const titleMaxW = Math.max(40, rect.width - (showBoundaryBadge ? 122 : 84));
    const titleStr = this.cachedTruncate(ctx, node.frontier.element.title, titleMaxW);
    ctx.fillText(titleStr, rect.x + 24, hdrCenterY);

    if (showBoundaryBadge) {
      const titleW = ctx.measureText(titleStr).width;
      const badgeTxt = `⤓${boundaryRelCount}`;
      const badgeW = Math.max(24, Math.ceil(badgeTxt.length * 6.8 + 10));
      const badgeX = rect.x + 24 + titleW + 8;
      if (badgeX + badgeW < rect.x + rect.width - 54) {
        roundRectPath(ctx, badgeX, hdrCenterY - 8.5, badgeW, 17, 5);
        ctx.fillStyle = palette.badgeBg;
        ctx.fill();
        ctx.fillStyle = palette.badgeText;
        ctx.font = `500 10px ${MONO_FONT}`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(badgeTxt, badgeX + badgeW / 2, hdrCenterY + 0.5);
        ctx.textAlign = "start";
      }
    }

    // Whisper-quiet top-right controls (borderless by default, soft pill on hover/select)
    if (lod <= 1) {
      const activeFrame = node.isHovered || node.isSelected;
      for (const act of node.actions) {
        ctx.save();
        if (activeFrame) {
          roundRectPath(
            ctx,
            act.rect.x,
            act.rect.y,
            act.rect.width,
            act.rect.height,
            6,
          );
          ctx.fillStyle = palette.badgeBg;
          ctx.fill();
        }

        ctx.globalAlpha = alpha * (activeFrame ? 0.92 : 0.42);
        ctx.fillStyle = tone.text;
        ctx.font = `500 13px ${MONO_FONT}`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        const glyph = act.kind === "refurl" ? "−" : "⌖";
        ctx.fillText(
          glyph,
          act.rect.x + act.rect.width / 2,
          act.rect.y + act.rect.height / 2 + 0.5,
        );
        ctx.textAlign = "start";
        ctx.restore();
      }
    }

    ctx.restore();
  }

  private drawCard(
    ctx: CanvasRenderingContext2D,
    palette: CanvasPalette,
    node: DisplayNodeItem,
    lod: LodTier,
  ): void {
    const el = node.frontier.element;
    const tone = resolveTone(palette, el.style.color);
    const { rect } = node;
    const removedMult = node.frontier.diffStatus === "removed" ? 0.68 : 1;
    const alpha = node.opacity * (node.isSpotlighted ? 1 : 0.14) * removedMult;
    const sem = resolveSemanticStroke(
      palette,
      tone.stroke,
      1,
      node.frontier.traceRole,
      node.frontier.diffStatus,
    );

    ctx.save();
    ctx.globalAlpha = alpha;

    // Zero-blur crisp architectural offset elevation in light mode (eliminates per-card Gaussian shadowBlur cost)
    const shape = el.style.shape;
    if (lod === 0 && palette.mode === "light") {
      roundRectPath(
        ctx,
        rect.x,
        rect.y + (node.isSelected ? 2 : 1.25),
        rect.width,
        rect.height,
        UNFURL_RADII.md,
      );
      ctx.fillStyle = palette.gridDot;
      ctx.fill();
    }

    roundRectPath(ctx, rect.x, rect.y, rect.width, rect.height, UNFURL_RADII.md);
    ctx.fillStyle = tone.fill;
    ctx.fill();

    const shouldStrokeBorder =
      el.style.border !== "none" ||
      node.isSelected ||
      node.isHovered ||
      sem.active;
    if (shouldStrokeBorder) {
      if (sem.dashed || el.style.border === "dashed") {
        ctx.setLineDash([5, 4]);
      } else if (el.style.border === "dotted") {
        ctx.setLineDash([2, 3]);
      }
      ctx.lineWidth = node.isSelected
        ? 1.85
        : sem.active
          ? sem.width
          : node.isHovered
            ? 1.4
            : 1;
      ctx.strokeStyle = node.isSelected
        ? palette.selectionRing
        : sem.active
          ? sem.color
          : node.isHovered
            ? palette.hoverRing
            : tone.stroke;
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Macro LOD 2: clean bold title only
    if (lod === 2) {
      ctx.fillStyle = tone.text;
      ctx.font = `600 15px ${SANS_FONT}`;
      ctx.textBaseline = "middle";
      const t = this.cachedTruncate(ctx, el.title, rect.width - 24);
      ctx.fillText(t, rect.x + 14, rect.y + rect.height / 2);
      ctx.restore();
      return;
    }

    const hasSubline = Boolean(el.description || el.technology);
    const titleY =
      lod === 0 && hasSubline ? rect.y + 21 : rect.y + rect.height / 2;

    // Crisp vector shape micro-glyph (or dot for default rectangle)
    const isIconShape = shape !== "rectangle";
    drawShapeGlyph(ctx, shape, rect.x + (isIconShape ? 18 : 15), titleY, tone.accent);

    // Title
    const titleX = rect.x + (isIconShape ? 30 : 25);
    const rightReserve = node.mode === "collapsed" ? 56 : 14;
    ctx.fillStyle = tone.text;
    ctx.font = `600 13px ${SANS_FONT}`;
    ctx.textBaseline = "middle";
    const title = this.cachedTruncate(
      ctx,
      el.title,
      rect.x + rect.width - rightReserve - titleX,
    );
    ctx.fillText(title, titleX, titleY);

    // Subtle borderless unfurl count pill on collapsed cards
    if (node.mode === "collapsed") {
      const act = node.actions.find((a) => a.kind === "unfurl");
      if (act) {
        const pillH = 20;
        const pillY = titleY - pillH / 2;
        roundRectPath(ctx, act.rect.x, pillY, act.rect.width, pillH, 6);
        ctx.fillStyle =
          node.isHovered || node.isSelected
            ? palette.badgeBgHover
            : palette.badgeBg;
        ctx.fill();

        ctx.fillStyle =
          node.isHovered || node.isSelected ? tone.text : palette.badgeText;
        ctx.font = `500 10.5px ${MONO_FONT}`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(
          `+${node.frontier.hiddenDescendantCount}`,
          act.rect.x + act.rect.width / 2,
          pillY + pillH / 2 + 0.5,
        );
        ctx.textAlign = "start";
      }
    }

    // Single clean secondary block at LOD 0 (description preferred, else technology)
    if (lod === 0 && hasSubline) {
      const contentW = rect.width - 28;
      const startY = titleY + 17;
      ctx.textBaseline = "top";
      ctx.fillStyle = tone.subtext;

      if (el.description) {
        ctx.font = `400 11px ${SANS_FONT}`;
        const lines = this.cachedWrap(ctx, el.description, contentW, 2);
        let y = startY;
        for (const line of lines) {
          ctx.fillText(line, rect.x + 14, y);
          y += 15;
        }
      } else if (el.technology) {
        ctx.font = `400 10.5px ${MONO_FONT}`;
        ctx.fillText(
          this.cachedTruncate(ctx, el.technology, contentW),
          rect.x + 14,
          startY,
        );
      }
    }

    // Compact bottom-right diff roll-up badge OR trace hop badge at LOD <= 1
    if (lod <= 1) {
      const diffLabel = formatDiffSummaryBadge(
        palette,
        node.frontier.diffStatus,
        node.frontier.diffCounts,
      );
      if (diffLabel) {
        const bColor = diffLabel.color;
        ctx.font = `600 9.5px ${MONO_FONT}`;
        const bw = Math.max(18, Math.ceil(diffLabel.text.length * 6.4 + 10));
        const bx = rect.x + rect.width - bw - 8;
        const by = rect.y + rect.height - 20;
        roundRectPath(ctx, bx, by, bw, 15, UNFURL_RADII.xs);
        ctx.fillStyle = palette.edgePillBg;
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = bColor;
        ctx.stroke();
        ctx.fillStyle = bColor;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(diffLabel.text, bx + bw / 2, by + 8);
        ctx.textAlign = "start";
      } else if (
        node.frontier.hopDistance !== undefined &&
        node.frontier.hopDistance !== null &&
        node.frontier.hopDistance > 0 &&
        sem.active
      ) {
        const hopTxt = `#${node.frontier.hopDistance}`;
        const bx = rect.x + rect.width - 30;
        const by = rect.y + rect.height - 20;
        roundRectPath(ctx, bx, by, 22, 15, UNFURL_RADII.xs);
        ctx.fillStyle = palette.badgeBg;
        ctx.fill();
        ctx.fillStyle = sem.color;
        ctx.font = `600 9.5px ${MONO_FONT}`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(hopTxt, bx + 11, by + 8);
        ctx.textAlign = "start";
      }
    }

    ctx.restore();
  }

  private drawEdgePath(
    ctx: CanvasRenderingContext2D,
    palette: CanvasPalette,
    item: DisplayEdgeItem,
  ): void {
    if (item.points.length < 2) return;
    const isActive = item.isSelected || item.isHovered;
    const removedMult = item.edge.diffStatus === "removed" ? 0.68 : 1;
    const alpha = item.opacity * (item.isSpotlighted ? 1 : 0.1) * removedMult;
    const sem = resolveSemanticStroke(
      palette,
      palette.edgeStroke,
      1.3,
      item.edge.traceRole,
      item.edge.diffStatus,
    );
    const strokeColor = isActive
      ? palette.edgeHighlight
      : sem.active
        ? sem.color
        : palette.edgeStroke;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = strokeColor;
    ctx.fillStyle = strokeColor;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    // Uniform stroke weight across all edges; two clean styles (solid vs crisp [5, 4] dash)
    ctx.lineWidth = isActive ? 1.85 : sem.active ? 1.65 : 1.3;
    if (
      sem.dashed ||
      item.edge.line === "dashed" ||
      item.edge.line === "dotted"
    ) {
      ctx.setLineDash([5, 4]);
    }

    drawRoundedPolyline(ctx, item.points, 8);
    ctx.stroke();
    ctx.setLineDash([]);

    // Subtle origin terminal port dot
    const start = item.points[0]!;
    ctx.beginPath();
    ctx.arc(start.x, start.y, isActive ? 2.4 : 2.0, 0, Math.PI * 2);
    ctx.fill();

    // Crisp solid open V-chevron arrowhead (always un-dashed & flush at target border)
    const n = item.points.length;
    ctx.lineWidth = isActive ? 1.9 : 1.45;
    drawOpenChevronArrow(
      ctx,
      item.points[n - 2]!,
      item.points[n - 1]!,
      isActive ? 7.2 : 6.4,
    );
    ctx.restore();
  }

  private drawBoundaryLink(
    ctx: CanvasRenderingContext2D,
    palette: CanvasPalette,
    link: DisplayBoundaryLink,
  ): void {
    if (link.points.length < 2) return;
    const alpha =
      link.opacity *
      (link.isSpotlighted ? 1 : 0.12) *
      (link.isHighlighted ? 0.95 : 0.56);
    const strokeColor = link.isHighlighted
      ? palette.edgeHighlight
      : palette.edgeStroke;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = strokeColor;
    ctx.fillStyle = palette.background;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.lineWidth = link.isHighlighted ? 1.6 : 1.15;

    ctx.setLineDash([4, 4]);
    drawRoundedPolyline(ctx, link.points, 6);
    ctx.stroke();
    ctx.setLineDash([]);

    const start = link.points[0]!;
    const end = link.points[link.points.length - 1]!;
    const portPt = link.direction === "down" ? start : end;

    // Hollow boundary-port ring on container wall / dock pin
    ctx.beginPath();
    ctx.arc(portPt.x, portPt.y, link.isHighlighted ? 3.1 : 2.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 1.3;
    ctx.stroke();

    // Open V-chevron arrowhead at target end
    const n = link.points.length;
    ctx.lineWidth = link.isHighlighted ? 1.65 : 1.3;
    drawOpenChevronArrow(
      ctx,
      link.points[n - 2]!,
      link.points[n - 1]!,
      link.isHighlighted ? 6.2 : 5.4,
    );
    ctx.restore();
  }

  private drawBoundaryLinkLabel(
    ctx: CanvasRenderingContext2D,
    palette: CanvasPalette,
    link: DisplayBoundaryLink,
  ): void {
    if (link.points.length < 2) return;
    const a = link.points[0]!;
    const b = link.points[link.points.length - 1]!;
    const midX = (a.x + b.x) * 0.5;
    const midY = (a.y + b.y) * 0.5;

    ctx.save();
    ctx.globalAlpha = link.opacity * (link.isSpotlighted ? 0.96 : 0.25);
    ctx.font = `500 10.5px ${SANS_FONT}`;
    const { truncated, width: textW } = this.cachedEdgeLabel(
      ctx,
      link.label,
      ACTIVE_MAX_TEXT_PX,
    );
    const pillW = textW + 14;
    const pillH = 20;
    roundRectPath(
      ctx,
      midX - pillW / 2,
      midY - pillH / 2,
      pillW,
      pillH,
      UNFURL_RADII.sm,
    );
    ctx.fillStyle = palette.edgePillBg;
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = palette.edgeHighlight;
    ctx.stroke();
    ctx.fillStyle = palette.edgeHighlight;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(truncated, midX, midY + 0.5);
    ctx.textAlign = "start";
    ctx.restore();
  }

  private drawEdgeLabel(
    ctx: CanvasRenderingContext2D,
    palette: CanvasPalette,
    item: DisplayEdgeItem,
    lod: LodTier,
    zoom: number,
  ): void {
    if (item.points.length < 2) return;
    if (item.labelMode === "hidden") return;

    const isActive = item.isSelected || item.isHovered;
    const alpha = item.opacity * (item.isSpotlighted ? 1 : 0.1);

    if (item.labelMode === undefined) {
      const showLabel =
        (lod === 0 &&
          (item.edge.primaryLabel.length > 0 || item.edge.count > 1)) ||
        (lod === 1 && (item.edge.count > 1 || isActive)) ||
        (lod === 2 && isActive);
      if (!showLabel || zoom < 0.18) return;
    } else if (zoom < 0.18) {
      return;
    }

    const isCompact = item.labelMode === "compact";
    const isBundled = item.edge.count > 1;
    const sem = resolveSemanticStroke(
      palette,
      palette.edgeStroke,
      1.3,
      item.edge.traceRole,
      item.edge.diffStatus,
    );
    const rawLabel =
      item.labelText && item.labelText.length > 0
        ? item.labelText
        : isCompact
          ? `×${item.edge.count}`
          : formatEdgeDisplayLabel(item.edge.primaryLabel, item.edge.count);
    if (rawLabel.length === 0) return;

    ctx.save();
    ctx.globalAlpha = alpha;

    const isPill = isCompact || isBundled || isActive || sem.active;
    ctx.font = `${isPill ? "500" : "400"} 10.5px ${isCompact ? MONO_FONT : SANS_FONT}`;
    const maxTextW = isActive ? ACTIVE_MAX_TEXT_PX : RESTING_MAX_TEXT_PX + 4;
    const { truncated, width: textW } = this.cachedEdgeLabel(
      ctx,
      rawLabel,
      maxTextW,
    );

    if (isPill) {
      const pillW = Math.max(isCompact ? 28 : 0, textW + (isCompact ? 12 : 14));
      const pillH = isCompact ? 19 : 20;
      const px = item.labelAnchor.x - pillW / 2;
      const py = item.labelAnchor.y - pillH / 2;

      roundRectPath(ctx, px, py, pillW, pillH, UNFURL_RADII.sm);
      ctx.fillStyle = palette.edgePillBg;
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = isActive
        ? palette.edgeHighlight
        : sem.active
          ? sem.color
          : palette.edgePillBorder;
      ctx.stroke();

      ctx.fillStyle = isActive
        ? palette.edgeHighlight
        : sem.active
          ? sem.color
          : palette.edgePillText;
    } else {
      // Borderless knock-out halo so text floats cleanly on the line with zero box clutter
      const haloW = textW + 10;
      const haloH = 16;
      ctx.save();
      ctx.globalAlpha = alpha * 0.92;
      roundRectPath(
        ctx,
        item.labelAnchor.x - haloW / 2,
        item.labelAnchor.y - haloH / 2,
        haloW,
        haloH,
        UNFURL_RADII.xs,
      );
      ctx.fillStyle = palette.background;
      ctx.fill();
      ctx.restore();

      ctx.fillStyle = palette.edgeLabelText;
    }

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(truncated, item.labelAnchor.x, item.labelAnchor.y + 0.5);
    ctx.textAlign = "start";
    ctx.restore();
  }
}
