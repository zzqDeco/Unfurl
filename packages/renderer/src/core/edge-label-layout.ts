import type {
  EdgeLabelMode,
  Fqn,
  FrontierNodeMode,
  LodTier,
  Point,
  ProjectedEdge,
  Rect,
} from "@unfurl/contracts";
import RBush, { type BBox } from "rbush";
import {
  computeEdgeLabelAnchor,
  normalizeOrthogonalPolyline,
} from "./polyline.ts";

export const RESTING_MAX_TEXT_PX = 136;
export const ACTIVE_MAX_TEXT_PX = 260;

export interface LabelObstacleNode {
  readonly id: Fqn;
  readonly mode: FrontierNodeMode;
  readonly rect: Rect;
  readonly headerHeight: number;
  readonly opacity: number;
  readonly isExiting?: boolean;
}

export interface LabelLayoutEdgeInput {
  readonly id: string;
  readonly points: readonly Point[];
  readonly edge: ProjectedEdge;
  readonly opacity: number;
  readonly isSpotlighted: boolean;
  readonly isHovered?: boolean;
  readonly isSelected?: boolean;
  readonly isExiting?: boolean;
  /** Optional precomputed candidate anchors to avoid regenerating per solve. */
  readonly candidates?: readonly Point[];
  /** Set true when `points` is already normalized via `normalizeOrthogonalPolyline`. */
  readonly alreadyNormalized?: boolean;
}

export interface ResolvedEdgeLabel {
  readonly mode: EdgeLabelMode;
  readonly anchor: Point;
  readonly text: string;
  readonly box: Rect | null;
}

