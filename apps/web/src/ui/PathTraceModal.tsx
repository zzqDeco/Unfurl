import { useEffect, useMemo, useRef, useState } from "react";
import type { Fqn } from "@unfurl/contracts";
import { searchArchElements } from "@unfurl/projection";
import type { UnfurlSnapshot, UnfurlStore } from "../state/unfurl-store.ts";
import { CloseIcon, RouteIcon } from "./Icons.tsx";

interface PathTraceModalProps {
  readonly snapshot: UnfurlSnapshot;
  readonly store: UnfurlStore;
}

export function PathTraceModal({ snapshot, store }: PathTraceModalProps) {
  const { model, pathTraceOpen, selectedNodeId } = snapshot;
  const [fromId, setFromId] = useState<Fqn | null>(null);
  const [activeField, setActiveField] = useState<"from" | "to">("to");
  const [query, setQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);
  const [unreachableMsg, setUnreachableMsg] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!pathTraceOpen) return;
    setFromId(selectedNodeId);
    setActiveField(selectedNodeId ? "to" : "from");
    setQuery("");
    setActiveIdx(0);
    setUnreachableMsg(null);
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [pathTraceOpen, selectedNodeId]);

  const results = useMemo(() => {
    if (!model) return [];
    return searchArchElements(model, query, 16);
  }, [model, query]);

  if (!pathTraceOpen || !model) return null;

  const fromEl = fromId ? model.elements[fromId] : null;

  const handlePick = async (pickedId: Fqn) => {
    setUnreachableMsg(null);
    if (activeField === "from" || !fromId) {
      setFromId(pickedId);
      setActiveField("to");
      setQuery("");
      setActiveIdx(0);
      requestAnimationFrame(() => inputRef.current?.focus());
      return;
    }

    const res = await store.applyPathTrace(fromId, pickedId);
    if (!res.reachable) {
      const fromTitle = model.elements[fromId]?.title ?? fromId;
      const toTitle = model.elements[pickedId]?.title ?? pickedId;
      setUnreachableMsg(
        `No directed atomic call path from "${fromTitle}" to "${toTitle}" (false transitive paths through collapsed containers are excluded).`,
      );
    }
  };

  return (
    <div
      className="cmdk-backdrop"
      onClick={() => store.setPathTraceOpen(false)}
    >
      <div
        className="hud-surface cmdk-modal"
        data-testid="path-trace-modal"
        role="dialog"
        aria-label="Trace Path & Path Unfurl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="popover-header" style={{ padding: "4px 6px 2px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <RouteIcon size={14} />
            <div className="popover-title">
              Atomic Path Trace &amp; Path Unfurl
            </div>
          </div>
          <button
            type="button"
            className="hud-btn hud-btn-icon"
            aria-label="Close path trace modal"
            onClick={() => store.setPathTraceOpen(false)}
          >
            <CloseIcon />
          </button>
        </div>

        <div className="path-endpoints-bar">
          <button
            type="button"
            className={`hud-btn ${activeField === "from" ? "hud-btn-primary" : "hud-btn-subtle"}`}
            data-testid="path-from-pill"
            onClick={() => {
              setActiveField("from");
              setQuery("");
              setActiveIdx(0);
              requestAnimationFrame(() => inputRef.current?.focus());
            }}
          >
            <span>From:</span>
            <strong>{fromEl ? fromEl.title : "Pick origin…"}</strong>
          </button>
          <span className="breadcrumb-sep">⇝</span>
          <button
            type="button"
            className={`hud-btn ${activeField === "to" ? "hud-btn-primary" : "hud-btn-subtle"}`}
            data-testid="path-to-pill"
            onClick={() => {
              setActiveField("to");
              setQuery("");
              setActiveIdx(0);
              requestAnimationFrame(() => inputRef.current?.focus());
            }}
          >
            <span>To:</span>
            <strong>Pick destination…</strong>
          </button>
        </div>

        <div className="cmdk-input-wrap">
          <RouteIcon size={14} />
          <input
            ref={inputRef}
            type="text"
            className="cmdk-input"
            data-testid="path-trace-input"
            placeholder={
              activeField === "from"
                ? "Search origin element (e.g. customer)…"
                : "Search destination element to unfurl exact call path…"
            }
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIdx(0);
              setUnreachableMsg(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                store.setPathTraceOpen(false);
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                setActiveIdx((i) => Math.min(results.length - 1, i + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActiveIdx((i) => Math.max(0, i - 1));
              } else if (e.key === "Enter") {
                e.preventDefault();
                const chosen = results[activeIdx];
                if (chosen) void handlePick(chosen.element.id);
              }
            }}
          />
        </div>

        {unreachableMsg && (
          <div className="path-unreachable-banner" data-testid="path-unreachable">
            {unreachableMsg}
          </div>
        )}

        <div className="cmdk-list">
          {results.length === 0 ? (
            <div className="popover-meta" style={{ padding: "12px 10px" }}>
              No matching elements
            </div>
          ) : (
            results.map((hit, idx) => (
              <button
                key={hit.element.id}
                type="button"
                className="cmdk-item"
                data-active={idx === activeIdx ? "true" : "false"}
                onMouseEnter={() => setActiveIdx(idx)}
                onClick={() => void handlePick(hit.element.id)}
              >
                <div style={{ minWidth: 0 }}>
                  <div className="cmdk-item-title">{hit.element.title}</div>
                  <div className="cmdk-item-sub">
                    {hit.breadcrumb} · {hit.element.id}
                  </div>
                </div>
                <span className="cmdk-item-kind">{hit.element.kind}</span>
              </button>
            ))
          )}
        </div>

        <div className="cmdk-footer">
          <span>
            {activeField === "from"
              ? "↵ Set origin element"
              : "↵ Trace & Path Unfurl real atomic chain"}
          </span>
          <span>Esc Close</span>
        </div>
      </div>
    </div>
  );
}
