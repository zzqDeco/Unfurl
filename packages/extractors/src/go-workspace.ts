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
  "vendor",
  "testdata",
  "node_modules",
  "dist",
  "build",
  "bin",
  "target",
]);

export interface ScannedGoImport {
  readonly importPath: string;
  readonly line: number;
}

interface DiscoveredGoModule {
  readonly modulePath: string;
  readonly absDir: string;
  readonly goModPath: string;
  readonly slug: string;
}

interface DiscoveredGoPackage {
  readonly importPath: string;
  readonly relDir: string;
  readonly absDir: string;
  readonly packageName: string;
  readonly files: readonly string[];
  readonly module: DiscoveredGoModule;
  readonly fqn: Fqn;
}

function slugifySegment(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return cleaned.length > 0 ? cleaned : "pkg";
}

function titleFromSlug(raw: string): string {
  return raw
    .split(/[-_/]+/)
    .filter(Boolean)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(" ");
}

function stripGoCommentsPreservingLines(source: string): string {
  let out = "";
  let i = 0;
  while (i < source.length) {
    const ch = source[i]!;
    const next = source[i + 1];

    if (ch === '"') {
      out += ch;
      i += 1;
      while (i < source.length) {
        const c = source[i]!;
        out += c;
        if (c === "\\" && i + 1 < source.length) {
          out += source[i + 1]!;
          i += 2;
          continue;
        }
        i += 1;
        if (c === '"') break;
      }
      continue;
    }

    if (ch === "`") {
      out += ch;
      i += 1;
      while (i < source.length) {
        const c = source[i]!;
        out += c;
        i += 1;
        if (c === "`") break;
      }
      continue;
    }

    if (ch === "/" && next === "/") {
      while (i < source.length && source[i] !== "\n") {
        out += " ";
        i += 1;
      }
      continue;
    }

    if (ch === "/" && next === "*") {
      out += "  ";
      i += 2;
      while (i < source.length) {
        if (source[i] === "*" && source[i + 1] === "/") {
          out += "  ";
          i += 2;
          break;
        }
        out += source[i] === "\n" ? "\n" : " ";
        i += 1;
      }
      continue;
    }

    out += ch;
    i += 1;
  }
  return out;
}

function isIdentChar(ch: string | undefined): boolean {
  if (!ch) return false;
  const code = ch.charCodeAt(0);
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    code === 95
  );
}

/**
 * Pure-TS lexical Go import scanner preserving exact 1-based line numbers
 * for both single `import "pkg"` and grouped `import ( ... )` declarations,
 * ignoring comments and string/raw-string literals.
 */
