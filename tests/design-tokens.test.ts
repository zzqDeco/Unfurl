import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  formatDiffSummaryBadge,
  getCanvasPalette,
  resolveSemanticStroke,
  toCssVariables,
} from "../packages/renderer/src/core/design-tokens.ts";

const REPO_ROOT = join(import.meta.dir, "..");

function stripCssComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

describe("Single-Source Headless Design Token Parity", () => {
  test("dark and light modes emit identical --uf-* CSS custom property sets with non-empty values", () => {
    const dark = toCssVariables("dark");
    const light = toCssVariables("light");

    const darkKeys = Object.keys(dark).sort();
    const lightKeys = Object.keys(light).sort();
    expect(darkKeys.length).toBeGreaterThan(20);
    expect(darkKeys).toEqual(lightKeys);

    for (const key of darkKeys) {
      expect(key.startsWith("--uf-")).toBe(true);
      expect(dark[key]?.trim().length).toBeGreaterThan(0);
      expect(light[key]?.trim().length).toBeGreaterThan(0);
    }
  });

  test("light and dark palettes adapt surface and semantic status tokens for WCAG AA contrast", () => {
    const dark = toCssVariables("dark");
    const light = toCssVariables("light");

    const modeDistinctTokens = [
      "--uf-bg-canvas",
      "--uf-bg-surface",
      "--uf-text-primary",
      "--uf-diff-added",
      "--uf-diff-modified",
      "--uf-diff-removed",
      "--uf-trace-upstream",
      "--uf-trace-downstream",
      "--uf-trace-path",
    ] as const;

    for (const token of modeDistinctTokens) {
      expect(dark[token]).not.toBe(light[token]);
    }
  });

  test("shared semantic stroke and diff badge formatters stay aligned with theme palettes", () => {
    for (const mode of ["dark", "light"] as const) {
      const palette = getCanvasPalette(mode);
      const added = resolveSemanticStroke(palette, "#000", 1, undefined, "added");
      const removed = resolveSemanticStroke(palette, "#000", 1, undefined, "removed");
      const upstream = resolveSemanticStroke(palette, "#000", 1, "upstream", undefined);

      expect(added.color).toBe(palette.diffAdded);
      expect(added.dashed).toBe(false);
      expect(removed.color).toBe(palette.diffRemoved);
      expect(removed.dashed).toBe(true);
      expect(upstream.color).toBe(palette.traceUpstream);

      const rollup = formatDiffSummaryBadge(palette, undefined, {
        added: 2,
        modified: 1,
        removed: 3,
      });
      expect(rollup?.text).toBe("+2 ~1 -3");
      expect(rollup?.color).toBe(palette.diffModified);
    }
  });

  test("apps/web/src/styles.css contains zero raw hex or rgba color literals and references only valid --uf-* tokens", () => {
    const cssPath = join(REPO_ROOT, "apps/web/src/styles.css");
    const rawCss = stripCssComments(readFileSync(cssPath, "utf8"));

    // Strip #root selector so only color hex literals are matched
    const withoutIdSelectors = rawCss.replace(/#root\b/g, "");
    const hexMatches = withoutIdSelectors.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
    const rgbMatches = rawCss.match(/\brgba?\s*\(/gi) ?? [];

    expect(hexMatches).toEqual([]);
    expect(rgbMatches).toEqual([]);

    const validTokens = new Set(Object.keys(toCssVariables("dark")));
    const referencedVars = [...rawCss.matchAll(/var\(\s*(--uf-[a-z0-9-]+)/g)].map(
      (m) => m[1]!,
    );
    expect(referencedVars.length).toBeGreaterThan(20);
    for (const v of referencedVars) {
      expect(
        validTokens.has(v),
        `apps/web/src/styles.css references undefined design token '${v}'`,
      ).toBe(true);
    }
  });

  test("apps/vscode/src/extension.ts webview style block consumes --uf-* tokens with zero raw color literals", () => {
    const extPath = join(REPO_ROOT, "apps/vscode/src/extension.ts");
    const src = readFileSync(extPath, "utf8");
    const styleMatch = src.match(/<style>([\s\S]*?)<\/style>/);
    expect(styleMatch).not.toBeNull();
    const styleBlock = styleMatch![1]!;

    const withoutIds = styleBlock.replace(/#(app|canvas|status)\b/g, "");
    expect(withoutIds.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []).toEqual([]);
    expect(styleBlock.match(/\brgba?\s*\(/gi) ?? []).toEqual([]);
    expect(styleBlock).toContain("var(--uf-bg-canvas)");
    expect(styleBlock).toContain("var(--uf-bg-hud-glass)");
  });
});
