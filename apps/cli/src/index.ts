#!/usr/bin/env bun
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, resolve, sep } from "node:path";
import {
  asFqn,
  type ArchModel,
  type Fqn,
  type LayoutDirection,
} from "@unfurl/contracts";
import { loadArchModelFromWorkspace } from "@unfurl/c4-loader";
import {
  detectSourceKind,
  extractFromInfraManifests,
  extractFromTsWorkspace,
  type ExtractorSourceKind,
} from "@unfurl/extractors";
import { computeArchDiff } from "@unfurl/projection";
import type { CanvasThemeMode } from "@unfurl/renderer/core";
import chokidar from "chokidar";
import {
  buildSingleFileHtml,
  buildStaticSiteDir,
  renderModelToSvg,
} from "./static-builder.ts";

const MIME_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

function printHelp(): void {
  console.log(
    "Usage:\n" +
      "  unfurl [workspace] [--from auto|c4|ts|infra|json] [--port 4321] [--check]\n" +
      "  unfurl export <target> --out <file.svg> [--from auto|c4|ts|infra|json] [--theme dark|light] [--direction RIGHT|DOWN] [--expand a,b] [--root id]\n" +
      "  unfurl build <target> --out <dir-or-html> [--from auto|c4|ts|infra|json] [--single-file] [--title <title>]\n" +
      "  unfurl diff <base> <head> [--from auto|c4|ts|infra|json] [--port 4321] [--export <file.svg>] [--single-file --out <file.html>] [--only-changes]\n" +
      "  unfurl diff --git <baseRef> [headRef] [subDir] [--from auto|c4|ts|infra|json] [--port 4321] [--export <file.svg>] [--single-file --out <file.html>]\n" +
      "  unfurl dump-json <target> [--from auto|c4|ts|infra|json]\n",
  );
}

type SourceFromArg = "auto" | ExtractorSourceKind;

function parseFromFlag(raw: string): SourceFromArg {
  if (raw === "c4" || raw === "ts" || raw === "infra" || raw === "json") {
    return raw;
  }
  return "auto";
}

async function loadTargetModel(
  targetPath: string,
  from: SourceFromArg = "auto",
): Promise<ArchModel> {
  const abs = resolve(targetPath);
  if (!existsSync(abs)) {
    throw new Error(`Target path does not exist: '${abs}'`);
  }
  const kind: ExtractorSourceKind =
    from === "auto" ? detectSourceKind(abs) : from;
  if (kind === "json") {
    return JSON.parse(readFileSync(abs, "utf8")) as ArchModel;
  }
  if (kind === "ts") {
    return extractFromTsWorkspace(abs);
  }
  if (kind === "infra") {
    return extractFromInfraManifests(abs);
  }
  return await loadArchModelFromWorkspace(abs);
}

function extractGitRefToTempDir(ref: string, subDir?: string): string {
  const tmpDir = mkdtempSync(join(tmpdir(), "unfurl-git-diff-"));
  const archiveArgs = ["archive", "--format=tar", ref];
  if (subDir && subDir !== ".") {
    archiveArgs.push(subDir);
  }
  const tarBuf = execFileSync("git", archiveArgs, {
    maxBuffer: 128 * 1024 * 1024,
  });
  execFileSync("tar", ["-x", "-C", tmpDir], {
    input: tarBuf,
  });
  return subDir && subDir !== "." ? join(tmpDir, subDir) : tmpDir;
}

