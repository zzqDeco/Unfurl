import type {
  Fqn,
  FrontierGraph,
  LayoutEdge,
  LayoutNode,
  LayoutScene,
  Point,
  ProjectedEdge,
  Rect,
} from "@unfurl/contracts";
import ELK from "elkjs/lib/elk.bundled.js";
import {
  formatElkPadding,
  getContainerHeaderHeight,
  getContainerPadding,
  measureCardMetrics,
  measureVisualUnits,
} from "./metrics.ts";

interface ElkPointLike {
  readonly x: number;
  readonly y: number;
}

interface ElkSectionLike {
  readonly startPoint: ElkPointLike;
  readonly endPoint: ElkPointLike;
  readonly bendPoints?: readonly ElkPointLike[];
  readonly container?: string;
}

interface ElkEdgeLike {
  readonly id: string;
  readonly sources: readonly string[];
  readonly targets: readonly string[];
  readonly sections?: readonly ElkSectionLike[];
}

interface ElkNodeLike {
  readonly id: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  layoutOptions?: Record<string, string>;
  children?: ElkNodeLike[];
  edges?: ElkEdgeLike[];
}

const ROOT_ELK_ID = "__unfurl_root__";

function findCommonFrontierContainer(
  frontier: FrontierGraph,
  a: Fqn,
  b: Fqn,
): Fqn | null {
  const ancA = new Set<Fqn>();
  let curA = frontier.nodes[a]?.parentId ?? null;
  while (curA !== null) {
    ancA.add(curA);
    curA = frontier.nodes[curA]?.parentId ?? null;
  }
  let curB = frontier.nodes[b]?.parentId ?? null;
  while (curB !== null) {
    if (ancA.has(curB)) {
      return curB;
    }
    curB = frontier.nodes[curB]?.parentId ?? null;
  }
  return null;
}

function computeExternalBiasSeed(
  nodeId: Fqn,
  parentId: Fqn,
  childIndex: number,
  frontier: FrontierGraph,
  prevScene: LayoutScene | null,
  incidentNeighbors: ReadonlyMap<Fqn, readonly Fqn[]>,
): Point {
  const isHorizontal = frontier.direction === "RIGHT";
  if (!prevScene) {
    return isHorizontal
      ? { x: 120, y: childIndex * 116 }
      : { x: childIndex * 240, y: 120 };
  }
  const prevParent = prevScene.nodes[parentId];
  if (!prevParent) {
    return isHorizontal
      ? { x: 120, y: childIndex * 116 }
      : { x: childIndex * 240, y: 120 };
  }

  const parentCx = prevParent.worldRect.x + prevParent.worldRect.width / 2;
  const parentCy = prevParent.worldRect.y + prevParent.worldRect.height / 2;

  let deltaSum = 0;
  let samples = 0;
  const neighbors = incidentNeighbors.get(nodeId);
  if (neighbors) {
    for (const neighborId of neighbors) {
      if (neighborId === parentId) continue;
      // Skip siblings inside the same parent
      if (frontier.nodes[neighborId]?.parentId === parentId) continue;
      const prevNeighbor = prevScene.nodes[neighborId];
      if (!prevNeighbor) continue;
      const nCx = prevNeighbor.worldRect.x + prevNeighbor.worldRect.width / 2;
      const nCy = prevNeighbor.worldRect.y + prevNeighbor.worldRect.height / 2;
      deltaSum += isHorizontal ? nCx - parentCx : nCy - parentCy;
      samples += 1;
    }
  }

  const avgDelta = samples > 0 ? deltaSum / samples : 0;
  if (isHorizontal) {
    const x = avgDelta < -20 ? 16 : avgDelta > 20 ? 360 : 180;
    return { x, y: childIndex * 112 };
  }
  const y = avgDelta < -20 ? 16 : avgDelta > 20 ? 280 : 140;
  return { x: childIndex * 240, y };
}

function buildFallbackBorderPoints(src: Rect, dst: Rect): Point[] {
  const sCx = src.x + src.width / 2;
  const sCy = src.y + src.height / 2;
  const dCx = dst.x + dst.width / 2;
  const dCy = dst.y + dst.height / 2;
  const dx = dCx - sCx;
  const dy = dCy - sCy;

  if (Math.abs(dx) >= Math.abs(dy)) {
    const startX = dx >= 0 ? src.x + src.width : src.x;
    const endX = dx >= 0 ? dst.x : dst.x + dst.width;
    return [
      { x: startX, y: sCy },
      { x: endX, y: dCy },
    ];
  }
  const startY = dy >= 0 ? src.y + src.height : src.y;
  const endY = dy >= 0 ? dst.y : dst.y + dst.height;
  return [
    { x: sCx, y: startY },
    { x: dCx, y: endY },
  ];
}

