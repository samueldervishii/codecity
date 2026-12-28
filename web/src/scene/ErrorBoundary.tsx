import { Component, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
  /** What broke, for the log. */
  what: string;
  /** What to show instead. */
  fallback: (error: unknown) => ReactNode;
  onError?: () => void;
}

/** Shows something else in place of a part of the page that failed, and logs the error in full. */
export class ErrorBoundary extends Component<Props, { caught: { error: unknown } | null }> {
  override state: { caught: { error: unknown } | null } = { caught: null };
  static getDerivedStateFromError(error: unknown) { return { caught: { error } }; }
  override componentDidCatch(error: unknown, { componentStack }: { componentStack?: string | null }) {
    console.error(`${this.props.what} failed.\n${describe(error)}\n${(error instanceof Error && error.stack) || ''}\nIn:${componentStack ?? ''}`);
    this.props.onError?.();
  }
  override render() {
    return this.state.caught ? this.props.fallback(this.state.caught.error) : this.props.children;
  }
}

/** The error in one line, such as "ReferenceError: pick is not defined". */
export const describe = (error: unknown): string => (error instanceof Error ? `${error.name}: ${error.message}` : String(error));
