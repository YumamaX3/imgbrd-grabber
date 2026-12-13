import type { ErrorInfo, ReactNode } from 'react';
import { Component } from 'react';
import { CircleAlert } from 'lucide-react';
import { Button } from './Button';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/** Catches render-time errors anywhere below it and offers a recovery path. */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Render error caught by boundary', error, info.componentStack);
  }

  override render(): ReactNode {
    if (!this.state.error) return this.props.children;
    return (
      <div className="flex min-h-[60dvh] items-center justify-center p-6">
        <div className="flex max-w-md flex-col items-center gap-4 rounded-xl border border-border bg-surface p-8 text-center shadow-[var(--app-shadow)]">
          <CircleAlert className="size-10 text-danger" aria-hidden="true" />
          <div className="flex flex-col gap-1">
            <h1 className="text-xl font-semibold text-fg">The view hit rough water</h1>
            <p className="text-sm text-fg-muted">
              An unexpected error interrupted rendering. Reloading usually rights the ship.
            </p>
          </div>
          <pre className="max-h-32 w-full overflow-auto rounded-md bg-surface-2 p-3 text-left text-xs text-fg-muted">
            {this.state.error.message}
          </pre>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => this.setState({ error: null })}>
              Try again
            </Button>
            <Button variant="primary" onClick={() => window.location.reload()}>
              Reload app
            </Button>
          </div>
        </div>
      </div>
    );
  }
}
