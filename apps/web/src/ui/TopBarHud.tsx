import { useEffect, useRef, useState } from "react";
import type { Fqn } from "@unfurl/contracts";
import { getStrictAncestors } from "@unfurl/projection";
import type { UnfurlSnapshot, UnfurlStore } from "../state/unfurl-store.ts";
import {
  ChevronDownIcon,
  CollapseIcon,
  FitIcon,
  FlowLrIcon,
  FlowTbIcon,
  HelpIcon,
  LayersIcon,
  MoonIcon,
  RedoIcon,
  SearchIcon,
  SunIcon,
  UndoIcon,
} from "./Icons.tsx";

interface TopBarHudProps {
  readonly snapshot: UnfurlSnapshot;
  readonly store: UnfurlStore;
}

export function TopBarHud({ snapshot, store }: TopBarHudProps) {
  const { model, state, theme, canUndo, canRedo, viewsOpen } = snapshot;
  const [activeViewIdx, setActiveViewIdx] = useState(0);
  const viewsMenuRef = useRef<HTMLDivElement | null>(null);
  const presets = model?.presets ?? [];

  useEffect(() => {
    if (viewsOpen) {
      setActiveViewIdx(0);
    }
  }, [viewsOpen]);

  useEffect(() => {
    if (!viewsOpen) return;

    const onPointerDown = (e: MouseEvent) => {
      if (
        viewsMenuRef.current &&
        !viewsMenuRef.current.contains(e.target as Node)
      ) {
        store.setViewsOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" || e.key.toLowerCase() === "v") {
        e.preventDefault();
        store.setViewsOpen(false);
      } else if (e.key === "ArrowDown" || e.key.toLowerCase() === "j") {
        e.preventDefault();
        setActiveViewIdx((i) => Math.min(presets.length - 1, i + 1));
      } else if (e.key === "ArrowUp" || e.key.toLowerCase() === "k") {
        e.preventDefault();
        setActiveViewIdx((i) => Math.max(0, i - 1));
      } else if (e.key === "Enter") {
        e.preventDefault();
        const chosen = presets[activeViewIdx];
        if (chosen) void store.applyPreset(chosen.id);
      } else if (e.key >= "1" && e.key <= "9") {
        const idx = Number.parseInt(e.key, 10) - 1;
        const chosen = presets[idx];
        if (chosen) {
          e.preventDefault();
          void store.applyPreset(chosen.id);
        }
      }
    };

    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [viewsOpen, presets, activeViewIdx, store]);

  const scopeTrail: Array<{ id: Fqn; label: string }> = [];
  if (model && state.rootScope) {
    const ancestors = getStrictAncestors(model, state.rootScope).reverse();
    for (const ancId of ancestors) {
      scopeTrail.push({
        id: ancId,
        label: model.elements[ancId]?.title ?? ancId,
      });
    }
    scopeTrail.push({
      id: state.rootScope,
      label: model.elements[state.rootScope]?.title ?? state.rootScope,
    });
  }

  const hasExpansionOrSpot =
    state.expandedIds.size > 0 || state.spotlightId !== null;

  return (
    <>
      <div className="hud-surface topbar-left">
        <button
          type="button"
          className="brand-btn"
          title={state.rootScope ? "Return to Global Scope (⌫)" : "Unfurl (F to Fit)"}
          onClick={(e) => {
            e.currentTarget.blur();
            if (state.rootScope) {
              void store.enterScope(null);
            } else {
              store.fitView();
            }
          }}
        >
          <span className="brand-mark" />
          Unfurl
        </button>

        {scopeTrail.length > 0 && (
          <nav className="breadcrumb-list" aria-label="Scope Breadcrumb">
            {scopeTrail.map((crumb, idx) => (
              <span
                key={crumb.id}
                style={{ display: "inline-flex", alignItems: "center" }}
              >
                <span className="breadcrumb-sep">/</span>
                <button
                  type="button"
                  className={`hud-btn ${idx === scopeTrail.length - 1 ? "breadcrumb-current" : ""}`}
                  onClick={(e) => {
                    e.currentTarget.blur();
                    void store.enterScope(crumb.id);
                  }}
                >
                  {crumb.label}
                </button>
              </span>
            ))}
          </nav>
        )}

        {presets.length > 0 && (
          <>
            <span className="hud-divider" />
            <div className="views-anchor" ref={viewsMenuRef}>
              <button
                type="button"
                className={`hud-btn ${viewsOpen ? "hud-btn-subtle" : ""}`}
                aria-haspopup="menu"
                aria-expanded={viewsOpen}
                data-testid="views-menu-trigger"
                title="Preset Views (V)"
                onClick={(e) => {
                  e.currentTarget.blur();
                  store.setViewsOpen(!viewsOpen);
                }}
              >
                <LayersIcon size={13} />
                <span>Views</span>
                <span className="views-count">{presets.length}</span>
                <ChevronDownIcon size={11} />
              </button>

              {viewsOpen && (
                <div
                  className="hud-surface views-menu"
                  role="menu"
                  data-testid="views-menu"
                >
                  {presets.map((p, idx) => (
                    <button
                      key={p.id}
                      type="button"
                      role="menuitem"
                      className="views-menu-item"
                      data-active={idx === activeViewIdx ? "true" : "false"}
                      onMouseEnter={() => setActiveViewIdx(idx)}
                      onClick={() => void store.applyPreset(p.id)}
                    >
                      <span className="views-menu-index">
                        {idx < 9 ? idx + 1 : "·"}
                      </span>
                      <span>{p.title}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </div>

      <div className="hud-surface topbar-right">
        <button
          type="button"
          className="hud-btn"
          data-testid="cmd-k-trigger"
          title="Search & Jump (/ or ⌘K)"
          onClick={(e) => {
            e.currentTarget.blur();
            store.setCmdKOpen(true);
          }}
        >
          <SearchIcon size={13} />
          <span className="kbd-hint">⌘K</span>
        </button>

        <span className="hud-divider" />

        <button
          type="button"
          className="hud-btn hud-btn-icon"
          aria-label={
            state.direction === "RIGHT"
              ? "Switch to Top-Bottom Layout"
              : "Switch to Left-Right Layout"
          }
          title={
            state.direction === "RIGHT"
              ? "Layout: Left → Right (D)"
              : "Layout: Top → Bottom (D)"
          }
          onClick={(e) => {
            e.currentTarget.blur();
            void store.setDirection(state.direction === "RIGHT" ? "DOWN" : "RIGHT");
          }}
        >
          {state.direction === "RIGHT" ? <FlowLrIcon /> : <FlowTbIcon />}
        </button>

        <button
          type="button"
          className="hud-btn hud-btn-icon"
          aria-label="Fit"
          title="Fit to screen (F)"
          onClick={(e) => {
            e.currentTarget.blur();
            store.fitView();
          }}
        >
          <FitIcon />
        </button>

        {hasExpansionOrSpot && (
          <button
            type="button"
            className="hud-btn hud-btn-icon"
            aria-label="Collapse All"
            title="Collapse all (⇧C)"
            onClick={(e) => {
              e.currentTarget.blur();
              void store.collapseAll();
            }}
          >
            <CollapseIcon />
          </button>
        )}

        {(canUndo || canRedo) && (
          <>
            <span className="hud-divider" />
            {canUndo && (
              <button
                type="button"
                className="hud-btn hud-btn-icon"
                aria-label="Undo"
                title="Undo (⌘Z)"
                onClick={(e) => {
                  e.currentTarget.blur();
                  void store.undo();
                }}
              >
                <UndoIcon />
              </button>
            )}
            {canRedo && (
              <button
                type="button"
                className="hud-btn hud-btn-icon"
                aria-label="Redo"
                title="Redo (⇧⌘Z)"
                onClick={(e) => {
                  e.currentTarget.blur();
                  void store.redo();
                }}
              >
                <RedoIcon />
              </button>
            )}
          </>
        )}

        <span className="hud-divider" />

        <button
          type="button"
          className="hud-btn hud-btn-icon"
          aria-label="Toggle Theme"
          title={
            theme === "dark"
              ? "Switch to Warm Paper Light (T)"
              : "Switch to Matte Ink Dark (T)"
          }
          onClick={(e) => {
            e.currentTarget.blur();
            store.setTheme(theme === "dark" ? "light" : "dark");
          }}
        >
          {theme === "dark" ? <SunIcon /> : <MoonIcon />}
        </button>

        <button
          type="button"
          className="hud-btn hud-btn-icon"
          aria-label="Keyboard Shortcuts"
          title="Keyboard Shortcuts (?)"
          onClick={(e) => {
            e.currentTarget.blur();
            store.setHelpOpen(!snapshot.helpOpen);
          }}
        >
          <HelpIcon />
        </button>
      </div>
    </>
  );
}
