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
  "target",
  "node_modules",
  "dist",
  "build",
  "benches",
  "examples",
  "tests",
]);

export interface ScannedRustImport {
  readonly path: string;
  readonly kind: "use" | "mod" | "extern";
  readonly line: number;
}

interface ParsedCargoDep {
  readonly depName: string;
  readonly line: number;
}

interface DiscoveredRustCrate {
  readonly name: string;
  readonly ident: string;
  readonly absDir: string;
  readonly cargoTomlPath: string;
  readonly hasBin: boolean;
  readonly deps: readonly ParsedCargoDep[];
  readonly fqn: Fqn;
}

function slugifySegment(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return cleaned.length > 0 ? cleaned : "mod";
}

function buildLineStarts(text: string): number[] {
  const starts: number[] = [0];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\n") starts.push(i + 1);
  }
  return starts;
}

function offsetToLine(lineStarts: readonly number[], offset: number): number {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (lineStarts[mid]! <= offset) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}

function stripRustCommentsPreservingLines(source: string): string {
  let out = "";
  let i = 0;
  while (i < source.length) {
    const ch = source[i]!;
    const next = source[i + 1];

    // String literal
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

    // Line comment
    if (ch === "/" && next === "/") {
      while (i < source.length && source[i] !== "\n") {
        out += " ";
        i += 1;
      }
      continue;
    }

    // Nested Rust block comment /* ... /* ... */ ... */
    if (ch === "/" && next === "*") {
      let depth = 1;
      out += "  ";
      i += 2;
      while (i < source.length && depth > 0) {
        if (source[i] === "/" && source[i + 1] === "*") {
          depth += 1;
          out += "  ";
          i += 2;
        } else if (source[i] === "*" && source[i + 1] === "/") {
          depth -= 1;
          out += "  ";
          i += 2;
        } else {
          out += source[i] === "\n" ? "\n" : " ";
          i += 1;
        }
      }
      continue;
    }

    out += ch;
    i += 1;
  }
  return out;
}

function expandSimpleUsePath(rawPath: string): string[] {
  const cleaned = rawPath.replace(/\s+/g, "").replace(/^::/, "");
  const braceStart = cleaned.indexOf("{");
  const braceEnd = cleaned.lastIndexOf("}");
  if (braceStart > 0 && braceEnd > braceStart) {
    const prefix = cleaned.slice(0, braceStart).replace(/::$/, "");
    const inner = cleaned.slice(braceStart + 1, braceEnd);
    const items: string[] = [];
    for (const part of inner.split(",")) {
      const token = part.replace(/\bas\b.*$/, "").trim();
      if (!token) continue;
      if (token === "self") {
        items.push(prefix);
      } else {
        items.push(`${prefix}::${token}`);
      }
    }
    return items.length > 0 ? items : [prefix];
  }
  const single = cleaned.replace(/as[A-Za-z0-9_]+$/, "").trim();
  return single ? [single] : [];
}

/**
 * Pure-TS lexical Rust `use`, `mod`, and `extern crate` scanner preserving exact 1-based lines.
 */
export function scanRustImports(source: string): ScannedRustImport[] {
  const clean = stripRustCommentsPreservingLines(source);
  const lineStarts = buildLineStarts(clean);
  const results: ScannedRustImport[] = [];
  const seen = new Set<string>();

  const push = (
    path: string,
    kind: "use" | "mod" | "extern",
    offset: number,
  ): void => {
    const trimmed = path.trim();
    if (!trimmed) return;
    const line = offsetToLine(lineStarts, offset);
    const key = `${line}:${kind}:${trimmed}`;
    if (seen.has(key)) return;
    seen.add(key);
    results.push({ path: trimmed, kind, line });
  };

  // use statements (optionally prefixed with pub / pub(...))
  const useRe = /(?:^|[;\n])\s*(?:pub(?:\s*\([^)]*\))?\s+)?use\s+([^;]+);/g;
  let um: RegExpExecArray | null;
  while ((um = useRe.exec(clean)) !== null) {
    const raw = um[1] ?? "";
    const useOffset = um.index + um[0].indexOf("use");
    for (const expanded of expandSimpleUsePath(raw)) {
      push(expanded, "use", useOffset);
    }
  }

  // extern crate foo;
  const externRe =
    /(?:^|[;\n])\s*(?:pub(?:\s*\([^)]*\))?\s+)?extern\s+crate\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?:as\s+[A-Za-z_][A-Za-z0-9_]*)?\s*;/g;
  let em: RegExpExecArray | null;
  while ((em = externRe.exec(clean)) !== null) {
    if (em[1]) push(em[1], "extern", em.index + em[0].indexOf("extern"));
  }

  // External file module declarations: mod foo; (excludes inline `mod tests { ... }`)
  const modRe =
    /(?:^|[;\n])\s*(?:pub(?:\s*\([^)]*\))?\s+)?mod\s+([A-Za-z_][A-Za-z0-9_]*)\s*;/g;
  let mm: RegExpExecArray | null;
  while ((mm = modRe.exec(clean)) !== null) {
    if (mm[1]) push(mm[1], "mod", mm.index + mm[0].indexOf("mod"));
  }

  return results.sort((a, b) => a.line - b.line);
}

