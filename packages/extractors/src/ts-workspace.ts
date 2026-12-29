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
  "node_modules",
  ".git",
  "dist",
  "dist-demo",
  "dist-packages",
  "dist-release",
  "build",
  ".next",
  ".turbo",
  "coverage",
  "playwright-report",
  "test-results",
]);

const CODE_EXTS = new Set([".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs"]);

interface DiscoveredPackage {
  readonly group: string;
  readonly dirName: string;
  readonly absDir: string;
  readonly packageJsonPath: string | null;
  readonly pkgName: string;
  readonly description: string | null;
  readonly fqn: Fqn;
}

interface ScannedImport {
  readonly specifier: string;
  readonly line: number;
}

function slugifySegment(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/^@/, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return cleaned.length > 0 ? cleaned : "mod";
}

function titleFromSlug(raw: string): string {
  return raw
    .replace(/^@[^/]+\//, "")
    .split(/[-_/]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

/**
 * Pure-TS lexical import/export scanner preserving exact 1-based line numbers
 * while stripping block comments and single-line comments.
 */
export function scanTsImportSpecifiers(source: string): ScannedImport[] {
  // Replace comment contents with spaces while keeping newlines intact for line accuracy
  let stripped = "";
  let i = 0;
  let quote: string | null = null;
  while (i < source.length) {
    const ch = source[i]!;
    const next = source[i + 1];
    if (quote) {
      stripped += ch;
      if (ch === "\\" && next !== undefined) {
        stripped += next;
        i += 2;
        continue;
      }
      if (ch === quote) quote = null;
      i += 1;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
      stripped += ch;
      i += 1;
      continue;
    }
    if (ch === "/" && next === "/") {
      while (i < source.length && source[i] !== "\n") {
        stripped += " ";
        i += 1;
      }
      continue;
    }
    if (ch === "/" && next === "*") {
      stripped += "  ";
      i += 2;
      while (i < source.length) {
        if (source[i] === "*" && source[i + 1] === "/") {
          stripped += "  ";
          i += 2;
          break;
        }
        stripped += source[i] === "\n" ? "\n" : " ";
        i += 1;
      }
      continue;
    }
    stripped += ch;
    i += 1;
  }

  const results: ScannedImport[] = [];
  const lineStarts: number[] = [0];
  for (let idx = 0; idx < stripped.length; idx++) {
    if (stripped[idx] === "\n") lineStarts.push(idx + 1);
  }
  const offsetToLine = (offset: number): number => {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (lineStarts[mid]! <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };

  const patterns = [
    /\b(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']/g,
    /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g,
    /\brequire\s*\(\s*["']([^"']+)["']\s*\)/g,
  ];

  const seen = new Set<string>();
  for (const regex of patterns) {
    let m: RegExpExecArray | null;
    while ((m = regex.exec(stripped)) !== null) {
      const spec = m[1];
      if (!spec) continue;
      const line = offsetToLine(m.index);
      const key = `${line}:${spec}`;
      if (!seen.has(key)) {
        seen.add(key);
        results.push({ specifier: spec, line });
      }
    }
  }
  return results;
}

function collectCodeFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (IGNORED_DIRS.has(entry) || entry.startsWith(".")) continue;
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      if (entry === "test" || entry === "tests" || entry === "__tests__") {
        continue;
      }
      out.push(...collectCodeFiles(full));
    } else if (
      CODE_EXTS.has(extname(entry)) &&
      !entry.endsWith(".d.ts") &&
      !entry.includes(".test.") &&
      !entry.includes(".spec.")
    ) {
      out.push(full);
    }
  }
  return out.sort();
}

function resolveWorkspacePackages(rootDir: string): DiscoveredPackage[] {
  const rootPkgPath = join(rootDir, "package.json");
  const patterns: string[] = [];

  if (existsSync(rootPkgPath)) {
    try {
      const parsed = JSON.parse(readFileSync(rootPkgPath, "utf8")) as {
        workspaces?: string[] | { packages?: string[] };
      };
      const ws = Array.isArray(parsed.workspaces)
        ? parsed.workspaces
        : Array.isArray(parsed.workspaces?.packages)
          ? parsed.workspaces.packages
          : [];
      for (const p of ws) {
        if (typeof p === "string") patterns.push(p);
      }
    } catch {
      // ignore invalid package.json
    }
  }

  if (patterns.length === 0) {
    for (const candidate of ["packages/*", "apps/*", "services/*", "libs/*"]) {
      const groupDir = join(rootDir, candidate.slice(0, -2));
      if (existsSync(groupDir) && statSync(groupDir).isDirectory()) {
        patterns.push(candidate);
      }
    }
  }

  const pkgs: DiscoveredPackage[] = [];
  const seenDirs = new Set<string>();

  for (const pattern of patterns) {
    const normalized = pattern.replace(/\\/g, "/").replace(/\/+$/, "");
    if (normalized.endsWith("/*")) {
      const group = normalized.slice(0, -2);
      const groupAbs = join(rootDir, group);
      if (!existsSync(groupAbs) || !statSync(groupAbs).isDirectory()) continue;
      for (const entry of readdirSync(groupAbs).sort()) {
        if (entry.startsWith(".") || IGNORED_DIRS.has(entry)) continue;
        const absDir = join(groupAbs, entry);
        if (!statSync(absDir).isDirectory()) continue;
        if (seenDirs.has(absDir)) continue;
        const pkgJsonPath = join(absDir, "package.json");
        const hasSrc = existsSync(join(absDir, "src"));
        if (!existsSync(pkgJsonPath) && !hasSrc) continue;

        seenDirs.add(absDir);
        let pkgName = entry;
        let description: string | null = null;
        if (existsSync(pkgJsonPath)) {
          try {
            const p = JSON.parse(readFileSync(pkgJsonPath, "utf8")) as {
              name?: string;
              description?: string;
            };
            if (p.name) pkgName = p.name;
            if (p.description) description = p.description;
          } catch {
            // ignore
          }
        }
        pkgs.push({
          group: slugifySegment(group),
          dirName: entry,
          absDir,
          packageJsonPath: existsSync(pkgJsonPath) ? pkgJsonPath : null,
          pkgName,
          description,
          fqn: asFqn(`${slugifySegment(group)}.${slugifySegment(entry)}`),
        });
      }
    }
  }

  // Fallback: single-package TypeScript/JS repository
  if (pkgs.length === 0) {
    let pkgName = basename(rootDir);
    let description: string | null = null;
    if (existsSync(rootPkgPath)) {
      try {
        const p = JSON.parse(readFileSync(rootPkgPath, "utf8")) as {
          name?: string;
          description?: string;
        };
        if (p.name) pkgName = p.name;
        if (p.description) description = p.description;
      } catch {
        // ignore
      }
    }
    const slug = slugifySegment(pkgName);
    pkgs.push({
      group: "",
      dirName: slug,
      absDir: rootDir,
      packageJsonPath: existsSync(rootPkgPath) ? rootPkgPath : null,
      pkgName,
      description,
      fqn: asFqn(slug),
    });
  }

  return pkgs;
}

function inferPackageStyle(pkg: DiscoveredPackage): {
  readonly shape: ElementShape;
  readonly color: string;
  readonly kind: string;
} {
  const lower = `${pkg.group} ${pkg.dirName} ${pkg.pkgName}`.toLowerCase();
  if (lower.includes("web") || lower.includes("frontend") || lower.includes("ui")) {
    return { shape: "browser", color: "indigo", kind: "webapp" };
  }
  if (lower.includes("mobile") || lower.includes("ios") || lower.includes("android")) {
    return { shape: "mobile", color: "indigo", kind: "mobile" };
  }
  if (lower.includes("cli") || lower.includes("vscode") || lower.includes("app")) {
    return { shape: "rectangle", color: "sky", kind: "application" };
  }
  if (lower.includes("contract") || lower.includes("types") || lower.includes("schema")) {
    return { shape: "rectangle", color: "slate", kind: "library" };
  }
  if (lower.includes("extract") || lower.includes("loader")) {
    return { shape: "rectangle", color: "amber", kind: "adapter" };
  }
  return { shape: "rectangle", color: "primary", kind: "package" };
}

function resolveRelativeFile(fromFile: string, spec: string): string | null {
  const base = resolve(dirname(fromFile), spec);
  const candidates = [
    base,
    base.replace(/\.(js|jsx|mjs|cjs)$/, ".ts"),
    base.replace(/\.(js|jsx|mjs|cjs)$/, ".tsx"),
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.js`,
    `${base}.jsx`,
    join(base, "index.ts"),
    join(base, "index.tsx"),
    join(base, "index.js"),
  ];
  for (const c of candidates) {
    if (existsSync(c) && statSync(c).isFile()) {
      return c;
    }
  }
  return null;
}

/**
 * Extracts a multi-level C4 ArchModel directly from a TypeScript / JavaScript monorepo
 * or single package with zero handwritten `.c4` files and exact `sourceLocation` pointers.
 */
export function extractFromTsWorkspace(rootDirInput: string): ArchModel {
  const rootDir = resolve(rootDirInput);
  if (!existsSync(rootDir) || !statSync(rootDir).isDirectory()) {
    throw new Error(`TypeScript workspace directory does not exist: '${rootDir}'`);
  }

  const packages = resolveWorkspacePackages(rootDir);
  const elements: Record<Fqn, ElementSpec> = {};
  const childLists = new Map<Fqn, Fqn[]>();
  const rootIds: Fqn[] = [];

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

  // 1. Register workspace groups (e.g., packages, apps)
  const groupIds = new Set<Fqn>();
  for (const pkg of packages) {
    if (pkg.group) {
      const gId = asFqn(pkg.group);
      if (!elements[gId]) {
        groupIds.add(gId);
        elements[gId] = {
          id: gId,
          parentId: null,
          childIds: [],
          kind: "system",
          title: titleFromSlug(pkg.group),
          technology: "Workspace Group",
          description: `Monorepo workspace group (${pkg.group}/*)`,
          tags: [pkg.group],
          links: [],
          style: {
            shape: "rectangle",
            color: pkg.group === "apps" ? "indigo" : "primary",
            border: "solid",
          },
          sourceLocation: { file: join(rootDir, pkg.group), line: 1 },
        };
        ensureChild(null, gId);
      }
    }
  }

  // 2. Register packages & their internal source modules (Level 3)
  const pkgByName = new Map<string, DiscoveredPackage>();
  const fileToNodeId = new Map<string, Fqn>();
  const pkgDefaultTarget = new Map<Fqn, Fqn>();
  const allCodeFiles: Array<{ readonly file: string; readonly pkg: DiscoveredPackage; readonly nodeId: Fqn }> = [];

  for (const pkg of packages) {
    pkgByName.set(pkg.pkgName, pkg);
    const parentId = pkg.group ? asFqn(pkg.group) : null;
    const style = inferPackageStyle(pkg);

    elements[pkg.fqn] = {
      id: pkg.fqn,
      parentId,
      childIds: [],
      kind: style.kind,
      title: pkg.pkgName,
      technology: "TypeScript",
      description: pkg.description,
      tags: pkg.group ? [pkg.group] : [],
      links: [],
      style: {
        shape: style.shape,
        color: style.color,
        border: "solid",
      },
      sourceLocation: {
        file: pkg.packageJsonPath ?? pkg.absDir,
        line: 1,
      },
    };
    ensureChild(parentId, pkg.fqn);

    const srcRoot = existsSync(join(pkg.absDir, "src"))
      ? join(pkg.absDir, "src")
      : pkg.absDir;
    const files = collectCodeFiles(srcRoot);
    if (files.length === 0) {
      pkgDefaultTarget.set(pkg.fqn, pkg.fqn);
      continue;
    }

    // Group files by top-level directory inside src/, or individual files when src/ is flat
    const subdirs = new Set<string>();
    for (const file of files) {
      const rel = relative(srcRoot, file).split(sep).join("/");
      if (rel.includes("/")) {
        subdirs.add(rel.slice(0, rel.indexOf("/")));
      }
    }
    const useDirModules = subdirs.size > 0;

    const moduleFirstFile = new Map<Fqn, string>();
    const moduleFileCount = new Map<Fqn, number>();

    for (const file of files) {
      const rel = relative(srcRoot, file).split(sep).join("/");
      let modSeg: string;
      let modTitle: string;
      if (useDirModules) {
        if (rel.includes("/")) {
          const topDir = rel.slice(0, rel.indexOf("/"));
          modSeg = slugifySegment(topDir);
          modTitle = `${topDir}/`;
        } else {
          modSeg = "entry";
          modTitle = "entry";
        }
      } else {
        const stem = basename(file, extname(file));
        modSeg = slugifySegment(stem);
        modTitle = basename(file);
      }

      const modId = asFqn(`${pkg.fqn}.${modSeg}`);
      fileToNodeId.set(file, modId);
      allCodeFiles.push({ file, pkg, nodeId: modId });
      moduleFileCount.set(modId, (moduleFileCount.get(modId) ?? 0) + 1);
      if (!moduleFirstFile.has(modId)) {
        moduleFirstFile.set(modId, file);
      }

      if (!elements[modId]) {
        elements[modId] = {
          id: modId,
          parentId: pkg.fqn,
          childIds: [],
          kind: "component",
          title: modTitle,
          technology: "TypeScript",
          description: null,
          tags: [],
          links: [],
          style: {
            shape: "rectangle",
            color: style.color,
            border: "solid",
          },
          sourceLocation: {
            file,
            line: 1,
          },
        };
        ensureChild(pkg.fqn, modId);
      }
    }

    // Update module descriptions with file counts when grouped by directory
    if (useDirModules) {
      for (const [modId, count] of moduleFileCount) {
        const el = elements[modId];
        if (el) {
          elements[modId] = {
            ...el,
            description: `${count} source ${count === 1 ? "module" : "modules"}`,
          };
        }
      }
    }

    const pkgChildren = childLists.get(pkg.fqn) ?? [];
    const entryNode =
      pkgChildren.find((id) => id.endsWith(".index") || id.endsWith(".entry")) ??
      pkgChildren[0] ??
      pkg.fqn;
    pkgDefaultTarget.set(pkg.fqn, entryNode);
  }

  // Finalize childIds on every ElementSpec
  for (const [parentId, kids] of childLists) {
    const el = elements[parentId];
    if (el) {
      elements[parentId] = {
        ...el,
        childIds: kids,
      };
    }
  }

  // 3. Scan imports and build deduplicated AtomicRelations
  const relations: AtomicRelation[] = [];
  const edgeDedup = new Set<string>();
  let relSeq = 0;

  for (const { file, nodeId } of allCodeFiles) {
    let text: string;
    try {
      text = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    const imports = scanTsImportSpecifiers(text);
    for (const imp of imports) {
      let targetId: Fqn | null = null;
      let label = imp.specifier;

      if (imp.specifier.startsWith(".")) {
        const resolved = resolveRelativeFile(file, imp.specifier);
        if (resolved) {
          targetId = fileToNodeId.get(resolved) ?? null;
          label = basename(resolved);
        }
      } else {
        // Match workspace package name (exact or subpath like `@unfurl/layout/camera`)
        for (const [pkgName, targetPkg] of pkgByName) {
          if (
            imp.specifier === pkgName ||
            imp.specifier.startsWith(`${pkgName}/`)
          ) {
            targetId = pkgDefaultTarget.get(targetPkg.fqn) ?? targetPkg.fqn;
            label = imp.specifier;
            break;
          }
        }
      }

      if (!targetId || targetId === nodeId) continue;
      if (!elements[nodeId] || !elements[targetId]) continue;

      const dedupKey = `${nodeId}->${targetId}`;
      if (edgeDedup.has(dedupKey)) continue;
      edgeDedup.add(dedupKey);

      relSeq += 1;
      relations.push({
        id: `ts_rel_${relSeq}`,
        source: nodeId,
        target: targetId,
        title: `imports ${label}`,
        technology: "ESM",
        kind: null,
        line: "solid",
        sourceLocation: {
          file,
          line: imp.line,
        },
      });
    }
  }

  const presets: PresetBookmark[] = [];
  if (groupIds.size > 0) {
    presets.push({
      id: "packages_overview",
      title: "All Packages & Apps",
      expandedIds: [...groupIds].sort(),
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