function startStudioServer(options: {
  readonly port: number;
  readonly targetDir: string;
  readonly getPayload: () => {
    readonly model: ArchModel;
    readonly baseModel?: ArchModel | null;
    readonly warning: string | null;
  };
  readonly watchTarget?: string;
  readonly onReload?: () => Promise<void>;
}): void {
  const webDistDir = resolve(import.meta.dir, "../../web/dist");
  if (!existsSync(join(webDistDir, "index.html"))) {
    console.error(
      `Built web studio not found at '${webDistDir}'. Run 'bun run build' first.`,
    );
    process.exit(1);
  }

  const sockets = new Set<Bun.ServerWebSocket<unknown>>();

  const server = Bun.serve({
    port: options.port,
    hostname: "127.0.0.1",
    fetch(req, srv) {
      const url = new URL(req.url);
      if (url.pathname === "/api/ws") {
        if (srv.upgrade(req)) return;
        return new Response("WebSocket upgrade failed", { status: 400 });
      }
      if (url.pathname === "/api/model") {
        const p = options.getPayload();
        return new Response(
          JSON.stringify({
            model: p.model,
            baseModel: p.baseModel ?? null,
            warning: p.warning,
            workspaceDir: options.targetDir,
          }),
          {
            headers: { "Content-Type": "application/json; charset=utf-8" },
          },
        );
      }

      const relPath =
        url.pathname === "/" ? "index.html" : url.pathname.replace(/^\/+/, "");
      const candidate = resolve(webDistDir, relPath);
      const safePath =
        candidate === webDistDir || candidate.startsWith(`${webDistDir}${sep}`)
          ? candidate
          : join(webDistDir, "index.html");
      const finalFile = existsSync(safePath)
        ? safePath
        : join(webDistDir, "index.html");

      const mime =
        MIME_TYPES[extname(finalFile)] ?? "application/octet-stream";
      return new Response(Bun.file(finalFile), {
        headers: { "Content-Type": mime },
      });
    },
    websocket: {
      open(ws) {
        sockets.add(ws);
      },
      close(ws) {
        sockets.delete(ws);
      },
      message() {
        // Read-only push channel
      },
    },
  });

  if (options.watchTarget && options.onReload) {
    const watchDir = statSync(options.watchTarget).isFile()
      ? dirname(options.watchTarget)
      : options.watchTarget;
    const watcher = chokidar.watch(watchDir, {
      ignoreInitial: true,
      ignored: /(^|[/\\])\../,
    });

    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleReload = (filePath: string) => {
      if (
        !filePath.endsWith(".c4") &&
        !filePath.endsWith(".likec4") &&
        !filePath.endsWith(".json") &&
        !filePath.endsWith(".ts") &&
        !filePath.endsWith(".tsx") &&
        !filePath.endsWith(".yml") &&
        !filePath.endsWith(".yaml")
      ) {
        return;
      }
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(async () => {
        await options.onReload!();
        const p = options.getPayload();
        const payload = JSON.stringify({
          type: "model:update",
          model: p.model,
          baseModel: p.baseModel ?? null,
          warning: p.warning,
        });
        for (const ws of sockets) {
          ws.send(payload);
        }
      }, 150);
    };

    watcher.on("change", scheduleReload);
    watcher.on("add", scheduleReload);
    watcher.on("unlink", scheduleReload);
  }

  console.log(
    `Unfurl studio listening at http://127.0.0.1:${server.port} (${options.targetDir})`,
  );
}

async function handleExport(argv: readonly string[]): Promise<void> {
  let target = ".";
  let outFile = "";
  let theme: CanvasThemeMode = "dark";
  let direction: LayoutDirection = "RIGHT";
  let expandedIds: Fqn[] = [];
  let rootScope: Fqn | null = null;
  let title: string | undefined;
  let from: SourceFromArg = "auto";

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if ((arg === "--out" || arg === "-o") && argv[i + 1]) {
      outFile = argv[++i]!;
    } else if (arg === "--from" && argv[i + 1]) {
      from = parseFromFlag(argv[++i]!);
    } else if (arg === "--theme" && argv[i + 1]) {
      theme = argv[++i]! === "light" ? "light" : "dark";
    } else if (arg === "--direction" && argv[i + 1]) {
      direction = argv[++i]! === "DOWN" ? "DOWN" : "RIGHT";
    } else if (arg === "--expand" && argv[i + 1]) {
      expandedIds = argv[++i]!
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => asFqn(s));
    } else if (arg === "--root" && argv[i + 1]) {
      rootScope = asFqn(argv[++i]!);
    } else if (arg === "--title" && argv[i + 1]) {
      title = argv[++i]!;
    } else if (!arg.startsWith("-")) {
      target = arg;
    }
  }

  if (!outFile) {
    console.error("Missing required --out <file.svg> option.");
    process.exit(1);
  }

  const model = await loadTargetModel(target, from);
  const svg = await renderModelToSvg(model, {
    theme,
    direction,
    expandedIds,
    rootScope,
    title: title ?? basename(resolve(target)),
  });
  const absOut = resolve(outFile);
  mkdirSync(dirname(absOut), { recursive: true });
  writeFileSync(absOut, svg, "utf8");
  console.log(
    JSON.stringify({
      ok: true,
      outFile: absOut,
      bytes: Buffer.byteLength(svg, "utf8"),
      theme,
      direction,
      elements: Object.keys(model.elements).length,
    }),
  );
  process.exit(0);
}

