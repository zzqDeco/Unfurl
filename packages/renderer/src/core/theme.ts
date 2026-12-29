export type CanvasThemeMode = "dark" | "light";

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
  readonly traceUpstream: string;
  readonly traceDownstream: string;
  readonly tracePath: string;
  readonly diffAdded: string;
  readonly diffRemoved: string;
  readonly diffModified: string;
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
  traceUpstream: "#38BDF8",
  traceDownstream: "#F59E0B",
  tracePath: "#A78BFA",
  diffAdded: "#34D399",
  diffRemoved: "#FB7185",
  diffModified: "#FBBF24",
  defaultTone: makeDarkTone("#60A5FA"),
  tones: {
    primary: makeDarkTone("#60A5FA"),
    secondary: makeDarkTone("#2DD4BF"),
    indigo: makeDarkTone("#818CF8"),
    sky: makeDarkTone("#38BDF8"),
    blue: makeDarkTone("#60A5FA"),
    amber: makeDarkTone("#F59E0B"),
    green: makeDarkTone("#34D399"),
    red: makeDarkTone("#FB7185"),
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
  traceUpstream: "#0284C7",
  traceDownstream: "#D97706",
  tracePath: "#6D28D9",
  diffAdded: "#059669",
  diffRemoved: "#E11D48",
  diffModified: "#D97706",
  defaultTone: makeLightTone("#2563EB"),
  tones: {
    primary: makeLightTone("#2563EB"),
    secondary: makeLightTone("#0D9488"),
    indigo: makeLightTone("#4F46E5"),
    sky: makeLightTone("#0284C7"),
    blue: makeLightTone("#2563EB"),
    amber: makeLightTone("#D97706"),
    green: makeLightTone("#059669"),
    red: makeLightTone("#E11D48"),
    slate: makeLightTone("#475569"),
    gray: makeLightTone("#52525B"),
    muted: makeLightTone("#71717A"),
  },
};

export function getCanvasPalette(mode: CanvasThemeMode): CanvasPalette {
  return mode === "light" ? LIGHT_PALETTE : DARK_PALETTE;
}
