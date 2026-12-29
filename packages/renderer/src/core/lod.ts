import type { LodTier } from "@unfurl/contracts";

export function resolveLodTier(zoom: number): LodTier {
  if (zoom >= 0.55) return 0;
  if (zoom >= 0.25) return 1;
  return 2;
}
