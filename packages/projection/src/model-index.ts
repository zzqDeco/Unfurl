import type {
  ArchModel,
  AtomicRelation,
  ElementSpec,
  Fqn,
} from "@unfurl/contracts";

export interface ArchModelNodeIndex {
  readonly tin: number;
  readonly tout: number;
  readonly depth: number;
  readonly ancestorsBottomUp: readonly Fqn[];
  readonly ancestorsTopDown: readonly Fqn[];
}

export interface PreparedSearchEntry {
  readonly element: ElementSpec;
  readonly idLower: string;
  readonly titleLower: string;
  readonly techLower: string;
  readonly kindLower: string;
  readonly tagsLower: string;
  readonly haystack: string;
  readonly breadcrumb: string;
  readonly depth: number;
}

export interface ArchModelIndex {
  readonly isAcyclicForest: boolean;
  readonly nodes: ReadonlyMap<Fqn, ArchModelNodeIndex>;
  readonly outgoing: ReadonlyMap<Fqn, readonly AtomicRelation[]>;
  readonly incoming: ReadonlyMap<Fqn, readonly AtomicRelation[]>;
  readonly searchEntries: readonly PreparedSearchEntry[];
}

/**
 * Fast, locale-independent code-unit comparator (~30–50x faster than ICU `localeCompare`).
 */
export function compareCodeUnit(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function collectSafeAncestorsBottomUp(model: ArchModel, id: Fqn): Fqn[] {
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

function buildArchModelIndex(model: ArchModel): ArchModelIndex {
  const allIds = Object.keys(model.elements) as Fqn[];
  const childrenByParent = new Map<Fqn, Fqn[]>();
  const roots: Fqn[] = [];
  let isAcyclicForest = true;

  for (const id of allIds) {
    const el = model.elements[id]!;
    const p = el.parentId;
    if (p === null) {
      roots.push(id);
    } else if (model.elements[p] !== undefined) {
      let list = childrenByParent.get(p);
      if (!list) {
        list = [];
        childrenByParent.set(p, list);
      }
      list.push(id);
    } else {
      // Dangling parentId outside model.elements: fall back to parentId walk
      isAcyclicForest = false;
    }
  }

  const nodes = new Map<Fqn, ArchModelNodeIndex>();
  if (isAcyclicForest) {
    let timer = 0;
    const pathStack: Fqn[] = [];
    const seen = new Set<Fqn>();

    interface Frame {
      readonly id: Fqn;
      readonly exiting: boolean;
      tin?: number;
      ancTopDown?: readonly Fqn[];
      ancBottomUp?: readonly Fqn[];
      depth?: number;
    }

    for (const rootId of roots) {
      if (seen.has(rootId)) continue;
      const stack: Frame[] = [{ id: rootId, exiting: false }];
      while (stack.length > 0) {
        const frame = stack.pop()!;
        if (frame.exiting) {
          pathStack.pop();
          nodes.set(frame.id, {
            tin: frame.tin!,
            tout: timer,
            depth: frame.depth!,
            ancestorsBottomUp: frame.ancBottomUp!,
            ancestorsTopDown: frame.ancTopDown!,
          });
          continue;
        }
        if (seen.has(frame.id)) {
          isAcyclicForest = false;
          break;
        }
        seen.add(frame.id);
        timer += 1;
        const ancTopDown = pathStack.slice();
        const ancBottomUp = ancTopDown.slice().reverse();
        const depth = ancTopDown.length;

        pathStack.push(frame.id);
        stack.push({
          id: frame.id,
          exiting: true,
          tin: timer,
          ancTopDown,
          ancBottomUp,
          depth,
        });

        const children = childrenByParent.get(frame.id);
        if (children) {
          for (let i = children.length - 1; i >= 0; i--) {
            stack.push({ id: children[i]!, exiting: false });
          }
        }
      }
      if (!isAcyclicForest) break;
    }

    // Detached parent cycles have no root with parentId === null
    if (nodes.size !== allIds.length) {
      isAcyclicForest = false;
    }
  }

  // Pre-index atomic relation adjacency once per immutable ArchModel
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

  // Pre-index search entries (shallowest first, lexicographical tie-break)
  const searchEntries: PreparedSearchEntry[] = new Array(allIds.length);
  for (let i = 0; i < allIds.length; i++) {
    const id = allIds[i]!;
    const el = model.elements[id]!;
    const indexed = isAcyclicForest ? nodes.get(id) : undefined;
    const ancTopDown = indexed
      ? indexed.ancestorsTopDown
      : collectSafeAncestorsBottomUp(model, id).reverse();
    const depth = ancTopDown.length;

    let breadcrumb = "Root";
    if (depth > 0) {
      const parts: string[] = new Array(depth);
      for (let j = 0; j < depth; j++) {
        const ancId = ancTopDown[j]!;
        parts[j] = model.elements[ancId]?.title ?? ancId;
      }
      breadcrumb = parts.join(" / ");
    }

    const idLower = el.id.toLowerCase();
    const titleLower = el.title.toLowerCase();
    searchEntries[i] = {
      element: el,
      idLower,
      titleLower,
      techLower: (el.technology ?? "").toLowerCase(),
      kindLower: el.kind.toLowerCase(),
      tagsLower: el.tags.length > 0 ? el.tags.join(" ").toLowerCase() : "",
      haystack: `${titleLower} ${idLower}`,
      breadcrumb,
      depth,
    };
  }

  searchEntries.sort(
    (a, b) => a.depth - b.depth || compareCodeUnit(a.element.id, b.element.id),
  );

  return {
    isAcyclicForest,
    nodes,
    outgoing,
    incoming,
    searchEntries,
  };
}

const MODEL_INDEX_CACHE = new WeakMap<ArchModel, ArchModelIndex>();

/**
 * Returns a cached immutable topology, adjacency, and search index for `model`.
 */
export function getArchModelIndex(model: ArchModel): ArchModelIndex {
  let idx = MODEL_INDEX_CACHE.get(model);
  if (!idx) {
    idx = buildArchModelIndex(model);
    MODEL_INDEX_CACHE.set(model, idx);
  }
  return idx;
}
