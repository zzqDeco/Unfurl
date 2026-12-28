# Contributing to Unfurl

Before modifying architecture or package contracts, read [`AGENTS.md`](AGENTS.md).

---

## 1. Monorepo Package Boundaries

```text
apps/cli ──► packages/c4-loader ──► packages/contracts (zero external/DOM/Node deps)
                                           ▲
apps/web ──► packages/renderer ────────────┼── packages/layout (contracts + elkjs)
                  │                        │
                  └────────────────────────┴── packages/projection (contracts only)
```

- `packages/contracts`: Canonical `ArchModel`, `Fqn`, `FrontierGraph`, `LayoutScene`, `DisplayList`, and `HitTarget` types. Zero third-party, `node:*`, `bun:*`, or DOM imports.
- `packages/c4-loader`: Anti-corruption compiler adapter wrapping official `likec4` (`LikeC4.fromWorkspace` / `LikeC4.fromSource`) to emit pure `ArchModel` JSON. Sole package allowed to import `likec4`.
- `packages/projection`: `O(V + E)` frontier cut projection, automatic edge roll-up & bundling, Edge-Unfurl / Deep-Reveal expansion solvers, spotlight filtering, and transition lineage diffing.
- `packages/layout`: Compound incremental layout via `elkjs` (`INCLUDE_CHILDREN` + `semiInteractive` coordinate seeding + external port directional bias + depth-decay padding) and focal screen-space anchor pinning.
- `packages/renderer`:
  - `src/core/`: Headless-testable analytical critically-damped springs, 20-point arc-length polyline resampling (`1 ↔ N` edge unzip/zip), 3-tier Semantic Zoom LOD, `DisplayList` builder, and `rbush` `SpatialHitMap`.
  - `src/canvas/`: Thin HiDPI Canvas 2D painter and pointer/viewport controller with idle sleep/wake loop.
- `apps/web`: Vite 6 + React 19 interactive studio with floating HUD overlays, URL hash sync, and Vite dev-mode `.c4` live watcher.
- `apps/cli`: `unfurl [dir] [--port 4321] [--check]` local `.c4` live viewer and CI validator.

---

## 2. Local Verification Matrix

Run all gates locally before opening a pull request:

```sh
bun run typecheck
bun run test:arch
bun test packages/ tests/arch.test.ts
bun run build
bun run smoke:cli
bun run test:e2e
```

Or run everything in one command:

```sh
bun run check
```

---

## 3. Branching, Pull Requests & Immutable Releases (GitButler Workflow)

1. **Trunk-Based Development (`main`)**:
   - `main` is the sole long-lived development branch (no `dev` or `staging` branches).
   - Protected by GitHub Repository Rulesets requiring Pull Requests, linear squash-merge history, and green `Verify Workspace & E2E` CI status checks.
2. **GitButler Native Branches & Stacks**:
   - Create focused branches with `but commit -b <type>/<topic> -m "<type>(<scope>): <subject>" <ids...>`.
   - Stack dependent milestones with `but branch new <child> --above <parent>`.
   - Publish single PRs or entire stacks with `but pr new <branch>` / `but pr new <top-branch> -t` (never `gh pr create` on stacked branches).
   - Sync after squash-merge with `but pull`.
3. **Conventional Commits**:
   - Format: `<type>(<scope>): <subject>`
   - Types: `feat`, `fix`, `perf`, `refactor`, `test`, `docs`, `chore`, `ci`
   - Scopes: `contracts`, `c4-loader`, `projection`, `layout`, `renderer`, `web`, `cli`, `arch`, `release`, `repo`
4. **Immutable Releases (`release/vMAJOR.MINOR.PATCH`)**:
   - Bump `version` in `package.json` via a normal PR to `main`.
   - Cut a permanent `release/vMAJOR.MINOR.PATCH` branch targeting that exact verified `main` SHA.
   - Pushing `release/v*` triggers `.github/workflows/release.yml`, which validates immutability, exact `main` parity, version match, runs `bun run check`, packages release artifacts + SHA-256 checksums, creates permanent tag `vMAJOR.MINOR.PATCH`, and publishes the GitHub Release.
   - Never delete, force-push, or append commits to published `release/v*` branches or `v*` tags.

---

## 4. License

Licensed under the [Apache License, Version 2.0](LICENSE).
