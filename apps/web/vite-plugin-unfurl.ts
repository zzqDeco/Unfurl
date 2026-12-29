import { statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { ArchModel } from "@unfurl/contracts";
import { loadArchModelFromWorkspace } from "@unfurl/c4-loader";
import chokidar from "chokidar";
import type { Plugin, ViteDevServer } from "vite";

export function unfurlC4Plugin(defaultWorkspaceDir: string): Plugin {
  const workspaceDir = resolve(
    process.env["UNFURL_WORKSPACE"] ?? defaultWorkspaceDir,
  );
  let cachedModel: ArchModel | null = null;
  let lastError: string | null = null;

  async function reloadModel(): Promise<ArchModel | null> {
    try {
      cachedModel = await loadArchModelFromWorkspace(workspaceDir);
      lastError = null;
      return cachedModel;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      return cachedModel;
    }
  }

  return {
    name: "unfurl-c4-live-model",
    configureServer(server: ViteDevServer) {
      void reloadModel();

      server.middlewares.use("/api/model", async (_req, res) => {
        if (!cachedModel) {
          await reloadModel();
        }
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        if (cachedModel) {
          res.statusCode = 200;
          res.end(
            JSON.stringify({
              model: cachedModel,
              warning: lastError,
              workspaceDir,
            }),
          );
        } else {
          res.statusCode = 500;
          res.end(
            JSON.stringify({
              error: lastError ?? "Failed to load LikeC4 model",
            }),
          );
        }
      });

      const watchDir = statSync(workspaceDir).isFile()
        ? dirname(workspaceDir)
        : workspaceDir;
      const watcher = chokidar.watch(watchDir, {
        ignoreInitial: true,
        ignored: /(^|[/\\])\../,
      });

      let timer: ReturnType<typeof setTimeout> | null = null;
      const scheduleReload = (filePath: string) => {
        if (!filePath.endsWith(".c4") && !filePath.endsWith(".likec4")) return;
        if (timer) clearTimeout(timer);
        timer = setTimeout(async () => {
          const updated = await reloadModel();
          if (updated) {
            server.ws.send({
              type: "custom",
              event: "unfurl:model-update",
              data: { model: updated, warning: lastError },
            });
          }
        }, 120);
      };

      watcher.on("change", scheduleReload);
      watcher.on("add", scheduleReload);
      watcher.on("unlink", scheduleReload);

      server.httpServer?.once("close", () => {
        if (timer) clearTimeout(timer);
        void watcher.close();
      });
    },
  };
}
