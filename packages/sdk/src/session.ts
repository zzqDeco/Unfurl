import {
  asFqn,
  type ArchDiffOverlay,
  type ArchModel,
  type BlastDirection,
  type CameraState,
  type FocalAnchorKind,
  type FocalAnchorRequest,
  type Fqn,
  type FrontierGraph,
  type LayoutDirection,
  type LayoutScene,
  type Point,
  type Rect,
  type SourceLocation,
  type TraceSpec,
  type UnfurlState,
} from "@unfurl/contracts";
import {
  computeFitCamera,
  computeFocalCameraCompensation,
} from "@unfurl/layout/camera";
import {
  computeArchDiff,
  computeAtomicTrace,
  computeEdgeUnfurlExpansion,
  computePathUnfurlExpansion,
  computeRevealNodeExpansion,
  computeSubtreeExpansion,
  diffFrontierLineage,
  projectFrontier,
} from "@unfurl/projection";
import {
  findSpatialNeighbor,
  renderSceneToSvg,
  UnfurlCanvasController,
  type CanvasThemeMode,
  type KeyboardScope,
  type SpatialDirection,
  type SvgExportOptions,
} from "@unfurl/renderer";
import {
  CoalescingLayoutClient,
  type WorkerSource,
} from "./layout-executor.ts";
import {
  parseHashToUnfurlState,
  serializeUnfurlStateToHash,
} from "./url-sync.ts";

export type ShortcutHostAction =
  | "search"
  | "views"
  | "help"
  | "toggle-inspector"
  | "export"
  | "path-trace"
  | "jump-source";

export interface UnfurlSessionSnapshot {
  readonly model: ArchModel | null;
  readonly diffOverlay: ArchDiffOverlay | null;
  readonly state: UnfurlState;
  readonly frontier: FrontierGraph | null;
  readonly scene: LayoutScene | null;
  readonly selectedNodeId: Fqn | null;
  readonly selectedEdgeId: string | null;
  readonly selectedEdgeAnchor: Point | null;
  readonly theme: CanvasThemeMode;
  readonly loading: boolean;
  readonly layoutInFlight: boolean;
  readonly error: string | null;
  readonly warning: string | null;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
}

export interface UnfurlSessionOptions {
  readonly model?: ArchModel;
  readonly initialState?: Partial<UnfurlState>;
  readonly theme?: CanvasThemeMode;
  /**
   * Controls keyboard event binding scope (`"element"` | `"window"` | `"none"`).
   * - `mountUnfurl(canvas)` defaults to `"element"` so embedded diagrams never hijack host pages.
   * - `new UnfurlSession()` defaults to `"element"`.
   */
  readonly keyboardScope?: KeyboardScope;
  /** Enable built-in pure-keyboard shortcuts (`H/J/K/L`, `Enter`, `C`, `E`, `F`, `S`, `A`, `P`, `X`, `D`, `T`, etc.). Defaults to `true` unless `keyboardScope === "none"`. */
  readonly shortcuts?: boolean;
  /** Sync expanded/scope/spotlight/trace/direction state to `window.location.hash`. Defaults to `false` for embed safety. */
  readonly syncUrlHash?: boolean;
  /** Optional Web Worker (or factory) for off-main-thread ELK layout; defaults to zero-config lazy coalesced layout. */
  readonly worker?: WorkerSource;
  /** Optional predicate returning `true` when host overlays/modals should temporarily suppress graph shortcuts. */
  readonly isShortcutBlocked?: (event: KeyboardEvent) => boolean;
  /** Optional callback for host UI actions triggered by `/`, `⌘K`, `V`, `?`, `I`, `X`, `P`, and `G`. */
  readonly onShortcutAction?: (action: ShortcutHostAction) => void;
  /** Optional callback invoked when user jumps to a node or edge's source file location (`G` or Inspector button). */
  readonly onJumpToSource?: (
    location: SourceLocation,
    targetId: string,
  ) => void;
  /** Optional listener invoked whenever session state updates. */
  readonly onChange?: (snapshot: UnfurlSessionSnapshot) => void;
}

export type MountUnfurlOptions = UnfurlSessionOptions;

