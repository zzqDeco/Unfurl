import type { FrontierGraph, LayoutScene } from "@unfurl/contracts";
import { CompoundIncrementalLayouter } from "@unfurl/layout";

interface WorkerRequest {
  readonly seq: number;
  readonly frontier: FrontierGraph;
  readonly prevScene: LayoutScene | null;
}

interface WorkerResponse {
  readonly seq: number;
  readonly scene?: LayoutScene;
  readonly superseded?: boolean;
  readonly error?: string;
}

const layouter = new CompoundIncrementalLayouter();
let latestQueued: WorkerRequest | null = null;
let running = false;

async function drain(): Promise<void> {
  if (running) return;
  running = true;
  try {
    while (latestQueued !== null) {
      const candidate = latestQueued;
      latestQueued = null;

      // Yield a macrotask so backlogged postMessage packets queued while ELK ran
      // synchronously arrive first and supersede stale intermediate layout jobs.
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      if (latestQueued !== null) {
        const skipped: WorkerResponse = { seq: candidate.seq, superseded: true };
        self.postMessage(skipped);
        continue;
      }

      try {
        const scene = await layouter.layout(candidate.frontier, candidate.prevScene);
        const msg: WorkerResponse = { seq: candidate.seq, scene };
        self.postMessage(msg);
      } catch (err) {
        const msg: WorkerResponse = {
          seq: candidate.seq,
          error: err instanceof Error ? err.message : String(err),
        };
        self.postMessage(msg);
      }
    }
  } finally {
    running = false;
  }
}

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  if (latestQueued !== null) {
    const skipped: WorkerResponse = { seq: latestQueued.seq, superseded: true };
    self.postMessage(skipped);
  }
  latestQueued = event.data;
  void drain();
};
