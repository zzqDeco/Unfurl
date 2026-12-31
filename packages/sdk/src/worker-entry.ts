import type { FrontierGraph, LayoutScene } from "@unfurl/contracts";
import {
  CompoundIncrementalLayouter,
  type CompactLayoutInput,
  type CompactLayoutOutput,
} from "@unfurl/layout";

export interface LayoutWorkerRequest {
  readonly seq: number;
  readonly compact?: CompactLayoutInput;
  readonly frontier?: FrontierGraph;
  readonly prevScene?: LayoutScene | null;
}

export interface LayoutWorkerResponse {
  readonly seq: number;
  readonly output?: CompactLayoutOutput;
  readonly scene?: LayoutScene;
  readonly superseded?: boolean;
  readonly error?: string;
}

const layouter = new CompoundIncrementalLayouter();
let latestQueued: LayoutWorkerRequest | null = null;
let running = false;

async function drain(): Promise<void> {
  if (running) return;
  running = true;
  try {
    while (latestQueued !== null) {
      const candidate = latestQueued;
      latestQueued = null;

      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      if (latestQueued !== null) {
        const skipped: LayoutWorkerResponse = {
          seq: candidate.seq,
          superseded: true,
        };
        self.postMessage(skipped);
        continue;
      }

      try {
        if (candidate.compact) {
          const output = await layouter.layoutCompact(candidate.compact);
          const msg: LayoutWorkerResponse = { seq: candidate.seq, output };
          self.postMessage(msg);
        } else if (candidate.frontier) {
          const scene = await layouter.layout(
            candidate.frontier,
            candidate.prevScene ?? null,
          );
          const msg: LayoutWorkerResponse = { seq: candidate.seq, scene };
          self.postMessage(msg);
        }
      } catch (err) {
        const msg: LayoutWorkerResponse = {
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

let started = false;

export function startLayoutWorker(): void {
  if (started) return;
  if (typeof self !== "undefined" && typeof self.postMessage === "function") {
    started = true;
    self.onmessage = (event: MessageEvent<LayoutWorkerRequest>) => {
      if (latestQueued !== null) {
        const skipped: LayoutWorkerResponse = {
          seq: latestQueued.seq,
          superseded: true,
        };
        self.postMessage(skipped);
      }
      latestQueued = event.data;
      void drain();
    };
  }
}

startLayoutWorker();
