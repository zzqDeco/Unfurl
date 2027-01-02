#!/usr/bin/env bun
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import ts from "typescript";
import { verifyWorkspaceVersions } from "./check-versions.ts";

const REPO_ROOT = join(import.meta.dir, "..");
const PACKAGES_ROOT = join(REPO_ROOT, "packages");
const OUT_ROOT = join(REPO_ROOT, "dist-packages");

function collectFiles(dir: string, predicate: (name: string) => boolean): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      out.push(...collectFiles(full, predicate));
    } else if (predicate(entry)) {
      out.push(full);
    }
  }
  return out;
}

function toPosixRelative(fromDir: string, toFile: string): string {
  const rel = relative(fromDir, toFile).split(sep).join("/");
  return rel.startsWith(".") ? rel : `./${rel}`;
}

function rewriteWorkspaceSpecifiersInDts(
  typesRootDir: string,
  specifierTargets: Readonly<Record<string, string>>,
): void {
  const dtsFiles = collectFiles(typesRootDir, (name) => name.endsWith(".d.ts"));
  for (const filePath of dtsFiles) {
    const sourceText = readFileSync(filePath, "utf8");
    const sf = ts.createSourceFile(
      filePath,
      sourceText,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TS,
    );

    const replacements: Array<{ start: number; end: number; text: string }> = [];

    const maybeRecordLiteral = (lit: ts.StringLiteral): void => {
      const target = specifierTargets[lit.text];
      if (target) {
        const rel = toPosixRelative(dirname(filePath), target);
        replacements.push({
          start: lit.getStart(sf),
          end: lit.getEnd(),
          text: JSON.stringify(rel),
        });
        return;
      }
      if (
        lit.text.startsWith(".") &&
        (lit.text.endsWith(".ts") || lit.text.endsWith(".tsx"))
      ) {
        const rewritten = lit.text.replace(/\.tsx?$/, ".js");
        replacements.push({
          start: lit.getStart(sf),
          end: lit.getEnd(),
          text: JSON.stringify(rewritten),
        });
      }
    };

    const visit = (node: ts.Node): void => {
      if (
        (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
        node.moduleSpecifier &&
        ts.isStringLiteral(node.moduleSpecifier)
      ) {
        maybeRecordLiteral(node.moduleSpecifier);
      } else if (
        ts.isImportTypeNode(node) &&
        ts.isLiteralTypeNode(node.argument) &&
        ts.isStringLiteral(node.argument.literal)
      ) {
        maybeRecordLiteral(node.argument.literal);
      } else if (
        ts.isCallExpression(node) &&
        node.expression.kind === ts.SyntaxKind.ImportKeyword &&
        node.arguments.length === 1 &&
        node.arguments[0] &&
        ts.isStringLiteral(node.arguments[0])
      ) {
        maybeRecordLiteral(node.arguments[0]);
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);

    if (replacements.length > 0) {
      replacements.sort((a, b) => b.start - a.start);
      let updated = sourceText;
      for (const rep of replacements) {
        updated = `${updated.slice(0, rep.start)}${rep.text}${updated.slice(rep.end)}`;
      }
      writeFileSync(filePath, updated, "utf8");
    }
  }
}

function assertCleanDistribution(distDir: string): void {
  const files = collectFiles(
    distDir,
    (name) => name.endsWith(".js") || name.endsWith(".d.ts"),
  );
  if (files.length === 0) {
    throw new Error(`Distribution directory '${distDir}' emitted zero files.`);
  }

  for (const filePath of files) {
    const sourceText = readFileSync(filePath, "utf8");
    const sf = ts.createSourceFile(
      filePath,
      sourceText,
      ts.ScriptTarget.Latest,
      true,
      filePath.endsWith(".d.ts") ? ts.ScriptKind.TS : ts.ScriptKind.JS,
    );

    const checkSpec = (spec: string): void => {
      if (spec.startsWith("@unfurl/")) {
        throw new Error(
          `Leaked internal workspace import '${spec}' in '${relative(REPO_ROOT, filePath)}'`,
        );
      }
      if (spec.endsWith(".ts") || spec.endsWith(".tsx")) {
        throw new Error(
          `Leaked raw TypeScript import extension '${spec}' in '${relative(REPO_ROOT, filePath)}'`,
        );
      }
    };

    const visit = (node: ts.Node): void => {
      if (
        (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
        node.moduleSpecifier &&
        ts.isStringLiteral(node.moduleSpecifier)
      ) {
        checkSpec(node.moduleSpecifier.text);
      } else if (
        ts.isImportTypeNode(node) &&
        ts.isLiteralTypeNode(node.argument) &&
        ts.isStringLiteral(node.argument.literal)
      ) {
        checkSpec(node.argument.literal.text);
      } else if (
        ts.isCallExpression(node) &&
        node.expression.kind === ts.SyntaxKind.ImportKeyword &&
        node.arguments.length === 1 &&
        node.arguments[0] &&
        ts.isStringLiteral(node.arguments[0])
      ) {
        checkSpec(node.arguments[0].text);
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
}

function emitDeclarations(
  tempDir: string,
  name: string,
  outDir: string,
  includeGlobs: readonly string[],
  paths: Readonly<Record<string, readonly string[]>>,
  lib: readonly string[],
  types: readonly string[] = [],
): void {
  const tsconfigPath = join(tempDir, `tsconfig.${name}.json`);
  const tsconfig = {
    compilerOptions: {
      target: "ES2023",
      module: "ESNext",
      moduleResolution: "Bundler",
      allowImportingTsExtensions: true,
      rewriteRelativeImportExtensions: true,
      declaration: true,
      emitDeclarationOnly: true,
      strict: true,
      noUncheckedIndexedAccess: true,
      exactOptionalPropertyTypes: false,
      verbatimModuleSyntax: true,
      skipLibCheck: true,
      lib,
      typeRoots: [join(REPO_ROOT, "node_modules/@types")],
      types,
      rootDir: PACKAGES_ROOT,
      outDir,
      paths,
    },
    include: includeGlobs,
  };
  writeFileSync(tsconfigPath, `${JSON.stringify(tsconfig, null, 2)}\n`, "utf8");
  execFileSync("bunx", ["tsc", "-p", tsconfigPath], {
    cwd: REPO_ROOT,
    stdio: "inherit",
  });
}

function packTarball(pkgDir: string, destDir: string): string {
  const output = execFileSync("npm", ["pack", "--pack-destination", destDir], {
    cwd: pkgDir,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
  const lines = output.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const filename = lines[lines.length - 1]!.trim();
  const fullPath = join(destDir, filename);
  if (!existsSync(fullPath)) {
    throw new Error(`Expected packed tarball at '${fullPath}'`);
  }
  return fullPath;
}

async function buildSdkPackage(version: string, tempDir: string): Promise<string> {
  const pkgDir = join(OUT_ROOT, "unfurl");
  const distDir = join(pkgDir, "dist");
  const typesDir = join(distDir, "types");
  mkdirSync(distDir, { recursive: true });

  const buildResult = await Bun.build({
    entrypoints: [
      join(PACKAGES_ROOT, "sdk/src/index.ts"),
      join(PACKAGES_ROOT, "sdk/src/core.ts"),
      join(PACKAGES_ROOT, "sdk/src/layout.ts"),
      join(PACKAGES_ROOT, "sdk/src/worker-entry.ts"),
    ],
    outdir: distDir,
    root: join(PACKAGES_ROOT, "sdk/src"),
    target: "browser",
    format: "esm",
    splitting: true,
    sourcemap: "linked",
    external: ["elkjs", "elkjs/*", "rbush"],
  });

  if (!buildResult.success) {
    const msgs = buildResult.logs.map((l) => l.message).join("\n");
    throw new Error(`Failed to bundle @zzqdeco/unfurl:\n${msgs}`);
  }

  emitDeclarations(
    tempDir,
    "sdk",
    typesDir,
    [
      join(PACKAGES_ROOT, "contracts/src/**/*.ts"),
      join(PACKAGES_ROOT, "projection/src/**/*.ts"),
      join(PACKAGES_ROOT, "layout/src/**/*.ts"),
      join(PACKAGES_ROOT, "renderer/src/**/*.ts"),
      join(PACKAGES_ROOT, "sdk/src/**/*.ts"),
    ],
    {
      "@unfurl/contracts": [join(PACKAGES_ROOT, "contracts/src/index.ts")],
      "@unfurl/projection": [join(PACKAGES_ROOT, "projection/src/index.ts")],
      "@unfurl/layout": [join(PACKAGES_ROOT, "layout/src/index.ts")],
      "@unfurl/layout/camera": [join(PACKAGES_ROOT, "layout/src/anchor-pin.ts")],
      "@unfurl/layout/protocol": [
        join(PACKAGES_ROOT, "layout/src/compact-protocol.ts"),
      ],
      "@unfurl/renderer": [join(PACKAGES_ROOT, "renderer/src/index.ts")],
      "@unfurl/renderer/core": [join(PACKAGES_ROOT, "renderer/src/core/index.ts")],
    },
    ["ES2023", "DOM", "DOM.Iterable"],
  );

  rewriteWorkspaceSpecifiersInDts(typesDir, {
    "@unfurl/contracts": join(typesDir, "contracts/src/index.js"),
    "@unfurl/projection": join(typesDir, "projection/src/index.js"),
    "@unfurl/layout": join(typesDir, "layout/src/index.js"),
    "@unfurl/layout/camera": join(typesDir, "layout/src/anchor-pin.js"),
    "@unfurl/layout/protocol": join(typesDir, "layout/src/compact-protocol.js"),
    "@unfurl/renderer": join(typesDir, "renderer/src/index.js"),
    "@unfurl/renderer/core": join(typesDir, "renderer/src/core/index.js"),
  });

  writeFileSync(
    join(distDir, "index.d.ts"),
    'export * from "./types/sdk/src/index.js";\n',
    "utf8",
  );
  writeFileSync(
    join(distDir, "core.d.ts"),
    'export * from "./types/sdk/src/core.js";\n',
    "utf8",
  );
  writeFileSync(
    join(distDir, "layout.d.ts"),
    'export * from "./types/sdk/src/layout.js";\n',
    "utf8",
  );
  writeFileSync(
    join(distDir, "worker-entry.d.ts"),
    'export * from "./types/sdk/src/worker-entry.js";\n',
    "utf8",
  );

  assertCleanDistribution(distDir);

  const layoutPkg = JSON.parse(
    readFileSync(join(PACKAGES_ROOT, "layout/package.json"), "utf8"),
  ) as { dependencies: Record<string, string> };
  const rendererPkg = JSON.parse(
    readFileSync(join(PACKAGES_ROOT, "renderer/package.json"), "utf8"),
  ) as { dependencies: Record<string, string> };

  const manifest = {
    name: "@zzqdeco/unfurl",
    version,
    description:
      "Embeddable, framework-agnostic 120fps in-place unfurling software architecture canvas SDK.",
    license: "Apache-2.0",
    type: "module",
    sideEffects: ["./dist/worker-entry.js"],
    main: "./dist/index.js",
    types: "./dist/index.d.ts",
    exports: {
      ".": {
        types: "./dist/index.d.ts",
        default: "./dist/index.js",
      },
      "./core": {
        types: "./dist/core.d.ts",
        default: "./dist/core.js",
      },
      "./layout": {
        types: "./dist/layout.d.ts",
        default: "./dist/layout.js",
      },
      "./worker": {
        types: "./dist/worker-entry.d.ts",
        default: "./dist/worker-entry.js",
      },
    },
    files: ["dist", "README.md", "LICENSE"],
    repository: {
      type: "git",
      url: "git+https://github.com/zzqDeco/Unfurl.git",
    },
    homepage: "https://github.com/zzqDeco/Unfurl",
    publishConfig: {
      access: "public",
    },
    dependencies: {
      elkjs: layoutPkg.dependencies["elkjs"] ?? "^0.12.2",
      rbush: rendererPkg.dependencies["rbush"] ?? "^4.0.1",
    },
  };

  writeFileSync(
    join(pkgDir, "package.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
    "utf8",
  );
  copyFileSync(join(REPO_ROOT, "LICENSE"), join(pkgDir, "LICENSE"));
  writeFileSync(
    join(pkgDir, "README.md"),
    `# @zzqdeco/unfurl

Framework-agnostic 120fps in-place unfurling architecture canvas SDK.

## Install

\`\`\`bash
npm install @zzqdeco/unfurl
# or install directly from a GitHub Release tarball:
npm install https://github.com/zzqDeco/Unfurl/releases/download/v${version}/zzqdeco-unfurl-${version}.tgz
\`\`\`

## Quick Start

\`\`\`ts
import { mountUnfurl } from "@zzqdeco/unfurl";

const diagram = mountUnfurl(canvasElement, {
  theme: "dark",
  keyboardScope: "element", // restricts keyboard listeners to the focused canvas element
});

await diagram.loadModel(archModel);
await diagram.unfurl("mall");
\`\`\`

## Subpath Exports

- \`@zzqdeco/unfurl\`: \`mountUnfurl\`, \`UnfurlSession\`, Canvas 2D renderer, projection engine, and TypeScript contracts.
- \`@zzqdeco/unfurl/core\`: Headless, zero-DOM projection, spring physics, polyline geometry, hit-map, and vector SVG renderer.
- \`@zzqdeco/unfurl/layout\`: \`CompoundIncrementalLayouter\` and focal camera compensation utilities.
- \`@zzqdeco/unfurl/worker\`: Optional Web Worker entry point for off-main-thread ELK layout execution.
`,
    "utf8",
  );

  return packTarball(pkgDir, OUT_ROOT);
}

async function buildLoaderPackage(
  version: string,
  tempDir: string,
): Promise<string> {
  const pkgDir = join(OUT_ROOT, "unfurl-c4-loader");
  const distDir = join(pkgDir, "dist");
  const typesDir = join(distDir, "types");
  mkdirSync(distDir, { recursive: true });

  const buildResult = await Bun.build({
    entrypoints: [join(PACKAGES_ROOT, "c4-loader/src/index.ts")],
    outdir: distDir,
    root: join(PACKAGES_ROOT, "c4-loader/src"),
    target: "node",
    format: "esm",
    sourcemap: "linked",
    external: ["likec4", "likec4/*", "node:*"],
  });

  if (!buildResult.success) {
    const msgs = buildResult.logs.map((l) => l.message).join("\n");
    throw new Error(`Failed to bundle @zzqdeco/unfurl-c4-loader:\n${msgs}`);
  }

  emitDeclarations(
    tempDir,
    "loader",
    typesDir,
    [
      join(PACKAGES_ROOT, "contracts/src/**/*.ts"),
      join(PACKAGES_ROOT, "c4-loader/src/**/*.ts"),
    ],
    {
      "@unfurl/contracts": [join(PACKAGES_ROOT, "contracts/src/index.ts")],
    },
    ["ES2023"],
    ["node"],
  );

  rewriteWorkspaceSpecifiersInDts(typesDir, {
    "@unfurl/contracts": join(typesDir, "contracts/src/index.js"),
  });

  writeFileSync(
    join(distDir, "index.d.ts"),
    'export * from "./types/c4-loader/src/index.js";\n',
    "utf8",
  );

  assertCleanDistribution(distDir);

  const loaderPkg = JSON.parse(
    readFileSync(join(PACKAGES_ROOT, "c4-loader/package.json"), "utf8"),
  ) as { dependencies: Record<string, string> };

  const manifest = {
    name: "@zzqdeco/unfurl-c4-loader",
    version,
    description:
      "Black-box LikeC4 workspace compiler producing canonical Unfurl ArchModel JSON.",
    license: "Apache-2.0",
    type: "module",
    main: "./dist/index.js",
    types: "./dist/index.d.ts",
    exports: {
      ".": {
        types: "./dist/index.d.ts",
        default: "./dist/index.js",
      },
    },
    files: ["dist", "README.md", "LICENSE"],
    repository: {
      type: "git",
      url: "git+https://github.com/zzqDeco/Unfurl.git",
    },
    homepage: "https://github.com/zzqDeco/Unfurl",
    publishConfig: {
      access: "public",
    },
    dependencies: {
      likec4: loaderPkg.dependencies["likec4"] ?? "^1.62.0",
    },
  };

  writeFileSync(
    join(pkgDir, "package.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
    "utf8",
  );
  copyFileSync(join(REPO_ROOT, "LICENSE"), join(pkgDir, "LICENSE"));
  writeFileSync(
    join(pkgDir, "README.md"),
    `# @zzqdeco/unfurl-c4-loader

Compiles official LikeC4 (\`.c4\`) workspaces and files into canonical \`ArchModel\` JSON for \`@zzqdeco/unfurl\`.

## Usage

\`\`\`ts
import { loadArchModelFromWorkspace } from "@zzqdeco/unfurl-c4-loader";

const model = await loadArchModelFromWorkspace("./architecture");
\`\`\`
`,
    "utf8",
  );

  return packTarball(pkgDir, OUT_ROOT);
}

async function buildCliPackage(version: string): Promise<string> {
  const pkgDir = join(OUT_ROOT, "unfurl-cli");
  const distDir = join(pkgDir, "dist");
  const webDistSrc = join(REPO_ROOT, "apps/web/dist");
  const standaloneSrc = join(REPO_ROOT, "apps/cli/build/standalone");
  if (!existsSync(join(webDistSrc, "index.html"))) {
    throw new Error(
      `Built web studio not found at '${webDistSrc}'. Run 'bun run build' before 'bun run build:packages'.`,
    );
  }
  if (!existsSync(join(standaloneSrc, "standalone-runtime.iife.js"))) {
    throw new Error(
      `Standalone studio runtime not found at '${standaloneSrc}'. Run 'bun run build' before 'bun run build:packages'.`,
    );
  }
  mkdirSync(distDir, { recursive: true });

  const buildResult = await Bun.build({
    entrypoints: [join(REPO_ROOT, "apps/cli/src/index.ts")],
    outdir: distDir,
    root: join(REPO_ROOT, "apps/cli/src"),
    target: "node",
    format: "esm",
    sourcemap: "linked",
    external: [
      "likec4",
      "likec4/*",
      "elkjs",
      "elkjs/*",
      "rbush",
      "chokidar",
      "node:*",
    ],
  });

  if (!buildResult.success) {
    const msgs = buildResult.logs.map((l) => l.message).join("\n");
    throw new Error(`Failed to bundle @zzqdeco/unfurl-cli:\n${msgs}`);
  }

  const entryPath = join(distDir, "index.js");
  let jsOut = readFileSync(entryPath, "utf8");
  if (!jsOut.startsWith("#!/usr/bin/env node")) {
    jsOut = `#!/usr/bin/env node\n${jsOut.replace(/^#![^\n]*\n/, "")}`;
    writeFileSync(entryPath, jsOut, "utf8");
  }
  chmodSync(entryPath, 0o755);

  // Validate only CLI server JS (before copying minified frontend assets into dist/web)
  assertCleanDistribution(distDir);

  // Embed pre-built Web Studio + isolated standalone runtime so `unfurl` works out of the box under pure Node.js
  cpSync(webDistSrc, join(distDir, "web"), { recursive: true });
  cpSync(standaloneSrc, join(distDir, "standalone"), { recursive: true });

  const cliPkg = JSON.parse(
    readFileSync(join(REPO_ROOT, "apps/cli/package.json"), "utf8"),
  ) as { dependencies: Record<string, string> };
  const loaderPkg = JSON.parse(
    readFileSync(join(PACKAGES_ROOT, "c4-loader/package.json"), "utf8"),
  ) as { dependencies: Record<string, string> };
  const layoutPkg = JSON.parse(
    readFileSync(join(PACKAGES_ROOT, "layout/package.json"), "utf8"),
  ) as { dependencies: Record<string, string> };
  const rendererPkg = JSON.parse(
    readFileSync(join(PACKAGES_ROOT, "renderer/package.json"), "utf8"),
  ) as { dependencies: Record<string, string> };

  const manifest = {
    name: "@zzqdeco/unfurl-cli",
    version,
    description:
      "Node.js & Bun native CLI for Unfurl: live LikeC4 (.c4) & ArchModel JSON studio, headless vector SVG & offline HTML export, and visual architecture diff.",
    license: "Apache-2.0",
    type: "module",
    engines: {
      node: ">=20",
    },
    bin: {
      unfurl: "./dist/index.js",
    },
    files: ["dist", "README.md", "LICENSE"],
    repository: {
      type: "git",
      url: "git+https://github.com/zzqDeco/Unfurl.git",
    },
    homepage: "https://github.com/zzqDeco/Unfurl",
    publishConfig: {
      access: "public",
    },
    dependencies: {
      chokidar: cliPkg.dependencies["chokidar"] ?? "^4.0.3",
      elkjs: layoutPkg.dependencies["elkjs"] ?? "^0.12.2",
      likec4: loaderPkg.dependencies["likec4"] ?? "^1.62.0",
      rbush: rendererPkg.dependencies["rbush"] ?? "^4.0.1",
    },
  };

  writeFileSync(
    join(pkgDir, "package.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
    "utf8",
  );
  copyFileSync(join(REPO_ROOT, "LICENSE"), join(pkgDir, "LICENSE"));
  writeFileSync(
    join(pkgDir, "README.md"),
    `# @zzqdeco/unfurl-cli

Node.js (>=20) & Bun native CLI for the Unfurl in-place expanding architecture canvas.

## Install

\`\`\`bash
npm install -g https://github.com/zzqDeco/Unfurl/releases/download/v${version}/zzqdeco-unfurl-cli-${version}.tgz
\`\`\`

## Usage

\`\`\`bash
# Live studio against a LikeC4 (.c4) workspace or canonical ArchModel JSON
unfurl ./examples/ecommerce-platform --port 4321
unfurl ./arch-model.json --port 4321

# Export deterministic vector SVG or a self-contained single-file HTML document
unfurl export ./examples/ecommerce-platform --out arch.svg --theme light
unfurl build ./examples/ecommerce-platform --single-file --out arch.html

# Compare two workspaces, snapshots, or Git revisions
unfurl diff --git main HEAD ./architecture --export diff.svg --only-changes
\`\`\`
`,
    "utf8",
  );

  return packTarball(pkgDir, OUT_ROOT);
}

async function main(): Promise<void> {
  const { version } = verifyWorkspaceVersions(REPO_ROOT);
  rmSync(OUT_ROOT, { recursive: true, force: true });
  mkdirSync(OUT_ROOT, { recursive: true });

  const tempDir = mkdtempSync(join(tmpdir(), "unfurl-dts-"));
  try {
    const sdkTgz = await buildSdkPackage(version, tempDir);
    const loaderTgz = await buildLoaderPackage(version, tempDir);
    const cliTgz = await buildCliPackage(version);
    console.log(
      JSON.stringify({
        ok: true,
        version,
        tarballs: [
          relative(REPO_ROOT, sdkTgz),
          relative(REPO_ROOT, loaderTgz),
          relative(REPO_ROOT, cliTgz),
        ],
      }),
    );
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
