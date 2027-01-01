import type {
  BoundarySelfRelation,
  CameraState,
  DisplayEdgeItem,
  DisplayList,
  DisplayMinimapNode,
  DisplayNodeAction,
  DisplayNodeItem,
  Fqn,
  LayoutNode,
  LayoutScene,
  LodTier,
  Point,
  ProjectedEdge,
  Rect,
  TransitionLineage,
} from "@unfurl/contracts";
import RBush, { type BBox } from "rbush";
import {
  computeBoundaryLinks,
  type BoundaryLinkNodeInput,
} from "./boundary-links.ts";
import { UNFURL_SPRINGS } from "./design-tokens.ts";
import {
  buildLabelObstacleTree,
  generateEdgeLabelCandidates,
  layoutEdgeLabels,
  resolveActiveEdgeLabel,
  type LabelLayoutEdgeInput,
  type LabelObstacleNode,
  type ResolvedEdgeLabel,
} from "./edge-label-layout.ts";
import {
  SpatialHitMap,
  type HitEdgeInput,
  type HitNodeInput,
} from "./hit-map.ts";
import { resolveLodTier } from "./lod.ts";
import {
  computeEdgeLabelAnchor,
  DEFAULT_EDGE_SAMPLES,
  normalizeOrthogonalPolyline,
  resamplePolyline,
  simplifyCollinear,
} from "./polyline.ts";
import {
  createSpring,
  retargetSpring,
  snapSpring,
  stepSpring,
  type Spring1D,
} from "./spring.ts";

interface MutablePoint {
  x: number;
  y: number;
}

interface AnimatedNode {
  id: Fqn;
  x: Spring1D;
  y: Spring1D;
  w: Spring1D;
  h: Spring1D;
  opacity: Spring1D;
  morph: Spring1D; // 0 = card, 1 = container
  layoutNode: LayoutNode;
  isExiting: boolean;
}

interface AnimatedEdge {
  id: string;
  source: Fqn;
  target: Fqn;
  xs: Spring1D[];
  ys: Spring1D[];
  sampleScratch: MutablePoint[];
  targetPoints: readonly Point[];
  targetCandidates: readonly Point[];
  targetLabelAnchor: Point;
  targetLabelBox: Rect | null;
  targetBounds: Rect;
  framePoints: readonly Point[];
  frameBounds: Rect;
  frameLabelAnchor: Point;
  isSettled: boolean;
  opacity: Spring1D;
  edge: ProjectedEdge;
  isExiting: boolean;
}

function compareCodeUnit(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function makeSampleScratch(
  xs: readonly Spring1D[],
  ys: readonly Spring1D[],
): MutablePoint[] {
  const out: MutablePoint[] = new Array(xs.length);
  for (let i = 0; i < xs.length; i++) {
    out[i] = { x: xs[i]!.pos, y: ys[i]!.pos };
  }
  return out;
}

function refreshMovingEdgeGeometry(anim: AnimatedEdge): void {
  const scratch = anim.sampleScratch;
  for (let i = 0; i < anim.xs.length; i++) {
    scratch[i]!.x = anim.xs[i]!.pos;
    scratch[i]!.y = anim.ys[i]!.pos;
  }
  const simplified = simplifyCollinear(scratch, 0.7);
  anim.framePoints = simplified;
  anim.frameBounds = computePointsBounds(simplified);
  anim.frameLabelAnchor = computeEdgeLabelAnchor(simplified);
}

function syncSettledEdgeGeometry(anim: AnimatedEdge): void {
  anim.framePoints = anim.targetPoints;
  anim.frameBounds = anim.targetBounds;
  anim.frameLabelAnchor = anim.targetLabelAnchor;
}

function computePointsBounds(pts: readonly Point[]): Rect {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!;
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  if (!Number.isFinite(minX)) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }
  return {
    x: minX,
    y: minY,
    width: maxX - minX + 1,
    height: maxY - minY + 1,
  };
}

const NODE_OMEGA = UNFURL_SPRINGS.nodeOmega;
const EDGE_OMEGA = UNFURL_SPRINGS.edgeOmega;
const CAMERA_OMEGA = UNFURL_SPRINGS.cameraOmega;

function buildNodeActions(
  node: LayoutNode,
  rect: Rect,
): DisplayNodeAction[] {
  const actions: DisplayNodeAction[] = [];
  if (node.mode === "collapsed") {
    actions.push({
      kind: "unfurl",
      nodeId: node.id,
      rect: {
        x: rect.x + rect.width - 52,
        y: rect.y + 8,
        width: 44,
        height: 22,
      },
    });
  } else if (node.mode === "container") {
    const btnY = rect.y + Math.max(4, (node.headerHeight - 22) / 2);
    actions.push({
      kind: "refurl",
      nodeId: node.id,
      rect: {
        x: rect.x + rect.width - 30,
        y: btnY,
        width: 22,
        height: 22,
      },
    });
    actions.push({
      kind: "enter-scope",
      nodeId: node.id,
      rect: {
        x: rect.x + rect.width - 58,
        y: btnY,
        width: 22,
        height: 22,
      },
    });
  }
  return actions;
}

