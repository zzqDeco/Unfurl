#!/usr/bin/env bun
import { existsSync, statSync } from "node:fs";
import { dirname, extname, join, resolve, sep } from "node:path";
import type { ArchModel } from "@unfurl/contracts";
import { loadArchModelFromWorkspace } from "@unfurl/c4-loader";
import chokidar from "chokidar";

interface CliArgs {
  readonly targetDir: string;
  readonly port: number;
  readonly checkOnly: boolean;
}

function parseArgs(argv: readonly string[]): CliArgs {
  let targetDir = ".";
  let port = 4321;
  let checkOnly = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--check") {
      checkOnly = true;
    } else if (arg === "--port" && argv[i + 1]) {
      port = Number.parseInt(argv[++i]!, 10) || 4321;
    } else if (arg === "--help" || arg === "-h") {
      console.log(
        "Usage: unfurl [workspace-dir] [--port 4321] [--check]\n\n" +
          "  workspace-dir  Directory containing .c4 / .likec4 files (default: .)\n" +
          "  --port <n>     HTTP server port (default: 4321)\n" +
          "  --check        Compile workspace, print JSON summary, and exit\n",
      );
      process.exit(0);
    } else if (!arg.startsWith("-")) {
      targetDir = arg;
    }
  }

  return { targetDir: resolve(targetDir), port, checkOnly };
}

const MIME_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

async function main(): Promise<void> {
  const { targetDir, port, checkOnly } = parseArgs(process.argv.slice(2));

  let currentModel: ArchModel;
  try {
    currentModel = await loadArchModelFromWorkspace(targetDir);
  } catch (err) {
    console.error(
      JSON.stringify({
        ok: false,
        workspaceDir: targetDir,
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
          workspaceDir: targetDir,
          error: "Workspace contains zero architecture elements",
        }),
      );
      process.exit(1);
    }
    console.log(
      JSON.stringify({
        ok: true,
        workspaceDir: targetDir,
        elements: elementCount,
        roots: currentModel.rootIds.length,
        relations: currentModel.relations.length,
        presets: currentModel.presets.length,
      }),
    );
    process.exit(0);
  }

  const webDistDir = resolve(import.meta.dir, "../../web/dist");
  if (!existsSync(join(webDistDir, "index.html"))) {
    console.error(
      `Built web studio not found at '${webDistDir}'. Run 'bun run build' first.`,
    );
    process.exit(1);
  }

  let lastWarning: string | null = null;
  const sockets = new Set<Bun.ServerWebSocket<unknown>>();

  const server = Bun.serve({
    port,
    hostname: "127.0.0.1",
    fetch(req, srv) {
      const url = new URL(req.url);
      if (url.pathname === "/api/ws") {
        if (srv.upgrade(req)) return;
        return new Response("WebSocket upgrade failed", { status: 400 });
      }
      if (url.pathname === "/api/model") {
        return new Response(
          JSON.stringify({
            model: currentModel,
            warning: lastWarning,
            workspaceDir: targetDir,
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

  const watchDir = statSync(targetDir).isFile() ? dirname(targetDir) : targetDir;
  const watcher = chokidar.watch(watchDir, {
    ignoreInitial: true,
    ignored: /(^|[/\\])\../,
  });

  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  const scheduleReload = (filePath: string) => {
    if (!filePath.endsWith(".c4") && !filePath.endsWith(".likec4")) return;
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(async () => {
      try {
        currentModel = await loadArchModelFromWorkspace(targetDir);
        lastWarning = null;
      } catch (err) {
        lastWarning = err instanceof Error ? err.message : String(err);
      }
      const payload = JSON.stringify({
        type: "model:update",
        model: currentModel,
        warning: lastWarning,
      });
      for (const ws of sockets) {
        ws.send(payload);
      }
    }, 150);
  };

  watcher.on("change", scheduleReload);
  watcher.on("add", scheduleReload);
  watcher.on("unlink", scheduleReload);

  console.log(
    `Unfurl studio listening at http://127.0.0.1:${server.port} (watching ${targetDir})`,
  );
}

void main();
