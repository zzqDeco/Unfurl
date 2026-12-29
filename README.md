# Unfurl

**In-place unfurling software architecture canvas powered by LikeC4 models, zero-handwriting code/infra extractors, and a custom 120fps Canvas 2D morphing renderer.**

**[Live Interactive Demo →](https://zzqdeco.github.io/Unfurl/)** · [中文文档](README_CN.md)

Instead of jumping between disconnected static C4 pages when drilling into a subsystem, **Unfurl** renders your `.c4`, TypeScript monorepo, Docker Compose, or Kubernetes architecture as a single continuous spatial canvas where any container can be expanded (`unfurl`) and collapsed (`refurl`) **in place** while preserving your mental map, tracing real multi-hop call chains, and comparing architecture diffs visually.

## Key Capabilities

- **Zero-DSL-Fork LikeC4 + Zero-Handwriting Extractors**: Compiles official `.c4` workspaces via `@unfurl/c4-loader`, OR automatically extracts live C4 architectures from **TypeScript/JavaScript monorepos** (`--from ts`) and **Docker Compose / Kubernetes manifests** (`--from infra`) with exact file/line `sourceLocation` pointers.
- **Frontier Cut Projection & Edge Unfurl**: Declare relationships only at leaf granularity; collapsed containers roll up cross-system edges (`×N`), and clicking any bundled edge lets you unfurl both caller and callee minimal ancestor paths in one step.
- **Atomic Blast Radius (`A`) & Path Unfurl (`P`)**: Run exact atomic-graph multi-hop upstream/downstream impact analysis (rejecting false transitive paths through collapsed containers) or trace A ⇝ B call chains and auto-unfurl only the true participating path.
- **Visual Architecture Diff (`unfurl diff`)**: Compare two snapshots or Git commits (`unfurl diff --git main HEAD`) with ghost dashed removed nodes/edges, collapsed container `+A ~M -R` roll-up badges, `Only Changes` dimming (`M`), and `N`/`⇧N` change navigation.
- **Headless Vector SVG, 2× PNG & Offline Single-File HTML Export**: Export deterministic crisp vector SVG or 2× Retina PNG directly in the studio (`X`) or CI (`unfurl export`), or build a 100% self-contained offline `.html` deliverable (`unfurl build --single-file`).
- **Bidirectional VS Code / Cursor Extension (`.vsix`)**: Open live architecture canvases alongside code, press `G` to jump from any node/edge to its exact source line, or invoke `Unfurl: Reveal Element at Cursor` from the editor.
- **Custom 120fps Canvas 2D Morph Engine**: Interruptible critically-damped springs, 20-point arc-length polyline unzip/zip animations, `rbush` spatial indexing, and 3-tier Semantic Zoom LOD.

## Quick Start (Standalone Studio & CLI)

```bash
bun install

# Start interactive studio against the built-in 4-level e-commerce .c4 example
bun run dev

# Launch CLI live viewer against a .c4 workspace, TS monorepo, or Docker Compose / K8s folder
bun run build
bun run unfurl ./examples/ecommerce-platform --port 4321
bun run unfurl . --from ts --port 4321

# Export crisp headless Vector SVG or a 100% offline single-file HTML bundle
bun run unfurl export ./examples/ecommerce-platform --out arch.svg --theme light
bun run unfurl build ./examples/ecommerce-platform --single-file --out arch.html

# Visual Architecture Diff across local folders or Git refs
bun run unfurl diff --git main HEAD examples/ecommerce-platform --port 4321
bun run unfurl diff ./v1 ./v2 --export diff.svg --only-changes
```

## Embed as a Library (`@zzqdeco/unfurl`) & VS Code Extension

Unfurl's rendering, projection, and incremental layout engine is packaged as a framework-agnostic ESM + TypeScript SDK, alongside an installable `.vsix` extension attached to every GitHub Release:

```bash
# Install directly from a GitHub Release tarball (works with npm / pnpm / yarn / bun):
bun add https://github.com/zzqDeco/Unfurl/releases/download/v0.3.0/zzqdeco-unfurl-0.3.0.tgz

# Install the VS Code / Cursor extension from a GitHub Release .vsix:
code --install-extension unfurl-vscode-0.3.0.vsix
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
| **`M`** / **`N` / `⇧N`** | Diff: Toggle Only Changes · Jump to Next / Previous change |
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
