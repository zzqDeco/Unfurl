import type { UnfurlSnapshot, UnfurlStore } from "../state/unfurl-store.ts";
import { CloseIcon } from "./Icons.tsx";

interface ShortcutSheetModalProps {
  readonly snapshot: UnfurlSnapshot;
  readonly store: UnfurlStore;
}

interface ShortcutRow {
  readonly keys: readonly string[];
  readonly label: string;
}

const SHORTCUT_GROUPS: ReadonlyArray<{
  readonly title: string;
  readonly rows: readonly ShortcutRow[];
}> = [
  {
    title: "Canvas Pan & Zoom",
    rows: [
      { keys: ["↑", "↓", "←", "→"], label: "Pan canvas smoothly (⇧ for 2×)" },
      { keys: ["⇧", "H", "J", "K", "L"], label: "Home-row smooth canvas pan" },
      { keys: ["Space", "Drag"], label: "Temporary hand tool pan" },
      { keys: ["+", "-", "0"], label: "Zoom in / out / reset 100%" },
      { keys: ["F"], label: "Fit diagram to screen" },
    ],
  },
  {
    title: "Spatial & Tree Navigation",
    rows: [
      { keys: ["H", "J", "K", "L"], label: "Move focus Left / Down / Up / Right" },
      { keys: ["Tab", "⇧Tab"], label: "Cycle visible nodes or edges" },
      { keys: ["["], label: "Climb focus to parent container" },
      { keys: ["]"], label: "Step into first child" },
    ],
  },
  {
    title: "Unfurl, Trace & Diff Analysis",
    rows: [
      { keys: ["Enter", "O"], label: "Unfurl / Refurl node (or edge endpoints)" },
      { keys: ["⌥", "Enter"], label: "Recursively unfurl subtree" },
      { keys: ["C", "⇧C"], label: "Collapse current / Collapse all" },
      { keys: ["E", "⇧E"], label: "Cycle edges → Enter to unfurl endpoints" },
      { keys: ["S"], label: "Toggle 1-Hop Spotlight" },
      { keys: ["A"], label: "Cycle multi-hop Blast Radius (→ / ← / ↔)" },
      { keys: ["P"], label: "Atomic Path Trace & Path Unfurl" },
      { keys: ["M", "N", "⇧N"], label: "Diff: Only Changes · Next / Prev change" },
    ],
  },
  {
    title: "Search, Export & Workspace",
    rows: [
      { keys: ["/", "⌘K"], label: "Jump & unfurl to any element" },
      { keys: ["V"], label: "Open Views menu (↑↓ / 1–9 / ↵)" },
      { keys: ["X"], label: "Export Vector SVG / 2× PNG" },
      { keys: ["G"], label: "Jump to source file (in IDE / VS Code)" },
      { keys: ["⌘", "Enter"], label: "Focus container as root scope" },
      { keys: ["⌫"], label: "Exit scope one level up" },
      { keys: ["D", "T", "I"], label: "Direction · Theme · Inspector" },
      { keys: ["⌘Z", "⇧⌘Z"], label: "Undo / Redo" },
    ],
  },
];

export function ShortcutSheetModal({
  snapshot,
  store,
}: ShortcutSheetModalProps) {
  if (!snapshot.helpOpen) return null;

  return (
    <div
      className="cmdk-backdrop"
      onClick={() => store.setHelpOpen(false)}
    >
      <div
        className="hud-surface shortcut-modal"
        data-testid="shortcut-modal"
        role="dialog"
        aria-label="Keyboard Shortcuts"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="popover-header" style={{ marginBottom: 4 }}>
          <div>
            <div className="popover-title">Keyboard Workflow</div>
            <div className="popover-meta">
              100% mouse-free architecture exploration
            </div>
          </div>
          <button
            type="button"
            className="hud-btn hud-btn-icon"
            aria-label="Close shortcuts"
            onClick={() => store.setHelpOpen(false)}
          >
            <CloseIcon />
          </button>
        </div>

        <div className="shortcut-grid">
          {SHORTCUT_GROUPS.map((group) => (
            <section key={group.title} className="shortcut-group">
              <h4 className="shortcut-group-title">{group.title}</h4>
              <div className="shortcut-rows">
                {group.rows.map((row) => (
                  <div key={row.label} className="shortcut-row">
                    <span className="shortcut-label">{row.label}</span>
                    <span className="shortcut-keys">
                      {row.keys.map((k) => (
                        <kbd key={k} className="kbd-hint">
                          {k}
                        </kbd>
                      ))}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