function rectsIntersect(a: Rect, b: Rect): boolean {
  return (
    a.x <= b.x + b.width &&
    a.x + a.width >= b.x &&
    a.y <= b.y + b.height &&
    a.y + a.height >= b.y
  );
}

function rectsStrictlyOverlap(a: Rect, b: Rect): boolean {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  );
}

export interface InteractionOverlayState {
  readonly hoveredNodeId: Fqn | null;
  readonly hoveredEdgeId: string | null;
  readonly selectedNodeId: Fqn | null;
  readonly selectedEdgeId: string | null;
}

export class SceneAnimator {
  private readonly activeNodes = new Map<Fqn, AnimatedNode>();
  private readonly exitingNodes = new Map<Fqn, AnimatedNode>();
  private readonly activeEdges = new Map<string, AnimatedEdge>();
  private readonly exitingEdges = new Map<string, AnimatedEdge>();
  private readonly hitMap = new SpatialHitMap();

  private readonly camPanX = createSpring(0);
  private readonly camPanY = createSpring(0);
  private readonly camZoom = createSpring(1);
  private hasInitialized = false;
  private worldMoving = false;
  private hitMapDirty = true;

  // Pre-sorted node draw list (rebuilt only on transition / exit completion, never per pan frame)
  private orderedDrawNodes: AnimatedNode[] = [];
  private drawOrderDirty = true;

  // Settled resting label cache keyed by `${lod}\0${zoomVisible}` (decoupled from hover/selection)
  private settledObstacles: LabelObstacleNode[] = [];
  private settledObstacleTree: RBush<BBox> = new RBush<BBox>();
  private settledEdgeInputs: LabelLayoutEdgeInput[] = [];
  private readonly restingLabelCache = new Map<
    string,
    Map<string, ResolvedEdgeLabel>
  >();
  private labelLayoutCount = 0;
  private cachedWorldBounds: Rect = { x: 0, y: 0, width: 0, height: 0 };
  private boundarySelfRelations: readonly BoundarySelfRelation[] = [];

  constructor() {
    // Lazily rebuild world RBush on demand if pick() is invoked mid-animation while hitMapDirty
    this.hitMap.setBeforePick(() => {
      if (this.hitMapDirty) {
        this.rebuildWorldHitMap();
        this.hitMapDirty = false;
      }
    });
  }

  private isWorldAnimating(): boolean {
    return (
      this.worldMoving ||
      this.exitingNodes.size > 0 ||
      this.exitingEdges.size > 0
    );
  }

  getLabelLayoutCount(): number {
    return this.labelLayoutCount;
  }

  getWorldBounds(): Rect {
    return this.cachedWorldBounds;
  }

  getCamera(): CameraState {
    return {
      panX: this.camPanX.pos,
      panY: this.camPanY.pos,
      zoom: this.camZoom.pos,
    };
  }

  getTargetCamera(): CameraState {
    return {
      panX: this.camPanX.target,
      panY: this.camPanY.target,
      zoom: this.camZoom.target,
    };
  }

  setCameraImmediate(camera: CameraState): void {
    snapSpring(this.camPanX, camera.panX);
    snapSpring(this.camPanY, camera.panY);
    snapSpring(this.camZoom, camera.zoom);
  }

  animateCameraTo(camera: CameraState): void {
    retargetSpring(this.camPanX, camera.panX);
    retargetSpring(this.camPanY, camera.panY);
    retargetSpring(this.camZoom, camera.zoom);
  }

  getHitMap(): SpatialHitMap {
    return this.hitMap;
  }

  getNodeScreenRect(id: Fqn): Rect | null {
    const anim = this.activeNodes.get(id);
    if (!anim) return null;
    const z = this.camZoom.pos;
    return {
      x: anim.x.pos * z + this.camPanX.pos,
      y: anim.y.pos * z + this.camPanY.pos,
      width: anim.w.pos * z,
      height: anim.h.pos * z,
    };
  }

  getEdgeScreenMidpoint(edgeId: string): Point | null {
    const anim = this.activeEdges.get(edgeId);
    if (!anim || anim.xs.length === 0) return null;
    const anchor =
      anim.isSettled && anim.targetPoints.length >= 2
        ? anim.targetLabelAnchor
        : anim.frameLabelAnchor;
    return {
      x: anchor.x * this.camZoom.pos + this.camPanX.pos,
      y: anchor.y * this.camZoom.pos + this.camPanY.pos,
    };
  }

