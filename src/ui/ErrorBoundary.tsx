import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
  /** Name used in logs. */
  name?: string;
  /** Called with each caught error (diagnostics). */
  onError?: (error: Error) => void;
}

interface State {
  errored: boolean;
  key: number;
  gaveUp: boolean;
}

const WINDOW_MS = 10_000;
const MAX_FAILURES = 5;

/**
 * Keeps the overlay alive: a render error in any panel is logged and the
 * subtree is re-mounted instead of React unmounting the whole UI. After
 * repeated failures in a short time it shows a small reload button rather
 * than nothing.
 */
export class ErrorBoundary extends Component<Props, State> {
  override state: State = { errored: false, key: 0, gaveUp: false };
  private times: number[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;

  static getDerivedStateFromError(): Partial<State> {
    // Render nothing for a moment, then re-mount the subtree fresh.
    return { errored: true };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`[starfall] UI error in ${this.props.name ?? 'overlay'}:`, error, info.componentStack);
    this.props.onError?.(error);
    const now = Date.now();
    this.times = [...this.times.filter((t) => now - t < WINDOW_MS), now];
    if (this.times.length >= MAX_FAILURES) {
      this.setState({ gaveUp: true });
      return;
    }
    // Re-mount on the next tick with fresh state.
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.setState((s) => ({ key: s.key + 1, errored: false })), 50);
  }

  override componentWillUnmount(): void {
    if (this.timer) clearTimeout(this.timer);
  }

  override render(): ReactNode {
    if (this.state.gaveUp) {
      return (
        <div className="ui-fallback glass" role="alert">
          The controls hit an error.{' '}
          <button className="button" onClick={() => location.reload()}>
            Reload
          </button>
        </div>
      );
    }
    if (this.state.errored) return null;
    return <RecoverableChild key={this.state.key}>{this.props.children}</RecoverableChild>;
  }
}

/** Wrapper whose key changes to force a fresh mount after an error. */
function RecoverableChild({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
