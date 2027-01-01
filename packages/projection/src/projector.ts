import type {
  ArchDiffOverlay,
  ArchModel,
  AtomicRelation,
  BoundarySelfRelation,
  DiffRollupCounts,
  DiffStatus,
  Fqn,
  FrontierGraph,
  FrontierNode,
  FrontierNodeMode,
  LineStyle,
  ProjectedEdge,
  TraceRole,
  TraceSpec,
  TransitionLineage,
  UnfurlState,
} from "@unfurl/contracts";
import {
  collectDescendantIds,
  getStrictAncestors,
  isStrictAncestor,
} from "./hierarchy.ts";
import { compareCodeUnit } from "./model-index.ts";
import { computeAtomicTrace } from "./trace.ts";

const TRACE_ROLE_PRIORITY: Readonly<Record<TraceRole, number>> = {
  none: 0,
  upstream: 1,
  downstream: 1,
  bidirectional: 2,
  "on-path": 3,
  target: 4,
  origin: 5,
};

function mergeTraceRole(a: TraceRole, b: TraceRole): TraceRole {
  if (a === "none") return b;
  if (b === "none") return a;
  if (
    (a === "upstream" && b === "downstream") ||
    (a === "downstream" && b === "upstream")
  ) {
    return "bidirectional";
  }
  return TRACE_ROLE_PRIORITY[b] > TRACE_ROLE_PRIORITY[a] ? b : a;
}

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
 * Projects the full ArchModel onto the active Frontier Cut in O(V + E),
 * optionally applying multi-hop TraceSpec (Blast Radius / Path Trace) and
 * ArchDiffOverlay (node/edge status & collapsed subtree change roll-up).
 */