function createInitialState(
  syncUrlHash: boolean,
  initial?: Partial<UnfurlState>,
): UnfurlState {
  const base: UnfurlState =
    syncUrlHash && typeof window !== "undefined"
      ? parseHashToUnfurlState(window.location.hash)
      : {
          expandedIds: new Set<Fqn>(),
          rootScope: null,
          spotlightId: null,
          trace: null,
          diffOnlyChanges: false,
          direction: "RIGHT",
        };
  if (!initial) return base;
  return {
    expandedIds: initial.expandedIds
      ? new Set(initial.expandedIds)
      : base.expandedIds,
    rootScope:
      initial.rootScope !== undefined ? initial.rootScope : base.rootScope,
    spotlightId:
      initial.spotlightId !== undefined
        ? initial.spotlightId
        : base.spotlightId,
    trace: initial.trace !== undefined ? initial.trace : base.trace,
    diffOnlyChanges:
      initial.diffOnlyChanges !== undefined
        ? initial.diffOnlyChanges
        : base.diffOnlyChanges,
    direction: initial.direction ?? base.direction,
  };
}

function pruneTraceForModel(
  model: ArchModel,
  trace: TraceSpec | null | undefined,
): TraceSpec | null {
  if (!trace) return null;
  if (trace.kind === "spotlight" || trace.kind === "blast-radius") {
    return model.elements[trace.nodeId] ? trace : null;
  }
  return model.elements[trace.fromId] && model.elements[trace.toId]
    ? trace
    : null;
}

/**
 * Framework-agnostic Unfurl architecture canvas session.
 * Drives frontier projection, coalesced incremental ELK layout, focal anchor pinning,
 * undo/redo history, spatial navigation, and optional scoped keyboard shortcuts.
 */
export class UnfurlSession {
  private readonly listeners = new Set<() => void>();
  private readonly layoutClient: CoalescingLayoutClient;
  private readonly keyboardScope: KeyboardScope;
  private readonly shortcutsEnabled: boolean;
  private readonly syncUrlHash: boolean;
  private readonly isShortcutBlocked?: (event: KeyboardEvent) => boolean;
  private readonly onShortcutAction?: (action: ShortcutHostAction) => void;
  private readonly onJumpToSource?: (
    location: SourceLocation,
    targetId: string,
  ) => void;

  private controller: UnfurlCanvasController | null = null;
  private ownsController = false;
  private shortcutTarget: EventTarget | null = null;

  private model: ArchModel | null = null;
  private headModelForDiff: ArchModel | null = null;
  private diffOverlay: ArchDiffOverlay | null = null;
  private state: UnfurlState;
  private frontier: FrontierGraph | null = null;
  private scene: LayoutScene | null = null;
  private selectedNodeId: Fqn | null = null;
  private selectedEdgeId: string | null = null;
  private selectedEdgeAnchor: Point | null = null;
  private edgeCycleAnchorNodeId: Fqn | null = null;
  private theme: CanvasThemeMode;
  private loading = true;
  private error: string | null = null;
  private warning: string | null = null;

  private readonly undoStack: UnfurlState[] = [];
  private readonly redoStack: UnfurlState[] = [];
  private layoutInFlight = false;
  private idleResolvers: Array<() => void> = [];
  private snapshot: UnfurlSessionSnapshot;

  constructor(options: UnfurlSessionOptions = {}) {
    this.keyboardScope = options.keyboardScope ?? "element";
    this.shortcutsEnabled =
      options.shortcuts ?? this.keyboardScope !== "none";
    this.syncUrlHash = options.syncUrlHash ?? false;
    this.theme = options.theme ?? "dark";
    this.isShortcutBlocked = options.isShortcutBlocked;
    this.onShortcutAction = options.onShortcutAction;
    this.onJumpToSource = options.onJumpToSource;
    this.state = createInitialState(this.syncUrlHash, options.initialState);
    this.layoutClient = new CoalescingLayoutClient(options.worker ?? false);

    this.snapshot = this.makeSnapshot();
    if (options.onChange) {
      const cb = options.onChange;
      this.subscribe(() => cb(this.snapshot));
    }
    if (options.model) {
      void this.loadModel(options.model);
    }
  }

