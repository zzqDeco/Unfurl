import type {
  CameraState,
  Fqn,
  HitTarget,
  LayoutScene,
  Point,
  Rect,
  TransitionLineage,
} from "@unfurl/contracts";
import { SceneAnimator, type InteractionOverlayState } from "../core/animator.ts";
import {
  classifyWheelGesture,
  computePinchCamera,
  createWheelGestureTracker,
} from "../core/gestures.ts";
import {
  computeMinimapLayout,
  isPointInMinimap,
  minimapPointToCamera,
  type MinimapLayout,
} from "../core/minimap.ts";
import type { SpatialDirection } from "../core/spatial-nav.ts";
import { Canvas2DPainter } from "./painter.ts";
import type { CanvasThemeMode } from "./theme.ts";

export type KeyboardScope = "element" | "window" | "none";

export interface CanvasControllerOptions {
  /**
   * Controls where keyboard pan (`Arrow*`, `Shift+HJKL`) and `Space` hand-tool listeners attach:
   * - `"element"`: attaches to the `<canvas>` element itself (recommended for embedded diagrams).
   * - `"window"`: attaches to `window` (default, suited for full-viewport standalone studio).
   * - `"none"`: disables built-in canvas keyboard listeners.
   */
  readonly keyboardScope?: KeyboardScope;
  /** Toggle bottom-left Canvas 2D minimap radar (defaults to `true`, auto-hides on compact viewports). */
  readonly minimap?: boolean;
}

export interface CanvasControllerCallbacks {
  readonly onSelectNode: (nodeId: Fqn | null) => void;
  readonly onSelectEdge: (edgeId: string | null, anchorScreen: Point | null) => void;
  readonly onUnfurlNode: (nodeId: Fqn, anchorKind: "center" | "top-left") => void;
  readonly onUnfurlSubtree: (nodeId: Fqn) => void;
  readonly onEnterScope: (nodeId: Fqn) => void;
  readonly onHoverChange?: (target: HitTarget | null) => void;
  readonly onCameraChange?: (camera: CameraState) => void;
}

const MIN_ZOOM = 0.08;
const MAX_ZOOM = 2.8;
const PAN_SPEED_PX_PER_SEC = 680;
const PAN_TURBO_SPEED_PX_PER_SEC = 1450;

function isTypingOrModalTarget(
  target: EventTarget | null,
  checkStudioModals: boolean,
): boolean {
  if (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  ) {
    return true;
  }
  if (checkStudioModals && typeof document !== "undefined") {
    if (
      document.querySelector(
        '[data-testid="cmd-k-modal"], [data-testid="views-menu"], [data-testid="shortcut-modal"]',
      )
    ) {
      return true;
    }
  }
  return false;
}

function mapEventToPanDir(e: KeyboardEvent): SpatialDirection | null {
  if (e.metaKey || e.ctrlKey || e.altKey) return null;
  if (e.key === "ArrowLeft") return "LEFT";
  if (e.key === "ArrowRight") return "RIGHT";
  if (e.key === "ArrowUp") return "UP";
  if (e.key === "ArrowDown") return "DOWN";

  // Shift + H/J/K/L pans canvas smoothly from Vim home row
  if (e.shiftKey) {
    if (e.code === "KeyH") return "LEFT";
    if (e.code === "KeyL") return "RIGHT";
    if (e.code === "KeyK") return "UP";
    if (e.code === "KeyJ") return "DOWN";
  }
  return null;
}

function areHitTargetsEqual(
  a: HitTarget | null,
  b: HitTarget | null,
): boolean {
  if (a === b) return true;
  if (!a || !b || a.type !== b.type) return false;
  if (a.type === "edge" && b.type === "edge") {
    return a.edgeId === b.edgeId;
  }
  if (a.type === "node-action" && b.type === "node-action") {
    return a.nodeId === b.nodeId && a.action === b.action;
  }
  if (
    (a.type === "node" && b.type === "node") ||
    (a.type === "container" && b.type === "container")
  ) {
    return a.nodeId === b.nodeId;
  }
  return false;
}

