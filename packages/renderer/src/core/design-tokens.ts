import type {
  DiffRollupCounts,
  DiffStatus,
  TraceRole,
} from "@unfurl/contracts";

export type CanvasThemeMode = "dark" | "light";

export const UNFURL_FONTS = {
  sans: '-apple-system, BlinkMacSystemFont, "Inter", "SF Pro Display", "PingFang SC", "Segoe UI", sans-serif',
  mono: '"JetBrains Mono", "SF Mono", ui-monospace, Menlo, monospace',
  svgSans:
    "-apple-system, BlinkMacSystemFont, 'Inter', 'PingFang SC', 'Segoe UI', sans-serif",
  svgMono: "'JetBrains Mono', ui-monospace, Menlo, monospace",
} as const;

export const UNFURL_RADII = {
  xs: 4,
  sm: 6,
  md: 8,
  lg: 9,
  xl: 10,
} as const;

export const UNFURL_Z_INDEX = {
  topbar: 20,
  hud: 25,
  popover: 30,
  menu: 35,
  banner: 40,
  modal: 50,
} as const;

export const UNFURL_SPRINGS = {
  nodeOmega: 26,
  edgeOmega: 24,
  cameraOmega: 22,
} as const;

export const UNFURL_TRANSITIONS = {
  easeOut: "120ms cubic-bezier(0.2, 0, 0, 1)",
} as const;

export interface SemanticTone {
  readonly fill: string;
  readonly stroke: string;
  readonly accent: string;
  readonly text: string;
  readonly subtext: string;
  readonly containerFill: string;
  readonly containerHeader: string;
}

export interface CanvasPalette {
  readonly mode: CanvasThemeMode;
  readonly background: string;
  readonly gridDot: string;
  readonly edgeStroke: string;
  readonly edgeHighlight: string;
  readonly edgeLabelText: string;
  readonly edgePillBg: string;
  readonly edgePillBorder: string;
  readonly edgePillText: string;
  readonly badgeBg: string;
  readonly badgeBgHover: string;
  readonly badgeText: string;
  readonly selectionRing: string;
  readonly hoverRing: string;
  readonly hudGlass: string;
  readonly hudSurfaceSolid: string;
  readonly hudHover: string;
  readonly hudActive: string;
  readonly hudBorder: string;
  readonly hudBorderStrong: string;
  readonly hudShadow: string;
  readonly hudBackdrop: string;
  readonly textPrimary: string;
  readonly textSecondary: string;
  readonly textMuted: string;
  readonly accentContrast: string;
  readonly traceUpstream: string;
  readonly traceUpstreamBg: string;
  readonly traceUpstreamBorder: string;
  readonly traceDownstream: string;
  readonly traceDownstreamBg: string;
  readonly traceDownstreamBorder: string;
  readonly tracePath: string;
  readonly tracePathBg: string;
  readonly tracePathBorder: string;
  readonly diffAdded: string;
  readonly diffAddedBg: string;
  readonly diffAddedBorder: string;
  readonly diffRemoved: string;
  readonly diffRemovedBg: string;
  readonly diffRemovedBorder: string;
  readonly diffModified: string;
  readonly diffModifiedBg: string;
  readonly diffModifiedBorder: string;
  readonly tones: Readonly<Record<string, SemanticTone>>;
  readonly defaultTone: SemanticTone;
}

function makeDarkTone(accent: string): SemanticTone {
  return {
    fill: "#181A1F",
    stroke: "rgba(255, 255, 255, 0.11)",
    accent,
    text: "#F3F4F6",
    subtext: "#8B93A1",
    containerFill: "rgba(255, 255, 255, 0.022)",
    containerHeader: "transparent",
  };
}

function makeLightTone(accent: string): SemanticTone {
  return {
    fill: "#FFFFFF",
    stroke: "rgba(15, 23, 42, 0.11)",
    accent,
    text: "#141518",
    subtext: "#646B78",
    containerFill: "rgba(15, 23, 42, 0.022)",
    containerHeader: "transparent",
  };
}

