import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, extname, join, relative, resolve, sep } from "node:path";
import {
  asFqn,
  type ArchModel,
  type AtomicRelation,
  type ElementShape,
  type ElementSpec,
  type Fqn,
  type PresetBookmark,
} from "@unfurl/contracts";

const IGNORED_DIRS = new Set([
  ".git",
  ".venv",
  "venv",
  "env",
  "__pycache__",
  ".mypy_cache",
  ".pytest_cache",
  ".ruff_cache",
  ".tox",
  "site-packages",
  "dist",
  "build",
  "node_modules",
  "tests",
  "test",
]);

export interface ScannedPythonImport {
  readonly module: string;
  readonly level: number;
  readonly importedNames: readonly string[];
  readonly line: number;
}

interface DiscoveredPyFile {
  readonly file: string;
  readonly dottedModule: string;
  readonly topPackage: string;
  readonly isInit: boolean;
  readonly nodeId: Fqn;
}

function slugifySegment(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return cleaned.length > 0 ? cleaned : "mod";
}

function titleFromSlug(raw: string): string {
  return raw
    .split(/[-_/]+/)
    .filter(Boolean)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(" ");
}

function stripPythonCommentsAndStringsPreservingLines(source: string): string {
  let out = "";
  let i = 0;
  while (i < source.length) {
    const ch = source[i]!;
    const tri = source.slice(i, i + 3);

    // Triple-quoted strings / docstrings
    if (tri === '"""' || tri === "'''") {
      out += "   ";
      i += 3;
      while (i < source.length) {
        if (source.slice(i, i + 3) === tri) {
          out += "   ";
          i += 3;
          break;
        }
        if (source[i] === "\\" && i + 1 < source.length) {
          out += source[i + 1] === "\n" ? " \n" : "  ";
          i += 2;
          continue;
        }
        out += source[i] === "\n" ? "\n" : " ";
        i += 1;
      }
      continue;
    }

    // Single-quoted / double-quoted strings
    if (ch === '"' || ch === "'") {
      const quote = ch;
      out += " ";
      i += 1;
      while (i < source.length) {
        const c = source[i]!;
        if (c === "\\" && i + 1 < source.length) {
          out += source[i + 1] === "\n" ? " \n" : "  ";
          i += 2;
          continue;
        }
        if (c === quote) {
          out += " ";
          i += 1;
          break;
        }
        out += c === "\n" ? "\n" : " ";
        i += 1;
      }
      continue;
    }

    // Hash line comment
    if (ch === "#") {
      while (i < source.length && source[i] !== "\n") {
        out += " ";
        i += 1;
      }
      continue;
    }

    out += ch;
    i += 1;
  }
  return out;
}

/**
 * Pure-TS lexical Python import scanner handling `#` comments, triple-quoted docstrings,
 * multi-line parenthesized `from ... import (...)`, and relative dot-level imports with
 * exact 1-based line numbers.
 */