async function handleBuild(argv: readonly string[]): Promise<void> {
  let target = ".";
  let outPath = "";
  let singleFile = false;
  let title: string | undefined;
  let from: SourceFromArg = "auto";

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if ((arg === "--out" || arg === "-o") && argv[i + 1]) {
      outPath = argv[++i]!;
    } else if (arg === "--from" && argv[i + 1]) {
      from = parseFromFlag(argv[++i]!);
    } else if (arg === "--single-file") {
      singleFile = true;
    } else if (arg === "--title" && argv[i + 1]) {
      title = argv[++i]!;
    } else if (!arg.startsWith("-")) {
      target = arg;
    }
  }

  if (!outPath) {
    console.error("Missing required --out <dir-or-html> option.");
    process.exit(1);
  }

  const absTarget = resolve(target);
  const model = await loadTargetModel(absTarget, from);
  const wsTitle = title ?? basename(absTarget);
  const workspaces = [
    {
      id: "workspace",
      title: wsTitle,
      model,
    },
  ];

  if (singleFile || outPath.endsWith(".html")) {
    const { bytes } = await buildSingleFileHtml(outPath, workspaces, {
      defaultWorkspaceId: "workspace",
      title: `Unfurl — ${wsTitle}`,
    });
    console.log(
      JSON.stringify({
        ok: true,
        mode: "single-file",
        outPath: resolve(outPath),
        bytes,
        elements: Object.keys(model.elements).length,
      }),
    );
    process.exit(0);
  }

  buildStaticSiteDir(outPath, workspaces, {
    defaultWorkspaceId: "workspace",
    title: `Unfurl — ${wsTitle}`,
  });
  console.log(
    JSON.stringify({
      ok: true,
      mode: "static-dir",
      outPath: resolve(outPath),
      elements: Object.keys(model.elements).length,
    }),
  );
  process.exit(0);
}

async function handleDiff(argv: readonly string[]): Promise<void> {
  let useGit = false;
  let port = 4321;
  let exportSvgPath = "";
  let outHtmlPath = "";
  let singleFile = false;
  let theme: CanvasThemeMode = "dark";
  let onlyChanges = false;
  let from: SourceFromArg = "auto";
  const positional: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--git") {
      useGit = true;
    } else if (arg === "--from" && argv[i + 1]) {
      from = parseFromFlag(argv[++i]!);
    } else if (arg === "--port" && argv[i + 1]) {
      port = Number.parseInt(argv[++i]!, 10) || 4321;
    } else if (arg === "--export" && argv[i + 1]) {
      exportSvgPath = argv[++i]!;
    } else if ((arg === "--out" || arg === "-o") && argv[i + 1]) {
      outHtmlPath = argv[++i]!;
    } else if (arg === "--single-file") {
      singleFile = true;
    } else if (arg === "--theme" && argv[i + 1]) {
      theme = argv[++i]! === "light" ? "light" : "dark";
    } else if (arg === "--only-changes") {
      onlyChanges = true;
    } else if (!arg.startsWith("-")) {
      positional.push(arg);
    }
  }

  const cleanupDirs: string[] = [];
  let baseModel: ArchModel;
  let headModel: ArchModel;
  let label: string;

  try {
    if (useGit) {
      const baseRef = positional[0];
      const headRef = positional[1] ?? "WORKTREE";
      const subDir = positional[2];
      if (!baseRef) {
        console.error(
          "Usage: unfurl diff --git <baseRef> [headRef|WORKTREE] [subDir]",
        );
        process.exit(1);
      }
      const baseDir = extractGitRefToTempDir(baseRef, subDir);
      cleanupDirs.push(subDir ? resolve(baseDir, "..") : baseDir);
      baseModel = await loadTargetModel(baseDir, from);

      if (headRef === "WORKTREE") {
        headModel = await loadTargetModel(
          subDir ? resolve(subDir) : process.cwd(),
          from,
        );
      } else {
        const headDir = extractGitRefToTempDir(headRef, subDir);
        cleanupDirs.push(subDir ? resolve(headDir, "..") : headDir);
        headModel = await loadTargetModel(headDir, from);
      }
      label = `${baseRef}..${headRef}`;
    } else {
      const basePath = positional[0];
      const headPath = positional[1];
      if (!basePath || !headPath) {
        console.error("Usage: unfurl diff <basePath> <headPath>");
        process.exit(1);
      }
      baseModel = await loadTargetModel(basePath, from);
      headModel = await loadTargetModel(headPath, from);
      label = `${basename(resolve(basePath))} → ${basename(resolve(headPath))}`;
    }
  } finally {
    for (const dir of cleanupDirs) {
      if (dir.startsWith(tmpdir())) {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  }

  const diffRes = computeArchDiff(baseModel, headModel);

  if (exportSvgPath) {
    const svg = await renderModelToSvg(headModel, {
      baseModel,
      theme,
      diffOnlyChanges: onlyChanges,
      title: `Architecture Diff: ${label}`,
    });
    const absOut = resolve(exportSvgPath);
    mkdirSync(dirname(absOut), { recursive: true });
    writeFileSync(absOut, svg, "utf8");
    console.log(
      JSON.stringify({
        ok: true,
        outFile: absOut,
        summary: diffRes.diff.summary,
        changedNodes: diffRes.diff.changedNodeIds.length,
      }),
    );
    process.exit(0);
  }

  if (singleFile || outHtmlPath) {
    const targetOut = outHtmlPath || "unfurl-diff.html";
    const { bytes } = await buildSingleFileHtml(
      targetOut,
      [
        {
          id: "diff",
          title: `Diff: ${label}`,
          model: headModel,
          baseModel,
        },
      ],
      { defaultWorkspaceId: "diff", title: `Unfurl Diff — ${label}` },
    );
    console.log(
      JSON.stringify({
        ok: true,
        outPath: resolve(targetOut),
        bytes,
        summary: diffRes.diff.summary,
      }),
    );
    process.exit(0);
  }

  startStudioServer({
    port,
    targetDir: `diff:${label}`,
    getPayload: () => ({
      model: headModel,
      baseModel,
      warning: null,
    }),
  });
}

async function handleDumpJson(argv: readonly string[]): Promise<void> {
  let target = ".";
  let from: SourceFromArg = "auto";
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--from" && argv[i + 1]) {
      from = parseFromFlag(argv[++i]!);
    } else if (!arg.startsWith("-")) {
      target = arg;
    }
  }
  const model = await loadTargetModel(target, from);
  process.stdout.write(`${JSON.stringify(model)}\n`);
  process.exit(0);
}

