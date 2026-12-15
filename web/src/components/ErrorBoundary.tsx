import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
  sectionName?: string;
  fullScreen?: boolean;
  resetKey?: string;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: '',
    };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Terjadi kesalahan rendering tak terduga.',
    };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    console.error(
      `[MineSafeDrive ErrorBoundary${this.props.sectionName ? `: ${this.props.sectionName}` : ''}]`,
      error,
      errorInfo.componentStack
    );
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, errorMessage: '' });
    }
  }

  handleRetry = (): void => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const wrapperClass = this.props.fullScreen
      ? 'min-h-screen flex items-center justify-center p-6 bg-canvas text-ink'
      : 'my-6 flex items-center justify-center p-6';

    return (
      <div className={wrapperClass}>
        <div className="w-full max-w-lg rounded-modal bg-surface border border-critical-line shadow-modal p-6">
          <div className="flex items-start gap-3">
            <div className="p-2.5 rounded-control bg-critical-soft text-critical border border-critical-line shrink-0">
              <AlertTriangle className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="text-base font-bold text-ink">
                {this.props.sectionName
                  ? `Terjadi gangguan pada ${this.props.sectionName}`
                  : 'Terjadi gangguan tampilan'}
              </h2>
              <p className="mt-1 text-xs text-ink-secondary leading-relaxed">
                Komponen ini mengalami kesalahan saat memproses data. Bagian lain dari platform tetap aman dan tidak terdampak.
              </p>
              {this.state.errorMessage && (
                <div className="mt-3 px-3 py-2 rounded-lg bg-surface-subtle border border-line font-mono text-[11px] text-critical break-words">
                  {this.state.errorMessage}
                </div>
              )}
              <div className="mt-4 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={this.handleRetry}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-control text-xs font-semibold bg-accent-solid hover:bg-accent-hover text-white transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  Coba Muat Ulang Bagian Ini
                </button>
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-control text-xs font-semibold bg-surface-subtle hover:border-line-strong text-ink border border-line transition-colors cursor-pointer"
                >
                  Muat Ulang Halaman
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }
}

export default ErrorBoundary;
