import {
  asFqn,
  type ArchModel,
  type AtomicRelation,
  type BorderStyle,
  type ElementLink,
  type ElementShape,
  type ElementSpec,
  type Fqn,
  type LineStyle,
  type PresetBookmark,
  type SourceLocation,
} from "@unfurl/contracts";

export interface LikeC4LocationLike {
  readonly uri?: string;
  readonly range?: {
    readonly start?: {
      readonly line?: number;
      readonly character?: number;
    };
  };
}

export type LikeC4LocateFn = (
  target: { readonly element: string } | { readonly relation: string },
) => LikeC4LocationLike | null | undefined;

interface LikeC4ElementLike {
  readonly id: string;
  readonly kind: string;
  readonly name?: string;
  readonly title?: string;
  readonly technology?: string | null;
  readonly description?: unknown;
  readonly tags?: Iterable<string>;
  readonly links?: ReadonlyArray<{ readonly title?: string | null; readonly url: string }>;
  readonly parent?: { readonly id: string } | null;
  readonly children: () => Iterable<{ readonly id: string }>;
  readonly shape?: string;
  readonly color?: string;
  readonly style?: {
    readonly shape?: string;
    readonly color?: string;
    readonly border?: string;
  };
}

interface LikeC4RelationLike {
  readonly id: string;
  readonly source: { readonly id: string };
  readonly target: { readonly id: string };
  readonly title?: string | null;
  readonly technology?: string | null;
  readonly kind?: string | null;
  readonly line?: string | null;
  readonly $relationship?: {
    readonly line?: string | null;
  };
}

interface LikeC4ViewLike {
  readonly id: string;
  readonly title?: string | null;
  readonly isElementView?: () => boolean;
  readonly viewOf?: { readonly id: string } | null;
  readonly nodes?: () => Iterable<{ readonly id: string }>;
  readonly $view?: { readonly _type?: string; readonly viewOf?: string };
}

export interface LikeC4ComputedModelLike {
  readonly elements: () => Iterable<LikeC4ElementLike>;
  readonly relationships: () => Iterable<LikeC4RelationLike>;
  readonly views: () => Iterable<LikeC4ViewLike>;
}

function extractText(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (typeof record["txt"] === "string") {
      const trimmed = record["txt"].trim();
      return trimmed.length > 0 ? trimmed : null;
    }
    if (typeof record["md"] === "string") {
      const trimmed = record["md"].trim();
      return trimmed.length > 0 ? trimmed : null;
    }
  }
  return null;
}

function normalizeShape(raw: string | undefined): ElementShape {
  switch (raw) {
    case "cylinder":
      return "cylinder";
    case "storage":
      return "storage";
    case "queue":
      return "queue";
    case "bucket":
      return "bucket";
    case "document":
      return "document";
    case "person":
    case "actor":
      return "person";
    case "browser":
      return "browser";
    case "mobile":
      return "mobile";
    default:
      return "rectangle";
  }
}

function normalizeLine(raw: string | null | undefined): LineStyle {
  if (raw === "dashed" || raw === "dotted") {
    return raw;
  }
  return "solid";
}

function normalizeBorder(raw: string | null | undefined): BorderStyle {
  if (raw === "dashed" || raw === "dotted" || raw === "none") {
    return raw;
  }
  return "solid";
}

export const MAX_PRESET_EXPANDED_CONTAINERS = 120;

function getStrictAncestorsFromMap(
  elements: Readonly<Record<Fqn, ElementSpec>>,
  id: Fqn,
): Fqn[] {
  const out: Fqn[] = [];
  let cursor = elements[id]?.parentId ?? null;
  let hops = 0;
  let visited: Set<Fqn> | null = null;
  while (cursor !== null) {
    if (hops >= 64) {
      visited ??= new Set<Fqn>([id, ...out]);
      if (visited.has(cursor) || hops >= 1024) {
        break;
      }
      visited.add(cursor);
    }
    out.push(cursor);
    cursor = elements[cursor]?.parentId ?? null;
    hops += 1;
  }
  return out;
}

function toSourceLocation(
  raw: LikeC4LocationLike | null | undefined,
  uriToPath?: (uri: string) => string,
): SourceLocation | undefined {
  if (!raw?.uri) return undefined;
  const lineZero = raw.range?.start?.line;
  if (typeof lineZero !== "number" || !Number.isFinite(lineZero)) {
    return undefined;
  }
  const file = uriToPath ? uriToPath(raw.uri) : raw.uri;
  const colZero = raw.range?.start?.character;
  return {
    file,
    line: lineZero + 1,
    ...(typeof colZero === "number" && Number.isFinite(colZero)
      ? { column: colZero + 1 }
      : {}),
  };
}

