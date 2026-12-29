export {
  collectDescendantIds,
  findLowestCommonAncestor,
  getStrictAncestors,
  isStrictAncestor,
  searchArchElements,
  type ElementSearchResult,
} from "./hierarchy.ts";

export {
  computeEdgeUnfurlExpansion,
  computeRevealNodeExpansion,
  computeSubtreeExpansion,
  diffFrontierLineage,
  MAX_EDGE_UNFURL_CONTAINERS,
  projectFrontier,
} from "./projector.ts";

export {
  computeAtomicTrace,
  computePathUnfurlExpansion,
  type AtomicTraceResult,
} from "./trace.ts";

export { computeArchDiff, type ArchDiffResult } from "./diff.ts";
