import type { FrontierNode } from "@unfurl/contracts";

export interface ContainerPadding {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

export interface NodeMetrics {
  readonly width: number;
  readonly height: number;
  readonly headerHeight: number;
}

/**
 * Estimates visual character units where CJK / full-width glyphs count as ~1.85 ASCII chars.
 */
export function measureVisualUnits(text: string): number {
  let units = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    units += code >= 0x2e80 ? 1.85 : 1;
  }
  return units;
}

/**
 * Computes streamlined 2-tier card dimensions (Title + concise summary or technology).
 */
export function measureCardMetrics(node: FrontierNode): NodeMetrics {
  const el = node.element;
  const titleUnits = measureVisualUnits(el.title);
  const rightPad = node.mode === "collapsed" ? 68 : 36;
  const rawWidth = titleUnits * 7.8 + rightPad;
  const width = Math.min(296, Math.max(204, Math.ceil(rawWidth)));

  const hasDesc = Boolean(el.description);
  const hasTech = Boolean(el.technology);

  let height = 58;
  if (hasDesc) {
    height = 92;
  } else if (hasTech) {
    height = 74;
  }

  return {
    width,
    height,
    headerHeight: 0,
  };
}

/**
 * Depth-decaying container padding for airy nested frames without stacked header bloat.
 */
export function getContainerPadding(depth: number): ContainerPadding {
  if (depth <= 0) {
    return { top: 44, right: 26, bottom: 26, left: 26 };
  }
  if (depth === 1) {
    return { top: 38, right: 20, bottom: 20, left: 20 };
  }
  return { top: 34, right: 16, bottom: 16, left: 16 };
}

export function getContainerHeaderHeight(depth: number): number {
  if (depth <= 0) return 32;
  if (depth === 1) return 28;
  return 26;
}

export function formatElkPadding(p: ContainerPadding): string {
  return `[top=${p.top},left=${p.left},bottom=${p.bottom},right=${p.right}]`;
}
