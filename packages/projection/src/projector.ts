import type {
  ArchModel,
  AtomicRelation,
  BoundarySelfRelation,
  Fqn,
  FrontierGraph,
  FrontierNode,
  FrontierNodeMode,
  LineStyle,
  ProjectedEdge,
  TransitionLineage,
  UnfurlState,
} from "@unfurl/contracts";
import {
  collectDescendantIds,
  getStrictAncestors,
  isStrictAncestor,
} from "./hierarchy.ts";

function resolveLineStyle(relations: readonly AtomicRelation[]): LineStyle {
  if (relations.length === 0) return "solid";
  if (relations.every((r) => r.line === "dashed")) return "dashed";
  if (relations.every((r) => r.line === "dotted")) return "dotted";
  return "solid";
}

function buildEdgePrimaryLabel(relations: readonly AtomicRelation[]): string {
  if (relations.length === 0) return "";
  const firstTitled = relations.find((r) => r.title.trim().length > 0);
  if (relations.length === 1) {
    return firstTitled?.title ?? "";
  }
  if (firstTitled) {
    return `${firstTitled.title} (+${relations.length - 1})`;
  }
  return `${relations.length} calls`;
}

function resolveCommonTech(relations: readonly AtomicRelation[]): string | null {
  const techs = new Set<string>();
  for (const r of relations) {
    if (r.technology) techs.add(r.technology);
  }
  if (techs.size === 1) {
    return [...techs][0] ?? null;
  }
  return null;
}

/**
 * Projects the full ArchModel onto the active Frontier Cut in O(V + E).
 */
