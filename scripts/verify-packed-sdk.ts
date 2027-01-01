#!/usr/bin/env bun
import { execFileSync, spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { verifyWorkspaceVersions } from "./check-versions.ts";

const REPO_ROOT = join(import.meta.dir, "..");
const DIST_PACKAGES = join(REPO_ROOT, "dist-packages");

function extractTarball(tgzPath: string, destPkgDir: string): void {
  mkdirSync(destPkgDir, { recursive: true });
  execFileSync("tar", ["-xzf", tgzPath, "--strip-components=1", "-C", destPkgDir], {
    stdio: "inherit",
  });
}

function linkExternalDep(
  searchRoots: readonly string[],
  tmpNodeModules: string,
  dep: string,
): void {
  const src = searchRoots
    .map((root) => join(root, dep))
    .find((candidate) => existsSync(candidate));
  if (!src) {
    throw new Error(`Could not locate external runtime dependency '${dep}'`);
  }
  const dst = join(tmpNodeModules, dep);
  mkdirSync(join(dst, ".."), { recursive: true });
  if (!existsSync(dst)) {
    symlinkSync(src, dst, "dir");
  }
}

async function verifyNodeCliPackage(
  cliBinPath: string,
  tmpRoot: string,
): Promise<{ readonly c4Elements: number; readonly svgBytes: number; readonly htmlBytes: number }> {
  // Create a minimal official LikeC4 (.c4) fixture so we smoke-test .c4 compilation,
  // ArchModel JSON export, offline single-file HTML, and live Node HTTP studio under pure `node`
  const c4Dir = join(tmpRoot, "c4-smoke");
  mkdirSync(c4Dir, { recursive: true });
  const c4File = join(c4Dir, "architecture.c4");
  writeFileSync(
    c4File,
    `specification {
  element system
  element service
  element db { style { shape cylinder } }
}
model {
  shop = system 'Shop' {
    api = service 'API'
    store = db 'DB'
    api -> store 'SQL'
  }
  pay = system 'Pay'
  shop.api -> pay 'Charge'
}
`,
    "utf8",
  );

  // 1. dump-json `.c4` compilation under pure `node`
  const dumpRaw = execFileSync("node", [cliBinPath, "dump-json", c4File], {
    cwd: tmpRoot,
    encoding: "utf8",
  });
  const c4Model = JSON.parse(dumpRaw) as {
    elements: Record<string, unknown>;
    relations: unknown[];
  };
  const c4Elements = Object.keys(c4Model.elements).length;
  if (c4Elements < 4 || c4Model.relations.length < 2) {
    throw new Error(
      `Node CLI .c4 compilation failed: elements=${c4Elements}, relations=${c4Model.relations.length}`,
    );
  }

  // 2. export SVG from canonical ArchModel JSON under pure `node`
  const jsonModelPath = join(tmpRoot, "smoke-model.json");
  writeFileSync(jsonModelPath, dumpRaw, "utf8");
  const svgOut = join(tmpRoot, "smoke.svg");
  execFileSync("node", [cliBinPath, "export", jsonModelPath, "--out", svgOut], {
    cwd: tmpRoot,
    encoding: "utf8",
  });
  const svg = readFileSync(svgOut, "utf8");
  if (!svg.startsWith("<svg ")) {
    throw new Error("Node CLI export did not produce valid SVG");
  }

  // 3. build --single-file standalone HTML under pure `node` (zero Bun dependency!)
  const htmlOut = join(tmpRoot, "smoke.html");
  execFileSync(
    "node",
    [cliBinPath, "build", c4File, "--single-file", "--out", htmlOut],
    {
      cwd: tmpRoot,
      encoding: "utf8",
    },
  );
  const html = readFileSync(htmlOut, "utf8");
  if (
    !html.includes("window.__UNFURL_STATIC_BUNDLE__=") ||
    html.includes('<script type="module" src=')
  ) {
    throw new Error("Node CLI single-file build did not produce offline HTML");
  }

  // 4. Live HTTP + WebSocket server under pure `node` on ephemeral port 0
  const child = spawn("node", [cliBinPath, c4File, "--port", "0"], {
    cwd: tmpRoot,
    stdio: ["ignore", "pipe", "pipe"],
  });

  try {
    const port = await new Promise<number>((resolvePort, rejectPort) => {
      let stdoutBuf = "";
      let stderrBuf = "";
      const timer = setTimeout(() => {
        rejectPort(
          new Error(
            `Node CLI studio server did not become ready within 8s.\nstdout=${stdoutBuf}\nstderr=${stderrBuf}`,
          ),
        );
      }, 8000);

      child.stdout.on("data", (chunk: Buffer) => {
        stdoutBuf += chunk.toString("utf8");
        const m = stdoutBuf.match(/http:\/\/127\.0\.0\.1:(\d+)/);
        if (m?.[1]) {
          clearTimeout(timer);
          resolvePort(Number.parseInt(m[1], 10));
        }
      });
      child.stderr.on("data", (chunk: Buffer) => {
        stderrBuf += chunk.toString("utf8");
      });
      child.once("exit", (code) => {
        clearTimeout(timer);
        rejectPort(
          new Error(
            `Node CLI studio server exited prematurely (${code}).\nstderr=${stderrBuf}`,
          ),
        );
      });
    });

    const modelRes = await fetch(`http://127.0.0.1:${port}/api/model`);
    if (!modelRes.ok) {
      throw new Error(`/api/model returned HTTP ${modelRes.status}`);
    }
    const modelJson = (await modelRes.json()) as {
      model?: { elements?: Record<string, unknown> };
    };
    if (!modelJson.model?.elements) {
      throw new Error("/api/model payload missing model.elements");
    }

    const htmlRes = await fetch(`http://127.0.0.1:${port}/`);
    if (!htmlRes.ok) {
      throw new Error(`/ returned HTTP ${htmlRes.status}`);
    }
    const studioHtml = await htmlRes.text();
    if (!studioHtml.includes('<div id="root">')) {
      throw new Error("Node CLI studio index.html missing #root container");
    }
  } finally {
    child.kill("SIGTERM");
  }

  return {
    c4Elements,
    svgBytes: Buffer.byteLength(svg, "utf8"),
    htmlBytes: Buffer.byteLength(html, "utf8"),
  };
}

async function main(): Promise<void> {
  const { version } = verifyWorkspaceVersions(REPO_ROOT);
  const sdkTgz = join(DIST_PACKAGES, `zzqdeco-unfurl-${version}.tgz`);
  const loaderTgz = join(
    DIST_PACKAGES,
    `zzqdeco-unfurl-c4-loader-${version}.tgz`,
  );
  const cliTgz = join(DIST_PACKAGES, `zzqdeco-unfurl-cli-${version}.tgz`);

  if (!existsSync(sdkTgz) || !existsSync(loaderTgz) || !existsSync(cliTgz)) {
    throw new Error(
      `Packed tarballs not found in '${DIST_PACKAGES}'. Run 'bun run build:packages' first.`,
    );
  }

  const vsixPath = join(DIST_PACKAGES, `unfurl-vscode-${version}.vsix`);
  if (existsSync(vsixPath)) {
    const listing = execFileSync("unzip", ["-l", vsixPath], {
      encoding: "utf8",
    });
    for (const requiredEntry of [
      "[Content_Types].xml",
      "extension.vsixmanifest",
      "extension/package.json",
      "extension/dist/extension.cjs",
      "extension/dist/webview.js",
    ]) {
      if (!listing.includes(requiredEntry)) {
        throw new Error(
          `VSIX archive '${vsixPath}' is missing required entry '${requiredEntry}'`,
        );
      }
    }
  }

  const tmpRoot = mkdtempSync(join(tmpdir(), "unfurl-external-consumer-"));
  try {
    const tmpNodeModules = join(tmpRoot, "node_modules");
    const externalSearchRoots = [
      join(REPO_ROOT, "node_modules"),
      join(REPO_ROOT, "apps/cli/node_modules"),
      join(REPO_ROOT, "packages/c4-loader/node_modules"),
      join(REPO_ROOT, "packages/layout/node_modules"),
      join(REPO_ROOT, "packages/renderer/node_modules"),
    ];

    extractTarball(sdkTgz, join(tmpNodeModules, "@zzqdeco/unfurl"));
    extractTarball(loaderTgz, join(tmpNodeModules, "@zzqdeco/unfurl-c4-loader"));
    extractTarball(cliTgz, join(tmpNodeModules, "@zzqdeco/unfurl-cli"));

    // Link ONLY external public third-party deps (strictly NO @unfurl/* workspace symlinks!)
    for (const dep of ["elkjs", "rbush", "likec4", "chokidar", "@types/node"]) {
      linkExternalDep(externalSearchRoots, tmpNodeModules, dep);
    }
    if (existsSync(join(tmpNodeModules, "@unfurl"))) {
      throw new Error("Unexpected @unfurl workspace symlink in isolated consumer!");
    }

    writeFileSync(
      join(tmpRoot, "package.json"),
      `${JSON.stringify(
        {
          name: "external-unfurl-consumer",
          private: true,
          type: "module",
        },
        null,
        2,
      )}\n`,
      "utf8",
    );

    const consumerCode = `import {
  mountUnfurl,
  toCssVariables,
  UnfurlSession,
  type ArchModel,
  type KeyboardScope,
} from "@zzqdeco/unfurl";
import { computeMinimapLayout, projectFrontier, SceneAnimator } from "@zzqdeco/unfurl/core";
import { CompoundIncrementalLayouter, computeFitCamera } from "@zzqdeco/unfurl/layout";
import { loadArchModelFromSource } from "@zzqdeco/unfurl-c4-loader";

// Type-level check of mountUnfurl signature with scoped keyboard & minimap options
const _checkMountType: (canvas: HTMLCanvasElement, model: ArchModel) => UnfurlSession = (
  canvas,
  model,
) => {
  const scope: KeyboardScope = "element";
  void toCssVariables("dark");
  return mountUnfurl(canvas, { model, keyboardScope: scope, syncUrlHash: false, minimap: true });
};
void _checkMountType;

const source = \`
  specification {
    element system
    element service
    element db { style { shape cylinder } }
  }
  model {
    shop = system 'Shop' {
      api = service 'API'
      store = db 'DB'
      api -> store 'SQL'
    }
    pay = system 'Pay'
    shop.api -> pay 'Charge'
  }
\`;

const model = await loadArchModelFromSource(source);
const frontier = projectFrontier(model, {
  expandedIds: new Set(),
  rootScope: null,
  spotlightId: null,
  direction: "RIGHT",
});
const layouter = new CompoundIncrementalLayouter();
const scene = await layouter.layout(frontier, null);
const cam = computeFitCamera(scene.bounds, { width: 1200, height: 800 });

const animator = new SceneAnimator();
animator.transitionTo(
  scene,
  {
    enteredFrom: new Map(),
    exitedInto: new Map(),
    edgeSplitFrom: new Map(),
    edgeMergedInto: new Map(),
  },
  cam,
);
const frame = animator.buildFrame(1200, 800, {
  hoveredNodeId: null,
  hoveredEdgeId: null,
  selectedNodeId: null,
  selectedEdgeId: null,
});
const mm = computeMinimapLayout(frame.displayList.worldBounds, cam, 1200, 800);
if (!mm) throw new Error("Expected minimap layout on 1200x800 viewport");

const session = new UnfurlSession({ syncUrlHash: false, keyboardScope: "element" });
await session.loadModel(model);
await session.unfurl("shop");
const expandedCount = session.getSnapshot().frontier?.orderedNodeIds.length ?? 0;
session.destroy();

if (frame.displayList.nodes.length !== 2 || expandedCount !== 4) {
  throw new Error(\`Unexpected consumer counts: nodes=\${frame.displayList.nodes.length}, expanded=\${expandedCount}\`);
}

console.log(
  JSON.stringify({
    ok: true,
    compiledElements: Object.keys(model.elements).length,
    initialNodes: frame.displayList.nodes.length,
    expandedNodes: expandedCount,
  }),
);
process.exit(0);
`;

    writeFileSync(join(tmpRoot, "consumer.ts"), consumerCode, "utf8");

    // 1. Strict TypeScript check under NodeNext (strictest ESM resolution)
    const tsconfigNodeNext = join(tmpRoot, "tsconfig.nodenext.json");
    writeFileSync(
      tsconfigNodeNext,
      `${JSON.stringify(
        {
          compilerOptions: {
            target: "ES2023",
            module: "NodeNext",
            moduleResolution: "NodeNext",
            lib: ["ES2023", "DOM", "DOM.Iterable"],
            strict: true,
            noEmit: true,
            skipLibCheck: true,
          },
          include: ["consumer.ts"],
        },
        null,
        2,
      )}\n`,
      "utf8",
    );
    execFileSync("bunx", ["tsc", "-p", tsconfigNodeNext], {
      cwd: tmpRoot,
      stdio: "inherit",
    });

    // 2. Strict TypeScript check under Bundler (Vite / Next.js / Webpack)
    const tsconfigBundler = join(tmpRoot, "tsconfig.bundler.json");
    writeFileSync(
      tsconfigBundler,
      `${JSON.stringify(
        {
          compilerOptions: {
            target: "ES2023",
            module: "ESNext",
            moduleResolution: "Bundler",
            lib: ["ES2023", "DOM", "DOM.Iterable"],
            strict: true,
            noEmit: true,
            skipLibCheck: true,
          },
          include: ["consumer.ts"],
        },
        null,
        2,
      )}\n`,
      "utf8",
    );
    execFileSync("bunx", ["tsc", "-p", tsconfigBundler], {
      cwd: tmpRoot,
      stdio: "inherit",
    });

    // 3. Execute SDK consumer end-to-end against extracted .tgz packages
    const runtimeOut = execFileSync("bun", ["run", "consumer.ts"], {
      cwd: tmpRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "inherit"],
    }).trim();

    // 4. Execute packed `@zzqdeco/unfurl-cli` strictly under native Node.js (`node`)
    const cliBin = join(tmpNodeModules, "@zzqdeco/unfurl-cli/dist/index.js");
    const cliSmoke = await verifyNodeCliPackage(cliBin, tmpRoot);

    console.log(
      JSON.stringify({
        sdk: JSON.parse(runtimeOut),
        nodeCli: cliSmoke,
      }),
    );
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