function compareCodeUnit(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Normalizes bundled and single edge labels, removing redundant trailing `(+N)`
 * suffixes when a leading `×N` bundle prefix is already displayed.
 */
export function formatEdgeDisplayLabel(
  primaryLabel: string,
  count: number,
): string {
  const trimmed = primaryLabel.trim();
  if (count > 1) {
    const cleaned = trimmed.replace(/\s*\(\+\d+\)\s*$/, "").trim();
    return cleaned.length > 0 ? `×${count} ${cleaned}` : `×${count}`;
  }
  return trimmed;
}

export function measureLabelUnits(text: string): number {
  let u = 0;
  for (let i = 0; i < text.length; i++) {
    u += text.charCodeAt(i) >= 0x2e80 ? 1.82 : 1;
  }
  return u;
}

export function truncateLabelUnits(
  text: string,
  maxPx: number,
  pxPerUnit = 6.2,
): { readonly text: string; readonly widthPx: number } {
  const fullW = measureLabelUnits(text) * pxPerUnit;
  if (fullW <= maxPx) {
    return { text, widthPx: Math.ceil(fullW) };
  }
  const budget = Math.max(12, maxPx - pxPerUnit * 1.1);
  let acc = 0;
  let end = 0;
  for (let i = 0; i < text.length; i++) {
    const step = (text.charCodeAt(i) >= 0x2e80 ? 1.82 : 1) * pxPerUnit;
    if (acc + step > budget) break;
    acc += step;
    end = i + 1;
  }
  const truncated = end > 0 ? `${text.slice(0, end).trimEnd()}…` : "…";
  return {
    text: truncated,
    widthPx: Math.ceil(measureLabelUnits(truncated) * pxPerUnit),
  };
}

/**
 * Emits deterministic candidate anchors along the highest-scoring straight segments
 * of an orthogonal polyline (`0.50` center first, then staggered fractions `0.33 / 0.67 / 0.20 / 0.80`
 * and secondary segments) so parallel edges can slide past each other and past card borders.
 */
export function generateEdgeLabelCandidates(
  points: readonly Point[],
  alreadyNormalized = false,
): Point[] {
  const normalized = alreadyNormalized
    ? points
    : normalizeOrthogonalPolyline(points);
  if (normalized.length < 2) {
    return [computeEdgeLabelAnchor(points)];
  }
  if (normalized.length === 2) {
    const a = normalized[0]!;
    const b = normalized[1]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const fracs =
      len >= 110
        ? [0.5, 0.33, 0.67, 0.2, 0.8]
        : len >= 56
          ? [0.5, 0.35, 0.65]
          : [0.5];
    return fracs.map((t) => ({
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
    }));
  }

  interface ScoredSegment {
    readonly a: Point;
    readonly b: Point;
    readonly len: number;
    readonly score: number;
  }

  const segs: ScoredSegment[] = [];
  const segCount = normalized.length - 1;
  for (let i = 0; i < segCount; i++) {
    const a = normalized[i]!;
    const b = normalized[i + 1]!;
    const dx = Math.abs(b.x - a.x);
    const dy = Math.abs(b.y - a.y);
    const len = Math.hypot(dx, dy);
    if (len < 16) continue;
    const isHorizontal = dx >= dy;
    const isShortTerminalStub = (i === 0 || i === segCount - 1) && len < 22;
    const score =
      len * (isHorizontal ? 1.15 : 1.0) * (isShortTerminalStub ? 0.35 : 1.0);
    segs.push({ a, b, len, score });
  }

  if (segs.length === 0) {
    return [computeEdgeLabelAnchor(normalized)];
  }

  segs.sort((s1, s2) => s2.score - s1.score);

  const rawCandidates: Point[] = [];
  const topSegs = segs.slice(0, 3);

  // First try center of each top segment, then staggered positions along the best segments
  for (const seg of topSegs) {
    rawCandidates.push({
      x: (seg.a.x + seg.b.x) * 0.5,
      y: (seg.a.y + seg.b.y) * 0.5,
    });
  }
  for (const seg of topSegs) {
    const fracs =
      seg.len >= 110
        ? [0.33, 0.67, 0.2, 0.8]
        : seg.len >= 56
          ? [0.35, 0.65]
          : [];
    for (const t of fracs) {
      rawCandidates.push({
        x: seg.a.x + (seg.b.x - seg.a.x) * t,
        y: seg.a.y + (seg.b.y - seg.a.y) * t,
      });
    }
  }

  const deduped: Point[] = [];
  for (const cand of rawCandidates) {
    let tooClose = false;
    for (let i = 0; i < deduped.length; i++) {
      const existing = deduped[i]!;
      const dx = existing.x - cand.x;
      const dy = existing.y - cand.y;
      if (dx * dx + dy * dy < 100) {
        tooClose = true;
        break;
      }
    }
    if (!tooClose) {
      deduped.push(cand);
    }
  }

  return deduped.length > 0 ? deduped : [computeEdgeLabelAnchor(normalized)];
}

function makeCenteredBox(
  anchor: Point,
  width: number,
  height: number,
  padX = 0,
  padY = 0,
): Rect {
  return {
    x: anchor.x - width * 0.5 - padX,
    y: anchor.y - height * 0.5 - padY,
    width: width + padX * 2,
    height: height + padY * 2,
  };
}

function toBBox(box: Rect): BBox {
  return {
    minX: box.x,
    minY: box.y,
    maxX: box.x + box.width,
    maxY: box.y + box.height,
  };
}

/**
 * Zero-allocation strict interior overlap query matching `<` / `>` AABB semantics
 * (touching borders do not trigger a false collision).
 */
function collidesStrict(
  tree: RBush<BBox>,
  scratch: BBox,
  box: Rect,
): boolean {
  const eps = 1e-4;
  const minX = box.x + eps;
  const minY = box.y + eps;
  const maxX = box.x + box.width - eps;
  const maxY = box.y + box.height - eps;
  if (minX >= maxX || minY >= maxY) return false;
  scratch.minX = minX;
  scratch.minY = minY;
  scratch.maxX = maxX;
  scratch.maxY = maxY;
  return tree.collides(scratch);
}

function totalPolylineLength(points: readonly Point[]): number {
  let sum = 0;
  for (let i = 1; i < points.length; i++) {
    sum += Math.hypot(
      points[i]!.x - points[i - 1]!.x,
      points[i]!.y - points[i - 1]!.y,
    );
  }
  return sum;
}

/**
 * Projects active node cards and container headers into RBush-ready obstacle boxes.
 */
export function buildLabelObstacleBoxes(
  nodes: readonly LabelObstacleNode[],
): BBox[] {
  const obstacles: BBox[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]!;
    if (node.isExiting || node.opacity < 0.15) continue;
    const r = node.rect;
    if (node.mode === "container") {
      const hdrH = Math.min(r.height, Math.max(28, node.headerHeight + 4));
      obstacles.push({
        minX: r.x,
        minY: r.y,
        maxX: r.x + r.width,
        maxY: r.y + hdrH,
      });
    } else {
      obstacles.push({
        minX: r.x - 5,
        minY: r.y - 4,
        maxX: r.x + r.width + 5,
        maxY: r.y + r.height + 4,
      });
    }
  }
  return obstacles;
}

export function buildLabelObstacleTree(
  nodes: readonly LabelObstacleNode[],
): RBush<BBox> {
  const tree = new RBush<BBox>();
  tree.load(buildLabelObstacleBoxes(nodes));
  return tree;
}

/**
 * Resolves a single hovered or selected edge's elevated full pill in O(K log N)
 * against a prebuilt obstacle RBush without re-solving resting edges across the graph.
 */