export function normalizeLikeC4Model(
  model: LikeC4ComputedModelLike,
  locate?: LikeC4LocateFn,
  uriToPath?: (uri: string) => string,
): ArchModel {
  const elements: Record<Fqn, ElementSpec> = {};
  const rootIds: Fqn[] = [];

  for (const el of model.elements()) {
    const id = asFqn(el.id);
    const parentId = el.parent ? asFqn(el.parent.id) : null;
    const childIds = [...el.children()].map((c) => asFqn(c.id));
    const links: ElementLink[] = (el.links ?? []).map((l) => ({
      title: l.title ?? null,
      url: l.url,
    }));
    const rawShape = el.shape ?? el.style?.shape;
    const rawColor = el.color ?? el.style?.color ?? "primary";
    const rawBorder = el.style?.border;
    let sourceLocation: SourceLocation | undefined;
    if (locate) {
      try {
        sourceLocation = toSourceLocation(locate({ element: el.id }), uriToPath);
      } catch {
        sourceLocation = undefined;
      }
    }

    elements[id] = {
      id,
      parentId,
      childIds,
      kind: el.kind,
      title: el.title && el.title.length > 0 ? el.title : (el.name ?? el.id),
      technology: el.technology ?? null,
      description: extractText(el.description),
      tags: el.tags ? [...el.tags] : [],
      links,
      style: {
        shape: normalizeShape(rawShape),
        color: rawColor,
        border: normalizeBorder(rawBorder),
      },
      ...(sourceLocation ? { sourceLocation } : {}),
    };
    if (parentId === null) {
      rootIds.push(id);
    }
  }

  const relations: AtomicRelation[] = [];
  for (const rel of model.relationships()) {
    const source = asFqn(rel.source.id);
    const target = asFqn(rel.target.id);
    if (!elements[source] || !elements[target]) {
      continue;
    }
    const explicitLine =
      rel.$relationship?.line ?? (rel.kind ? rel.line : null);
    let sourceLocation: SourceLocation | undefined;
    if (locate) {
      try {
        sourceLocation = toSourceLocation(
          locate({ relation: rel.id }),
          uriToPath,
        );
      } catch {
        sourceLocation = undefined;
      }
    }
    relations.push({
      id: rel.id,
      source,
      target,
      title: rel.title ?? "",
      technology: rel.technology ?? null,
      kind: rel.kind ?? null,
      line: normalizeLine(explicitLine),
      ...(sourceLocation ? { sourceLocation } : {}),
    });
  }

  const presets: PresetBookmark[] = [];
  for (const view of model.views()) {
    const isElement =
      typeof view.isElementView === "function"
        ? view.isElementView()
        : view.$view?._type === "element" || view.$view?._type === undefined;
    if (!isElement) {
      continue;
    }
    const expanded = new Set<Fqn>();
    if (typeof view.nodes === "function") {
      for (const node of view.nodes()) {
        const nodeId = asFqn(node.id);
        if (!elements[nodeId]) {
          continue;
        }
        for (const anc of getStrictAncestorsFromMap(elements, nodeId)) {
          expanded.add(anc);
        }
      }
    }
    const viewOfRaw = view.viewOf?.id ?? view.$view?.viewOf ?? null;
    if (viewOfRaw) {
      const viewOfFqn = asFqn(viewOfRaw);
      const viewOfEl = elements[viewOfFqn];
      if (viewOfEl) {
        if (viewOfEl.childIds.length > 0) {
          expanded.add(viewOfFqn);
        }
        for (const anc of getStrictAncestorsFromMap(elements, viewOfFqn)) {
          expanded.add(anc);
        }
      }
    }
    const orderedExpanded = [...expanded];
    if (orderedExpanded.length > MAX_PRESET_EXPANDED_CONTAINERS) {
      orderedExpanded.sort((a, b) => {
        const depthDiff =
          getStrictAncestorsFromMap(elements, a).length -
          getStrictAncestorsFromMap(elements, b).length;
        return depthDiff !== 0 ? depthDiff : a.localeCompare(b);
      });
      orderedExpanded.length = MAX_PRESET_EXPANDED_CONTAINERS;
    }
    orderedExpanded.sort();

    presets.push({
      id: view.id,
      title: view.title && view.title.length > 0 ? view.title : view.id,
      expandedIds: orderedExpanded,
      rootScope: null,
    });
  }

  return {
    version: 1,
    elements,
    rootIds,
    relations,
    presets,
  };
}
