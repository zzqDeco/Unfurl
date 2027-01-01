import { execFile } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, isAbsolute, join, resolve } from "node:path";
import { promisify } from "node:util";
import type { ArchModel, SourceLocation } from "@unfurl/contracts";
import {
  detectSourceKind,
  extractFromGoWorkspace,
  extractFromInfraManifests,
  extractFromPythonWorkspace,
  extractFromRustWorkspace,
  extractFromTsWorkspace,
} from "@unfurl/extractors";
import * as vscode from "vscode";
import {
  findBestElementForLocation,
  type HostToWebviewMessage,
  type WebviewToHostMessage,
} from "./protocol.ts";

const execFileAsync = promisify(execFile);

function resolveTheme(): "dark" | "light" {
  const kind = vscode.window.activeColorTheme.kind;
  return kind === vscode.ColorThemeKind.Light ||
    kind === vscode.ColorThemeKind.HighContrastLight
    ? "light"
    : "dark";
}

function makeNonce(): string {
  const chars =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let out = "";
  for (let i = 0; i < 24; i++) {
    out += chars[Math.floor(Math.random() * chars.length)]!;
  }
  return out;
}

/**
 * Loads an ArchModel from a local workspace/file.
 * - TS workspaces, Docker Compose/K8s YAML, and JSON models run in-process via `@unfurl/extractors`.
 * - `.c4`/`.likec4` workspaces invoke the official `unfurl dump-json` CLI (preserving black-box LikeC4 isolation).
 */
async function loadModelForTarget(
  targetPath: string,
  workspaceRoot: string,
): Promise<ArchModel> {
  const kind = detectSourceKind(targetPath);
  if (kind === "json") {
    return JSON.parse(readFileSync(targetPath, "utf8")) as ArchModel;
  }
  if (kind === "ts") {
    return extractFromTsWorkspace(targetPath);
  }
  if (kind === "go") {
    return extractFromGoWorkspace(targetPath);
  }
  if (kind === "rust") {
    return extractFromRustWorkspace(targetPath);
  }
  if (kind === "py") {
    return extractFromPythonWorkspace(targetPath);
  }
  if (kind === "infra") {
    return extractFromInfraManifests(targetPath);
  }

  // Delegate `.c4` compilation to the installed `@zzqdeco/unfurl-cli` binary (or local workspace CLI)
  const localBuiltCli = join(workspaceRoot, "apps/cli/dist/index.js");
  const localSrcCli = join(workspaceRoot, "apps/cli/src/index.ts");
  const candidates: Array<{ readonly cmd: string; readonly args: string[] }> = [];
  if (existsSync(localBuiltCli)) {
    candidates.push({ cmd: "node", args: [localBuiltCli, "dump-json", targetPath] });
  }
  if (existsSync(localSrcCli)) {
    candidates.push({ cmd: "bun", args: ["run", localSrcCli, "dump-json", targetPath] });
  }
  candidates.push({ cmd: "unfurl", args: ["dump-json", targetPath] });
  candidates.push({
    cmd: "npx",
    args: ["--yes", "--package", "@zzqdeco/unfurl-cli", "unfurl", "dump-json", targetPath],
  });

  let lastErr: unknown = null;
  for (const c of candidates) {
    try {
      const { stdout } = await execFileAsync(c.cmd, c.args, {
        cwd: workspaceRoot,
        maxBuffer: 32 * 1024 * 1024,
      });
      return JSON.parse(stdout) as ArchModel;
    } catch (err) {
      lastErr = err;
    }
  }
  throw new Error(
    `Failed to compile LikeC4 workspace '${targetPath}' via unfurl CLI: ${
      lastErr instanceof Error ? lastErr.message : String(lastErr)
    }`,
  );
}

function chooseTargetFromContext(): {
  readonly targetPath: string;
  readonly workspaceRoot: string;
} | null {
  const editorFile = vscode.window.activeTextEditor?.document.fileName;
  const folder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  const workspaceRoot = folder ?? (editorFile ? dirname(editorFile) : null);
  if (!workspaceRoot) return null;

  if (editorFile) {
    const ext = extname(editorFile).toLowerCase();
    if (
      ext === ".c4" ||
      ext === ".likec4" ||
      ext === ".yml" ||
      ext === ".yaml" ||
      ext === ".json"
    ) {
      return { targetPath: editorFile, workspaceRoot };
    }
  }
  return { targetPath: workspaceRoot, workspaceRoot };
}

