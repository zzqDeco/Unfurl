import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ArchModel } from "@unfurl/contracts";
import { LikeC4 } from "likec4";
import {
  MAX_PRESET_EXPANDED_CONTAINERS,
  normalizeLikeC4Model,
  type LikeC4ComputedModelLike,
  type LikeC4LocateFn,
  type LikeC4LocationLike,
} from "./extract.ts";

function uriToFsPath(uri: string): string {
  if (uri.startsWith("file://")) {
    try {
      return fileURLToPath(uri);
    } catch {
      return uri;
    }
  }
  return uri;
}

function createLocator(
  likec4: LikeC4,
  overrideFilePath?: string,
): LikeC4LocateFn | undefined {
  const ls = (
    likec4 as unknown as {
      languageServices?: {
        locate?: (target: unknown) => LikeC4LocationLike | null | undefined;
      };
    }
  ).languageServices;
  if (!ls || typeof ls.locate !== "function") return undefined;
  return (target) => {
    const loc = ls.locate!(target);
    if (!loc) return loc;
    if (overrideFilePath && loc.uri && !loc.uri.startsWith("file://")) {
      return { ...loc, uri: overrideFilePath };
    }
    return loc;
  };
}

const LIKEC4_CONFIG_FILES = new Set([
  "likec4.config.json",
  ".likec4rc",
  "likec4.config.ts",
  "likec4.config.mjs",
  "likec4.config.js",
]);

export class C4LoaderError extends Error {
  readonly diagnostics: readonly string[];

  constructor(message: string, diagnostics: readonly string[] = []) {
    super(message);
    this.name = "C4LoaderError";
    this.diagnostics = diagnostics;
  }
}

function formatErrors(likec4: LikeC4): string[] {
  return likec4.getErrors().map((err) => {
    const loc = err.sourceFsPath
      ? `${err.sourceFsPath}:${err.line + 1}`
      : `line ${err.line + 1}`;
    return `[${loc}] ${err.message}`;
  });
}

export async function loadArchModelFromSource(source: string): Promise<ArchModel> {
  const likec4 = await LikeC4.fromSource(source, {
    printErrors: false,
    throwIfInvalid: false,
  });
  try {
    const model = await likec4.computedModel();
    const arch = normalizeLikeC4Model(
      model as unknown as LikeC4ComputedModelLike,
      createLocator(likec4),
      uriToFsPath,
    );
    if (likec4.hasErrors() && Object.keys(arch.elements).length === 0) {
      const diagnostics = formatErrors(likec4);
      throw new C4LoaderError(
        `Failed to parse LikeC4 source: ${diagnostics.join("; ")}`,
        diagnostics,
      );
    }
    return arch;
  } finally {
    await likec4.dispose();
  }
}

export async function loadArchModelFromWorkspace(
  workspaceOrFilePath: string,
): Promise<ArchModel> {
  const absPath = resolve(workspaceOrFilePath);
  if (!existsSync(absPath)) {
    throw new C4LoaderError(
      `Workspace or file path does not exist: '${absPath}'`,
    );
  }
  let targetDir = absPath;

  const st = statSync(absPath);
  if (st.isFile()) {
    const parentDir = dirname(absPath);
    const siblings = readdirSync(parentDir);
    let c4FileCount = 0;
    let hasConfigFile = false;
    for (const entry of siblings) {
      if (entry.endsWith(".c4") || entry.endsWith(".likec4")) {
        c4FileCount += 1;
      } else if (LIKEC4_CONFIG_FILES.has(entry)) {
        hasConfigFile = true;
      }
    }

    // Only use fast standalone fromSource when directory contains a single .c4 file and no project config
    if (c4FileCount === 1 && !hasConfigFile) {
      try {
        const standaloneSource = readFileSync(absPath, "utf8");
        const likec4File = await LikeC4.fromSource(standaloneSource, {
          printErrors: false,
          throwIfInvalid: false,
        });
        try {
          const fileModel = await likec4File.computedModel();
          const fileArch = normalizeLikeC4Model(
            fileModel as unknown as LikeC4ComputedModelLike,
            createLocator(likec4File, absPath),
            uriToFsPath,
          );
          if (!likec4File.hasErrors() && Object.keys(fileArch.elements).length > 0) {
            return fileArch;
          }
        } finally {
          await likec4File.dispose();
        }
      } catch {
        // Fall back to loading the parent workspace directory
      }
    }
    targetDir = parentDir;
  }

  const likec4 = await LikeC4.fromWorkspace(targetDir, {
    printErrors: false,
    throwIfInvalid: false,
    graphviz: "wasm",
  });
  try {
    const model = await likec4.computedModel();
    const arch = normalizeLikeC4Model(
      model as unknown as LikeC4ComputedModelLike,
      createLocator(likec4),
      uriToFsPath,
    );
    if (likec4.hasErrors() && Object.keys(arch.elements).length === 0) {
      const diagnostics = formatErrors(likec4);
      throw new C4LoaderError(
        `Failed to parse LikeC4 workspace '${targetDir}': ${diagnostics.join("; ")}`,
        diagnostics,
      );
    }
    return arch;
  } finally {
    await likec4.dispose();
  }
}

export { MAX_PRESET_EXPANDED_CONTAINERS, normalizeLikeC4Model };