const DARK_PALETTE: CanvasPalette = {
  mode: "dark",
  background: "#111214",
  gridDot: "rgba(255, 255, 255, 0.055)",
  edgeStroke: "rgba(148, 163, 184, 0.48)",
  edgeHighlight: "#E2E8F0",
  edgeLabelText: "#9AA2B1",
  edgePillBg: "#1B1E24",
  edgePillBorder: "rgba(255, 255, 255, 0.16)",
  edgePillText: "#E5E7EB",
  badgeBg: "rgba(255, 255, 255, 0.065)",
  badgeBgHover: "rgba(255, 255, 255, 0.13)",
  badgeText: "#B4BCC8",
  selectionRing: "#E2E8F0",
  hoverRing: "rgba(255, 255, 255, 0.30)",
  hudGlass: "rgba(24, 26, 31, 0.86)",
  hudSurfaceSolid: "#181A1F",
  hudHover: "rgba(255, 255, 255, 0.065)",
  hudActive: "rgba(255, 255, 255, 0.11)",
  hudBorder: "rgba(255, 255, 255, 0.095)",
  hudBorderStrong: "rgba(255, 255, 255, 0.22)",
  hudShadow: "0 8px 24px rgba(0, 0, 0, 0.36)",
  hudBackdrop: "rgba(0, 0, 0, 0.46)",
  textPrimary: "#F3F4F6",
  textSecondary: "#B4BCC8",
  textMuted: "#7C8492",
  accentContrast: "#111214",
  traceUpstream: "#38BDF8",
  traceUpstreamBg: "rgba(56, 189, 248, 0.14)",
  traceUpstreamBorder: "rgba(56, 189, 248, 0.28)",
  traceDownstream: "#F59E0B",
  traceDownstreamBg: "rgba(245, 158, 11, 0.14)",
  traceDownstreamBorder: "rgba(245, 158, 11, 0.28)",
  tracePath: "#A78BFA",
  tracePathBg: "rgba(167, 139, 250, 0.14)",
  tracePathBorder: "rgba(167, 139, 250, 0.28)",
  diffAdded: "#34D399",
  diffAddedBg: "rgba(52, 211, 153, 0.14)",
  diffAddedBorder: "rgba(52, 211, 153, 0.28)",
  diffRemoved: "#FB7185",
  diffRemovedBg: "rgba(251, 113, 133, 0.12)",
  diffRemovedBorder: "rgba(251, 113, 133, 0.28)",
  diffModified: "#FBBF24",
  diffModifiedBg: "rgba(251, 191, 36, 0.14)",
  diffModifiedBorder: "rgba(251, 191, 36, 0.28)",
  defaultTone: makeDarkTone("#60A5FA"),
  tones: {
    primary: makeDarkTone("#60A5FA"),
    secondary: makeDarkTone("#2DD4BF"),
    indigo: makeDarkTone("#818CF8"),
    purple: makeDarkTone("#A78BFA"),
    violet: makeDarkTone("#A78BFA"),
    sky: makeDarkTone("#38BDF8"),
    cyan: makeDarkTone("#22D3EE"),
    teal: makeDarkTone("#2DD4BF"),
    blue: makeDarkTone("#60A5FA"),
    amber: makeDarkTone("#F59E0B"),
    orange: makeDarkTone("#FB923C"),
    green: makeDarkTone("#34D399"),
    red: makeDarkTone("#FB7185"),
    pink: makeDarkTone("#F472B6"),
    slate: makeDarkTone("#94A3B8"),
    gray: makeDarkTone("#A1A1AA"),
    muted: makeDarkTone("#6B7280"),
  },
};

const LIGHT_PALETTE: CanvasPalette = {
  mode: "light",
  background: "#F8F8F6",
  gridDot: "rgba(15, 23, 42, 0.075)",
  edgeStroke: "rgba(100, 116, 139, 0.56)",
  edgeHighlight: "#0F172A",
  edgeLabelText: "#5B6370",
  edgePillBg: "#FFFFFF",
  edgePillBorder: "rgba(15, 23, 42, 0.15)",
  edgePillText: "#141518",
  badgeBg: "rgba(15, 23, 42, 0.055)",
  badgeBgHover: "rgba(15, 23, 42, 0.11)",
  badgeText: "#475569",
  selectionRing: "#0F172A",
  hoverRing: "rgba(15, 23, 42, 0.30)",
  hudGlass: "rgba(255, 255, 255, 0.88)",
  hudSurfaceSolid: "#FFFFFF",
  hudHover: "rgba(15, 23, 42, 0.055)",
  hudActive: "rgba(15, 23, 42, 0.095)",
  hudBorder: "rgba(15, 23, 42, 0.095)",
  hudBorderStrong: "rgba(15, 23, 42, 0.22)",
  hudShadow: "0 8px 24px rgba(15, 23, 42, 0.08)",
  hudBackdrop: "rgba(15, 23, 42, 0.22)",
  textPrimary: "#141518",
  textSecondary: "#475569",
  textMuted: "#717986",
  accentContrast: "#FFFFFF",
  traceUpstream: "#0284C7",
  traceUpstreamBg: "rgba(2, 132, 199, 0.11)",
  traceUpstreamBorder: "rgba(2, 132, 199, 0.26)",
  traceDownstream: "#D97706",
  traceDownstreamBg: "rgba(217, 119, 6, 0.11)",
  traceDownstreamBorder: "rgba(217, 119, 6, 0.26)",
  tracePath: "#6D28D9",
  tracePathBg: "rgba(109, 40, 217, 0.11)",
  tracePathBorder: "rgba(109, 40, 217, 0.26)",
  diffAdded: "#059669",
  diffAddedBg: "rgba(5, 150, 105, 0.11)",
  diffAddedBorder: "rgba(5, 150, 105, 0.25)",
  diffRemoved: "#E11D48",
  diffRemovedBg: "rgba(225, 29, 72, 0.10)",
  diffRemovedBorder: "rgba(225, 29, 72, 0.25)",
  diffModified: "#B45309",
  diffModifiedBg: "rgba(180, 83, 9, 0.11)",
  diffModifiedBorder: "rgba(180, 83, 9, 0.25)",
  defaultTone: makeLightTone("#2563EB"),
  tones: {
    primary: makeLightTone("#2563EB"),
    secondary: makeLightTone("#0D9488"),
    indigo: makeLightTone("#4F46E5"),
    purple: makeLightTone("#7C3AED"),
    violet: makeLightTone("#7C3AED"),
    sky: makeLightTone("#0284C7"),
    cyan: makeLightTone("#0891B2"),
    teal: makeLightTone("#0D9488"),
    blue: makeLightTone("#2563EB"),
    amber: makeLightTone("#D97706"),
    orange: makeLightTone("#EA580C"),
    green: makeLightTone("#059669"),
    red: makeLightTone("#E11D48"),
    pink: makeLightTone("#DB2777"),
    slate: makeLightTone("#475569"),
    gray: makeLightTone("#52525B"),
    muted: makeLightTone("#71717A"),
  },
};

