import type {
  ArchModel,
  CameraState,
  FocalAnchorKind,
  FocalAnchorRequest,
  Fqn,
  FrontierGraph,
  LayoutDirection,
  LayoutScene,
  Point,
  Rect,
  UnfurlState,
} from "@unfurl/contracts";
import {
  computeFitCamera,
  computeFocalCameraCompensation,
} from "@unfurl/layout/camera";
import {
  computeEdgeUnfurlExpansion,
  computeRevealNodeExpansion,
  computeSubtreeExpansion,
  diffFrontierLineage,
  projectFrontier,
} from "@unfurl/projection";
import {
  findSpatialNeighbor,
  type CanvasThemeMode,
  type SpatialDirection,
  type UnfurlCanvasController,
} from "@unfurl/renderer";
import { LayoutClient } from "./layout-client.ts";
import {
  parseHashToUnfurlState,
  serializeUnfurlStateToHash,
} from "./url-sync.ts";

export interface UnfurlSnapshot {
  readonly model: ArchModel | null;
  readonly state: UnfurlState;
  readonly frontier: FrontierGraph | null;
  readonly scene: LayoutScene | null;
  readonly selectedNodeId: Fqn | null;
  readonly selectedEdgeId: string | null;
  readonly selectedEdgeAnchor: Point | null;
  readonly inspectorVisible: boolean;
  readonly viewsOpen: boolean;
  readonly helpOpen: boolean;
  readonly theme: CanvasThemeMode;
  readonly cmdKOpen: boolean;
  readonly loading: boolean;
  readonly error: string | null;
  readonly warning: string | null;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
}

export interface UnfurlTestApi {
  readonly getSnapshot: () => {
    readonly loaded: boolean;
    readonly expandedIds: string[];
    readonly visibleNodeIds: string[];
    readonly visibleNodeModes: Record<string, string>;
    readonly visibleEdgeIds: string[];
    readonly selectedNodeId: string | null;
    readonly selectedEdgeId: string | null;
    readonly spotlightId: string | null;
    readonly rootScope: string | null;
    readonly inspectorVisible: boolean;
  };
  readonly getCamera: () => CameraState | null;
  readonly getNodeScreenRect: (id: string) => Rect | null;
  readonly getNodeWorldRect: (id: string) => Rect | null;
  readonly getEdgeScreenMidpoint: (edgeId: string) => Point | null;
  readonly waitForIdle: () => Promise<void>;
}

declare global {
  interface Window {
    __UNFURL_TEST_API__?: UnfurlTestApi;
  }
}

export class UnfurlStore {
  private readonly listeners = new Set<() => void>();
  private readonly layoutClient = new LayoutClient();
  private controller: UnfurlCanvasController | null = null;

  private model: ArchModel | null = null;
  private state: UnfurlState = parseHashToUnfurlState(
    typeof window !== "undefined" ? window.location.hash : "",
  );
  private frontier: FrontierGraph | null = null;
  private scene: LayoutScene | null = null;
  private selectedNodeId: Fqn | null = null;
  private selectedEdgeId: string | null = null;
  private selectedEdgeAnchor: Point | null = null;
  private edgeCycleAnchorNodeId: Fqn | null = null;
  private inspectorVisible = true;
  private viewsOpen = false;
  private helpOpen = false;
  private theme: CanvasThemeMode = "dark";
  private cmdKOpen = false;
  private loading = true;
  private error: string | null = null;
  private warning: string | null = null;

  private readonly undoStack: UnfurlState[] = [];
  private readonly redoStack: UnfurlState[] = [];
  private layoutInFlight = false;
  private idleResolvers: Array<() => void> = [];

  private snapshot: UnfurlSnapshot;

  constructor() {
    this.snapshot = this.makeSnapshot();
    this.exposeTestApi();
  }

  private makeSnapshot(): UnfurlSnapshot {
    return {
      model: this.model,
      state: this.state,
      frontier: this.frontier,
      scene: this.scene,
      selectedNodeId: this.selectedNodeId,
      selectedEdgeId: this.selectedEdgeId,
      selectedEdgeAnchor: this.selectedEdgeAnchor,
      inspectorVisible: this.inspectorVisible,
      viewsOpen: this.viewsOpen,
      helpOpen: this.helpOpen,
      theme: this.theme,
      cmdKOpen: this.cmdKOpen,
      loading: this.loading,
      error: this.error,
      warning: this.warning,
      canUndo: this.undoStack.length > 0,
      canRedo: this.redoStack.length > 0,
    };
  }

