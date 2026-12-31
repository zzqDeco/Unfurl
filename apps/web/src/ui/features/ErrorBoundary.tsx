import {
  Component,
  type CSSProperties,
  type ErrorInfo,
  type ReactNode,
} from "react";
import { toCssVariables } from "@unfurl/renderer";
import { HudButton, HudSurface } from "../primitives/HudPrimitives.tsx";

interface ErrorBoundaryProps {
  readonly children: ReactNode;
}

interface ErrorBoundaryState {
  readonly error: Error | null;
}

export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  override state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  override componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Error is rendered in the recovery banner below
  }

  private readonly handleReset = (): void => {
    if (typeof window !== "undefined") {
      window.history.replaceState(
        null,
        "",
        `${window.location.pathname}${window.location.search}`,
      );
      window.location.reload();
    }
  };

  override render(): ReactNode {
    if (this.state.error) {
      return (
        <div
          className="unfurl-shell"
          data-theme="dark"
          style={toCssVariables("dark") as CSSProperties}
        >
          <HudSurface className="status-banner" role="alert">
            <span>Canvas error: {this.state.error.message}</span>
            <HudButton
              variant="primary"
              className="status-banner-action"
              onClick={this.handleReset}
            >
              Reset View
            </HudButton>
          </HudSurface>
        </div>
      );
    }
    return this.props.children;
  }
}
