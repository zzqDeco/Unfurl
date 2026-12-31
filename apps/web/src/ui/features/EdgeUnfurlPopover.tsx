import type { UnfurlSnapshot, UnfurlStore } from "../../state/unfurl-store.ts";
import { HudButton, HudSurface } from "../primitives/HudPrimitives.tsx";
import { CloseIcon } from "../primitives/Icons.tsx";

interface EdgeUnfurlPopoverProps {
  readonly snapshot: UnfurlSnapshot;
  readonly store: UnfurlStore;
}

export function EdgeUnfurlPopover({ snapshot, store }: EdgeUnfurlPopoverProps) {
  const { frontier, model, selectedEdgeId, selectedEdgeAnchor } = snapshot;
  if (!frontier || !model || !selectedEdgeId) return null;

  const edge = frontier.edges.find((e) => e.id === selectedEdgeId);
  if (!edge) return null;

  const anchorX = selectedEdgeAnchor?.x ?? 360;
  const anchorY = selectedEdgeAnchor?.y ?? 220;
  const maxW = typeof window !== "undefined" ? window.innerWidth : 1280;
  const maxH = typeof window !== "undefined" ? window.innerHeight : 800;

  const left = Math.min(Math.max(16, anchorX - 160), Math.max(16, maxW - 340));
  const top = Math.min(Math.max(60, anchorY + 16), Math.max(60, maxH - 340));

  const srcTitle = model.elements[edge.source]?.title ?? edge.source;
  const dstTitle = model.elements[edge.target]?.title ?? edge.target;

  const canUnfurlDeeper = edge.atomicRelations.some(
    (rel) => rel.source !== edge.source || rel.target !== edge.target,
  );

  return (
    <HudSurface
      className="edge-popover"
      data-testid="edge-unfurl-popover"
      style={{ left, top }}
    >
      <div className="popover-header">
        <div className="truncate-col">
          <div className="popover-title">
            {srcTitle} → {dstTitle}
          </div>
          <div className="popover-meta">
            {edge.count} {edge.count === 1 ? "connection" : "connections"}
          </div>
        </div>
        <HudButton
          iconOnly
          aria-label="Close edge popover"
          onClick={() => store.selectEdge(null, null)}
        >
          <CloseIcon />
        </HudButton>
      </div>

      {canUnfurlDeeper && (
        <HudButton
          variant="primary"
          data-testid="unfurl-all-endpoints-btn"
          onClick={() => void store.unfurlEdgeEndpoints(edge.id)}
        >
          Unfurl Endpoints ({edge.count})
        </HudButton>
      )}

      <div className="edge-popover-list">
        {edge.atomicRelations.map((rel) => {
          const isHiddenEndpoint =
            rel.source !== edge.source || rel.target !== edge.target;
          return (
            <div key={rel.id} className="edge-atomic-row">
              <div className="edge-atomic-meta">
                <span
                  className="edge-atomic-path"
                  title={`${rel.source} → ${rel.target}`}
                >
                  {rel.source} → {rel.target}
                </span>
                <span className="edge-atomic-label">
                  {rel.title || "(untitled)"}
                  {rel.technology ? ` · ${rel.technology}` : ""}
                </span>
              </div>
              {isHiddenEndpoint && (
                <HudButton
                  variant="subtle"
                  onClick={() => void store.unfurlEdgeEndpoints(edge.id, rel.id)}
                >
                  Unfurl
                </HudButton>
              )}
            </div>
          );
        })}
      </div>
    </HudSurface>
  );
}
