import { existsSync, readdirSync, statSync } from "node:fs";
import { extname, resolve } from "node:path";

export {
  extractFromInfraManifests,
} from "./infra-manifests.ts";
export {
  parseMiniYamlDocuments,
  type YamlMapEntry,
  type YamlMapNode,
  type YamlNode,
  type YamlScalarNode,
  type YamlSeqNode,
} from "./mini-yaml.ts";
export {
  extractFromTsWorkspace,
  scanTsImportSpecifiers,
} from "./ts-workspace.ts";

export type ExtractorSourceKind = "c4" | "ts" | "infra" | "json";

/**
 * Auto-detects the most appropriate architecture source kind for a file or directory path.
 */
export function detectSourceKind(targetPath: string): ExtractorSourceKind {
  const abs = resolve(targetPath);
  if (!existsSync(abs)) return "c4";
  const st = statSync(abs);
  if (st.isFile()) {
    const ext = extname(abs).toLowerCase();
    if (ext === ".json") return "json";
    if (ext === ".yml" || ext === ".yaml") return "infra";
    if (ext === ".c4" || ext === ".likec4") return "c4";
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
  if (entries.includes("package.json") || entries.includes("tsconfig.json")) {
    return "ts";
  }
  if (entries.some((e) => e.endsWith(".yml") || e.endsWith(".yaml"))) {
    return "infra";
  }
  return "c4";
}
