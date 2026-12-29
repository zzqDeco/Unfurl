## Summary

<!-- Explain what changed, why it changed, and any key engineering trade-offs. -->
<!-- If part of a GitButler stack (`but pr new`), mention the base PR/branch order. -->

## Architectural Invariants

- [ ] **Black-Box LikeC4 Isolation**: Only `packages/c4-loader` imports `likec4`; core/web packages remain free of `likec4` and `node:*`.
- [ ] **Headless Rendering Kernel**: `packages/renderer/src/core/` remains 100% free of DOM (`window`, `document`, Canvas) and React imports.
- [ ] **Zero-React Per-Frame Rendering**: Pan, zoom, springs, polyline morphing, and painting live inside `@unfurl/renderer`.
- [ ] **Mental-Map & Focal-Anchor Stability**: Unfurl/refurl preserves ELK `semiInteractive` seeding and screen-space focal anchor pinning.
- [ ] **Self-Contained Branch CI**: This branch passes `bun run check` independently (including when stacked via `--above`).

## Verification

- [ ] `bun run check:versions`
- [ ] `bun run typecheck`
- [ ] `bun run test:arch`
- [ ] `bun test packages/ tests/arch.test.ts tests/corpus-and-scale.test.ts`
- [ ] `bun run build`
- [ ] `bun run smoke:cli`
- [ ] `bun run test:e2e`
