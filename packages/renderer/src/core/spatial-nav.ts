import type { Fqn, LayoutNode, LayoutScene, Point } from "@unfurl/contracts";

export type SpatialDirection = "LEFT" | "RIGHT" | "UP" | "DOWN";

function getNodeFocusAnchor(node: LayoutNode): Point {
  const { worldRect } = node;
  if (node.mode === "container") {
    return {
      x: worldRect.x + Math.min(32, worldRect.width * 0.25),
      y: worldRect.y + Math.max(14, node.headerHeight * 0.5),
    };
  }
  return {
    x: worldRect.x + worldRect.width * 0.5,
    y: worldRect.y + worldRect.height * 0.5,
  };
}

/**
 * Finds the best visible node to focus next in 2D world space (H/J/K/L spatial navigation).
 * Containers use their top-left header anchor so pressing Right/Down naturally enters children.
 */
export function findSpatialNeighbor(
  scene: LayoutScene,
  currentId: Fqn | null,
  direction: SpatialDirection,
): Fqn | null {
  if (scene.orderedNodeIds.length === 0) return null;

  if (!currentId || !scene.nodes[currentId]) {
    const cx = scene.bounds.x + scene.bounds.width * 0.5;
    const cy = scene.bounds.y + scene.bounds.height * 0.5;
    let bestId: Fqn | null = null;
    let bestDist = Number.POSITIVE_INFINITY;
    for (const id of scene.orderedNodeIds) {
      const node = scene.nodes[id];
      if (!node) continue;
      const anchor = getNodeFocusAnchor(node);
      const dist =
        Math.hypot(anchor.x - cx, anchor.y - cy) +
        (node.mode === "container" ? 120 : 0);
      if (dist < bestDist) {
        bestDist = dist;
        bestId = id;
      }
    }
    return bestId ?? scene.orderedNodeIds[0] ?? null;
  }

  const originNode = scene.nodes[currentId]!;
  const origin = getNodeFocusAnchor(originNode);

  let bestConeId: Fqn | null = null;
  let bestConeCost = Number.POSITIVE_INFINITY;
  let bestHalfId: Fqn | null = null;
  let bestHalfCost = Number.POSITIVE_INFINITY;

  for (const id of scene.orderedNodeIds) {
    if (id === currentId) continue;
    const cand = scene.nodes[id];
    if (!cand) continue;
    const target = getNodeFocusAnchor(cand);
    const dx = target.x - origin.x;
    const dy = target.y - origin.y;

    let primary = 0;
    let cross = 0;
    if (direction === "RIGHT") {
      primary = dx;
      cross = Math.abs(dy);
    } else if (direction === "LEFT") {
      primary = -dx;
      cross = Math.abs(dy);
    } else if (direction === "DOWN") {
      primary = dy;
      cross = Math.abs(dx);
    } else {
      primary = -dy;
      cross = Math.abs(dx);
    }

    if (primary <= 4) continue;
    const cost = primary + cross * 1.85;

    if (cross <= primary * 2.1) {
      if (cost < bestConeCost) {
        bestConeCost = cost;
        bestConeId = id;
      }
    }
    if (cost < bestHalfCost) {
      bestHalfCost = cost;
      bestHalfId = id;
    }
  }

  return bestConeId ?? bestHalfId ?? currentId;
}
