import type {
  BoundarySelfRelation,
  DisplayBoundaryLink,
  Fqn,
  FrontierNodeMode,
  Point,
  Rect,
} from "@unfurl/contracts";

export interface BoundaryLinkNodeInput {
  readonly id: Fqn;
  readonly mode: FrontierNodeMode;
  readonly rect: Rect;
  readonly headerHeight: number;
  readonly opacity: number;
  readonly isSpotlighted: boolean;
}

export interface BoundaryLinkInteraction {
  readonly hoveredNodeId: Fqn | null;
  readonly selectedNodeId: Fqn | null;
}

function clamp(v: number, lo: number, hi: number): number {
  if (hi < lo) return (lo + hi) * 0.5;
  return Math.min(hi, Math.max(lo, v));
}

function rectEncloses(outer: Rect, inner: Rect): boolean {
  return (
    outer.x <= inner.x + 0.5 &&
    outer.y <= inner.y + 0.5 &&
    outer.x + outer.width >= inner.x + inner.width - 0.5 &&
    outer.y + outer.height >= inner.y + inner.height - 0.5
  );
}

function isSegmentClearOfObstacles(
  a: Point,
  b: Point,
  obstacles: readonly Rect[],
): boolean {
  const minX = Math.min(a.x, b.x);
  const maxX = Math.max(a.x, b.x);
  const minY = Math.min(a.y, b.y);
  const maxY = Math.max(a.y, b.y);
  const isVertical = Math.abs(a.x - b.x) < 0.5;

  for (let i = 0; i < obstacles.length; i++) {
    const r = obstacles[i]!;
    if (isVertical) {
      if (
        a.x > r.x - 4 &&
        a.x < r.x + r.width + 4 &&
        maxY > r.y + 1 &&
        minY < r.y + r.height - 1
      ) {
        return false;
      }
    } else {
      if (
        a.y > r.y - 4 &&
        a.y < r.y + r.height + 4 &&
        maxX > r.x + 1 &&
        minX < r.x + r.width - 1
      ) {
        return false;
      }
    }
  }
  return true;
}

/**
 * Counts how many `boundarySelfRelations` belong to each expanded container.
 */
export function countBoundaryRelationsByContainer(
  boundarySelfRelations: readonly BoundarySelfRelation[] | undefined,
): ReadonlyMap<Fqn, number> {
  const counts = new Map<Fqn, number>();
  if (!boundarySelfRelations || boundarySelfRelations.length === 0) {
    return counts;
  }
  for (let i = 0; i < boundarySelfRelations.length; i++) {
    const b = boundarySelfRelations[i]!;
    counts.set(b.containerId, (counts.get(b.containerId) ?? 0) + 1);
  }
  return counts;
}

/**
 * Computes obstacle-checked orthogonal boundary connectors (or non-overlapping docked stubs)
 * for LikeC4 ancestor-to-descendant `boundarySelfRelations` on both Canvas 2D and SVG.
 */
