import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type {
  ArchModel,
  Fqn,
  LayoutDirection,
  UnfurlState,
} from "@unfurl/contracts";
import { CompoundIncrementalLayouter } from "@unfurl/layout";
import { computeArchDiff, projectFrontier } from "@unfurl/projection";
import { renderSceneToSvg, type CanvasThemeMode } from "@unfurl/renderer/core";

const SELF_DIR = dirname(fileURLToPath(import.meta.url));

export interface StaticWorkspaceSpec {
  readonly id: string;
  readonly title: string;
  readonly subtitle?: string;
  readonly model: ArchModel;
  readonly baseModel?: ArchModel;
}

export interface RenderSvgOptions {
  readonly theme?: CanvasThemeMode;
  readonly direction?: LayoutDirection;
  readonly expandedIds?: readonly Fqn[];
  readonly rootScope?: Fqn | null;
  readonly title?: string;
  readonly baseModel?: ArchModel | null;
  readonly diffOnlyChanges?: boolean;
}

export function escapeInlineScriptJson(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function escapeHtmlAttr(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escapeClosingScriptTag(js: string): string {
  return js.replace(/<\/script/gi, "<\\/script");
}

export async function renderModelToSvg(
  model: ArchModel,
  options: RenderSvgOptions = {},
): Promise<string> {
  const expandedSet = new Set<Fqn>(options.expandedIds ?? []);
  const state: UnfurlState = {
    expandedIds: expandedSet,
    rootScope: options.rootScope ?? null,
    spotlightId: null,
    trace: null,
    diffOnlyChanges: Boolean(options.diffOnlyChanges),
    direction: options.direction ?? "RIGHT",
  };

  let targetModel = model;
  let diffOverlay = null;
  if (options.baseModel) {
    const diffRes = computeArchDiff(options.baseModel, model);
    targetModel = diffRes.mergedModel;
    diffOverlay = diffRes.diff;
  }

  const frontier = projectFrontier(targetModel, state, diffOverlay);
  const layouter = new CompoundIncrementalLayouter();
  const scene = await layouter.layout(frontier, null);
  return renderSceneToSvg(scene, {
    theme: options.theme ?? "dark",
    title: options.title,
  });
}

export function resolveWebAppDir(): string {
  return resolve(SELF_DIR, "../../web");
}

/**
 * Resolves the built Web Studio directory across both packed `@zzqdeco/unfurl-cli`
 * installations (`dist/web`) and local monorepo checkouts (`apps/web/dist`).
 */
export function resolveWebDistDir(): string {
  const candidates = [
    join(SELF_DIR, "web"),
    resolve(SELF_DIR, "../web"),
    resolve(SELF_DIR, "../../web/dist"),
  ];
  for (const dir of candidates) {
    if (existsSync(join(dir, "index.html"))) {
      return dir;
    }
  }
  return candidates[candidates.length - 1]!;
}

export function buildStaticSiteDir(
  outDir: string,
  workspaces: readonly StaticWorkspaceSpec[],
  options: { readonly defaultWorkspaceId?: string; readonly title?: string } = {},
): void {
  const webDistDir = resolveWebDistDir();
  if (!existsSync(join(webDistDir, "index.html"))) {
    throw new Error(
      `Built web studio not found at '${webDistDir}'. Run 'bun run build' first.`,
    );
  }

  const absOut = resolve(outDir);
  rmSync(absOut, { recursive: true, force: true });
  mkdirSync(absOut, { recursive: true });
  cpSync(webDistDir, absOut, { recursive: true });

  const defaultWorkspaceId =
    options.defaultWorkspaceId ?? workspaces[0]?.id ?? "default";
  const payload = {
    defaultWorkspaceId,
    workspaces,
  };

  const indexPath = join(absOut, "index.html");
  let html = readFileSync(indexPath, "utf8");
  if (options.title) {
    html = html.replace(
      /<title>[^<]*<\/title>/,
      `<title>${escapeHtmlAttr(options.title)}</title>`,
    );
  }
  const injectTag = `<script>window.__UNFURL_STATIC_BUNDLE__=${escapeInlineScriptJson(payload)};</script>`;
  html = html.replace("</head>", `    ${injectTag}\n  </head>`);
  writeFileSync(indexPath, html, "utf8");
}

interface DynamicBundlerApi {
  readonly build: (config: Record<string, unknown>) => Promise<{
    readonly success: boolean;
    readonly logs: ReadonlyArray<{ readonly message: string }>;
    readonly outputs: ReadonlyArray<{
      readonly path: string;
      text: () => Promise<string>;
    }>;
  }>;
}

export function resolveStandaloneRuntimeDir(): string {
  const candidates = [
    join(SELF_DIR, "standalone"),
    resolve(SELF_DIR, "../standalone"),
    resolve(SELF_DIR, "../build/standalone"),
    resolve(SELF_DIR, "../../cli/build/standalone"),
  ];
  for (const dir of candidates) {
    if (existsSync(join(dir, "standalone-runtime.iife.js"))) {
      return dir;
    }
  }
  return candidates[candidates.length - 1]!;
}

async function loadStandaloneRuntimeAssets(): Promise<{
  readonly jsText: string;
  readonly cssText: string;
}> {
  const standaloneDir = resolveStandaloneRuntimeDir();
  const prebuiltJs = join(standaloneDir, "standalone-runtime.iife.js");
  const prebuiltCss = join(standaloneDir, "standalone-runtime.css");

  if (existsSync(prebuiltJs) && existsSync(prebuiltCss)) {
    return {
      jsText: readFileSync(prebuiltJs, "utf8"),
      cssText: readFileSync(prebuiltCss, "utf8"),
    };
  }

  // Fallback for unbuilt monorepo checkouts when running under Bun
  const webDir = resolveWebAppDir();
  const entry = join(webDir, "src/main.tsx");
  const maybeRuntime = (globalThis as Record<string, unknown>)["Bun"] as
    | DynamicBundlerApi
    | undefined;
  if (maybeRuntime && typeof maybeRuntime.build === "function" && existsSync(entry)) {
    const buildResult = await maybeRuntime.build({
      entrypoints: [entry],
      target: "browser",
      format: "iife",
      splitting: false,
      minify: true,
      define: {
        "import.meta.hot": "undefined",
        "import.meta.url": '""',
        "process.env.NODE_ENV": '"production"',
      },
    });
    if (!buildResult.success) {
      const msgs = buildResult.logs.map((l) => l.message).join("\n");
      throw new Error(`Failed to bundle single-file studio HTML:\n${msgs}`);
    }
    let jsText = "";
    let cssText = "";
    for (const output of buildResult.outputs) {
      const content = await output.text();
      if (output.path.endsWith(".css")) {
        cssText += content;
      } else if (output.path.endsWith(".js")) {
        jsText += content;
      }
    }
    if (!cssText && existsSync(join(webDir, "src/styles.css"))) {
      cssText = readFileSync(join(webDir, "src/styles.css"), "utf8");
    }
    return { jsText, cssText };
  }

  throw new Error(
    `Standalone Web Studio runtime not found at '${prebuiltJs}'. Run 'bun run build' first.`,
  );
}

export async function buildSingleFileHtml(
  outHtmlPath: string,
  workspaces: readonly StaticWorkspaceSpec[],
  options: { readonly defaultWorkspaceId?: string; readonly title?: string } = {},
): Promise<{ readonly bytes: number }> {
  const { jsText, cssText } = await loadStandaloneRuntimeAssets();

  const defaultWorkspaceId =
    options.defaultWorkspaceId ?? workspaces[0]?.id ?? "default";
  const payload = {
    defaultWorkspaceId,
    workspaces,
  };
  const pageTitle = options.title ?? "Unfurl — Interactive Architecture Canvas";

  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <link rel="icon" type="image/svg+xml" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='8' fill='%230b0f17'/%3E%3Crect x='6' y='6' width='20' height='20' rx='4' fill='none' stroke='%2338bdf8' stroke-width='2.5'/%3E%3Crect x='11' y='11' width='10' height='10' rx='2' fill='%2338bdf8'/%3E%3C/svg%3E" />
    <title>${escapeHtmlAttr(pageTitle)}</title>
    <style>${cssText}</style>
    <script>window.__UNFURL_DISABLE_WORKER__=true;window.__UNFURL_STATIC_BUNDLE__=${escapeInlineScriptJson(payload)};</script>
  </head>
  <body>
    <div id="root"></div>
    <script>${escapeClosingScriptTag(jsText)}</script>
  </body>
</html>
`;

  const absOut = resolve(outHtmlPath);
  mkdirSync(dirname(absOut), { recursive: true });
  writeFileSync(absOut, html, "utf8");
  return { bytes: Buffer.byteLength(html, "utf8") };
}
