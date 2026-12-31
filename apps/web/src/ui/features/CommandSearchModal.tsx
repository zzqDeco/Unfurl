import type { UnfurlSnapshot, UnfurlStore } from "../../state/unfurl-store.ts";
import { ElementSearchList } from "../primitives/ElementSearchList.tsx";
import { SearchIcon } from "../primitives/Icons.tsx";
import { ModalDialog } from "../primitives/ModalDialog.tsx";

interface CommandSearchModalProps {
  readonly snapshot: UnfurlSnapshot;
  readonly store: UnfurlStore;
}

export function CommandSearchModal({
  snapshot,
  store,
}: CommandSearchModalProps) {
  const { model, cmdKOpen } = snapshot;
  if (!model) return null;

  return (
    <ModalDialog
      open={cmdKOpen}
      onClose={() => store.setCmdKOpen(false)}
      ariaLabel="Search and jump to element"
      testId="cmd-k-modal"
    >
      <ElementSearchList
        model={model}
        open={cmdKOpen}
        placeholder="Jump & unfurl to any element…"
        inputTestId="cmd-k-input"
        icon={<SearchIcon size={15} />}
        limit={18}
        footerLeft="↑↓ Select · ↵ Unfurl & Focus"
        footerRight="? Shortcuts · Esc Close"
        onSelect={(id) => void store.revealAndFocusNode(id)}
        onEscape={() => store.setCmdKOpen(false)}
      />
    </ModalDialog>
  );
}
