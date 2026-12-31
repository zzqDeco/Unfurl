import type {
  Fqn,
  FrontierGraph,
  LayoutScene,
  Point,
  Rect,
} from "@unfurl/contracts";
import ELK from "elkjs/lib/elk.bundled.js";
import {
  hydrateLayoutScene,
  toCompactLayoutInput,
  type CompactLayoutEdgeInput,
  type CompactLayoutEdgeOutput,
  type CompactLayoutInput,
  type CompactLayoutNodeInput,
  type CompactLayoutNodeOutput,
  type CompactLayoutOutput,
  type CompactPrevEdgeGeometry,
  type CompactPrevNodeGeometry,
} from "./compact-protocol.ts";
import {
  formatElkPadding,
  getContainerHeaderHeight,
  getContainerPadding,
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

interface ElkPortLike {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly layoutOptions?: Record<string, string>;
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
  ports?: ElkPortLike[];
  children?: ElkNodeLike[];
  edges?: ElkEdgeLike[];
}

type PortSide = "EAST" | "WEST" | "SOUTH" | "NORTH";

interface FrozenPortAttachment {
  readonly frozenRootId: Fqn;
  readonly portId: string;
  readonly portX: number;
  readonly portY: number;
  readonly side: PortSide;
  /** Relative orthogonal points inside frozenRoot from inner node border toward the boundary port. */
  readonly innerRelPoints: readonly Point[];
}

const ROOT_ELK_ID = "__unfurl_root__";

function arraysEqual(a: readonly Fqn[], b: readonly Fqn[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function clamp(v: number, lo: number, hi: number): number {
  if (hi < lo) return (lo + hi) * 0.5;
  return Math.min(hi, Math.max(lo, v));
}

function findCommonFrontierContainer(
  nodes: Readonly<Record<Fqn, CompactLayoutNodeInput>>,
  a: Fqn,
  b: Fqn,
): Fqn | null {
  const ancA = new Set<Fqn>();
  let curA = nodes[a]?.parentId ?? null;
  while (curA !== null) {
    ancA.add(curA);
    curA = nodes[curA]?.parentId ?? null;
  }
  let curB = nodes[b]?.parentId ?? null;
  while (curB !== null) {
    if (ancA.has(curB)) {
      return curB;
    }
    curB = nodes[curB]?.parentId ?? null;
  }
  return null;
}

function computeExternalBiasSeed(
  nodeId: Fqn,
  parentId: Fqn,
  childIndex: number,
  input: CompactLayoutInput,
  incidentNeighbors: ReadonlyMap<Fqn, readonly Fqn[]>,
): Point {
  const isHorizontal = input.direction === "RIGHT";
  const prevNodes = input.prevNodes;
  if (!prevNodes) {
    return isHorizontal
      ? { x: 120, y: childIndex * 116 }
      : { x: childIndex * 240, y: 120 };
  }
  const prevParent = prevNodes[parentId];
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
      if (input.nodes[neighborId]?.parentId === parentId) continue;
      const prevNeighbor = prevNodes[neighborId];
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

function computeBounds(
  orderedNodeIds: readonly Fqn[],
  outNodes: Readonly<Record<Fqn, CompactLayoutNodeOutput>>,
): Rect {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < orderedNodeIds.length; i++) {
    const n = outNodes[orderedNodeIds[i]!];
    if (!n) continue;
    minX = Math.min(minX, n.worldRect.x);
    minY = Math.min(minY, n.worldRect.y);
    maxX = Math.max(maxX, n.worldRect.x + n.worldRect.width);
    maxY = Math.max(maxY, n.worldRect.y + n.worldRect.height);
  }
  return Number.isFinite(minX) && Number.isFinite(maxX)
    ? { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
    : { x: 0, y: 0, width: 0, height: 0 };
}

function canReuseFullScene(
  input: CompactLayoutInput,
  prevNodes: Readonly<Record<Fqn, CompactPrevNodeGeometry>>,
  prevEdges: Readonly<Record<string, CompactPrevEdgeGeometry>>,
): boolean {
  if (input.prevDirection !== input.direction) return false;
  const prevNodeKeys = Object.keys(prevNodes);
  if (prevNodeKeys.length !== input.orderedNodeIds.length) return false;
  const prevEdgeKeys = Object.keys(prevEdges);
  if (prevEdgeKeys.length !== input.edges.length) return false;

  for (let i = 0; i < input.orderedNodeIds.length; i++) {
    const id = input.orderedNodeIds[i]!;
    const cur = input.nodes[id];
    const prev = prevNodes[id];
    if (!cur || !prev) return false;
    if (cur.mode !== prev.mode) return false;
    if (!arraysEqual(cur.childIds, prev.childIds)) return false;
    if (cur.mode !== "container") {
      if (
        Math.abs(prev.worldRect.width - cur.width) > 0.01 ||
        Math.abs(prev.worldRect.height - cur.height) > 0.01
      ) {
        return false;
      }
    } else {
      const minHeaderW = Math.max(
        260,
        Math.ceil(measureVisualUnits(cur.title) * 8.2 + 104),
      );
      if (prev.worldRect.width + 0.5 < minHeaderW) return false;
    }
  }

  for (let i = 0; i < input.edges.length; i++) {
    const e = input.edges[i]!;
    const pe = prevEdges[e.id];
    if (!pe || pe.source !== e.source || pe.target !== e.target) return false;
  }

  return true;
}

/**
 * Computes a clean orthogonal boundary proxy port on `frozenRootId` for an inner descendant
 * `innerNodeId`, avoiding sibling cards inside the frozen container whenever a direct corridor
 * to the border is blocked.
 */
function buildFrozenPortAttachment(
  frozenRootId: Fqn,
  innerNodeId: Fqn,
  externalPeerId: Fqn,
  isOutgoing: boolean,
  portId: string,
  input: CompactLayoutInput,
  prevNodes: Readonly<Record<Fqn, CompactPrevNodeGeometry>>,
  siblingRelCards: readonly { readonly id: Fqn; readonly rect: Rect }[],
  usedPortSlots: Map<string, number>,
): FrozenPortAttachment {
  const prevRoot = prevNodes[frozenRootId]!;
  const prevInner = prevNodes[innerNodeId]!;
  const rootW = prevRoot.worldRect.width;
  const rootH = prevRoot.worldRect.height;
  const headerH = Math.max(28, prevRoot.headerHeight);

  const relU: Rect = {
    x: prevInner.worldRect.x - prevRoot.worldRect.x,
    y: prevInner.worldRect.y - prevRoot.worldRect.y,
    width: prevInner.worldRect.width,
    height: prevInner.worldRect.height,
  };

  const prevPeer = prevNodes[externalPeerId];
  let side: PortSide;
  if (input.direction === "RIGHT") {
    side = isOutgoing ? "EAST" : "WEST";
    if (prevPeer) {
      const peerCx = prevPeer.worldRect.x + prevPeer.worldRect.width * 0.5;
      if (isOutgoing && peerCx < prevRoot.worldRect.x) {
        side = "WEST";
      } else if (!isOutgoing && peerCx > prevRoot.worldRect.x + rootW) {
        side = "EAST";
      }
    }
  } else {
    side = isOutgoing ? "SOUTH" : "NORTH";
    if (prevPeer) {
      const peerCy = prevPeer.worldRect.y + prevPeer.worldRect.height * 0.5;
      if (isOutgoing && peerCy < prevRoot.worldRect.y) {
        side = "NORTH";
      } else if (!isOutgoing && peerCy > prevRoot.worldRect.y + rootH) {
        side = "SOUTH";
      }
    }
  }

  const spreadSlot = (coord: number, minC: number, maxC: number): number => {
    const bucket = `${frozenRootId}:${side}:${Math.round(coord / 6)}`;
    const count = usedPortSlots.get(bucket) ?? 0;
    usedPortSlots.set(bucket, count + 1);
    if (count === 0) return clamp(coord, minC, maxC);
    const step = Math.ceil(count / 2) * 6 * (count % 2 === 1 ? 1 : -1);
    return clamp(coord + step, minC, maxC);
  };

  if (side === "EAST" || side === "WEST") {
    const isEast = side === "EAST";
    const borderX = isEast ? relU.x + relU.width : relU.x;
    const midY = relU.y + relU.height * 0.5;
    const portX = isEast ? rootW : 0;

    const rayBlockedAtY = (y: number): boolean => {
      const segMinX = Math.min(borderX, portX);
      const segMaxX = Math.max(borderX, portX);
      for (let i = 0; i < siblingRelCards.length; i++) {
        const s = siblingRelCards[i]!;
        if (s.id === innerNodeId) continue;
        const r = s.rect;
        if (
          r.x + r.width > segMinX + 1 &&
          r.x < segMaxX - 1 &&
          y > r.y - 5 &&
          y < r.y + r.height + 5
        ) {
          return true;
        }
      }
      return false;
    };

    const minY = headerH + 8;
    const maxY = Math.max(minY, rootH - 8);
    let targetY = clamp(midY, minY, maxY);

    if (rayBlockedAtY(targetY)) {
      const candidates = [
        relU.y - 12,
        relU.y + relU.height + 12,
        minY,
        maxY,
      ];
      for (const cand of candidates) {
        const clamped = clamp(cand, minY, maxY);
        if (!rayBlockedAtY(clamped)) {
          targetY = clamped;
          break;
        }
      }
    }

    const portY = spreadSlot(targetY, minY, maxY);
    const startPt: Point = { x: borderX, y: midY };

    if (Math.abs(portY - midY) < 0.75) {
      return {
        frozenRootId,
        portId,
        portX,
        portY,
        side,
        innerRelPoints: [startPt],
      };
    }

    const stubX = isEast
      ? Math.min(rootW - 6, borderX + 12)
      : Math.max(6, borderX - 12);
    return {
      frozenRootId,
      portId,
      portX,
      portY,
      side,
      innerRelPoints: [
        startPt,
        { x: stubX, y: midY },
        { x: stubX, y: portY },
      ],
    };
  }

  // SOUTH or NORTH
  const isSouth = side === "SOUTH";
  const borderY = isSouth ? relU.y + relU.height : relU.y;
  const midX = relU.x + relU.width * 0.5;
  const portY = isSouth ? rootH : 0;

  const rayBlockedAtX = (x: number): boolean => {
    const segMinY = Math.min(borderY, portY);
    const segMaxY = Math.max(borderY, portY);
    for (let i = 0; i < siblingRelCards.length; i++) {
      const s = siblingRelCards[i]!;
      if (s.id === innerNodeId) continue;
      const r = s.rect;
      if (
        r.y + r.height > segMinY + 1 &&
        r.y < segMaxY - 1 &&
        x > r.x - 5 &&
        x < r.x + r.width + 5
      ) {
        return true;
      }
    }
    return false;
  };

  const minX = 10;
  const maxX = Math.max(minX, rootW - 10);
  let targetX = clamp(midX, minX, maxX);

  if (rayBlockedAtX(targetX)) {
    const candidates = [relU.x - 12, relU.x + relU.width + 12, minX, maxX];
    for (const cand of candidates) {
      const clamped = clamp(cand, minX, maxX);
      if (!rayBlockedAtX(clamped)) {
        targetX = clamped;
        break;
      }
    }
  }

  const portX = spreadSlot(targetX, minX, maxX);
  const startPt: Point = { x: midX, y: borderY };

  if (Math.abs(portX - midX) < 0.75) {
    return {
      frozenRootId,
      portId,
      portX,
      portY,
      side,
      innerRelPoints: [startPt],
    };
  }

  const stubY = isSouth
    ? Math.min(rootH - 6, borderY + 12)
    : Math.max(headerH + 6, borderY - 12);
  return {
    frozenRootId,
    portId,
    portX,
    portY,
    side,
    innerRelPoints: [
      startPt,
      { x: midX, y: stubY },
      { x: portX, y: stubY },
    ],
  };
}

export class CompoundIncrementalLayouter {
  private readonly elk = new ELK();

  async layoutCompact(input: CompactLayoutInput): Promise<CompactLayoutOutput> {
    if (input.orderedNodeIds.length === 0) {
      return {
        direction: input.direction,
        bounds: { x: 0, y: 0, width: 0, height: 0 },
        nodes: {},
        edges: [],
        frozenContainerCount: 0,
        frozenNodeCount: 0,
        fullSceneReused: false,
      };
    }

    const prevNodes = input.prevNodes;
    const prevEdges = input.prevEdges ?? null;

    // 1. O(V + E) Full-scene topology short-circuit (zero ELK cost for Spotlight / Blast / Diff-Only toggles)
    if (prevNodes && prevEdges && canReuseFullScene(input, prevNodes, prevEdges)) {
      const reusedNodes: Record<Fqn, CompactLayoutNodeOutput> = {};
      let containerCount = 0;
      for (let i = 0; i < input.orderedNodeIds.length; i++) {
        const id = input.orderedNodeIds[i]!;
        const p = prevNodes[id]!;
        if (p.mode === "container") containerCount += 1;
        reusedNodes[id] = {
          worldRect: p.worldRect,
          localRect: p.localRect,
          headerHeight: p.headerHeight,
        };
      }
      const reusedEdges: CompactLayoutEdgeOutput[] = input.edges.map((e) => ({
        id: e.id,
        points: prevEdges[e.id]!.points,
      }));
      return {
        direction: input.direction,
        bounds: computeBounds(input.orderedNodeIds, reusedNodes),
        nodes: reusedNodes,
        edges: reusedEdges,
        frozenContainerCount: containerCount,
        frozenNodeCount: input.orderedNodeIds.length,
        fullSceneReused: true,
      };
    }

    // 2. Group edges by lowest common expanded frontier container (or root)
    //    and pre-index incident neighbors in O(E) for O(V + E) seed computation.
    const edgesByContainer = new Map<string, CompactLayoutEdgeInput[]>();
    const edgeById = new Map<string, CompactLayoutEdgeInput>();
    const incidentNeighbors = new Map<Fqn, Fqn[]>();

    for (const edge of input.edges) {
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

      const lca = findCommonFrontierContainer(
        input.nodes,
        edge.source,
        edge.target,
      );
      const ownerKey = lca ?? ROOT_ELK_ID;
      let list = edgesByContainer.get(ownerKey);
      if (!list) {
        list = [];
        edgesByContainer.set(ownerKey, list);
      }
      list.push(edge);
    }

    // 3. Identify maximal clean frozen container subtrees whose internal nodes & internal edges
    //    did not change since `prevScene` (same layout direction).
    const frozenRoots = new Set<Fqn>();
    const frozenOwnerOf = new Map<Fqn, Fqn>(); // strict descendant -> maximal frozen root
    const frozenDescendants = new Map<Fqn, Fqn[]>();
    const frozenInternalEdges = new Map<Fqn, CompactLayoutEdgeInput[]>();
    let frozenNodeCount = 0;

    if (prevNodes && prevEdges && input.prevDirection === input.direction) {
      // Index previous edges by their LCA inside current node tree so we detect removed internal edges
      const prevEdgeCountByOwner = new Map<string, number>();
      for (const [peId, pe] of Object.entries(prevEdges)) {
        if (!input.nodes[pe.source] || !input.nodes[pe.target]) continue;
        const owner =
          findCommonFrontierContainer(input.nodes, pe.source, pe.target) ??
          ROOT_ELK_ID;
        prevEdgeCountByOwner.set(
          owner,
          (prevEdgeCountByOwner.get(owner) ?? 0) + 1,
        );
        void peId;
      }

      const cleanMemo = new Map<Fqn, boolean>();
      const checkClean = (id: Fqn): boolean => {
        const cached = cleanMemo.get(id);
        if (cached !== undefined) return cached;

        const cur = input.nodes[id];
        const prev = prevNodes[id];
        if (!cur || !prev || cur.mode !== prev.mode) {
          cleanMemo.set(id, false);
          return false;
        }

        if (cur.mode !== "container") {
          const ok =
            Math.abs(prev.worldRect.width - cur.width) < 0.01 &&
            Math.abs(prev.worldRect.height - cur.height) < 0.01;
          cleanMemo.set(id, ok);
          return ok;
        }

        if (
          cur.childIds.length === 0 ||
          !arraysEqual(cur.childIds, prev.childIds) ||
          prev.worldRect.width <= 0 ||
          prev.worldRect.height <= 0
        ) {
          cleanMemo.set(id, false);
          return false;
        }

        const minHeaderW = Math.max(
          260,
          Math.ceil(measureVisualUnits(cur.title) * 8.2 + 104),
        );
        if (prev.worldRect.width + 0.5 < minHeaderW) {
          cleanMemo.set(id, false);
          return false;
        }

        // Every current internal edge owned by `id` must match prevEdges, and count must match
        const curInternal = edgesByContainer.get(id) ?? [];
        if (curInternal.length !== (prevEdgeCountByOwner.get(id) ?? 0)) {
          cleanMemo.set(id, false);
          return false;
        }
        for (let i = 0; i < curInternal.length; i++) {
          const e = curInternal[i]!;
          const pe = prevEdges[e.id];
          if (!pe || pe.source !== e.source || pe.target !== e.target) {
            cleanMemo.set(id, false);
            return false;
          }
        }

        for (let i = 0; i < cur.childIds.length; i++) {
          const cid = cur.childIds[i]!;
          if (!input.nodes[cid] || !checkClean(cid)) {
            cleanMemo.set(id, false);
            return false;
          }
        }

        cleanMemo.set(id, true);
        return true;
      };

      const collectFrozenTree = (id: Fqn, rootId: Fqn): void => {
        const cur = input.nodes[id];
        if (!cur) return;
        const internal = edgesByContainer.get(id);
        if (internal && internal.length > 0) {
          const list = frozenInternalEdges.get(rootId)!;
          for (const e of internal) list.push(e);
        }
        for (const cid of cur.childIds) {
          if (!input.nodes[cid]) continue;
          frozenOwnerOf.set(cid, rootId);
          frozenDescendants.get(rootId)!.push(cid);
          collectFrozenTree(cid, rootId);
        }
      };

      const markMaximalFrozenRoots = (id: Fqn): void => {
        const cur = input.nodes[id];
        if (!cur || cur.mode !== "container") return;
        if (checkClean(id)) {
          frozenRoots.add(id);
          frozenDescendants.set(id, []);
          frozenInternalEdges.set(id, []);
          collectFrozenTree(id, id);
          frozenNodeCount += 1 + (frozenDescendants.get(id)?.length ?? 0);
          return;
        }
        for (const cid of cur.childIds) {
          if (input.nodes[cid]) {
            markMaximalFrozenRoots(cid);
          }
        }
      };

      for (const rid of input.rootIds) {
        if (input.nodes[rid]) {
          markMaximalFrozenRoots(rid);
        }
      }
    }

    // 4. Precompute sibling relative cards & boundary proxy ports for cross-boundary edges
    //    touching strict descendants inside frozen roots.
    const portsByFrozenRoot = new Map<Fqn, ElkPortLike[]>();
    const edgePortMeta = new Map<
      string,
      {
        readonly srcAttachment: FrozenPortAttachment | null;
        readonly dstAttachment: FrozenPortAttachment | null;
      }
    >();

    if (frozenRoots.size > 0 && prevNodes) {
      const siblingCardsByRoot = new Map<
        Fqn,
        Array<{ readonly id: Fqn; readonly rect: Rect }>
      >();
      for (const rootId of frozenRoots) {
        portsByFrozenRoot.set(rootId, []);
        const prevRoot = prevNodes[rootId]!;
        const cards: Array<{ readonly id: Fqn; readonly rect: Rect }> = [];
        for (const descId of frozenDescendants.get(rootId) ?? []) {
          const descNode = input.nodes[descId];
          const prevDesc = prevNodes[descId];
          if (!descNode || !prevDesc || descNode.mode === "container") continue;
          cards.push({
            id: descId,
            rect: {
              x: prevDesc.worldRect.x - prevRoot.worldRect.x,
              y: prevDesc.worldRect.y - prevRoot.worldRect.y,
              width: prevDesc.worldRect.width,
              height: prevDesc.worldRect.height,
            },
          });
        }
        siblingCardsByRoot.set(rootId, cards);
      }

      const usedPortSlots = new Map<string, number>();

      for (const [ownerKey, edgeList] of edgesByContainer) {
        // Skip internal edges completely enclosed inside a frozen root
        if (
          ownerKey !== ROOT_ELK_ID &&
          (frozenRoots.has(ownerKey as Fqn) ||
            frozenOwnerOf.has(ownerKey as Fqn))
        ) {
          continue;
        }
        for (const e of edgeList) {
          const srcFrozenRoot = frozenOwnerOf.get(e.source) ?? null;
          const dstFrozenRoot = frozenOwnerOf.get(e.target) ?? null;
          if (!srcFrozenRoot && !dstFrozenRoot) continue;

          let srcAttachment: FrozenPortAttachment | null = null;
          if (srcFrozenRoot) {
            const portId = `__uf_ps__${e.id}`;
            srcAttachment = buildFrozenPortAttachment(
              srcFrozenRoot,
              e.source,
              e.target,
              true,
              portId,
              input,
              prevNodes,
              siblingCardsByRoot.get(srcFrozenRoot) ?? [],
              usedPortSlots,
            );
            portsByFrozenRoot.get(srcFrozenRoot)!.push({
              id: portId,
              x: srcAttachment.portX,
              y: srcAttachment.portY,
              layoutOptions: { "elk.port.side": srcAttachment.side },
            });
          }

          let dstAttachment: FrozenPortAttachment | null = null;
          if (dstFrozenRoot) {
            const portId = `__uf_pt__${e.id}`;
            dstAttachment = buildFrozenPortAttachment(
              dstFrozenRoot,
              e.target,
              e.source,
              false,
              portId,
              input,
              prevNodes,
              siblingCardsByRoot.get(dstFrozenRoot) ?? [],
              usedPortSlots,
            );
            portsByFrozenRoot.get(dstFrozenRoot)!.push({
              id: portId,
              x: dstAttachment.portX,
              y: dstAttachment.portY,
              layoutOptions: { "elk.port.side": dstAttachment.side },
            });
          }

          edgePortMeta.set(e.id, { srcAttachment, dstAttachment });
        }
      }
    }

    const baseLayerOptions: Record<string, string> = {
      "elk.algorithm": "layered",
      "elk.hierarchyHandling": "INCLUDE_CHILDREN",
      "elk.direction": input.direction,
      "elk.edgeRouting": "ORTHOGONAL",
      "elk.layered.crossingMinimization.semiInteractive": "true",
      "elk.layered.cycleBreaking.strategy": "GREEDY",
      "elk.spacing.nodeNode": "52",
      "elk.layered.spacing.nodeNodeBetweenLayers": "188",
      "elk.spacing.edgeNode": "34",
      "elk.spacing.edgeEdge": "26",
      "elk.layered.spacing.edgeNodeBetweenLayers": "34",
    };

    const toElkEdge = (e: CompactLayoutEdgeInput): ElkEdgeLike => {
      const meta = edgePortMeta.get(e.id);
      return {
        id: e.id,
        sources: [meta?.srcAttachment?.portId ?? e.source],
        targets: [meta?.dstAttachment?.portId ?? e.target],
      };
    };

    const buildElkNode = (id: Fqn, siblingIndex: number): ElkNodeLike => {
      const fNode = input.nodes[id]!;
      const prevNode = prevNodes?.[id];

      // Frozen clean container -> fixed-size black-box with FIXED_POS proxy ports
      if (frozenRoots.has(id) && prevNode) {
        const ports = portsByFrozenRoot.get(id) ?? [];
        const frozenBox: ElkNodeLike = {
          id,
          x: prevNode.localRect.x,
          y: prevNode.localRect.y,
          width: prevNode.worldRect.width,
          height: prevNode.worldRect.height,
        };
        if (ports.length > 0) {
          frozenBox.layoutOptions = { "elk.portConstraints": "FIXED_POS" };
          frozenBox.ports = ports;
        }
        return frozenBox;
      }

      if (fNode.mode === "container") {
        const pad = getContainerPadding(fNode.depth);
        const childElkNodes = fNode.childIds
          .filter((cid) => Boolean(input.nodes[cid]))
          .map((cid, idx) => buildElkNode(cid, idx));
        const containerEdges = (edgesByContainer.get(id) ?? []).map(toElkEdge);

        const minHeaderW = Math.max(
          260,
          Math.ceil(measureVisualUnits(fNode.title) * 8.2 + 104),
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
            input,
            incidentNeighbors,
          );
          elkContainer.x = seed.x;
          elkContainer.y = seed.y;
        }
        return elkContainer;
      }

      const elkLeaf: ElkNodeLike = {
        id,
        width: fNode.width,
        height: fNode.height,
      };
      if (prevNode) {
        elkLeaf.x = prevNode.localRect.x;
        elkLeaf.y = prevNode.localRect.y;
      } else if (fNode.parentId) {
        const seed = computeExternalBiasSeed(
          id,
          fNode.parentId,
          siblingIndex,
          input,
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
      children: input.rootIds
        .filter((rid) => Boolean(input.nodes[rid]))
        .map((rid, idx) => buildElkNode(rid, idx)),
      edges: (edgesByContainer.get(ROOT_ELK_ID) ?? []).map(toElkEdge),
    };

    const result = (await this.elk.layout(rootElk as never)) as unknown as ElkNodeLike;

    const worldOrigins = new Map<string, Point>();
    worldOrigins.set(ROOT_ELK_ID, { x: 0, y: 0 });

    const outNodes: Record<Fqn, CompactLayoutNodeOutput> = {};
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
        const fNode = input.nodes[fqn];
        if (fNode) {
          worldOrigins.set(elkNode.id, { x: wx, y: wy });
          outNodes[fqn] = {
            worldRect: { x: wx, y: wy, width: w, height: h },
            localRect: { x: lx, y: ly, width: w, height: h },
            headerHeight:
              fNode.mode === "container"
                ? getContainerHeaderHeight(fNode.depth)
                : 0,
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

    // 5. Restore all frozen subtree descendants & internal edges with exact 0.000px relative lock
    const outEdgeById = new Map<string, CompactLayoutEdgeOutput>();
    if (frozenRoots.size > 0 && prevNodes && prevEdges) {
      for (const rootId of frozenRoots) {
        const newRoot = outNodes[rootId];
        const prevRoot = prevNodes[rootId];
        if (!newRoot || !prevRoot) continue;
        const dx = newRoot.worldRect.x - prevRoot.worldRect.x;
        const dy = newRoot.worldRect.y - prevRoot.worldRect.y;

        for (const descId of frozenDescendants.get(rootId) ?? []) {
          const prevDesc = prevNodes[descId];
          if (!prevDesc) continue;
          outNodes[descId] = {
            worldRect: {
              x: prevDesc.worldRect.x + dx,
              y: prevDesc.worldRect.y + dy,
              width: prevDesc.worldRect.width,
              height: prevDesc.worldRect.height,
            },
            localRect: prevDesc.localRect,
            headerHeight: prevDesc.headerHeight,
          };
        }

        for (const internalEdge of frozenInternalEdges.get(rootId) ?? []) {
          const prevPts = prevEdges[internalEdge.id]?.points;
          if (!prevPts) continue;
          outEdgeById.set(internalEdge.id, {
            id: internalEdge.id,
            points: prevPts.map((p) => ({ x: p.x + dx, y: p.y + dy })),
          });
        }
      }
    }

    // 6. Normalize outer/ELK edge polylines to absolute world coordinates & splice frozen inner stubs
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
        const srcRect = outNodes[projected.source]?.worldRect;
        const dstRect = outNodes[projected.target]?.worldRect;
        if (srcRect && dstRect) {
          points = buildFallbackBorderPoints(srcRect, dstRect);
        }
      }

      const meta = edgePortMeta.get(projected.id);
      if (meta && section) {
        const combined: Point[] = [];
        if (meta.srcAttachment) {
          const rootWorld = outNodes[meta.srcAttachment.frozenRootId]?.worldRect;
          if (rootWorld) {
            for (const rp of meta.srcAttachment.innerRelPoints) {
              combined.push({
                x: rootWorld.x + rp.x,
                y: rootWorld.y + rp.y,
              });
            }
          }
        }
        for (const pt of points) {
          combined.push(pt);
        }
        if (meta.dstAttachment) {
          const rootWorld = outNodes[meta.dstAttachment.frozenRootId]?.worldRect;
          if (rootWorld) {
            const inner = meta.dstAttachment.innerRelPoints;
            for (let i = inner.length - 1; i >= 0; i--) {
              const rp = inner[i]!;
              combined.push({
                x: rootWorld.x + rp.x,
                y: rootWorld.y + rp.y,
              });
            }
          }
        }
        points = combined;
      }

      outEdgeById.set(projected.id, {
        id: projected.id,
        points,
      });
    }

    // Emit edges in canonical input.edges order for deterministic parity with fullSceneReused
    const outEdges: CompactLayoutEdgeOutput[] = [];
    for (let i = 0; i < input.edges.length; i++) {
      const e = outEdgeById.get(input.edges[i]!.id);
      if (e) outEdges.push(e);
    }

    return {
      direction: input.direction,
      bounds: computeBounds(input.orderedNodeIds, outNodes),
      nodes: outNodes,
      edges: outEdges,
      frozenContainerCount: frozenRoots.size,
      frozenNodeCount,
      fullSceneReused: false,
    };
  }

  async layout(
    frontier: FrontierGraph,
    prevScene: LayoutScene | null = null,
  ): Promise<LayoutScene> {
    const compactInput = toCompactLayoutInput(frontier, prevScene);
    const compactOutput = await this.layoutCompact(compactInput);
    return hydrateLayoutScene(frontier, compactOutput);
  }
}
