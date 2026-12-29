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

interface IndexedEntry {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  priority: number;
  depth: number;
  target: HitTarget;
  edgePoints?: readonly Point[];
  labelAnchor?: Point;
  labelBox?: Rect | null;
  hasLabel?: boolean;
}

export class SpatialHitMap {
  private readonly tree = new RBush<IndexedEntry>();
  private rebuildCount = 0;

  getRebuildCount(): number {
    return this.rebuildCount;
  }

  rebuild(
    nodes: readonly HitNodeInput[],
    edges: readonly HitEdgeInput[],
  ): void {
    this.rebuildCount += 1;
    this.tree.clear();
    const entries: IndexedEntry[] = [];

    for (const node of nodes) {
      if (node.isExiting || node.opacity < 0.15) continue;

      // Priority 40: interactive node action buttons (unfurl badge, refurl -, enter-scope)
      for (const act of node.actions) {
        entries.push({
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

    // Priority 25: edge label capsules & polylines (wins over container background, yields to cards)
    for (const edge of edges) {
      if (edge.isExiting || edge.opacity < 0.15 || edge.points.length < 2) {
        continue;
      }
      let minX = Number.POSITIVE_INFINITY;
      let minY = Number.POSITIVE_INFINITY;
      let maxX = Number.NEGATIVE_INFINITY;
      let maxY = Number.NEGATIVE_INFINITY;
      for (const p of edge.points) {
        minX = Math.min(minX, p.x);
        minY = Math.min(minY, p.y);
        maxX = Math.max(maxX, p.x);
        maxY = Math.max(maxY, p.y);
      }
      const hasLabel =
        edge.labelBox !== undefined
          ? edge.labelBox !== null
          : edge.edge.primaryLabel.length > 0 || edge.edge.count > 1;
      if (edge.labelBox) {
        minX = Math.min(minX, edge.labelBox.x) - 10;
        minY = Math.min(minY, edge.labelBox.y) - 10;
        maxX = Math.max(maxX, edge.labelBox.x + edge.labelBox.width) + 10;
        maxY = Math.max(maxY, edge.labelBox.y + edge.labelBox.height) + 10;
      } else if (hasLabel) {
        minX = Math.min(minX, edge.labelAnchor.x - 56) - 10;
        minY = Math.min(minY, edge.labelAnchor.y - 16) - 10;
        maxX = Math.max(maxX, edge.labelAnchor.x + 56) + 10;
        maxY = Math.max(maxY, edge.labelAnchor.y + 16) + 10;
      } else {
        minX -= 10;
        minY -= 10;
        maxX += 10;
        maxY += 10;
      }

      entries.push({
        minX,
        minY,
        maxX,
        maxY,
        priority: 25,
        depth: 0,
        target: { type: "edge", edgeId: edge.id },
        edgePoints: edge.points,
        labelAnchor: edge.labelAnchor,
        labelBox: edge.labelBox,
        hasLabel,
      });
    }

    this.tree.load(entries);
  }

  pick(worldX: number, worldY: number, zoom: number): HitTarget | null {
    const pad = Math.max(6, 10 / Math.max(zoom, 0.1));
    const candidates = this.tree.search({
      minX: worldX - pad,
      minY: worldY - pad,
      maxX: worldX + pad,
      maxY: worldY + pad,
    });

    if (candidates.length === 0) return null;

    const pt: Point = { x: worldX, y: worldY };
    const edgeTolSq = Math.pow(9 / Math.max(zoom, 0.15), 2);
    let best: IndexedEntry | null = null;

    for (const entry of candidates) {
      if (entry.target.type === "edge" && entry.edgePoints) {
        let hitEdge = false;
        // First check exact label capsule hit around resolved labelBox or fallback labelAnchor
        if (entry.hasLabel) {
          if (entry.labelBox) {
            const lb = entry.labelBox;
            if (
              worldX >= lb.x - 4 &&
              worldX <= lb.x + lb.width + 4 &&
              worldY >= lb.y - 4 &&
              worldY <= lb.y + lb.height + 4
            ) {
              hitEdge = true;
            }
          } else if (entry.labelAnchor) {
            if (
              Math.abs(worldX - entry.labelAnchor.x) <= 52 &&
              Math.abs(worldY - entry.labelAnchor.y) <= 14
            ) {
              hitEdge = true;
            }
          }
        }
        if (!hitEdge) {
          for (let i = 1; i < entry.edgePoints.length; i++) {
            const dSq = pointToSegmentDistanceSq(
              pt,
              entry.edgePoints[i - 1]!,
              entry.edgePoints[i]!,
            );
            if (dSq <= edgeTolSq) {
              hitEdge = true;
              break;
            }
          }
        }
        if (!hitEdge) continue;
      } else {
        // Strict point-in-rect check for nodes, containers, and action buttons
        if (
          worldX < entry.minX ||
          worldX > entry.maxX ||
          worldY < entry.minY ||
          worldY > entry.maxY
        ) {
          continue;
        }
      }

      if (
        !best ||
        entry.priority > best.priority ||
        (entry.priority === best.priority && entry.depth > best.depth)
      ) {
        best = entry;
      }
    }

    return best ? best.target : null;
  }
}