interface ParsedCargoToml {
  readonly packageName: string | null;
  readonly workspaceMembers: readonly string[];
  readonly hasBinSection: boolean;
  readonly dependencies: readonly ParsedCargoDep[];
}

function parseCargoToml(cargoPath: string): ParsedCargoToml {
  const raw = readFileSync(cargoPath, "utf8");
  const lines = raw.split(/\r?\n/);
  let section = "";
  let packageName: string | null = null;
  let hasBinSection = false;
  const workspaceMembers: string[] = [];
  const dependencies: ParsedCargoDep[] = [];

  let inMembersArray = false;

  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1;
    const noComment = lines[i]!.replace(/#.*$/, "").trim();
    if (!noComment) continue;

    if (noComment.startsWith("[[") && noComment.endsWith("]]")) {
      section = noComment.slice(2, -2).trim();
      if (section === "bin") hasBinSection = true;
      inMembersArray = false;
      continue;
    }
    if (noComment.startsWith("[") && noComment.endsWith("]")) {
      section = noComment.slice(1, -1).trim();
      inMembersArray = false;
      continue;
    }

    if (section === "package") {
      const nm = noComment.match(/^name\s*=\s*"([^"]+)"/);
      if (nm?.[1]) packageName = nm[1];
    } else if (section === "workspace") {
      if (noComment.startsWith("members")) {
        inMembersArray = true;
      }
      if (inMembersArray) {
        for (const m of noComment.matchAll(/"([^"]+)"/g)) {
          if (m[1]) workspaceMembers.push(m[1]);
        }
        if (noComment.includes("]")) {
          inMembersArray = false;
        }
      }
    } else if (section === "dependencies") {
      const dm = noComment.match(/^([A-Za-z0-9_-]+)\s*=/);
      if (dm?.[1]) {
        dependencies.push({ depName: dm[1], line: lineNo });
      }
    } else if (section.startsWith("dependencies.")) {
      const depName = section.slice("dependencies.".length).split(".")[0]?.trim();
      if (depName && !dependencies.some((d) => d.depName === depName)) {
        dependencies.push({ depName, line: lineNo });
      }
    }
  }

  return { packageName, workspaceMembers, hasBinSection, dependencies };
}

function resolveCargoMemberDirs(
  rootDir: string,
  patterns: readonly string[],
): string[] {
  const dirs: string[] = [];
  const seen = new Set<string>();
  const addDir = (d: string) => {
    const abs = resolve(d);
    if (!seen.has(abs) && existsSync(join(abs, "Cargo.toml"))) {
      seen.add(abs);
      dirs.push(abs);
    }
  };

  for (const pat of patterns) {
    const norm = pat.replace(/\\/g, "/").replace(/\/+$/, "");
    if (norm.endsWith("/*")) {
      const parent = join(rootDir, norm.slice(0, -2));
      if (!existsSync(parent) || !statSync(parent).isDirectory()) continue;
      for (const entry of readdirSync(parent).sort()) {
        if (IGNORED_DIRS.has(entry) || entry.startsWith(".")) continue;
        const cand = join(parent, entry);
        if (statSync(cand).isDirectory()) addDir(cand);
      }
    } else {
      addDir(join(rootDir, norm));
    }
  }
  return dirs;
}

function collectRsFiles(dir: string): string[] {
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
      out.push(...collectRsFiles(full));
    } else if (st.isFile() && extname(entry) === ".rs") {
      out.push(full);
    }
  }
  return out;
}

