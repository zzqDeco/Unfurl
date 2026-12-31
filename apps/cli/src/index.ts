#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import {
  asFqn,
  type ArchModel,
  type Fqn,
  type LayoutDirection,
} from "@unfurl/contracts";
import { loadArchModelFromWorkspace } from "@unfurl/c4-loader";
import {
  detectSourceKind,
  extractFromGoWorkspace,
  extractFromInfraManifests,
  extractFromPythonWorkspace,
  extractFromRustWorkspace,
  extractFromTsWorkspace,
  type ExtractorSourceKind,
} from "@unfurl/extractors";
import { computeArchDiff } from "@unfurl/projection";
import type { CanvasThemeMode } from "@unfurl/renderer/core";
import {
  buildSingleFileHtml,
  buildStaticSiteDir,
  renderModelToSvg,
} from "./static-builder.ts";
import { startStudioServer } from "./studio-server.ts";

function printHelp(): void {
  console.log(
    "Usage:\n" +
      "  unfurl [workspace] [--from auto|c4|ts|go|rust|py|infra|json] [--port 4321] [--check]\n" +
      "  unfurl export <target> --out <file.svg> [--from auto|c4|ts|go|rust|py|infra|json] [--theme dark|light] [--direction RIGHT|DOWN] [--expand a,b] [--root id]\n" +
      "  unfurl build <target> --out <dir-or-html> [--from auto|c4|ts|go|rust|py|infra|json] [--single-file] [--title <title>]\n" +
      "  unfurl diff <base> <head> [--from auto|c4|ts|go|rust|py|infra|json] [--port 4321] [--export <file.svg>] [--single-file --out <file.html>] [--only-changes]\n" +
      "  unfurl diff --git <baseRef> [headRef] [subDir] [--from auto|c4|ts|go|rust|py|infra|json] [--port 4321] [--export <file.svg>] [--single-file --out <file.html>]\n" +
      "  unfurl dump-json <target> [--from auto|c4|ts|go|rust|py|infra|json]\n",
  );
}

type SourceFromArg = "auto" | ExtractorSourceKind;

function parseFromFlag(raw: string): SourceFromArg {
  if (
    raw === "c4" ||
    raw === "ts" ||
    raw === "go" ||
    raw === "rust" ||
    raw === "py" ||
    raw === "infra" ||
    raw === "json"
  ) {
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
  if (kind === "go") {
    return extractFromGoWorkspace(abs);
  }
  if (kind === "rust") {
    return extractFromRustWorkspace(abs);
  }
  if (kind === "py") {
    return extractFromPythonWorkspace(abs);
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
      const parsedPort = Number.parseInt(argv[++i]!, 10);
      port = Number.isNaN(parsedPort) ? 4321 : parsedPort;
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
