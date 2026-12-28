# Unfurl Engineering Instructions

- **Black-Box LikeC4 Isolation**: `packages/c4-loader` is the **sole** package permitted to import `likec4`. It compiles official `.c4` workspaces/sources into canonical `@unfurl/contracts` `ArchModel` JSON, discarding unsupported views/deployments without maintaining a custom DSL parser. Frontend and core algorithm packages (`contracts`, `projection`, `layout`, `renderer`, `apps/web/src`) must never import `likec4` or `node:*`.
- **Headless-Testable Rendering Kernel**: `packages/renderer/src/core/` operates strictly in resolution-independent world coordinates with zero DOM (`window`, `document`, `HTMLCanvasElement`, `CanvasRenderingContext2D`) or React dependencies, outputting deterministic `DisplayList` frames and `rbush`-backed `SpatialHitMap` structures.
- **Zero-React Per-Frame Rendering**: Canvas pan, zoom, spring physics, polyline morphing, and painting live entirely inside `@unfurl/renderer`. React (`apps/web`) only subscribes to low-frequency UI state via `useSyncExternalStore` for floating HUD overlays (`EdgeUnfurlPopover`, `NodeInspectorHud`, `TopBarHud`, `CommandSearchModal`).
- **AST-Enforced Architecture Boundaries**: `tests/arch.test.ts` parses TypeScript imports across all packages and fails CI if any package violates unidirectional layering.
- **Mental-Map & Focal-Anchor Stability**: Expanding or collapsing a node must seed ELK `semiInteractive` coordinates from prior positions and compensate camera pan so the clicked node's anchor remains stationary in screen space.
- **Trunk-Based GitButler & Immutable Releases**:
  - `main` is the only ongoing development branch (protected by GitHub Repository Rulesets: PR required, linear squash-merge history, green CI).
  - Use GitButler (`but`) for all version-control writes—use focused virtual branches (`feat/*`, `fix/*`, `perf/*`, `refactor/*`, `docs/*`, `test/*`, `chore/*`) and stacked branches (`--above`); never use raw `git` write commands or `gh pr create` for stacked branches.
  - `release/vX.Y.Z` branches and `vX.Y.Z` tags are permanent immutable archives cut strictly from verified `main`. Never delete, force-push, or append commits to published releases.
- **Verification Discipline**: Run `bun run check` (`typecheck`, `test:arch`, `bun test`, `build`, `smoke:cli`, `test:e2e`) before opening or merging a PR.