  transitionTo(
    nextScene: LayoutScene,
    lineage: TransitionLineage,
    nextCameraTarget?: CameraState,
  ): void {
    const isInitial = !this.hasInitialized;
    this.hasInitialized = true;
    this.hitMapDirty = true;
    this.drawOrderDirty = true;
    this.worldMoving = !isInitial;
    this.boundarySelfRelations = nextScene.boundarySelfRelations ?? [];

    // Snapshot previous node instantaneous rects before updating activeNodes
    const prevRects = new Map<Fqn, Rect>();
    for (const [id, anim] of this.activeNodes) {
      prevRects.set(id, {
        x: anim.x.pos,
        y: anim.y.pos,
        width: anim.w.pos,
        height: anim.h.pos,
      });
    }

    const prevEdgePts = new Map<string, Point[]>();
    for (const [id, anim] of this.activeEdges) {
      prevEdgePts.set(
        id,
        anim.xs.map((sx, idx) => ({ x: sx.pos, y: anim.ys[idx]!.pos })),
      );
    }

    const nextNodeSet = new Set<Fqn>(nextScene.orderedNodeIds);

    // Move departing nodes to exitingNodes
    for (const [id, anim] of this.activeNodes) {
      if (!nextNodeSet.has(id)) {
        const collapseTargetId = lineage.exitedInto.get(id);
        const targetRect = collapseTargetId
          ? nextScene.nodes[collapseTargetId]?.worldRect
          : undefined;
        if (targetRect) {
          retargetSpring(anim.x, targetRect.x + targetRect.width * 0.15);
          retargetSpring(anim.y, targetRect.y + targetRect.height * 0.15);
          retargetSpring(anim.w, targetRect.width * 0.7);
          retargetSpring(anim.h, targetRect.height * 0.7);
        }
        retargetSpring(anim.opacity, 0);
        anim.isExiting = true;
        this.exitingNodes.set(id, anim);
        this.activeNodes.delete(id);
      }
    }

    // Update or spawn active nodes
    for (const id of nextScene.orderedNodeIds) {
      const lNode = nextScene.nodes[id]!;
      const targetRect = lNode.worldRect;
      const targetMorph = lNode.mode === "container" ? 1 : 0;

      // Reclaim if previously exiting
      const reclaimed = this.exitingNodes.get(id);
      if (reclaimed) {
        this.exitingNodes.delete(id);
        reclaimed.isExiting = false;
        reclaimed.layoutNode = lNode;
        retargetSpring(reclaimed.x, targetRect.x);
        retargetSpring(reclaimed.y, targetRect.y);
        retargetSpring(reclaimed.w, targetRect.width);
        retargetSpring(reclaimed.h, targetRect.height);
        retargetSpring(reclaimed.opacity, 1);
        retargetSpring(reclaimed.morph, targetMorph);
        this.activeNodes.set(id, reclaimed);
        continue;
      }

      const existing = this.activeNodes.get(id);
      if (existing) {
        existing.layoutNode = lNode;
        retargetSpring(existing.x, targetRect.x);
        retargetSpring(existing.y, targetRect.y);
        retargetSpring(existing.w, targetRect.width);
        retargetSpring(existing.h, targetRect.height);
        retargetSpring(existing.opacity, 1);
        retargetSpring(existing.morph, targetMorph);
      } else if (isInitial) {
        this.activeNodes.set(id, {
          id,
          x: createSpring(targetRect.x),
          y: createSpring(targetRect.y),
          w: createSpring(targetRect.width),
          h: createSpring(targetRect.height),
          opacity: createSpring(1),
          morph: createSpring(targetMorph),
          layoutNode: lNode,
          isExiting: false,
        });
      } else {
        const spawnParentId = lineage.enteredFrom.get(id);
        const parentRect = spawnParentId ? prevRects.get(spawnParentId) : undefined;
        const startX = parentRect
          ? parentRect.x + parentRect.width / 2 - targetRect.width * 0.35
          : targetRect.x;
        const startY = parentRect
          ? parentRect.y + parentRect.height / 2 - targetRect.height * 0.35
          : targetRect.y;
        const startW = parentRect ? targetRect.width * 0.7 : targetRect.width;
        const startH = parentRect ? targetRect.height * 0.7 : targetRect.height;

        this.activeNodes.set(id, {
          id,
          x: createSpring(startX, targetRect.x),
          y: createSpring(startY, targetRect.y),
          w: createSpring(startW, targetRect.width),
          h: createSpring(startH, targetRect.height),
          opacity: createSpring(0, 1),
          morph: createSpring(targetMorph, targetMorph),
          layoutNode: lNode,
          isExiting: false,
        });
      }
    }

    // Normalize next edges once, precompute candidate label anchors once, and solve settled LOD-0 labels once
    const normalizedEntries: Array<{
      readonly edge: LayoutScene["edges"][number];
      readonly targetPoints: Point[];
      readonly targetCandidates: Point[];
    }> = [];
    for (let i = 0; i < nextScene.edges.length; i++) {
      const lEdge = nextScene.edges[i]!;
      const targetPoints = normalizeOrthogonalPolyline(lEdge.points);
      normalizedEntries.push({
        edge: lEdge,
        targetPoints,
        targetCandidates: generateEdgeLabelCandidates(targetPoints, true),
      });
    }

    const obstacleNodes: LabelObstacleNode[] = [];
    for (let i = 0; i < nextScene.orderedNodeIds.length; i++) {
      const n = nextScene.nodes[nextScene.orderedNodeIds[i]!];
      if (!n) continue;
      obstacleNodes.push({
        id: n.id,
        mode: n.mode,
        rect: n.worldRect,
        headerHeight: n.headerHeight,
        opacity: 1,
      });
    }
    const obstacleTree = buildLabelObstacleTree(obstacleNodes);
    const settledEdgeInputs: LabelLayoutEdgeInput[] = normalizedEntries.map(
      ({ edge, targetPoints, targetCandidates }) => ({
        id: edge.id,
        points: targetPoints,
        edge: edge.edge,
        opacity: 1,
        isSpotlighted: edge.edge.isSpotlighted,
        candidates: targetCandidates,
        alreadyNormalized: true,
      }),
    );

    this.settledObstacles = obstacleNodes;
    this.settledObstacleTree = obstacleTree;
    this.settledEdgeInputs = settledEdgeInputs;
    this.restingLabelCache.clear();

    const settledLabelMap = layoutEdgeLabels(
      obstacleNodes,
      settledEdgeInputs,
      0,
      1,
      obstacleTree,
    );
    this.labelLayoutCount += 1;
    this.restingLabelCache.set("0:1", settledLabelMap);

    const nextEdgeMap = new Map<
      string,
      {
        edge: LayoutScene["edges"][number];
        targetPoints: Point[];
        targetCandidates: Point[];
        targetLabelAnchor: Point;
        targetLabelBox: Rect | null;
        targetBounds: Rect;
        samples: Point[];
      }
    >();
    for (const { edge: lEdge, targetPoints, targetCandidates } of normalizedEntries) {
      const resolved = settledLabelMap.get(lEdge.id);
      nextEdgeMap.set(lEdge.id, {
        edge: lEdge,
        targetPoints,
        targetCandidates,
        targetLabelAnchor:
          resolved?.anchor ??
          targetCandidates[0] ??
          computeEdgeLabelAnchor(targetPoints),
        targetLabelBox: resolved?.box ?? null,
        targetBounds: computePointsBounds(targetPoints),
        samples: resamplePolyline(targetPoints, DEFAULT_EDGE_SAMPLES),
      });
    }

    // Move departing edges to exitingEdges (zip-merging toward target merged edge)
    for (const [id, anim] of this.activeEdges) {
      if (!nextEdgeMap.has(id)) {
        const mergedTargetId = lineage.edgeMergedInto.get(id);
        const mergedTargetSamples = mergedTargetId
          ? nextEdgeMap.get(mergedTargetId)?.samples
          : undefined;
        if (mergedTargetSamples) {
          for (let i = 0; i < anim.xs.length; i++) {
            retargetSpring(anim.xs[i]!, mergedTargetSamples[i]!.x);
            retargetSpring(anim.ys[i]!, mergedTargetSamples[i]!.y);
          }
        }
        retargetSpring(anim.opacity, 0);
        anim.isSettled = false;
        anim.isExiting = true;
        refreshMovingEdgeGeometry(anim);
        this.exitingEdges.set(id, anim);
        this.activeEdges.delete(id);
      }
    }

    // Update or spawn active edges (unzip-splitting from prior rolled-up edge)
    for (const [
      id,
      {
        edge: lEdge,
        targetPoints,
        targetCandidates,
        targetLabelAnchor,
        targetLabelBox,
        targetBounds,
        samples,
      },
    ] of nextEdgeMap) {
      const reclaimed = this.exitingEdges.get(id);
      if (reclaimed) {
        this.exitingEdges.delete(id);
        reclaimed.isExiting = false;
        reclaimed.isSettled = false;
        reclaimed.targetPoints = targetPoints;
        reclaimed.targetCandidates = targetCandidates;
        reclaimed.targetLabelAnchor = targetLabelAnchor;
        reclaimed.targetLabelBox = targetLabelBox;
        reclaimed.targetBounds = targetBounds;
        reclaimed.edge = lEdge.edge;
        for (let i = 0; i < samples.length; i++) {
          retargetSpring(reclaimed.xs[i]!, samples[i]!.x);
          retargetSpring(reclaimed.ys[i]!, samples[i]!.y);
        }
        retargetSpring(reclaimed.opacity, 1);
        refreshMovingEdgeGeometry(reclaimed);
        this.activeEdges.set(id, reclaimed);
        continue;
      }

      const existing = this.activeEdges.get(id);
      if (existing) {
        existing.edge = lEdge.edge;
        existing.targetPoints = targetPoints;
        existing.targetCandidates = targetCandidates;
        existing.targetLabelAnchor = targetLabelAnchor;
        existing.targetLabelBox = targetLabelBox;
        existing.targetBounds = targetBounds;
        existing.isSettled = false;
        for (let i = 0; i < samples.length; i++) {
          retargetSpring(existing.xs[i]!, samples[i]!.x);
          retargetSpring(existing.ys[i]!, samples[i]!.y);
        }
        retargetSpring(existing.opacity, 1);
        refreshMovingEdgeGeometry(existing);
      } else if (isInitial) {
        const xs = samples.map((p) => createSpring(p.x));
        const ys = samples.map((p) => createSpring(p.y));
        this.activeEdges.set(id, {
          id,
          source: lEdge.source,
          target: lEdge.target,
          xs,
          ys,
          sampleScratch: makeSampleScratch(xs, ys),
          targetPoints,
          targetCandidates,
          targetLabelAnchor,
          targetLabelBox,
          targetBounds,
          framePoints: targetPoints,
          frameBounds: targetBounds,
          frameLabelAnchor: targetLabelAnchor,
          isSettled: true,
          opacity: createSpring(1),
          edge: lEdge.edge,
          isExiting: false,
        });
      } else {
        const splitFromId = lineage.edgeSplitFrom.get(id);
        const startSamples =
          (splitFromId ? prevEdgePts.get(splitFromId) : undefined) ?? samples;
        const xs = samples.map((p, i) => createSpring(startSamples[i]!.x, p.x));
        const ys = samples.map((p, i) => createSpring(startSamples[i]!.y, p.y));
        const created: AnimatedEdge = {
          id,
          source: lEdge.source,
          target: lEdge.target,
          xs,
          ys,
          sampleScratch: makeSampleScratch(xs, ys),
          targetPoints,
          targetCandidates,
          targetLabelAnchor,
          targetLabelBox,
          targetBounds,
          framePoints: targetPoints,
          frameBounds: targetBounds,
          frameLabelAnchor: targetLabelAnchor,
          isSettled: false,
          opacity: createSpring(splitFromId ? 0.65 : 0, 1),
          edge: lEdge.edge,
          isExiting: false,
        };
        refreshMovingEdgeGeometry(created);
        this.activeEdges.set(id, created);
      }
    }

    if (nextCameraTarget) {
      if (isInitial) {
        this.setCameraImmediate(nextCameraTarget);
      } else {
        this.animateCameraTo(nextCameraTarget);
      }
    }
  }

