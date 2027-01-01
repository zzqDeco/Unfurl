import type { Point, Rect } from "./layout.ts";
import type { Fqn } from "./model.ts";
import type {
  DiffStatus,
  FrontierNode,
  FrontierNodeMode,
  ProjectedEdge,
  TraceRole,
} from "./projection.ts";

export type LodTier = 0 | 1 | 2;

export interface CameraState {
  readonly panX: number;
  readonly panY: number;
  readonly zoom: number;
}

export type NodeActionKind = "unfurl" | "refurl" | "enter-scope";

export interface DisplayNodeAction {
  readonly kind: NodeActionKind;
  readonly nodeId: Fqn;
  readonly rect: Rect;
}

export interface DisplayNodeItem {
  readonly id: Fqn;
  readonly parentId: Fqn | null;
  readonly mode: FrontierNodeMode;
  readonly depth: number;
  readonly rect: Rect;
  readonly headerHeight: number;
  readonly opacity: number;
  readonly morphProgress: number;
  readonly isSpotlighted: boolean;
  readonly isHovered: boolean;
  readonly isSelected: boolean;
  readonly isExiting: boolean;
  readonly frontier: FrontierNode;
  readonly actions: readonly DisplayNodeAction[];
}

export type EdgeLabelMode = "full" | "compact" | "hidden";

export interface DisplayEdgeItem {
  readonly id: string;
  readonly source: Fqn;
  readonly target: Fqn;
  readonly points: readonly Point[];
  readonly labelAnchor: Point;
  readonly labelMode?: EdgeLabelMode;
  readonly labelText?: string;
  readonly labelBox?: Rect | null;
  readonly opacity: number;
  readonly isSpotlighted: boolean;
  readonly isHovered: boolean;
  readonly isSelected: boolean;
  readonly isExiting: boolean;
  readonly edge: ProjectedEdge;
}

export interface DisplayBoundaryLink {
  readonly id: string;
  readonly containerId: Fqn;
  readonly descendantId: Fqn;
  readonly direction: "down" | "up";
  readonly points: readonly Point[];
  readonly label: string;
  readonly count: number;
  readonly isDockedStub: boolean;
  readonly opacity: number;
  readonly isSpotlighted: boolean;
  readonly isHighlighted: boolean;
}

export interface DisplayMinimapNode {
  readonly id: Fqn;
  readonly mode: FrontierNodeMode;
  readonly rect: Rect;
  readonly color: string;
  readonly isSelected: boolean;
  readonly isSpotlighted: boolean;
  readonly traceRole?: TraceRole;
  readonly diffStatus?: DiffStatus;
}

export interface DisplayList {
  readonly camera: CameraState;
  readonly lod: LodTier;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly nodes: readonly DisplayNodeItem[];
  readonly edges: readonly DisplayEdgeItem[];
  readonly boundaryLinks?: readonly DisplayBoundaryLink[];
  readonly worldBounds?: Rect;
  readonly minimapNodes?: readonly DisplayMinimapNode[];
}

export type HitTarget =
  | { readonly type: "node-action"; readonly action: NodeActionKind; readonly nodeId: Fqn }
  | { readonly type: "node"; readonly nodeId: Fqn }
  | { readonly type: "edge"; readonly edgeId: string }
  | { readonly type: "container"; readonly nodeId: Fqn };
