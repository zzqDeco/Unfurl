import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import ts from "typescript";

const REPO_ROOT = join(import.meta.dir, "..");

function collectSourceFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry === "dist" || entry === "build") {
      continue;
    }
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      out.push(...collectSourceFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry) && !/\.d\.ts$/.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

function extractImportSpecifiers(filePath: string): string[] {
  const sourceText = readFileSync(filePath, "utf8");
  const sf = ts.createSourceFile(
    filePath,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    filePath.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const specs: string[] = [];

  function visit(node: ts.Node): void {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      specs.push(node.moduleSpecifier.text);
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments.length === 1 &&
      node.arguments[0] &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      specs.push(node.arguments[0].text);
    }
    ts.forEachChild(node, visit);
  }

  visit(sf);
  return specs;
}

function extractIdentifiers(filePath: string): Set<string> {
  const sourceText = readFileSync(filePath, "utf8");
  const sf = ts.createSourceFile(
    filePath,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    filePath.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const ids = new Set<string>();
  function visit(node: ts.Node): void {
    if (ts.isIdentifier(node)) {
      ids.add(node.text);
    }
    ts.forEachChild(node, visit);
  }
  visit(sf);
  return ids;
}

describe("Unfurl Clean Architecture Import Boundaries", () => {
  test("packages/contracts has zero external, node:*, bun:*, or DOM imports", () => {
    const dir = join(REPO_ROOT, "packages/contracts/src");
    const files = collectSourceFiles(dir);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      for (const spec of extractImportSpecifiers(file)) {
        expect(
          spec.startsWith("."),
          `${relative(REPO_ROOT, file)} imported forbidden module '${spec}'`,
        ).toBe(true);
      }
    }
  });

  test("packages/c4-loader imports only @unfurl/contracts, likec4, node:*, or relative modules", () => {
    const dir = join(REPO_ROOT, "packages/c4-loader/src");
    const files = collectSourceFiles(dir);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      for (const spec of extractImportSpecifiers(file)) {
        const allowed =
          spec.startsWith(".") ||
          spec === "@unfurl/contracts" ||
          spec === "likec4" ||
          spec.startsWith("likec4/") ||
          spec.startsWith("node:");
        expect(
          allowed,
          `${relative(REPO_ROOT, file)} imported forbidden module '${spec}'`,
        ).toBe(true);
      }
    }
  });

  test("packages/projection imports only @unfurl/contracts or relative modules", () => {
    const dir = join(REPO_ROOT, "packages/projection/src");
    const files = collectSourceFiles(dir);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      for (const spec of extractImportSpecifiers(file)) {
        const allowed = spec.startsWith(".") || spec === "@unfurl/contracts";
        expect(
          allowed,
          `${relative(REPO_ROOT, file)} imported forbidden module '${spec}'`,
        ).toBe(true);
      }
    }
  });

  test("packages/layout imports only @unfurl/contracts, elkjs, or relative modules", () => {
    const dir = join(REPO_ROOT, "packages/layout/src");
    const files = collectSourceFiles(dir);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      for (const spec of extractImportSpecifiers(file)) {
        const allowed =
          spec.startsWith(".") ||
          spec === "@unfurl/contracts" ||
          spec === "elkjs" ||
          spec.startsWith("elkjs/");
        expect(
          allowed,
          `${relative(REPO_ROOT, file)} imported forbidden module '${spec}'`,
        ).toBe(true);
      }
    }
  });

  test("packages/renderer/src/core is strictly headless (zero DOM, React, likec4, or canvas imports)", () => {
    const dir = join(REPO_ROOT, "packages/renderer/src/core");
    const files = collectSourceFiles(dir);
    expect(files.length).toBeGreaterThan(0);
    const forbiddenDomGlobals = new Set([
      "window",
      "document",
      "HTMLCanvasElement",
      "CanvasRenderingContext2D",
    ]);
    for (const file of files) {
      for (const spec of extractImportSpecifiers(file)) {
        const escapesToCanvas = spec.includes("/canvas") || spec === "../canvas";
        const allowed =
          !escapesToCanvas &&
          (spec.startsWith(".") ||
            spec === "@unfurl/contracts" ||
            spec === "rbush");
        expect(
          allowed,
          `${relative(REPO_ROOT, file)} imported forbidden module '${spec}'`,
        ).toBe(true);
      }
      const ids = extractIdentifiers(file);
      for (const g of forbiddenDomGlobals) {
        expect(
          ids.has(g),
          `Headless core ${relative(REPO_ROOT, file)} referenced forbidden DOM global '${g}'`,
        ).toBe(false);
      }
    }
  });

  test("packages/renderer/src/canvas never imports react, likec4, or node:*", () => {
    const dir = join(REPO_ROOT, "packages/renderer/src/canvas");
    const files = collectSourceFiles(dir);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      for (const spec of extractImportSpecifiers(file)) {
        const forbidden =
          spec.startsWith("react") ||
          spec.startsWith("likec4") ||
          spec === "@unfurl/c4-loader" ||
          spec.startsWith("node:") ||
          spec.startsWith("bun:");
        expect(
          forbidden,
          `${relative(REPO_ROOT, file)} imported forbidden module '${spec}'`,
        ).toBe(false);
      }
    }
  });

  test("packages/sdk/src never imports react, likec4, c4-loader, chokidar, node:*, or bun:*", () => {
    const dir = join(REPO_ROOT, "packages/sdk/src");
    const files = collectSourceFiles(dir);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      for (const spec of extractImportSpecifiers(file)) {
        const forbidden =
          spec.startsWith("react") ||
          spec.startsWith("likec4") ||
          spec === "@unfurl/c4-loader" ||
          spec === "chokidar" ||
          spec.startsWith("node:") ||
          spec.startsWith("bun:");
        expect(
          forbidden,
          `${relative(REPO_ROOT, file)} imported forbidden module '${spec}'`,
        ).toBe(false);
      }
    }
  });

  test("apps/web/src never imports c4-loader, likec4, chokidar, node:*, or bun:*", () => {
    const dir = join(REPO_ROOT, "apps/web/src");
    const files = collectSourceFiles(dir);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const rel = relative(dir, file).split(sep).join("/");
      for (const spec of extractImportSpecifiers(file)) {
        const forbidden =
          spec === "@unfurl/c4-loader" ||
          spec === "likec4" ||
          spec.startsWith("likec4/") ||
          spec === "chokidar" ||
          spec.startsWith("node:") ||
          spec.startsWith("bun:");
        expect(
          forbidden,
          `apps/web/src/${rel} imported forbidden module '${spec}'`,
        ).toBe(false);
      }
    }
  });

  test("apps/cli/src never imports react or @unfurl/web and stays Node+Bun portable (no Bun global)", () => {
    const dir = join(REPO_ROOT, "apps/cli/src");
    const files = collectSourceFiles(dir);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      for (const spec of extractImportSpecifiers(file)) {
        const forbidden =
          spec.startsWith("react") ||
          spec.startsWith("@unfurl/web") ||
          spec.startsWith("bun:");
        expect(
          forbidden,
          `${relative(REPO_ROOT, file)} imported forbidden module '${spec}'`,
        ).toBe(false);
      }
      expect(
        extractIdentifiers(file).has("Bun"),
        `${relative(REPO_ROOT, file)} referenced Bun-only global 'Bun'`,
      ).toBe(false);
    }
  });

  test("packages/extractors imports only @unfurl/contracts, node:*, or relative modules (Node + Bun portable)", () => {
    const dir = join(REPO_ROOT, "packages/extractors/src");
    const files = collectSourceFiles(dir);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      for (const spec of extractImportSpecifiers(file)) {
        const allowed =
          spec.startsWith(".") ||
          spec === "@unfurl/contracts" ||
          spec.startsWith("node:");
        expect(
          allowed,
          `${relative(REPO_ROOT, file)} imported forbidden module '${spec}'`,
        ).toBe(true);
      }
      expect(
        extractIdentifiers(file).has("Bun"),
        `${relative(REPO_ROOT, file)} referenced Bun-only global 'Bun'`,
      ).toBe(false);
    }
  });

  test("apps/vscode/src never imports likec4, c4-loader, react, or bun:*", () => {
    const dir = join(REPO_ROOT, "apps/vscode/src");
    const files = collectSourceFiles(dir);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      for (const spec of extractImportSpecifiers(file)) {
        const forbidden =
          spec === "likec4" ||
          spec.startsWith("likec4/") ||
          spec === "@unfurl/c4-loader" ||
          spec.startsWith("react") ||
          spec.startsWith("bun:");
        expect(
          forbidden,
          `${relative(REPO_ROOT, file)} imported forbidden module '${spec}'`,
        ).toBe(false);
      }
    }
  });
});
