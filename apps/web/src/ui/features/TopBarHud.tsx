import { useMemo } from "react";
import type { Fqn } from "@unfurl/contracts";
import { getStrictAncestors } from "@unfurl/projection";
import type { UnfurlSnapshot, UnfurlStore } from "../../state/unfurl-store.ts";
import {
  HudButton,
  HudDivider,
  HudSurface,
  Kbd,
} from "../primitives/HudPrimitives.tsx";
import {
  ChevronDownIcon,
  CollapseIcon,
  DiffIcon,
  DownloadIcon,
  FitIcon,
  FlowLrIcon,
  FlowTbIcon,
  HelpIcon,
  LayersIcon,
  MinimapIcon,
  MoonIcon,
  RedoIcon,
  RouteIcon,
  SearchIcon,
  SunIcon,
  UndoIcon,
} from "../primitives/Icons.tsx";
import {
  PopoverMenu,
  type PopoverMenuItem,
} from "../primitives/PopoverMenu.tsx";

interface TopBarHudProps {
  readonly snapshot: UnfurlSnapshot;
  readonly store: UnfurlStore;
}

export function TopBarHud({ snapshot, store }: TopBarHudProps) {
  const {
    model,
    diffOverlay,
    state,
    theme,
    minimapVisible,
    canUndo,
    canRedo,
    viewsOpen,
    wsMenuOpen,
    staticWorkspaces,
    activeWorkspaceId,
  } = snapshot;
  const presets = model?.presets ?? [];

  const workspaceItems = useMemo<readonly PopoverMenuItem[]>(
    () =>
      staticWorkspaces.map((ws) => ({
        id: ws.id,
        label: ws.title,
        subtitle: ws.subtitle,
        active: ws.id === activeWorkspaceId,
      })),
    [staticWorkspaces, activeWorkspaceId],
  );

  const presetItems = useMemo<readonly PopoverMenuItem[]>(
    () =>
      presets.map((p) => ({
        id: p.id,
        label: p.title,
      })),
    [presets],
  );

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

  const activeWorkspace = staticWorkspaces.find(
    (w) => w.id === activeWorkspaceId,
  );
  const hasExpansionOrSpot =
    state.expandedIds.size > 0 ||
    state.spotlightId !== null ||
    state.trace != null;

  return (
    <>
      <HudSurface className="topbar-left">
        <button
          type="button"
          className="brand-btn"
          title={
            state.rootScope ? "Return to Global Scope (⌫)" : "Unfurl (F to Fit)"
          }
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

        {staticWorkspaces.length > 1 && activeWorkspace && (
          <>
            <HudDivider />
            <PopoverMenu
              open={wsMenuOpen}
              onOpenChange={(open) => store.setWsMenuOpen(open)}
              items={workspaceItems}
              onSelect={(id) => {
                store.setWsMenuOpen(false);
                void store.switchStaticWorkspace(id);
              }}
              trigger={
                <HudButton
                  blurOnClick
                  variant={wsMenuOpen ? "subtle" : "default"}
                  aria-haspopup="menu"
                  aria-expanded={wsMenuOpen}
                  data-testid="workspace-switcher"
                  title="Switch Architecture Demo Workspace"
                  onClick={() => store.setWsMenuOpen(!wsMenuOpen)}
                >
                  <span className="ws-switcher-label">
                    {activeWorkspace.title}
                  </span>
                  <ChevronDownIcon size={11} />
                </HudButton>
              }
            />
          </>
        )}

        {scopeTrail.length > 0 && (
          <nav className="breadcrumb-list" aria-label="Scope Breadcrumb">
            {scopeTrail.map((crumb, idx) => (
              <span key={crumb.id} className="inline-row">
                <span className="breadcrumb-sep">/</span>
                <HudButton
                  blurOnClick
                  className={
                    idx === scopeTrail.length - 1 ? "breadcrumb-current" : ""
                  }
                  onClick={() => void store.enterScope(crumb.id)}
                >
                  {crumb.label}
                </HudButton>
              </span>
            ))}
          </nav>
        )}

        {presets.length > 0 && (
          <>
            <HudDivider />
            <PopoverMenu
              open={viewsOpen}
              onOpenChange={(open) => store.setViewsOpen(open)}
              items={presetItems}
              onSelect={(id) => void store.applyPreset(id)}
              menuTestId="views-menu"
              numbered
              toggleKey="v"
              trigger={
                <HudButton
                  blurOnClick
                  variant={viewsOpen ? "subtle" : "default"}
                  aria-haspopup="menu"
                  aria-expanded={viewsOpen}
                  data-testid="views-menu-trigger"
                  title="Preset Views (V)"
                  onClick={() => store.setViewsOpen(!viewsOpen)}
                >
                  <LayersIcon size={13} />
                  <span>Views</span>
                  <span className="views-count">{presets.length}</span>
                  <ChevronDownIcon size={11} />
                </HudButton>
              }
            />
          </>
        )}

        {diffOverlay && (
          <>
            <HudDivider />
            <div className="diff-pill-group" data-testid="diff-summary-pill">
              <DiffIcon size={12} />
              <span className="diff-count-added">
                +{diffOverlay.summary.added}
              </span>
              <span className="diff-count-modified">
                ~{diffOverlay.summary.modified}
              </span>
              <span className="diff-count-removed">
                −{diffOverlay.summary.removed}
              </span>
              <HudButton
                blurOnClick
                variant={state.diffOnlyChanges ? "primary" : "subtle"}
                data-testid="diff-only-btn"
                title="Dim unchanged elements (M)"
                onClick={() =>
                  void store.setDiffOnlyChanges(!state.diffOnlyChanges)
                }
              >
                Only Changes
              </HudButton>
              {diffOverlay.changedNodeIds.length > 0 && (
                <>
                  <HudButton
                    blurOnClick
                    iconOnly
                    title="Previous change (⇧N)"
                    onClick={() => void store.jumpToChangedNode(true)}
                  >
                    ↑
                  </HudButton>
                  <HudButton
                    blurOnClick
                    iconOnly
                    title="Next change (N)"
                    onClick={() => void store.jumpToChangedNode(false)}
                  >
                    ↓
                  </HudButton>
                </>
              )}
            </div>
          </>
        )}
      </HudSurface>

      <HudSurface className="topbar-right">
        <HudButton
          blurOnClick
          data-testid="cmd-k-trigger"
          title="Search & Jump (/ or ⌘K)"
          onClick={() => store.setCmdKOpen(true)}
        >
          <SearchIcon size={13} />
          <Kbd>⌘K</Kbd>
        </HudButton>

        <HudButton
          blurOnClick
          iconOnly
          data-testid="path-trace-trigger"
          aria-label="Trace Path"
          title="Atomic Path Trace & Path Unfurl (P)"
          onClick={() => store.setPathTraceOpen(true)}
        >
          <RouteIcon />
        </HudButton>

        <HudButton
          blurOnClick
          iconOnly
          data-testid="export-trigger"
          aria-label="Export SVG or PNG"
          title="Export Vector SVG / 2× PNG (X)"
          onClick={() => store.setExportOpen(true)}
        >
          <DownloadIcon />
        </HudButton>

        <HudDivider />

        <HudButton
          blurOnClick
          iconOnly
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
          onClick={() =>
            void store.setDirection(
              state.direction === "RIGHT" ? "DOWN" : "RIGHT",
            )
          }
        >
          {state.direction === "RIGHT" ? <FlowLrIcon /> : <FlowTbIcon />}
        </HudButton>

        <HudButton
          blurOnClick
          iconOnly
          aria-label="Fit"
          title="Fit to screen (F)"
          onClick={() => store.fitView()}
        >
          <FitIcon />
        </HudButton>

        <HudButton
          blurOnClick
          iconOnly
          variant={minimapVisible ? "subtle" : "default"}
          data-testid="minimap-toggle"
          aria-label="Toggle Minimap"
          aria-pressed={minimapVisible}
          title={
            minimapVisible
              ? "Hide Minimap Radar (M / ⇧M)"
              : "Show Minimap Radar (M / ⇧M)"
          }
          onClick={() => store.toggleMinimap()}
        >
          <MinimapIcon />
        </HudButton>

        {hasExpansionOrSpot && (
          <HudButton
            blurOnClick
            iconOnly
            aria-label="Collapse All"
            title="Collapse all (⇧C)"
            onClick={() => void store.collapseAll()}
          >
            <CollapseIcon />
          </HudButton>
        )}

        {(canUndo || canRedo) && (
          <>
            <HudDivider />
            {canUndo && (
              <HudButton
                blurOnClick
                iconOnly
                aria-label="Undo"
                title="Undo (⌘Z)"
                onClick={() => void store.undo()}
              >
                <UndoIcon />
              </HudButton>
            )}
            {canRedo && (
              <HudButton
                blurOnClick
                iconOnly
                aria-label="Redo"
                title="Redo (⇧⌘Z)"
                onClick={() => void store.redo()}
              >
                <RedoIcon />
              </HudButton>
            )}
          </>
        )}

        <HudDivider />

        <HudButton
          blurOnClick
          iconOnly
          aria-label="Toggle Theme"
          title={
            theme === "dark"
              ? "Switch to Warm Paper Light (T)"
              : "Switch to Matte Ink Dark (T)"
          }
          onClick={() => store.setTheme(theme === "dark" ? "light" : "dark")}
        >
          {theme === "dark" ? <SunIcon /> : <MoonIcon />}
        </HudButton>

        <HudButton
          blurOnClick
          iconOnly
          aria-label="Keyboard Shortcuts"
          title="Keyboard Shortcuts (?)"
          onClick={() => store.setHelpOpen(!snapshot.helpOpen)}
        >
          <HelpIcon />
        </HudButton>
      </HudSurface>
    </>
  );
}
