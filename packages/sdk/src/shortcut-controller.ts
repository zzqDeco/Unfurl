import type {
  ArchDiffOverlay,
  ArchModel,
  FocalAnchorKind,
  Fqn,
  FrontierGraph,
  LayoutDirection,
  UnfurlState,
} from "@unfurl/contracts";
import type { CanvasThemeMode, SpatialDirection } from "@unfurl/renderer";

export type ShortcutHostAction =
  | "search"
  | "views"
  | "help"
  | "toggle-inspector"
  | "export"
  | "path-trace"
  | "jump-source";

export interface ShortcutSessionHost {
  readonly getModel: () => ArchModel | null;
  readonly getDiffOverlay: () => ArchDiffOverlay | null;
  readonly getState: () => UnfurlState;
  readonly getFrontier: () => FrontierGraph | null;
  readonly getSelectedNodeId: () => Fqn | null;
  readonly getSelectedEdgeId: () => string | null;
  readonly getTheme: () => CanvasThemeMode;
  readonly selectNode: (nodeId: string | null) => void;
  readonly selectEdge: (edgeId: string | null, anchor: null) => void;
  readonly clearTrace: () => Promise<void>;
  readonly cycleBlastRadius: (nodeId?: string | null) => Promise<void>;
  readonly setDiffOnlyChanges: (onlyChanges: boolean) => Promise<void>;
  readonly jumpToChangedNode: (reverse?: boolean) => Promise<Fqn | null>;
  readonly jumpToSelectedSource: () => boolean;
  readonly undo: () => Promise<void>;
  readonly redo: () => Promise<void>;
  readonly enterScope: (scopeId: string | null) => Promise<void>;
  readonly exitScopeOneLevel: () => Promise<void>;
  readonly unfurlSubtree: (
    nodeId: string,
    options?: { readonly preserveSelection?: boolean },
  ) => Promise<void>;
  readonly toggleUnfurl: (
    nodeId: string,
    anchorKind?: FocalAnchorKind,
    options?: { readonly preserveSelection?: boolean },
  ) => Promise<void>;
  readonly unfurlEdgeEndpoints: (edgeId: string) => Promise<void>;
  readonly cycleFocusSequential: (reverse?: boolean) => void;
  readonly moveFocusSpatial: (direction: SpatialDirection) => void;
  readonly climbFocusToParent: () => void;
  readonly enterFocusFirstChild: () => Promise<void>;
  readonly cycleIncidentEdges: (reverse?: boolean) => void;
  readonly collapseFocusedOrParent: () => Promise<void>;
  readonly collapseAll: () => Promise<void>;
  readonly zoomKeyboard: (mode: "in" | "out" | "reset") => void;
  readonly fitView: () => void;
  readonly toggleSpotlight: (nodeId: string | null) => Promise<void>;
  readonly setDirection: (direction: LayoutDirection) => Promise<void>;
  readonly setTheme: (mode: CanvasThemeMode) => void;
  readonly toggleMinimap: () => void;
}

export interface ShortcutDispatchOptions {
  readonly isShortcutBlocked?: (event: KeyboardEvent) => boolean;
  readonly onShortcutAction?: (action: ShortcutHostAction) => void;
}

/**
 * Single canonical keyboard workflow engine shared by `@unfurl/sdk` embeds, Web Studio,
 * and VS Code Webviews.
 */
