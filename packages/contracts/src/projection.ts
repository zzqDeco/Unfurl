import type { AtomicRelation, ElementSpec, Fqn, LineStyle } from "./model.ts";

export type LayoutDirection = "RIGHT" | "DOWN";

export type BlastDirection = "upstream" | "downstream" | "both";

export type TraceSpec =
  | { readonly kind: "spotlight"; readonly nodeId: Fqn }
  | {
      readonly kind: "blast-radius";
      readonly nodeId: Fqn;
      readonly direction: BlastDirection;
      readonly maxHops: number;
    }
  | {
      readonly kind: "path";
      readonly fromId: Fqn;
      readonly toId: Fqn;
    };

export type TraceRole =
  | "none"
  | "origin"
  | "target"
  | "upstream"
  | "downstream"
  | "bidirectional"
  | "on-path";

export type DiffStatus = "unchanged" | "added" | "removed" | "modified";

export interface DiffFieldChange {
  readonly field: string;
  readonly before: string | null;
  readonly after: string | null;
}

export interface DiffRollupCounts {
  readonly added: number;
  readonly removed: number;
  readonly modified: number;
}

export interface ArchDiffOverlay {
  readonly nodeStatus: Readonly<Record<Fqn, DiffStatus>>;
  readonly nodeFieldChanges: Readonly<Record<Fqn, readonly DiffFieldChange[]>>;
  readonly relationStatus: Readonly<Record<string, DiffStatus>>;
  readonly changedNodeIds: readonly Fqn[];
  readonly summary: DiffRollupCounts;
}

export interface UnfurlState {
  readonly expandedIds: ReadonlySet<Fqn>;
  readonly rootScope: Fqn | null;
  readonly spotlightId: Fqn | null;
  readonly trace?: TraceSpec | null;
  readonly diffOnlyChanges?: boolean;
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
  readonly traceRole?: TraceRole;
  readonly hopDistance?: number | null;
  readonly diffStatus?: DiffStatus;
  readonly diffCounts?: DiffRollupCounts | null;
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
  readonly traceRole?: TraceRole;
  readonly diffStatus?: DiffStatus;
  readonly diffCounts?: DiffRollupCounts | null;
}

export interface BoundarySelfRelation {
  readonly relation: AtomicRelation;
  readonly containerId: Fqn;
  readonly descendantId: Fqn;
  /** `"down"` = container -> descendant, `"up"` = descendant -> container */
  readonly direction?: "down" | "up";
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