export function scanGoImports(source: string): ScannedGoImport[] {
  const results: ScannedGoImport[] = [];
  const seen = new Set<string>();
  const n = source.length;
  let i = 0;
  let line = 1;

  const pushImport = (importPath: string, importLine: number): void => {
    const trimmed = importPath.trim();
    if (!trimmed) return;
    const key = `${importLine}:${trimmed}`;
    if (seen.has(key)) return;
    seen.add(key);
    results.push({ importPath: trimmed, line: importLine });
  };

  const skipWhitespaceAndComments = (): void => {
    while (i < n) {
      const ch = source[i]!;
      const next = source[i + 1];
      if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
        if (ch === "\n") line += 1;
        i += 1;
        continue;
      }
      if (ch === "/" && next === "/") {
        i += 2;
        while (i < n && source[i] !== "\n") i += 1;
        continue;
      }
      if (ch === "/" && next === "*") {
        i += 2;
        while (i < n) {
          if (source[i] === "*" && source[i + 1] === "/") {
            i += 2;
            break;
          }
          if (source[i] === "\n") line += 1;
          i += 1;
        }
        continue;
      }
      break;
    }
  };

  const readGoString = (): { value: string; startLine: number } | null => {
    const quote = source[i];
    if (quote !== '"' && quote !== "`") return null;
    const startLine = line;
    i += 1;
    let value = "";
    if (quote === "`") {
      while (i < n) {
        const c = source[i]!;
        i += 1;
        if (c === "`") return { value, startLine };
        if (c === "\n") line += 1;
        value += c;
      }
      return { value, startLine };
    }
    while (i < n) {
      const c = source[i]!;
      if (c === "\\" && i + 1 < n) {
        if (source[i + 1] === "\n") line += 1;
        value += source[i + 1]!;
        i += 2;
        continue;
      }
      i += 1;
      if (c === '"') return { value, startLine };
      if (c === "\n") line += 1;
      value += c;
    }
    return { value, startLine };
  };

  while (i < n) {
    const ch = source[i]!;
    const next = source[i + 1];

    // Comments
    if (ch === "/" && next === "/") {
      i += 2;
      while (i < n && source[i] !== "\n") i += 1;
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < n) {
        if (source[i] === "*" && source[i + 1] === "/") {
          i += 2;
          break;
        }
        if (source[i] === "\n") line += 1;
        i += 1;
      }
      continue;
    }

    // String / raw string / rune literals outside import declarations
    if (ch === '"' || ch === "`") {
      readGoString();
      continue;
    }
    if (ch === "'") {
      i += 1;
      while (i < n) {
        const c = source[i]!;
        if (c === "\\" && i + 1 < n) {
          i += 2;
          continue;
        }
        i += 1;
        if (c === "'" || c === "\n") {
          if (c === "\n") line += 1;
          break;
        }
      }
      continue;
    }

    if (ch === "\n") {
      line += 1;
      i += 1;
      continue;
    }

    // Keyword `import` at word boundary
    if (
      ch === "i" &&
      source.slice(i, i + 6) === "import" &&
      !isIdentChar(source[i - 1]) &&
      !isIdentChar(source[i + 6])
    ) {
      i += 6;
      skipWhitespaceAndComments();

      if (source[i] === "(") {
        i += 1;
        while (i < n) {
          skipWhitespaceAndComments();
          if (i >= n || source[i] === ")") {
            if (source[i] === ")") i += 1;
            break;
          }
          if (source[i] === ";") {
            i += 1;
            continue;
          }
          // Optional alias identifier or '.'
          if (source[i] === ".") {
            i += 1;
            skipWhitespaceAndComments();
          } else if (isIdentChar(source[i])) {
            while (i < n && isIdentChar(source[i])) i += 1;
            skipWhitespaceAndComments();
          }
          const str = readGoString();
          if (str) {
            pushImport(str.value, str.startLine);
          } else {
            i += 1;
          }
        }
        continue;
      }

      // Single-line import: optional alias or '.' followed by string literal
      if (source[i] === ".") {
        i += 1;
        skipWhitespaceAndComments();
      } else if (isIdentChar(source[i])) {
        while (i < n && isIdentChar(source[i])) i += 1;
        skipWhitespaceAndComments();
      }
      const str = readGoString();
      if (str) {
        pushImport(str.value, str.startLine);
      }
      continue;
    }

    i += 1;
  }

  return results.sort((a, b) => a.line - b.line);
}

function parseGoModModulePath(goModPath: string): string | null {
  try {
    const content = readFileSync(goModPath, "utf8");
    const m = content.match(/^\s*module\s+("([^"]+)"|(\S+))/m);
    return (m?.[2] ?? m?.[3] ?? null)?.trim() || null;
  } catch {
    return null;
  }
}

function parseGoWorkDirs(goWorkPath: string, rootDir: string): string[] {
  const dirs: string[] = [];
  try {
    const clean = stripGoCommentsPreservingLines(readFileSync(goWorkPath, "utf8"));
    const groupRe = /\buse\s*\(([\s\S]*?)\)/g;
    let gm: RegExpExecArray | null;
    while ((gm = groupRe.exec(clean)) !== null) {
      const lines = (gm[1] ?? "").split(/\r?\n/);
      for (const raw of lines) {
        const trimmed = raw.trim().replace(/^["']|["']$/g, "");
        if (trimmed) dirs.push(resolve(rootDir, trimmed));
      }
    }
    const singleRe = /^\s*use\s+(?!\()("([^"]+)"|(\S+))/gm;
    let sm: RegExpExecArray | null;
    while ((sm = singleRe.exec(clean)) !== null) {
      const rel = (sm[2] ?? sm[3] ?? "").trim();
      if (rel) dirs.push(resolve(rootDir, rel));
    }
  } catch {
    // ignore malformed go.work
  }
  return dirs;
}

function findGoModFiles(dir: string, depth = 0): string[] {
  if (depth > 4 || !existsSync(dir)) return [];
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
    if (st.isFile() && entry === "go.mod") {
      out.push(full);
    } else if (st.isDirectory()) {
      out.push(...findGoModFiles(full, depth + 1));
    }
  }
  return out;
}

function discoverGoModules(rootDir: string): DiscoveredGoModule[] {
  const goModPaths: string[] = [];
  const goWorkPath = join(rootDir, "go.work");
  if (existsSync(goWorkPath)) {
    for (const d of parseGoWorkDirs(goWorkPath, rootDir)) {
      const modFile = join(d, "go.mod");
      if (existsSync(modFile)) goModPaths.push(modFile);
    }
  }
  if (goModPaths.length === 0) {
    goModPaths.push(...findGoModFiles(rootDir));
  }

  const seen = new Set<string>();
  const modules: DiscoveredGoModule[] = [];
  for (const modPath of goModPaths) {
    const absDir = dirname(modPath);
    if (seen.has(absDir)) continue;
    seen.add(absDir);
    const modulePath =
      parseGoModModulePath(modPath) ?? basename(absDir) ?? "module";
    const relFromRoot = relative(rootDir, absDir).split(sep).join("/");
    const slug = slugifySegment(
      relFromRoot && relFromRoot !== "." ? relFromRoot : basename(modulePath),
    );
    modules.push({ modulePath, absDir, goModPath: modPath, slug });
  }

  // Fallback for a Go directory without go.mod
  if (modules.length === 0) {
    const fallbackName = basename(rootDir) || "go_app";
    modules.push({
      modulePath: fallbackName,
      absDir: rootDir,
      goModPath: rootDir,
      slug: slugifySegment(fallbackName),
    });
  }

  return modules;
}

function collectGoPackageDirs(
  modDir: string,
  nestedModuleDirs: ReadonlySet<string>,
): Map<string, string[]> {
  const pkgFiles = new Map<string, string[]>();
  const walk = (dir: string): void => {
    if (!existsSync(dir)) return;
    if (dir !== modDir && nestedModuleDirs.has(dir)) return;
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
        walk(full);
      } else if (
        st.isFile() &&
        extname(entry) === ".go" &&
        !entry.endsWith("_test.go")
      ) {
        let list = pkgFiles.get(dir);
        if (!list) {
          list = [];
          pkgFiles.set(dir, list);
        }
        list.push(full);
      }
    }
  };
  walk(modDir);
  return pkgFiles;
}

