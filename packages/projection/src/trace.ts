import type {
  ArchModel,
  AtomicRelation,
  Fqn,
  TraceRole,
  TraceSpec,
} from "@unfurl/contracts";
import { collectDescendantIds, getStrictAncestors } from "./hierarchy.ts";

export interface AtomicTraceResult {
  readonly active: boolean;
  readonly nodeRoles: ReadonlyMap<Fqn, TraceRole>;
  readonly nodeHops: ReadonlyMap<Fqn, number>;
  readonly relationRoles: ReadonlyMap<string, TraceRole>;
  readonly pathFound?: boolean;
}

function collectSubtreeSet(model: ArchModel, rootId: Fqn): Set<Fqn> {
  const out = new Set<Fqn>();
  if (!model.elements[rootId]) return out;
  out.add(rootId);
  for (const desc of collectDescendantIds(model, rootId)) {
    out.add(desc);
  }
  return out;
}

function buildAdjacency(model: ArchModel): {
  readonly outgoing: Map<Fqn, AtomicRelation[]>;
  readonly incoming: Map<Fqn, AtomicRelation[]>;
} {
  const outgoing = new Map<Fqn, AtomicRelation[]>();
  const incoming = new Map<Fqn, AtomicRelation[]>();
  for (const rel of model.relations) {
    let outList = outgoing.get(rel.source);
    if (!outList) {
      outList = [];
      outgoing.set(rel.source, outList);
    }
    outList.push(rel);

    let inList = incoming.get(rel.target);
    if (!inList) {
      inList = [];
      incoming.set(rel.target, inList);
    }
    inList.push(rel);
  }
  return { outgoing, incoming };
}

function runBoundedBfs(
  seeds: ReadonlySet<Fqn>,
  adj: ReadonlyMap<Fqn, readonly AtomicRelation[]>,
  stepNeighbor: (rel: AtomicRelation) => Fqn,
  maxHops: number,
): {
  readonly dist: Map<Fqn, number>;
  readonly matchedRelations: Set<string>;
} {
  const dist = new Map<Fqn, number>();
  const matchedRelations = new Set<string>();
  const queue: Fqn[] = [];

  for (const seed of seeds) {
    dist.set(seed, 0);
    queue.push(seed);
  }

  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++]!;
    const curDist = dist.get(cur) ?? 0;
    if (curDist >= maxHops) continue;

    const rels = adj.get(cur);
    if (!rels) continue;
    for (const rel of rels) {
      const next = stepNeighbor(rel);
      const nextDist = seeds.has(next) ? 0 : curDist + 1;
      if (nextDist <= maxHops) {
        matchedRelations.add(rel.id);
      }
      const prev = dist.get(next);
      if (prev === undefined || nextDist < prev) {
        dist.set(next, nextDist);
        queue.push(next);
      }
    }
  }

  // Also mark edges between already-visited nodes at strictly increasing/valid hop depth
  for (const [node, d] of dist) {
    if (d >= maxHops) continue;
    const rels = adj.get(node);
    if (!rels) continue;
    for (const rel of rels) {
      const next = stepNeighbor(rel);
      const nd = dist.get(next);
      if (nd !== undefined && nd <= maxHops && (nd > 0 || !seeds.has(node))) {
        matchedRelations.add(rel.id);
      }
    }
  }

  return { dist, matchedRelations };
}

/**
 * Computes exact atomic-graph reachability for multi-hop Blast Radius and A -> B Path Trace.
 * Operates strictly on underlying atomic `model.relations` so collapsed containers never
 * introduce false transitive paths (e.g. A -> X.c1 and X.c2 -> B with no path c1 ->* c2).
 */
