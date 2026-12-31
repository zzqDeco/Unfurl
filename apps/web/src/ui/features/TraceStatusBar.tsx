import type { UnfurlSnapshot, UnfurlStore } from "../../state/unfurl-store.ts";
import {
  HudButton,
  HudDivider,
  HudSurface,
} from "../primitives/HudPrimitives.tsx";
import { CloseIcon, RadarIcon, RouteIcon } from "../primitives/Icons.tsx";

interface TraceStatusBarProps {
  readonly snapshot: UnfurlSnapshot;
  readonly store: UnfurlStore;
}

export function TraceStatusBar({ snapshot, store }: TraceStatusBarProps) {
  const { model, state } = snapshot;
  const trace = state.trace;
  if (!model || !trace) return null;

  if (trace.kind === "spotlight") {
    const title = model.elements[trace.nodeId]?.title ?? trace.nodeId;
    return (
      <HudSurface className="trace-status-bar" data-testid="trace-status-bar">
        <span className="trace-pill-label">Spotlight · 1-Hop</span>
        <span className="trace-pill-value">{title}</span>
        <HudButton
          iconOnly
          aria-label="Clear trace"
          title="Clear (Esc)"
          onClick={() => void store.clearTrace()}
        >
          <CloseIcon size={12} />
        </HudButton>
      </HudSurface>
    );
  }

  if (trace.kind === "blast-radius") {
    const title = model.elements[trace.nodeId]?.title ?? trace.nodeId;
    const dirLabel =
      trace.direction === "downstream"
        ? "Downstream →"
        : trace.direction === "upstream"
          ? "← Upstream"
          : "↔ Both";

    return (
      <HudSurface className="trace-status-bar" data-testid="trace-status-bar">
        <RadarIcon size={13} />
        <span className="trace-pill-label">Blast Radius</span>
        <strong className="trace-pill-value">{title}</strong>
        <HudDivider />
        <HudButton
          variant="subtle"
          data-testid="trace-direction-btn"
          title="Cycle direction (A)"
          onClick={() => void store.cycleBlastRadius(trace.nodeId)}
        >
          {dirLabel}
        </HudButton>
        <div className="hop-stepper">
          <HudButton
            iconOnly
            aria-label="Decrease hops"
            disabled={trace.maxHops <= 1}
            onClick={() => void store.setBlastMaxHops(trace.maxHops - 1)}
          >
            −
          </HudButton>
          <span className="hop-count" data-testid="trace-hops-value">
            {trace.maxHops} {trace.maxHops === 1 ? "hop" : "hops"}
          </span>
          <HudButton
            iconOnly
            aria-label="Increase hops"
            disabled={trace.maxHops >= 8}
            onClick={() => void store.setBlastMaxHops(trace.maxHops + 1)}
          >
            +
          </HudButton>
        </div>
        <HudButton
          iconOnly
          aria-label="Clear trace"
          title="Clear (Esc)"
          onClick={() => void store.clearTrace()}
        >
          <CloseIcon size={12} />
        </HudButton>
      </HudSurface>
    );
  }

  const fromTitle = model.elements[trace.fromId]?.title ?? trace.fromId;
  const toTitle = model.elements[trace.toId]?.title ?? trace.toId;
  return (
    <HudSurface className="trace-status-bar" data-testid="trace-status-bar">
      <RouteIcon size={13} />
      <span className="trace-pill-label">Path Unfurl</span>
      <strong className="trace-pill-value">
        {fromTitle} ⇝ {toTitle}
      </strong>
      <HudButton
        iconOnly
        aria-label="Clear trace"
        title="Clear (Esc)"
        onClick={() => void store.clearTrace()}
      >
        <CloseIcon size={12} />
      </HudButton>
    </HudSurface>
  );
}
