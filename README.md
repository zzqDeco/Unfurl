# Unfurl

**In-place unfurling software architecture canvas powered by LikeC4 models and a custom 120fps Canvas 2D morphing renderer.**

[中文文档](README_CN.md)

Instead of jumping between disconnected static C4 pages when drilling into a subsystem, **Unfurl** renders your `.c4` architecture as a single continuous spatial canvas where any container can be expanded (`unfurl`) and collapsed (`refurl`) **in place** while preserving your mental map and automatically rolling up or splitting cross-system relationships.

## Key Capabilities

- **Zero-DSL-Fork LikeC4 Compatibility**: Compiles standard `.c4` workspaces via the official `likec4` engine inside an isolated adapter (`@unfurl/c4-loader`)—existing LikeC4 projects work out of the box.
- **Frontier Cut Projection & Automatic Edge Roll-Up**: Declare relationships only at the finest granularity; collapsed parents automatically aggregate cross-system edges (`×N`) and split them cleanly as you unfurl deeper.
- **Edge Unfurl ("Unfurl Endpoints")**: Click any bundled edge between two high-level systems to inspect underlying leaf calls and unfurl the exact minimal ancestor paths of both caller and callee in one click.
- **Mental-Map-Preserving Compound Layout**: Uses `elkjs` (`INCLUDE_CHILDREN` + `semiInteractive` prior coordinate seeding) with focal screen-space anchor pinning so expanding a box never jumps out from under your cursor.
- **Custom 120fps Canvas 2D Morph Engine**: Analytical critically-damped springs (interruptible mid-flight), 20-point arc-length polyline resampling for smooth `1 ↔ N` edge unzip/zip animations, `rbush` spatial indexing, and 3-tier Semantic Zoom LOD.
- **Deep Search (`Cmd+K`) & URL State Sharing**: Jump to any deeply folded L4 component—Unfurl automatically expands its ancestor chain in place and syncs state to `#exp=...` for instant link sharing.

## Quick Start

```bash
bun install

# Start interactive studio against the built-in 4-level e-commerce .c4 example
bun run dev

# Or launch the CLI live viewer against any local LikeC4 workspace directory
bun run build
bun run unfurl ./examples/ecommerce-platform --port 4321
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
| **`⌘Enter` / `⌫`** | Focus selected container as root scope / exit scope one level up |
| **`/` / `⌘K` / `Ctrl+K`** | Fuzzy search any element (including folded leaves) & auto-unfurl path |
| **`V`** → **`↑↓` / `1–9` / `↵`** | Open preset Views menu and switch views via keyboard |
| **`S` / `D` / `T` / `I`** | Toggle 1-Hop Spotlight · Layout Direction · Theme · Inspector |
| **`⌘Z` / `⇧⌘Z`** · **`?`** · **`Esc`** | Undo / Redo · Shortcut cheatsheet · Dismiss / Clear |

## Verification

```bash
bun run check
```

## License

[Apache-2.0](LICENSE)