function detectGoPackageName(files: readonly string[]): string {
  for (const f of files) {
    try {
      const clean = stripGoCommentsPreservingLines(readFileSync(f, "utf8"));
      const m = clean.match(/^\s*package\s+([A-Za-z_][A-Za-z0-9_]*)/m);
      if (m?.[1]) return m[1];
    } catch {
      // skip unreadable file
    }
  }
  return basename(dirname(files[0]!));
}

function inferGoPkgStyle(
  pkgName: string,
  relDir: string,
): { readonly shape: ElementShape; readonly color: string; readonly kind: string } {
  const lower = `${pkgName} ${relDir}`.toLowerCase();
  if (/(^|[/_-])(db|sql|store|storage|repo|repository|cache|redis|postgres|mysql)([/_-]|$)/.test(lower)) {
    return { shape: "cylinder", color: "secondary", kind: "datastore" };
  }
  if (/(^|[/_-])(queue|broker|kafka|nats|pubsub|event|stream|mq)([/_-]|$)/.test(lower)) {
    return { shape: "queue", color: "amber", kind: "queue" };
  }
  if (/(^|[/_-])(http|api|gateway|web|server|handler|router|grpc)([/_-]|$)/.test(lower)) {
    return { shape: "rectangle", color: "indigo", kind: "service" };
  }
  if (pkgName === "main" || relDir.startsWith("cmd/")) {
    return { shape: "rectangle", color: "sky", kind: "application" };
  }
  return { shape: "rectangle", color: "primary", kind: "component" };
}

/**
 * Extracts a multi-level C4 ArchModel from a Go workspace (`go.work` / `go.mod`)
 * with zero handwritten `.c4` files and exact `sourceLocation` pointers.
 */
