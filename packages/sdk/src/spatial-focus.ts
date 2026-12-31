import type {
  Fqn,
  FrontierGraph,
  LayoutScene,
  Point,
  ProjectedEdge,
  Rect,
} from "@unfurl/contracts";
import { findSpatialNeighbor, type SpatialDirection } from "@unfurl/renderer";

export function resolveSpatialFocusTarget(
  scene: LayoutScene | null,
  anchorNodeId: Fqn | null,
  direction: SpatialDirection,
): Fqn | null {
  if (!scene) return null;
  return findSpatialNeighbor(scene, anchorNodeId, direction);
}

export function resolveSequentialNodeTarget(
  frontier: FrontierGraph | null,
  selectedNodeId: Fqn | null,
  reverse: boolean,
): Fqn | null {
  if (!frontier || frontier.orderedNodeIds.length === 0) return null;
  const ids = frontier.orderedNodeIds;
  const curIdx = selectedNodeId ? ids.indexOf(selectedNodeId) : -1;
  const nextIdx =
    curIdx === -1
      ? reverse
        ? ids.length - 1
        : 0
      : (curIdx + (reverse ? -1 : 1) + ids.length) % ids.length;
  return ids[nextIdx] ?? null;
}

export function resolveParentFocusTarget(
  frontier: FrontierGraph | null,
  selectedNodeId: Fqn | null,
): Fqn | null {
  if (!frontier || !selectedNodeId) return null;
  const parentId = frontier.nodes[selectedNodeId]?.parentId ?? null;
  return parentId && frontier.nodes[parentId] ? parentId : null;
}

export function resolveNextIncidentEdge(
  frontier: FrontierGraph | null,
  anchorNodeId: Fqn | null,
  selectedEdgeId: string | null,
  reverse: boolean,
): ProjectedEdge | null {
  if (!frontier || frontier.edges.length === 0) return null;
  const incident = anchorNodeId
    ? frontier.edges.filter(
        (e) => e.source === anchorNodeId || e.target === anchorNodeId,
      )
    : [];
  const pool = incident.length > 0 ? incident : frontier.edges;
  const curIdx = selectedEdgeId
    ? pool.findIndex((e) => e.id === selectedEdgeId)
    : -1;
  const nextIdx =
    curIdx === -1
      ? reverse
        ? pool.length - 1
        : 0
      : (curIdx + (reverse ? -1 : 1) + pool.length) % pool.length;
  return pool[nextIdx] ?? null;
}

export function computeEdgeMidRevealRect(
  scene: LayoutScene | null,
  edge: ProjectedEdge,
): Rect | null {
  const srcRect = scene?.nodes[edge.source]?.worldRect;
  const dstRect = scene?.nodes[edge.target]?.worldRect;
  if (!srcRect || !dstRect) return null;
  const midX =
    (srcRect.x + dstRect.x + (srcRect.width + dstRect.width) * 0.5) * 0.5;
  const midY =
    (srcRect.y + dstRect.y + (srcRect.height + dstRect.height) * 0.5) * 0.5;
  return {
    x: midX - 40,
    y: midY - 20,
    width: 80,
    height: 40,
  };
}

export function fallbackEdgeScreenAnchor(anchor: Point | null): Point {
  return anchor ?? { x: 400, y: 240 };
}
