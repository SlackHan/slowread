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
