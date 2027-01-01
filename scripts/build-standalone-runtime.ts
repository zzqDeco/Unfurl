#!/usr/bin/env bun
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const REPO_ROOT = join(import.meta.dir, "..");
const WEB_DIR = join(REPO_ROOT, "apps/web");
const OUT_DIR = join(REPO_ROOT, "apps/cli/build/standalone");
const ENTRY = join(WEB_DIR, "src/main.tsx");

async function main(): Promise<void> {
  if (!existsSync(ENTRY)) {
    throw new Error(`Web Studio entry not found at '${ENTRY}'`);
  }
  mkdirSync(OUT_DIR, { recursive: true });

  const buildResult = await Bun.build({
    entrypoints: [ENTRY],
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
    throw new Error(`Failed to build standalone studio runtime:\n${msgs}`);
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
  if (!cssText && existsSync(join(WEB_DIR, "src/styles.css"))) {
    cssText = readFileSync(join(WEB_DIR, "src/styles.css"), "utf8");
  }

  writeFileSync(join(OUT_DIR, "standalone-runtime.iife.js"), jsText, "utf8");
  writeFileSync(join(OUT_DIR, "standalone-runtime.css"), cssText, "utf8");

  console.log(
    JSON.stringify({
      ok: true,
      jsBytes: Buffer.byteLength(jsText, "utf8"),
      cssBytes: Buffer.byteLength(cssText, "utf8"),
    }),
  );
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
