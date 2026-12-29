import { useEffect, useRef, useSyncExternalStore } from "react";
import type { ArchModel } from "@unfurl/contracts";
import { UnfurlCanvasController } from "@unfurl/renderer";
import { UnfurlStore } from "../state/unfurl-store.ts";
import { CommandSearchModal } from "./CommandSearchModal.tsx";
import { EdgeUnfurlPopover } from "./EdgeUnfurlPopover.tsx";
import { ExportModal } from "./ExportModal.tsx";
import { NodeInspectorHud } from "./NodeInspectorHud.tsx";
import { PathTraceModal } from "./PathTraceModal.tsx";
import { ShortcutSheetModal } from "./ShortcutSheetModal.tsx";
import { TopBarHud } from "./TopBarHud.tsx";
import { TraceStatusBar } from "./TraceStatusBar.tsx";

const defaultStore = new UnfurlStore();

export function App({ store = defaultStore }: { readonly store?: UnfurlStore }) {
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // Mount Canvas 2D renderer controller
  useEffect(() => {
    store.exposeTestApi();
    const canvas = canvasRef.current;
    if (!canvas) return;

    const controller = new UnfurlCanvasController(
      canvas,
      {
        onSelectNode: (id) => store.selectNode(id),
        onSelectEdge: (id, anchor) => store.selectEdge(id, anchor),
        onUnfurlNode: (id, anchorKind) => void store.toggleUnfurl(id, anchorKind),
        onUnfurlSubtree: (id) => void store.unfurlSubtree(id),
        onEnterScope: (id) => void store.enterScope(id),
      },
      { keyboardScope: "window" },
    );

    store.attachController(controller);
    return () => {
      store.attachController(null);
      controller.dispose();
    };
  }, [store]);

  // Load static bundle (offline/Pages) OR fetch ArchModel + subscribe to live updates
  useEffect(() => {
    let active = true;

    if (typeof window !== "undefined" && window.__UNFURL_STATIC_BUNDLE__) {
      void store.initStaticBundle(window.__UNFURL_STATIC_BUNDLE__);
      return () => {
        active = false;
      };
    }

    async function applyPayload(payload: {
      model?: ArchModel;
      baseModel?: ArchModel | null;
      warning?: string | null;
      error?: string;
    }) {
      if (!active) return;
      if (payload.model && payload.baseModel) {
        await store.loadDiffModels(
          payload.baseModel,
          payload.model,
          payload.warning ?? null,
        );
      } else if (payload.model) {
        await store.loadModel(payload.model, payload.warning ?? null);
      } else {
        store.setError(payload.error ?? "No model payload returned");
      }
    }

    async function fetchInitial() {
      try {
        const res = await fetch("/api/model");
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const payload = (await res.json()) as {
          model?: ArchModel;
          baseModel?: ArchModel | null;
          warning?: string | null;
          error?: string;
        };
        await applyPayload(payload);
      } catch (err) {
        if (!active) return;
        store.setError(err instanceof Error ? err.message : String(err));
      }
    }

    void fetchInitial();

    if (import.meta.hot) {
      import.meta.hot.on(
        "unfurl:model-update",
        (data: {
          model: ArchModel;
          baseModel?: ArchModel | null;
          warning?: string | null;
        }) => {
          if (active && data?.model) {
            void applyPayload(data);
          }
        },
      );
    }

    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let reconnectDelay = 500;
    let hasConnectedOnce = false;

    const connectWs = () => {
      if (!active || import.meta.hot || typeof window === "undefined") return;
      if (window.location.protocol === "file:") return;
      try {
        const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
        const socket = new WebSocket(`${proto}//${window.location.host}/api/ws`);
        ws = socket;
        socket.onopen = () => {
          reconnectDelay = 500;
          if (hasConnectedOnce && active) {
            void fetchInitial();
          }
          hasConnectedOnce = true;
        };
        socket.onmessage = (event) => {
          try {
            const msg = JSON.parse(String(event.data)) as {
              type?: string;
              model?: ArchModel;
              baseModel?: ArchModel | null;
              warning?: string | null;
            };
            if (active && msg.type === "model:update" && msg.model) {
              void applyPayload(msg);
            }
          } catch {
            // Ignore malformed messages
          }
        };
        socket.onclose = () => {
          if (!active) return;
          reconnectTimer = setTimeout(() => {
            reconnectDelay = Math.min(4000, reconnectDelay * 2);
            connectWs();
          }, reconnectDelay);
        };
      } catch {
        // Ignore if WS unavailable
      }
    };

    connectWs();

    return () => {
      active = false;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [store]);

  // Complete pure keyboard-first command dispatch
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const snap = store.getSnapshot();
      const key = e.key;
      const lower = key.toLowerCase();

      // Always allow Cmd+K / Ctrl+K
      if ((e.metaKey || e.ctrlKey) && lower === "k") {
        e.preventDefault();
        store.setCmdKOpen(!snap.cmdKOpen);
        return;
      }

      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }

      // Let open modals handle their own keystrokes except Esc & ?
      if (snap.cmdKOpen || snap.pathTraceOpen || snap.exportOpen) {
        return;
      }

      if (snap.helpOpen) {
        if (key === "Escape" || key === "?") {
          e.preventDefault();
          store.setHelpOpen(false);
        }
        return;
      }

      if (snap.viewsOpen) {
        return;
      }

      // Undo / Redo
      if ((e.metaKey || e.ctrlKey) && lower === "z") {
        e.preventDefault();
        if (e.shiftKey) {
          void store.redo();
        } else {
          void store.undo();
        }
        return;
      }

      // Focus selected container as rootScope (Cmd+Enter / Ctrl+Enter)
      if ((e.metaKey || e.ctrlKey) && key === "Enter") {
        if (snap.selectedNodeId) {
          e.preventDefault();
          void store.enterScope(snap.selectedNodeId);
        }
        return;
      }

      // Alt+Enter -> recursive subtree unfurl
      if (e.altKey && key === "Enter") {
        if (snap.selectedNodeId) {
          e.preventDefault();
          void store.unfurlSubtree(snap.selectedNodeId, {
            preserveSelection: true,
          });
        }
        return;
      }

      if (e.metaKey || e.ctrlKey || e.altKey) {
        return;
      }

      if (key === "Escape") {
        if (snap.selectedEdgeId) {
          store.selectEdge(null, null);
        } else if (snap.selectedNodeId) {
          store.selectNode(null);
        } else if (snap.state.trace || snap.state.spotlightId) {
          void store.clearTrace();
        }
        return;
      }

      // Search (/) & Shortcuts (?) & Views (V) & Path Trace (P) & Export (X)
      if (key === "/") {
        e.preventDefault();
        store.setCmdKOpen(true);
        return;
      }
      if (key === "?") {
        e.preventDefault();
        store.setHelpOpen(true);
        return;
      }
      if (lower === "v" && (snap.model?.presets.length ?? 0) > 0) {
        e.preventDefault();
        store.setViewsOpen(true);
        return;
      }
      if (lower === "p") {
        e.preventDefault();
        store.setPathTraceOpen(true);
        return;
      }
      if (lower === "x") {
        e.preventDefault();
        store.setExportOpen(true);
        return;
      }
      if (lower === "a") {
        if (snap.selectedNodeId) {
          e.preventDefault();
          void store.cycleBlastRadius(snap.selectedNodeId);
          return;
        }
        if (snap.state.trace?.kind === "blast-radius") {
          e.preventDefault();
          void store.clearTrace();
          return;
        }
      }
      if (lower === "m" && snap.diffOverlay) {
        e.preventDefault();
        void store.setDiffOnlyChanges(!snap.state.diffOnlyChanges);
        return;
      }
      if (lower === "n" && snap.diffOverlay) {
        e.preventDefault();
        void store.jumpToChangedNode(e.shiftKey);
        return;
      }

      // Tab / Shift+Tab sequential node or edge cycle
      if (key === "Tab") {
        e.preventDefault();
        store.cycleFocusSequential(e.shiftKey);
        return;
      }

      // 2D spatial node navigation (unmodified H/J/K/L; Shift+HJKL pans camera in controller)
      if (!e.shiftKey) {
        if (lower === "h") {
          e.preventDefault();
          store.moveFocusSpatial("LEFT");
          return;
        }
        if (lower === "l") {
          e.preventDefault();
          store.moveFocusSpatial("RIGHT");
          return;
        }
        if (lower === "k") {
          e.preventDefault();
          store.moveFocusSpatial("UP");
          return;
        }
        if (lower === "j") {
          e.preventDefault();
          store.moveFocusSpatial("DOWN");
          return;
        }
      }

      // Hierarchy climb ([ = parent, ] = first child)
      if (key === "[") {
        e.preventDefault();
        store.climbFocusToParent();
        return;
      }
      if (key === "]") {
        e.preventDefault();
        void store.enterFocusFirstChild();
        return;
      }

      // Enter / O -> unfurl selected edge endpoints OR toggle unfurl/refurl on selected node
      if (key === "Enter" || (!e.shiftKey && lower === "o")) {
        if (snap.selectedEdgeId) {
          e.preventDefault();
          void store.unfurlEdgeEndpoints(snap.selectedEdgeId);
          return;
        }
        if (snap.selectedNodeId) {
          e.preventDefault();
          const mode = snap.frontier?.nodes[snap.selectedNodeId]?.mode;
          void store.toggleUnfurl(
            snap.selectedNodeId,
            mode === "container" ? "top-left" : "center",
            { preserveSelection: true },
          );
          return;
        }
      }

      // E / Shift+E -> cycle incident edges & open Edge-Unfurl popover
      if (lower === "e") {
        e.preventDefault();
        store.cycleIncidentEdges(e.shiftKey);
        return;
      }

      // C / Shift+C -> collapse selected container (or parent) / collapse all
      if (lower === "c") {
        e.preventDefault();
        if (e.shiftKey) {
          void store.collapseAll();
        } else {
          void store.collapseFocusedOrParent();
        }
        return;
      }

      // Backspace -> exit scope one level up
      if (key === "Backspace" && snap.state.rootScope) {
        e.preventDefault();
        void store.exitScopeOneLevel();
        return;
      }

      // Zoom & Fit
      if (key === "=" || key === "+") {
        e.preventDefault();
        store.zoomKeyboard("in");
        return;
      }
      if (key === "-") {
        e.preventDefault();
        store.zoomKeyboard("out");
        return;
      }
      if (key === "0") {
        e.preventDefault();
        store.zoomKeyboard("reset");
        return;
      }
      if (lower === "f") {
        e.preventDefault();
        store.fitView();
        return;
      }

      // Spotlight, Direction, Theme, Inspector toggle
      if (lower === "s" && snap.selectedNodeId) {
        e.preventDefault();
        void store.toggleSpotlight(snap.selectedNodeId);
        return;
      }
      if (lower === "d") {
        e.preventDefault();
        void store.setDirection(
          snap.state.direction === "RIGHT" ? "DOWN" : "RIGHT",
        );
        return;
      }
      if (lower === "t") {
        e.preventDefault();
        store.setTheme(snap.theme === "dark" ? "light" : "dark");
        return;
      }
      if (lower === "i") {
        e.preventDefault();
        store.setInspectorVisible(!snap.inspectorVisible);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    const onHashChange = () => {
      void store.applyHash(window.location.hash);
    };
    window.addEventListener("hashchange", onHashChange);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("hashchange", onHashChange);
    };
  }, [store]);

  return (
    <div className="unfurl-shell" data-theme={snapshot.theme}>
      <canvas
        ref={canvasRef}
        className="unfurl-canvas"
        data-testid="unfurl-canvas"
      />

      <TopBarHud snapshot={snapshot} store={store} />
      <TraceStatusBar snapshot={snapshot} store={store} />
      <EdgeUnfurlPopover snapshot={snapshot} store={store} />
      <NodeInspectorHud snapshot={snapshot} store={store} />
      <CommandSearchModal snapshot={snapshot} store={store} />
      <PathTraceModal snapshot={snapshot} store={store} />
      <ExportModal snapshot={snapshot} store={store} />
      <ShortcutSheetModal snapshot={snapshot} store={store} />

      {snapshot.error && (
        <div className="hud-surface status-banner" role="alert">
          Model load error: {snapshot.error}
        </div>
      )}

      {!snapshot.error && snapshot.warning && (
        <div className="hud-surface status-banner">
          Warning (showing last valid model): {snapshot.warning}
        </div>
      )}
    </div>
  );
}