export class CompoundIncrementalLayouter {
  private readonly elk = new ELK();

  async layout(
    frontier: FrontierGraph,
    prevScene: LayoutScene | null = null,
  ): Promise<LayoutScene> {
    if (frontier.orderedNodeIds.length === 0) {
      return {
        direction: frontier.direction,
        bounds: { x: 0, y: 0, width: 0, height: 0 },
        nodes: {},
        orderedNodeIds: [],
        edges: [],
      };
    }

    // Group edges by lowest common expanded frontier container (or root)
    // and pre-index incident neighbors in O(E) for O(V + E) seed computation.
    const edgesByContainer = new Map<string, ProjectedEdge[]>();
    const edgeById = new Map<string, ProjectedEdge>();
    const incidentNeighbors = new Map<Fqn, Fqn[]>();

    for (const edge of frontier.edges) {
      edgeById.set(edge.id, edge);
      let srcList = incidentNeighbors.get(edge.source);
      if (!srcList) {
        srcList = [];
        incidentNeighbors.set(edge.source, srcList);
      }
      srcList.push(edge.target);

      let dstList = incidentNeighbors.get(edge.target);
      if (!dstList) {
        dstList = [];
        incidentNeighbors.set(edge.target, dstList);
      }
      dstList.push(edge.source);

      const lca = findCommonFrontierContainer(frontier, edge.source, edge.target);
      const ownerKey = lca ?? ROOT_ELK_ID;
      let list = edgesByContainer.get(ownerKey);
      if (!list) {
        list = [];
        edgesByContainer.set(ownerKey, list);
      }
      list.push(edge);
    }

    const baseLayerOptions: Record<string, string> = {
      "elk.algorithm": "layered",
      "elk.hierarchyHandling": "INCLUDE_CHILDREN",
      "elk.direction": frontier.direction,
      "elk.edgeRouting": "ORTHOGONAL",
      "elk.layered.crossingMinimization.semiInteractive": "true",
      "elk.layered.cycleBreaking.strategy": "GREEDY",
      "elk.spacing.nodeNode": "52",
      "elk.layered.spacing.nodeNodeBetweenLayers": "188",
      "elk.spacing.edgeNode": "34",
      "elk.spacing.edgeEdge": "26",
      "elk.layered.spacing.edgeNodeBetweenLayers": "34",
    };

    const buildElkNode = (id: Fqn, siblingIndex: number): ElkNodeLike => {
      const fNode = frontier.nodes[id]!;
      const prevNode = prevScene?.nodes[id];

      if (fNode.mode === "container") {
        const pad = getContainerPadding(fNode.depth);
        const childElkNodes = fNode.childIds
          .filter((cid) => Boolean(frontier.nodes[cid]))
          .map((cid, idx) => buildElkNode(cid, idx));
        const containerEdges = (edgesByContainer.get(id) ?? []).map((e) => ({
          id: e.id,
          sources: [e.source],
          targets: [e.target],
        }));

        const minHeaderW = Math.max(
          260,
          Math.ceil(measureVisualUnits(fNode.element.title) * 8.2 + 104),
        );

        const elkContainer: ElkNodeLike = {
          id,
          layoutOptions: {
            "elk.padding": formatElkPadding(pad),
            "elk.spacing.nodeNode": "46",
            "elk.layered.spacing.nodeNodeBetweenLayers": "164",
            "elk.spacing.edgeNode": "30",
            "elk.spacing.edgeEdge": "24",
            "elk.layered.spacing.edgeNodeBetweenLayers": "28",
            "elk.nodeSize.constraints": "MINIMUM_SIZE",
            "elk.nodeSize.minimum": `(${minHeaderW}, 128)`,
          },
          children: childElkNodes,
          edges: containerEdges,
        };

        if (prevNode) {
          elkContainer.x = prevNode.localRect.x;
          elkContainer.y = prevNode.localRect.y;
        } else if (fNode.parentId) {
          const seed = computeExternalBiasSeed(
            id,
            fNode.parentId,
            siblingIndex,
            frontier,
            prevScene,
            incidentNeighbors,
          );
          elkContainer.x = seed.x;
          elkContainer.y = seed.y;
        }
        return elkContainer;
      }

      const metrics = measureCardMetrics(fNode);
      const elkLeaf: ElkNodeLike = {
        id,
        width: metrics.width,
        height: metrics.height,
      };
      if (prevNode) {
        elkLeaf.x = prevNode.localRect.x;
        elkLeaf.y = prevNode.localRect.y;
      } else if (fNode.parentId) {
        const seed = computeExternalBiasSeed(
          id,
          fNode.parentId,
          siblingIndex,
          frontier,
          prevScene,
          incidentNeighbors,
        );
        elkLeaf.x = seed.x;
        elkLeaf.y = seed.y;
      }
      return elkLeaf;
    };

    const rootElk: ElkNodeLike = {
      id: ROOT_ELK_ID,
      layoutOptions: {
        ...baseLayerOptions,
        "elk.padding": "[top=32,left=32,bottom=32,right=32]",
      },
      children: frontier.rootIds
        .filter((rid) => Boolean(frontier.nodes[rid]))
        .map((rid, idx) => buildElkNode(rid, idx)),
      edges: (edgesByContainer.get(ROOT_ELK_ID) ?? []).map((e) => ({
        id: e.id,
        sources: [e.source],
        targets: [e.target],
      })),
    };

    const result = (await this.elk.layout(rootElk as never)) as unknown as ElkNodeLike;

    const worldOrigins = new Map<string, Point>();
    worldOrigins.set(ROOT_ELK_ID, { x: 0, y: 0 });

    const layoutNodes: Record<Fqn, LayoutNode> = {};
    const collectedEdges: Array<{ ownerId: string; elkEdge: ElkEdgeLike }> = [];

    const collectNodes = (
      elkNode: ElkNodeLike,
      parentWorldOrigin: Point,
    ): void => {
      const lx = elkNode.x ?? 0;
      const ly = elkNode.y ?? 0;
      const w = elkNode.width ?? 0;
      const h = elkNode.height ?? 0;
      const wx = parentWorldOrigin.x + lx;
      const wy = parentWorldOrigin.y + ly;

      if (elkNode.id !== ROOT_ELK_ID) {
        const fqn = elkNode.id as Fqn;
        const fNode = frontier.nodes[fqn];
        if (fNode) {
          worldOrigins.set(elkNode.id, { x: wx, y: wy });
          layoutNodes[fqn] = {
            id: fqn,
            parentId: fNode.parentId,
            mode: fNode.mode,
            depth: fNode.depth,
            worldRect: { x: wx, y: wy, width: w, height: h },
            localRect: { x: lx, y: ly, width: w, height: h },
            headerHeight:
              fNode.mode === "container"
                ? getContainerHeaderHeight(fNode.depth)
                : 0,
            frontier: fNode,
          };
        }
      }

      if (elkNode.edges) {
        for (const e of elkNode.edges) {
          collectedEdges.push({ ownerId: elkNode.id, elkEdge: e });
        }
      }

      const nextOrigin =
        elkNode.id === ROOT_ELK_ID ? { x: 0, y: 0 } : { x: wx, y: wy };
      if (elkNode.children) {
        for (const child of elkNode.children) {
          collectNodes(child, nextOrigin);
        }
      }
    };

    collectNodes(result, { x: 0, y: 0 });

    // Normalize edge polyline coordinates to absolute world coordinates
    const layoutEdges: LayoutEdge[] = [];
    for (const { ownerId, elkEdge } of collectedEdges) {
      const projected = edgeById.get(elkEdge.id);
      if (!projected) continue;

      const section = elkEdge.sections?.[0];
      let points: Point[] = [];
      if (section) {
        const origin =
          (section.container ? worldOrigins.get(section.container) : undefined) ??
          worldOrigins.get(ownerId) ??
          { x: 0, y: 0 };

        points = [
          { x: origin.x + section.startPoint.x, y: origin.y + section.startPoint.y },
          ...(section.bendPoints ?? []).map((bp) => ({
            x: origin.x + bp.x,
            y: origin.y + bp.y,
          })),
          { x: origin.x + section.endPoint.x, y: origin.y + section.endPoint.y },
        ];
      } else {
        const srcRect = layoutNodes[projected.source]?.worldRect;
        const dstRect = layoutNodes[projected.target]?.worldRect;
        if (srcRect && dstRect) {
          points = buildFallbackBorderPoints(srcRect, dstRect);
        }
      }

      layoutEdges.push({
        id: projected.id,
        source: projected.source,
        target: projected.target,
        points,
        edge: projected,
      });
    }

    // Compute exact bounding box across all laid-out nodes
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const id of frontier.orderedNodeIds) {
      const n = layoutNodes[id];
      if (!n) continue;
      minX = Math.min(minX, n.worldRect.x);
      minY = Math.min(minY, n.worldRect.y);
      maxX = Math.max(maxX, n.worldRect.x + n.worldRect.width);
      maxY = Math.max(maxY, n.worldRect.y + n.worldRect.height);
    }

    const bounds: Rect =
      Number.isFinite(minX) && Number.isFinite(maxX)
        ? { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
        : { x: 0, y: 0, width: 0, height: 0 };

    return {
      direction: frontier.direction,
      bounds,
      nodes: layoutNodes,
      orderedNodeIds: frontier.orderedNodeIds,
      edges: layoutEdges,
    };
  }
}