class UnfurlPanelManager {
  private panel: vscode.WebviewPanel | null = null;
  private currentModel: ArchModel | null = null;
  private currentTarget: { readonly targetPath: string; readonly workspaceRoot: string } | null = null;
  private webviewReady = false;
  private readonly context: vscode.ExtensionContext;

  constructor(context: vscode.ExtensionContext) {
    this.context = context;
  }

  private post(msg: HostToWebviewMessage): void {
    if (!this.panel || !this.webviewReady) return;
    void this.panel.webview.postMessage(msg);
  }

  async openOrReveal(): Promise<void> {
    const chosen = chooseTargetFromContext();
    if (!chosen) {
      void vscode.window.showWarningMessage(
        "Unfurl: Open a workspace folder or .c4 / YAML / TypeScript file first.",
      );
      return;
    }
    this.currentTarget = chosen;

    if (this.panel) {
      this.panel.reveal(vscode.ViewColumn.Beside);
      await this.reloadCurrentModel();
      return;
    }

    const panel = vscode.window.createWebviewPanel(
      "unfurlCanvas",
      `Unfurl: ${basename(chosen.targetPath)}`,
      vscode.ViewColumn.Beside,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, "dist")],
      },
    );

    this.panel = panel;
    this.webviewReady = false;
    panel.webview.html = this.buildWebviewHtml(panel.webview);

    panel.webview.onDidReceiveMessage((raw) => {
      void this.handleWebviewMessage(raw as WebviewToHostMessage);
    });

    panel.onDidDispose(() => {
      this.panel = null;
      this.webviewReady = false;
    });
  }

  async reloadCurrentModel(): Promise<void> {
    if (!this.currentTarget) return;
    try {
      const model = await loadModelForTarget(
        this.currentTarget.targetPath,
        this.currentTarget.workspaceRoot,
      );
      this.currentModel = model;
      this.post({
        type: "model:load",
        model,
        title: basename(this.currentTarget.targetPath),
        theme: resolveTheme(),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.post({ type: "error", message });
      void vscode.window.showErrorMessage(`Unfurl: ${message}`);
    }
  }

  async revealAtCursor(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;
    if (!this.panel || !this.currentModel) {
      await this.openOrReveal();
    }
    if (!this.currentModel) return;
    const nodeId = findBestElementForLocation(
      this.currentModel,
      editor.document.fileName,
      editor.selection.start.line + 1,
    );
    if (!nodeId) {
      void vscode.window.showInformationMessage(
        "Unfurl: No architecture element maps to the current cursor line.",
      );
      return;
    }
    this.post({ type: "node:reveal", nodeId });
  }

  requestSvgExport(): void {
    if (!this.panel) {
      void vscode.window.showWarningMessage(
        "Unfurl: Open the Architecture Canvas before exporting SVG.",
      );
      return;
    }
    this.post({ type: "export:request-svg" });
  }

  onThemeChanged(): void {
    this.post({ type: "theme:change", theme: resolveTheme() });
  }

  private async handleWebviewMessage(msg: WebviewToHostMessage): Promise<void> {
    if (!msg || typeof msg !== "object") return;
    if (msg.type === "webview:ready") {
      this.webviewReady = true;
      await this.reloadCurrentModel();
      return;
    }
    if (msg.type === "source:jump") {
      await this.jumpToSource(msg.location);
      return;
    }
    if (msg.type === "export:svg-result") {
      const defaultDir =
        this.currentTarget?.workspaceRoot ??
        vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ??
        ".";
      const targetUri = await vscode.window.showSaveDialog({
        defaultUri: vscode.Uri.file(join(defaultDir, "architecture.svg")),
        filters: { "Vector SVG": ["svg"] },
      });
      if (targetUri) {
        writeFileSync(targetUri.fsPath, msg.svg, "utf8");
        void vscode.window.showInformationMessage(
          `Unfurl: Exported SVG to ${basename(targetUri.fsPath)}`,
        );
      }
    }
  }

  private async jumpToSource(location: SourceLocation): Promise<void> {
    const root = this.currentTarget?.workspaceRoot ?? "";
    const absFile = isAbsolute(location.file)
      ? location.file
      : resolve(root, location.file);
    if (!existsSync(absFile)) {
      void vscode.window.showWarningMessage(
        `Unfurl: Source file not found: ${absFile}`,
      );
      return;
    }
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(absFile));
    const lineIdx = Math.max(0, location.line - 1);
    const colIdx = Math.max(0, (location.column ?? 1) - 1);
    const pos = new vscode.Position(lineIdx, colIdx);
    const range = new vscode.Range(pos, pos);
    await vscode.window.showTextDocument(doc, {
      viewColumn: vscode.ViewColumn.One,
      selection: range,
      preserveFocus: false,
    });
  }

  private buildWebviewHtml(webview: vscode.Webview): string {
    const scriptUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.context.extensionUri, "dist", "webview.js"),
    );
    const nonce = makeNonce();
    const initialTheme = resolveTheme();
    return `<!doctype html>
<html lang="en" data-theme="${initialTheme}">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Unfurl Architecture Canvas</title>
  <style>
    html, body, #app { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; font-family: var(--uf-font-sans, -apple-system, BlinkMacSystemFont, "Inter", sans-serif); }
    #app { position: relative; background: var(--uf-bg-canvas); color: var(--uf-text-primary); }
    #canvas { display: block; width: 100%; height: 100%; }
    .bar { position: absolute; top: 10px; left: 10px; right: 10px; display: flex; justify-content: space-between; align-items: center; pointer-events: none; }
    .group { pointer-events: auto; display: inline-flex; gap: 6px; padding: 4px 8px; border-radius: var(--uf-radius-md, 8px); background: var(--uf-bg-hud-glass); border: 1px solid var(--uf-border-subtle); box-shadow: var(--uf-shadow-hud); backdrop-filter: blur(12px); align-items: center; }
    button { border: 1px solid var(--uf-border-subtle); background: var(--uf-bg-hover); color: var(--uf-text-primary); border-radius: var(--uf-radius-sm, 6px); padding: 3px 8px; font-size: 11.5px; cursor: pointer; transition: background var(--uf-ease-out, 120ms ease); }
    button:hover { background: var(--uf-bg-active); }
    #status { font-size: 11px; color: var(--uf-text-secondary); font-family: var(--uf-font-mono, ui-monospace, Menlo, monospace); }
  </style>
</head>
<body>
  <div id="app">
    <canvas id="canvas"></canvas>
    <div class="bar">
      <div class="group">
        <strong>Unfurl</strong>
        <span id="status">Loading…</span>
      </div>
      <div class="group">
        <button id="btn-blast" title="Blast Radius (A)">Blast (A)</button>
        <button id="btn-jump" title="Jump to Source (G)">Source (G)</button>
        <button id="btn-fit" title="Fit (F)">Fit (F)</button>
        <button id="btn-svg" title="Export SVG (X)">SVG (X)</button>
      </div>
    </div>
  </div>
  <script nonce="${nonce}" src="${scriptUri.toString()}"></script>
</body>
</html>`;
  }
}

