import type { FrontierGraph, LayoutScene } from "@unfurl/contracts";
import { CompoundIncrementalLayouter } from "@unfurl/layout";

interface PendingRequest {
  readonly frontier: FrontierGraph;
  readonly prevScene: LayoutScene | null;
  readonly resolve: (scene: LayoutScene) => void;
  readonly reject: (error: Error) => void;
}

export class LayoutClient {
  private worker: Worker | null = null;
  private fallbackLayouter: CompoundIncrementalLayouter | null = null;
  private seq = 0;
  private latestIssuedSeq = 0;
  private readonly pending = new Map<number, PendingRequest>();

  constructor() {
    if (typeof Worker !== "undefined") {
      try {
        this.worker = new Worker(
          new URL("../worker/layout.worker.ts", import.meta.url),
          { type: "module" },
        );
        this.worker.onmessage = (
          event: MessageEvent<{ seq: number; scene?: LayoutScene; error?: string }>,
        ) => {
          const { seq, scene, error } = event.data;
          const entry = this.pending.get(seq);
          if (!entry) return;
          this.pending.delete(seq);
          if (error) {
            entry.reject(new Error(error));
          } else if (scene) {
            entry.resolve(scene);
          }
        };
        this.worker.onerror = () => {
          this.worker?.terminate();
          this.worker = null;
          this.flushPendingWithFallback();
        };
      } catch {
        this.worker = null;
      }
    }
  }

  private getFallbackLayouter(): CompoundIncrementalLayouter {
    if (!this.fallbackLayouter) {
      this.fallbackLayouter = new CompoundIncrementalLayouter();
    }
    return this.fallbackLayouter;
  }

  private flushPendingWithFallback(): void {
    const entries = [...this.pending.values()];
    this.pending.clear();
    const layouter = this.getFallbackLayouter();
    for (const entry of entries) {
      layouter
        .layout(entry.frontier, entry.prevScene)
        .then(entry.resolve, (err) =>
          entry.reject(err instanceof Error ? err : new Error(String(err))),
        );
    }
  }

  async computeLayout(
    frontier: FrontierGraph,
    prevScene: LayoutScene | null,
  ): Promise<{ readonly scene: LayoutScene; readonly stale: boolean }> {
    const mySeq = ++this.seq;
    this.latestIssuedSeq = mySeq;

    const cleanFrontier: FrontierGraph = {
      ...frontier,
      visibleAnchor: new Map(),
    };

    if (this.worker) {
      const scene = await new Promise<LayoutScene>((resolve, reject) => {
        this.pending.set(mySeq, {
          frontier: cleanFrontier,
          prevScene,
          resolve,
          reject,
        });
        this.worker!.postMessage({ seq: mySeq, frontier: cleanFrontier, prevScene });
      });
      return { scene, stale: mySeq !== this.latestIssuedSeq };
    }

    const scene = await this.getFallbackLayouter().layout(
      cleanFrontier,
      prevScene,
    );
    return { scene, stale: mySeq !== this.latestIssuedSeq };
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    this.flushPendingWithFallback();
  }
}
