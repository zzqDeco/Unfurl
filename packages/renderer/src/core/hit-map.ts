import type {
  DisplayNodeAction,
  Fqn,
  FrontierNodeMode,
  HitTarget,
  Point,
  ProjectedEdge,
  Rect,
} from "@unfurl/contracts";
import RBush from "rbush";
import { pointToSegmentDistanceSq } from "./polyline.ts";

export interface HitNodeInput {
  readonly id: Fqn;
  readonly mode: FrontierNodeMode;
  readonly depth: number;
  readonly rect: Rect;
  readonly opacity: number;
  readonly isExiting: boolean;
  readonly actions: readonly DisplayNodeAction[];
}

export interface HitEdgeInput {
  readonly id: string;
  readonly points: readonly Point[];
  readonly labelAnchor: Point;
  readonly labelBox?: Rect | null;
  readonly opacity: number;
  readonly isExiting: boolean;
  readonly edge: Pick<ProjectedEdge, "primaryLabel" | "count">;
}

interface IndexedRectEntry {
  readonly kind: "rect";
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly priority: number;
  readonly depth: number;
  readonly target: HitTarget;
}

interface IndexedSegmentEntry {
  readonly kind: "edge-segment";
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly priority: number;
  readonly depth: number;
  readonly target: HitTarget;
  readonly segA: Point;
  readonly segB: Point;
}

type IndexedEntry = IndexedRectEntry | IndexedSegmentEntry;

/**
 * Resolution-independent RBush spatial hit map indexing node actions, cards, containers,
 * edge label capsules, and individual edge segments (eliminating spanning-edge AABB bloat).
 */
export class SpatialHitMap {
  private readonly tree = new RBush<IndexedEntry>();
  private rebuildCount = 0;
  private lastPickCandidateCount = 0;
  private beforePick?: () => void;

  setBeforePick(fn: (() => void) | undefined): void {
    this.beforePick = fn;
  }

  getRebuildCount(): number {
    return this.rebuildCount;
  }

  getLastPickCandidateCount(): number {
    return this.lastPickCandidateCount;
  }

  rebuild(
    nodes: readonly HitNodeInput[],
    edges: readonly HitEdgeInput[],
  ): void {
    this.rebuildCount += 1;
    this.tree.clear();
    const entries: IndexedEntry[] = [];

    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i]!;
      if (node.isExiting || node.opacity < 0.15) continue;

      // Priority 40: interactive node action buttons (unfurl badge, refurl -, enter-scope)
      for (let a = 0; a < node.actions.length; a++) {
        const act = node.actions[a]!;
        entries.push({
          kind: "rect",
          minX: act.rect.x,
          minY: act.rect.y,
          maxX: act.rect.x + act.rect.width,
          maxY: act.rect.y + act.rect.height,
          priority: 40,
          depth: node.depth,
          target: {
            type: "node-action",
            action: act.kind,
            nodeId: act.nodeId,
          },
        });
      }

      if (node.mode === "container") {
        // Priority 10: container body (lowest priority so inner cards and edges win)
        entries.push({
          kind: "rect",
          minX: node.rect.x,
          minY: node.rect.y,
          maxX: node.rect.x + node.rect.width,
          maxY: node.rect.y + node.rect.height,
          priority: 10,
          depth: node.depth,
          target: { type: "container", nodeId: node.id },
        });
      } else {
        // Priority 30: leaf or collapsed card
        entries.push({
          kind: "rect",
          minX: node.rect.x,
          minY: node.rect.y,
          maxX: node.rect.x + node.rect.width,
          maxY: node.rect.y + node.rect.height,
          priority: 30,
          depth: node.depth,
          target: { type: "node", nodeId: node.id },
        });
      }
    }

    // Priority 25: segment-level edge hit boxes & dedicated label capsules
    // (wins over container background, yields to cards)
    for (let i = 0; i < edges.length; i++) {
      const edge = edges[i]!;
      if (edge.isExiting || edge.opacity < 0.15 || edge.points.length < 2) {
        continue;
      }

      const target: HitTarget = { type: "edge", edgeId: edge.id };

      // 1. Dedicated edge label capsule entry (exact rect check)
      const hasLabel =
        edge.labelBox !== undefined
          ? edge.labelBox !== null
          : edge.edge.primaryLabel.length > 0 || edge.edge.count > 1;
      if (hasLabel) {
        if (edge.labelBox) {
          const lb = edge.labelBox;
          entries.push({
            kind: "rect",
            minX: lb.x - 4,
            minY: lb.y - 4,
            maxX: lb.x + lb.width + 4,
            maxY: lb.y + lb.height + 4,
            priority: 25,
            depth: 0,
            target,
          });
        } else {
          entries.push({
            kind: "rect",
            minX: edge.labelAnchor.x - 52,
            minY: edge.labelAnchor.y - 14,
            maxX: edge.labelAnchor.x + 52,
            maxY: edge.labelAnchor.y + 14,
            priority: 25,
            depth: 0,
            target,
          });
        }
      }

      // 2. Tight per-segment AABB entries so long cross-canvas L-bends never pollute interior queries
      const pts = edge.points;
      for (let s = 1; s < pts.length; s++) {
        const a = pts[s - 1]!;
        const b = pts[s]!;
        entries.push({
          kind: "edge-segment",
          minX: a.x < b.x ? a.x : b.x,
          minY: a.y < b.y ? a.y : b.y,
          maxX: a.x > b.x ? a.x : b.x,
          maxY: a.y > b.y ? a.y : b.y,
          priority: 25,
          depth: 0,
          target,
          segA: a,
          segB: b,
        });
      }
    }

    this.tree.load(entries);
  }

  pick(worldX: number, worldY: number, zoom: number): HitTarget | null {
    this.beforePick?.();

    const pad = Math.max(6, 10 / Math.max(zoom, 0.1));
    const candidates = this.tree.search({
      minX: worldX - pad,
      minY: worldY - pad,
      maxX: worldX + pad,
      maxY: worldY + pad,
    });
    this.lastPickCandidateCount = candidates.length;

    if (candidates.length === 0) return null;

    const pt: Point = { x: worldX, y: worldY };
    const edgeTol = 9 / Math.max(zoom, 0.15);
    const edgeTolSq = edgeTol * edgeTol;
    let best: IndexedEntry | null = null;

    for (let i = 0; i < candidates.length; i++) {
      const entry = candidates[i]!;
      // Skip candidates that cannot beat current best priority/depth
      if (
        best &&
        (entry.priority < best.priority ||
          (entry.priority === best.priority && entry.depth <= best.depth))
      ) {
        continue;
      }

      if (entry.kind === "edge-segment") {
        if (
          pointToSegmentDistanceSq(pt, entry.segA, entry.segB) > edgeTolSq
        ) {
          continue;
        }
      } else {
        if (
          worldX < entry.minX ||
          worldX > entry.maxX ||
          worldY < entry.minY ||
          worldY > entry.maxY
        ) {
          continue;
        }
      }

      best = entry;
    }

    return best ? best.target : null;
  }
}
