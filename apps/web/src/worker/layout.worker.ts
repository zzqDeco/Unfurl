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
  readonly error?: string;
}

const layouter = new CompoundIncrementalLayouter();

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const { seq, frontier, prevScene } = event.data;
  try {
    const scene = await layouter.layout(frontier, prevScene);
    const msg: WorkerResponse = { seq, scene };
    self.postMessage(msg);
  } catch (err) {
    const msg: WorkerResponse = {
      seq,
      error: err instanceof Error ? err.message : String(err),
    };
    self.postMessage(msg);
  }
};
