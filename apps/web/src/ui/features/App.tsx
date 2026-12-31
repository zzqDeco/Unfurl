import {
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type CSSProperties,
} from "react";
import type { ArchModel } from "@unfurl/contracts";
import { toCssVariables } from "@unfurl/renderer";
import { UnfurlStore } from "../../state/unfurl-store.ts";
import { HudSurface } from "../primitives/HudPrimitives.tsx";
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
  const themeVars = useMemo(
    () => toCssVariables(snapshot.theme),
    [snapshot.theme],
  );

  // Sync canonical headless design tokens onto :root CSS variables
  useEffect(() => {
    const root = document.documentElement;
    for (const [prop, val] of Object.entries(themeVars)) {
      root.style.setProperty(prop, val);
    }
  }, [themeVars]);

  // Mount Canvas 2D renderer + canonical SDK shortcut controller (StrictMode safe)
  useEffect(() => {
    store.exposeTestApi();
    const canvas = canvasRef.current;
    if (!canvas) return;
    return store.attachCanvas(canvas);
  }, [store]);

  // Sync browser URL hash navigation back into session state
  useEffect(() => {
    const onHashChange = () => {
      void store.applyHash(window.location.hash);
    };
    window.addEventListener("hashchange", onHashChange);
    return () => {
      window.removeEventListener("hashchange", onHashChange);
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

  return (
    <div
      className="unfurl-shell"
      data-theme={snapshot.theme}
      style={themeVars as CSSProperties}
    >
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
        <HudSurface className="status-banner" role="alert">
          Model load error: {snapshot.error}
        </HudSurface>
      )}

      {!snapshot.error && snapshot.warning && (
        <HudSurface className="status-banner">
          Warning (showing last valid model): {snapshot.warning}
        </HudSurface>
      )}
    </div>
  );
}