export function scanPythonImports(source: string): ScannedPythonImport[] {
  const clean = stripPythonCommentsAndStringsPreservingLines(source);
  const lines = clean.split(/\r?\n/);
  const results: ScannedPythonImport[] = [];

  for (let i = 0; i < lines.length; i++) {
    const startLine = i + 1;
    let stmt = lines[i]!.trim();
    if (!stmt) continue;

    // Join parenthesized multi-line `from x import (\n  a,\n  b\n)` or `\` line continuations
    if (
      (stmt.startsWith("from ") || stmt.startsWith("import ")) &&
      (stmt.includes("(") && !stmt.includes(")"))
    ) {
      let buf = stmt;
      while (i + 1 < lines.length && !buf.includes(")")) {
        i += 1;
        buf += ` ${lines[i]!.trim()}`;
      }
      stmt = buf;
    } else if (
      (stmt.startsWith("from ") || stmt.startsWith("import ")) &&
      stmt.endsWith("\\")
    ) {
      let buf = stmt.slice(0, -1);
      while (i + 1 < lines.length) {
        i += 1;
        const nextLine = lines[i]!.trim();
        if (nextLine.endsWith("\\")) {
          buf += ` ${nextLine.slice(0, -1)}`;
        } else {
          buf += ` ${nextLine}`;
          break;
        }
      }
      stmt = buf;
    }

    // `from [..][module] import a, b`
    const fromMatch = stmt.match(
      /^from\s+(\.*)([A-Za-z_][A-Za-z0-9_.]*)?\s+import\s+\(?([^)]+)\)?/,
    );
    if (fromMatch) {
      const dots = fromMatch[1] ?? "";
      const mod = fromMatch[2] ?? "";
      const namesRaw = fromMatch[3] ?? "";
      const importedNames = namesRaw
        .split(",")
        .map((part) => part.trim().replace(/\s+as\s+[A-Za-z_][A-Za-z0-9_]*$/, "").trim())
        .filter((n) => n.length > 0 && n !== "*");
      results.push({
        module: mod,
        level: dots.length,
        importedNames,
        line: startLine,
      });
      continue;
    }

    // `import a.b, c.d as e`
    const impMatch = stmt.match(/^import\s+(.+)$/);
    if (impMatch?.[1]) {
      for (const part of impMatch[1].split(",")) {
        const mod = part
          .trim()
          .replace(/\s+as\s+[A-Za-z_][A-Za-z0-9_]*$/, "")
          .trim();
        if (/^[A-Za-z_][A-Za-z0-9_.]*$/.test(mod)) {
          results.push({
            module: mod,
            level: 0,
            importedNames: [],
            line: startLine,
          });
        }
      }
    }
  }

  return results;
}

function collectPythonFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir).sort()) {
    if (IGNORED_DIRS.has(entry) || entry.startsWith(".")) continue;
    const full = join(dir, entry);
    let st;
    try {
      st = statSync(full);
    } catch {
      continue;
    }
    if (st.isDirectory()) {
      out.push(...collectPythonFiles(full));
    } else if (
      st.isFile() &&
      extname(entry) === ".py" &&
      !entry.startsWith("test_") &&
      !entry.endsWith("_test.py")
    ) {
      out.push(full);
    }
  }
  return out;
}

function inferPythonStyle(name: string): {
  readonly shape: ElementShape;
  readonly color: string;
  readonly kind: string;
} {
  const lower = name.toLowerCase();
  if (/(db|sql|store|storage|model|models|repo|repository|cache|orm)/.test(lower)) {
    return { shape: "cylinder", color: "secondary", kind: "datastore" };
  }
  if (/(queue|worker|celery|broker|event|stream|task)/.test(lower)) {
    return { shape: "queue", color: "amber", kind: "queue" };
  }
  if (/(api|web|app|server|router|gateway|views|endpoints|main|cli)/.test(lower)) {
    return { shape: "rectangle", color: "sky", kind: "service" };
  }
  return { shape: "rectangle", color: "primary", kind: "component" };
}

function discoverPythonSourceRoots(rootDir: string): string[] {
  const roots: string[] = [];
  const addIfDir = (d: string) => {
    if (existsSync(d) && statSync(d).isDirectory() && !roots.includes(d)) {
      roots.push(d);
    }
  };

  // Multi-project layout: packages/*, services/*, apps/* containing pyproject.toml
  for (const group of ["packages", "services", "apps", "libs"]) {
    const groupDir = join(rootDir, group);
    if (!existsSync(groupDir) || !statSync(groupDir).isDirectory()) continue;
    for (const entry of readdirSync(groupDir).sort()) {
      if (IGNORED_DIRS.has(entry) || entry.startsWith(".")) continue;
      const sub = join(groupDir, entry);
      if (!statSync(sub).isDirectory()) continue;
      if (existsSync(join(sub, "pyproject.toml"))) {
        if (existsSync(join(sub, "src")) && statSync(join(sub, "src")).isDirectory()) {
          addIfDir(join(sub, "src"));
        } else {
          addIfDir(sub);
        }
      }
    }
  }

  if (roots.length === 0) {
    if (existsSync(join(rootDir, "src")) && statSync(join(rootDir, "src")).isDirectory()) {
      addIfDir(join(rootDir, "src"));
    } else {
      addIfDir(rootDir);
    }
  }

  return roots;
}

