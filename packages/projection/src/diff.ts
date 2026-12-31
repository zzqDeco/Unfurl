import type {
  ArchDiffOverlay,
  ArchModel,
  AtomicRelation,
  DiffFieldChange,
  DiffStatus,
  ElementSpec,
  Fqn,
} from "@unfurl/contracts";
import { getElementDepth } from "./hierarchy.ts";
import { compareCodeUnit } from "./model-index.ts";

export interface ArchDiffResult {
  readonly mergedModel: ArchModel;
  readonly diff: ArchDiffOverlay;
}

function compareElements(
  base: ElementSpec,
  head: ElementSpec,
): DiffFieldChange[] {
  const changes: DiffFieldChange[] = [];
  const pushIfChanged = (
    field: string,
    before: string | null,
    after: string | null,
  ): void => {
    if (before !== after) {
      changes.push({ field, before, after });
    }
  };

  pushIfChanged("title", base.title, head.title);
  pushIfChanged("kind", base.kind, head.kind);
  pushIfChanged("technology", base.technology, head.technology);
  pushIfChanged("description", base.description, head.description);
  pushIfChanged("parentId", base.parentId, head.parentId);
  pushIfChanged("shape", base.style.shape, head.style.shape);
  pushIfChanged("color", base.style.color, head.style.color);
  pushIfChanged("border", base.style.border, head.style.border);

  const baseTags = [...base.tags].sort().join(", ") || null;
  const headTags = [...head.tags].sort().join(", ") || null;
  pushIfChanged("tags", baseTags, headTags);

  return changes;
}

function relationSemanticKey(rel: AtomicRelation): string {
  return `${rel.source}\0${rel.target}\0${rel.kind ?? ""}\0${rel.title.trim()}`;
}

/**
 * Computes a semantic structural & relationship diff between `base` and `head`,
 * synthesizing removed ghost elements and dashed ghost relations back into `mergedModel`
 * so the in-place unfurling canvas can render additions, removals, and modifications together.
 */
export function computeArchDiff(
  base: ArchModel,
  head: ArchModel,
): ArchDiffResult {
  const nodeStatus: Record<Fqn, DiffStatus> = {};
  const nodeFieldChanges: Record<Fqn, readonly DiffFieldChange[]> = {};
  const relationStatus: Record<string, DiffStatus> = {};

  const mergedElements: Record<Fqn, ElementSpec> = {};
  const childLists = new Map<Fqn, Fqn[]>();
  const rootIds: Fqn[] = [...head.rootIds];
  const rootSet = new Set<Fqn>(rootIds);

  let addedCount = 0;
  let removedCount = 0;
  let modifiedCount = 0;

  // 1. Copy head elements & compare against base
  for (const [idStr, headEl] of Object.entries(head.elements)) {
    const id = idStr as Fqn;
    const baseEl = base.elements[id];
    childLists.set(id, [...headEl.childIds]);
    mergedElements[id] = headEl;

    if (!baseEl) {
      nodeStatus[id] = "added";
      addedCount += 1;
    } else {
      const changes = compareElements(baseEl, headEl);
      if (changes.length > 0) {
        nodeStatus[id] = "modified";
        nodeFieldChanges[id] = changes;
        modifiedCount += 1;
      } else {
        nodeStatus[id] = "unchanged";
      }
    }
  }

  // 2. Synthesize removed ghost elements from base (shallowest first so parent lists exist)
  const removedIds = (Object.keys(base.elements) as Fqn[])
    .filter((id) => !head.elements[id])
    .sort((a, b) => {
      const da = getElementDepth(base, a);
      const db = getElementDepth(base, b);
      return da !== db ? da - db : compareCodeUnit(a, b);
    });

  for (const id of removedIds) {
    const baseEl = base.elements[id]!;
    nodeStatus[id] = "removed";
    removedCount += 1;

    const parentId =
      baseEl.parentId && (mergedElements[baseEl.parentId] || base.elements[baseEl.parentId])
        ? baseEl.parentId
        : null;

    childLists.set(id, []);
    mergedElements[id] = {
      ...baseEl,
      parentId,
      childIds: [],
    };

    if (parentId === null) {
      if (!rootSet.has(id)) {
        rootIds.push(id);
        rootSet.add(id);
      }
    } else {
      const list = childLists.get(parentId);
      if (list && !list.includes(id)) {
        list.push(id);
      }
    }
  }

  // Finalize updated childIds on all merged elements
  for (const [id, children] of childLists) {
    const el = mergedElements[id];
    if (el) {
      mergedElements[id] = { ...el, childIds: children };
    }
  }

  // 3. Semantic multiset matching on relations
  const baseRelBuckets = new Map<string, AtomicRelation[]>();
  for (const rel of base.relations) {
    const key = relationSemanticKey(rel);
    let list = baseRelBuckets.get(key);
    if (!list) {
      list = [];
      baseRelBuckets.set(key, list);
    }
    list.push(rel);
  }

  const mergedRelations: AtomicRelation[] = [];
  const changedEndpoints = new Set<Fqn>();

  for (const headRel of head.relations) {
    const key = relationSemanticKey(headRel);
    const bucket = baseRelBuckets.get(key);
    const matchedBase = bucket && bucket.length > 0 ? bucket.shift()! : null;
    mergedRelations.push(headRel);

    if (!matchedBase) {
      relationStatus[headRel.id] = "added";
      addedCount += 1;
      changedEndpoints.add(headRel.source);
      changedEndpoints.add(headRel.target);
    } else if (
      matchedBase.technology !== headRel.technology ||
      matchedBase.line !== headRel.line
    ) {
      relationStatus[headRel.id] = "modified";
      modifiedCount += 1;
      changedEndpoints.add(headRel.source);
      changedEndpoints.add(headRel.target);
    } else {
      relationStatus[headRel.id] = "unchanged";
    }
  }

  // Synthesize unmatched base relations as dashed ghost edges
  let removedRelSeq = 0;
  for (const leftover of baseRelBuckets.values()) {
    for (const removedRel of leftover) {
      if (!mergedElements[removedRel.source] || !mergedElements[removedRel.target]) {
        continue;
      }
      const ghostId = `diff_removed_${removedRelSeq++}_${removedRel.id}`;
      mergedRelations.push({
        ...removedRel,
        id: ghostId,
        line: "dashed",
      });
      relationStatus[ghostId] = "removed";
      removedCount += 1;
      changedEndpoints.add(removedRel.source);
      changedEndpoints.add(removedRel.target);
    }
  }

  const mergedModel: ArchModel = {
    version: 1,
    elements: mergedElements,
    rootIds,
    relations: mergedRelations,
    presets: head.presets,
  };

  // Ordered list of changed nodes for keyboard N / Shift+N navigation
  const changedSet = new Set<Fqn>();
  for (const [idStr, status] of Object.entries(nodeStatus)) {
    if (status !== "unchanged") {
      changedSet.add(idStr as Fqn);
    }
  }
  for (const ep of changedEndpoints) {
    if (mergedElements[ep]) {
      changedSet.add(ep);
    }
  }

  const changedNodeIds = [...changedSet].sort((a, b) => {
    const da = getElementDepth(mergedModel, a);
    const db = getElementDepth(mergedModel, b);
    return da !== db ? da - db : compareCodeUnit(a, b);
  });

  return {
    mergedModel,
    diff: {
      nodeStatus,
      nodeFieldChanges,
      relationStatus,
      changedNodeIds,
      summary: {
        added: addedCount,
        removed: removedCount,
        modified: modifiedCount,
      },
    },
  };
}
