import type { FrontierGraph, LayoutScene } from "@unfurl/contracts";
import type { CompoundIncrementalLayouter } from "@unfurl/layout";
import {
  hydrateLayoutScene,
  toCompactLayoutInput,
  type CompactLayoutOutput,
} from "@unfurl/layout/protocol";

export type WorkerSource = Worker | (() => Worker | null) | false;

interface PendingRequest {
  readonly frontier: FrontierGraph;
  readonly prevScene: LayoutScene | null;
  readonly resolve: (scene: LayoutScene) => void;
  readonly reject: (error: Error) => void;
}

function makeEmptyScene(frontier: FrontierGraph): LayoutScene {
  return {
    direction: frontier.direction,
    bounds: { x: 0, y: 0, width: 0, height: 0 },
    nodes: {},
    orderedNodeIds: [],
    edges: [],
  };
}

/**
 * Bundler-agnostic coalescing layout client.
 * - Uses a caller-provided Web Worker when configured (e.g. `@unfurl/sdk/worker`),
 *   communicating via compact pure-geometry payloads (`CompactLayoutInput` / `CompactLayoutOutput`)
 *   to avoid cloning `atomicRelations` and `ElementSpec` metadata across Worker IPC.
 * - Falls back automatically if Worker creation or messaging fails (e.g. strict CSP)
 *   via lazy dynamic `import("@unfurl/layout")`.
 */
export class CoalescingLayoutClient {
  private worker: Worker | null = null;
  private fallbackLayouterPromise: Promise<CompoundIncrementalLayouter> | null =
    null;
  private seq = 0;
  private latestIssuedSeq = 0;
  private readonly pending = new Map<number, PendingRequest>();

  constructor(workerSource: WorkerSource = false) {
    if (workerSource && typeof Worker !== "undefined") {
      try {
        this.worker =
          typeof workerSource === "function" ? workerSource() : workerSource;
        if (this.worker) {
          this.worker.onmessage = (
            event: MessageEvent<{
              seq: number;
              output?: CompactLayoutOutput;
              scene?: LayoutScene;
              superseded?: boolean;
              error?: string;
            }>,
          ) => {
            const { seq, output, scene, superseded, error } = event.data;
            const entry = this.pending.get(seq);
            if (!entry) return;
            this.pending.delete(seq);
            if (superseded) {
              entry.resolve(entry.prevScene ?? makeEmptyScene(entry.frontier));
            } else if (error) {
              entry.reject(new Error(error));
            } else if (output) {
              entry.resolve(hydrateLayoutScene(entry.frontier, output));
            } else if (scene) {
              entry.resolve(scene);
            }
          };
          this.worker.onerror = () => {
            this.worker?.terminate();
            this.worker = null;
            this.flushPendingWithFallback();
          };
        }
      } catch {
        this.worker = null;
      }
    }
  }

  private getFallbackLayouter(): Promise<CompoundIncrementalLayouter> {
    if (!this.fallbackLayouterPromise) {
      this.fallbackLayouterPromise = import("@unfurl/layout").then(
        ({ CompoundIncrementalLayouter }) => new CompoundIncrementalLayouter(),
      );
    }
    return this.fallbackLayouterPromise;
  }

  private flushPendingWithFallback(): void {
    const entries = [...this.pending.values()];
    this.pending.clear();
    if (entries.length === 0) return;
    void this.getFallbackLayouter().then(
      (layouter) => {
        for (const entry of entries) {
          layouter
            .layout(entry.frontier, entry.prevScene)
            .then(entry.resolve, (err) =>
              entry.reject(err instanceof Error ? err : new Error(String(err))),
            );
        }
      },
      (err) => {
        const error = err instanceof Error ? err : new Error(String(err));
        for (const entry of entries) {
          entry.reject(error);
        }
      },
    );
  }

  async computeLayout(
    frontier: FrontierGraph,
    prevScene: LayoutScene | null,
  ): Promise<{ readonly scene: LayoutScene; readonly stale: boolean }> {
    const mySeq = ++this.seq;
    this.latestIssuedSeq = mySeq;

    if (this.worker) {
      const compact = toCompactLayoutInput(frontier, prevScene);
      const scene = await new Promise<LayoutScene>((resolve, reject) => {
        this.pending.set(mySeq, {
          frontier,
          prevScene,
          resolve,
          reject,
        });
        this.worker!.postMessage({
          seq: mySeq,
          compact,
        });
      });
      return { scene, stale: mySeq !== this.latestIssuedSeq };
    }

    // Macrotask yield coalesces bursts of rapid state updates before running ELK
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    if (mySeq !== this.latestIssuedSeq) {
      return {
        scene: prevScene ?? makeEmptyScene(frontier),
        stale: true,
      };
    }

    const layouter = await this.getFallbackLayouter();
    const scene = await layouter.layout(frontier, prevScene);
    return { scene, stale: mySeq !== this.latestIssuedSeq };
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    this.flushPendingWithFallback();
  }
}