export function handleSessionShortcutKeyDown(
  e: KeyboardEvent,
  host: ShortcutSessionHost,
  options: ShortcutDispatchOptions,
): void {
  const key = e.key;
  const lower = key.toLowerCase();

  // Always allow Cmd+K / Ctrl+K to open/toggle search even when an input or modal is open
  if ((e.metaKey || e.ctrlKey) && lower === "k") {
    if (options.onShortcutAction) {
      e.preventDefault();
      options.onShortcutAction("search");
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

  if (options.isShortcutBlocked?.(e)) {
    return;
  }

  const state = host.getState();
  const model = host.getModel();
  const diffOverlay = host.getDiffOverlay();
  const selectedNodeId = host.getSelectedNodeId();
  const selectedEdgeId = host.getSelectedEdgeId();

  if ((e.metaKey || e.ctrlKey) && lower === "z") {
    e.preventDefault();
    if (e.shiftKey) {
      void host.redo();
    } else {
      void host.undo();
    }
    return;
  }

  if ((e.metaKey || e.ctrlKey) && key === "Enter") {
    if (selectedNodeId) {
      e.preventDefault();
      void host.enterScope(selectedNodeId);
    }
    return;
  }

  if (e.altKey && key === "Enter") {
    if (selectedNodeId) {
      e.preventDefault();
      void host.unfurlSubtree(selectedNodeId, {
        preserveSelection: true,
      });
    }
    return;
  }

  if (e.metaKey || e.ctrlKey || e.altKey) return;

  if (key === "Escape") {
    if (selectedEdgeId) {
      host.selectEdge(null, null);
    } else if (selectedNodeId) {
      host.selectNode(null);
    } else if (state.trace || state.spotlightId) {
      void host.clearTrace();
    }
    return;
  }

  if (key === "/" && options.onShortcutAction) {
    e.preventDefault();
    options.onShortcutAction("search");
    return;
  }
  if (key === "?" && options.onShortcutAction) {
    e.preventDefault();
    options.onShortcutAction("help");
    return;
  }
  if (
    lower === "v" &&
    (model?.presets.length ?? 0) > 0 &&
    options.onShortcutAction
  ) {
    e.preventDefault();
    options.onShortcutAction("views");
    return;
  }
  if (lower === "i" && options.onShortcutAction) {
    e.preventDefault();
    options.onShortcutAction("toggle-inspector");
    return;
  }
  if (lower === "x" && options.onShortcutAction) {
    e.preventDefault();
    options.onShortcutAction("export");
    return;
  }
  if (lower === "p" && options.onShortcutAction) {
    e.preventDefault();
    options.onShortcutAction("path-trace");
    return;
  }
  if (lower === "a") {
    if (selectedNodeId) {
      e.preventDefault();
      void host.cycleBlastRadius(selectedNodeId);
      return;
    }
    if (state.trace?.kind === "blast-radius") {
      e.preventDefault();
      void host.clearTrace();
      return;
    }
  }
  if (lower === "m") {
    if (!e.shiftKey && diffOverlay) {
      e.preventDefault();
      void host.setDiffOnlyChanges(!state.diffOnlyChanges);
      return;
    }
    e.preventDefault();
    host.toggleMinimap();
    return;
  }
  if (lower === "n" && diffOverlay) {
    e.preventDefault();
    void host.jumpToChangedNode(e.shiftKey);
    return;
  }
  if (lower === "g") {
    if (host.jumpToSelectedSource()) {
      e.preventDefault();
      return;
    }
    if (options.onShortcutAction) {
      e.preventDefault();
      options.onShortcutAction("jump-source");
      return;
    }
  }

  if (key === "Tab") {
    e.preventDefault();
    host.cycleFocusSequential(e.shiftKey);
    return;
  }

  if (!e.shiftKey) {
    if (lower === "h") {
      e.preventDefault();
      host.moveFocusSpatial("LEFT");
      return;
    }
    if (lower === "l") {
      e.preventDefault();
      host.moveFocusSpatial("RIGHT");
      return;
    }
    if (lower === "k") {
      e.preventDefault();
      host.moveFocusSpatial("UP");
      return;
    }
    if (lower === "j") {
      e.preventDefault();
      host.moveFocusSpatial("DOWN");
      return;
    }
  }

  if (key === "[") {
    e.preventDefault();
    host.climbFocusToParent();
    return;
  }
  if (key === "]") {
    e.preventDefault();
    void host.enterFocusFirstChild();
    return;
  }

  if (key === "Enter" || (!e.shiftKey && lower === "o")) {
    if (selectedEdgeId) {
      e.preventDefault();
      void host.unfurlEdgeEndpoints(selectedEdgeId);
      return;
    }
    if (selectedNodeId) {
      e.preventDefault();
      const mode = host.getFrontier()?.nodes[selectedNodeId]?.mode;
      void host.toggleUnfurl(
        selectedNodeId,
        mode === "container" ? "top-left" : "center",
        { preserveSelection: true },
      );
      return;
    }
  }

  if (lower === "e") {
    e.preventDefault();
    host.cycleIncidentEdges(e.shiftKey);
    return;
  }

  if (lower === "c") {
    e.preventDefault();
    if (e.shiftKey) {
      void host.collapseAll();
    } else {
      void host.collapseFocusedOrParent();
    }
    return;
  }

  if (key === "Backspace" && state.rootScope) {
    e.preventDefault();
    void host.exitScopeOneLevel();
    return;
  }

  if (key === "=" || key === "+") {
    e.preventDefault();
    host.zoomKeyboard("in");
    return;
  }
  if (key === "-") {
    e.preventDefault();
    host.zoomKeyboard("out");
    return;
  }
  if (key === "0") {
    e.preventDefault();
    host.zoomKeyboard("reset");
    return;
  }
  if (lower === "f") {
    e.preventDefault();
    host.fitView();
    return;
  }

  if (lower === "s" && selectedNodeId) {
    e.preventDefault();
    void host.toggleSpotlight(selectedNodeId);
    return;
  }
  if (lower === "d") {
    e.preventDefault();
    void host.setDirection(state.direction === "RIGHT" ? "DOWN" : "RIGHT");
    return;
  }
  if (lower === "t") {
    e.preventDefault();
    host.setTheme(host.getTheme() === "dark" ? "light" : "dark");
  }
}
