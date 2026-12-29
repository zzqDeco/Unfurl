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

Run all gates locally before opening or updating any pull request:

```sh
bun run check:versions
bun run typecheck
bun run test:arch
bun test packages/ tests/arch.test.ts tests/corpus-and-scale.test.ts
bun run build
bun run smoke:cli
bun run test:e2e
```

Or run everything in one command:

```sh
bun run check
```

---

## 3. Standardized PR & Immutable Release SOP (GitButler Workflow)

1. **Trunk-Based Development (`main`)**:
   - `main` is the sole long-lived development branch (no `dev` or `staging` branches).
   - Protected by GitHub Repository Rulesets (`main-protection`, zero bypasses) requiring Pull Requests, linear **squash-only** merge history, and a green **`Verify Workspace & E2E`** CI status check.
2. **Self-Contained Branches & Stacked PRs (GitButler Mandatory)**:
   - Every virtual branch (`feat/*`, `fix/*`, `perf/*`, `refactor/*`, `test/*`, `docs/*`, `chore/*`, `ci/*`) MUST independently pass `bun run check` before opening a PR—even when stacked with `--above`—so every PR in a stack can pass CI and squash-merge bottom-up without breaking `main`.
   - Create focused branches with `but commit -b <type>/<topic> -m "<type>(<scope>): <subject>" <ids...>`.
   - Stack dependent milestones with `but commit --above <parent-branch> -b <child-branch> -m "<msg>" <ids...>` (or `but branch new <child> --above <parent>`).
   - Open single or stacked PRs exclusively with `but pr new <branch> -m $'<type>(<scope>): <subject>\n\n<summary>'` (never `gh pr create` on stacked branches, and avoid `-t` on multi-commit branches so PR titles stay Conventional Commit compliant).
3. **Conventional Commit PR Titles & Commits (CI-Enforced)**:
   - Format: `<type>(<scope>): <subject>` (enforced automatically by `.github/workflows/ci.yml` on every PR open/edit/sync because squash-merge makes the PR title the permanent `main` commit message).
   - Types: `feat`, `fix`, `perf`, `refactor`, `test`, `docs`, `chore`, `ci`
   - Scopes: `contracts`, `c4-loader`, `projection`, `layout`, `renderer`, `studio`, `web`, `cli`, `corpus`, `arch`, `release`, `repo`
4. **Bottom-Up Squash Merge & Stack Sync**:
   - Wait for `Verify Workspace & E2E` to pass (`gh pr checks <num> --watch`).
   - Merge bottom-up via `bun run pr:merge <num>` (validates Conventional Commit PR title + green CI and submits GitHub's `/merge-async` squash-merge REST API, which works uniformly for both single PRs and GitButler native GitHub stacked PRs where synchronous `gh pr merge` is rejected by GitHub).
   - Immediately sync locally with `but pull` (drops `[integrated]` branches and rebases remaining stacked branches cleanly onto updated `main`), then run `but push <top-branch>` if upper PRs remain open.
5. **Two-Step Immutable Releases (`release/vMAJOR.MINOR.PATCH`)**:
   - **Step A — Version Bump PR** (skip if `main` already carries the target unreleased version, e.g., initial `0.1.0`):
     ```sh
     bun run release:bump X.Y.Z
     bun run check
     but commit -b chore/release-vX.Y.Z -m "chore(release): bump version to vX.Y.Z" package.json packages/ apps/
     but pr new chore/release-vX.Y.Z -m $'chore(release): bump version to vX.Y.Z\n\nBump all workspace manifests to vX.Y.Z.'
     ```
     Squash-merge once CI is green, run `but pull`, and wait for `main` push CI to pass.
   - **Step B — Cut Immutable Release Branch**:
     ```sh
     bun run release:cut
     ```
     `release:cut` verifies workspace version parity, confirms `main` HEAD matches that exact version and passed `Verify Workspace & E2E`, and cuts `refs/heads/release/vX.Y.Z` directly from `main` via GitHub API. This triggers `.github/workflows/release.yml` to run `bun run check`, package `unfurl-vX.Y.Z-web.tar.gz` + `SHA256SUMS.txt`, create permanent tag `vX.Y.Z`, and publish the GitHub Release.
   - Never delete, force-push, or append commits to published `release/v*` branches or `v*` tags.

---

## 4. License

Licensed under the [Apache License, Version 2.0](LICENSE).