export function projectFrontier(
  model: ArchModel,
  state: UnfurlState,
): FrontierGraph {
  const validRootScope =
    state.rootScope && model.elements[state.rootScope]
      ? state.rootScope
      : null;

  const scopeRoots: readonly Fqn[] = validRootScope
    ? (model.elements[validRootScope]?.childIds ?? [])
    : model.rootIds;

  const visibleAnchor = new Map<Fqn, Fqn>();
  const draftNodes = new Map<
    Fqn,
    {
      id: Fqn;
      parentId: Fqn | null;
      childIds: Fqn[];
      mode: FrontierNodeMode;
      depth: number;
      hiddenDescendantCount: number;
      internalRelationCount: number;
    }
  >();
  const orderedNodeIds: Fqn[] = [];

  function mapCollapsedSubtree(nodeId: Fqn, anchorId: Fqn): number {
    const el = model.elements[nodeId];
    if (!el) return 0;
    let count = 0;
    for (const childId of el.childIds) {
      visibleAnchor.set(childId, anchorId);
      count += 1 + mapCollapsedSubtree(childId, anchorId);
    }
    return count;
  }

  function visit(nodeId: Fqn, parentId: Fqn | null, depth: number): void {
    const el = model.elements[nodeId];
    if (!el) return;

    const hasChildren = el.childIds.length > 0;
    const isExpanded = hasChildren && state.expandedIds.has(nodeId);
    const mode: FrontierNodeMode = isExpanded
      ? "container"
      : hasChildren
        ? "collapsed"
        : "leaf";

    visibleAnchor.set(nodeId, nodeId);
    orderedNodeIds.push(nodeId);

    if (mode === "container") {
      draftNodes.set(nodeId, {
        id: nodeId,
        parentId,
        childIds: [...el.childIds],
        mode,
        depth,
        hiddenDescendantCount: 0,
        internalRelationCount: 0,
      });
      for (const childId of el.childIds) {
        visit(childId, nodeId, depth + 1);
      }
    } else {
      const hiddenCount = hasChildren ? mapCollapsedSubtree(nodeId, nodeId) : 0;
      draftNodes.set(nodeId, {
        id: nodeId,
        parentId,
        childIds: [],
        mode,
        depth,
        hiddenDescendantCount: hiddenCount,
        internalRelationCount: 0,
      });
    }
  }

  for (const rootId of scopeRoots) {
    visit(rootId, null, 0);
  }

  // Roll up atomic relations onto visible frontier anchors
  const edgeBuckets = new Map<
    string,
    { source: Fqn; target: Fqn; relations: AtomicRelation[] }
  >();
  const boundarySelfRelations: BoundarySelfRelation[] = [];

  for (const rel of model.relations) {
    const u = visibleAnchor.get(rel.source);
    const v = visibleAnchor.get(rel.target);
    if (!u || !v) {
      // Outside active rootScope
      continue;
    }
    if (u === v) {
      const draft = draftNodes.get(u);
      if (draft) {
        draft.internalRelationCount += 1;
      }
      continue;
    }
    if (isStrictAncestor(model, u, v)) {
      boundarySelfRelations.push({
        relation: rel,
        containerId: u,
        descendantId: v,
      });
      continue;
    }
    if (isStrictAncestor(model, v, u)) {
      boundarySelfRelations.push({
        relation: rel,
        containerId: v,
        descendantId: u,
      });
      continue;
    }

    const edgeKey = `edge:${u}->${v}`;
    let bucket = edgeBuckets.get(edgeKey);
    if (!bucket) {
      bucket = { source: u, target: v, relations: [] };
      edgeBuckets.set(edgeKey, bucket);
    }
    bucket.relations.push(rel);
  }

  // Resolve spotlight 1-hop visibility
  const rawSpot = state.spotlightId;
  const spotAnchor = rawSpot ? (visibleAnchor.get(rawSpot) ?? null) : null;
  const hasSpotlight = spotAnchor !== null && draftNodes.has(spotAnchor);

  const spotlightNodes = new Set<Fqn>();
  const spotlightEdges = new Set<string>();

  if (hasSpotlight && spotAnchor) {
    spotlightNodes.add(spotAnchor);
    // Include ancestors inside current scope
    let anc = draftNodes.get(spotAnchor)?.parentId ?? null;
    while (anc !== null) {
      spotlightNodes.add(anc);
      anc = draftNodes.get(anc)?.parentId ?? null;
    }
    // Include visible descendants if spotAnchor is an expanded container
    const spotDescQueue: Fqn[] = [...(draftNodes.get(spotAnchor)?.childIds ?? [])];
    const spotSubtree = new Set<Fqn>([spotAnchor]);
    while (spotDescQueue.length > 0) {
      const cur = spotDescQueue.shift()!;
      spotSubtree.add(cur);
      spotlightNodes.add(cur);
      const children = draftNodes.get(cur)?.childIds;
      if (children) {
        for (const c of children) spotDescQueue.push(c);
      }
    }

    for (const [edgeId, bucket] of edgeBuckets) {
      if (spotSubtree.has(bucket.source) || spotSubtree.has(bucket.target)) {
        spotlightEdges.add(edgeId);
        spotlightNodes.add(bucket.source);
        spotlightNodes.add(bucket.target);
        // Keep visible ancestors of connected endpoints lit so container headers remain legible
        for (const end of [bucket.source, bucket.target]) {
          let p = draftNodes.get(end)?.parentId ?? null;
          while (p !== null) {
            spotlightNodes.add(p);
            p = draftNodes.get(p)?.parentId ?? null;
          }
        }
      }
    }
  }

  const nodes: Record<Fqn, FrontierNode> = {};
  for (const id of orderedNodeIds) {
    const d = draftNodes.get(id)!;
    const el = model.elements[id]!;
    nodes[id] = {
      id: d.id,
      parentId: d.parentId,
      childIds: d.childIds,
      mode: d.mode,
      depth: d.depth,
      hiddenDescendantCount: d.hiddenDescendantCount,
      internalRelationCount: d.internalRelationCount,
      isSpotlighted: !hasSpotlight || spotlightNodes.has(id),
      element: el,
    };
  }

  const edges: ProjectedEdge[] = [];
  for (const [edgeId, bucket] of edgeBuckets) {
    edges.push({
      id: edgeId,
      source: bucket.source,
      target: bucket.target,
      primaryLabel: buildEdgePrimaryLabel(bucket.relations),
      technology: resolveCommonTech(bucket.relations),
      line: resolveLineStyle(bucket.relations),
      count: bucket.relations.length,
      atomicRelations: bucket.relations,
      isSpotlighted: !hasSpotlight || spotlightEdges.has(edgeId),
    });
  }

  edges.sort((a, b) => a.id.localeCompare(b.id));

  return {
    direction: state.direction,
    rootScope: validRootScope,
    rootIds: scopeRoots,
    nodes,
    orderedNodeIds,
    edges,
    boundarySelfRelations,
    visibleAnchor,
  };
}

export const MAX_EDGE_UNFURL_CONTAINERS = 60;

/**
 * Computes the minimal expansion set that unfurls both endpoints of a bundled edge
 * (or one selected atomic relation within it) down to exact caller & callee nodes.
 * Capped at `maxNewlyExpandedContainers` shallowest-first so mega-edges cannot
 * explode layout time.
 */
export function computeEdgeUnfurlExpansion(
  model: ArchModel,
  currentExpanded: ReadonlySet<Fqn>,
  edge: ProjectedEdge,
  atomicRelationId?: string,
  maxNewlyExpandedContainers = MAX_EDGE_UNFURL_CONTAINERS,
): Set<Fqn> {
  const next = new Set<Fqn>(currentExpanded);
  const targetRels = atomicRelationId
    ? edge.atomicRelations.filter((r) => r.id === atomicRelationId)
    : edge.atomicRelations;

  const candidateDepth = new Map<Fqn, number>();
  const collectAncestors = (endpoint: Fqn): void => {
    const chain = getStrictAncestors(model, endpoint).reverse();
    for (let depth = 0; depth < chain.length; depth++) {
      const anc = chain[depth]!;
      if (next.has(anc)) continue;
      const prevDepth = candidateDepth.get(anc);
      if (prevDepth === undefined || depth < prevDepth) {
        candidateDepth.set(anc, depth);
      }
    }
  };

  for (const rel of targetRels) {
    collectAncestors(rel.source);
    collectAncestors(rel.target);
  }

  if (candidateDepth.size <= maxNewlyExpandedContainers) {
    for (const anc of candidateDepth.keys()) {
      next.add(anc);
    }
    return next;
  }

  const prioritized = [...candidateDepth.entries()]
    .sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]))
    .slice(0, Math.max(0, maxNewlyExpandedContainers));
  for (const [anc] of prioritized) {
    next.add(anc);
  }
  return next;
}

