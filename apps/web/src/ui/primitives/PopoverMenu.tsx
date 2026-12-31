import { useEffect, useRef, useState, type ReactNode } from "react";

export interface PopoverMenuItem {
  readonly id: string;
  readonly label: string;
  readonly subtitle?: string;
  readonly active?: boolean;
}

export interface PopoverMenuProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly items: readonly PopoverMenuItem[];
  readonly onSelect: (id: string) => void;
  readonly trigger: ReactNode;
  readonly menuTestId?: string;
  readonly numbered?: boolean;
  readonly toggleKey?: string;
}

/**
 * Reusable anchored dropdown menu with click-outside dismissal and pure-keyboard
 * navigation (`↑`/`↓`, `j`/`k`, `1–9`, `Enter`, `Escape`).
 */
export function PopoverMenu({
  open,
  onOpenChange,
  items,
  onSelect,
  trigger,
  menuTestId,
  numbered = false,
  toggleKey,
}: PopoverMenuProps) {
  const [activeIdx, setActiveIdx] = useState(0);
  const anchorRef = useRef<HTMLDivElement | null>(null);

  const itemsRef = useRef(items);
  itemsRef.current = items;

  useEffect(() => {
    if (!open) return;
    const preselected = itemsRef.current.findIndex((i) => i.active);
    setActiveIdx(preselected >= 0 ? preselected : 0);
  }, [open]);

  useEffect(() => {
    if (!open) return;

    const onPointerDown = (e: MouseEvent) => {
      if (anchorRef.current && !anchorRef.current.contains(e.target as Node)) {
        onOpenChange(false);
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (
        e.key === "Escape" ||
        (toggleKey && e.key.toLowerCase() === toggleKey.toLowerCase())
      ) {
        e.preventDefault();
        onOpenChange(false);
      } else if (e.key === "ArrowDown" || e.key.toLowerCase() === "j") {
        e.preventDefault();
        setActiveIdx((i) => Math.min(items.length - 1, i + 1));
      } else if (e.key === "ArrowUp" || e.key.toLowerCase() === "k") {
        e.preventDefault();
        setActiveIdx((i) => Math.max(0, i - 1));
      } else if (e.key === "Enter") {
        e.preventDefault();
        const chosen = items[activeIdx];
        if (chosen) {
          onSelect(chosen.id);
        }
      } else if (numbered && e.key >= "1" && e.key <= "9") {
        const idx = Number.parseInt(e.key, 10) - 1;
        const chosen = items[idx];
        if (chosen) {
          e.preventDefault();
          onSelect(chosen.id);
        }
      }
    };

    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, items, activeIdx, numbered, toggleKey, onOpenChange, onSelect]);

  return (
    <div className="views-anchor" ref={anchorRef}>
      {trigger}
      {open && (
        <div
          className="hud-surface views-menu"
          role="menu"
          data-testid={menuTestId}
        >
          {items.map((item, idx) => (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              className={`views-menu-item ${item.subtitle ? "ws-menu-item" : ""}`}
              data-active={idx === activeIdx ? "true" : "false"}
              onMouseEnter={() => setActiveIdx(idx)}
              onClick={() => onSelect(item.id)}
            >
              {numbered && (
                <span className="views-menu-index">
                  {idx < 9 ? idx + 1 : "·"}
                </span>
              )}
              {item.subtitle ? (
                <>
                  <div className="ws-menu-title">{item.label}</div>
                  <div className="ws-menu-sub">{item.subtitle}</div>
                </>
              ) : (
                <span>{item.label}</span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
