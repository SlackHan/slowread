import { Component } from 'react';
import type { ErrorInfo, ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = {
    hasError: false,
    message: '',
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error.message || '发生了未预期的界面错误',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[ErrorBoundary]', error, info.componentStack);
  }

  private handleReload = () => {
    window.location.reload();
  };

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <main className="sheet">
          <div className="sheet-state" role="alert">
            <svg
              className="sheet-state-emblem"
              width="36"
              height="36"
              viewBox="0 0 36 36"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M9.5 6.5h11.5L27.5 13V28a1.5 1.5 0 0 1-1.5 1.5H9.5A1.5 1.5 0 0 1 8 28V8a1.5 1.5 0 0 1 1.5-1.5Z" />
              <path d="M21 6.5V12a1 1 0 0 0 1 1h5.5" />
              <path d="M13 18.5h10" />
              <path d="M13 23h6.5" />
            </svg>
            <h1 className="sheet-state-title">纸面暂歇</h1>
            <p className="sheet-state-desc">
              {this.state.message}。你的本地译文存档不受影响。
            </p>
            <button
              type="button"
              className="pill-primary"
              onClick={this.handleReload}
            >
              重新展开
            </button>
          </div>
        </main>
      );
    }
    return this.props.children;
  }
}
