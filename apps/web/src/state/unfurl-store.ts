import type {
  ArchDiffOverlay,
  ArchModel,
  CameraState,
  DiffRollupCounts,
  FocalAnchorKind,
  Fqn,
  FrontierGraph,
  LayoutDirection,
  LayoutScene,
  Point,
  Rect,
  TraceSpec,
  UnfurlState,
} from "@unfurl/contracts";
import type {
  CanvasThemeMode,
  KeyboardScope,
  SpatialDirection,
  SvgExportOptions,
  UnfurlCanvasController,
} from "@unfurl/renderer";
import {
  mountUnfurl,
  UnfurlSession,
  type ShortcutHostAction,
} from "@unfurl/sdk";

export interface StaticWorkspaceEntry {
  readonly id: string;
  readonly title: string;
  readonly subtitle?: string;
  readonly model: ArchModel;
  readonly baseModel?: ArchModel;
}

export interface StaticBundlePayload {
  readonly defaultWorkspaceId: string;
  readonly workspaces: readonly StaticWorkspaceEntry[];
}

export interface UnfurlSnapshot {
  readonly model: ArchModel | null;
  readonly diffOverlay: ArchDiffOverlay | null;
  readonly state: UnfurlState;
  readonly frontier: FrontierGraph | null;
  readonly scene: LayoutScene | null;
  readonly selectedNodeId: Fqn | null;
  readonly selectedEdgeId: string | null;
  readonly selectedEdgeAnchor: Point | null;
  readonly inspectorVisible: boolean;
  readonly viewsOpen: boolean;
  readonly wsMenuOpen: boolean;
  readonly helpOpen: boolean;
  readonly exportOpen: boolean;
  readonly pathTraceOpen: boolean;
  readonly staticWorkspaces: readonly StaticWorkspaceEntry[];
  readonly activeWorkspaceId: string | null;
  readonly theme: CanvasThemeMode;
  readonly minimapVisible: boolean;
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
    readonly trace: TraceSpec | null;
    readonly hasDiff: boolean;
    readonly diffSummary: DiffRollupCounts | null;
    readonly diffOnlyChanges: boolean;
    readonly rootScope: string | null;
    readonly inspectorVisible: boolean;
    readonly minimapVisible: boolean;
  };
  readonly getModel: () => ArchModel | null;
  readonly getCamera: () => CameraState | null;
  readonly getNodeScreenRect: (id: string) => Rect | null;
  readonly getNodeWorldRect: (id: string) => Rect | null;
  readonly getEdgeScreenMidpoint: (edgeId: string) => Point | null;
  readonly getMinimapRect: () => Rect | null;
  readonly exportSvg: (options?: SvgExportOptions) => string | null;
  readonly waitForIdle: () => Promise<void>;
  readonly mountEmbedded: (
    canvas: HTMLCanvasElement,
    model: ArchModel,
    keyboardScope?: KeyboardScope,
  ) => UnfurlSession;
}

declare global {
  interface Window {
    __UNFURL_TEST_API__?: UnfurlTestApi;
    __UNFURL_DISABLE_WORKER__?: boolean;
    __UNFURL_STATIC_BUNDLE__?: StaticBundlePayload;
  }
}

function createViteLayoutWorker(): Worker | null {
  if (typeof window !== "undefined" && window.__UNFURL_DISABLE_WORKER__) {
    return null;
  }
  if (typeof Worker === "undefined") return null;
  return new Worker(new URL("../worker/layout.worker.ts", import.meta.url), {
    type: "module",
  });
}

export class UnfurlStore {
  private readonly session: UnfurlSession;
  private readonly listeners = new Set<() => void>();

  private inspectorVisible = true;
  private viewsOpen = false;
  private wsMenuOpen = false;
  private helpOpen = false;
  private cmdKOpen = false;
  private exportOpen = false;
  private pathTraceOpen = false;
  private staticWorkspaces: readonly StaticWorkspaceEntry[] = [];
  private activeWorkspaceId: string | null = null;
  private snapshot: UnfurlSnapshot;