export function computeAtomicTrace(
  model: ArchModel,
  trace: TraceSpec | null | undefined,
): AtomicTraceResult {
  const empty: AtomicTraceResult = {
    active: false,
    nodeRoles: new Map(),
    nodeHops: new Map(),
    relationRoles: new Map(),
  };
  if (!trace || trace.kind === "spotlight") {
    return empty;
  }

  const { outgoing, incoming } = buildAdjacency(model);
  const nodeRoles = new Map<Fqn, TraceRole>();
  const nodeHops = new Map<Fqn, number>();
  const relationRoles = new Map<string, TraceRole>();

  if (trace.kind === "blast-radius") {
    const seeds = collectSubtreeSet(model, trace.nodeId);
    if (seeds.size === 0) return empty;
    const maxHops = Math.max(1, Math.min(12, Math.floor(trace.maxHops)));

    const up =
      trace.direction === "upstream" || trace.direction === "both"
        ? runBoundedBfs(seeds, incoming, (r) => r.source, maxHops)
        : null;
    const down =
      trace.direction === "downstream" || trace.direction === "both"
        ? runBoundedBfs(seeds, outgoing, (r) => r.target, maxHops)
        : null;

    for (const seed of seeds) {
      nodeRoles.set(seed, "origin");
      nodeHops.set(seed, 0);
    }

    if (up) {
      for (const [node, d] of up.dist) {
        if (seeds.has(node)) continue;
        nodeRoles.set(node, "upstream");
        nodeHops.set(node, d);
      }
      for (const relId of up.matchedRelations) {
        relationRoles.set(relId, "upstream");
      }
    }

    if (down) {
      for (const [node, d] of down.dist) {
        if (seeds.has(node)) continue;
        const existingRole = nodeRoles.get(node);
        nodeRoles.set(
          node,
          existingRole === "upstream" ? "bidirectional" : "downstream",
        );
        const existingHop = nodeHops.get(node);
        nodeHops.set(
          node,
          existingHop === undefined ? d : Math.min(existingHop, d),
        );
      }
      for (const relId of down.matchedRelations) {
        const existing = relationRoles.get(relId);
        relationRoles.set(
          relId,
          existing === "upstream" ? "bidirectional" : "downstream",
        );
      }
    }

    return {
      active: true,
      nodeRoles,
      nodeHops,
      relationRoles,
    };
  }

  // Exact directed path trace: fromSubtree ~> toSubtree
  const fromSeeds = collectSubtreeSet(model, trace.fromId);
  const toSeeds = collectSubtreeSet(model, trace.toId);
  if (fromSeeds.size === 0 || toSeeds.size === 0) return empty;

  const forward = runBoundedBfs(
    fromSeeds,
    outgoing,
    (r) => r.target,
    Number.POSITIVE_INFINITY,
  );
  const backward = runBoundedBfs(
    toSeeds,
    incoming,
    (r) => r.source,
    Number.POSITIVE_INFINITY,
  );

  let pathFound = false;
  for (const [node, df] of forward.dist) {
    if (!backward.dist.has(node)) continue;
    pathFound = true;
    nodeHops.set(node, df);
    if (fromSeeds.has(node)) {
      nodeRoles.set(node, "origin");
    } else if (toSeeds.has(node)) {
      nodeRoles.set(node, "target");
    } else {
      nodeRoles.set(node, "on-path");
    }
  }

  // Always keep origin & target visible even if no directed path exists between them
  if (!pathFound) {
    for (const s of fromSeeds) {
      nodeRoles.set(s, "origin");
      nodeHops.set(s, 0);
    }
    for (const t of toSeeds) {
      nodeRoles.set(t, "target");
    }
  } else {
    for (const rel of model.relations) {
      if (forward.dist.has(rel.source) && backward.dist.has(rel.target)) {
        // Avoid highlighting unrelated internal edges inside origin or target subtrees when endpoints are disjoint
        const bothInFrom = fromSeeds.has(rel.source) && fromSeeds.has(rel.target);
        const bothInTo = toSeeds.has(rel.source) && toSeeds.has(rel.target);
        if (trace.fromId !== trace.toId && (bothInFrom || bothInTo)) {
          continue;
        }
        relationRoles.set(rel.id, "on-path");
      }
    }
  }

  return {
    active: true,
    nodeRoles,
    nodeHops,
    relationRoles,
    pathFound,
  };
}

/**
 * Computes the minimal ancestor expansion set that reveals every atomic node along
 * all valid directed paths from `fromId` to `toId`, leaving unrelated branches folded.
 */
export function computePathUnfurlExpansion(
  model: ArchModel,
  currentExpanded: ReadonlySet<Fqn>,
  fromId: Fqn,
  toId: Fqn,
  maxNewlyExpanded = 80,
): Set<Fqn> {
  const next = new Set<Fqn>(currentExpanded);
  const trace = computeAtomicTrace(model, {
    kind: "path",
    fromId,
    toId,
  });

  const targetNodes = new Set<Fqn>([fromId, toId]);
  if (trace.pathFound) {
    for (const nodeId of trace.nodeRoles.keys()) {
      targetNodes.add(nodeId);
    }
  }

  const candidateDepth = new Map<Fqn, number>();
  for (const nodeId of targetNodes) {
    const chain = getStrictAncestors(model, nodeId).reverse();
    for (let depth = 0; depth < chain.length; depth++) {
      const anc = chain[depth]!;
      if (next.has(anc)) continue;
      const prevDepth = candidateDepth.get(anc);
      if (prevDepth === undefined || depth < prevDepth) {
        candidateDepth.set(anc, depth);
      }
    }
  }

  const prioritized = [...candidateDepth.entries()]
    .sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]))
    .slice(0, Math.max(0, maxNewlyExpanded));
  for (const [anc] of prioritized) {
    next.add(anc);
  }
  return next;
}
