import type { UnfurlSnapshot, UnfurlStore } from "../state/unfurl-store.ts";
import { CloseIcon, CodeJumpIcon } from "./Icons.tsx";

interface NodeInspectorHudProps {
  readonly snapshot: UnfurlSnapshot;
  readonly store: UnfurlStore;
}

export function NodeInspectorHud({ snapshot, store }: NodeInspectorHudProps) {
  const {
    model,
    diffOverlay,
    frontier,
    state,
    selectedNodeId,
    inspectorVisible,
  } = snapshot;
  if (!model || !frontier || !selectedNodeId || !inspectorVisible) return null;

  const fNode = frontier.nodes[selectedNodeId];
  const el = model.elements[selectedNodeId];
  if (!fNode || !el) return null;

  const isContainer = fNode.mode === "container";
  const hasChildren = el.childIds.length > 0;
  const isSpotlightedTarget = state.spotlightId === selectedNodeId;
  const isBlastTarget =
    state.trace?.kind === "blast-radius" &&
    state.trace.nodeId === selectedNodeId;
  const diffStatus = diffOverlay?.nodeStatus[selectedNodeId];
  const fieldChanges = diffOverlay?.nodeFieldChanges[selectedNodeId] ?? [];
  const boundaryRels = frontier.boundarySelfRelations.filter(
    (b) => b.containerId === selectedNodeId || b.descendantId === selectedNodeId,
  );

  return (
    <aside className="hud-surface inspector-card" data-testid="node-inspector">
      <div className="popover-header">
        <div style={{ minWidth: 0 }}>
          <div className="inspector-title-row">
            <h3 className="inspector-title">{el.title}</h3>
            {diffStatus && diffStatus !== "unchanged" && (
              <span
                className={`diff-badge diff-badge-${diffStatus}`}
                data-testid="inspector-diff-badge"
              >
                {diffStatus.toUpperCase()}
              </span>
            )}
          </div>
          <div className="inspector-fqn">{el.technology ?? el.id}</div>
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

      {el.sourceLocation && (
        <div className="inspector-source-loc" data-testid="inspector-source-loc">
          <CodeJumpIcon size={12} />
          <span>
            {el.sourceLocation.file}:{el.sourceLocation.line}
          </span>
        </div>
      )}

      {fieldChanges.length > 0 && (
        <div
          className="inspector-diff-box"
          data-testid="inspector-diff-changes"
        >
          <div className="popover-meta">Field changes</div>
          {fieldChanges.map((ch) => (
            <div key={ch.field} className="diff-field-row">
              <span className="diff-field-name">{ch.field}</span>
              <span className="diff-field-before">{ch.before ?? "∅"}</span>
              <span className="breadcrumb-sep">→</span>
              <span className="diff-field-after">{ch.after ?? "∅"}</span>
            </div>
          ))}
        </div>
      )}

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

      {boundaryRels.length > 0 && (
        <div
          className="inspector-links"
          data-testid="inspector-boundary-rels"
        >
          <div className="popover-meta">
            Boundary relations ({boundaryRels.length})
          </div>
          {boundaryRels.slice(0, 6).map((b) => {
            const srcTitle =
              model.elements[b.relation.source]?.title ?? b.relation.source;
            const dstTitle =
              model.elements[b.relation.target]?.title ?? b.relation.target;
            return (
              <div key={b.relation.id} className="inspector-fqn">
                {srcTitle} → {dstTitle}
                {b.relation.title ? ` · ${b.relation.title}` : ""}
              </div>
            );
          })}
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
          className={`hud-btn ${isBlastTarget ? "hud-btn-primary" : "hud-btn-subtle"}`}
          data-testid="inspector-blast-btn"
          title="Cycle Downstream / Upstream / Both Blast Radius (A)"
          onClick={() => void store.cycleBlastRadius(selectedNodeId)}
        >
          {isBlastTarget ? "Next Blast (A)" : "Blast Radius"}
        </button>

        <button
          type="button"
          className="hud-btn hud-btn-subtle"
          data-testid="inspector-path-btn"
          title="Trace & Unfurl Path from this node (P)"
          onClick={() => store.setPathTraceOpen(true)}
        >
          Trace Path
        </button>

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
