import type {
  CameraState,
  DisplayEdgeItem,
  DisplayList,
  DisplayNodeAction,
  DisplayNodeItem,
  Fqn,
  LayoutNode,
  LayoutScene,
  Point,
  ProjectedEdge,
  Rect,
  TransitionLineage,
} from "@unfurl/contracts";
import { UNFURL_SPRINGS } from "./design-tokens.ts";
import {
  layoutEdgeLabels,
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
  targetPoints: readonly Point[];
  targetLabelAnchor: Point;
  targetLabelBox: Rect | null;
  targetBounds: Rect;
  isSettled: boolean;
  opacity: Spring1D;
  edge: ProjectedEdge;
  isExiting: boolean;
}

function computePointsBounds(pts: readonly Point[]): Rect {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const p of pts) {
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
  private cachedFrameLabelKey = "";
  private cachedFrameLabels: Map<string, ResolvedEdgeLabel> | null = null;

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
        : computeEdgeLabelAnchor(
            anim.xs.map((sx, idx) => ({ x: sx.pos, y: anim.ys[idx]!.pos })),
          );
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
    this.cachedFrameLabelKey = "";
    this.cachedFrameLabels = null;
    this.worldMoving = !isInitial;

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

    // Resample next edges to fixed 20 points for smooth 1 <-> N unzip/zip morphing,
    // while retaining exact normalized orthogonal points & collision-resolved anchors for crisp settled rendering.
    const normalizedEntries: Array<{
      readonly edge: LayoutScene["edges"][number];
      readonly targetPoints: Point[];
    }> = [];
    for (const lEdge of nextScene.edges) {
      normalizedEntries.push({
        edge: lEdge,
        targetPoints: normalizeOrthogonalPolyline(lEdge.points),
      });
    }

    const obstacleNodes: LabelObstacleNode[] = nextScene.orderedNodeIds
      .map((id) => nextScene.nodes[id])
      .filter((n): n is LayoutNode => Boolean(n))
      .map((n) => ({
        id: n.id,
        mode: n.mode,
        rect: n.worldRect,
        headerHeight: n.headerHeight,
        opacity: 1,
      }));
    const settledLabelMap = layoutEdgeLabels(
      obstacleNodes,
      normalizedEntries.map(({ edge, targetPoints }) => ({
        id: edge.id,
        points: targetPoints,
        edge: edge.edge,
        opacity: 1,
        isSpotlighted: edge.edge.isSpotlighted,
      })),
      0,
      1,
    );

    const nextEdgeMap = new Map<
      string,
      {
        edge: LayoutScene["edges"][number];
        targetPoints: Point[];
        targetLabelAnchor: Point;
        targetLabelBox: Rect | null;
        targetBounds: Rect;
        samples: Point[];
      }
    >();
    for (const { edge: lEdge, targetPoints } of normalizedEntries) {
      const resolved = settledLabelMap.get(lEdge.id);
      nextEdgeMap.set(lEdge.id, {
        edge: lEdge,
        targetPoints,
        targetLabelAnchor:
          resolved?.anchor ?? computeEdgeLabelAnchor(targetPoints),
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
        reclaimed.targetLabelAnchor = targetLabelAnchor;
        reclaimed.targetLabelBox = targetLabelBox;
        reclaimed.targetBounds = targetBounds;
        reclaimed.edge = lEdge.edge;
        for (let i = 0; i < samples.length; i++) {
          retargetSpring(reclaimed.xs[i]!, samples[i]!.x);
          retargetSpring(reclaimed.ys[i]!, samples[i]!.y);
        }
        retargetSpring(reclaimed.opacity, 1);
        this.activeEdges.set(id, reclaimed);
        continue;
      }

      const existing = this.activeEdges.get(id);
      if (existing) {
        existing.edge = lEdge.edge;
        existing.targetPoints = targetPoints;
        existing.targetLabelAnchor = targetLabelAnchor;
        existing.targetLabelBox = targetLabelBox;
        existing.targetBounds = targetBounds;
        existing.isSettled = false;
        for (let i = 0; i < samples.length; i++) {
          retargetSpring(existing.xs[i]!, samples[i]!.x);
          retargetSpring(existing.ys[i]!, samples[i]!.y);
        }
        retargetSpring(existing.opacity, 1);
      } else if (isInitial) {
        this.activeEdges.set(id, {
          id,
          source: lEdge.source,
          target: lEdge.target,
          xs: samples.map((p) => createSpring(p.x)),
          ys: samples.map((p) => createSpring(p.y)),
          targetPoints,
          targetLabelAnchor,
          targetLabelBox,
          targetBounds,
          isSettled: true,
          opacity: createSpring(1),
          edge: lEdge.edge,
          isExiting: false,
        });
      } else {
        const splitFromId = lineage.edgeSplitFrom.get(id);
        const startSamples =
          (splitFromId ? prevEdgePts.get(splitFromId) : undefined) ?? samples;
        this.activeEdges.set(id, {
          id,
          source: lEdge.source,
          target: lEdge.target,
          xs: samples.map((p, i) => createSpring(startSamples[i]!.x, p.x)),
          ys: samples.map((p, i) => createSpring(startSamples[i]!.y, p.y)),
          targetPoints,
          targetLabelAnchor,
          targetLabelBox,
          targetBounds,
          isSettled: false,
          opacity: createSpring(splitFromId ? 0.65 : 0, 1),
          edge: lEdge.edge,
          isExiting: false,
        });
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
    if (
      this.worldMoving ||
      this.exitingNodes.size > 0 ||
      this.exitingEdges.size > 0
    ) {
      this.hitMapDirty = true;
      this.cachedFrameLabelKey = "";
      this.cachedFrameLabels = null;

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
        if (edgeMoving) worldStillMoving = true;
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
        }
      }

      this.worldMoving = worldStillMoving;
    }

    return camMoving || worldStillMoving;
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
      const settled = anim.isSettled && anim.targetPoints.length >= 2;
      const renderPts: readonly Point[] = settled
        ? anim.targetPoints
        : simplifyCollinear(
            anim.xs.map((sx, idx) => ({
              x: sx.pos,
              y: anim.ys[idx]!.pos,
            })),
            0.7,
          );
      if (renderPts.length < 2) continue;
      hitEdges.push({
        id: anim.id,
        points: renderPts,
        labelAnchor: settled
          ? anim.targetLabelAnchor
          : computeEdgeLabelAnchor(renderPts),
        labelBox: settled ? anim.targetLabelBox : undefined,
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

    const worldViewport: Rect = {
      x: -camera.panX / camera.zoom - 120,
      y: -camera.panY / camera.zoom - 120,
      width: viewportWidth / camera.zoom + 240,
      height: viewportHeight / camera.zoom + 240,
    };

    const allNodes: DisplayNodeItem[] = [];
    const emitNode = (anim: AnimatedNode): void => {
      const rect: Rect = {
        x: anim.x.pos,
        y: anim.y.pos,
        width: Math.max(1, anim.w.pos),
        height: Math.max(1, anim.h.pos),
      };
      if (!rectsIntersect(rect, worldViewport)) return;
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
        isSelected: interaction.selectedNodeId === anim.id,
        isExiting: anim.isExiting,
        frontier: anim.layoutNode.frontier,
        actions: anim.isExiting ? [] : buildNodeActions(anim.layoutNode, rect),
      });
    };

    for (const anim of this.activeNodes.values()) emitNode(anim);
    for (const anim of this.exitingNodes.values()) emitNode(anim);

    // Draw order: outer containers -> inner containers -> cards (shallow -> deep)
    allNodes.sort((a, b) => {
      const rankA = a.mode === "container" ? 0 : 1;
      const rankB = b.mode === "container" ? 0 : 1;
      if (rankA !== rankB) return rankA - rankB;
      if (a.depth !== b.depth) return a.depth - b.depth;
      return a.id.localeCompare(b.id);
    });

    const allEdges: DisplayEdgeItem[] = [];
    const emitEdge = (anim: AnimatedEdge): void => {
      const settled = anim.isSettled && !anim.isExiting && anim.targetPoints.length >= 2;
      if (settled && !rectsIntersect(anim.targetBounds, worldViewport)) {
        return;
      }
      const renderPts: readonly Point[] = settled
        ? anim.targetPoints
        : simplifyCollinear(
            anim.xs.map((sx, idx) => ({
              x: sx.pos,
              y: anim.ys[idx]!.pos,
            })),
            0.7,
          );
      if (!settled && !rectsIntersect(computePointsBounds(renderPts), worldViewport)) {
        return;
      }
      allEdges.push({
        id: anim.id,
        source: anim.source,
        target: anim.target,
        points: renderPts,
        labelAnchor: settled
          ? anim.targetLabelAnchor
          : computeEdgeLabelAnchor(renderPts),
        opacity: Math.min(1, Math.max(0, anim.opacity.pos)),
        isSpotlighted: anim.edge.isSpotlighted,
        isHovered: interaction.hoveredEdgeId === anim.id,
        isSelected: interaction.selectedEdgeId === anim.id,
        isExiting: anim.isExiting,
        edge: anim.edge,
      });
    };

    for (const anim of this.activeEdges.values()) emitEdge(anim);
    for (const anim of this.exitingEdges.values()) emitEdge(anim);

    // Deterministic 2D collision-free label placement (cached across settled pan frames)
    const canCacheLabels =
      !this.worldMoving &&
      !this.hitMapDirty &&
      this.exitingNodes.size === 0 &&
      this.exitingEdges.size === 0;
    const frameLabelKey = canCacheLabels
      ? `${lod}\0${camera.zoom >= 0.18 ? 1 : 0}\0${interaction.hoveredEdgeId ?? ""}\0${interaction.selectedEdgeId ?? ""}\0${this.activeNodes.size}\0${this.activeEdges.size}`
      : "";

    let resolvedLabels: Map<string, ResolvedEdgeLabel>;
    if (canCacheLabels && this.cachedFrameLabels && this.cachedFrameLabelKey === frameLabelKey) {
      resolvedLabels = this.cachedFrameLabels;
    } else {
      // Resolve against ALL active nodes & edges in world space so panning never pops/jumps labels
      const obstacleInput: LabelObstacleNode[] = [];
      for (const anim of this.activeNodes.values()) {
        if (anim.isExiting || anim.opacity.pos < 0.15) continue;
        obstacleInput.push({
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
      const edgeInputs: LabelLayoutEdgeInput[] = [];
      for (const anim of this.activeEdges.values()) {
        if (anim.isExiting || anim.opacity.pos < 0.15) continue;
        const settled = anim.isSettled && anim.targetPoints.length >= 2;
        const pts: readonly Point[] = settled
          ? anim.targetPoints
          : simplifyCollinear(
              anim.xs.map((sx, idx) => ({ x: sx.pos, y: anim.ys[idx]!.pos })),
              0.7,
            );
        edgeInputs.push({
          id: anim.id,
          points: pts,
          edge: anim.edge,
          opacity: Math.min(1, Math.max(0, anim.opacity.pos)),
          isSpotlighted: anim.edge.isSpotlighted,
          isHovered: interaction.hoveredEdgeId === anim.id,
          isSelected: interaction.selectedEdgeId === anim.id,
          isExiting: false,
        });
      }
      resolvedLabels = layoutEdgeLabels(
        obstacleInput,
        edgeInputs,
        lod,
        camera.zoom,
      );
      if (canCacheLabels) {
        this.cachedFrameLabelKey = frameLabelKey;
        this.cachedFrameLabels = resolvedLabels;
      }
    }

    const finalEdges: DisplayEdgeItem[] = allEdges.map((edgeItem) => {
      const resolved = resolvedLabels.get(edgeItem.id);
      if (!resolved) {
        return { ...edgeItem, labelMode: "hidden", labelText: "", labelBox: null };
      }
      return {
        ...edgeItem,
        labelAnchor: resolved.anchor,
        labelMode: resolved.mode,
        labelText: resolved.text,
        labelBox: resolved.box,
      };
    });

    if (this.hitMapDirty) {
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
      },
      hitMap: this.hitMap,
    };
  }
}