  /**
   * Advances all springs by `dtSeconds`. Returns true while any spring is still moving.
   * Short-circuits world node/edge spring loops when already settled so camera pan/zoom
   * does zero per-node physics work and zero SpatialHitMap invalidation.
   */
  step(dtSeconds: number): boolean {
    let camMoving = false;

    if (stepSpring(this.camPanX, CAMERA_OMEGA, dtSeconds, 0.2, 0.5)) camMoving = true;
    if (stepSpring(this.camPanY, CAMERA_OMEGA, dtSeconds, 0.2, 0.5)) camMoving = true;
    if (stepSpring(this.camZoom, CAMERA_OMEGA, dtSeconds, 0.0005, 0.002)) {
      camMoving = true;
    }

    let worldStillMoving = false;
    if (this.isWorldAnimating()) {
      this.hitMapDirty = true;

      for (const anim of this.activeNodes.values()) {
        if (stepSpring(anim.x, NODE_OMEGA, dtSeconds)) worldStillMoving = true;
        if (stepSpring(anim.y, NODE_OMEGA, dtSeconds)) worldStillMoving = true;
        if (stepSpring(anim.w, NODE_OMEGA, dtSeconds)) worldStillMoving = true;
        if (stepSpring(anim.h, NODE_OMEGA, dtSeconds)) worldStillMoving = true;
        if (stepSpring(anim.opacity, NODE_OMEGA, dtSeconds, 0.01, 0.05)) {
          worldStillMoving = true;
        }
        if (stepSpring(anim.morph, NODE_OMEGA, dtSeconds, 0.01, 0.05)) {
          worldStillMoving = true;
        }
      }

      for (const [id, anim] of this.exitingNodes) {
        let nodeMoving = false;
        if (stepSpring(anim.x, NODE_OMEGA, dtSeconds)) nodeMoving = true;
        if (stepSpring(anim.y, NODE_OMEGA, dtSeconds)) nodeMoving = true;
        if (stepSpring(anim.w, NODE_OMEGA, dtSeconds)) nodeMoving = true;
        if (stepSpring(anim.h, NODE_OMEGA, dtSeconds)) nodeMoving = true;
        if (stepSpring(anim.opacity, NODE_OMEGA, dtSeconds, 0.01, 0.05)) {
          nodeMoving = true;
        }
        if (!nodeMoving || anim.opacity.pos <= 0.02) {
          this.exitingNodes.delete(id);
          this.drawOrderDirty = true;
        } else {
          worldStillMoving = true;
        }
      }

      for (const anim of this.activeEdges.values()) {
        let edgeMoving = false;
        for (let i = 0; i < anim.xs.length; i++) {
          if (stepSpring(anim.xs[i]!, EDGE_OMEGA, dtSeconds)) edgeMoving = true;
          if (stepSpring(anim.ys[i]!, EDGE_OMEGA, dtSeconds)) edgeMoving = true;
        }
        if (stepSpring(anim.opacity, EDGE_OMEGA, dtSeconds, 0.01, 0.05)) {
          edgeMoving = true;
        }
        anim.isSettled = !edgeMoving;
        if (edgeMoving) {
          worldStillMoving = true;
          refreshMovingEdgeGeometry(anim);
        } else {
          syncSettledEdgeGeometry(anim);
        }
      }

      for (const [id, anim] of this.exitingEdges) {
        let edgeMoving = false;
        for (let i = 0; i < anim.xs.length; i++) {
          if (stepSpring(anim.xs[i]!, EDGE_OMEGA, dtSeconds)) edgeMoving = true;
          if (stepSpring(anim.ys[i]!, EDGE_OMEGA, dtSeconds)) edgeMoving = true;
        }
        if (stepSpring(anim.opacity, EDGE_OMEGA, dtSeconds, 0.01, 0.05)) {
          edgeMoving = true;
        }
        if (!edgeMoving || anim.opacity.pos <= 0.02) {
          this.exitingEdges.delete(id);
        } else {
          worldStillMoving = true;
          refreshMovingEdgeGeometry(anim);
        }
      }

      this.worldMoving = worldStillMoving;
    }

    return camMoving || worldStillMoving;
  }

