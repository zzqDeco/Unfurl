import type { Fqn } from "./model.ts";
import type {
  BoundarySelfRelation,
  FrontierNode,
  FrontierNodeMode,
  LayoutDirection,
  ProjectedEdge,
} from "./projection.ts";

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface LayoutNode {
  readonly id: Fqn;
  readonly parentId: Fqn | null;
  readonly mode: FrontierNodeMode;
  readonly depth: number;
  readonly worldRect: Rect;
  readonly localRect: Rect;
  readonly headerHeight: number;
  readonly frontier: FrontierNode;
}

export interface LayoutEdge {
  readonly id: string;
  readonly source: Fqn;
  readonly target: Fqn;
  readonly points: readonly Point[];
  readonly edge: ProjectedEdge;
}

export type FocalAnchorKind = "center" | "top-left";

export interface FocalAnchorRequest {
  readonly focalNodeId: Fqn;
  readonly anchorKind: FocalAnchorKind;
}

export interface LayoutScene {
  readonly direction: LayoutDirection;
  readonly bounds: Rect;
  readonly nodes: Readonly<Record<Fqn, LayoutNode>>;
  readonly orderedNodeIds: readonly Fqn[];
  readonly edges: readonly LayoutEdge[];
  readonly boundarySelfRelations?: readonly BoundarySelfRelation[];
}
