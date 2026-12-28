import type { UnfurlSnapshot, UnfurlStore } from "../state/unfurl-store.ts";
import { CloseIcon } from "./Icons.tsx";

interface NodeInspectorHudProps {
  readonly snapshot: UnfurlSnapshot;
  readonly store: UnfurlStore;
}

export function NodeInspectorHud({ snapshot, store }: NodeInspectorHudProps) {
  const { model, frontier, state, selectedNodeId, inspectorVisible } = snapshot;
  if (!model || !frontier || !selectedNodeId || !inspectorVisible) return null;

  const fNode = frontier.nodes[selectedNodeId];
  const el = model.elements[selectedNodeId];
  if (!fNode || !el) return null;

  const isContainer = fNode.mode === "container";
  const hasChildren = el.childIds.length > 0;
  const isSpotlightedTarget = state.spotlightId === selectedNodeId;

  return (
    <aside className="hud-surface inspector-card" data-testid="node-inspector">
      <div className="popover-header">
        <div style={{ minWidth: 0 }}>
          <h3 className="inspector-title">{el.title}</h3>
          <div className="inspector-fqn">
            {el.technology ?? el.id}
          </div>
        </div>
        <button
          type="button"
          className="hud-btn hud-btn-icon"
          aria-label="Close inspector"
          onClick={() => store.selectNode(null)}
        >
          <CloseIcon />
        </button>
      </div>

      {el.description && <p className="inspector-desc">{el.description}</p>}

      {el.links.length > 0 && (
        <div className="inspector-links">
          {el.links.map((link) => (
            <a
              key={link.url}
              href={link.url}
              target="_blank"
              rel="noreferrer"
              className="inspector-link"
            >
              ↗ {link.title ?? link.url}
            </a>
          ))}
        </div>
      )}

      <div className="inspector-actions">
        {hasChildren && (
          <button
            type="button"
            className="hud-btn hud-btn-primary"
            data-testid="inspector-unfurl-btn"
            onClick={() =>
              void store.toggleUnfurl(
                selectedNodeId,
                isContainer ? "top-left" : "center",
              )
            }
          >
            {isContainer ? "Refurl" : `Unfurl +${fNode.hiddenDescendantCount}`}
          </button>
        )}

        <button
          type="button"
          className={`hud-btn ${isSpotlightedTarget ? "hud-btn-primary" : "hud-btn-subtle"}`}
          data-testid="inspector-spotlight-btn"
          onClick={() => void store.toggleSpotlight(selectedNodeId)}
        >
          {isSpotlightedTarget ? "Exit Spotlight" : "Spotlight"}
        </button>

        {hasChildren && (
          <button
            type="button"
            className="hud-btn hud-btn-subtle"
            onClick={() => void store.enterScope(selectedNodeId)}
          >
            Focus Scope
          </button>
        )}
      </div>
    </aside>
  );
}
