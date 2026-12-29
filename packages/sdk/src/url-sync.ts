import {
  asFqn,
  type BlastDirection,
  type Fqn,
  type LayoutDirection,
  type TraceSpec,
  type UnfurlState,
} from "@unfurl/contracts";

export const MAX_HASH_CHARS = 2048;

function parseTraceParam(raw: string | null): TraceSpec | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;

  if (trimmed.startsWith("blast:")) {
    const rest = trimmed.slice("blast:".length);
    const firstColon = rest.indexOf(":");
    const secondColon = firstColon >= 0 ? rest.indexOf(":", firstColon + 1) : -1;
    if (firstColon > 0 && secondColon > firstColon + 1) {
      const dirRaw = rest.slice(0, firstColon);
      const hopsRaw = rest.slice(firstColon + 1, secondColon);
      const nodeRaw = rest.slice(secondColon + 1).trim();
      const direction: BlastDirection | null =
        dirRaw === "upstream" || dirRaw === "downstream" || dirRaw === "both"
          ? dirRaw
          : null;
      const hops = Number.parseInt(hopsRaw, 10);
      if (direction && Number.isFinite(hops) && hops >= 1 && nodeRaw.length > 0) {
        return {
          kind: "blast-radius",
          nodeId: asFqn(nodeRaw),
          direction,
          maxHops: Math.min(8, Math.max(1, hops)),
        };
      }
    }
    return null;
  }

  if (trimmed.startsWith("path:")) {
    const rest = trimmed.slice("path:".length);
    const sepIdx = rest.indexOf("~");
    if (sepIdx > 0 && sepIdx < rest.length - 1) {
      const fromRaw = rest.slice(0, sepIdx).trim();
      const toRaw = rest.slice(sepIdx + 1).trim();
      if (fromRaw.length > 0 && toRaw.length > 0) {
        return {
          kind: "path",
          fromId: asFqn(fromRaw),
          toId: asFqn(toRaw),
        };
      }
    }
    return null;
  }

  if (trimmed.startsWith("spot:")) {
    const nodeRaw = trimmed.slice("spot:".length).trim();
    if (nodeRaw.length > 0) {
      return { kind: "spotlight", nodeId: asFqn(nodeRaw) };
    }
  }
  return null;
}

function serializeTraceParam(trace: TraceSpec | null | undefined): string | null {
  if (!trace) return null;
  if (trace.kind === "blast-radius") {
    return `blast:${trace.direction}:${trace.maxHops}:${trace.nodeId}`;
  }
  if (trace.kind === "path") {
    return `path:${trace.fromId}~${trace.toId}`;
  }
  return null;
}

export function parseHashToUnfurlState(hash: string): UnfurlState {
  const cleaned = hash.startsWith("#") ? hash.slice(1) : hash;
  const params = new URLSearchParams(cleaned);

  const expParam = params.get("exp");
  const expandedIds = new Set<Fqn>();
  if (expParam && expParam.trim().length > 0) {
    for (const seg of expParam.split(",")) {
      const trimmed = seg.trim();
      if (trimmed.length > 0) {
        expandedIds.add(asFqn(trimmed));
      }
    }
  }

  const rootParam = params.get("root")?.trim() ?? "";
  const spotParam = params.get("spot")?.trim() ?? "";
  const trace = parseTraceParam(params.get("trace"));
  const dirParam = params.get("dir");
  const direction: LayoutDirection = dirParam === "DOWN" ? "DOWN" : "RIGHT";
  const diffOnlyChanges = params.get("diffonly") === "1";

  const spotlightId =
    trace?.kind === "spotlight"
      ? trace.nodeId
      : spotParam.length > 0
        ? asFqn(spotParam)
        : null;

  return {
    expandedIds,
    rootScope: rootParam.length > 0 ? asFqn(rootParam) : null,
    spotlightId,
    trace: trace ?? (spotlightId ? { kind: "spotlight", nodeId: spotlightId } : null),
    diffOnlyChanges,
    direction,
  };
}

function buildHashWithExpanded(
  state: UnfurlState,
  expandedList: readonly Fqn[],
): string {
  const params = new URLSearchParams();
  if (state.rootScope) {
    params.set("root", state.rootScope);
  }
  if (expandedList.length > 0) {
    params.set("exp", expandedList.join(","));
  }
  const serializedTrace = serializeTraceParam(state.trace);
  if (serializedTrace) {
    params.set("trace", serializedTrace);
  } else if (state.spotlightId) {
    params.set("spot", state.spotlightId);
  }
  if (state.diffOnlyChanges) {
    params.set("diffonly", "1");
  }
  if (state.direction !== "RIGHT") {
    params.set("dir", state.direction);
  }
  const str = params.toString();
  return str.length > 0 ? `#${str}` : "";
}

export function serializeUnfurlStateToHash(state: UnfurlState): string {
  const sortedExpanded = [...state.expandedIds].sort();
  const full = buildHashWithExpanded(state, sortedExpanded);
  if (full.length <= MAX_HASH_CHARS || sortedExpanded.length === 0) {
    return full;
  }

  const shallowFirst = [...state.expandedIds].sort((a, b) => {
    const depthDiff = a.split(".").length - b.split(".").length;
    return depthDiff !== 0 ? depthDiff : a.localeCompare(b);
  });

  let lo = 0;
  let hi = shallowFirst.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const candidate = buildHashWithExpanded(state, shallowFirst.slice(0, mid));
    if (candidate.length <= MAX_HASH_CHARS) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return buildHashWithExpanded(state, shallowFirst.slice(0, lo));
}
