# Unfurl

**An interactive in-place compound architecture canvas for LikeC4 models and canonical `ArchModel` JSON, built on an incremental orthogonal layout engine and a custom Canvas 2D renderer.**

[Interactive Demonstration](https://zzqdeco.github.io/Unfurl/) · [中文文档](README_CN.md)

Conventional C4 visualization tools rely on multi-page navigation when inspecting subsystems, severing surrounding architectural context at each level transition. **Unfurl** presents official `.c4` workspaces and canonical `ArchModel` JSON specifications on a single continuous spatial canvas. Hierarchical containers expand (*unfurl*) and collapse (*refurl*) in place with focal-anchor camera compensation, preserving spatial orientation during deep structural exploration, dependency tracing, and architectural comparison.

## Core Capabilities

- **Official LikeC4 Compatibility & Canonical Data Contract**: Compiles standard `.c4` and `.likec4` workspaces through `@unfurl/c4-loader` (maintaining strict black-box isolation around the official `likec4` compiler with source-location metadata), or renders any externally produced canonical `ArchModel` JSON directly.
- **Frontier Cut Projection & Bundled Edge Expansion**: Relationships are declared strictly at atomic granularity. Collapsed containers aggregate inter-system relations (`×N`), and selecting any aggregated edge allows expanding the minimal ancestor paths of both source and target endpoints in a single operation.
- **Incremental Compound Layout & Clean-Subtree Freezing**: Seeds ELK `semiInteractive` layout coordinates from prior geometry and anchors the active container in screen space during transitions. Unmodified expanded subtrees are frozen as fixed-port compound enclosures (`0.000 px` internal drift), while topology-invariant view transitions (such as Spotlight or Blast Radius toggles) reuse prior scene geometry in under 2 ms.
- **Atomic Dependency & Path Analysis**: Computes upstream, downstream, and bidirectional impact sets (`A`) and shortest A → B call chains (`P`) directly over the underlying atomic relation graph—preventing false transitive paths through collapsed containers—and expands only participating ancestors.
- **Structural Architecture Diffing**: Compares two `.c4` workspaces, `ArchModel` JSON snapshots, or Git revisions (`unfurl diff --git`) with dashed placeholders for removed elements, aggregated `+A ~M -R` badges on collapsed containers, change-only filtering (`M`), and sequential change navigation (`N` / `⇧N`).
- **Canvas 2D Rendering Kernel & Deterministic Exports**: Implements interruptible critically damped spring interpolation, arc-length polyline morphing, segment-indexed `rbush` hit-testing, 2D collision-avoiding edge label placement, 3-tier semantic zoom LOD, a bottom-left Canvas 2D minimap overview (`M` / `⇧M`), precision trackpad and multi-touch pinch gestures, headless vector SVG export, 2× Retina PNG export, and self-contained single-file HTML packaging.

## Packages & Distribution

All release artifacts are attached to each [GitHub Release](https://github.com/zzqDeco/Unfurl/releases) with SHA-256 checksums (`SHA256SUMS.txt`):

| Artifact | Scope | Description |
| :--- | :--- | :--- |
| `@zzqdeco/unfurl` | Browser / Headless ESM + TypeScript | Framework-agnostic embeddable canvas SDK (`mountUnfurl`, `UnfurlSession`, projection, incremental layout, and Canvas 2D / SVG renderers). |
| `@zzqdeco/unfurl-c4-loader` | Node.js / Bun ESM + TypeScript | Black-box LikeC4 workspace compiler producing canonical `ArchModel` JSON. |
| `@zzqdeco/unfurl-cli` | Node.js ≥ 20 & Bun CLI | Standalone command-line utility for live preview, vector SVG export, static/single-file HTML builds, and structural diffing. |
| `unfurl-vscode` (`.vsix`) | VS Code / Cursor Extension | Side-by-side `.c4` and `ArchModel` JSON canvas with bidirectional source navigation (`G` and `Unfurl: Reveal Element at Cursor`). |

## Command-Line Interface (`@zzqdeco/unfurl-cli`)

The CLI executes natively under **Node.js ≥ 20** and **Bun** without native addons:

```bash
# Install globally from the GitHub Release archive (compatible with npm, pnpm, yarn, and bun)
npm install -g https://github.com/zzqDeco/Unfurl/releases/download/v0.5.0/zzqdeco-unfurl-cli-0.5.0.tgz

# Start the live preview server for a LikeC4 workspace or canonical ArchModel JSON file
unfurl ./examples/ecommerce-platform --port 4321
unfurl ./arch-model.json --port 4321

# Export deterministic vector SVG or a self-contained single-file HTML document
unfurl export ./examples/ecommerce-platform --out arch.svg --theme light
unfurl build ./examples/ecommerce-platform --single-file --out arch.html

# Compare two workspaces, snapshots, or Git revisions
unfurl diff --git main HEAD examples/ecommerce-platform --port 4321
unfurl diff ./v1 ./v2 --export diff.svg --only-changes
```

To run the workspace directly from source with Bun:

```bash
bun install
bun run dev
```

## Programmatic Embedding (`@zzqdeco/unfurl`) & Editor Extension

Unfurl's projection, layout, and rendering engine is distributed as a framework-agnostic ESM and TypeScript SDK.

```bash
# Install the embeddable SDK from the GitHub Release archive
npm add https://github.com/zzqDeco/Unfurl/releases/download/v0.5.0/zzqdeco-unfurl-0.5.0.tgz

# Install the VS Code / Cursor extension from the GitHub Release .vsix archive
code --install-extension unfurl-vscode-0.5.0.vsix
```

```ts
import { mountUnfurl } from "@zzqdeco/unfurl";

const diagram = mountUnfurl(canvasElement, {
  theme: "dark",
  keyboardScope: "element", // Restricts keyboard listeners to the focused canvas element
  syncUrlHash: false,
});

await diagram.loadModel(archModel); // Compiled via @zzqdeco/unfurl-c4-loader or supplied as ArchModel JSON
await diagram.unfurl("mall");
const svg = diagram.exportSvg({ theme: "light" });
```

### SDK Subpath Exports

- `@zzqdeco/unfurl`: High-level `mountUnfurl` and `UnfurlSession` APIs, Canvas 2D renderer, projection engine, and TypeScript contracts.
- `@zzqdeco/unfurl/core`: Headless, zero-DOM projection, spring physics, polyline geometry, spatial hit-map, and vector SVG renderer.
- `@zzqdeco/unfurl/layout`: `CompoundIncrementalLayouter`, compact layout protocol, and focal camera compensation utilities.
- `@zzqdeco/unfurl/worker`: Optional Web Worker entry point for off-main-thread ELK layout execution.

## Input & Keyboard Reference

Unfurl provides full keyboard navigation alongside mouse, precision trackpad, and multi-touch gestures. Press `?` while the canvas is active to display the built-in shortcut reference.

| Input / Shortcut | Operation |
| :--- | :--- |
| **Trackpad Two-Finger Scroll** / **Touch Drag** | Smooth 2D viewport pan |
| **Trackpad Pinch** / **Two-Finger Touch Pinch** / **Mouse Wheel** | Cursor- or midpoint-anchored viewport zoom (`Shift` + Wheel pans horizontally) |
| **`↑` `↓` `←` `→`** (`⇧` for 2× speed) / **`⇧+H/J/K/L`** | Continuous keyboard viewport pan |
| **`Space` + Drag** / **Middle-Button Drag** | Temporary hand-tool pan (suppresses node selection) |
| **`+` / `=`**, **`-`**, **`0`**, **`F`** | Zoom in, zoom out, reset to 100%, fit scene to viewport |
| **`H` `J` `K` `L`** | Directional 2D spatial focus navigation (Left / Down / Up / Right) |
| **`Tab` / `⇧Tab`** | Sequential traversal across visible nodes (or active edges) |
| **`[` / `]`** | Move focus to parent container / enter first child element |
| **`Enter` / `O`** (or Double-Click / Double-Tap) | Expand or collapse selected container (or expand selected bundled edge endpoints) |
| **`⌥+Enter`** (or `Alt` + Double-Click) | Recursively expand subtree (bounded at 50 containers) |
| **`C` / `⇧C`** | Collapse selected container (or enclosing parent) / collapse all containers |
| **`E` / `⇧E`** → **`Enter`** | Cycle incident edges, inspect bundled relations, and expand both endpoints |
| **`A`** / **`P`** / **`S`** | Multi-hop Blast Radius · Atomic Path Trace & Expansion · 1-Hop Spotlight |
| **`M` / `⇧M`** | Toggle minimap overview (during active Diff: `M` toggles Changes Only, `⇧M` toggles minimap) |
| **`N` / `⇧N`** | Diff mode: navigate to next / previous modified element |
| **`X`** / **`G`** | Export vector SVG or 2× PNG · Navigate to source location (in IDE extension) |
| **`⌘Enter` / `⌫`** | Set selected container as root scope / ascend one scope level |
| **`/` / `⌘K` / `Ctrl+K`** | Search elements across all depths (including collapsed descendants) and reveal path |
| **`V`** → **`↑↓` / `1–9` / `↵`** | Open preset views menu and switch views via keyboard |
| **`D` / `T` / `I`** · **`⌘Z` / `⇧⌘Z`** · **`?`** | Toggle layout direction · Theme · Inspector · Undo / Redo · Shortcut reference |

## Verification

Execute the complete workspace verification suite (manifest version parity, TypeScript type-checking across all packages, AST architecture boundary checks, unit and performance benchmarks, production builds, packed Node.js CLI / SDK smoke tests, and Playwright E2E tests):

```bash
bun run check
```

## License

Licensed under the [Apache License 2.0](LICENSE).