const VALID_HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

export function getCanvasPalette(mode: CanvasThemeMode): CanvasPalette {
  return mode === "light" ? LIGHT_PALETTE : DARK_PALETTE;
}

/**
 * Resolves a named LikeC4 color token or valid custom `#RGB` / `#RRGGBB` hex accent
 * into a theme-appropriate `SemanticTone`.
 */
export function resolveElementTone(
  palette: CanvasPalette,
  colorKey: string,
): SemanticTone {
  const direct = palette.tones[colorKey];
  if (direct) return direct;
  const lowered = palette.tones[colorKey.toLowerCase()];
  if (lowered) return lowered;
  if (VALID_HEX_COLOR_RE.test(colorKey)) {
    return palette.mode === "light"
      ? makeLightTone(colorKey)
      : makeDarkTone(colorKey);
  }
  return palette.defaultTone;
}

export interface ResolvedSemanticStroke {
  readonly color: string;
  readonly width: number;
  readonly dashed: boolean;
  readonly active: boolean;
}

/**
 * Shared semantic highlight resolver used identically by Canvas 2D and headless SVG rendering.
 */
export function resolveSemanticStroke(
  palette: CanvasPalette,
  fallbackColor: string,
  fallbackWidth = 1,
  traceRole?: TraceRole,
  diffStatus?: DiffStatus,
): ResolvedSemanticStroke {
  if (diffStatus === "added") {
    return { color: palette.diffAdded, width: 1.75, dashed: false, active: true };
  }
  if (diffStatus === "removed") {
    return { color: palette.diffRemoved, width: 1.6, dashed: true, active: true };
  }
  if (diffStatus === "modified") {
    return {
      color: palette.diffModified,
      width: 1.75,
      dashed: false,
      active: true,
    };
  }
  if (traceRole === "upstream") {
    return {
      color: palette.traceUpstream,
      width: 1.8,
      dashed: false,
      active: true,
    };
  }
  if (traceRole === "downstream") {
    return {
      color: palette.traceDownstream,
      width: 1.8,
      dashed: false,
      active: true,
    };
  }
  if (
    traceRole === "origin" ||
    traceRole === "target" ||
    traceRole === "on-path" ||
    traceRole === "bidirectional"
  ) {
    return {
      color: palette.tracePath,
      width: 1.85,
      dashed: false,
      active: true,
    };
  }
  return {
    color: fallbackColor,
    width: fallbackWidth,
    dashed: false,
    active: false,
  };
}

export interface FormattedDiffSummary {
  readonly text: string;
  readonly statusKey: "added" | "removed" | "modified";
  readonly color: string;
}

/**
 * Formats diff status or rolled-up collapsed container counts (`+A ~M -R`) consistently across Canvas 2D and SVG.
 */
