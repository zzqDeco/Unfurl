import { useEffect, type ReactNode } from "react";

export interface ModalDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly ariaLabel?: string;
  readonly testId?: string;
  readonly className?: string;
  readonly closeKeys?: readonly string[];
  readonly children: ReactNode;
}

/**
 * Shared floating dialog primitive with backdrop dismissal, click-stop isolation,
 * and declarative Escape / toggle-key dismissal.
 */
export function ModalDialog({
  open,
  onClose,
  ariaLabel,
  testId,
  className = "cmdk-modal",
  closeKeys = ["Escape"],
  children,
}: ModalDialogProps) {
  useEffect(() => {
    if (!open || closeKeys.length === 0) return;
    const keySet = new Set(closeKeys);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (keySet.has(e.key)) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose, closeKeys]);

  if (!open) return null;

  return (
    <div className="cmdk-backdrop" onClick={onClose}>
      <div
        className={`hud-surface ${className}`}
        data-testid={testId}
        role="dialog"
        aria-label={ariaLabel}
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  );
}