  private emit(): void {
    this.snapshot = this.makeSnapshot();
    for (const listener of this.listeners) {
      listener();
    }
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly getSnapshot = (): UnfurlSnapshot => this.snapshot;

  attachController(controller: UnfurlCanvasController | null): void {
    this.controller = controller;
    if (controller) {
      controller.setTheme(this.theme);
      controller.setSelection(this.selectedNodeId, this.selectedEdgeId);
      if (this.scene && this.frontier) {
        const fitCam = computeFitCamera(
          this.scene.bounds,
          controller.getViewportSize(),
        );
        controller.applyScene(
          this.scene,
          diffFrontierLineage(this.model!, null, this.frontier),
          fitCam,
        );
      }
    }
  }

  private syncHash(): void {
    if (typeof window === "undefined") return;
    const nextHash = serializeUnfurlStateToHash(this.state);
    if (window.location.hash !== nextHash) {
      const url = nextHash
        ? `${window.location.pathname}${window.location.search}${nextHash}`
        : `${window.location.pathname}${window.location.search}`;
      window.history.replaceState(null, "", url);
    }
  }

  private pushUndo(): void {
    this.undoStack.push({
      ...this.state,
      expandedIds: new Set(this.state.expandedIds),
    });
    if (this.undoStack.length > 50) {
      this.undoStack.shift();
    }
    this.redoStack.length = 0;
  }

  async loadModel(model: ArchModel, warning: string | null = null): Promise<void> {
    const isFirstLoad = this.model === null;
    this.model = model;
    this.warning = warning;
    this.error = null;
    this.loading = false;

    const pruned = new Set<Fqn>();
    for (const id of this.state.expandedIds) {
      if (model.elements[id] && model.elements[id]!.childIds.length > 0) {
        pruned.add(id);
      }
    }
    this.state = {
      ...this.state,
      expandedIds: pruned,
      rootScope:
        this.state.rootScope && model.elements[this.state.rootScope]
          ? this.state.rootScope
          : null,
      spotlightId:
        this.state.spotlightId && model.elements[this.state.spotlightId]
          ? this.state.spotlightId
          : null,
    };

    await this.recompute(null, isFirstLoad);
  }

  async applyHash(hash: string): Promise<void> {
    if (!this.model) return;
    const parsed = parseHashToUnfurlState(hash);
    const pruned = new Set<Fqn>();
    for (const id of parsed.expandedIds) {
      if (this.model.elements[id] && this.model.elements[id]!.childIds.length > 0) {
        pruned.add(id);
      }
    }
    this.state = {
      ...parsed,
      expandedIds: pruned,
      rootScope:
        parsed.rootScope && this.model.elements[parsed.rootScope]
          ? parsed.rootScope
          : null,
      spotlightId:
        parsed.spotlightId && this.model.elements[parsed.spotlightId]
          ? parsed.spotlightId
          : null,
    };
    this.selectedEdgeId = null;
    this.selectedEdgeAnchor = null;
    await this.recompute(null, true);
  }

  setError(message: string): void {
    this.error = message;
    this.loading = false;
    this.emit();
  }

  private async recompute(
    focalRequest: FocalAnchorRequest | null,
    fitViewport = false,
    focusTargetNodeId: Fqn | null = null,
  ): Promise<void> {
    if (!this.model) return;
    this.layoutInFlight = true;
    const prevFrontier = this.frontier;
    const prevScene = this.scene;

    const nextFrontier = projectFrontier(this.model, this.state);
    const lineage = diffFrontierLineage(this.model, prevFrontier, nextFrontier);
    this.frontier = nextFrontier;
    this.syncHash();
    this.emit();

    const { scene: nextScene, stale } = await this.layoutClient.computeLayout(
      nextFrontier,
      prevScene,
    );
    if (stale) return;

    this.scene = nextScene;
    this.layoutInFlight = false;

    if (this.selectedNodeId && !nextFrontier.nodes[this.selectedNodeId]) {
      this.selectedNodeId = null;
    }

    if (this.controller) {
      const viewport = this.controller.getViewportSize();
      let nextCam: CameraState | undefined;

      if (fitViewport) {
        nextCam = computeFitCamera(nextScene.bounds, viewport);
      } else if (focusTargetNodeId && nextScene.nodes[focusTargetNodeId]) {
        const targetRect = nextScene.nodes[focusTargetNodeId]!.worldRect;
        const curCam = this.controller.getCamera();
        const zoom = Math.max(curCam.zoom, 0.85);
        nextCam = {
          panX: viewport.width / 2 - (targetRect.x + targetRect.width / 2) * zoom,
          panY: viewport.height / 2 - (targetRect.y + targetRect.height / 2) * zoom,
          zoom,
        };
      } else if (focalRequest && prevScene) {
        const comp = computeFocalCameraCompensation(
          prevScene,
          nextScene,
          this.controller.getCamera(),
          viewport,
          focalRequest,
        );
        nextCam = comp.camera;
      }

      this.controller.setSelection(this.selectedNodeId, this.selectedEdgeId);
      this.controller.applyScene(nextScene, lineage, nextCam);
    }

    if (this.selectedEdgeId) {
      const stillThere = nextFrontier.edges.some((e) => e.id === this.selectedEdgeId);
      if (!stillThere) {
        this.selectedEdgeId = null;
        this.selectedEdgeAnchor = null;
        this.controller?.setSelection(this.selectedNodeId, null);
      }
    }

    this.emit();
    const pending = this.idleResolvers;
    this.idleResolvers = [];
    for (const r of pending) r();
  }

  selectNode(nodeId: Fqn | null): void {
    this.selectedNodeId = nodeId;
    this.edgeCycleAnchorNodeId = nodeId;
    if (nodeId !== null) {
      this.selectedEdgeId = null;
      this.selectedEdgeAnchor = null;
    }
    this.controller?.setSelection(this.selectedNodeId, this.selectedEdgeId);
    this.emit();
  }

  selectEdge(edgeId: string | null, anchorScreen: Point | null): void {
    this.selectedEdgeId = edgeId;
    this.selectedEdgeAnchor = anchorScreen;
    if (edgeId !== null) {
      this.selectedNodeId = null;
    }
    this.controller?.setSelection(this.selectedNodeId, this.selectedEdgeId);
    this.emit();
  }

  private focusNodeAndRevealInCamera(nodeId: Fqn): void {
    this.selectNode(nodeId);
    const lNode = this.scene?.nodes[nodeId];
    if (lNode) {
      this.controller?.ensureWorldRectVisible(lNode.worldRect);
    }
  }

  moveFocusSpatial(direction: SpatialDirection): void {
    if (!this.scene) return;
    const nextId = findSpatialNeighbor(
      this.scene,
      this.selectedNodeId ?? this.edgeCycleAnchorNodeId,
      direction,
    );
    if (nextId) {
      this.focusNodeAndRevealInCamera(nextId);
    }
  }

  cycleFocusSequential(reverse = false): void {
    if (!this.frontier || !this.scene) return;
    if (this.selectedEdgeId) {
      this.cycleIncidentEdges(reverse);
      return;
    }
    const ids = this.frontier.orderedNodeIds;
    if (ids.length === 0) return;
    const curIdx = this.selectedNodeId ? ids.indexOf(this.selectedNodeId) : -1;
    const nextIdx =
      curIdx === -1
        ? reverse
          ? ids.length - 1
          : 0
        : (curIdx + (reverse ? -1 : 1) + ids.length) % ids.length;
    const nextId = ids[nextIdx];
    if (nextId) {
      this.focusNodeAndRevealInCamera(nextId);
    }
  }

  climbFocusToParent(): void {
    if (!this.frontier || !this.selectedNodeId) return;
    const parentId = this.frontier.nodes[this.selectedNodeId]?.parentId ?? null;
    if (parentId && this.frontier.nodes[parentId]) {
      this.focusNodeAndRevealInCamera(parentId);
    }
  }

  async enterFocusFirstChild(): Promise<void> {
    if (!this.frontier || !this.selectedNodeId) return;
    const node = this.frontier.nodes[this.selectedNodeId];
    if (!node) return;
    if (node.mode === "container" && node.childIds.length > 0) {
      const firstChild = node.childIds[0];
      if (firstChild && this.frontier.nodes[firstChild]) {
        this.focusNodeAndRevealInCamera(firstChild);
      }
      return;
    }
    if (node.mode === "collapsed") {
      const parentId = node.id;
      await this.toggleUnfurl(parentId, "center", { preserveSelection: true });
      const firstChild = this.frontier?.nodes[parentId]?.childIds[0];
      if (firstChild && this.frontier?.nodes[firstChild]) {
        this.focusNodeAndRevealInCamera(firstChild);
      }
    }
  }

  cycleIncidentEdges(reverse = false): void {
    if (!this.frontier || this.frontier.edges.length === 0) return;
    const anchor = this.selectedNodeId ?? this.edgeCycleAnchorNodeId;
    if (anchor) {
      this.edgeCycleAnchorNodeId = anchor;
    }
    const incident = anchor
      ? this.frontier.edges.filter(
          (e) => e.source === anchor || e.target === anchor,
        )
      : [];
    const pool = incident.length > 0 ? incident : this.frontier.edges;
    const curIdx = this.selectedEdgeId
      ? pool.findIndex((e) => e.id === this.selectedEdgeId)
      : -1;
    const nextIdx =
      curIdx === -1
        ? reverse
          ? pool.length - 1
          : 0
        : (curIdx + (reverse ? -1 : 1) + pool.length) % pool.length;
    const nextEdge = pool[nextIdx];
    if (!nextEdge) return;

    const screenMid =
      this.controller?.getEdgeScreenMidpoint(nextEdge.id) ?? { x: 400, y: 240 };
    this.selectEdge(nextEdge.id, screenMid);

    // Ensure target endpoint is visible if edge midpoint was near edge
    const srcRect = this.scene?.nodes[nextEdge.source]?.worldRect;
    const dstRect = this.scene?.nodes[nextEdge.target]?.worldRect;
    if (srcRect && dstRect) {
      const midX = (srcRect.x + dstRect.x + (srcRect.width + dstRect.width) * 0.5) * 0.5;
      const midY = (srcRect.y + dstRect.y + (srcRect.height + dstRect.height) * 0.5) * 0.5;
      this.controller?.ensureWorldRectVisible({
        x: midX - 40,
        y: midY - 20,
        width: 80,
        height: 40,
      });
    }
  }

  async collapseFocusedOrParent(): Promise<void> {
    if (!this.frontier || !this.selectedNodeId) return;
    const cur = this.frontier.nodes[this.selectedNodeId];
    if (!cur) return;
    if (cur.mode === "container") {
      await this.toggleUnfurl(cur.id, "top-left", { preserveSelection: true });
      return;
    }
    if (cur.parentId && this.frontier.nodes[cur.parentId]?.mode === "container") {
      const parentId = cur.parentId;
      this.selectedNodeId = parentId;
      await this.toggleUnfurl(parentId, "top-left", { preserveSelection: true });
    }
  }

  async toggleUnfurl(
    nodeId: Fqn,
    anchorKind: FocalAnchorKind = "center",
    options: { readonly preserveSelection?: boolean } = {},
  ): Promise<void> {
    if (!this.model) return;
    const el = this.model.elements[nodeId];
    if (!el || el.childIds.length === 0) return;

    this.pushUndo();
    const next = new Set(this.state.expandedIds);
    if (next.has(nodeId)) {
      next.delete(nodeId);
    } else {
      next.add(nodeId);
    }
    this.state = { ...this.state, expandedIds: next };
    if (options.preserveSelection) {
      this.selectedNodeId = nodeId;
      this.edgeCycleAnchorNodeId = nodeId;
    } else {
      this.selectedNodeId = null;
    }
    this.selectedEdgeId = null;
    this.selectedEdgeAnchor = null;
    this.controller?.setSelection(this.selectedNodeId, null);
    await this.recompute({ focalNodeId: nodeId, anchorKind });
  }

  async unfurlSubtree(
    nodeId: Fqn,
    options: { readonly preserveSelection?: boolean } = {},
  ): Promise<void> {
    if (!this.model) return;
    this.pushUndo();
    const next = computeSubtreeExpansion(
      this.model,
      this.state.expandedIds,
      nodeId,
      50,
    );
    this.state = { ...this.state, expandedIds: next };
    if (options.preserveSelection) {
      this.selectedNodeId = nodeId;
    } else {
      this.selectedNodeId = null;
    }
    this.selectedEdgeId = null;
    this.selectedEdgeAnchor = null;
    this.controller?.setSelection(this.selectedNodeId, null);
    await this.recompute({ focalNodeId: nodeId, anchorKind: "center" });
  }

  async unfurlEdgeEndpoints(
    edgeId: string,
    atomicRelationId?: string,
  ): Promise<void> {
    if (!this.model || !this.frontier) return;
    const edge = this.frontier.edges.find((e) => e.id === edgeId);
    if (!edge) return;

    this.pushUndo();
    const nextExpanded = computeEdgeUnfurlExpansion(
      this.model,
      this.state.expandedIds,
      edge,
      atomicRelationId,
    );
    this.state = { ...this.state, expandedIds: nextExpanded };
    this.selectedEdgeId = null;
    this.selectedEdgeAnchor = null;
    this.controller?.setSelection(null, null);
    await this.recompute(null, true);
  }

  async revealAndFocusNode(targetId: Fqn): Promise<void> {
    if (!this.model || !this.model.elements[targetId]) return;
    this.pushUndo();
    const nextExpanded = computeRevealNodeExpansion(
      this.model,
      this.state.expandedIds,
      targetId,
    );
    let nextScope = this.state.rootScope;
    if (
      nextScope &&
      targetId !== nextScope &&
      !targetId.startsWith(`${nextScope}.`)
    ) {
      nextScope = null;
    }
    this.state = {
      ...this.state,
      rootScope: nextScope,
      expandedIds: nextExpanded,
    };
    this.selectedNodeId = targetId;
    this.edgeCycleAnchorNodeId = targetId;
    this.selectedEdgeId = null;
    this.selectedEdgeAnchor = null;
    this.cmdKOpen = false;
    this.controller?.setSelection(targetId, null);
    await this.recompute(null, false, targetId);
  }

  async enterScope(scopeId: Fqn | null): Promise<void> {
    if (!this.model) return;
    if (scopeId && !this.model.elements[scopeId]) return;
    this.pushUndo();
    this.state = { ...this.state, rootScope: scopeId };
    this.selectedNodeId = null;
    this.selectedEdgeId = null;
    this.selectedEdgeAnchor = null;
    this.controller?.setSelection(null, null);
    await this.recompute(null, true);
  }

  async exitScopeOneLevel(): Promise<void> {
    if (!this.model || !this.state.rootScope) return;
    const parentScope =
      this.model.elements[this.state.rootScope]?.parentId ?? null;
    await this.enterScope(parentScope);
  }

  async toggleSpotlight(nodeId: Fqn | null): Promise<void> {
    const nextSpot = this.state.spotlightId === nodeId ? null : nodeId;
    this.state = { ...this.state, spotlightId: nextSpot };
    await this.recompute(null, false);
  }

  async setDirection(direction: LayoutDirection): Promise<void> {
    if (this.state.direction === direction) return;
    this.pushUndo();
    this.state = { ...this.state, direction };
    await this.recompute(null, true);
  }

  async collapseAll(): Promise<void> {
    this.pushUndo();
    this.state = {
      ...this.state,
      expandedIds: new Set(),
      spotlightId: null,
    };
    this.selectedEdgeId = null;
    this.selectedEdgeAnchor = null;
    await this.recompute(null, true);
  }

  async applyPreset(presetId: string): Promise<void> {
    if (!this.model) return;
    const preset = this.model.presets.find((p) => p.id === presetId);
    if (!preset) return;
    this.pushUndo();
    this.state = {
      ...this.state,
      rootScope: preset.rootScope,
      expandedIds: new Set(preset.expandedIds),
      spotlightId: null,
    };
    this.viewsOpen = false;
    this.selectedEdgeId = null;
    this.selectedEdgeAnchor = null;
    await this.recompute(null, true);
  }

  fitView(): void {
    if (!this.controller || !this.scene) return;
    const cam = computeFitCamera(
      this.scene.bounds,
      this.controller.getViewportSize(),
    );
    this.controller.animateCameraTo(cam);
  }

  zoomKeyboard(mode: "in" | "out" | "reset"): void {
    if (!this.controller) return;
    const selRect = this.selectedNodeId
      ? this.controller.getNodeScreenRect(this.selectedNodeId)
      : null;
    const ax = selRect ? selRect.x + selRect.width * 0.5 : undefined;
    const ay = selRect ? selRect.y + selRect.height * 0.5 : undefined;
    if (mode === "reset") {
      this.controller.resetZoom(ax, ay);
    } else {
      this.controller.zoomAtScreenPoint(mode === "in" ? 1.24 : 1 / 1.24, ax, ay);
    }
  }

  setTheme(mode: CanvasThemeMode): void {
    this.theme = mode;
    this.controller?.setTheme(mode);
    this.emit();
  }

  setCmdKOpen(open: boolean): void {
    this.cmdKOpen = open;
    if (open) {
      this.viewsOpen = false;
      this.helpOpen = false;
    }
    this.emit();
  }

  setViewsOpen(open: boolean): void {
    this.viewsOpen = open;
    if (open) {
      this.cmdKOpen = false;
      this.helpOpen = false;
    }
    this.emit();
  }

  setHelpOpen(open: boolean): void {
    this.helpOpen = open;
    if (open) {
      this.cmdKOpen = false;
      this.viewsOpen = false;
    }
    this.emit();
  }

  setInspectorVisible(visible: boolean): void {
    this.inspectorVisible = visible;
    this.emit();
  }

  async undo(): Promise<void> {
    const prev = this.undoStack.pop();
    if (!prev) return;
    this.redoStack.push({
      ...this.state,
      expandedIds: new Set(this.state.expandedIds),
    });
    this.state = prev;
    await this.recompute(null, false);
  }

  async redo(): Promise<void> {
    const next = this.redoStack.pop();
    if (!next) return;
    this.undoStack.push({
      ...this.state,
      expandedIds: new Set(this.state.expandedIds),
    });
    this.state = next;
    await this.recompute(null, false);
  }

  exposeTestApi(): void {
    if (typeof window === "undefined") return;
    window.__UNFURL_TEST_API__ = {
      getSnapshot: () => {
        const modes: Record<string, string> = {};
        if (this.frontier) {
          for (const id of this.frontier.orderedNodeIds) {
            modes[id] = this.frontier.nodes[id]!.mode;
          }
        }
        return {
          loaded: this.model !== null && this.scene !== null && !this.layoutInFlight,
          expandedIds: [...this.state.expandedIds].sort(),
          visibleNodeIds: this.frontier ? [...this.frontier.orderedNodeIds] : [],
          visibleNodeModes: modes,
          visibleEdgeIds: this.frontier ? this.frontier.edges.map((e) => e.id) : [],
          selectedNodeId: this.selectedNodeId,
          selectedEdgeId: this.selectedEdgeId,
          spotlightId: this.state.spotlightId,
          rootScope: this.state.rootScope,
          inspectorVisible: this.inspectorVisible,
        };
      },
      getCamera: () => this.controller?.getCamera() ?? null,
      getNodeScreenRect: (id: string) =>
        this.controller?.getNodeScreenRect(id as Fqn) ?? null,
      getNodeWorldRect: (id: string) =>
        this.scene?.nodes[id as Fqn]?.worldRect ?? null,
      getEdgeScreenMidpoint: (edgeId: string) =>
        this.controller?.getEdgeScreenMidpoint(edgeId) ?? null,
      waitForIdle: async () => {
        if (!this.layoutInFlight) return;
        await new Promise<void>((resolve) => {
          this.idleResolvers.push(resolve);
        });
      },
    };
  }

  dispose(): void {
    this.layoutClient.dispose();
  }
}