export function resolveActiveEdgeLabel(
  obstacleTree: RBush<BBox>,
  item: LabelLayoutEdgeInput,
  zoom: number,
  precomputedCandidates?: readonly Point[],
): ResolvedEdgeLabel {
  const fallbackAnchor =
    precomputedCandidates && precomputedCandidates.length > 0
      ? precomputedCandidates[0]!
      : computeEdgeLabelAnchor(item.points);

  if (
    zoom < 0.18 ||
    item.isExiting ||
    item.opacity < 0.15 ||
    item.points.length < 2
  ) {
    return {
      mode: "hidden",
      anchor: fallbackAnchor,
      text: "",
      box: null,
    };
  }

  const formatted = formatEdgeDisplayLabel(
    item.edge.primaryLabel,
    item.edge.count,
  );
  if (formatted.length === 0) {
    return {
      mode: "hidden",
      anchor: fallbackAnchor,
      text: "",
      box: null,
    };
  }

  const candidates =
    precomputedCandidates && precomputedCandidates.length > 0
      ? precomputedCandidates
      : item.candidates && item.candidates.length > 0
        ? item.candidates
        : generateEdgeLabelCandidates(
            item.points,
            Boolean(item.alreadyNormalized),
          );

  const { text, widthPx } = truncateLabelUnits(formatted, ACTIVE_MAX_TEXT_PX);
  const boxW = widthPx + 18;
  const boxH = 22;
  const scratch: BBox = { minX: 0, minY: 0, maxX: 0, maxY: 0 };

  let chosenAnchor = candidates[0]!;
  for (let i = 0; i < candidates.length; i++) {
    const cand = candidates[i]!;
    const testBox = makeCenteredBox(cand, boxW, boxH, 2, 2);
    if (!collidesStrict(obstacleTree, scratch, testBox)) {
      chosenAnchor = cand;
      break;
    }
  }

  return {
    mode: "full",
    anchor: chosenAnchor,
    text,
    box: makeCenteredBox(chosenAnchor, boxW, boxH, 0, 0),
  };
}

/**
 * Deterministic 2D edge-label placement & progressive-degradation solver.
 * Uses RBush spatial indexing for O(E * K * log(N + E)) collision rejection so
 * resting edge labels never overlap node cards, container headers, or higher-priority
 * labels; degrades tight bundled edges to compact `×N` badges and suppresses crowded
 * unbundled resting text until hovered or selected.
 */