  private ensureDrawOrder(): void {
    if (!this.drawOrderDirty) return;
    const list: AnimatedNode[] = [];
    for (const anim of this.activeNodes.values()) list.push(anim);
    for (const anim of this.exitingNodes.values()) list.push(anim);

    // Draw order: outer containers -> inner containers -> cards (shallow -> deep)
    list.sort((a, b) => {
      const rankA = a.layoutNode.mode === "container" ? 0 : 1;
      const rankB = b.layoutNode.mode === "container" ? 0 : 1;
      if (rankA !== rankB) return rankA - rankB;
      if (a.layoutNode.depth !== b.layoutNode.depth) {
        return a.layoutNode.depth - b.layoutNode.depth;
      }
      return compareCodeUnit(a.id, b.id);
    });

    this.orderedDrawNodes = list;
    this.drawOrderDirty = false;
  }

  private getRestingLabels(
    lod: LodTier,
    zoomVisible: boolean,
  ): Map<string, ResolvedEdgeLabel> {
    const key = `${lod}:${zoomVisible ? 1 : 0}`;
    const hit = this.restingLabelCache.get(key);
    if (hit) return hit;

    const solved = layoutEdgeLabels(
      this.settledObstacles,
      this.settledEdgeInputs,
      lod,
      zoomVisible ? 1 : 0.1,
      this.settledObstacleTree,
    );
    this.labelLayoutCount += 1;
    this.restingLabelCache.set(key, solved);
    return solved;
  }

