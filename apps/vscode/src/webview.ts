import { mountUnfurl } from "@unfurl/sdk";
import type {
  HostToWebviewMessage,
  WebviewToHostMessage,
} from "./protocol.ts";

interface VsCodeApi {
  postMessage(message: WebviewToHostMessage): void;
}

declare function acquireVsCodeApi(): VsCodeApi;

const vscodeApi = acquireVsCodeApi();
const canvas = document.getElementById("canvas") as HTMLCanvasElement;
const statusEl = document.getElementById("status") as HTMLSpanElement;

const session = mountUnfurl(canvas, {
  theme: "dark",
  keyboardScope: "window",
  syncUrlHash: false,
  onJumpToSource: (location, targetId) => {
    vscodeApi.postMessage({
      type: "source:jump",
      location,
      targetId,
    });
  },
  onShortcutAction: (action) => {
    if (action === "export") {
      const svg = session.exportSvg();
      if (svg) {
        vscodeApi.postMessage({ type: "export:svg-result", svg });
      }
    }
  },
  onChange: (snap) => {
    const count = snap.frontier?.orderedNodeIds.length ?? 0;
    const sel = snap.selectedNodeId
      ? snap.model?.elements[snap.selectedNodeId]?.title ?? snap.selectedNodeId
      : null;
    statusEl.textContent = sel
      ? `${sel} · ${count} visible (G jump · A blast)`
      : `${count} visible · Enter unfurl · A blast · G source`;
  },
});

document.getElementById("btn-fit")?.addEventListener("click", () => {
  session.fitView();
});
document.getElementById("btn-blast")?.addEventListener("click", () => {
  void session.cycleBlastRadius();
});
document.getElementById("btn-jump")?.addEventListener("click", () => {
  session.jumpToSelectedSource();
});
document.getElementById("btn-svg")?.addEventListener("click", () => {
  const svg = session.exportSvg();
  if (svg) {
    vscodeApi.postMessage({ type: "export:svg-result", svg });
  }
});

window.addEventListener("message", (event: MessageEvent<HostToWebviewMessage>) => {
  const msg = event.data;
  if (!msg || typeof msg !== "object") return;
  if (msg.type === "model:load") {
    session.setTheme(msg.theme);
    void session.loadModel(msg.model);
  } else if (msg.type === "theme:change") {
    session.setTheme(msg.theme);
  } else if (msg.type === "node:reveal") {
    void session.revealAndFocusNode(msg.nodeId);
  } else if (msg.type === "export:request-svg") {
    const svg = session.exportSvg();
    if (svg) {
      vscodeApi.postMessage({ type: "export:svg-result", svg });
    }
  } else if (msg.type === "error") {
    statusEl.textContent = `Error: ${msg.message}`;
  }
});

vscodeApi.postMessage({ type: "webview:ready" });
