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

export function serializeUnfurlStateToHash(state: UnfurlState): string {
  const params = new URLSearchParams();
  if (state.rootScope) {
    params.set("root", state.rootScope);
  }
  if (state.expandedIds.size > 0) {
    params.set("exp", [...state.expandedIds].sort().join(","));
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
