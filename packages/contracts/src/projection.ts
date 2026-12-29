import type { AtomicRelation, ElementSpec, Fqn, LineStyle } from "./model.ts";

export type LayoutDirection = "RIGHT" | "DOWN";

export interface UnfurlState {
  readonly expandedIds: ReadonlySet<Fqn>;
  readonly rootScope: Fqn | null;
  readonly spotlightId: Fqn | null;
  readonly direction: LayoutDirection;
}

export type FrontierNodeMode = "leaf" | "collapsed" | "container";

export interface FrontierNode {
  readonly id: Fqn;
  readonly parentId: Fqn | null;
  readonly childIds: readonly Fqn[];
  readonly mode: FrontierNodeMode;
  readonly depth: number;
  readonly hiddenDescendantCount: number;
  readonly internalRelationCount: number;
  readonly isSpotlighted: boolean;
  readonly element: ElementSpec;
}

export interface ProjectedEdge {
  readonly id: string;
  readonly source: Fqn;
  readonly target: Fqn;
  readonly primaryLabel: string;
  readonly technology: string | null;
  readonly line: LineStyle;
  readonly count: number;
  readonly atomicRelations: readonly AtomicRelation[];
  readonly isSpotlighted: boolean;
}

export interface BoundarySelfRelation {
  readonly relation: AtomicRelation;
  readonly containerId: Fqn;
  readonly descendantId: Fqn;
}

export interface FrontierGraph {
  readonly direction: LayoutDirection;
  readonly rootScope: Fqn | null;
  readonly rootIds: readonly Fqn[];
  readonly nodes: Readonly<Record<Fqn, FrontierNode>>;
  readonly orderedNodeIds: readonly Fqn[];
  readonly edges: readonly ProjectedEdge[];
  readonly boundarySelfRelations: readonly BoundarySelfRelation[];
  readonly visibleAnchor: ReadonlyMap<Fqn, Fqn>;
}

export interface TransitionLineage {
  readonly enteredFrom: ReadonlyMap<Fqn, Fqn>;
  readonly exitedInto: ReadonlyMap<Fqn, Fqn>;
  readonly edgeSplitFrom: ReadonlyMap<string, string>;
  readonly edgeMergedInto: ReadonlyMap<string, string>;
}