export function computeBoundaryLinks(
  nodes: readonly BoundaryLinkNodeInput[],
  boundarySelfRelations: readonly BoundarySelfRelation[] | undefined,
  interaction?: BoundaryLinkInteraction,
): DisplayBoundaryLink[] {
  if (!boundarySelfRelations || boundarySelfRelations.length === 0) {
    return [];
  }

  const nodeById = new Map<Fqn, BoundaryLinkNodeInput>();
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]!;
    nodeById.set(n.id, n);
  }

  const buckets = new Map<
    string,
    {
      readonly containerId: Fqn;
      readonly descendantId: Fqn;
      readonly direction: "down" | "up";
      readonly titles: string[];
      count: number;
    }
  >();

  for (let i = 0; i < boundarySelfRelations.length; i++) {
    const b = boundarySelfRelations[i]!;
    const direction: "down" | "up" =
      b.direction ?? (b.relation.source === b.containerId ? "down" : "up");
    const key = `boundary:${b.containerId}->${b.descendantId}:${direction}`;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        containerId: b.containerId,
        descendantId: b.descendantId,
        direction,
        titles: [],
        count: 0,
      };
      buckets.set(key, bucket);
    }
    bucket.count += 1;
    const t = b.relation.title.trim();
    if (t.length > 0) {
      bucket.titles.push(t);
    }
  }

  const results: DisplayBoundaryLink[] = [];
  for (const [id, bucket] of buckets) {
    const container = nodeById.get(bucket.containerId);
    const descendant = nodeById.get(bucket.descendantId);
    if (!container || !descendant || container.mode !== "container") {
      continue;
    }

    const C = container.rect;
    const D = descendant.rect;
    const headerH = Math.max(28, container.headerHeight);

    // Obstacles inside C: every visible node that does NOT enclose D
    const obstacles: Rect[] = [];
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i]!;
      if (n.id === container.id || n.id === descendant.id) continue;
      if (n.opacity < 0.15) continue;
      // Ignore nodes completely outside C
      if (
        n.rect.x + n.rect.width < C.x ||
        n.rect.x > C.x + C.width ||
        n.rect.y + n.rect.height < C.y ||
        n.rect.y > C.y + C.height
      ) {
        continue;
      }
      // Enclosing intermediate sub-containers do not block D (only their header strip could)
      if (n.mode === "container" && rectEncloses(n.rect, D)) {
        if (n.headerHeight > 0) {
          obstacles.push({
            x: n.rect.x,
            y: n.rect.y,
            width: n.rect.width,
            height: n.headerHeight,
          });
        }
        continue;
      }
      obstacles.push(n.rect);
    }

    const candidates: Array<{
      readonly wallPt: Point;
      readonly childPt: Point;
      readonly length: number;
    }> = [];

    // 1. Top header drop
    const headerY = C.y + headerH - 2;
    if (D.y > headerY + 6) {
      const tx = clamp(
        D.x + D.width * 0.5,
        Math.max(C.x + 24, D.x + 14),
        Math.min(C.x + C.width - 24, D.x + D.width - 14),
      );
      const wallPt = { x: tx, y: headerY };
      const childPt = { x: tx, y: D.y };
      if (isSegmentClearOfObstacles(wallPt, childPt, obstacles)) {
        candidates.push({ wallPt, childPt, length: D.y - headerY });
      }
    }

    // 2. Left wall stub
    if (D.x > C.x + 6) {
      const ly = clamp(D.y + D.height * 0.5, D.y + 12, D.y + D.height - 12);
      const wallPt = { x: C.x, y: ly };
      const childPt = { x: D.x, y: ly };
      if (isSegmentClearOfObstacles(wallPt, childPt, obstacles)) {
        candidates.push({ wallPt, childPt, length: D.x - C.x });
      }
    }

    // 3. Right wall stub
    const cRight = C.x + C.width;
    const dRight = D.x + D.width;
    if (cRight > dRight + 6) {
      const ry = clamp(D.y + D.height * 0.5, D.y + 12, D.y + D.height - 12);
      const wallPt = { x: cRight, y: ry };
      const childPt = { x: dRight, y: ry };
      if (isSegmentClearOfObstacles(wallPt, childPt, obstacles)) {
        candidates.push({ wallPt, childPt, length: cRight - dRight });
      }
    }

    // 4. Bottom wall stub
    const cBottom = C.y + C.height;
    const dBottom = D.y + D.height;
    if (cBottom > dBottom + 6) {
      const bx = clamp(D.x + D.width * 0.5, D.x + 14, D.x + D.width - 14);
      const wallPt = { x: bx, y: cBottom };
      const childPt = { x: bx, y: dBottom };
      if (isSegmentClearOfObstacles(wallPt, childPt, obstacles)) {
        candidates.push({ wallPt, childPt, length: cBottom - dBottom });
      }
    }

    let points: readonly Point[];
    let isDockedStub = false;

    if (candidates.length > 0) {
      candidates.sort((a, b) => a.length - b.length);
      const best = candidates[0]!;
      points =
        bucket.direction === "down"
          ? [best.wallPt, best.childPt]
          : [best.childPt, best.wallPt];
    } else {
      // Fallback: compact 14px docked boundary pin above D so we never cross sibling cards
      isDockedStub = true;
      const pinX = clamp(D.x + 18, D.x + 10, D.x + D.width - 10);
      const pinTop = { x: pinX, y: D.y - 14 };
      const pinBorder = { x: pinX, y: D.y };
      points =
        bucket.direction === "down"
          ? [pinTop, pinBorder]
          : [pinBorder, pinTop];
    }

    const firstTitle = bucket.titles[0] ?? "";
    const label =
      bucket.count === 1
        ? firstTitle
        : firstTitle
          ? `${firstTitle} (+${bucket.count - 1})`
          : `×${bucket.count}`;

    const isHighlighted = Boolean(
      interaction &&
        (interaction.hoveredNodeId === bucket.containerId ||
          interaction.hoveredNodeId === bucket.descendantId ||
          interaction.selectedNodeId === bucket.containerId ||
          interaction.selectedNodeId === bucket.descendantId),
    );

    results.push({
      id,
      containerId: bucket.containerId,
      descendantId: bucket.descendantId,
      direction: bucket.direction,
      points,
      label,
      count: bucket.count,
      isDockedStub,
      opacity: Math.min(container.opacity, descendant.opacity),
      isSpotlighted: container.isSpotlighted && descendant.isSpotlighted,
      isHighlighted,
    });
  }

  return results;
}
