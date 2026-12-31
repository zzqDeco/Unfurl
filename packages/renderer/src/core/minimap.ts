import type { CameraState, Rect } from "@unfurl/contracts";

export const MINIMAP_WIDTH = 184;
export const MINIMAP_HEIGHT = 120;
export const MINIMAP_MARGIN = 14;
export const MINIMAP_PADDING = 10;
export const MINIMAP_MIN_VIEWPORT_W = 520;
export const MINIMAP_MIN_VIEWPORT_H = 340;

export interface MinimapLayout {
  readonly panelRect: Rect;
  readonly contentRect: Rect;
  readonly worldBounds: Rect;
  readonly scale: number;
  readonly offsetX: number;
  readonly offsetY: number;
  readonly viewportRect: Rect;
  readonly clampedViewportRect: Rect;
}

/**
 * Computes deterministic screen-space geometry for the bottom-left Canvas 2D minimap radar.
 * Returns `null` for empty scenes or compact embedded viewports so widgets remain uncluttered.
 */
export function computeMinimapLayout(
  worldBounds: Rect | undefined,
  camera: CameraState,
  viewportWidth: number,
  viewportHeight: number,
): MinimapLayout | null {
  if (
    !worldBounds ||
    worldBounds.width <= 0 ||
    worldBounds.height <= 0 ||
    viewportWidth < MINIMAP_MIN_VIEWPORT_W ||
    viewportHeight < MINIMAP_MIN_VIEWPORT_H
  ) {
    return null;
  }

  const panelRect: Rect = {
    x: MINIMAP_MARGIN,
    y: viewportHeight - MINIMAP_HEIGHT - MINIMAP_MARGIN,
    width: MINIMAP_WIDTH,
    height: MINIMAP_HEIGHT,
  };

  const contentRect: Rect = {
    x: panelRect.x + MINIMAP_PADDING,
    y: panelRect.y + MINIMAP_PADDING,
    width: panelRect.width - MINIMAP_PADDING * 2,
    height: panelRect.height - MINIMAP_PADDING * 2,
  };

  // Pad world bounds slightly so outer cards do not press against the radar frame
  const padX = Math.max(40, worldBounds.width * 0.05);
  const padY = Math.max(40, worldBounds.height * 0.05);
  const paddedBounds: Rect = {
    x: worldBounds.x - padX,
    y: worldBounds.y - padY,
    width: worldBounds.width + padX * 2,
    height: worldBounds.height + padY * 2,
  };

  const scale = Math.min(
    contentRect.width / paddedBounds.width,
    contentRect.height / paddedBounds.height,
  );
  const renderedW = paddedBounds.width * scale;
  const renderedH = paddedBounds.height * scale;
  const offsetX =
    contentRect.x + (contentRect.width - renderedW) * 0.5 - paddedBounds.x * scale;
  const offsetY =
    contentRect.y + (contentRect.height - renderedH) * 0.5 - paddedBounds.y * scale;

  const zoom = Math.max(0.01, camera.zoom);
  const worldVisX = -camera.panX / zoom;
  const worldVisY = -camera.panY / zoom;
  const worldVisW = viewportWidth / zoom;
  const worldVisH = viewportHeight / zoom;

  const viewportRect: Rect = {
    x: offsetX + worldVisX * scale,
    y: offsetY + worldVisY * scale,
    width: worldVisW * scale,
    height: worldVisH * scale,
  };

  const minX = panelRect.x + 2;
  const minY = panelRect.y + 2;
  const maxX = panelRect.x + panelRect.width - 2;
  const maxY = panelRect.y + panelRect.height - 2;

  const cLeft = Math.min(maxX - 6, Math.max(minX, viewportRect.x));
  const cTop = Math.min(maxY - 6, Math.max(minY, viewportRect.y));
  const cRight = Math.max(
    cLeft + 6,
    Math.min(maxX, viewportRect.x + viewportRect.width),
  );
  const cBottom = Math.max(
    cTop + 6,
    Math.min(maxY, viewportRect.y + viewportRect.height),
  );

  return {
    panelRect,
    contentRect,
    worldBounds,
    scale,
    offsetX,
    offsetY,
    viewportRect,
    clampedViewportRect: {
      x: cLeft,
      y: cTop,
      width: cRight - cLeft,
      height: cBottom - cTop,
    },
  };
}

export function projectWorldRectToMinimap(
  layout: MinimapLayout,
  worldRect: Rect,
): Rect {
  return {
    x: layout.offsetX + worldRect.x * layout.scale,
    y: layout.offsetY + worldRect.y * layout.scale,
    width: Math.max(1.5, worldRect.width * layout.scale),
    height: Math.max(1.5, worldRect.height * layout.scale),
  };
}

export function isPointInMinimap(
  layout: MinimapLayout | null,
  screenX: number,
  screenY: number,
): boolean {
  if (!layout) return false;
  const r = layout.panelRect;
  return (
    screenX >= r.x &&
    screenX <= r.x + r.width &&
    screenY >= r.y &&
    screenY <= r.y + r.height
  );
}

/**
 * Maps a click or scrub coordinate inside the minimap panel into a camera state
 * that centers the viewport on the corresponding world location (preserving zoom).
 */
export function minimapPointToCamera(
  layout: MinimapLayout,
  screenX: number,
  screenY: number,
  camera: CameraState,
  viewportWidth: number,
  viewportHeight: number,
): CameraState {
  const worldX = (screenX - layout.offsetX) / layout.scale;
  const worldY = (screenY - layout.offsetY) / layout.scale;
  return {
    panX: viewportWidth * 0.5 - worldX * camera.zoom,
    panY: viewportHeight * 0.5 - worldY * camera.zoom,
    zoom: camera.zoom,
  };
}
