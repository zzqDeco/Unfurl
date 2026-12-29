import {
  asFqn,
  type Fqn,
  type LayoutDirection,
  type UnfurlState,
} from "@unfurl/contracts";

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
  const dirParam = params.get("dir");
  const direction: LayoutDirection = dirParam === "DOWN" ? "DOWN" : "RIGHT";

  return {
    expandedIds,
    rootScope: rootParam.length > 0 ? asFqn(rootParam) : null,
    spotlightId: spotParam.length > 0 ? asFqn(spotParam) : null,
    direction,
  };
}

export const MAX_HASH_CHARS = 2048;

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
  if (state.spotlightId) {
    params.set("spot", state.spotlightId);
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

  // Pack shallowest containers first so deep monolith expansions stay shareable within MAX_HASH_CHARS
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
