import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { Duplex } from "node:stream";
import { basename, dirname, extname, join, resolve, sep } from "node:path";
import type { ArchModel } from "@unfurl/contracts";
import chokidar from "chokidar";
import { resolveWebDistDir } from "./static-builder.ts";

const WS_MAGIC_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

const MIME_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

const WATCHED_EXTS = new Set([
  ".c4",
  ".likec4",
  ".json",
  ".ts",
  ".tsx",
  ".go",
  ".rs",
  ".py",
  ".yml",
  ".yaml",
]);

const WATCHED_BASENAMES = new Set([
  "go.mod",
  "go.work",
  "cargo.toml",
  "pyproject.toml",
]);

function encodeWsFrame(opcode: number, payload: Buffer): Buffer {
  const len = payload.length;
  let header: Buffer;
  if (len < 126) {
    header = Buffer.from([0x80 | opcode, len]);
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function sendWsText(socket: Duplex, text: string): void {
  if (socket.destroyed || !socket.writable) return;
  socket.write(encodeWsFrame(0x1, Buffer.from(text, "utf8")));
}

export interface StudioServerOptions {
  readonly port: number;
  readonly targetDir: string;
  readonly getPayload: () => {
    readonly model: ArchModel;
    readonly baseModel?: ArchModel | null;
    readonly warning: string | null;
  };
  readonly watchTarget?: string;
  readonly onReload?: () => Promise<void>;
}

/**
 * Pure Node.js + Bun portable HTTP & RFC 6455 WebSocket server for Unfurl Studio.
 * Zero Bun-specific runtime APIs and zero third-party WebSocket dependencies.
 */
export function startStudioServer(options: StudioServerOptions): Server {
  const webDistDir = resolveWebDistDir();
  if (!existsSync(join(webDistDir, "index.html"))) {
    console.error(
      `Built web studio not found at '${webDistDir}'. Run 'bun run build' first.`,
    );
    process.exit(1);
  }

  const sockets = new Set<Duplex>();

  const server = createServer((req, res) => {
    const reqUrl = new URL(
      req.url ?? "/",
      `http://${req.headers.host ?? "127.0.0.1"}`,
    );

    if (reqUrl.pathname === "/api/model") {
      const p = options.getPayload();
      const body = JSON.stringify({
        model: p.model,
        baseModel: p.baseModel ?? null,
        warning: p.warning,
        workspaceDir: options.targetDir,
      });
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(body);
      return;
    }

    const relPath =
      reqUrl.pathname === "/" ? "index.html" : reqUrl.pathname.replace(/^\/+/, "");
    const candidate = resolve(webDistDir, relPath);
    const safePath =
      candidate === webDistDir || candidate.startsWith(`${webDistDir}${sep}`)
        ? candidate
        : join(webDistDir, "index.html");
    const finalFile =
      existsSync(safePath) && statSync(safePath).isFile()
        ? safePath
        : join(webDistDir, "index.html");

    const mime =
      MIME_TYPES[extname(finalFile).toLowerCase()] ??
      "application/octet-stream";
    try {
      const data = readFileSync(finalFile);
      res.writeHead(200, { "Content-Type": mime });
      res.end(data);
    } catch {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not found");
    }
  });

  // RFC 6455 WebSocket upgrade on `/api/ws` for live hot-reload pushes
  server.on("upgrade", (req, socket) => {
    const reqUrl = new URL(
      req.url ?? "/",
      `http://${req.headers.host ?? "127.0.0.1"}`,
    );
    const key = req.headers["sec-websocket-key"];
    if (reqUrl.pathname !== "/api/ws" || typeof key !== "string") {
      socket.write("HTTP/1.1 400 Bad Request\r\n\r\n");
      socket.destroy();
      return;
    }

    const accept = createHash("sha1")
      .update(`${key}${WS_MAGIC_GUID}`)
      .digest("base64");
    socket.write(
      "HTTP/1.1 101 Switching Protocols\r\n" +
        "Upgrade: websocket\r\n" +
        "Connection: Upgrade\r\n" +
        `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );

    sockets.add(socket);

    socket.on("data", (chunk: Buffer) => {
      if (chunk.length < 2) return;
      const opcode = chunk[0]! & 0x0f;
      if (opcode === 0x8) {
        // Close frame
        socket.end(encodeWsFrame(0x8, Buffer.alloc(0)));
        sockets.delete(socket);
      } else if (opcode === 0x9) {
        // Ping -> Pong
        socket.write(encodeWsFrame(0xa, Buffer.alloc(0)));
      }
    });

    const cleanup = () => {
      sockets.delete(socket);
    };
    socket.on("close", cleanup);
    socket.on("error", cleanup);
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
      const ext = extname(filePath).toLowerCase();
      const base = basename(filePath).toLowerCase();
      if (!WATCHED_EXTS.has(ext) && !WATCHED_BASENAMES.has(base)) {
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
          sendWsText(ws, payload);
        }
      }, 150);
    };

    watcher.on("change", scheduleReload);
    watcher.on("add", scheduleReload);
    watcher.on("unlink", scheduleReload);

    server.on("close", () => {
      void watcher.close();
    });
  }

  server.listen(options.port, "127.0.0.1", () => {
    const addr = server.address();
    const actualPort =
      addr && typeof addr === "object" ? addr.port : options.port;
    console.log(
      `Unfurl studio listening at http://127.0.0.1:${actualPort} (${options.targetDir})`,
    );
  });

  return server;
}
