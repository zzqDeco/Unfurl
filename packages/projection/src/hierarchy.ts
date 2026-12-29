import type { ArchModel, ElementSpec, Fqn } from "@unfurl/contracts";

/**
 * Returns strict ancestors ordered from immediate parent up to root.
 * Cycle-safe with zero heap allocations for normal trees (depth <= 64).
 */
export function getStrictAncestors(model: ArchModel, id: Fqn): Fqn[] {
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
 * Returns true iff `ancestorId` is a strict ancestor of `nodeId`.
 * Cycle-safe with zero heap allocations for normal trees (depth <= 64).
 */
export function isStrictAncestor(
  model: ArchModel,
  ancestorId: Fqn,
  nodeId: Fqn,
): boolean {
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
  while (queue.length > 0 && result.length < maxLimit) {
    const next = queue.shift()!;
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
  const q = rawQuery.trim().toLowerCase();
  const results: ElementSearchResult[] = [];

  for (const el of Object.values(model.elements)) {
    const titleLower = el.title.toLowerCase();
    const idLower = el.id.toLowerCase();
    const techLower = (el.technology ?? "").toLowerCase();
    const kindLower = el.kind.toLowerCase();
    const tagsLower = el.tags.join(" ").toLowerCase();

    let score = 0;
    if (q.length === 0) {
      // Show shallower elements first when query is empty
      score = 100 - getStrictAncestors(model, el.id).length * 10;
    } else if (titleLower === q || idLower === q) {
      score = 1000;
    } else if (titleLower.startsWith(q)) {
      score = 800;
    } else if (idLower.endsWith(`.${q}`) || idLower.startsWith(q)) {
      score = 720;
    } else if (titleLower.includes(q)) {
      score = 600;
    } else if (idLower.includes(q)) {
      score = 520;
    } else if (techLower.includes(q) || kindLower.includes(q) || tagsLower.includes(q)) {
      score = 400;
    } else {
      // Subsequence fuzzy match on title + id
      const haystack = `${titleLower} ${idLower}`;
      let qi = 0;
      for (let hi = 0; hi < haystack.length && qi < q.length; hi++) {
        if (haystack[hi] === q[qi]) qi++;
      }
      if (qi === q.length) {
        score = 200;
      }
    }

    if (score > 0) {
      const ancTitles = getStrictAncestors(model, el.id)
        .reverse()
        .map((ancId) => model.elements[ancId]?.title ?? ancId);
      results.push({
        element: el,
        breadcrumb: ancTitles.length > 0 ? ancTitles.join(" / ") : "Root",
        score,
      });
    }
  }

  results.sort((a, b) => b.score - a.score || a.element.id.localeCompare(b.element.id));
  return results.slice(0, limit);
}
