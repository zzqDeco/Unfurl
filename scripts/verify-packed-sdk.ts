#!/usr/bin/env bun
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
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

function main(): void {
  const { version } = verifyWorkspaceVersions(REPO_ROOT);
  const sdkTgz = join(DIST_PACKAGES, `zzqdeco-unfurl-${version}.tgz`);
  const loaderTgz = join(
    DIST_PACKAGES,
    `zzqdeco-unfurl-c4-loader-${version}.tgz`,
  );

  if (!existsSync(sdkTgz) || !existsSync(loaderTgz)) {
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
      join(REPO_ROOT, "packages/c4-loader/node_modules"),
      join(REPO_ROOT, "packages/layout/node_modules"),
      join(REPO_ROOT, "packages/renderer/node_modules"),
    ];

    extractTarball(sdkTgz, join(tmpNodeModules, "@zzqdeco/unfurl"));
    extractTarball(loaderTgz, join(tmpNodeModules, "@zzqdeco/unfurl-c4-loader"));

    // Link ONLY external public third-party deps (strictly NO @unfurl/* workspace symlinks!)
    for (const dep of ["elkjs", "rbush", "likec4", "@types/node"]) {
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
  UnfurlSession,
  type ArchModel,
  type KeyboardScope,
} from "@zzqdeco/unfurl";
import { projectFrontier, SceneAnimator } from "@zzqdeco/unfurl/core";
import { CompoundIncrementalLayouter, computeFitCamera } from "@zzqdeco/unfurl/layout";
import { loadArchModelFromSource } from "@zzqdeco/unfurl-c4-loader";

// Type-level check of mountUnfurl signature with scoped keyboard options
const _checkMountType: (canvas: HTMLCanvasElement, model: ArchModel) => UnfurlSession = (
  canvas,
  model,
) => {
  const scope: KeyboardScope = "element";
  return mountUnfurl(canvas, { model, keyboardScope: scope, syncUrlHash: false });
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

    // 3. Execute consumer end-to-end against extracted .tgz packages
    const runtimeOut = execFileSync("bun", ["run", "consumer.ts"], {
      cwd: tmpRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "inherit"],
    }).trim();
    console.log(runtimeOut);
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
}

main();