export function projectFrontier(
  model: ArchModel,
  state: UnfurlState,
  diffOverlay: ArchDiffOverlay | null = null,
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
        direction: "down",
      });
      continue;
    }
    if (isStrictAncestor(model, v, u)) {
      boundarySelfRelations.push({
        relation: rel,
        containerId: v,
        descendantId: u,
        direction: "up",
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

  // Resolve active TraceSpec (1-hop Spotlight, multi-hop Blast Radius, or A -> B Path Trace)
  const activeTrace: TraceSpec | null =
    state.trace ??
    (state.spotlightId
      ? { kind: "spotlight", nodeId: state.spotlightId }
      : null);

  const spotlightNodes = new Set<Fqn>();
  const spotlightEdges = new Set<string>();
  const nodeTraceRole = new Map<Fqn, TraceRole>();
  const nodeHopDist = new Map<Fqn, number | null>();
  const edgeTraceRole = new Map<string, TraceRole>();

  let hasVisibilityFilter = false;

  if (activeTrace?.kind === "spotlight") {
    const spotAnchor = visibleAnchor.get(activeTrace.nodeId) ?? null;
    const validSpot = spotAnchor !== null && draftNodes.has(spotAnchor);
    if (validSpot && spotAnchor) {
      hasVisibilityFilter = true;
      spotlightNodes.add(spotAnchor);
      nodeTraceRole.set(spotAnchor, "origin");
      nodeHopDist.set(spotAnchor, 0);

      let anc = draftNodes.get(spotAnchor)?.parentId ?? null;
      while (anc !== null) {
        spotlightNodes.add(anc);
        anc = draftNodes.get(anc)?.parentId ?? null;
      }

      const spotDescQueue: Fqn[] = [
        ...(draftNodes.get(spotAnchor)?.childIds ?? []),
      ];
      const spotSubtree = new Set<Fqn>([spotAnchor]);
      while (spotDescQueue.length > 0) {
        const cur = spotDescQueue.shift()!;
        spotSubtree.add(cur);
        spotlightNodes.add(cur);
        nodeTraceRole.set(cur, "origin");
        nodeHopDist.set(cur, 0);
        const children = draftNodes.get(cur)?.childIds;
        if (children) {
          for (const c of children) spotDescQueue.push(c);
        }
      }

      for (const [edgeId, bucket] of edgeBuckets) {
        if (spotSubtree.has(bucket.source) || spotSubtree.has(bucket.target)) {
          spotlightEdges.add(edgeId);
          edgeTraceRole.set(edgeId, "on-path");
          spotlightNodes.add(bucket.source);
          spotlightNodes.add(bucket.target);
          if (!spotSubtree.has(bucket.source)) {
            nodeTraceRole.set(bucket.source, "upstream");
            nodeHopDist.set(bucket.source, 1);
          }
          if (!spotSubtree.has(bucket.target)) {
            nodeTraceRole.set(bucket.target, "downstream");
            nodeHopDist.set(bucket.target, 1);
          }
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
  } else if (activeTrace) {
    const atomicTrace = computeAtomicTrace(model, activeTrace);
    if (atomicTrace.active) {
      hasVisibilityFilter = true;
      for (const [atomicNodeId, role] of atomicTrace.nodeRoles) {
        const anchor = visibleAnchor.get(atomicNodeId);
        if (!anchor || !draftNodes.has(anchor)) continue;
        spotlightNodes.add(anchor);
        const prevRole = nodeTraceRole.get(anchor) ?? "none";
        nodeTraceRole.set(anchor, mergeTraceRole(prevRole, role));

        const hop = atomicTrace.nodeHops.get(atomicNodeId);
        if (hop !== undefined) {
          const prevHop = nodeHopDist.get(anchor);
          nodeHopDist.set(
            anchor,
            prevHop === undefined || prevHop === null
              ? hop
              : Math.min(prevHop, hop),
          );
        }

        // Keep ancestor containers lit so frames around traced nodes remain legible
        let anc = draftNodes.get(anchor)?.parentId ?? null;
        while (anc !== null) {
          spotlightNodes.add(anc);
          anc = draftNodes.get(anc)?.parentId ?? null;
        }
      }

      for (const [edgeId, bucket] of edgeBuckets) {
        let role: TraceRole = "none";
        for (const rel of bucket.relations) {
          const relRole = atomicTrace.relationRoles.get(rel.id);
          if (relRole) {
            role = mergeTraceRole(role, relRole);
          }
        }
        if (role !== "none") {
          spotlightEdges.add(edgeId);
          edgeTraceRole.set(edgeId, role);
          spotlightNodes.add(bucket.source);
          spotlightNodes.add(bucket.target);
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
  }

  // Compute collapsed subtree diff roll-up counts & edge diff status when ArchDiffOverlay is active
  const collapsedDiffRollup = new Map<
    Fqn,
    { added: number; removed: number; modified: number }
  >();
  const edgeDiffStatus = new Map<string, DiffStatus>();
  const edgeDiffCounts = new Map<string, DiffRollupCounts | null>();

  if (diffOverlay) {
    const bumpRollup = (anchor: Fqn, status: DiffStatus): void => {
      if (status === "unchanged") return;
      let acc = collapsedDiffRollup.get(anchor);
      if (!acc) {
        acc = { added: 0, removed: 0, modified: 0 };
        collapsedDiffRollup.set(anchor, acc);
      }
      acc[status] += 1;
    };

    // Roll up hidden descendant element changes onto their visible collapsed anchor
    for (const [elId, anchor] of visibleAnchor) {
      if (elId === anchor) continue;
      const draft = draftNodes.get(anchor);
      if (!draft || draft.mode !== "collapsed") continue;
      const st = diffOverlay.nodeStatus[elId] ?? "unchanged";
      bumpRollup(anchor, st);
    }

    // Roll up hidden internal relation changes onto their collapsed container
    for (const rel of model.relations) {
      const u = visibleAnchor.get(rel.source);
      const v = visibleAnchor.get(rel.target);
      if (u && u === v) {
        const draft = draftNodes.get(u);
        if (draft?.mode === "collapsed") {
          bumpRollup(u, diffOverlay.relationStatus[rel.id] ?? "unchanged");
        }
      }
    }

    // Aggregate diff status per projected edge
    for (const [edgeId, bucket] of edgeBuckets) {
      let added = 0;
      let removed = 0;
      let modified = 0;
      for (const rel of bucket.relations) {
        const st = diffOverlay.relationStatus[rel.id] ?? "unchanged";
        if (st === "added") added += 1;
        else if (st === "removed") removed += 1;
        else if (st === "modified") modified += 1;
      }
      const totalChanged = added + removed + modified;
      if (totalChanged === 0) {
        edgeDiffStatus.set(edgeId, "unchanged");
        edgeDiffCounts.set(edgeId, null);
      } else if (added === bucket.relations.length) {
        edgeDiffStatus.set(edgeId, "added");
        edgeDiffCounts.set(edgeId, { added, removed, modified });
      } else if (removed === bucket.relations.length) {
        edgeDiffStatus.set(edgeId, "removed");
        edgeDiffCounts.set(edgeId, { added, removed, modified });
      } else {
        edgeDiffStatus.set(edgeId, "modified");
        edgeDiffCounts.set(edgeId, { added, removed, modified });
      }
    }

    // Optional "Only Changes" diff filter when no explicit trace overrides visibility
    if (state.diffOnlyChanges && !hasVisibilityFilter) {
      hasVisibilityFilter = true;
      for (const id of orderedNodeIds) {
        const st = diffOverlay.nodeStatus[id] ?? "unchanged";
        const rollup = collapsedDiffRollup.get(id);
        if (st !== "unchanged" || rollup) {
          spotlightNodes.add(id);
          let anc = draftNodes.get(id)?.parentId ?? null;
          while (anc !== null) {
            spotlightNodes.add(anc);
            anc = draftNodes.get(anc)?.parentId ?? null;
          }
        }
      }
      for (const [edgeId, bucket] of edgeBuckets) {
        if ((edgeDiffStatus.get(edgeId) ?? "unchanged") !== "unchanged") {
          spotlightEdges.add(edgeId);
          spotlightNodes.add(bucket.source);
          spotlightNodes.add(bucket.target);
          for (const end of [bucket.source, bucket.target]) {
            let anc = draftNodes.get(end)?.parentId ?? null;
            while (anc !== null) {
              spotlightNodes.add(anc);
              anc = draftNodes.get(anc)?.parentId ?? null;
            }
          }
        }
      }
    }
  }

  const nodes: Record<Fqn, FrontierNode> = {};
  for (const id of orderedNodeIds) {
    const d = draftNodes.get(id)!;
    const el = model.elements[id]!;
    const rollup = collapsedDiffRollup.get(id) ?? null;
    nodes[id] = {
      id: d.id,
      parentId: d.parentId,
      childIds: d.childIds,
      mode: d.mode,
      depth: d.depth,
      hiddenDescendantCount: d.hiddenDescendantCount,
      internalRelationCount: d.internalRelationCount,
      isSpotlighted: !hasVisibilityFilter || spotlightNodes.has(id),
      traceRole: nodeTraceRole.get(id) ?? "none",
      hopDistance: nodeHopDist.get(id) ?? null,
      diffStatus: diffOverlay ? (diffOverlay.nodeStatus[id] ?? "unchanged") : "unchanged",
      diffCounts: rollup,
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
      isSpotlighted: !hasVisibilityFilter || spotlightEdges.has(edgeId),
      traceRole: edgeTraceRole.get(edgeId) ?? "none",
      diffStatus: diffOverlay ? (edgeDiffStatus.get(edgeId) ?? "unchanged") : "unchanged",
      diffCounts: diffOverlay ? (edgeDiffCounts.get(edgeId) ?? null) : null,
    });
  }

  edges.sort((a, b) => compareCodeUnit(a.id, b.id));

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
    .sort((a, b) => a[1] - b[1] || compareCodeUnit(a[0], b[0]))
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