export class UnfurlCanvasController {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly animator = new SceneAnimator();
  private readonly painter = new Canvas2DPainter();
  private readonly callbacks: CanvasControllerCallbacks;
  private readonly keyboardScope: KeyboardScope;

  private rafId: number | null = null;
  private lastTimestamp = 0;
  private viewportWidth = 1;
  private viewportHeight = 1;
  private canvasLeft = 0;
  private canvasTop = 0;
  private dpr = 1;

  private hoveredTarget: HitTarget | null = null;
  private selectedNodeId: Fqn | null = null;
  private selectedEdgeId: string | null = null;

  private isPanning = false;
  private isScrubbingMinimap = false;
  private hoveringMinimap = false;
  private minimapVisible = true;
  private panOverride = false;
  private dragMoved = false;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private readonly wheelTracker = createWheelGestureTracker();
  private readonly activeTouchPointers = new Map<number, Point>();
  private pinchOccurred = false;
  private lastTouchTap: {
    readonly timeMs: number;
    readonly clientX: number;
    readonly clientY: number;
  } | null = null;

  private spaceHeld = false;
  private shiftHeld = false;
  private readonly heldPanDirs = new Set<SpatialDirection>();

  private resizeObserver: ResizeObserver | null = null;

  constructor(
    canvas: HTMLCanvasElement,
    callbacks: CanvasControllerCallbacks,
    options: CanvasControllerOptions = {},
  ) {
    this.canvas = canvas;
    const context = canvas.getContext("2d");
    if (!context) {
      throw new Error("Failed to acquire 2D rendering context for Unfurl canvas");
    }
    this.ctx = context;
    this.callbacks = callbacks;
    this.keyboardScope = options.keyboardScope ?? "window";
    this.minimapVisible = options.minimap ?? true;
    this.painter.setMinimapVisible(this.minimapVisible);

    this.handleResize();
    this.bindEvents();
  }

  setMinimapVisible(visible: boolean): void {
    if (this.minimapVisible === visible) return;
    this.minimapVisible = visible;
    this.painter.setMinimapVisible(visible);
    if (!visible) {
      this.isScrubbingMinimap = false;
      this.hoveringMinimap = false;
      this.updateCursor();
    }
    this.wake();
  }

  isMinimapVisible(): boolean {
    return this.minimapVisible;
  }

  toggleMinimap(): boolean {
    this.setMinimapVisible(!this.minimapVisible);
    return this.minimapVisible;
  }

  private getCurrentMinimapLayout(): MinimapLayout | null {
    if (!this.minimapVisible) return null;
    return computeMinimapLayout(
      this.animator.getWorldBounds(),
      this.animator.getCamera(),
      this.viewportWidth,
      this.viewportHeight,
    );
  }

  getMinimapScreenRect(): Rect | null {
    return this.getCurrentMinimapLayout()?.panelRect ?? null;
  }

  getKeyboardScope(): KeyboardScope {
    return this.keyboardScope;
  }

  getCamera(): CameraState {
    return this.animator.getCamera();
  }

  getViewportSize(): { readonly width: number; readonly height: number } {
    return { width: this.viewportWidth, height: this.viewportHeight };
  }

  setTheme(mode: CanvasThemeMode): void {
    this.painter.setTheme(mode);
    this.wake();
  }

  setSelection(nodeId: Fqn | null, edgeId: string | null): void {
    this.selectedNodeId = nodeId;
    this.selectedEdgeId = edgeId;
    this.wake();
  }

  applyScene(
    nextScene: LayoutScene,
    lineage: TransitionLineage,
    nextCameraTarget?: CameraState,
  ): void {
    this.animator.transitionTo(nextScene, lineage, nextCameraTarget);
    this.wake();
  }

