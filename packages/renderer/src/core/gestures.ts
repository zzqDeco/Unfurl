import type { CameraState, Point } from "@unfurl/contracts";

export interface WheelGestureSample {
  readonly deltaX: number;
  readonly deltaY: number;
  /** 0 = DOM_DELTA_PIXEL, 1 = DOM_DELTA_LINE, 2 = DOM_DELTA_PAGE */
  readonly deltaMode: number;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
  readonly timestampMs: number;
}

export interface WheelGestureTracker {
  lastTrackpadPanMs: number;
}

export type WheelGestureDecision =
  | { readonly kind: "zoom"; readonly factor: number }
  | { readonly kind: "pan"; readonly dx: number; readonly dy: number };

const TRACKPAD_PAN_LOCK_WINDOW_MS = 180;
const DISCRETE_PIXEL_WHEEL_THRESHOLD = 48;
const PINCH_ZOOM_SENSITIVITY = 0.0085;
const MODIFIER_WHEEL_ZOOM_SENSITIVITY = 0.0024;
const DISCRETE_WHEEL_ZOOM_SENSITIVITY = 0.0022;

export function createWheelGestureTracker(): WheelGestureTracker {
  return { lastTrackpadPanMs: Number.NEGATIVE_INFINITY };
}

/**
 * Classifies a wheel/trackpad event into either cursor-centered zoom or 2D pan:
 * - Trackpad pinch (`ctrlKey` with small pixel deltas) & `Ctrl`/`Meta`+wheel -> zoom
 * - Precision trackpad two-finger scroll (including pure-vertical `deltaX === 0` bursts) -> smooth pan
 * - Cold discrete physical mouse wheel notches (`deltaMode !== 0` or integer `|deltaY| >= 48`) -> zoom
 * - `Shift` + vertical wheel -> horizontal pan
 */
export function classifyWheelGesture(
  sample: WheelGestureSample,
  tracker: WheelGestureTracker,
): WheelGestureDecision {
  const stepPx =
    sample.deltaMode === 1 ? 32 : sample.deltaMode === 2 ? 320 : 1;

  // 1. Trackpad pinch (synthesized ctrlKey + pixel deltaY) or Ctrl/Meta + wheel -> zoom
  if (sample.ctrlKey || sample.metaKey) {
    const dy = sample.deltaY * stepPx;
    const isTrackpadPinch =
      sample.ctrlKey &&
      !sample.metaKey &&
      sample.deltaMode === 0 &&
      Math.abs(sample.deltaY) < 50;
    const sensitivity = isTrackpadPinch
      ? PINCH_ZOOM_SENSITIVITY
      : MODIFIER_WHEEL_ZOOM_SENSITIVITY;
    return {
      kind: "zoom",
      factor: Math.exp(-dy * sensitivity),
    };
  }

  // 2. Classic line/page discrete mouse wheel (e.g., Firefox / Windows drivers)
  if (sample.deltaMode !== 0) {
    const dyPx = sample.deltaY * stepPx;
    if (sample.shiftKey && Math.abs(sample.deltaX) === 0) {
      return { kind: "pan", dx: -dyPx, dy: 0 };
    }
    return {
      kind: "zoom",
      factor: Math.exp(-dyPx * DISCRETE_WHEEL_ZOOM_SENSITIVITY),
    };
  }

  // 3. Pixel-mode unmodified wheel: separate precision trackpad pan streams from discrete mouse notches
  const inTrackpadWindow =
    sample.timestampMs - tracker.lastTrackpadPanMs <=
    TRACKPAD_PAN_LOCK_WINDOW_MS;
  const hasHorizontal = Math.abs(sample.deltaX) > 0;
  const hasFractionalDelta =
    !Number.isInteger(sample.deltaY) || !Number.isInteger(sample.deltaX);
  const isSmallPixelStep = Math.abs(sample.deltaY) < DISCRETE_PIXEL_WHEEL_THRESHOLD;

  if (
    inTrackpadWindow ||
    hasHorizontal ||
    hasFractionalDelta ||
    isSmallPixelStep
  ) {
    tracker.lastTrackpadPanMs = sample.timestampMs;
    if (sample.shiftKey && !hasHorizontal) {
      return { kind: "pan", dx: -sample.deltaY, dy: 0 };
    }
    return {
      kind: "pan",
      dx: -sample.deltaX,
      dy: -sample.deltaY,
    };
  }

  // Cold discrete mouse scroll notch (`deltaX === 0`, integer `|deltaY| >= 48`)
  if (sample.shiftKey) {
    return { kind: "pan", dx: -sample.deltaY, dy: 0 };
  }
  return {
    kind: "zoom",
    factor: Math.exp(-sample.deltaY * DISCRETE_WHEEL_ZOOM_SENSITIVITY),
  };
}

/**
 * Computes the updated camera state for a two-finger touch pinch/pan gesture,
 * anchoring the world point under the previous midpoint onto the updated midpoint.
 */
export function computePinchCamera(
  prevA: Point,
  prevB: Point,
  nextA: Point,
  nextB: Point,
  camera: CameraState,
  minZoom: number,
  maxZoom: number,
): CameraState {
  const prevMidX = (prevA.x + prevB.x) * 0.5;
  const prevMidY = (prevA.y + prevB.y) * 0.5;
  const nextMidX = (nextA.x + nextB.x) * 0.5;
  const nextMidY = (nextA.y + nextB.y) * 0.5;

  const prevDist = Math.hypot(prevB.x - prevA.x, prevB.y - prevA.y);
  const nextDist = Math.hypot(nextB.x - nextA.x, nextB.y - nextA.y);

  if (prevDist < 8 || nextDist < 8) {
    return {
      panX: camera.panX + (nextMidX - prevMidX),
      panY: camera.panY + (nextMidY - prevMidY),
      zoom: camera.zoom,
    };
  }

  const nextZoom = Math.min(
    maxZoom,
    Math.max(minZoom, camera.zoom * (nextDist / prevDist)),
  );
  const worldX = (prevMidX - camera.panX) / camera.zoom;
  const worldY = (prevMidY - camera.panY) / camera.zoom;
  return {
    panX: nextMidX - worldX * nextZoom,
    panY: nextMidY - worldY * nextZoom,
    zoom: nextZoom,
  };
}