  private rebuildWorldHitMap(): void {
    const hitNodes: HitNodeInput[] = [];
    for (const anim of this.activeNodes.values()) {
      if (anim.isExiting || anim.opacity.pos < 0.15) continue;
      const rect: Rect = {
        x: anim.x.pos,
        y: anim.y.pos,
        width: Math.max(1, anim.w.pos),
        height: Math.max(1, anim.h.pos),
      };
      hitNodes.push({
        id: anim.id,
        mode: anim.layoutNode.mode,
        depth: anim.layoutNode.depth,
        rect,
        opacity: Math.min(1, Math.max(0, anim.opacity.pos)),
        isExiting: false,
        actions: buildNodeActions(anim.layoutNode, rect),
      });
    }

    const hitEdges: HitEdgeInput[] = [];
    for (const anim of this.activeEdges.values()) {
      if (anim.isExiting || anim.opacity.pos < 0.15) continue;
      const renderPts = anim.framePoints;
      if (renderPts.length < 2) continue;
      hitEdges.push({
        id: anim.id,
        points: renderPts,
        labelAnchor: anim.frameLabelAnchor,
        labelBox: anim.isSettled ? anim.targetLabelBox : undefined,
        opacity: Math.min(1, Math.max(0, anim.opacity.pos)),
        isExiting: false,
        edge: anim.edge,
      });
    }

    this.hitMap.rebuild(hitNodes, hitEdges);
  }