  animateCameraTo(camera: CameraState): void {
    this.animator.animateCameraTo(camera);
    this.wake();
  }

  zoomAtScreenPoint(
    factor: number,
    screenX = this.viewportWidth * 0.5,
    screenY = this.viewportHeight * 0.5,
  ): void {
    const cam = this.animator.getTargetCamera();
    const nextZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, cam.zoom * factor));
    const worldX = (screenX - cam.panX) / cam.zoom;
    const worldY = (screenY - cam.panY) / cam.zoom;
    this.animator.animateCameraTo({
      panX: screenX - worldX * nextZoom,
      panY: screenY - worldY * nextZoom,
      zoom: nextZoom,
    });
    this.wake();
  }

  resetZoom(
    screenX = this.viewportWidth * 0.5,
    screenY = this.viewportHeight * 0.5,
  ): void {
    const cam = this.animator.getTargetCamera();
    const worldX = (screenX - cam.panX) / cam.zoom;
    const worldY = (screenY - cam.panY) / cam.zoom;
    this.animator.animateCameraTo({
      panX: screenX - worldX,
      panY: screenY - worldY,
      zoom: 1,
    });
    this.wake();
  }

  ensureWorldRectVisible(worldRect: Rect, margin = 76): void {
    const cam = this.animator.getTargetCamera();
    const z = cam.zoom;
    let panX = cam.panX;
    let panY = cam.panY;

    const left = worldRect.x * z + panX;
    const right = (worldRect.x + worldRect.width) * z + panX;
    const top = worldRect.y * z + panY;
    const bottom = (worldRect.y + worldRect.height) * z + panY;

    const vw = this.viewportWidth;
    const vh = this.viewportHeight;

    if (right - left > vw - margin * 2) {
      panX = vw * 0.5 - (worldRect.x + worldRect.width * 0.5) * z;
    } else if (left < margin) {
      panX += margin - left;
    } else if (right > vw - margin) {
      panX -= right - (vw - margin);
    }

    if (bottom - top > vh - margin * 2) {
      panY = vh * 0.5 - (worldRect.y + worldRect.height * 0.5) * z;
    } else if (top < margin) {
      panY += margin - top;
    } else if (bottom > vh - margin) {
      panY -= bottom - (vh - margin);
    }

    if (Math.abs(panX - cam.panX) > 0.5 || Math.abs(panY - cam.panY) > 0.5) {
      this.animator.animateCameraTo({ panX, panY, zoom: z });
      this.wake();
    }
  }

  getNodeScreenRect(id: Fqn): Rect | null {
    return this.animator.getNodeScreenRect(id);
  }

  getEdgeScreenMidpoint(edgeId: string): Point | null {
    return this.animator.getEdgeScreenMidpoint(edgeId);
  }

  private getInteractionOverlay(): InteractionOverlayState {
    const hoveredNodeId =
      this.hoveredTarget &&
      (this.hoveredTarget.type === "node" ||
        this.hoveredTarget.type === "container" ||
        this.hoveredTarget.type === "node-action")
        ? this.hoveredTarget.nodeId
        : null;
    const hoveredEdgeId =
      this.hoveredTarget?.type === "edge" ? this.hoveredTarget.edgeId : null;
    return {
      hoveredNodeId,
      hoveredEdgeId,
      selectedNodeId: this.selectedNodeId,
      selectedEdgeId: this.selectedEdgeId,
    };
  }

  private screenToWorld(screenX: number, screenY: number): Point {
    const cam = this.animator.getCamera();
    return {
      x: (screenX - cam.panX) / cam.zoom,
      y: (screenY - cam.panY) / cam.zoom,
    };
  }

  private readonly syncCanvasOffset = (): void => {
    const rect = this.canvas.getBoundingClientRect();
    this.canvasLeft = rect.left;
    this.canvasTop = rect.top;
  };

  private pickAtClient(
    clientX: number,
    clientY: number,
    refreshOffset = false,
  ): HitTarget | null {
    if (refreshOffset) {
      this.syncCanvasOffset();
    }
    const sx = clientX - this.canvasLeft;
    const sy = clientY - this.canvasTop;
    const world = this.screenToWorld(sx, sy);
    return this.animator
      .getHitMap()
      .pick(world.x, world.y, this.animator.getCamera().zoom);
  }

  private updateCursor(): void {
    if (this.isScrubbingMinimap || (this.isPanning && (this.dragMoved || this.panOverride))) {
      this.canvas.style.cursor = "grabbing";
    } else if (this.hoveringMinimap) {
      this.canvas.style.cursor = "pointer";
    } else if (this.spaceHeld) {
      this.canvas.style.cursor = "grab";
    } else {
      this.canvas.style.cursor = this.hoveredTarget ? "pointer" : "grab";
    }
  }

  private wake(): void {
    if (this.rafId !== null) return;
    this.lastTimestamp = performance.now();
    this.rafId = requestAnimationFrame(this.onFrame);
  }

  private readonly onFrame = (now: number): void => {
    this.rafId = null;
    const dt = Math.min(0.05, Math.max(0, (now - this.lastTimestamp) / 1000));
    this.lastTimestamp = now;

    if (this.heldPanDirs.size > 0 && dt > 0) {
      let vx = 0;
      let vy = 0;
      if (this.heldPanDirs.has("LEFT")) vx += 1;
      if (this.heldPanDirs.has("RIGHT")) vx -= 1;
      if (this.heldPanDirs.has("UP")) vy += 1;
      if (this.heldPanDirs.has("DOWN")) vy -= 1;
      if (vx !== 0 && vy !== 0) {
        vx *= Math.SQRT1_2;
        vy *= Math.SQRT1_2;
      }
      const speed = this.shiftHeld
        ? PAN_TURBO_SPEED_PX_PER_SEC
        : PAN_SPEED_PX_PER_SEC;
      const cam = this.animator.getCamera();
      this.animator.setCameraImmediate({
        panX: cam.panX + vx * speed * dt,
        panY: cam.panY + vy * speed * dt,
        zoom: cam.zoom,
      });
    }

    const stillMoving = this.animator.step(dt);
    const { displayList } = this.animator.buildFrame(
      this.viewportWidth,
      this.viewportHeight,
      this.getInteractionOverlay(),
    );
    this.painter.paint(this.ctx, displayList, this.dpr);
    this.callbacks.onCameraChange?.(displayList.camera);

    if (stillMoving || this.heldPanDirs.size > 0) {
      this.rafId = requestAnimationFrame(this.onFrame);
    }
  };

  private readonly handleResize = (): void => {
    const rect = this.canvas.getBoundingClientRect();
    this.canvasLeft = rect.left;
    this.canvasTop = rect.top;
    this.viewportWidth = Math.max(1, Math.floor(rect.width));
    this.viewportHeight = Math.max(1, Math.floor(rect.height));
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.floor(this.viewportWidth * this.dpr);
    this.canvas.height = Math.floor(this.viewportHeight * this.dpr);
    this.wake();
  };

  private readonly onWindowKeyDown = (e: KeyboardEvent): void => {
    this.shiftHeld = e.shiftKey;
    if (isTypingOrModalTarget(e.target, this.keyboardScope === "window")) {
      return;
    }

    // Spacebar temporary Hand Tool (pan anywhere without triggering node clicks)
    if (e.code === "Space" && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      if (document.activeElement instanceof HTMLButtonElement) {
        document.activeElement.blur();
      }
      if (!this.spaceHeld) {
        this.spaceHeld = true;
        this.hoveredTarget = null;
        this.updateCursor();
        this.wake();
      }
      return;
    }

    // Arrow keys or Shift+HJKL smooth 120fps camera panning
    const panDir = mapEventToPanDir(e);
    if (panDir) {
      e.preventDefault();
      const isFreshPress = !e.repeat && !this.heldPanDirs.has(panDir);
      this.heldPanDirs.add(panDir);
      if (isFreshPress) {
        const nudge = e.shiftKey && e.key.startsWith("Arrow") ? 72 : 36;
        const cam = this.animator.getCamera();
        const dx = panDir === "LEFT" ? nudge : panDir === "RIGHT" ? -nudge : 0;
        const dy = panDir === "UP" ? nudge : panDir === "DOWN" ? -nudge : 0;
        this.animator.setCameraImmediate({
          panX: cam.panX + dx,
          panY: cam.panY + dy,
          zoom: cam.zoom,
        });
      }
      this.wake();
    }
  };

  private readonly onWindowKeyUp = (e: KeyboardEvent): void => {
    this.shiftHeld = e.shiftKey;

    if (e.code === "Space") {
      this.spaceHeld = false;
      this.updateCursor();
      return;
    }

    if (e.key === "ArrowLeft" || e.code === "KeyH") {
      this.heldPanDirs.delete("LEFT");
    } else if (e.key === "ArrowRight" || e.code === "KeyL") {
      this.heldPanDirs.delete("RIGHT");
    } else if (e.key === "ArrowUp" || e.code === "KeyK") {
      this.heldPanDirs.delete("UP");
    } else if (e.key === "ArrowDown" || e.code === "KeyJ") {
      this.heldPanDirs.delete("DOWN");
    } else if (e.key === "Shift") {
      // Stop Shift+HJKL panning when Shift is released while H/J/K/L stays held
      this.heldPanDirs.clear();
    }
  };

  private readonly onWindowBlur = (): void => {
    this.spaceHeld = false;
    this.shiftHeld = false;
    this.heldPanDirs.clear();
    this.activeTouchPointers.clear();
    this.pinchOccurred = false;
    this.lastTouchTap = null;
    this.isPanning = false;
    this.isScrubbingMinimap = false;
    this.hoveringMinimap = false;
    this.panOverride = false;
    this.updateCursor();
  };

  private readonly onPointerDown = (e: PointerEvent): void => {
    if (e.pointerType !== "touch" && e.button !== 0 && e.button !== 1) return;
    if (e.button === 1) {
      e.preventDefault();
    }
    this.syncCanvasOffset();
    if (this.keyboardScope === "element") {
      this.canvas.focus({ preventScroll: true });
    }

    const sx = e.clientX - this.canvasLeft;
    const sy = e.clientY - this.canvasTop;

    // Track multi-touch pointers for seamless two-finger pinch-to-zoom & pan
    if (e.pointerType === "touch") {
      this.activeTouchPointers.set(e.pointerId, { x: sx, y: sy });
      this.canvas.setPointerCapture(e.pointerId);
      if (this.activeTouchPointers.size >= 2) {
        this.isScrubbingMinimap = false;
        this.isPanning = false;
        this.pinchOccurred = true;
        this.dragMoved = true;
        this.lastTouchTap = null;
        this.updateCursor();
        return;
      }
      this.pinchOccurred = false;
    }

    // Intercept bottom-left Canvas Minimap click/scrub before world pan/pick
    if ((e.pointerType === "touch" || e.button === 0) && !this.spaceHeld) {
      const mm = this.getCurrentMinimapLayout();
      if (isPointInMinimap(mm, sx, sy)) {
        this.isScrubbingMinimap = true;
        this.hoveringMinimap = true;
        this.canvas.setPointerCapture(e.pointerId);
        this.animator.setCameraImmediate(
          minimapPointToCamera(
            mm!,
            sx,
            sy,
            this.animator.getCamera(),
            this.viewportWidth,
            this.viewportHeight,
          ),
        );
        this.updateCursor();
        this.wake();
        return;
      }
    }

    this.isPanning = true;
    this.panOverride = this.spaceHeld || e.button === 1;
    this.dragMoved = this.panOverride;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
    this.canvas.setPointerCapture(e.pointerId);
    this.updateCursor();
  };

  private readonly onPointerMove = (e: PointerEvent): void => {
    if (e.pointerType === "touch" && this.activeTouchPointers.has(e.pointerId)) {
      const nextPt: Point = {
        x: e.clientX - this.canvasLeft,
        y: e.clientY - this.canvasTop,
      };
      if (this.activeTouchPointers.size >= 2) {
        const entries = [...this.activeTouchPointers.entries()];
        const [idA, ptA] = entries[0]!;
        const [idB, ptB] = entries[1]!;
        if (e.pointerId === idA || e.pointerId === idB) {
          const nextCam = computePinchCamera(
            ptA,
            ptB,
            e.pointerId === idA ? nextPt : ptA,
            e.pointerId === idB ? nextPt : ptB,
            this.animator.getCamera(),
            MIN_ZOOM,
            MAX_ZOOM,
          );
          this.activeTouchPointers.set(e.pointerId, nextPt);
          this.animator.setCameraImmediate(nextCam);
          this.wake();
        } else {
          this.activeTouchPointers.set(e.pointerId, nextPt);
        }
        return;
      }
      this.activeTouchPointers.set(e.pointerId, nextPt);
    }

    if (this.isScrubbingMinimap) {
      const sx = e.clientX - this.canvasLeft;
      const sy = e.clientY - this.canvasTop;
      const mm = this.getCurrentMinimapLayout();
      if (mm) {
        this.animator.setCameraImmediate(
          minimapPointToCamera(
            mm,
            sx,
            sy,
            this.animator.getCamera(),
            this.viewportWidth,
            this.viewportHeight,
          ),
        );
        this.wake();
      }
      return;
    }

    if (this.isPanning) {
      const dx = e.clientX - this.lastPointerX;
      const dy = e.clientY - this.lastPointerY;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
        this.dragMoved = true;
      }
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
      if (this.dragMoved) {
        const cam = this.animator.getCamera();
        this.animator.setCameraImmediate({
          panX: cam.panX + dx,
          panY: cam.panY + dy,
          zoom: cam.zoom,
        });
        this.updateCursor();
        this.wake();
      }
      return;
    }

    if (this.spaceHeld) {
      return;
    }

    const overMinimap = isPointInMinimap(
      this.getCurrentMinimapLayout(),
      e.clientX - this.canvasLeft,
      e.clientY - this.canvasTop,
    );
    if (overMinimap) {
      if (!this.hoveringMinimap || this.hoveredTarget !== null) {
        this.hoveringMinimap = true;
        if (this.hoveredTarget !== null) {
          this.hoveredTarget = null;
          this.callbacks.onHoverChange?.(null);
          this.wake();
        }
        this.updateCursor();
      }
      return;
    }
    if (this.hoveringMinimap) {
      this.hoveringMinimap = false;
      this.updateCursor();
    }

    const hit = this.pickAtClient(e.clientX, e.clientY, false);
    if (!areHitTargetsEqual(this.hoveredTarget, hit)) {
      this.hoveredTarget = hit;
      this.updateCursor();
      this.callbacks.onHoverChange?.(hit);
      this.wake();
    }
  };

  private readonly onPointerCancel = (e: PointerEvent): void => {
    if (e.pointerType === "touch") {
      this.activeTouchPointers.delete(e.pointerId);
    }
    if (this.canvas.hasPointerCapture(e.pointerId)) {
      this.canvas.releasePointerCapture(e.pointerId);
    }
    if (this.activeTouchPointers.size === 0) {
      this.isPanning = false;
      this.isScrubbingMinimap = false;
      this.pinchOccurred = false;
      this.panOverride = false;
    }
    this.updateCursor();
  };

  private readonly onPointerUp = (e: PointerEvent): void => {
    if (e.pointerType === "touch") {
      this.activeTouchPointers.delete(e.pointerId);
      if (this.pinchOccurred) {
        if (this.canvas.hasPointerCapture(e.pointerId)) {
          this.canvas.releasePointerCapture(e.pointerId);
        }
        if (this.activeTouchPointers.size === 1) {
          const remaining = [...this.activeTouchPointers.values()][0]!;
          this.isPanning = true;
          this.dragMoved = true;
          this.lastPointerX = remaining.x + this.canvasLeft;
          this.lastPointerY = remaining.y + this.canvasTop;
        } else if (this.activeTouchPointers.size === 0) {
          this.pinchOccurred = false;
          this.isPanning = false;
        }
        this.updateCursor();
        return;
      }
    }

    if (this.isScrubbingMinimap) {
      this.isScrubbingMinimap = false;
      if (this.canvas.hasPointerCapture(e.pointerId)) {
        this.canvas.releasePointerCapture(e.pointerId);
      }
      this.updateCursor();
      return;
    }
    if (!this.isPanning) return;
    const wasPanOverride = this.panOverride;
    this.isPanning = false;
    this.panOverride = false;
    if (this.canvas.hasPointerCapture(e.pointerId)) {
      this.canvas.releasePointerCapture(e.pointerId);
    }
    this.updateCursor();

    if (this.dragMoved || wasPanOverride || this.spaceHeld) return;

    // Touch double-tap to unfurl / refurl (since touch-action: none suppresses browser dblclick)
    if (e.pointerType === "touch") {
      const now = performance.now();
      if (
        this.lastTouchTap &&
        now - this.lastTouchTap.timeMs <= 320 &&
        Math.hypot(
          e.clientX - this.lastTouchTap.clientX,
          e.clientY - this.lastTouchTap.clientY,
        ) <= 24
      ) {
        this.lastTouchTap = null;
        const dblHit = this.pickAtClient(e.clientX, e.clientY, true);
        if (dblHit && (dblHit.type === "node" || dblHit.type === "container")) {
          this.callbacks.onUnfurlNode(
            dblHit.nodeId,
            dblHit.type === "container" ? "top-left" : "center",
          );
          return;
        }
      } else {
        this.lastTouchTap = {
          timeMs: now,
          clientX: e.clientX,
          clientY: e.clientY,
        };
      }
    }

    const hit = this.pickAtClient(e.clientX, e.clientY, false);
    if (!hit) {
      this.callbacks.onSelectNode(null);
      this.callbacks.onSelectEdge(null, null);
      return;
    }

    if (hit.type === "node-action") {
      if (hit.action === "unfurl") {
        this.callbacks.onUnfurlNode(hit.nodeId, "center");
      } else if (hit.action === "refurl") {
        this.callbacks.onUnfurlNode(hit.nodeId, "top-left");
      } else if (hit.action === "enter-scope") {
        this.callbacks.onEnterScope(hit.nodeId);
      }
      return;
    }

    if (hit.type === "edge") {
      const mid = this.animator.getEdgeScreenMidpoint(hit.edgeId) ?? {
        x: e.clientX - this.canvasLeft,
        y: e.clientY - this.canvasTop,
      };
      this.callbacks.onSelectNode(null);
      this.callbacks.onSelectEdge(hit.edgeId, mid);
      return;
    }

    this.callbacks.onSelectEdge(null, null);
    this.callbacks.onSelectNode(hit.nodeId);
  };

  private readonly onDoubleClick = (e: MouseEvent): void => {
    if (this.spaceHeld) return;
    const hit = this.pickAtClient(e.clientX, e.clientY, true);
    if (!hit) return;
    if (hit.type === "node" || hit.type === "container") {
      if (e.altKey) {
        this.callbacks.onUnfurlSubtree(hit.nodeId);
      } else {
        this.callbacks.onUnfurlNode(
          hit.nodeId,
          hit.type === "container" ? "top-left" : "center",
        );
      }
    }
  };

  private readonly onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    this.syncCanvasOffset();
    const cam = this.animator.getCamera();
    const sx = e.clientX - this.canvasLeft;
    const sy = e.clientY - this.canvasTop;

    const decision = classifyWheelGesture(
      {
        deltaX: e.deltaX,
        deltaY: e.deltaY,
        deltaMode: e.deltaMode,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        shiftKey: e.shiftKey,
        timestampMs: e.timeStamp > 0 ? e.timeStamp : performance.now(),
      },
      this.wheelTracker,
    );

    if (decision.kind === "zoom") {
      const nextZoom = Math.min(
        MAX_ZOOM,
        Math.max(MIN_ZOOM, cam.zoom * decision.factor),
      );
      const worldX = (sx - cam.panX) / cam.zoom;
      const worldY = (sy - cam.panY) / cam.zoom;
      this.animator.setCameraImmediate({
        panX: sx - worldX * nextZoom,
        panY: sy - worldY * nextZoom,
        zoom: nextZoom,
      });
    } else {
      this.animator.setCameraImmediate({
        panX: cam.panX + decision.dx,
        panY: cam.panY + decision.dy,
        zoom: cam.zoom,
      });
    }
    this.wake();
  };

  private bindEvents(): void {
    this.canvas.style.cursor = "grab";
    if (!this.canvas.style.touchAction) {
      this.canvas.style.touchAction = "none";
    }
    this.canvas.addEventListener("pointerdown", this.onPointerDown);
    this.canvas.addEventListener("pointermove", this.onPointerMove);
    this.canvas.addEventListener("pointerup", this.onPointerUp);
    this.canvas.addEventListener("pointercancel", this.onPointerCancel);
    this.canvas.addEventListener("dblclick", this.onDoubleClick);
    this.canvas.addEventListener("wheel", this.onWheel, { passive: false });

    if (this.keyboardScope === "window") {
      window.addEventListener("keydown", this.onWindowKeyDown);
      window.addEventListener("keyup", this.onWindowKeyUp);
    } else if (this.keyboardScope === "element") {
      if (this.canvas.tabIndex < 0) {
        this.canvas.tabIndex = 0;
      }
      if (!this.canvas.style.outline) {
        this.canvas.style.outline = "none";
      }
      this.canvas.addEventListener("keydown", this.onWindowKeyDown);
      this.canvas.addEventListener("keyup", this.onWindowKeyUp);
      this.canvas.addEventListener("blur", this.onWindowBlur);
    }
    window.addEventListener("blur", this.onWindowBlur);
    window.addEventListener("scroll", this.syncCanvasOffset, {
      capture: true,
      passive: true,
    });

    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(this.handleResize);
      this.resizeObserver.observe(this.canvas);
    }
  }

  dispose(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.heldPanDirs.clear();
    this.activeTouchPointers.clear();
    this.pinchOccurred = false;
    this.canvas.removeEventListener("pointerdown", this.onPointerDown);
    this.canvas.removeEventListener("pointermove", this.onPointerMove);
    this.canvas.removeEventListener("pointerup", this.onPointerUp);
    this.canvas.removeEventListener("pointercancel", this.onPointerCancel);
    this.canvas.removeEventListener("dblclick", this.onDoubleClick);
    this.canvas.removeEventListener("wheel", this.onWheel);

    if (this.keyboardScope === "window") {
      window.removeEventListener("keydown", this.onWindowKeyDown);
      window.removeEventListener("keyup", this.onWindowKeyUp);
    } else if (this.keyboardScope === "element") {
      this.canvas.removeEventListener("keydown", this.onWindowKeyDown);
      this.canvas.removeEventListener("keyup", this.onWindowKeyUp);
      this.canvas.removeEventListener("blur", this.onWindowBlur);
    }
    window.removeEventListener("blur", this.onWindowBlur);
    window.removeEventListener("scroll", this.syncCanvasOffset, true);
    this.resizeObserver?.disconnect();
  }
}
