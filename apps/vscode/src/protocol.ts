import type { ArchModel, Fqn, SourceLocation } from "@unfurl/contracts";

export type HostToWebviewMessage =
  | {
      readonly type: "model:load";
      readonly model: ArchModel;
      readonly title: string;
      readonly theme: "dark" | "light";
    }
  | {
      readonly type: "theme:change";
      readonly theme: "dark" | "light";
    }
  | {
      readonly type: "node:reveal";
      readonly nodeId: Fqn;
    }
  | {
      readonly type: "export:request-svg";
    }
  | {
      readonly type: "error";
      readonly message: string;
    };

export type WebviewToHostMessage =
  | { readonly type: "webview:ready" }
  | {
      readonly type: "source:jump";
      readonly location: SourceLocation;
      readonly targetId: string;
    }
  | {
      readonly type: "export:svg-result";
      readonly svg: string;
    };

function normalizeFsPath(p: string): string {
  return p.replace(/\\/g, "/").replace(/\/+$/, "");
}

/**
 * Finds the best architecture element corresponding to an editor cursor position `(filePath, line1Based)`.
 * Prefers exact file match with the deepest element whose declaration line is `<= line1Based`.
 */
export function findBestElementForLocation(
  model: ArchModel,
  filePath: string,
  line1Based: number,
): Fqn | null {
  const targetNorm = normalizeFsPath(filePath);
  const candidates: Array<{
    readonly id: Fqn;
    readonly line: number;
    readonly depth: number;
    readonly exactFile: boolean;
  }> = [];

  for (const el of Object.values(model.elements)) {
    const loc = el.sourceLocation;
    if (!loc) continue;
    const locNorm = normalizeFsPath(loc.file);
    const exactFile = locNorm === targetNorm;
    const dirPrefixMatch =
      !exactFile && targetNorm.startsWith(`${locNorm}/`);
    if (!exactFile && !dirPrefixMatch) continue;

    candidates.push({
      id: el.id,
      line: loc.line,
      depth: el.id.split(".").length,
      exactFile,
    });
  }

  if (candidates.length === 0) return null;

  // Prefer exact file matches over enclosing directory matches
  const exactPool = candidates.filter((c) => c.exactFile);
  const pool = exactPool.length > 0 ? exactPool : candidates;

  // Prefer elements declared at or above cursor line, choosing closest line (and deepest tie-break)
  const aboveOrAt = pool.filter((c) => c.line <= line1Based);
  if (aboveOrAt.length > 0) {
    aboveOrAt.sort((a, b) => {
      if (b.line !== a.line) return b.line - a.line;
      return b.depth - a.depth;
    });
    return aboveOrAt[0]!.id;
  }

  // Otherwise pick earliest declared element in the same file
  pool.sort((a, b) => {
    if (a.line !== b.line) return a.line - b.line;
    return b.depth - a.depth;
  });
  return pool[0]!.id;
}