export function activate(context: vscode.ExtensionContext): void {
  const manager = new UnfurlPanelManager(context);

  context.subscriptions.push(
    vscode.commands.registerCommand("unfurl.openCanvas", () =>
      manager.openOrReveal(),
    ),
    vscode.commands.registerCommand("unfurl.revealAtCursor", () =>
      manager.revealAtCursor(),
    ),
    vscode.commands.registerCommand("unfurl.exportSvg", () =>
      manager.requestSvgExport(),
    ),
    vscode.workspace.onDidSaveTextDocument((doc) => {
      const ext = extname(doc.fileName).toLowerCase();
      const base = basename(doc.fileName).toLowerCase();
      if (
        ext === ".c4" ||
        ext === ".likec4" ||
        ext === ".ts" ||
        ext === ".tsx" ||
        ext === ".go" ||
        ext === ".rs" ||
        ext === ".py" ||
        ext === ".yml" ||
        ext === ".yaml" ||
        base === "go.mod" ||
        base === "cargo.toml" ||
        base === "pyproject.toml"
      ) {
        void manager.reloadCurrentModel();
      }
    }),
    vscode.window.onDidChangeActiveColorTheme(() => {
      manager.onThemeChanged();
    }),
  );
}

export function deactivate(): void {
  // Cleanup handled via VS Code subscriptions
}
