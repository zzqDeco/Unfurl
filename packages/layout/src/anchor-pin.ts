import type {
  CameraState,
  FocalAnchorKind,
  FocalAnchorRequest,
  LayoutScene,
  Point,
  Rect,
} from "@unfurl/contracts";

export interface ViewportSize {
  readonly width: number;
  readonly height: number;
}

export interface FocalCompensationResult {
  readonly camera: CameraState;
  readonly exactPinnedCamera: CameraState;
}

function getAnchorPoint(rect: Rect, kind: FocalAnchorKind): Point {
  if (kind === "top-left") {
    return { x: rect.x, y: rect.y };
  }
  return {
    x: rect.x + rect.width / 2,
    y: rect.y + rect.height / 2,
  };
}

/**
 * Computes camera pan compensation so the focal node stays pinned at the exact same
 * screen pixel during unfurl/refurl, optionally nudging minimally if the expanded
 * container spills beyond viewport margins.
 */
export function computeFocalCameraCompensation(
  prevScene: LayoutScene | null,
  nextScene: LayoutScene,
  currentCamera: CameraState,
  viewport: ViewportSize,
  request: FocalAnchorRequest | null,
  options: { readonly margin?: number; readonly clampToViewport?: boolean } = {},
): FocalCompensationResult {
  if (!prevScene || !request) {
    return { camera: currentCamera, exactPinnedCamera: currentCamera };
  }

  const prevNode = prevScene.nodes[request.focalNodeId];
  const nextNode = nextScene.nodes[request.focalNodeId];
  if (!prevNode || !nextNode) {
    return { camera: currentCamera, exactPinnedCamera: currentCamera };
  }

  const prevAnchor = getAnchorPoint(prevNode.worldRect, request.anchorKind);
  const nextAnchor = getAnchorPoint(nextNode.worldRect, request.anchorKind);

  const prevScreenX = prevAnchor.x * currentCamera.zoom + currentCamera.panX;
  const prevScreenY = prevAnchor.y * currentCamera.zoom + currentCamera.panY;

  const pinnedPanX = prevScreenX - nextAnchor.x * currentCamera.zoom;
  const pinnedPanY = prevScreenY - nextAnchor.y * currentCamera.zoom;

  const exactPinnedCamera: CameraState = {
    panX: pinnedPanX,
    panY: pinnedPanY,
    zoom: currentCamera.zoom,
  };

  const clampToViewport = options.clampToViewport ?? true;
  if (!clampToViewport || viewport.width <= 0 || viewport.height <= 0) {
    return { camera: exactPinnedCamera, exactPinnedCamera };
  }

  const margin = options.margin ?? 48;
  let panX = pinnedPanX;
  let panY = pinnedPanY;
  const z = currentCamera.zoom;

  const rect = nextNode.worldRect;
  const screenLeft = rect.x * z + panX;
  const screenTop = rect.y * z + panY;
  const screenRight = (rect.x + rect.width) * z + panX;
  const screenBottom = (rect.y + rect.height) * z + panY;

  const availW = viewport.width - margin * 2;
  const availH = viewport.height - margin * 2;

  if (rect.width * z <= availW) {
    if (screenLeft < margin) {
      panX += margin - screenLeft;
    } else if (screenRight > viewport.width - margin) {
      panX -= screenRight - (viewport.width - margin);
    }
  }

  if (rect.height * z <= availH) {
    if (screenTop < margin) {
      panY += margin - screenTop;
    } else if (screenBottom > viewport.height - margin) {
      panY -= screenBottom - (viewport.height - margin);
    }
  }

  return {
    camera: { panX, panY, zoom: z },
    exactPinnedCamera,
  };
}

/**
 * Computes a clean centered fit-to-bounds camera state for an entire LayoutScene.
 */
export function computeFitCamera(
  bounds: Rect,
  viewport: ViewportSize,
  padding = 64,
): CameraState {
  if (
    bounds.width <= 0 ||
    bounds.height <= 0 ||
    viewport.width <= 0 ||
    viewport.height <= 0
  ) {
    return { panX: padding, panY: padding, zoom: 1 };
  }

  const availW = Math.max(120, viewport.width - padding * 2);
  const availH = Math.max(120, viewport.height - padding * 2);
  const zoom = Math.min(1.15, Math.max(0.18, Math.min(availW / bounds.width, availH / bounds.height)));
  const panX = (viewport.width - bounds.width * zoom) / 2 - bounds.x * zoom;
  const panY = (viewport.height - bounds.height * zoom) / 2 - bounds.y * zoom;

  return { panX, panY, zoom };
}