/**
 * Computes the expansion set required to make a deeply nested target node visible.
 */
export function computeRevealNodeExpansion(
  model: ArchModel,
  currentExpanded: ReadonlySet<Fqn>,
  targetId: Fqn,
): Set<Fqn> {
  const next = new Set<Fqn>(currentExpanded);
  for (const anc of getStrictAncestors(model, targetId)) {
    next.add(anc);
  }
  return next;
}

/**
 * Recursively expands a container subtree up to `maxNodes` newly revealed descendants.
 */
export function computeSubtreeExpansion(
  model: ArchModel,
  currentExpanded: ReadonlySet<Fqn>,
  containerId: Fqn,
  maxNodes = 50,
): Set<Fqn> {
  const next = new Set<Fqn>(currentExpanded);
  const el = model.elements[containerId];
  if (!el || el.childIds.length === 0) {
    return next;
  }
  next.add(containerId);
  const descendants = collectDescendantIds(model, containerId, maxNodes);
  for (const descId of descendants) {
    const descEl = model.elements[descId];
    if (descEl && descEl.childIds.length > 0) {
      next.add(descId);
    }
  }
  return next;
}

/**
 * Computes frame-to-frame transition lineage so the renderer can spawn entering children
 * from their unfurled parent, collapse exiting children back into their parent,
 * and smoothly unzip/zip splitting & merging edges.
 */
export function diffFrontierLineage(
  model: ArchModel,
  prev: FrontierGraph | null,
  next: FrontierGraph,
): TransitionLineage {
  const enteredFrom = new Map<Fqn, Fqn>();
  const exitedInto = new Map<Fqn, Fqn>();
  const edgeSplitFrom = new Map<string, string>();
  const edgeMergedInto = new Map<string, string>();

  if (!prev) {
    return { enteredFrom, exitedInto, edgeSplitFrom, edgeMergedInto };
  }

  for (const id of next.orderedNodeIds) {
    if (!prev.nodes[id]) {
      const prevAnchor = prev.visibleAnchor.get(id);
      if (prevAnchor && prev.nodes[prevAnchor]) {
        enteredFrom.set(id, prevAnchor);
      } else {
        for (const anc of getStrictAncestors(model, id)) {
          if (prev.nodes[anc]) {
            enteredFrom.set(id, anc);
            break;
          }
        }
      }
    }
  }

  for (const id of prev.orderedNodeIds) {
    if (!next.nodes[id]) {
      const nextAnchor = next.visibleAnchor.get(id);
      if (nextAnchor && next.nodes[nextAnchor]) {
        exitedInto.set(id, nextAnchor);
      } else {
        for (const anc of getStrictAncestors(model, id)) {
          if (next.nodes[anc]) {
            exitedInto.set(id, anc);
            break;
          }
        }
      }
    }
  }

  // Index atomic relation ID -> previous projected edge ID
  const atomicToPrevEdge = new Map<string, string>();
  for (const edge of prev.edges) {
    for (const rel of edge.atomicRelations) {
      atomicToPrevEdge.set(rel.id, edge.id);
    }
  }

  const atomicToNextEdge = new Map<string, string>();
  for (const edge of next.edges) {
    for (const rel of edge.atomicRelations) {
      atomicToNextEdge.set(rel.id, edge.id);
    }
  }

  const prevEdgeIds = new Set(prev.edges.map((e) => e.id));
  const nextEdgeIds = new Set(next.edges.map((e) => e.id));

  for (const nextEdge of next.edges) {
    if (prevEdgeIds.has(nextEdge.id)) continue;
    for (const rel of nextEdge.atomicRelations) {
      const prevId = atomicToPrevEdge.get(rel.id);
      if (prevId) {
        edgeSplitFrom.set(nextEdge.id, prevId);
        break;
      }
    }
  }

  for (const prevEdge of prev.edges) {
    if (nextEdgeIds.has(prevEdge.id)) continue;
    for (const rel of prevEdge.atomicRelations) {
      const nextId = atomicToNextEdge.get(rel.id);
      if (nextId) {
        edgeMergedInto.set(prevEdge.id, nextId);
        break;
      }
    }
  }

  return { enteredFrom, exitedInto, edgeSplitFrom, edgeMergedInto };
}
