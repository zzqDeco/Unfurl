import type {
  Fqn,
  FrontierGraph,
  FrontierNodeMode,
  LayoutDirection,
  LayoutEdge,
  LayoutNode,
  LayoutScene,
  Point,
  ProjectedEdge,
  Rect,
} from "@unfurl/contracts";
import { measureCardMetrics } from "./metrics.ts";

export interface CompactLayoutNodeInput {
  readonly id: Fqn;
  readonly parentId: Fqn | null;
  readonly childIds: readonly Fqn[];
  readonly mode: FrontierNodeMode;
  readonly depth: number;
  readonly title: string;
  readonly width: number;
  readonly height: number;
}

export interface CompactLayoutEdgeInput {
  readonly id: string;
  readonly source: Fqn;
  readonly target: Fqn;
}

export interface CompactPrevNodeGeometry {
  readonly localRect: Rect;
  readonly worldRect: Rect;
  readonly mode: FrontierNodeMode;
  readonly childIds: readonly Fqn[];
  readonly headerHeight: number;
}

export interface CompactPrevEdgeGeometry {
  readonly source: Fqn;
  readonly target: Fqn;
  readonly points: readonly Point[];
}

export interface CompactLayoutInput {
  readonly direction: LayoutDirection;
  readonly rootIds: readonly Fqn[];
  readonly orderedNodeIds: readonly Fqn[];
  readonly nodes: Readonly<Record<Fqn, CompactLayoutNodeInput>>;
  readonly edges: readonly CompactLayoutEdgeInput[];
  readonly prevDirection?: LayoutDirection | null;
  readonly prevNodes: Readonly<Record<Fqn, CompactPrevNodeGeometry>> | null;
  readonly prevEdges?: Readonly<Record<string, CompactPrevEdgeGeometry>> | null;
}

export interface CompactLayoutNodeOutput {
  readonly worldRect: Rect;
  readonly localRect: Rect;
  readonly headerHeight: number;
}

export interface CompactLayoutEdgeOutput {
  readonly id: string;
  readonly points: readonly Point[];
}

export interface CompactLayoutOutput {
  readonly direction: LayoutDirection;
  readonly bounds: Rect;
  readonly nodes: Readonly<Record<Fqn, CompactLayoutNodeOutput>>;
  readonly edges: readonly CompactLayoutEdgeOutput[];
  readonly frozenContainerCount?: number;
  readonly frozenNodeCount?: number;
  readonly fullSceneReused?: boolean;
}

/**
 * Projects a rich FrontierGraph + previous LayoutScene into a pure-geometry Worker payload,
 * stripping ElementSpec metadata, atomicRelations arrays, and boundarySelfRelations so
 * structured-clone IPC stays tiny while supplying enough prior geometry for clean-subtree freezing.
 */
export function toCompactLayoutInput(
  frontier: FrontierGraph,
  prevScene: LayoutScene | null,
): CompactLayoutInput {
  const nodes: Record<Fqn, CompactLayoutNodeInput> = {};
  for (const id of frontier.orderedNodeIds) {
    const fNode = frontier.nodes[id];
    if (!fNode) continue;
    if (fNode.mode === "container") {
      nodes[id] = {
        id,
        parentId: fNode.parentId,
        childIds: fNode.childIds,
        mode: fNode.mode,
        depth: fNode.depth,
        title: fNode.element.title,
        width: 0,
        height: 0,
      };
    } else {
      const metrics = measureCardMetrics(fNode);
      nodes[id] = {
        id,
        parentId: fNode.parentId,
        childIds: fNode.childIds,
        mode: fNode.mode,
        depth: fNode.depth,
        title: fNode.element.title,
        width: metrics.width,
        height: metrics.height,
      };
    }
  }

  const edges: CompactLayoutEdgeInput[] = new Array(frontier.edges.length);
  for (let i = 0; i < frontier.edges.length; i++) {
    const e = frontier.edges[i]!;
    edges[i] = {
      id: e.id,
      source: e.source,
      target: e.target,
    };
  }

  let prevNodes: Record<Fqn, CompactPrevNodeGeometry> | null = null;
  let prevEdges: Record<string, CompactPrevEdgeGeometry> | null = null;
  let prevDirection: LayoutDirection | null = null;

  if (prevScene && prevScene.orderedNodeIds.length > 0) {
    prevDirection = prevScene.direction;
    prevNodes = {};
    for (const id of prevScene.orderedNodeIds) {
      const n = prevScene.nodes[id];
      if (!n) continue;
      prevNodes[id] = {
        localRect: n.localRect,
        worldRect: n.worldRect,
        mode: n.mode,
        childIds: n.frontier.childIds,
        headerHeight: n.headerHeight,
      };
    }
    prevEdges = {};
    for (let i = 0; i < prevScene.edges.length; i++) {
      const e = prevScene.edges[i]!;
      prevEdges[e.id] = {
        source: e.source,
        target: e.target,
        points: e.points,
      };
    }
  }

  return {
    direction: frontier.direction,
    rootIds: frontier.rootIds,
    orderedNodeIds: frontier.orderedNodeIds,
    nodes,
    edges,
    prevDirection,
    prevNodes,
    prevEdges,
  };
}

/**
 * Zero-copy main-thread hydration joining Worker-computed coordinates back onto
 * the original `FrontierGraph` nodes and `ProjectedEdge` objects.
 */
export function hydrateLayoutScene(
  frontier: FrontierGraph,
  output: CompactLayoutOutput,
): LayoutScene {
  const nodes: Record<Fqn, LayoutNode> = {};
  for (const id of frontier.orderedNodeIds) {
    const fNode = frontier.nodes[id];
    const geom = output.nodes[id];
    if (!fNode || !geom) continue;
    nodes[id] = {
      id,
      parentId: fNode.parentId,
      mode: fNode.mode,
      depth: fNode.depth,
      worldRect: geom.worldRect,
      localRect: geom.localRect,
      headerHeight: geom.headerHeight,
      frontier: fNode,
    };
  }

  const edgeById = new Map<string, ProjectedEdge>();
  for (const e of frontier.edges) {
    edgeById.set(e.id, e);
  }

  const edges: LayoutEdge[] = [];
  for (const geomEdge of output.edges) {
    const projected = edgeById.get(geomEdge.id);
    if (!projected) continue;
    edges.push({
      id: projected.id,
      source: projected.source,
      target: projected.target,
      points: geomEdge.points,
      edge: projected,
    });
  }

  return {
    direction: output.direction,
    bounds: output.bounds,
    nodes,
    orderedNodeIds: frontier.orderedNodeIds,
    edges,
    boundarySelfRelations: frontier.boundarySelfRelations,
  };
}
