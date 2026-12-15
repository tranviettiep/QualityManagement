import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { isChunkLoadError, tryReloadForStaleChunk } from '../../utils/lazyWithReload';

export interface ErrorBoundaryProps {
  children: React.ReactNode;
  resetKey?: string | number;
  fallbackTitle?: string;
  onReset?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string | null;
  isChunkError: boolean;
}

export class ErrorBoundary extends React.Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: null,
      isChunkError: false,
    };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Đã xảy ra lỗi không mong muốn.',
      isChunkError: isChunkLoadError(error),
    };
  }

  override componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('[VICO QMS ErrorBoundary]', error, info.componentStack);
    if (isChunkLoadError(error)) {
      tryReloadForStaleChunk();
    }
  }

  override componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, errorMessage: null, isChunkError: false });
    }
  }

  private handleRetry = (): void => {
    if (this.state.isChunkError && typeof window !== 'undefined') {
      window.location.reload();
      return;
    }
    this.setState({ hasError: false, errorMessage: null, isChunkError: false });
    this.props.onReset?.();
  };

  override render(): React.ReactNode {
    if (this.state.hasError) {
      const heading = this.state.isChunkError
        ? 'Hệ thống vừa có bản cập nhật mới'
        : this.props.fallbackTitle ||
          'Không thể hiển thị phân hệ này do lỗi giao diện';
      const subtitle = this.state.isChunkError
        ? "Trình duyệt đang giữ phiên bản giao diện cũ hoặc mất kết nối tạm thời. Bấm 'Tải lại trang' để nạp bản mới nhất."
        : 'Các phân hệ khác vẫn hoạt động bình thường. Bạn có thể bấm Thử lại hoặc chuyển sang phân hệ khác trên thanh điều hướng.';

      return (
        <div
          role="alert"
          className="rounded-xl border p-6 max-w-xl mx-auto my-8 space-y-4"
          style={{
            backgroundColor: 'var(--vico-bg-surface)',
            borderColor: 'var(--vico-border)',
            color: 'var(--vico-text-primary)',
            boxShadow: 'var(--vico-shadow-sm)',
          }}
        >
          <div className="flex items-start gap-3">
            <span
              className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
              style={{
                backgroundColor: 'var(--vico-danger-soft)',
                color: 'var(--vico-danger)',
              }}
            >
              <AlertTriangle className="w-5 h-5" aria-hidden="true" />
            </span>
            <div className="min-w-0 space-y-1">
              <h2
                className="text-base font-bold"
                style={{ color: 'var(--vico-text-primary)' }}
              >
                {heading}
              </h2>
              <p
                className="text-xs leading-relaxed"
                style={{ color: 'var(--vico-text-muted)' }}
              >
                {subtitle}
              </p>
            </div>
          </div>

          {this.state.errorMessage && (
            <div
              className="rounded-lg border px-3 py-2 text-xs font-mono break-words"
              style={{
                backgroundColor: 'var(--vico-bg-elevated)',
                borderColor: 'var(--vico-border)',
                color: 'var(--vico-danger-text)',
              }}
            >
              {this.state.errorMessage}
            </div>
          )}

          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={this.handleRetry}
              className="vico-btn-primary px-4 py-2 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 min-h-[38px]"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{this.state.isChunkError ? 'Tải lại trang' : 'Thử lại'}</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
