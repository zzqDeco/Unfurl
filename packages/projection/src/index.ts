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
  projectFrontier,
} from "./projector.ts";
