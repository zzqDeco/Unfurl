import type {
  ButtonHTMLAttributes,
  HTMLAttributes,
  ReactNode,
} from "react";

export type HudButtonVariant = "default" | "primary" | "subtle";

export interface HudButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement> {
  readonly variant?: HudButtonVariant;
  readonly iconOnly?: boolean;
  /** Blurs toolbar buttons after click so Space/Enter stay routed to the canvas. */
  readonly blurOnClick?: boolean;
}

export function HudButton({
  variant = "default",
  iconOnly = false,
  blurOnClick = false,
  className = "",
  onClick,
  type = "button",
  ...rest
}: HudButtonProps) {
  const classes = [
    "hud-btn",
    variant === "primary" ? "hud-btn-primary" : "",
    variant === "subtle" ? "hud-btn-subtle" : "",
    iconOnly ? "hud-btn-icon" : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <button
      type={type}
      className={classes}
      onClick={(e) => {
        if (blurOnClick) e.currentTarget.blur();
        onClick?.(e);
      }}
      {...rest}
    />
  );
}

export function HudSurface({
  className = "",
  ...rest
}: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={className ? `hud-surface ${className}` : "hud-surface"}
      {...rest}
    />
  );
}

export function HudDivider() {
  return <span className="hud-divider" aria-hidden="true" />;
}

export function Kbd({ children }: { readonly children: ReactNode }) {
  return <kbd className="kbd-hint">{children}</kbd>;
}

export type SemanticBadgeTone =
  | "added"
  | "modified"
  | "removed"
  | "upstream"
  | "downstream"
  | "path"
  | "neutral";

export function SemanticBadge({
  tone,
  children,
  testId,
}: {
  readonly tone: SemanticBadgeTone;
  readonly children: ReactNode;
  readonly testId?: string;
}) {
  return (
    <span
      className={`semantic-badge semantic-badge-${tone}`}
      data-testid={testId}
    >
      {children}
    </span>
  );
}
