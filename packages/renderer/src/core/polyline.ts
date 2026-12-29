import type { Point } from "@unfurl/contracts";

export const DEFAULT_EDGE_SAMPLES = 20;

export function resamplePolyline(
  points: readonly Point[],
  sampleCount = DEFAULT_EDGE_SAMPLES,
): Point[] {
  if (points.length === 0) {
    return Array.from({ length: sampleCount }, () => ({ x: 0, y: 0 }));
  }
  if (points.length === 1) {
    const p = points[0]!;
    return Array.from({ length: sampleCount }, () => ({ x: p.x, y: p.y }));
  }

  const cumLengths: number[] = [0];
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    total += Math.hypot(b.x - a.x, b.y - a.y);
    cumLengths.push(total);
  }

  if (total < 1e-6) {
    const p = points[0]!;
    return Array.from({ length: sampleCount }, () => ({ x: p.x, y: p.y }));
  }

  const out: Point[] = [];
  let segIdx = 0;
  for (let s = 0; s < sampleCount; s++) {
    const targetDist = (s / (sampleCount - 1)) * total;
    while (
      segIdx < cumLengths.length - 2 &&
      (cumLengths[segIdx + 1] ?? total) < targetDist
    ) {
      segIdx++;
    }
    const d0 = cumLengths[segIdx] ?? 0;
    const d1 = cumLengths[segIdx + 1] ?? total;
    const p0 = points[segIdx]!;
    const p1 = points[segIdx + 1] ?? p0;
    const span = d1 - d0;
    const t = span > 1e-6 ? Math.min(1, Math.max(0, (targetDist - d0) / span)) : 0;
    out.push({
      x: p0.x + (p1.x - p0.x) * t,
      y: p0.y + (p1.y - p0.y) * t,
    });
  }

  return out;
}

export function simplifyCollinear(
  points: readonly Point[],
  eps = 0.65,
): Point[] {
  if (points.length <= 2) {
    return points.map((p) => ({ x: p.x, y: p.y }));
  }
  const out: Point[] = [{ x: points[0]!.x, y: points[0]!.y }];
  for (let i = 1; i < points.length - 1; i++) {
    const prev = out[out.length - 1]!;
    const cur = points[i]!;
    const next = points[i + 1]!;
    const dist = Math.sqrt(pointToSegmentDistanceSq(cur, prev, next));
    if (dist > eps) {
      out.push({ x: cur.x, y: cur.y });
    }
  }
  const last = points[points.length - 1]!;
  out.push({ x: last.x, y: last.y });
  return out;
}

export function pointToSegmentDistanceSq(p: Point, a: Point, b: Point): number {
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const wx = p.x - a.x;
  const wy = p.y - a.y;
  const lenSq = vx * vx + vy * vy;
  if (lenSq <= 1e-9) {
    return wx * wx + wy * wy;
  }
  const t = Math.min(1, Math.max(0, (wx * vx + wy * vy) / lenSq));
  const projX = a.x + t * vx;
  const projY = a.y + t * vy;
  const dx = p.x - projX;
  const dy = p.y - projY;
  return dx * dx + dy * dy;
}

export function polylineMidpoint(points: readonly Point[]): Point {
  if (points.length === 0) return { x: 0, y: 0 };
  if (points.length === 1) return points[0]!;
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += Math.hypot(
      points[i]!.x - points[i - 1]!.x,
      points[i]!.y - points[i - 1]!.y,
    );
  }
  const half = total * 0.5;
  let acc = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const seg = Math.hypot(b.x - a.x, b.y - a.y);
    if (acc + seg >= half && seg > 1e-6) {
      const t = (half - acc) / seg;
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    }
    acc += seg;
  }
  return points[Math.floor(points.length / 2)]!;
}

/**
 * Snaps sub-pixel axis drift on orthogonal paths and removes redundant collinear vertices
 * so settled edges have exact 90-degree bends and strictly cardinal terminal arrowheads.
 */
export function normalizeOrthogonalPolyline(
  points: readonly Point[],
  snapEps = 1.5,
): Point[] {
  if (points.length <= 1) {
    return points.map((p) => ({ x: p.x, y: p.y }));
  }

  // Filter out near-duplicate consecutive vertices
  const dedup: Point[] = [{ x: points[0]!.x, y: points[0]!.y }];
  for (let i = 1; i < points.length; i++) {
    const prev = dedup[dedup.length - 1]!;
    const cur = points[i]!;
    if (Math.hypot(cur.x - prev.x, cur.y - prev.y) > 0.5) {
      dedup.push({ x: cur.x, y: cur.y });
    }
  }
  if (dedup.length <= 2) return dedup;

  // Snap near-horizontal / near-vertical segments (preserve exact start and end port coords)
  const snapped: { x: number; y: number }[] = dedup.map((p) => ({
    x: p.x,
    y: p.y,
  }));
  for (let i = 1; i < snapped.length - 1; i++) {
    const prev = snapped[i - 1]!;
    const cur = snapped[i]!;
    if (Math.abs(cur.x - prev.x) <= snapEps) {
      cur.x = prev.x;
    } else if (Math.abs(cur.y - prev.y) <= snapEps) {
      cur.y = prev.y;
    }
  }

  return simplifyCollinear(snapped, 0.4);
}

/**
 * Picks the midpoint of the best straight segment so edge labels never straddle a 90-degree corner.
 */
export function computeEdgeLabelAnchor(points: readonly Point[]): Point {
  if (points.length < 2) {
    return polylineMidpoint(points);
  }
  if (points.length === 2) {
    return {
      x: (points[0]!.x + points[1]!.x) * 0.5,
      y: (points[0]!.y + points[1]!.y) * 0.5,
    };
  }

  let bestScore = -1;
  let bestMid: Point | null = null;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const dx = Math.abs(b.x - a.x);
    const dy = Math.abs(b.y - a.y);
    const len = Math.hypot(dx, dy);
    if (len < 1e-3) continue;
    const isHorizontal = dx >= dy;
    const isTerminalStub = (i === 1 || i === points.length - 1) && len < 22;
    const score =
      len * (isHorizontal ? 1.15 : 1.0) * (isTerminalStub ? 0.35 : 1.0);
    if (score > bestScore) {
      bestScore = score;
      bestMid = { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 };
    }
  }

  return bestMid ?? polylineMidpoint(points);
}