export function extractFromGoWorkspace(rootDirInput: string): ArchModel {
  const absInput = resolve(rootDirInput);
  const rootDir =
    existsSync(absInput) && statSync(absInput).isFile()
      ? dirname(absInput)
      : absInput;
  if (!existsSync(rootDir) || !statSync(rootDir).isDirectory()) {
    throw new Error(`Go workspace directory does not exist: '${rootDir}'`);
  }

  const modules = discoverGoModules(rootDir);
  const moduleDirSet = new Set(modules.map((m) => m.absDir));
  const multiModule = modules.length > 1;

  const elements: Record<Fqn, ElementSpec> = {};
  const childLists = new Map<Fqn, Fqn[]>();
  const rootIds: Fqn[] = [];
  const groupIds = new Set<Fqn>();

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

  const packagesByImportPath = new Map<string, DiscoveredGoPackage>();
  const allPackages: DiscoveredGoPackage[] = [];

  for (const mod of modules) {
    const pkgFileMap = collectGoPackageDirs(mod.absDir, moduleDirSet);
    if (pkgFileMap.size === 0) continue;

    let modParentId: Fqn | null = null;
    if (multiModule) {
      const mId = asFqn(mod.slug);
      modParentId = mId;
      groupIds.add(mId);
      if (!elements[mId]) {
        elements[mId] = {
          id: mId,
          parentId: null,
          childIds: [],
          kind: "system",
          title: basename(mod.modulePath) || mod.slug,
          technology: "Go Module",
          description: mod.modulePath,
          tags: ["go"],
          links: [],
          style: { shape: "rectangle", color: "primary", border: "solid" },
          sourceLocation: { file: mod.goModPath, line: 1 },
        };
        ensureChild(null, mId);
      }
    }

    for (const [dirAbs, files] of [...pkgFileMap.entries()].sort((a, b) =>
      a[0].localeCompare(b[0]),
    )) {
      const relRaw = relative(mod.absDir, dirAbs).split(sep).join("/");
      const relDir = relRaw === "." ? "" : relRaw;
      const importPath = relDir ? `${mod.modulePath}/${relDir}` : mod.modulePath;
      const pkgName = detectGoPackageName(files);
      const style = inferGoPkgStyle(pkgName, relDir);

      let parentId: Fqn | null = modParentId;
      let fqn: Fqn;

      if (!multiModule && relDir.includes("/")) {
        const topSeg = relDir.slice(0, relDir.indexOf("/"));
        const groupSlug = slugifySegment(topSeg);
        const gId = asFqn(groupSlug);
        groupIds.add(gId);
        if (!elements[gId]) {
          elements[gId] = {
            id: gId,
            parentId: null,
            childIds: [],
            kind: "system",
            title: titleFromSlug(topSeg),
            technology: "Go",
            description: `${topSeg}/ packages`,
            tags: ["go", topSeg],
            links: [],
            style: {
              shape: "rectangle",
              color: topSeg === "cmd" ? "sky" : "primary",
              border: "solid",
            },
            sourceLocation: { file: join(mod.absDir, topSeg), line: 1 },
          };
          ensureChild(null, gId);
        }
        parentId = gId;
        const rest = relDir.slice(topSeg.length + 1);
        const leafSlug = slugifySegment(rest);
        fqn = asFqn(`${gId}.${leafSlug}`);
      } else {
        const seg = relDir ? slugifySegment(relDir) : slugifySegment(pkgName);
        fqn = parentId ? asFqn(`${parentId}.${seg}`) : asFqn(seg);
      }

      // Disambiguate rare slug collisions
      let uniqueFqn = fqn;
      let suffix = 2;
      while (elements[uniqueFqn]) {
        uniqueFqn = asFqn(`${fqn}_${suffix++}`);
      }

      const title = relDir ? `${basename(relDir)} (${pkgName})` : pkgName;
      elements[uniqueFqn] = {
        id: uniqueFqn,
        parentId,
        childIds: [],
        kind: style.kind,
        title,
        technology: "Go",
        description: `${files.length} Go ${files.length === 1 ? "file" : "files"} · ${relDir || "."}`,
        tags: ["go", pkgName],
        links: [],
        style: { shape: style.shape, color: style.color, border: "solid" },
        sourceLocation: { file: files[0]!, line: 1 },
      };
      ensureChild(parentId, uniqueFqn);

      const discovered: DiscoveredGoPackage = {
        importPath,
        relDir,
        absDir: dirAbs,
        packageName: pkgName,
        files,
        module: mod,
        fqn: uniqueFqn,
      };
      packagesByImportPath.set(importPath, discovered);
      allPackages.push(discovered);
    }
  }

  for (const [parentId, kids] of childLists) {
    const el = elements[parentId];
    if (el) elements[parentId] = { ...el, childIds: kids };
  }

  // Scan imports & wire internal Go package edges
  const relations: AtomicRelation[] = [];
  const edgeDedup = new Set<string>();
  let relSeq = 0;

  for (const pkg of allPackages) {
    for (const file of pkg.files) {
      let text: string;
      try {
        text = readFileSync(file, "utf8");
      } catch {
        continue;
      }
      for (const imp of scanGoImports(text)) {
        const target = packagesByImportPath.get(imp.importPath);
        if (!target || target.fqn === pkg.fqn) continue;

        const key = `${pkg.fqn}->${target.fqn}`;
        if (edgeDedup.has(key)) continue;
        edgeDedup.add(key);

        relSeq += 1;
        relations.push({
          id: `go_rel_${relSeq}`,
          source: pkg.fqn,
          target: target.fqn,
          title: `imports ${target.relDir || target.packageName}`,
          technology: "Go",
          kind: null,
          line: "solid",
          sourceLocation: { file, line: imp.line },
        });
      }
    }
  }

  const presets: PresetBookmark[] = [];
  if (groupIds.size > 0) {
    presets.push({
      id: "go_packages_overview",
      title: "All Go Packages",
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
