import { useEffect, useState } from "react";
import type { Fqn } from "@unfurl/contracts";
import type { UnfurlSnapshot, UnfurlStore } from "../../state/unfurl-store.ts";
import { ElementSearchList } from "../primitives/ElementSearchList.tsx";
import { HudButton } from "../primitives/HudPrimitives.tsx";
import { CloseIcon, RouteIcon } from "../primitives/Icons.tsx";
import { ModalDialog } from "../primitives/ModalDialog.tsx";

interface PathTraceModalProps {
  readonly snapshot: UnfurlSnapshot;
  readonly store: UnfurlStore;
}

export function PathTraceModal({ snapshot, store }: PathTraceModalProps) {
  const { model, pathTraceOpen, selectedNodeId } = snapshot;
  const [fromId, setFromId] = useState<Fqn | null>(null);
  const [activeField, setActiveField] = useState<"from" | "to">("to");
  const [resetNonce, setResetNonce] = useState(0);
  const [unreachableMsg, setUnreachableMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!pathTraceOpen) return;
    setFromId(selectedNodeId);
    setActiveField(selectedNodeId ? "to" : "from");
    setResetNonce((n) => n + 1);
    setUnreachableMsg(null);
  }, [pathTraceOpen, selectedNodeId]);

  if (!model) return null;

  const fromEl = fromId ? model.elements[fromId] : null;

  const handlePick = async (pickedId: Fqn) => {
    setUnreachableMsg(null);
    if (activeField === "from" || !fromId) {
      setFromId(pickedId);
      setActiveField("to");
      setResetNonce((n) => n + 1);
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
    <ModalDialog
      open={pathTraceOpen}
      onClose={() => store.setPathTraceOpen(false)}
      ariaLabel="Trace Path & Path Unfurl"
      testId="path-trace-modal"
    >
      <div className="popover-header popover-header-padded">
        <div className="inline-row inline-row-gap">
          <RouteIcon size={14} />
          <div className="popover-title">
            Atomic Path Trace &amp; Path Unfurl
          </div>
        </div>
        <HudButton
          iconOnly
          aria-label="Close path trace modal"
          onClick={() => store.setPathTraceOpen(false)}
        >
          <CloseIcon />
        </HudButton>
      </div>

      <div className="path-endpoints-bar">
        <HudButton
          variant={activeField === "from" ? "primary" : "subtle"}
          data-testid="path-from-pill"
          onClick={() => {
            setActiveField("from");
            setResetNonce((n) => n + 1);
          }}
        >
          <span>From:</span>
          <strong>{fromEl ? fromEl.title : "Pick origin…"}</strong>
        </HudButton>
        <span className="breadcrumb-sep">⇝</span>
        <HudButton
          variant={activeField === "to" ? "primary" : "subtle"}
          data-testid="path-to-pill"
          onClick={() => {
            setActiveField("to");
            setResetNonce((n) => n + 1);
          }}
        >
          <span>To:</span>
          <strong>Pick destination…</strong>
        </HudButton>
      </div>

      <ElementSearchList
        model={model}
        open={pathTraceOpen}
        resetKey={`${activeField}:${resetNonce}`}
        placeholder={
          activeField === "from"
            ? "Search origin element (e.g. customer)…"
            : "Search destination element to unfurl exact call path…"
        }
        inputTestId="path-trace-input"
        icon={<RouteIcon size={14} />}
        limit={16}
        banner={
          unreachableMsg ? (
            <div
              className="path-unreachable-banner"
              data-testid="path-unreachable"
            >
              {unreachableMsg}
            </div>
          ) : undefined
        }
        footerLeft={
          activeField === "from"
            ? "↵ Set origin element"
            : "↵ Trace & Path Unfurl real atomic chain"
        }
        onSelect={(id) => void handlePick(id)}
        onQueryChange={() => setUnreachableMsg(null)}
        onEscape={() => store.setPathTraceOpen(false)}
      />
    </ModalDialog>
  );
}