async function handleServeOrCheck(argv: readonly string[]): Promise<void> {
  let targetDir = ".";
  let port = 4321;
  let checkOnly = false;
  let from: SourceFromArg = "auto";

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--check") {
      checkOnly = true;
    } else if (arg === "--from" && argv[i + 1]) {
      from = parseFromFlag(argv[++i]!);
    } else if (arg === "--port" && argv[i + 1]) {
      port = Number.parseInt(argv[++i]!, 10) || 4321;
    } else if (!arg.startsWith("-")) {
      targetDir = arg;
    }
  }

  const absTarget = resolve(targetDir);
  let currentModel: ArchModel;
  try {
    currentModel = await loadTargetModel(absTarget, from);
  } catch (err) {
    console.error(
      JSON.stringify({
        ok: false,
        workspaceDir: absTarget,
        error: err instanceof Error ? err.message : String(err),
      }),
    );
    process.exit(1);
  }

  const elementCount = Object.keys(currentModel.elements).length;
  if (checkOnly) {
    if (elementCount === 0) {
      console.error(
        JSON.stringify({
          ok: false,
          workspaceDir: absTarget,
          error: "Workspace contains zero architecture elements",
        }),
      );
      process.exit(1);
    }
    console.log(
      JSON.stringify({
        ok: true,
        workspaceDir: absTarget,
        elements: elementCount,
        roots: currentModel.rootIds.length,
        relations: currentModel.relations.length,
        presets: currentModel.presets.length,
      }),
    );
    process.exit(0);
  }

  let lastWarning: string | null = null;
  startStudioServer({
    port,
    targetDir: absTarget,
    watchTarget: absTarget,
    getPayload: () => ({
      model: currentModel,
      warning: lastWarning,
    }),
    onReload: async () => {
      try {
        currentModel = await loadTargetModel(absTarget, from);
        lastWarning = null;
      } catch (err) {
        lastWarning = err instanceof Error ? err.message : String(err);
      }
    },
  });
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const first = argv[0];

  if (first === "--help" || first === "-h") {
    printHelp();
    process.exit(0);
  }

  if (first === "export") {
    await handleExport(argv.slice(1));
    return;
  }
  if (first === "build") {
    await handleBuild(argv.slice(1));
    return;
  }
  if (first === "diff") {
    await handleDiff(argv.slice(1));
    return;
  }
  if (first === "dump-json") {
    await handleDumpJson(argv.slice(1));
    return;
  }
  if (first === "serve") {
    await handleServeOrCheck(argv.slice(1));
    return;
  }

  await handleServeOrCheck(argv);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