  constructor() {
    this.session = new UnfurlSession({
      syncUrlHash: true,
      keyboardScope: "window",
      shortcuts: true,
      worker: createViteLayoutWorker,
      isShortcutBlocked: () =>
        this.cmdKOpen ||
        this.helpOpen ||
        this.viewsOpen ||
        this.wsMenuOpen ||
        this.exportOpen ||
        this.pathTraceOpen,
      onShortcutAction: (action) => this.handleShortcutAction(action),
    });
    this.snapshot = this.makeSnapshot();
    this.session.subscribe(() => this.emit());
    this.exposeTestApi();
  }

  private handleShortcutAction(action: ShortcutHostAction): void {
    switch (action) {
      case "search":
        this.setCmdKOpen(!this.cmdKOpen);
        break;
      case "views":
        this.setViewsOpen(!this.viewsOpen);
        break;
      case "help":
        this.setHelpOpen(!this.helpOpen);
        break;
      case "toggle-inspector":
        this.setInspectorVisible(!this.inspectorVisible);
        break;
      case "export":
        this.setExportOpen(!this.exportOpen);
        break;
      case "path-trace":
        this.setPathTraceOpen(!this.pathTraceOpen);
        break;
      case "jump-source":
        break;
    }
  }

  private makeSnapshot(): UnfurlSnapshot {
    const s = this.session.getSnapshot();
    return {
      model: s.model,
      diffOverlay: s.diffOverlay,
      state: s.state,
      frontier: s.frontier,
      scene: s.scene,
      selectedNodeId: s.selectedNodeId,
      selectedEdgeId: s.selectedEdgeId,
      selectedEdgeAnchor: s.selectedEdgeAnchor,
      inspectorVisible: this.inspectorVisible,
      viewsOpen: this.viewsOpen,
      wsMenuOpen: this.wsMenuOpen,
      helpOpen: this.helpOpen,
      exportOpen: this.exportOpen,
      pathTraceOpen: this.pathTraceOpen,
      staticWorkspaces: this.staticWorkspaces,
      activeWorkspaceId: this.activeWorkspaceId,
      theme: s.theme,
      minimapVisible: s.minimapVisible,
      cmdKOpen: this.cmdKOpen,
      loading: s.loading,
      error: s.error,
      warning: s.warning,
      canUndo: s.canUndo,
      canRedo: s.canRedo,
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

  attachCanvas(canvas: HTMLCanvasElement): () => void {
    this.session.attachCanvas(canvas);
    return () => {
      this.session.detachCanvas();
    };
  }

  attachController(controller: UnfurlCanvasController | null): void {
    this.session.attachController(controller);
  }

  async initStaticBundle(bundle: StaticBundlePayload): Promise<void> {
    this.staticWorkspaces = bundle.workspaces;
    let initialId = bundle.defaultWorkspaceId;
    if (typeof window !== "undefined") {
      const wsParam = new URLSearchParams(window.location.search).get("ws");
      if (wsParam && bundle.workspaces.some((w) => w.id === wsParam)) {
        initialId = wsParam;
      }
    }
    const target =
      bundle.workspaces.find((w) => w.id === initialId) ?? bundle.workspaces[0];
    if (!target) {
      this.setError("Static bundle contains zero workspaces");
      return;
    }
    this.activeWorkspaceId = target.id;
    this.emit();
    if (target.baseModel) {
      await this.session.loadDiffModels(target.baseModel, target.model);
    } else {
      await this.session.loadModel(target.model);
    }
  }

  async switchStaticWorkspace(workspaceId: string): Promise<void> {
    const target = this.staticWorkspaces.find((w) => w.id === workspaceId);
    if (!target) return;
    this.activeWorkspaceId = target.id;
    this.closeAllModals();
    if (typeof window !== "undefined" && window.location.protocol !== "file:") {
      const url = new URL(window.location.href);
      url.searchParams.set("ws", target.id);
      url.hash = "";
      window.history.replaceState(null, "", url.toString());
    }
    this.emit();
    if (target.baseModel) {
      await this.session.loadDiffModels(target.baseModel, target.model);
    } else {
      await this.session.loadModel(target.model);
    }
  }

  async loadModel(
    model: ArchModel,
    warning: string | null = null,
  ): Promise<void> {
    await this.session.loadModel(model, warning);
  }

  async loadDiffModels(
    baseModel: ArchModel,
    headModel: ArchModel,
    warning: string | null = null,
  ): Promise<ArchDiffOverlay> {
    return await this.session.loadDiffModels(baseModel, headModel, warning);
  }

  async clearDiff(): Promise<void> {
    await this.session.clearDiff();
  }

  async setDiffOnlyChanges(onlyChanges: boolean): Promise<void> {
    await this.session.setDiffOnlyChanges(onlyChanges);
  }

  async jumpToChangedNode(reverse = false): Promise<Fqn | null> {
    return await this.session.jumpToChangedNode(reverse);
  }

  async applyHash(hash: string): Promise<void> {
    await this.session.applyHash(hash);
  }

  setError(message: string): void {
    this.session.setError(message);
  }

  selectNode(nodeId: Fqn | null): void {
    this.session.selectNode(nodeId);
  }

  selectEdge(edgeId: string | null, anchorScreen: Point | null): void {
    this.session.selectEdge(edgeId, anchorScreen);
  }

  moveFocusSpatial(direction: SpatialDirection): void {
    this.session.moveFocusSpatial(direction);
  }

  cycleFocusSequential(reverse = false): void {
    this.session.cycleFocusSequential(reverse);
  }

  climbFocusToParent(): void {
    this.session.climbFocusToParent();
  }

  async enterFocusFirstChild(): Promise<void> {
    await this.session.enterFocusFirstChild();
  }

  cycleIncidentEdges(reverse = false): void {
    this.session.cycleIncidentEdges(reverse);
  }

  async collapseFocusedOrParent(): Promise<void> {
    await this.session.collapseFocusedOrParent();
  }

  async toggleUnfurl(
    nodeId: Fqn,
    anchorKind: FocalAnchorKind = "center",
    options: { readonly preserveSelection?: boolean } = {},
  ): Promise<void> {
    await this.session.toggleUnfurl(nodeId, anchorKind, options);
  }

  async unfurlSubtree(
    nodeId: Fqn,
    options: { readonly preserveSelection?: boolean } = {},
  ): Promise<void> {
    await this.session.unfurlSubtree(nodeId, options);
  }

  async unfurlEdgeEndpoints(
    edgeId: string,
    atomicRelationId?: string,
  ): Promise<void> {
    await this.session.unfurlEdgeEndpoints(edgeId, atomicRelationId);
  }

  async revealAndFocusNode(targetId: Fqn): Promise<void> {
    this.cmdKOpen = false;
    await this.session.revealAndFocusNode(targetId);
  }

  async enterScope(scopeId: Fqn | null): Promise<void> {
    await this.session.enterScope(scopeId);
  }

  async exitScopeOneLevel(): Promise<void> {
    await this.session.exitScopeOneLevel();
  }

  async toggleSpotlight(nodeId: Fqn | null): Promise<void> {
    await this.session.toggleSpotlight(nodeId);
  }

  async cycleBlastRadius(nodeId?: Fqn | null): Promise<void> {
    await this.session.cycleBlastRadius(nodeId);
  }

  async setBlastMaxHops(hops: number): Promise<void> {
    await this.session.setBlastMaxHops(hops);
  }

  async applyPathTrace(
    fromId: Fqn,
    toId: Fqn,
  ): Promise<{ readonly reachable: boolean; readonly nodeCount: number }> {
    const res = await this.session.applyPathTrace(fromId, toId);
    if (res.reachable) {
      this.pathTraceOpen = false;
      this.emit();
    }
    return res;
  }

  async clearTrace(): Promise<void> {
    await this.session.clearTrace();
  }

  exportSvg(options?: SvgExportOptions): string | null {
    return this.session.exportSvg(options);
  }

  async setDirection(direction: LayoutDirection): Promise<void> {
    await this.session.setDirection(direction);
  }

  async collapseAll(): Promise<void> {
    await this.session.collapseAll();
  }

  async applyPreset(presetId: string): Promise<void> {
    this.viewsOpen = false;
    await this.session.applyPreset(presetId);
  }

  fitView(): void {
    this.session.fitView();
  }

  zoomKeyboard(mode: "in" | "out" | "reset"): void {
    this.session.zoomKeyboard(mode);
  }

  setTheme(mode: CanvasThemeMode): void {
    this.session.setTheme(mode);
  }

  setMinimapVisible(visible: boolean): void {
    this.session.setMinimapVisible(visible);
  }

  toggleMinimap(): void {
    this.session.toggleMinimap();
  }

  private closeAllModals(): void {
    this.cmdKOpen = false;
    this.viewsOpen = false;
    this.wsMenuOpen = false;
    this.helpOpen = false;
    this.exportOpen = false;
    this.pathTraceOpen = false;
  }

  setCmdKOpen(open: boolean): void {
    if (open) this.closeAllModals();
    this.cmdKOpen = open;
    this.emit();
  }

  setViewsOpen(open: boolean): void {
    if (open) this.closeAllModals();
    this.viewsOpen = open;
    this.emit();
  }

  setWsMenuOpen(open: boolean): void {
    if (open) this.closeAllModals();
    this.wsMenuOpen = open;
    this.emit();
  }

  setHelpOpen(open: boolean): void {
    if (open) this.closeAllModals();
    this.helpOpen = open;
    this.emit();
  }

  setExportOpen(open: boolean): void {
    if (open) this.closeAllModals();
    this.exportOpen = open;
    this.emit();
  }

  setPathTraceOpen(open: boolean): void {
    if (open) this.closeAllModals();
    this.pathTraceOpen = open;
    this.emit();
  }

  setInspectorVisible(visible: boolean): void {
    this.inspectorVisible = visible;
    this.emit();
  }

  async undo(): Promise<void> {
    await this.session.undo();
  }

  async redo(): Promise<void> {
    await this.session.redo();
  }

  exposeTestApi(): void {
    if (typeof window === "undefined") return;
    window.__UNFURL_TEST_API__ = {
      getSnapshot: () => {
        const s = this.session.getSnapshot();
        const modes: Record<string, string> = {};
        if (s.frontier) {
          for (const id of s.frontier.orderedNodeIds) {
            modes[id] = s.frontier.nodes[id]!.mode;
          }
        }
        return {
          loaded: s.model !== null && s.scene !== null && !s.layoutInFlight,
          expandedIds: [...s.state.expandedIds].sort(),
          visibleNodeIds: s.frontier ? [...s.frontier.orderedNodeIds] : [],
          visibleNodeModes: modes,
          visibleEdgeIds: s.frontier ? s.frontier.edges.map((e) => e.id) : [],
          selectedNodeId: s.selectedNodeId,
          selectedEdgeId: s.selectedEdgeId,
          spotlightId: s.state.spotlightId,
          trace: s.state.trace ?? null,
          hasDiff: s.diffOverlay !== null,
          diffSummary: s.diffOverlay?.summary ?? null,
          diffOnlyChanges: Boolean(s.state.diffOnlyChanges),
          rootScope: s.state.rootScope,
          inspectorVisible: this.inspectorVisible,
          minimapVisible: s.minimapVisible,
        };
      },
      getModel: () => this.session.getSnapshot().model,
      getCamera: () => this.session.getCamera(),
      getNodeScreenRect: (id: string) => this.session.getNodeScreenRect(id),
      getNodeWorldRect: (id: string) => this.session.getNodeWorldRect(id),
      getEdgeScreenMidpoint: (edgeId: string) =>
        this.session.getEdgeScreenMidpoint(edgeId),
      getMinimapRect: () => this.session.getMinimapScreenRect(),
      exportSvg: (options?: SvgExportOptions) => this.session.exportSvg(options),
      waitForIdle: () => this.session.waitForIdle(),
      mountEmbedded: (canvas, model, keyboardScope = "element") =>
        mountUnfurl(canvas, { model, keyboardScope }),
    };
  }

  dispose(): void {
    this.session.dispose();
  }
}