/**
 * Extracts a multi-level C4 ArchModel from a Python project or monorepo
 * with zero handwritten `.c4` files and exact `sourceLocation` pointers.
 */
export function extractFromPythonWorkspace(rootDirInput: string): ArchModel {
  const absInput = resolve(rootDirInput);
  const rootDir =
    existsSync(absInput) && statSync(absInput).isFile()
      ? dirname(absInput)
      : absInput;
  if (!existsSync(rootDir) || !statSync(rootDir).isDirectory()) {
    throw new Error(`Python workspace directory does not exist: '${rootDir}'`);
  }

  const sourceRoots = discoverPythonSourceRoots(rootDir);
  const elements: Record<Fqn, ElementSpec> = {};
  const childLists = new Map<Fqn, Fqn[]>();
  const rootIds: Fqn[] = [];
  const topPkgIds = new Set<Fqn>();

  const ensureChild = (parentId: Fqn | null, childId: Fqn): void => {
    if (parentId === null) {
      if (!rootIds.includes(childId)) rootIds.push(childId);
      return;
    }
    let list = childLists.get(parentId);
    if (!list) {
      list = [];
      childLists.set(parentId, list);
    }
    if (!list.includes(childId)) list.push(childId);
  };

  const moduleToNodeId = new Map<string, Fqn>();
  const discoveredFiles: DiscoveredPyFile[] = [];

  for (const srcRoot of sourceRoots) {
    const pyFiles = collectPythonFiles(srcRoot);
    for (const file of pyFiles) {
      const rel = relative(srcRoot, file).split(sep).join("/");
      const isInit = basename(file) === "__init__.py";
      const withoutExt = rel.replace(/\.py$/, "");
      const parts = withoutExt.split("/");
      if (isInit) parts.pop();
      if (parts.length === 0) continue;

      const topPkg = parts[0]!;
      const dottedModule = parts.join(".");
      const topFqn = asFqn(slugifySegment(topPkg));
      const topStyle = inferPythonStyle(topPkg);

      if (!elements[topFqn]) {
        elements[topFqn] = {
          id: topFqn,
          parentId: null,
          childIds: [],
          kind: parts.length === 1 && !isInit ? topStyle.kind : "system",
          title: titleFromSlug(topPkg),
          technology: "Python",
          description: `Python package ${topPkg}`,
          tags: ["python"],
          links: [],
          style: {
            shape: parts.length === 1 && !isInit ? topStyle.shape : "rectangle",
            color: topStyle.color,
            border: "solid",
          },
          sourceLocation: { file, line: 1 },
        };
        ensureChild(null, topFqn);
      }

      let nodeId = topFqn;
      if (parts.length >= 2) {
        topPkgIds.add(topFqn);
        const subName = parts[1]!;
        const subId = asFqn(`${topFqn}.${slugifySegment(subName)}`);
        nodeId = subId;
        if (!elements[subId]) {
          const subStyle = inferPythonStyle(subName);
          elements[subId] = {
            id: subId,
            parentId: topFqn,
            childIds: [],
            kind: parts.length >= 3 ? "subsystem" : subStyle.kind,
            title: subName,
            technology: "Python",
            description: `${topPkg}.${subName}`,
            tags: ["python"],
            links: [],
            style: {
              shape: parts.length >= 3 ? "rectangle" : subStyle.shape,
              color: subStyle.color,
              border: "solid",
            },
            sourceLocation: { file, line: 1 },
          };
          ensureChild(topFqn, subId);
        }

        if (parts.length >= 3) {
          const modName = parts[2]!;
          const modId = asFqn(`${subId}.${slugifySegment(modName)}`);
          nodeId = modId;
          if (!elements[modId]) {
            const modStyle = inferPythonStyle(modName);
            elements[modId] = {
              id: modId,
              parentId: subId,
              childIds: [],
              kind: modStyle.kind,
              title: modName,
              technology: "Python",
              description: `${topPkg}.${subName}.${modName}`,
              tags: ["python"],
              links: [],
              style: {
                shape: modStyle.shape,
                color: modStyle.color,
                border: "solid",
              },
              sourceLocation: { file, line: 1 },
            };
            ensureChild(subId, modId);
          }
          const threePart = `${parts[0]}.${parts[1]}.${parts[2]}`;
          if (!moduleToNodeId.has(threePart)) {
            moduleToNodeId.set(threePart, modId);
          }
        }
      }

      moduleToNodeId.set(dottedModule, nodeId);
      if (parts.length >= 2) {
        const twoPart = `${parts[0]}.${parts[1]}`;
        if (!moduleToNodeId.has(twoPart)) {
          moduleToNodeId.set(twoPart, asFqn(`${topFqn}.${slugifySegment(parts[1]!)}`));
        }
      }
      if (!moduleToNodeId.has(topPkg)) {
        moduleToNodeId.set(topPkg, topFqn);
      }

      discoveredFiles.push({
        file,
        dottedModule,
        topPackage: topPkg,
        isInit,
        nodeId,
      });
    }
  }

  for (const [parentId, kids] of childLists) {
    const el = elements[parentId];
    if (el) elements[parentId] = { ...el, childIds: kids };
  }

  const resolveDottedTarget = (dotted: string): Fqn | null => {
    const parts = dotted.split(".").filter(Boolean);
    for (let len = parts.length; len >= 1; len--) {
      const candidate = parts.slice(0, len).join(".");
      const hit = moduleToNodeId.get(candidate);
      if (hit) {
        // Prefer a leaf submodule over its parent container when importing `pkg.sub`
        const kids = childLists.get(hit);
        if (kids && kids.length > 0 && len === 1 && parts.length === 1) {
          return kids[0] ?? hit;
        }
        return hit;
      }
    }
    return null;
  };

  const relations: AtomicRelation[] = [];
  const edgeDedup = new Set<string>();
  let relSeq = 0;

  for (const df of discoveredFiles) {
    let text: string;
    try {
      text = readFileSync(df.file, "utf8");
    } catch {
      continue;
    }

    const curParts = df.dottedModule.split(".");
    const pkgBaseParts = df.isInit ? curParts : curParts.slice(0, -1);

    for (const imp of scanPythonImports(text)) {
      const candidateDottedPaths: string[] = [];

      if (imp.level > 0) {
        const upCount = imp.level - 1;
        if (upCount <= pkgBaseParts.length) {
          const anchor = pkgBaseParts.slice(0, pkgBaseParts.length - upCount);
          const baseMod = imp.module
            ? [...anchor, ...imp.module.split(".")].join(".")
            : anchor.join(".");
          if (imp.importedNames.length > 0) {
            for (const name of imp.importedNames) {
              candidateDottedPaths.push(baseMod ? `${baseMod}.${name}` : name);
            }
          }
          if (baseMod) candidateDottedPaths.push(baseMod);
        }
      } else {
        if (imp.importedNames.length > 0 && imp.module) {
          for (const name of imp.importedNames) {
            candidateDottedPaths.push(`${imp.module}.${name}`);
          }
        }
        if (imp.module) {
          candidateDottedPaths.push(imp.module);
        }
      }

      for (const dotted of candidateDottedPaths) {
        const targetId = resolveDottedTarget(dotted);
        if (!targetId || targetId === df.nodeId) continue;
        if (!elements[df.nodeId] || !elements[targetId]) continue;
        // Skip ancestor-descendant self edges
        if (
          df.nodeId.startsWith(`${targetId}.`) ||
          targetId.startsWith(`${df.nodeId}.`)
        ) {
          continue;
        }
        const key = `${df.nodeId}->${targetId}`;
        if (edgeDedup.has(key)) continue;
        edgeDedup.add(key);

        relSeq += 1;
        relations.push({
          id: `py_rel_${relSeq}`,
          source: df.nodeId,
          target: targetId,
          title: `imports ${dotted}`,
          technology: "Python",
          kind: null,
          line: "solid",
          sourceLocation: { file: df.file, line: imp.line },
        });
      }
    }
  }

  const presets: PresetBookmark[] = [];
  if (topPkgIds.size > 0) {
    presets.push({
      id: "python_packages_expanded",
      title: "All Python Packages",
      expandedIds: [...topPkgIds].sort(),
      rootScope: null,
    });
  }

  return {
    version: 1,
    elements,
    rootIds,
    relations,
    presets,
  };
}
