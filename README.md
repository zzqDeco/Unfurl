# Unfurl

**In-place unfurling software architecture canvas powered by official LikeC4 models and a custom 120fps Canvas 2D morphing renderer.**

**[Live Interactive Demo →](https://zzqdeco.github.io/Unfurl/)** · [中文文档](README_CN.md)

Instead of jumping between disconnected static C4 pages when drilling into a subsystem, **Unfurl** renders any official `.c4` workspace or canonical `ArchModel` JSON as a single continuous spatial canvas where any container can be expanded (`unfurl`) and collapsed (`refurl`) **in place** while preserving your mental map, tracing real multi-hop call chains, and comparing architecture snapshots visually.

## Key Capabilities

- **Zero-DSL-Fork LikeC4 + Canonical `ArchModel` JSON**: Compiles official `.c4` / `.likec4` workspaces via `@unfurl/c4-loader` (black-box `likec4` isolation) with exact `sourceLocation` pointers, or consumes any canonical `ArchModel` JSON directly.
- **Clean-Subtree Layout Freezing & Zero-React Canvas 2D Minimap (`M`)**: Unchanged expanded containers freeze as fixed-port boxes in ELK (`0.000px` internal drift, up to 1.4–2.3× faster incremental unfurls), Spotlight/Blast toggles reuse full-scene geometry in `< 2ms`, and the bottom-left glass radar (`M` / `⇧M`) supports 120fps click-and-drag teleportation.
- **Frontier Cut Projection & Edge Unfurl**: Declare relationships only at leaf granularity; collapsed containers roll up cross-system edges (`×N`), and clicking any bundled edge lets you unfurl both caller and callee minimal ancestor paths in one step.
- **Atomic Blast Radius (`A`) & Path Unfurl (`P`)**: Run exact atomic-graph multi-hop upstream/downstream impact analysis (rejecting false transitive paths through collapsed containers) or trace A ⇝ B call chains and auto-unfurl only the true participating path.
- **Visual Architecture Diff (`unfurl diff`)**: Compare two `.c4` / `ArchModel` JSON snapshots or Git refs (`unfurl diff --git main HEAD`) with ghost dashed removed nodes/edges, collapsed container `+A ~M -R` roll-up badges, `Only Changes` dimming (`M`), and `N`/`⇧N` change navigation.
- **Node.js Native CLI (`@zzqdeco/unfurl-cli`), Vector SVG & Offline Single-File HTML**: Run `unfurl` natively on **Node.js ≥ 20** (`npm`/`pnpm`/`yarn`/`npx`) or Bun with zero native addons—export deterministic crisp vector SVG (`unfurl export`), 2× Retina PNG (`X`), or 100% self-contained offline `.html` bundles (`unfurl build --single-file`).
- **Bidirectional VS Code / Cursor Extension (`.vsix`)**: Open live `.c4` / `ArchModel` JSON architecture canvases alongside code, press `G` to jump from any node/edge to its exact `.c4` line, or invoke `Unfurl: Reveal Element at Cursor` from the editor.
- **Custom 120fps Canvas 2D Morph Engine**: Interruptible critically-damped springs, 20-point arc-length polyline unzip/zip animations, segment-indexed `rbush` spatial indexing, precision trackpad/multi-touch pinch gestures, zero-`shadowBlur` rendering, and 3-tier Semantic Zoom LOD.

## Quick Start (Standalone CLI on Node.js or Bun)

```bash
# Install the Node.js-native CLI globally (works with npm / pnpm / yarn / bun):
npm install -g https://github.com/zzqDeco/Unfurl/releases/download/v0.5.0/zzqdeco-unfurl-cli-0.5.0.tgz

# Launch live interactive studio against a LikeC4 (.c4) workspace or ArchModel JSON:
unfurl ./examples/ecommerce-platform --port 4321
unfurl ./arch-model.json --port 4321

# Export crisp headless Vector SVG or a 100% offline single-file HTML bundle
unfurl export ./examples/ecommerce-platform --out arch.svg --theme light
unfurl build ./examples/ecommerce-platform --single-file --out arch.html

# Visual Architecture Diff across local folders/snapshots or Git refs
unfurl diff --git main HEAD examples/ecommerce-platform --port 4321
unfurl diff ./v1 ./v2 --export diff.svg --only-changes
```

Or run directly from this monorepo with Bun:

```bash
bun install
bun run dev
```

## Embed as a Library (`@zzqdeco/unfurl`) & VS Code Extension

Unfurl's rendering, projection, and incremental layout engine is packaged as a framework-agnostic ESM + TypeScript SDK, alongside the standalone Node.js CLI and installable `.vsix` extension attached to every GitHub Release:

```bash
# Install the embeddable Canvas SDK (works with npm / pnpm / yarn / bun):
npm add https://github.com/zzqDeco/Unfurl/releases/download/v0.5.0/zzqdeco-unfurl-0.5.0.tgz

# Install the VS Code / Cursor extension from a GitHub Release .vsix:
code --install-extension unfurl-vscode-0.5.0.vsix
```

```ts
import { mountUnfurl } from "@zzqdeco/unfurl";

const diagram = mountUnfurl(canvasElement, {
  theme: "dark",
  keyboardScope: "element", // scoped to focused canvas; never hijacks host page shortcuts
  syncUrlHash: false,
});

await diagram.loadModel(archModel); // compiled by @zzqdeco/unfurl-c4-loader or any ArchModel JSON
await diagram.unfurl("mall");
const svg = diagram.exportSvg({ theme: "light" });
```

## Controls & Pure-Keyboard Workflow

Unfurl supports a 100% mouse-free keyboard workflow alongside pointer gestures. Press `?` inside the canvas at any time to open the shortcut cheatsheet.

| Gesture / Shortcut | Action |
| :--- | :--- |
| **`↑` `↓` `←` `→`** (`⇧` for 2×) / **`⇧+H/J/K/L`** | Smooth 120fps canvas pan |
| **`Space` + Drag** / **Middle-Click Drag** | Temporary Hand Tool pan (ignores node clicks) |
| **`+` / `=`**, **`-`**, **`0`**, **`F`** | Zoom in, zoom out, reset 100%, fit to screen |
| **`H` `J` `K` `L`** | 2D spatial focus navigation (Left / Down / Up / Right) |
| **`Tab` / `⇧Tab`** | Cycle visible nodes (or active edges) sequentially |
| **`[` / `]`** | Climb focus to parent container / step into first child |
| **`Enter` / `O`** (or Double-Click) | Unfurl / refurl selected node (or unfurl selected edge endpoints) |
| **`⌥+Enter`** (or `Alt` + Double-Click) | Recursively unfurl subtree (guarded at 50 nodes) |
| **`C` / `⇧C`** | Collapse selected container (or parent) / collapse all |
| **`E` / `⇧E`** → **`Enter`** | Cycle incident edges, preview Edge-Unfurl popover, and unfurl both endpoints |
| **`A`** / **`P`** / **`S`** | Multi-hop Blast Radius · Atomic Path Trace & Unfurl · 1-Hop Spotlight |
| **`M` / `⇧M`** | Toggle Canvas 2D Minimap radar (when Diff active: `M` toggles Only Changes, `⇧M` toggles Minimap) |
| **`N` / `⇧N`** | Diff: Jump to Next / Previous change |
| **`X`** / **`G`** | Export Vector SVG / 2× PNG · Jump to Source (in IDE / VS Code) |
| **`⌘Enter` / `⌫`** | Focus selected container as root scope / exit scope one level up |
| **`/` / `⌘K` / `Ctrl+K`** | Fuzzy search any element (including folded leaves) & auto-unfurl path |
| **`V`** → **`↑↓` / `1–9` / `↵`** | Open preset Views menu and switch views via keyboard |
| **`D` / `T` / `I`** · **`⌘Z` / `⇧⌘Z`** · **`?`** | Direction · Theme · Inspector · Undo / Redo · Shortcuts |

## Verification

```bash
bun run check
```

## License

[Apache-2.0](LICENSE)