  buildFrame(
    viewportWidth: number,
    viewportHeight: number,
    interaction: InteractionOverlayState,
  ): { readonly displayList: DisplayList; readonly hitMap: SpatialHitMap } {
    const camera = this.getCamera();
    const lod = resolveLodTier(camera.zoom);
    const animating = this.isWorldAnimating();

    const worldViewport: Rect = {
      x: -camera.panX / camera.zoom - 120,
      y: -camera.panY / camera.zoom - 120,
      width: viewportWidth / camera.zoom + 240,
      height: viewportHeight / camera.zoom + 240,
    };

    // 1. Frustum-cull pre-sorted nodes with ZERO per-frame sorting or localeCompare,
    //    while simultaneously gathering full-scene worldBounds & lightweight minimap silhouettes
    this.ensureDrawOrder();
    const allNodes: DisplayNodeItem[] = [];
    const minimapNodes: DisplayMinimapNode[] = [];
    let minWorldX = Number.POSITIVE_INFINITY;
    let minWorldY = Number.POSITIVE_INFINITY;
    let maxWorldX = Number.NEGATIVE_INFINITY;
    let maxWorldY = Number.NEGATIVE_INFINITY;

    for (let i = 0; i < this.orderedDrawNodes.length; i++) {
      const anim = this.orderedDrawNodes[i]!;
      const rect: Rect = {
        x: anim.x.pos,
        y: anim.y.pos,
        width: Math.max(1, anim.w.pos),
        height: Math.max(1, anim.h.pos),
      };
      const isSelected = interaction.selectedNodeId === anim.id;

      if (!anim.isExiting && anim.opacity.pos >= 0.1) {
        if (rect.x < minWorldX) minWorldX = rect.x;
        if (rect.y < minWorldY) minWorldY = rect.y;
        if (rect.x + rect.width > maxWorldX) maxWorldX = rect.x + rect.width;
        if (rect.y + rect.height > maxWorldY) maxWorldY = rect.y + rect.height;
        minimapNodes.push({
          id: anim.id,
          mode: anim.layoutNode.mode,
          rect,
          color: anim.layoutNode.frontier.element.style.color,
          isSelected,
          isSpotlighted: anim.layoutNode.frontier.isSpotlighted,
          traceRole: anim.layoutNode.frontier.traceRole,
          diffStatus: anim.layoutNode.frontier.diffStatus,
        });
      }

      if (!rectsIntersect(rect, worldViewport)) continue;
      allNodes.push({
        id: anim.id,
        parentId: anim.layoutNode.parentId,
        mode: anim.layoutNode.mode,
        depth: anim.layoutNode.depth,
        rect,
        headerHeight: anim.layoutNode.headerHeight,
        opacity: Math.min(1, Math.max(0, anim.opacity.pos)),
        morphProgress: Math.min(1, Math.max(0, anim.morph.pos)),
        isSpotlighted: anim.layoutNode.frontier.isSpotlighted,
        isHovered: interaction.hoveredNodeId === anim.id,
        isSelected,
        isExiting: anim.isExiting,
        frontier: anim.layoutNode.frontier,
        actions: anim.isExiting ? [] : buildNodeActions(anim.layoutNode, rect),
      });
    }

    const worldBounds: Rect =
      Number.isFinite(minWorldX) && Number.isFinite(maxWorldX)
        ? {
            x: minWorldX,
            y: minWorldY,
            width: maxWorldX - minWorldX,
            height: maxWorldY - minWorldY,
          }
        : { x: 0, y: 0, width: 0, height: 0 };
    this.cachedWorldBounds = worldBounds;

    // 2. Frustum-cull edges using pre-computed single-pass framePoints & frameBounds
    const restingLabels = this.getRestingLabels(lod, camera.zoom >= 0.18);

    // Resolve ONLY active (hovered / selected) edges incrementally in O(K log N)
    const activeEdgeResolutions = new Map<string, ResolvedEdgeLabel>();
    const activePaddedBoxes: Rect[] = [];

    const activeIds: string[] = [];
    if (interaction.hoveredEdgeId) activeIds.push(interaction.hoveredEdgeId);
    if (
      interaction.selectedEdgeId &&
      interaction.selectedEdgeId !== interaction.hoveredEdgeId
    ) {
      activeIds.push(interaction.selectedEdgeId);
    }

    if (activeIds.length > 0) {
      let obstacleTree = this.settledObstacleTree;
      if (animating) {
        const liveObstacles: LabelObstacleNode[] = [];
        for (const anim of this.activeNodes.values()) {
          if (anim.isExiting || anim.opacity.pos < 0.15) continue;
          liveObstacles.push({
            id: anim.id,
            mode: anim.layoutNode.mode,
            rect: {
              x: anim.x.pos,
              y: anim.y.pos,
              width: Math.max(1, anim.w.pos),
              height: Math.max(1, anim.h.pos),
            },
            headerHeight: anim.layoutNode.headerHeight,
            opacity: Math.min(1, Math.max(0, anim.opacity.pos)),
          });
        }
        obstacleTree = buildLabelObstacleTree(liveObstacles);
      }

      for (let i = 0; i < activeIds.length; i++) {
        const edgeId = activeIds[i]!;
        const anim = this.activeEdges.get(edgeId);
        if (!anim || anim.isExiting) continue;
        const resolved = resolveActiveEdgeLabel(
          obstacleTree,
          {
            id: anim.id,
            points: anim.framePoints,
            edge: anim.edge,
            opacity: Math.min(1, Math.max(0, anim.opacity.pos)),
            isSpotlighted: anim.edge.isSpotlighted,
            isHovered: interaction.hoveredEdgeId === anim.id,
            isSelected: interaction.selectedEdgeId === anim.id,
            isExiting: false,
            alreadyNormalized: anim.isSettled,
          },
          camera.zoom,
          anim.isSettled ? anim.targetCandidates : undefined,
        );
        activeEdgeResolutions.set(edgeId, resolved);
        if (resolved.box) {
          activePaddedBoxes.push({
            x: resolved.box.x - 4,
            y: resolved.box.y - 3,
            width: resolved.box.width + 8,
            height: resolved.box.height + 6,
          });
        }
      }
    }

    const finalEdges: DisplayEdgeItem[] = [];
    const emitEdge = (anim: AnimatedEdge): void => {
      if (!rectsIntersect(anim.frameBounds, worldViewport)) return;
      const isHovered = interaction.hoveredEdgeId === anim.id;
      const isSelected = interaction.selectedEdgeId === anim.id;
      const opacity = Math.min(1, Math.max(0, anim.opacity.pos));

      let labelAnchor = anim.frameLabelAnchor;
      let labelMode: DisplayEdgeItem["labelMode"] = "hidden";
      let labelText = "";
      let labelBox: Rect | null = null;

      if (!anim.isExiting) {
        const activeResolved = activeEdgeResolutions.get(anim.id);
        if (activeResolved) {
          labelAnchor = activeResolved.anchor;
          labelMode = activeResolved.mode;
          labelText = activeResolved.text;
          labelBox = activeResolved.box;
        } else {
          const resting = restingLabels.get(anim.id);
          if (resting && resting.mode !== "hidden") {
            if (anim.isSettled) {
              let occludedByActive = false;
              if (resting.box && activePaddedBoxes.length > 0) {
                for (let k = 0; k < activePaddedBoxes.length; k++) {
                  if (rectsStrictlyOverlap(resting.box, activePaddedBoxes[k]!)) {
                    occludedByActive = true;
                    break;
                  }
                }
              }
              if (!occludedByActive) {
                labelAnchor = resting.anchor;
                labelMode = resting.mode;
                labelText = resting.text;
                labelBox = resting.box;
              }
            } else {
              // Mid-flight moving edge glides cleanly with its pre-solved resting text
              labelAnchor = anim.frameLabelAnchor;
              labelMode = resting.mode;
              labelText = resting.text;
              labelBox = null;
            }
          }
        }
      }

      finalEdges.push({
        id: anim.id,
        source: anim.source,
        target: anim.target,
        points: anim.framePoints,
        labelAnchor,
        labelMode,
        labelText,
        labelBox,
        opacity,
        isSpotlighted: anim.edge.isSpotlighted,
        isHovered,
        isSelected,
        isExiting: anim.isExiting,
        edge: anim.edge,
      });
    };

    for (const anim of this.activeEdges.values()) emitEdge(anim);
    for (const anim of this.exitingEdges.values()) emitEdge(anim);

    // 3. Compute lightweight obstacle-checked boundary links for ancestor-to-descendant self-relations
    const boundarySelfRelations = this.boundarySelfRelations;
    let boundaryLinks = undefined;
    if (boundarySelfRelations.length > 0) {
      const boundaryNodeInputs: BoundaryLinkNodeInput[] = [];
      for (const anim of this.activeNodes.values()) {
        if (anim.isExiting || anim.opacity.pos < 0.1) continue;
        boundaryNodeInputs.push({
          id: anim.id,
          mode: anim.layoutNode.mode,
          rect: {
            x: anim.x.pos,
            y: anim.y.pos,
            width: Math.max(1, anim.w.pos),
            height: Math.max(1, anim.h.pos),
          },
          headerHeight: anim.layoutNode.headerHeight,
          opacity: Math.min(1, Math.max(0, anim.opacity.pos)),
          isSpotlighted: anim.layoutNode.frontier.isSpotlighted,
        });
      }
      boundaryLinks = computeBoundaryLinks(
        boundaryNodeInputs,
        boundarySelfRelations,
        {
          hoveredNodeId: interaction.hoveredNodeId,
          selectedNodeId: interaction.selectedNodeId,
        },
      );
    }

    // Rebuild RBush eagerly ONLY when settled (initial load or post-animation settle).
    // During mid-flight spring frames, rebuild is deferred lazily until `hitMap.pick()` is actually invoked.
    if (this.hitMapDirty && !animating) {
      this.rebuildWorldHitMap();
      this.hitMapDirty = false;
    }

    return {
      displayList: {
        camera,
        lod,
        viewportWidth,
        viewportHeight,
        nodes: allNodes,
        edges: finalEdges,
        boundaryLinks,
        worldBounds,
        minimapNodes,
      },
      hitMap: this.hitMap,
    };
  }
}
