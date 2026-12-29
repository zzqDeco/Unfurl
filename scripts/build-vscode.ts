#!/usr/bin/env bun
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { verifyWorkspaceVersions } from "./check-versions.ts";

const REPO_ROOT = join(import.meta.dir, "..");
const VSCODE_DIR = join(REPO_ROOT, "apps/vscode");
const DIST_PACKAGES = join(REPO_ROOT, "dist-packages");

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function main(): Promise<void> {
  const { version } = verifyWorkspaceVersions(REPO_ROOT);
  const rawPkg = JSON.parse(
    readFileSync(join(VSCODE_DIR, "package.json"), "utf8"),
  ) as Record<string, unknown>;

  const stageRoot = mkdtempSync(join(tmpdir(), "unfurl-vsix-"));
  const extDir = join(stageRoot, "extension");
  const distDir = join(extDir, "dist");
  mkdirSync(distDir, { recursive: true });

  try {
    // 1. Bundle VS Code Extension Host (Node.js CommonJS, external vscode)
    const hostBuild = await Bun.build({
      entrypoints: [join(VSCODE_DIR, "src/extension.ts")],
      outdir: distDir,
      naming: "extension.cjs",
      target: "node",
      format: "cjs",
      minify: true,
      external: ["vscode"],
    });
    if (!hostBuild.success) {
      throw new Error(
        `Failed to bundle VS Code extension host:\n${hostBuild.logs.map((l) => l.message).join("\n")}`,
      );
    }

    // 2. Bundle VS Code Webview Canvas (Browser IIFE, zero external requests)
    const webviewBuild = await Bun.build({
      entrypoints: [join(VSCODE_DIR, "src/webview.ts")],
      outdir: distDir,
      naming: "webview.js",
      target: "browser",
      format: "iife",
      splitting: false,
      minify: true,
    });
    if (!webviewBuild.success) {
      throw new Error(
        `Failed to bundle VS Code webview:\n${webviewBuild.logs.map((l) => l.message).join("\n")}`,
      );
    }

    // 3. Emit clean extension package.json without workspace:* dependencies
    const publishPkg = { ...rawPkg };
    delete publishPkg["dependencies"];
    delete publishPkg["private"];
    delete publishPkg["type"];
    publishPkg["version"] = version;
    writeFileSync(
      join(extDir, "package.json"),
      `${JSON.stringify(publishPkg, null, 2)}\n`,
      "utf8",
    );
    copyFileSync(join(REPO_ROOT, "LICENSE"), join(extDir, "LICENSE"));
    writeFileSync(
      join(extDir, "README.md"),
      `# Unfurl for VS Code / Cursor\n\n` +
        `Interactive 120fps in-place unfurling C4 architecture canvas for LikeC4 (\`.c4\`), TypeScript monorepos, Docker Compose, and Kubernetes manifests.\n\n` +
        `## Commands\n` +
        `- \`Unfurl: Open Architecture Canvas\` (\`Cmd+Alt+U\` / \`Ctrl+Alt+U\`)\n` +
        `- \`Unfurl: Reveal Element at Cursor\`\n` +
        `- \`Unfurl: Export Current Canvas to SVG\`\n`,
      "utf8",
    );

    // 4. Generate standard OPC [Content_Types].xml & extension.vsixmanifest
    const contentTypesXml = `<?xml version="1.0" encoding="utf-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension=".json" ContentType="application/json"/>
  <Default Extension=".js" ContentType="application/javascript"/>
  <Default Extension=".cjs" ContentType="application/javascript"/>
  <Default Extension=".md" ContentType="text/markdown"/>
  <Default Extension=".vsixmanifest" ContentType="text/xml"/>
  <Default Extension=".txt" ContentType="text/plain"/>
</Types>
`;
    writeFileSync(join(stageRoot, "[Content_Types].xml"), contentTypesXml, "utf8");

    const publisher = String(rawPkg["publisher"] ?? "zzqdeco");
    const name = String(rawPkg["name"] ?? "unfurl-vscode");
    const displayName = String(rawPkg["displayName"] ?? "Unfurl");
    const description = String(rawPkg["description"] ?? "");

    const manifestXml = `<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011" xmlns:d="http://schemas.microsoft.com/developer/vsx-schema-design/2011">
  <Metadata>
    <Identity Language="en-US" Id="${escapeXml(name)}" Version="${escapeXml(version)}" Publisher="${escapeXml(publisher)}" />
    <DisplayName>${escapeXml(displayName)}</DisplayName>
    <Description xml:space="preserve">${escapeXml(description)}</Description>
    <Categories>Visualization,Programming Languages,Other</Categories>
    <Properties>
      <Property Id="Microsoft.VisualStudio.Code.Engine" Value="^1.85.0" />
      <Property Id="Microsoft.VisualStudio.Services.Links.Source" Value="https://github.com/zzqDeco/Unfurl" />
    </Properties>
  </Metadata>
  <Installation>
    <InstallationTarget Id="Microsoft.VisualStudio.Code" />
  </Installation>
  <Dependencies />
  <Assets>
    <Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true" />
    <Asset Type="Microsoft.VisualStudio.Services.Content.Details" Path="extension/README.md" Addressable="true" />
    <Asset Type="Microsoft.VisualStudio.Services.Content.License" Path="extension/LICENSE" Addressable="true" />
  </Assets>
</PackageManifest>
`;
    writeFileSync(join(stageRoot, "extension.vsixmanifest"), manifestXml, "utf8");

    mkdirSync(DIST_PACKAGES, { recursive: true });
    const vsixPath = join(DIST_PACKAGES, `unfurl-vscode-${version}.vsix`);
    rmSync(vsixPath, { force: true });

    execFileSync(
      "/usr/bin/zip",
      ["-q", "-r", vsixPath, "[Content_Types].xml", "extension.vsixmanifest", "extension"],
      { cwd: stageRoot, stdio: "inherit" },
    );

    if (!existsSync(vsixPath)) {
      throw new Error(`Expected VSIX archive at '${vsixPath}'`);
    }

    console.log(
      JSON.stringify({
        ok: true,
        version,
        vsix: relative(REPO_ROOT, vsixPath),
      }),
    );
  } finally {
    rmSync(stageRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