export function formatDiffSummaryBadge(
  palette: CanvasPalette,
  status?: DiffStatus,
  counts?: DiffRollupCounts | null,
): FormattedDiffSummary | null {
  if (counts && counts.added + counts.removed + counts.modified > 0) {
    const parts: string[] = [];
    if (counts.added > 0) parts.push(`+${counts.added}`);
    if (counts.modified > 0) parts.push(`~${counts.modified}`);
    if (counts.removed > 0) parts.push(`-${counts.removed}`);
    const statusKey: "added" | "removed" | "modified" =
      counts.added > 0 && counts.removed === 0 && counts.modified === 0
        ? "added"
        : counts.removed > 0 && counts.added === 0 && counts.modified === 0
          ? "removed"
          : "modified";
    const color =
      statusKey === "added"
        ? palette.diffAdded
        : statusKey === "removed"
          ? palette.diffRemoved
          : palette.diffModified;
    return { text: parts.join(" "), statusKey, color };
  }
  if (status === "added") {
    return { text: "+", statusKey: "added", color: palette.diffAdded };
  }
  if (status === "removed") {
    return { text: "−", statusKey: "removed", color: palette.diffRemoved };
  }
  if (status === "modified") {
    return { text: "~", statusKey: "modified", color: palette.diffModified };
  }
  return null;
}

function buildCssVariables(p: CanvasPalette): Readonly<Record<string, string>> {
  return {
    "--uf-font-sans": UNFURL_FONTS.sans,
    "--uf-font-mono": UNFURL_FONTS.mono,
    "--uf-radius-xs": `${UNFURL_RADII.xs}px`,
    "--uf-radius-sm": `${UNFURL_RADII.sm}px`,
    "--uf-radius-md": `${UNFURL_RADII.md}px`,
    "--uf-radius-lg": `${UNFURL_RADII.lg}px`,
    "--uf-radius-xl": `${UNFURL_RADII.xl}px`,
    "--uf-z-topbar": String(UNFURL_Z_INDEX.topbar),
    "--uf-z-hud": String(UNFURL_Z_INDEX.hud),
    "--uf-z-popover": String(UNFURL_Z_INDEX.popover),
    "--uf-z-menu": String(UNFURL_Z_INDEX.menu),
    "--uf-z-banner": String(UNFURL_Z_INDEX.banner),
    "--uf-z-modal": String(UNFURL_Z_INDEX.modal),
    "--uf-ease-out": UNFURL_TRANSITIONS.easeOut,
    "--uf-bg-canvas": p.background,
    "--uf-bg-surface": p.hudSurfaceSolid,
    "--uf-bg-hud-glass": p.hudGlass,
    "--uf-bg-pill": p.edgePillBg,
    "--uf-bg-hover": p.hudHover,
    "--uf-bg-active": p.hudActive,
    "--uf-bg-backdrop": p.hudBackdrop,
    "--uf-border-subtle": p.hudBorder,
    "--uf-border-strong": p.hudBorderStrong,
    "--uf-shadow-hud": p.hudShadow,
    "--uf-text-primary": p.textPrimary,
    "--uf-text-secondary": p.textSecondary,
    "--uf-text-muted": p.textMuted,
    "--uf-accent": p.textPrimary,
    "--uf-accent-contrast": p.accentContrast,
    "--uf-trace-upstream": p.traceUpstream,
    "--uf-trace-upstream-bg": p.traceUpstreamBg,
    "--uf-trace-upstream-border": p.traceUpstreamBorder,
    "--uf-trace-downstream": p.traceDownstream,
    "--uf-trace-downstream-bg": p.traceDownstreamBg,
    "--uf-trace-downstream-border": p.traceDownstreamBorder,
    "--uf-trace-path": p.tracePath,
    "--uf-trace-path-bg": p.tracePathBg,
    "--uf-trace-path-border": p.tracePathBorder,
    "--uf-diff-added": p.diffAdded,
    "--uf-diff-added-bg": p.diffAddedBg,
    "--uf-diff-added-border": p.diffAddedBorder,
    "--uf-diff-modified": p.diffModified,
    "--uf-diff-modified-bg": p.diffModifiedBg,
    "--uf-diff-modified-border": p.diffModifiedBorder,
    "--uf-diff-removed": p.diffRemoved,
    "--uf-diff-removed-bg": p.diffRemovedBg,
    "--uf-diff-removed-border": p.diffRemovedBorder,
  };
}

const DARK_CSS_VARS = buildCssVariables(DARK_PALETTE);
const LIGHT_CSS_VARS = buildCssVariables(LIGHT_PALETTE);

/**
 * Projects the canonical headless palette into `--uf-*` CSS custom properties
 * shared across Web Studio, embedded SDK host overlays, and VS Code Webviews.
 */
export function toCssVariables(
  mode: CanvasThemeMode,
): Readonly<Record<string, string>> {
  return mode === "light" ? LIGHT_CSS_VARS : DARK_CSS_VARS;
}