  private makeSnapshot(): UnfurlSessionSnapshot {
    return {
      model: this.model,
      diffOverlay: this.diffOverlay,
      state: this.state,
      frontier: this.frontier,
      scene: this.scene,
      selectedNodeId: this.selectedNodeId,
      selectedEdgeId: this.selectedEdgeId,
      selectedEdgeAnchor: this.selectedEdgeAnchor,
      theme: this.theme,
      loading: this.loading,
      layoutInFlight: this.layoutInFlight,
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

  readonly getSnapshot = (): UnfurlSessionSnapshot => this.snapshot;

  getController(): UnfurlCanvasController | null {
    return this.controller;
  }

  getCamera(): CameraState | null {
    return this.controller?.getCamera() ?? null;
  }

  getNodeScreenRect(id: string): Rect | null {
    return this.controller?.getNodeScreenRect(asFqn(id)) ?? null;
  }

  getNodeWorldRect(id: string): Rect | null {
    return this.scene?.nodes[asFqn(id)]?.worldRect ?? null;
  }

  getEdgeScreenMidpoint(edgeId: string): Point | null {
    return this.controller?.getEdgeScreenMidpoint(edgeId) ?? null;
  }

  async waitForIdle(): Promise<void> {
    if (!this.layoutInFlight) return;
    await new Promise<void>((resolve) => {
      this.idleResolvers.push(resolve);
    });
  }

  attachCanvas(canvas: HTMLCanvasElement): UnfurlCanvasController {
    this.detachShortcutListener();
    if (this.ownsController && this.controller) {
      this.controller.dispose();
    }
    const controller = new UnfurlCanvasController(
      canvas,
      {
        onSelectNode: (id) => this.selectNode(id),
        onSelectEdge: (id, anchor) => this.selectEdge(id, anchor),
        onUnfurlNode: (id, anchorKind) =>
          void this.toggleUnfurl(id, anchorKind),
        onUnfurlSubtree: (id) => void this.unfurlSubtree(id),
        onEnterScope: (id) => void this.enterScope(id),
      },
      { keyboardScope: this.keyboardScope },
    );
    this.ownsController = true;
    this.attachController(controller);
    this.bindShortcutListener(canvas);
    return controller;
  }

  attachController(controller: UnfurlCanvasController | null): void {
    if (controller === null) {
      this.detachShortcutListener();
    }
    this.controller = controller;
    if (controller) {
      controller.setTheme(this.theme);
      controller.setSelection(this.selectedNodeId, this.selectedEdgeId);
      if (this.scene && this.frontier && this.model) {
        const fitCam = computeFitCamera(
          this.scene.bounds,
          controller.getViewportSize(),
        );
        controller.applyScene(
          this.scene,
          diffFrontierLineage(this.model, null, this.frontier),
          fitCam,
        );
      }
    }
  }

  private bindShortcutListener(canvas: HTMLCanvasElement): void {
    this.detachShortcutListener();
    if (!this.shortcutsEnabled || this.keyboardScope === "none") return;
    const target: EventTarget | null =
      this.keyboardScope === "element"
        ? canvas
        : typeof window !== "undefined"
          ? window
          : null;
    if (!target) return;
    this.shortcutTarget = target;
    target.addEventListener("keydown", this.onKeyDown as EventListener);
  }

  private detachShortcutListener(): void {
    if (this.shortcutTarget) {
      this.shortcutTarget.removeEventListener(
        "keydown",
        this.onKeyDown as EventListener,
      );
      this.shortcutTarget = null;
    }
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    const key = e.key;
    const lower = key.toLowerCase();

    if ((e.metaKey || e.ctrlKey) && lower === "k") {
      if (this.onShortcutAction) {
        e.preventDefault();
        this.onShortcutAction("search");
      }
      return;
    }

    if (
      e.target instanceof HTMLInputElement ||
      e.target instanceof HTMLTextAreaElement ||
      e.target instanceof HTMLSelectElement
    ) {
      return;
    }

    if (this.isShortcutBlocked?.(e)) {
      return;
    }

    if ((e.metaKey || e.ctrlKey) && lower === "z") {
      e.preventDefault();
      if (e.shiftKey) {
        void this.redo();
      } else {
        void this.undo();
      }
      return;
    }

    if ((e.metaKey || e.ctrlKey) && key === "Enter") {
      if (this.selectedNodeId) {
        e.preventDefault();
        void this.enterScope(this.selectedNodeId);
      }
      return;
    }

    if (e.altKey && key === "Enter") {
      if (this.selectedNodeId) {
        e.preventDefault();
        void this.unfurlSubtree(this.selectedNodeId, {
          preserveSelection: true,
        });
      }
      return;
    }

    if (e.metaKey || e.ctrlKey || e.altKey) return;

    if (key === "Escape") {
      if (this.selectedEdgeId) {
        this.selectEdge(null, null);
      } else if (this.selectedNodeId) {
        this.selectNode(null);
      } else if (this.state.trace || this.state.spotlightId) {
        void this.clearTrace();
      }
      return;
    }

    if (key === "/" && this.onShortcutAction) {
      e.preventDefault();
      this.onShortcutAction("search");
      return;
    }
    if (key === "?" && this.onShortcutAction) {
      e.preventDefault();
      this.onShortcutAction("help");
      return;
    }
    if (
      lower === "v" &&
      (this.model?.presets.length ?? 0) > 0 &&
      this.onShortcutAction
    ) {
      e.preventDefault();
      this.onShortcutAction("views");
      return;
    }
    if (lower === "i" && this.onShortcutAction) {
      e.preventDefault();
      this.onShortcutAction("toggle-inspector");
      return;
    }
    if (lower === "x" && this.onShortcutAction) {
      e.preventDefault();
      this.onShortcutAction("export");
      return;
    }
    if (lower === "p" && this.onShortcutAction) {
      e.preventDefault();
      this.onShortcutAction("path-trace");
      return;
    }
    if (lower === "a") {
      if (this.selectedNodeId) {
        e.preventDefault();
        void this.cycleBlastRadius(this.selectedNodeId);
        return;
      }
      if (this.state.trace?.kind === "blast-radius") {
        e.preventDefault();
        void this.clearTrace();
        return;
      }
    }
    if (lower === "m" && this.diffOverlay) {
      e.preventDefault();
      void this.setDiffOnlyChanges(!this.state.diffOnlyChanges);
      return;
    }
    if (lower === "n" && this.diffOverlay) {
      e.preventDefault();
      void this.jumpToChangedNode(e.shiftKey);
      return;
    }
    if (lower === "g") {
      if (this.jumpToSelectedSource()) {
        e.preventDefault();
        return;
      }
      if (this.onShortcutAction) {
        e.preventDefault();
        this.onShortcutAction("jump-source");
        return;
      }
    }

    if (key === "Tab") {
      e.preventDefault();
      this.cycleFocusSequential(e.shiftKey);
      return;
    }

    if (!e.shiftKey) {
      if (lower === "h") {
        e.preventDefault();
        this.moveFocusSpatial("LEFT");
        return;
      }
      if (lower === "l") {
        e.preventDefault();
        this.moveFocusSpatial("RIGHT");
        return;
      }
      if (lower === "k") {
        e.preventDefault();
        this.moveFocusSpatial("UP");
        return;
      }
      if (lower === "j") {
        e.preventDefault();
        this.moveFocusSpatial("DOWN");
        return;
      }
    }

    if (key === "[") {
      e.preventDefault();
      this.climbFocusToParent();
      return;
    }
    if (key === "]") {
      e.preventDefault();
      void this.enterFocusFirstChild();
      return;
    }

    if (key === "Enter" || (!e.shiftKey && lower === "o")) {
      if (this.selectedEdgeId) {
        e.preventDefault();
        void this.unfurlEdgeEndpoints(this.selectedEdgeId);
        return;
      }
      if (this.selectedNodeId) {
        e.preventDefault();
        const mode = this.frontier?.nodes[this.selectedNodeId]?.mode;
        void this.toggleUnfurl(
          this.selectedNodeId,
          mode === "container" ? "top-left" : "center",
          { preserveSelection: true },
        );
        return;
      }
    }

    if (lower === "e") {
      e.preventDefault();
      this.cycleIncidentEdges(e.shiftKey);
      return;
    }

    if (lower === "c") {
      e.preventDefault();
      if (e.shiftKey) {
        void this.collapseAll();
      } else {
        void this.collapseFocusedOrParent();
      }
      return;
    }

    if (key === "Backspace" && this.state.rootScope) {
      e.preventDefault();
      void this.exitScopeOneLevel();
      return;
    }

    if (key === "=" || key === "+") {
      e.preventDefault();
      this.zoomKeyboard("in");
      return;
    }
    if (key === "-") {
      e.preventDefault();
      this.zoomKeyboard("out");
      return;
    }
    if (key === "0") {
      e.preventDefault();
      this.zoomKeyboard("reset");
      return;
    }
    if (lower === "f") {
      e.preventDefault();
      this.fitView();
      return;
    }

    if (lower === "s" && this.selectedNodeId) {
      e.preventDefault();
      void this.toggleSpotlight(this.selectedNodeId);
      return;
    }
    if (lower === "d") {
      e.preventDefault();
      void this.setDirection(
        this.state.direction === "RIGHT" ? "DOWN" : "RIGHT",
      );
      return;
    }
    if (lower === "t") {
      e.preventDefault();
      this.setTheme(this.theme === "dark" ? "light" : "dark");
    }
  };

  private syncHash(): void {
    if (!this.syncUrlHash || typeof window === "undefined") return;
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

  async loadModel(
    model: ArchModel,
    warning: string | null = null,
  ): Promise<void> {
    this.diffOverlay = null;
    this.headModelForDiff = null;
    await this.loadInternalModel(model, warning);
  }

  async loadDiffModels(
    baseModel: ArchModel,
    headModel: ArchModel,
    warning: string | null = null,
  ): Promise<ArchDiffOverlay> {
    const diffRes = computeArchDiff(baseModel, headModel);
    this.headModelForDiff = headModel;
    this.diffOverlay = diffRes.diff;
    await this.loadInternalModel(diffRes.mergedModel, warning, true);
    return diffRes.diff;
  }

  async clearDiff(): Promise<void> {
    if (!this.diffOverlay) return;
    const restored = this.headModelForDiff;
    this.diffOverlay = null;
    this.headModelForDiff = null;
    this.state = { ...this.state, diffOnlyChanges: false };
    if (restored) {
      await this.loadInternalModel(restored, this.warning, true);
    } else {
      await this.recompute(null, false);
    }
  }

  private async loadInternalModel(
    model: ArchModel,
    warning: string | null = null,
    forceFit = false,
  ): Promise<void> {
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
    const prunedTrace = pruneTraceForModel(model, this.state.trace);
    const prunedSpotlight =
      this.state.spotlightId && model.elements[this.state.spotlightId]
        ? this.state.spotlightId
        : null;
    this.state = {
      ...this.state,
      expandedIds: pruned,
      rootScope:
        this.state.rootScope && model.elements[this.state.rootScope]
          ? this.state.rootScope
          : null,
      spotlightId: prunedSpotlight,
      trace: prunedTrace,
      diffOnlyChanges: this.diffOverlay ? Boolean(this.state.diffOnlyChanges) : false,
    };

    await this.recompute(null, isFirstLoad || forceFit);
  }

  async applyHash(hash: string): Promise<void> {
    if (!this.model) return;
    const parsed = parseHashToUnfurlState(hash);
    const pruned = new Set<Fqn>();
    for (const id of parsed.expandedIds) {
      if (
        this.model.elements[id] &&
        this.model.elements[id]!.childIds.length > 0
      ) {
        pruned.add(id);
      }
    }
    const prunedTrace = pruneTraceForModel(this.model, parsed.trace);
    const prunedSpotlight =
      parsed.spotlightId && this.model.elements[parsed.spotlightId]
        ? parsed.spotlightId
        : null;
    this.state = {
      ...parsed,
      expandedIds: pruned,
      rootScope:
        parsed.rootScope && this.model.elements[parsed.rootScope]
          ? parsed.rootScope
          : null,
      spotlightId: prunedSpotlight,
      trace: prunedTrace,
      diffOnlyChanges: this.diffOverlay ? Boolean(parsed.diffOnlyChanges) : false,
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

    const nextFrontier = projectFrontier(
      this.model,
      this.state,
      this.diffOverlay,
    );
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
          panX:
            viewport.width / 2 - (targetRect.x + targetRect.width / 2) * zoom,
          panY:
            viewport.height / 2 - (targetRect.y + targetRect.height / 2) * zoom,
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
      const stillThere = nextFrontier.edges.some(
        (e) => e.id === this.selectedEdgeId,
      );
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

  selectNode(nodeId: string | null): void {
    const fqn = nodeId !== null ? asFqn(nodeId) : null;
    this.selectedNodeId = fqn;
    this.edgeCycleAnchorNodeId = fqn;
    if (fqn !== null) {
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

    const srcRect = this.scene?.nodes[nextEdge.source]?.worldRect;
    const dstRect = this.scene?.nodes[nextEdge.target]?.worldRect;
    if (srcRect && dstRect) {
      const midX =
        (srcRect.x + dstRect.x + (srcRect.width + dstRect.width) * 0.5) * 0.5;
      const midY =
        (srcRect.y + dstRect.y + (srcRect.height + dstRect.height) * 0.5) * 0.5;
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
    if (
      cur.parentId &&
      this.frontier.nodes[cur.parentId]?.mode === "container"
    ) {
      const parentId = cur.parentId;
      this.selectedNodeId = parentId;
      await this.toggleUnfurl(parentId, "top-left", { preserveSelection: true });
    }
  }

  async unfurl(
    nodeId: string,
    options: { readonly preserveSelection?: boolean } = {},
  ): Promise<void> {
    const fqn = asFqn(nodeId);
    if (this.state.expandedIds.has(fqn)) return;
    await this.toggleUnfurl(fqn, "center", options);
  }

  async refurl(
    nodeId: string,
    options: { readonly preserveSelection?: boolean } = {},
  ): Promise<void> {
    const fqn = asFqn(nodeId);
    if (!this.state.expandedIds.has(fqn)) return;
    await this.toggleUnfurl(fqn, "top-left", options);
  }

  async toggleUnfurl(
    nodeId: string,
    anchorKind: FocalAnchorKind = "center",
    options: { readonly preserveSelection?: boolean } = {},
  ): Promise<void> {
    const fqn = asFqn(nodeId);
    if (!this.model) return;
    const el = this.model.elements[fqn];
    if (!el || el.childIds.length === 0) return;

    this.pushUndo();
    const next = new Set(this.state.expandedIds);
    if (next.has(fqn)) {
      next.delete(fqn);
    } else {
      next.add(fqn);
    }
    this.state = { ...this.state, expandedIds: next };
    if (options.preserveSelection) {
      this.selectedNodeId = fqn;
      this.edgeCycleAnchorNodeId = fqn;
    } else {
      this.selectedNodeId = null;
    }
    this.selectedEdgeId = null;
    this.selectedEdgeAnchor = null;
    this.controller?.setSelection(this.selectedNodeId, null);
    await this.recompute({ focalNodeId: fqn, anchorKind });
  }

  async unfurlSubtree(
    nodeId: string,
    options: { readonly preserveSelection?: boolean } = {},
  ): Promise<void> {
    const fqn = asFqn(nodeId);
    if (!this.model) return;
    this.pushUndo();
    const next = computeSubtreeExpansion(
      this.model,
      this.state.expandedIds,
      fqn,
      50,
    );
    this.state = { ...this.state, expandedIds: next };
    if (options.preserveSelection) {
      this.selectedNodeId = fqn;
    } else {
      this.selectedNodeId = null;
    }
    this.selectedEdgeId = null;
    this.selectedEdgeAnchor = null;
    this.controller?.setSelection(this.selectedNodeId, null);
    await this.recompute({ focalNodeId: fqn, anchorKind: "center" });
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

  async revealNode(targetId: string): Promise<void> {
    await this.revealAndFocusNode(targetId);
  }

  async revealAndFocusNode(targetId: string): Promise<void> {
    const fqn = asFqn(targetId);
    if (!this.model || !this.model.elements[fqn]) return;
    this.pushUndo();
    const nextExpanded = computeRevealNodeExpansion(
      this.model,
      this.state.expandedIds,
      fqn,
    );
    let nextScope = this.state.rootScope;
    if (
      nextScope &&
      fqn !== nextScope &&
      !fqn.startsWith(`${nextScope}.`)
    ) {
      nextScope = null;
    }
    this.state = {
      ...this.state,
      rootScope: nextScope,
      expandedIds: nextExpanded,
    };
    this.selectedNodeId = fqn;
    this.edgeCycleAnchorNodeId = fqn;
    this.selectedEdgeId = null;
    this.selectedEdgeAnchor = null;
    this.controller?.setSelection(fqn, null);
    await this.recompute(null, false, fqn);
  }

  async enterScope(scopeId: string | null): Promise<void> {
    const fqn = scopeId !== null ? asFqn(scopeId) : null;
    if (!this.model) return;
    if (fqn && !this.model.elements[fqn]) return;
    this.pushUndo();
    this.state = { ...this.state, rootScope: fqn };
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

  async toggleSpotlight(nodeId: string | null): Promise<void> {
    const fqn = nodeId !== null ? asFqn(nodeId) : null;
    const nextSpot = this.state.spotlightId === fqn ? null : fqn;
    this.state = {
      ...this.state,
      spotlightId: nextSpot,
      trace: nextSpot ? { kind: "spotlight", nodeId: nextSpot } : null,
    };
    await this.recompute(null, false);
  }

  async setTrace(trace: TraceSpec | null): Promise<void> {
    if (!this.model && trace !== null) return;
    const validTrace = this.model ? pruneTraceForModel(this.model, trace) : null;
    this.state = {
      ...this.state,
      trace: validTrace,
      spotlightId: validTrace?.kind === "spotlight" ? validTrace.nodeId : null,
    };
    await this.recompute(null, false);
  }

  async clearTrace(): Promise<void> {
    if (!this.state.trace && !this.state.spotlightId) return;
    this.state = {
      ...this.state,
      trace: null,
      spotlightId: null,
    };
    await this.recompute(null, false);
  }

  async cycleBlastRadius(nodeId?: string | null): Promise<void> {
    const rawId = nodeId ?? this.selectedNodeId;
    if (!rawId || !this.model) return;
    const fqn = asFqn(rawId);
    if (!this.model.elements[fqn]) return;

    const cur = this.state.trace;
    let nextTrace: TraceSpec | null;
    if (cur?.kind === "blast-radius" && cur.nodeId === fqn) {
      const order: readonly BlastDirection[] = [
        "downstream",
        "upstream",
        "both",
      ];
      const idx = order.indexOf(cur.direction);
      const nextDir = order[idx + 1];
      nextTrace = nextDir
        ? {
            kind: "blast-radius",
            nodeId: fqn,
            direction: nextDir,
            maxHops: cur.maxHops,
          }
        : null;
    } else {
      nextTrace = {
        kind: "blast-radius",
        nodeId: fqn,
        direction: "downstream",
        maxHops: 2,
      };
    }

    this.state = {
      ...this.state,
      trace: nextTrace,
      spotlightId: null,
    };
    await this.recompute(null, false);
  }

  async setBlastMaxHops(hops: number): Promise<void> {
    const cur = this.state.trace;
    if (cur?.kind !== "blast-radius") return;
    const clamped = Math.min(8, Math.max(1, Math.round(hops)));
    if (clamped === cur.maxHops) return;
    this.state = {
      ...this.state,
      trace: { ...cur, maxHops: clamped },
    };
    await this.recompute(null, false);
  }

  async applyPathTrace(
    fromId: string,
    toId: string,
    options: { readonly autoUnfurl?: boolean } = {},
  ): Promise<{ readonly reachable: boolean; readonly nodeCount: number }> {
    if (!this.model) return { reachable: false, nodeCount: 0 };
    const fromFqn = asFqn(fromId);
    const toFqn = asFqn(toId);
    if (!this.model.elements[fromFqn] || !this.model.elements[toFqn]) {
      return { reachable: false, nodeCount: 0 };
    }

    const traceSpec: TraceSpec = {
      kind: "path",
      fromId: fromFqn,
      toId: toFqn,
    };
    const atomicResult = computeAtomicTrace(this.model, traceSpec);
    const reachable = Boolean(atomicResult.pathFound);

    this.pushUndo();
    const shouldUnfurl = options.autoUnfurl !== false;
    const nextExpanded =
      shouldUnfurl && reachable
        ? computePathUnfurlExpansion(
            this.model,
            this.state.expandedIds,
            fromFqn,
            toFqn,
          )
        : this.state.expandedIds;

    let nextScope = this.state.rootScope;
    if (
      nextScope &&
      ((fromFqn !== nextScope && !fromFqn.startsWith(`${nextScope}.`)) ||
        (toFqn !== nextScope && !toFqn.startsWith(`${nextScope}.`)))
    ) {
      nextScope = null;
    }

    this.state = {
      ...this.state,
      rootScope: nextScope,
      expandedIds: nextExpanded,
      spotlightId: null,
      trace: traceSpec,
    };
    this.selectedEdgeId = null;
    this.selectedEdgeAnchor = null;
    await this.recompute(null, shouldUnfurl && reachable);
    return {
      reachable,
      nodeCount: atomicResult.nodeRoles.size,
    };
  }

  async setDiffOnlyChanges(onlyChanges: boolean): Promise<void> {
    if (!this.diffOverlay) return;
    if (Boolean(this.state.diffOnlyChanges) === onlyChanges) return;
    this.state = { ...this.state, diffOnlyChanges: onlyChanges };
    await this.recompute(null, false);
  }

  async jumpToChangedNode(reverse = false): Promise<Fqn | null> {
    const ids = this.diffOverlay?.changedNodeIds ?? [];
    if (ids.length === 0) return null;
    const curIdx = this.selectedNodeId ? ids.indexOf(this.selectedNodeId) : -1;
    const nextIdx =
      curIdx === -1
        ? reverse
          ? ids.length - 1
          : 0
        : (curIdx + (reverse ? -1 : 1) + ids.length) % ids.length;
    const targetId = ids[nextIdx];
    if (!targetId) return null;
    await this.revealAndFocusNode(targetId);
    return targetId;
  }

  exportSvg(options: SvgExportOptions = {}): string | null {
    if (!this.scene) return null;
    return renderSceneToSvg(this.scene, {
      theme: this.theme,
      ...options,
    });
  }

  jumpToSelectedSource(): boolean {
    if (!this.model || !this.onJumpToSource) return false;
    if (this.selectedNodeId) {
      const loc = this.model.elements[this.selectedNodeId]?.sourceLocation;
      if (loc) {
        this.onJumpToSource(loc, this.selectedNodeId);
        return true;
      }
    }
    if (this.selectedEdgeId && this.frontier) {
      const edge = this.frontier.edges.find((e) => e.id === this.selectedEdgeId);
      const loc = edge?.atomicRelations.find((r) => r.sourceLocation)?.sourceLocation;
      if (loc) {
        this.onJumpToSource(loc, this.selectedEdgeId);
        return true;
      }
    }
    return false;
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
      trace: null,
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
      trace: null,
    };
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

  zoom(mode: "in" | "out" | "reset"): void {
    this.zoomKeyboard(mode);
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

  destroy(): void {
    this.dispose();
  }

  dispose(): void {
    this.detachShortcutListener();
    if (this.ownsController && this.controller) {
      this.controller.dispose();
      this.controller = null;
      this.ownsController = false;
    }
    this.layoutClient.dispose();
    this.listeners.clear();
  }
}

/**
 * Mounts an interactive, framework-agnostic Unfurl architecture canvas onto any
 * `HTMLCanvasElement`. Defaults to `keyboardScope: "element"` and `syncUrlHash: false`
 * so embedded diagrams stay cleanly isolated from host applications.
 */
export function mountUnfurl(
  canvas: HTMLCanvasElement,
  options: MountUnfurlOptions = {},
): UnfurlSession {
  const { model, ...rest } = options;
  const session = new UnfurlSession({
    ...rest,
    keyboardScope: options.keyboardScope ?? "element",
    syncUrlHash: options.syncUrlHash ?? false,
  });
  session.attachCanvas(canvas);
  if (model) {
    void session.loadModel(model);
  }
  return session;
}