function inferRustStyle(
  name: string,
  hasBin: boolean,
): { readonly shape: ElementShape; readonly color: string; readonly kind: string } {
  const lower = name.toLowerCase();
  if (/(db|sql|store|storage|repo|cache|ledger|vault)/.test(lower)) {
    return { shape: "cylinder", color: "secondary", kind: "datastore" };
  }
  if (/(queue|broker|event|stream|mq|bus)/.test(lower)) {
    return { shape: "queue", color: "amber", kind: "queue" };
  }
  if (hasBin || /(cli|server|gateway|api|daemon|app)/.test(lower)) {
    return { shape: "rectangle", color: "sky", kind: "application" };
  }
  return { shape: "rectangle", color: "primary", kind: "library" };
}

/**
 * Extracts a multi-level C4 ArchModel from a Rust Cargo workspace or single crate
 * with zero handwritten `.c4` files and exact `sourceLocation` pointers.
 */
export function extractFromRustWorkspace(rootDirInput: string): ArchModel {
  const absInput = resolve(rootDirInput);
  const rootDir =
    existsSync(absInput) && statSync(absInput).isFile()
      ? dirname(absInput)
      : absInput;
  if (!existsSync(rootDir) || !statSync(rootDir).isDirectory()) {
    throw new Error(`Rust workspace directory does not exist: '${rootDir}'`);
  }

  const rootCargoPath = join(rootDir, "Cargo.toml");
  const crateDirs: string[] = [];

  if (existsSync(rootCargoPath)) {
    const parsedRoot = parseCargoToml(rootCargoPath);
    if (parsedRoot.workspaceMembers.length > 0) {
      crateDirs.push(
        ...resolveCargoMemberDirs(rootDir, parsedRoot.workspaceMembers),
      );
    }
    if (parsedRoot.packageName && !crateDirs.includes(rootDir)) {
      crateDirs.unshift(rootDir);
    }
  }
  if (crateDirs.length === 0) {
    // Fallback: look for crates/*/Cargo.toml or treat root as crate
    const discovered = resolveCargoMemberDirs(rootDir, [
      "crates/*",
      "services/*",
      "apps/*",
    ]);
    if (discovered.length > 0) crateDirs.push(...discovered);
    else crateDirs.push(rootDir);
  }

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

  const crates: DiscoveredRustCrate[] = [];
  const crateByIdent = new Map<string, DiscoveredRustCrate>();
  const crateDefaultTarget = new Map<Fqn, Fqn>();
  const crateModTargets = new Map<Fqn, Map<string, Fqn>>();
  const allRsFiles: Array<{
    readonly file: string;
    readonly crate: DiscoveredRustCrate;
    readonly nodeId: Fqn;
  }> = [];

  for (const cDir of crateDirs) {
    const cargoPath = join(cDir, "Cargo.toml");
    const parsed = existsSync(cargoPath)
      ? parseCargoToml(cargoPath)
      : {
          packageName: basename(cDir),
          workspaceMembers: [],
          hasBinSection: false,
          dependencies: [],
        };
    const crateName = parsed.packageName ?? basename(cDir);
    const ident = crateName.replace(/-/g, "_");
    const srcDir = existsSync(join(cDir, "src")) ? join(cDir, "src") : cDir;
    const hasBin = parsed.hasBinSection || existsSync(join(srcDir, "main.rs"));
    const style = inferRustStyle(crateName, hasBin);

    let fqn = asFqn(slugifySegment(crateName));
    let suffix = 2;
    while (elements[fqn]) {
      fqn = asFqn(`${slugifySegment(crateName)}_${suffix++}`);
    }

    const crateObj: DiscoveredRustCrate = {
      name: crateName,
      ident,
      absDir: cDir,
      cargoTomlPath: existsSync(cargoPath) ? cargoPath : cDir,
      hasBin,
      deps: parsed.dependencies,
      fqn,
    };
    crates.push(crateObj);
    crateByIdent.set(ident, crateObj);

    elements[fqn] = {
      id: fqn,
      parentId: null,
      childIds: [],
      kind: style.kind,
      title: crateName,
      technology: "Rust",
      description: hasBin ? "Rust binary crate" : "Rust library crate",
      tags: ["rust"],
      links: [],
      style: { shape: style.shape, color: style.color, border: "solid" },
      sourceLocation: { file: crateObj.cargoTomlPath, line: 1 },
    };
    ensureChild(null, fqn);

    const modMap = new Map<string, Fqn>();
    crateModTargets.set(fqn, modMap);

    const rsFiles = collectRsFiles(srcDir);
    for (const file of rsFiles) {
      const rel = relative(srcDir, file).split(sep).join("/");
      let modName: string;
      let modTitle: string;
      if (rel.includes("/")) {
        modName = rel.slice(0, rel.indexOf("/"));
        modTitle = `${modName}/`;
      } else {
        modName = basename(file, ".rs");
        modTitle = basename(file);
      }

      const modSeg = slugifySegment(modName);
      const modId = asFqn(`${fqn}.${modSeg}`);
      modMap.set(modName, modId);
      allRsFiles.push({ file, crate: crateObj, nodeId: modId });

      if (!elements[modId]) {
        const modStyle = inferRustStyle(modName, modName === "main");
        elements[modId] = {
          id: modId,
          parentId: fqn,
          childIds: [],
          kind: "component",
          title: modTitle,
          technology: "Rust",
          description: null,
          tags: ["rust"],
          links: [],
          style: { shape: modStyle.shape, color: style.color, border: "solid" },
          sourceLocation: { file, line: 1 },
        };
        ensureChild(fqn, modId);
      }
    }

    const entryTarget =
      modMap.get("lib") ??
      modMap.get("main") ??
      (childLists.get(fqn)?.[0] ?? fqn);
    crateDefaultTarget.set(fqn, entryTarget);
  }

  for (const [parentId, kids] of childLists) {
    const el = elements[parentId];
    if (el) elements[parentId] = { ...el, childIds: kids };
  }

  const relations: AtomicRelation[] = [];
  const edgeDedup = new Set<string>();
  const cratePairLinked = new Set<string>();
  let relSeq = 0;

  const addRel = (
    src: Fqn,
    dst: Fqn,
    title: string,
    file: string,
    line: number,
  ): void => {
    if (src === dst || !elements[src] || !elements[dst]) return;
    const key = `${src}->${dst}`;
    if (edgeDedup.has(key)) return;
    edgeDedup.add(key);
    relSeq += 1;
    relations.push({
      id: `rs_rel_${relSeq}`,
      source: src,
      target: dst,
      title,
      technology: "Rust",
      kind: null,
      line: "solid",
      sourceLocation: { file, line },
    });
  };

  for (const { file, crate, nodeId } of allRsFiles) {
    let text: string;
    try {
      text = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    const modMap = crateModTargets.get(crate.fqn)!;
    for (const imp of scanRustImports(text)) {
      if (imp.kind === "mod") {
        const targetMod = modMap.get(imp.path);
        if (targetMod) {
          addRel(nodeId, targetMod, `mod ${imp.path}`, file, imp.line);
        }
        continue;
      }

      const segments = imp.path.split("::").filter(Boolean);
      const head = segments[0];
      if (!head) continue;

      if (head === "crate" || head === "super") {
        const modSeg = segments[1];
        if (modSeg) {
          const targetMod = modMap.get(modSeg);
          if (targetMod) {
            addRel(nodeId, targetMod, `use ${head}::${modSeg}`, file, imp.line);
          }
        }
        continue;
      }

      const targetCrate = crateByIdent.get(head);
      if (targetCrate && targetCrate.fqn !== crate.fqn) {
        const targetModMap = crateModTargets.get(targetCrate.fqn);
        const subMod = segments[1] ? targetModMap?.get(segments[1]) : undefined;
        const targetId =
          subMod ?? crateDefaultTarget.get(targetCrate.fqn) ?? targetCrate.fqn;
        addRel(nodeId, targetId, `use ${imp.path}`, file, imp.line);
        cratePairLinked.add(`${crate.fqn}->${targetCrate.fqn}`);
      }
    }
  }

  // Fallback: Cargo.toml [dependencies] edges when crates depend on workspace crates via macros/re-exports
  for (const crate of crates) {
    const srcDefault = crateDefaultTarget.get(crate.fqn) ?? crate.fqn;
    for (const dep of crate.deps) {
      const targetCrate = crateByIdent.get(dep.depName.replace(/-/g, "_"));
      if (!targetCrate || targetCrate.fqn === crate.fqn) continue;
      if (cratePairLinked.has(`${crate.fqn}->${targetCrate.fqn}`)) continue;
      const dstDefault =
        crateDefaultTarget.get(targetCrate.fqn) ?? targetCrate.fqn;
      addRel(
        srcDefault,
        dstDefault,
        `depends on ${targetCrate.name}`,
        crate.cargoTomlPath,
        dep.line,
      );
    }
  }

  const presets: PresetBookmark[] = [];
  if (crates.length > 0) {
    presets.push({
      id: "rust_crates_expanded",
      title: "All Rust Crates & Modules",
      expandedIds: crates.map((c) => c.fqn).sort(),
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
