import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ArchModel } from "../packages/contracts/src/index.ts";

const REPO_ROOT = join(import.meta.dir, "..");
const CLI_ENTRY = join(REPO_ROOT, "apps/cli/src/index.ts");
const EXAMPLE_DIR = join(REPO_ROOT, "examples/ecommerce-platform");

describe("@unfurl/cli export, build, diff, and dump-json", () => {
  test("exports deterministic headless SVG, builds offline single-file HTML, dumps JSON, and renders visual diff SVG", () => {
    const tmp = mkdtempSync(join(tmpdir(), "unfurl-cli-test-"));
    try {
      // 1. dump-json produces canonical ArchModel
      const dumpedRaw = execFileSync(
        "bun",
        ["run", CLI_ENTRY, "dump-json", EXAMPLE_DIR],
        { cwd: REPO_ROOT, encoding: "utf8" },
      );
      const model = JSON.parse(dumpedRaw) as ArchModel;
      expect(model.version).toBe(1);
      expect(Object.keys(model.elements).length).toBeGreaterThan(15);

      // 2. export produces headless vector SVG (light theme + expanded container)
      const svgOut = join(tmp, "ecommerce.svg");
      const exportOut = execFileSync(
        "bun",
        [
          "run",
          CLI_ENTRY,
          "export",
          EXAMPLE_DIR,
          "--out",
          svgOut,
          "--theme",
          "light",
          "--expand",
          "mall",
        ],
        { cwd: REPO_ROOT, encoding: "utf8" },
      );
      const exportSummary = JSON.parse(exportOut.trim()) as { ok: boolean; bytes: number };
      expect(exportSummary.ok).toBe(true);
      expect(existsSync(svgOut)).toBe(true);
      const svg = readFileSync(svgOut, "utf8");
      expect(svg.startsWith("<svg ")).toBe(true);
      expect(svg).toContain("#F8F8F6");
      expect(svg).toContain("Order Domain");

      // 3. build --single-file produces 100% offline self-contained HTML
      const htmlOut = join(tmp, "standalone.html");
      const buildOut = execFileSync(
        "bun",
        [
          "run",
          CLI_ENTRY,
          "build",
          EXAMPLE_DIR,
          "--single-file",
          "--out",
          htmlOut,
          "--title",
          "Offline Demo",
        ],
        { cwd: REPO_ROOT, encoding: "utf8" },
      );
      const buildSummary = JSON.parse(buildOut.trim()) as {
        ok: boolean;
        mode: string;
        bytes: number;
      };
      expect(buildSummary.ok).toBe(true);
      expect(buildSummary.mode).toBe("single-file");
      const html = readFileSync(htmlOut, "utf8");
      expect(html).toContain("window.__UNFURL_DISABLE_WORKER__=true");
      expect(html).toContain("window.__UNFURL_STATIC_BUNDLE__=");
      expect(html).toContain("<title>Unfurl — Offline Demo</title>");
      expect(html).not.toContain('<script type="module" src=');

      // 4. diff two ArchModel JSON files into a Diff SVG
      const baseJson = join(tmp, "base.json");
      const headJson = join(tmp, "head.json");
      writeFileSync(baseJson, JSON.stringify(model), "utf8");

      const modifiedModel: ArchModel = {
        ...model,
        elements: {
          ...model.elements,
          ["payment" as keyof typeof model.elements]: {
            ...model.elements["payment" as keyof typeof model.elements]!,
            title: "Pay v2",
          },
        },
      };
      writeFileSync(headJson, JSON.stringify(modifiedModel), "utf8");

      const diffSvgOut = join(tmp, "diff.svg");
      const diffOut = execFileSync(
        "bun",
        [
          "run",
          CLI_ENTRY,
          "diff",
          baseJson,
          headJson,
          "--export",
          diffSvgOut,
        ],
        { cwd: REPO_ROOT, encoding: "utf8" },
      );
      const diffSummary = JSON.parse(diffOut.trim()) as {
        ok: boolean;
        summary: { added: number; modified: number; removed: number };
      };
      expect(diffSummary.ok).toBe(true);
      expect(diffSummary.summary.modified).toBe(1);
      const diffSvg = readFileSync(diffSvgOut, "utf8");
      expect(diffSvg).toContain("Pay v2");
      expect(diffSvg).toContain("#FBBF24");

      // 5. Canonical ArchModel JSON round-trips directly through dump-json and --check
      const jsonDumpRaw = execFileSync(
        "bun",
        ["run", CLI_ENTRY, "dump-json", baseJson],
        { cwd: REPO_ROOT, encoding: "utf8" },
      );
      const reloadedModel = JSON.parse(jsonDumpRaw) as ArchModel;
      expect(Object.keys(reloadedModel.elements).length).toBe(
        Object.keys(model.elements).length,
      );

      const jsonCheckRaw = execFileSync(
        "bun",
        ["run", CLI_ENTRY, baseJson, "--check"],
        { cwd: REPO_ROOT, encoding: "utf8" },
      );
      const jsonCheck = JSON.parse(jsonCheckRaw.trim()) as {
        ok: boolean;
        elements: number;
      };
      expect(jsonCheck.ok).toBe(true);
      expect(jsonCheck.elements).toBe(Object.keys(model.elements).length);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }, 30_000);
});
