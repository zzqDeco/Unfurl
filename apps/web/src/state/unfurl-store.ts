import type {
  ArchModel,
  CameraState,
  FocalAnchorKind,
  Fqn,
  FrontierGraph,
  LayoutDirection,
  LayoutScene,
  Point,
  Rect,
  UnfurlState,
} from "@unfurl/contracts";
import type {
  CanvasThemeMode,
  KeyboardScope,
  SpatialDirection,
  UnfurlCanvasController,
} from "@unfurl/renderer";
import { mountUnfurl, UnfurlSession } from "@unfurl/sdk";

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
  readonly getModel: () => ArchModel | null;
  readonly getCamera: () => CameraState | null;
  readonly getNodeScreenRect: (id: string) => Rect | null;
  readonly getNodeWorldRect: (id: string) => Rect | null;
  readonly getEdgeScreenMidpoint: (edgeId: string) => Point | null;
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
  }
}

function createViteLayoutWorker(): Worker | null {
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
  private helpOpen = false;
  private cmdKOpen = false;
  private snapshot: UnfurlSnapshot;

  constructor() {
    this.session = new UnfurlSession({
      syncUrlHash: true,
      keyboardScope: "window",
      shortcuts: false, // Studio HUD modals coordinate keyboard dispatch in App.tsx
      worker: createViteLayoutWorker,
    });
    this.snapshot = this.makeSnapshot();
    this.session.subscribe(() => this.emit());
    this.exposeTestApi();
  }

  private makeSnapshot(): UnfurlSnapshot {
    const s = this.session.getSnapshot();
    return {
      model: s.model,
      state: s.state,
      frontier: s.frontier,
      scene: s.scene,
      selectedNodeId: s.selectedNodeId,
      selectedEdgeId: s.selectedEdgeId,
      selectedEdgeAnchor: s.selectedEdgeAnchor,
      inspectorVisible: this.inspectorVisible,
      viewsOpen: this.viewsOpen,
      helpOpen: this.helpOpen,
      theme: s.theme,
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

  attachController(controller: UnfurlCanvasController | null): void {
    this.session.attachController(controller);
  }

  async loadModel(
    model: ArchModel,
    warning: string | null = null,
  ): Promise<void> {
    await this.session.loadModel(model, warning);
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
          rootScope: s.state.rootScope,
          inspectorVisible: this.inspectorVisible,
        };
      },
      getModel: () => this.session.getSnapshot().model,
      getCamera: () => this.session.getCamera(),
      getNodeScreenRect: (id: string) => this.session.getNodeScreenRect(id),
      getNodeWorldRect: (id: string) => this.session.getNodeWorldRect(id),
      getEdgeScreenMidpoint: (edgeId: string) =>
        this.session.getEdgeScreenMidpoint(edgeId),
      waitForIdle: () => this.session.waitForIdle(),
      mountEmbedded: (canvas, model, keyboardScope = "element") =>
        mountUnfurl(canvas, { model, keyboardScope }),
    };
  }

  dispose(): void {
    this.session.dispose();
  }
}
