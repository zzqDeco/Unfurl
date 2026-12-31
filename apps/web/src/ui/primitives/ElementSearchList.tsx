import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ArchModel, Fqn } from "@unfurl/contracts";
import { searchArchElements } from "@unfurl/projection";

export interface ElementSearchListProps {
  readonly model: ArchModel;
  readonly open: boolean;
  readonly resetKey?: string | number;
  readonly placeholder: string;
  readonly inputTestId: string;
  readonly icon: ReactNode;
  readonly limit?: number;
  readonly banner?: ReactNode;
  readonly footerLeft: string;
  readonly footerRight?: string;
  readonly onSelect: (id: Fqn) => void;
  readonly onQueryChange?: (query: string) => void;
  readonly onEscape: () => void;
}

/**
 * Reusable keyboard-first fuzzy architecture element picker shared by
 * Command Search (`/` / `⌘K`) and Atomic Path Trace (`P`).
 */
export function ElementSearchList({
  model,
  open,
  resetKey,
  placeholder,
  inputTestId,
  icon,
  limit = 18,
  banner,
  footerLeft,
  footerRight = "Esc Close",
  onSelect,
  onQueryChange,
  onEscape,
}: ElementSearchListProps) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActiveIndex(0);
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [open, resetKey]);

  const results = useMemo(
    () => searchArchElements(model, query, limit),
    [model, query, limit],
  );

  const pickAt = (idx: number) => {
    const item = results[idx];
    if (item) {
      onSelect(item.element.id);
    }
  };

  return (
    <>
      <div className="cmdk-input-wrap">
        {icon}
        <input
          ref={inputRef}
          type="text"
          className="cmdk-input"
          data-testid={inputTestId}
          placeholder={placeholder}
          value={query}
          onChange={(e) => {
            const next = e.target.value;
            setQuery(next);
            setActiveIndex(0);
            onQueryChange?.(next);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              onEscape();
            } else if (e.key === "ArrowDown") {
              e.preventDefault();
              setActiveIndex((i) => Math.min(results.length - 1, i + 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActiveIndex((i) => Math.max(0, i - 1));
            } else if (e.key === "Enter") {
              e.preventDefault();
              pickAt(activeIndex);
            }
          }}
        />
      </div>

      {banner}

      <div className="cmdk-list">
        {results.length === 0 ? (
          <div className="popover-meta popover-empty">No matching elements</div>
        ) : (
          results.map((hit, idx) => (
            <button
              key={hit.element.id}
              type="button"
              className="cmdk-item"
              data-active={idx === activeIndex ? "true" : "false"}
              onMouseEnter={() => setActiveIndex(idx)}
              onClick={() => pickAt(idx)}
            >
              <div className="truncate-col">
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
        <span>{footerLeft}</span>
        <span>{footerRight}</span>
      </div>
    </>
  );
}
