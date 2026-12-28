import { useEffect, useMemo, useRef, useState } from "react";
import { searchArchElements } from "@unfurl/projection";
import type { UnfurlSnapshot, UnfurlStore } from "../state/unfurl-store.ts";
import { SearchIcon } from "./Icons.tsx";

interface CommandSearchModalProps {
  readonly snapshot: UnfurlSnapshot;
  readonly store: UnfurlStore;
}

export function CommandSearchModal({
  snapshot,
  store,
}: CommandSearchModalProps) {
  const { model, cmdKOpen } = snapshot;
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (cmdKOpen) {
      setQuery("");
      setActiveIndex(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [cmdKOpen]);

  const results = useMemo(() => {
    if (!model) return [];
    return searchArchElements(model, query, 18);
  }, [model, query]);

  if (!cmdKOpen || !model) return null;

  const selectResult = (idx: number) => {
    const item = results[idx];
    if (!item) return;
    void store.revealAndFocusNode(item.element.id);
  };

  return (
    <div
      className="cmdk-backdrop"
      onClick={() => store.setCmdKOpen(false)}
    >
      <div
        className="hud-surface cmdk-modal"
        data-testid="cmd-k-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="cmdk-input-wrap">
          <SearchIcon size={15} />
          <input
            ref={inputRef}
            type="text"
            className="cmdk-input"
            data-testid="cmd-k-input"
            placeholder="Jump & unfurl to any element…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                store.setCmdKOpen(false);
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                setActiveIndex((i) => Math.min(results.length - 1, i + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActiveIndex((i) => Math.max(0, i - 1));
              } else if (e.key === "Enter") {
                e.preventDefault();
                selectResult(activeIndex);
              }
            }}
          />
        </div>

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
                data-active={idx === activeIndex ? "true" : "false"}
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => selectResult(idx)}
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
          <span>↑↓ Select · ↵ Unfurl & Focus</span>
          <span>? Shortcuts · Esc Close</span>
        </div>
      </div>
    </div>
  );
}
