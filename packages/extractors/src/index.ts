import { existsSync, readdirSync, statSync } from "node:fs";
import { basename, extname, resolve } from "node:path";

export {
  extractFromGoWorkspace,
  scanGoImports,
  type ScannedGoImport,
} from "./go-workspace.ts";
export { extractFromInfraManifests } from "./infra-manifests.ts";
export {
  parseMiniYamlDocuments,
  type YamlMapEntry,
  type YamlMapNode,
  type YamlNode,
  type YamlScalarNode,
  type YamlSeqNode,
} from "./mini-yaml.ts";
export {
  extractFromPythonWorkspace,
  scanPythonImports,
  type ScannedPythonImport,
} from "./python-workspace.ts";
export {
  extractFromRustWorkspace,
  scanRustImports,
  type ScannedRustImport,
} from "./rust-workspace.ts";
export {
  extractFromTsWorkspace,
  scanTsImportSpecifiers,
} from "./ts-workspace.ts";

export type ExtractorSourceKind =
  | "c4"
  | "ts"
  | "go"
  | "rust"
  | "py"
  | "infra"
  | "json";

/**
 * Auto-detects the most appropriate architecture source kind for a file or directory path.
 */
export function detectSourceKind(targetPath: string): ExtractorSourceKind {
  const abs = resolve(targetPath);
  if (!existsSync(abs)) return "c4";
  const st = statSync(abs);
  if (st.isFile()) {
    const base = basename(abs).toLowerCase();
    const ext = extname(abs).toLowerCase();
    if (ext === ".json") return "json";
    if (ext === ".yml" || ext === ".yaml") return "infra";
    if (ext === ".c4" || ext === ".likec4") return "c4";
    if (ext === ".go" || base === "go.mod" || base === "go.work") return "go";
    if (ext === ".rs" || base === "cargo.toml") return "rust";
    if (
      ext === ".py" ||
      base === "pyproject.toml" ||
      base === "setup.py" ||
      base === "requirements.txt"
    ) {
      return "py";
    }
    return "ts";
  }

  const entries = readdirSync(abs);
  if (entries.some((e) => e.endsWith(".c4") || e.endsWith(".likec4"))) {
    return "c4";
  }
  if (
    entries.some(
      (e) =>
        e === "compose.yaml" ||
        e === "compose.yml" ||
        e === "docker-compose.yml" ||
        e === "docker-compose.yaml",
    )
  ) {
    return "infra";
  }
  if (entries.includes("go.work") || entries.includes("go.mod")) {
    return "go";
  }
  if (entries.includes("Cargo.toml")) {
    return "rust";
  }
  if (
    entries.includes("pyproject.toml") ||
    entries.includes("setup.py") ||
    entries.includes("requirements.txt")
  ) {
    return "py";
  }
  if (entries.includes("package.json") || entries.includes("tsconfig.json")) {
    return "ts";
  }
  if (entries.some((e) => e.endsWith(".go"))) return "go";
  if (entries.some((e) => e.endsWith(".rs"))) return "rust";
  if (entries.some((e) => e.endsWith(".py"))) return "py";
  if (entries.some((e) => e.endsWith(".yml") || e.endsWith(".yaml"))) {
    return "infra";
  }
  return "c4";
}