export function layoutEdgeLabels(
  nodes: readonly LabelObstacleNode[],
  edges: readonly LabelLayoutEdgeInput[],
  lod: LodTier,
  zoom: number,
  prebuiltObstacleTree?: RBush<BBox>,
): Map<string, ResolvedEdgeLabel> {
  const result = new Map<string, ResolvedEdgeLabel>();
  if (edges.length === 0) return result;

  // 1. Register non-negotiable obstacle rects (cards + container headers) in RBush
  const obstacleTree = prebuiltObstacleTree ?? buildLabelObstacleTree(nodes);
  const placedTree = new RBush<BBox>();
  const queryScratch: BBox = { minX: 0, minY: 0, maxX: 0, maxY: 0 };

  interface CandidateEdgeTask {
    readonly input: LabelLayoutEdgeInput;
    readonly candidates: readonly Point[];
    readonly isActive: boolean;
    readonly isHighlighted: boolean;
    readonly isBundled: boolean;
    readonly priority: number;
    readonly polyLen: number;
  }

  const eligible: CandidateEdgeTask[] = [];

  for (let i = 0; i < edges.length; i++) {
    const item = edges[i]!;
    const fallbackAnchor =
      item.candidates && item.candidates.length > 0
        ? item.candidates[0]!
        : computeEdgeLabelAnchor(item.points);
    if (
      zoom < 0.18 ||
      item.isExiting ||
      item.opacity < 0.15 ||
      item.points.length < 2
    ) {
      result.set(item.id, {
        mode: "hidden",
        anchor: fallbackAnchor,
        text: "",
        box: null,
      });
      continue;
    }

    const isActive = Boolean(item.isHovered || item.isSelected);
    if (!item.isSpotlighted && !isActive) {
      result.set(item.id, {
        mode: "hidden",
        anchor: fallbackAnchor,
        text: "",
        box: null,
      });
      continue;
    }

    const isHighlighted = Boolean(
      (item.edge.traceRole && item.edge.traceRole !== "none") ||
        (item.edge.diffStatus && item.edge.diffStatus !== "unchanged"),
    );
    const isBundled = item.edge.count > 1;
    const hasText = isBundled || item.edge.primaryLabel.trim().length > 0;

    const lodAllowed =
      isActive ||
      (lod === 1 && (isBundled || isHighlighted) && hasText) ||
      (lod === 0 && hasText);

    if (!lodAllowed) {
      result.set(item.id, {
        mode: "hidden",
        anchor: fallbackAnchor,
        text: "",
        box: null,
      });
      continue;
    }

    const priority = isActive
      ? 100_000
      : isHighlighted
        ? 10_000 + (isBundled ? 500 + Math.min(400, item.edge.count) : 0)
        : isBundled
          ? 1_000 + Math.min(500, item.edge.count)
          : 100;

    const candidates =
      item.candidates && item.candidates.length > 0
        ? item.candidates
        : generateEdgeLabelCandidates(
            item.points,
            Boolean(item.alreadyNormalized),
          );

    eligible.push({
      input: item,
      candidates,
      isActive,
      isHighlighted,
      isBundled,
      priority,
      polyLen: totalPolylineLength(item.points),
    });
  }

  eligible.sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    if (Math.abs(b.polyLen - a.polyLen) > 4) return b.polyLen - a.polyLen;
    return compareCodeUnit(a.input.id, b.input.id);
  });

  for (let i = 0; i < eligible.length; i++) {
    const task = eligible[i]!;
    const { input, candidates, isActive, isHighlighted, isBundled } = task;
    const formatted = formatEdgeDisplayLabel(
      input.edge.primaryLabel,
      input.edge.count,
    );

    if (formatted.length === 0) {
      result.set(input.id, {
        mode: "hidden",
        anchor: candidates[0]!,
        text: "",
        box: null,
      });
      continue;
    }

    // Active (hovered / selected) edge always renders in full with generous width
    if (isActive) {
      const { text, widthPx } = truncateLabelUnits(
        formatted,
        ACTIVE_MAX_TEXT_PX,
      );
      const boxW = widthPx + 18;
      const boxH = 22;
      let chosenAnchor = candidates[0]!;
      for (let c = 0; c < candidates.length; c++) {
        const cand = candidates[c]!;
        const testBox = makeCenteredBox(cand, boxW, boxH, 2, 2);
        if (!collidesStrict(obstacleTree, queryScratch, testBox)) {
          chosenAnchor = cand;
          break;
        }
      }
      const finalBox = makeCenteredBox(chosenAnchor, boxW, boxH, 0, 0);
      placedTree.insert(toBBox(makeCenteredBox(chosenAnchor, boxW, boxH, 4, 3)));
      result.set(input.id, {
        mode: "full",
        anchor: chosenAnchor,
        text,
        box: finalBox,
      });
      continue;
    }

    // Stage 1: Full resting label (strictly zero overlap against cards, headers & placed labels)
    const { text: fullText, widthPx: fullTextW } = truncateLabelUnits(
      formatted,
      RESTING_MAX_TEXT_PX,
    );
    const isPill = isBundled || isHighlighted;
    const fullW = fullTextW + (isPill ? 18 : 14);
    const fullH = isPill ? 21 : 17;

    let placedFull = false;
    for (let c = 0; c < candidates.length; c++) {
      const cand = candidates[c]!;
      const padded = makeCenteredBox(cand, fullW, fullH, 4, 3);
      if (
        !collidesStrict(obstacleTree, queryScratch, padded) &&
        !collidesStrict(placedTree, queryScratch, padded)
      ) {
        placedTree.insert(toBBox(padded));
        result.set(input.id, {
          mode: "full",
          anchor: cand,
          text: fullText,
          box: makeCenteredBox(cand, fullW, fullH, 0, 0),
        });
        placedFull = true;
        break;
      }
    }
    if (placedFull) continue;

    // Stage 2: Compact `×N` badge fallback for bundled edges when full text collides everywhere
    if (isBundled) {
      const compactText = `×${input.edge.count}`;
      const compactW = Math.max(
        30,
        Math.ceil(measureLabelUnits(compactText) * 6.8 + 14),
      );
      const compactH = 19;
      let placedCompact = false;
      for (let c = 0; c < candidates.length; c++) {
        const cand = candidates[c]!;
        const padded = makeCenteredBox(cand, compactW, compactH, 3, 2);
        if (
          !collidesStrict(obstacleTree, queryScratch, padded) &&
          !collidesStrict(placedTree, queryScratch, padded)
        ) {
          placedTree.insert(toBBox(padded));
          result.set(input.id, {
            mode: "compact",
            anchor: cand,
            text: compactText,
            box: makeCenteredBox(cand, compactW, compactH, 0, 0),
          });
          placedCompact = true;
          break;
        }
      }
      if (placedCompact) continue;
    }

    // Stage 3: Clean resting suppression (hover or select edge via `E` to inspect full pill)
    result.set(input.id, {
      mode: "hidden",
      anchor: candidates[0]!,
      text: "",
      box: null,
    });
  }

  return result;
}
