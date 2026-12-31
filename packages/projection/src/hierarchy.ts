import type { ArchModel, ElementSpec, Fqn } from "@unfurl/contracts";
import { compareCodeUnit, getArchModelIndex } from "./model-index.ts";

/**
 * Returns strict ancestors ordered from immediate parent up to root.
 * Uses precomputed Euler-indexed ancestor chains when acyclic, and falls back to
 * cycle-safe traversal for cyclic/malformed models. Always returns a fresh copy
 * so callers may safely `.reverse()` in place.
 */
export function getStrictAncestors(model: ArchModel, id: Fqn): Fqn[] {
  const idx = getArchModelIndex(model);
  if (idx.isAcyclicForest) {
    const entry = idx.nodes.get(id);
    return entry ? entry.ancestorsBottomUp.slice() : [];
  }

  const ancestors: Fqn[] = [];
  let cursor = model.elements[id]?.parentId ?? null;
  let hops = 0;
  let visited: Set<Fqn> | null = null;
  while (cursor !== null) {
    if (hops >= 64) {
      visited ??= new Set<Fqn>([id, ...ancestors]);
      if (visited.has(cursor) || hops >= 1024) {
        break;
      }
      visited.add(cursor);
    }
    ancestors.push(cursor);
    cursor = model.elements[cursor]?.parentId ?? null;
    hops += 1;
  }
  return ancestors;
}

/**
 * Returns the 0-based nesting depth of `id` in O(1) for acyclic models.
 */
export function getElementDepth(model: ArchModel, id: Fqn): number {
  const idx = getArchModelIndex(model);
  if (idx.isAcyclicForest) {
    return idx.nodes.get(id)?.depth ?? 0;
  }
  return getStrictAncestors(model, id).length;
}

/**
 * Returns true iff `ancestorId` is a strict ancestor of `nodeId`.
 * Runs in O(1) via DFS Euler intervals for acyclic models and falls back to
 * cycle-safe parent traversal for cyclic/malformed graphs.
 */
export function isStrictAncestor(
  model: ArchModel,
  ancestorId: Fqn,
  nodeId: Fqn,
): boolean {
  const idx = getArchModelIndex(model);
  if (idx.isAcyclicForest) {
    const anc = idx.nodes.get(ancestorId);
    const node = idx.nodes.get(nodeId);
    if (!anc || !node) return false;
    return anc.tin < node.tin && node.tin <= anc.tout;
  }

  let cursor = model.elements[nodeId]?.parentId ?? null;
  let hops = 0;
  let visited: Set<Fqn> | null = null;
  while (cursor !== null) {
    if (cursor === ancestorId) {
      return true;
    }
    if (hops >= 64) {
      if (!visited) {
        visited = new Set<Fqn>([nodeId]);
      }
      if (visited.has(cursor) || hops >= 1024) {
        return false;
      }
      visited.add(cursor);
    }
    cursor = model.elements[cursor]?.parentId ?? null;
    hops += 1;
  }
  return false;
}

export function findLowestCommonAncestor(
  model: ArchModel,
  a: Fqn,
  b: Fqn,
): Fqn | null {
  if (a === b) return a;
  const ancA = new Set<Fqn>([a, ...getStrictAncestors(model, a)]);
  let cursor: Fqn | null = b;
  let hops = 0;
  let visited: Set<Fqn> | null = null;
  while (cursor !== null) {
    if (ancA.has(cursor)) {
      return cursor;
    }
    if (hops >= 64) {
      visited ??= new Set<Fqn>([b]);
      if (visited.has(cursor) || hops >= 1024) {
        return null;
      }
      visited.add(cursor);
    }
    cursor = model.elements[cursor]?.parentId ?? null;
    hops += 1;
  }
  return null;
}

export function collectDescendantIds(
  model: ArchModel,
  id: Fqn,
  maxLimit = Number.POSITIVE_INFINITY,
): Fqn[] {
  const result: Fqn[] = [];
  const queue: Fqn[] = [...(model.elements[id]?.childIds ?? [])];
  let head = 0;
  while (head < queue.length && result.length < maxLimit) {
    const next = queue[head++]!;
    result.push(next);
    const children = model.elements[next]?.childIds;
    if (children && children.length > 0) {
      for (const c of children) {
        queue.push(c);
      }
    }
  }
  return result;
}

export interface ElementSearchResult {
  readonly element: ElementSpec;
  readonly breadcrumb: string;
  readonly score: number;
}

export function searchArchElements(
  model: ArchModel,
  rawQuery: string,
  limit = 20,
): ElementSearchResult[] {
  const idx = getArchModelIndex(model);
  const entries = idx.searchEntries;
  const q = rawQuery.trim().toLowerCase();

  // O(limit) fast path for initial empty query (entries are pre-sorted shallowest-first)
  if (q.length === 0) {
    const count = Math.min(limit, entries.length);
    const out: ElementSearchResult[] = new Array(count);
    for (let i = 0; i < count; i++) {
      const e = entries[i]!;
      out[i] = {
        element: e.element,
        breadcrumb: e.breadcrumb,
        score: 100 - e.depth * 10,
      };
    }
    return out;
  }

  const results: ElementSearchResult[] = [];
  const dottedQ = `.${q}`;

  for (let i = 0; i < entries.length; i++) {
    const e = entries[i]!;
    let score = 0;

    if (e.titleLower === q || e.idLower === q) {
      score = 1000;
    } else if (e.titleLower.startsWith(q)) {
      score = 800;
    } else if (e.idLower.endsWith(dottedQ) || e.idLower.startsWith(q)) {
      score = 720;
    } else if (e.titleLower.includes(q)) {
      score = 600;
    } else if (e.idLower.includes(q)) {
      score = 520;
    } else if (
      e.techLower.includes(q) ||
      e.kindLower.includes(q) ||
      (e.tagsLower.length > 0 && e.tagsLower.includes(q))
    ) {
      score = 400;
    } else {
      const haystack = e.haystack;
      let qi = 0;
      for (let hi = 0; hi < haystack.length && qi < q.length; hi++) {
        if (haystack[hi] === q[qi]) qi++;
      }
      if (qi === q.length) {
        score = 200;
      }
    }

    if (score > 0) {
      results.push({
        element: e.element,
        breadcrumb: e.breadcrumb,
        score,
      });
    }
  }

  results.sort(
    (a, b) =>
      b.score - a.score || compareCodeUnit(a.element.id, b.element.id),
  );
  return results.slice(0, limit);
}
