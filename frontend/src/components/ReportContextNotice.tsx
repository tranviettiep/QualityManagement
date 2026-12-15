import React from 'react';

interface Props {
  ready: boolean;
  loadError: string | null;
  onRetry: () => void;
}

/** Thông báo khi phiếu của ngày/ca đang chọn chưa nạp xong (BM.04.02 / BM.04.03). */
export const ReportContextNotice: React.FC<Props> = ({ ready, loadError, onRetry }) => {
  if (ready) return null;
  if (!loadError) {
    return (
      <div
        role="status"
        className="px-3 py-2.5 rounded-xl border text-xs font-medium"
        style={{
          backgroundColor: 'var(--vico-bg-muted)',
          borderColor: 'var(--vico-border)',
          color: 'var(--vico-text-secondary)',
        }}
      >
        Đang nạp phiếu của ngày và ca đã chọn...
      </div>
    );
  }
  return (
    <div
      role="alert"
      className="px-3 py-2.5 rounded-xl border text-xs font-medium flex items-center justify-between gap-3"
      style={{
        backgroundColor: 'var(--vico-danger-soft)',
        borderColor: 'var(--vico-danger)',
        color: 'var(--vico-danger-text)',
      }}
    >
      <span className="break-words min-w-0">
        Chưa nạp được phiếu của ngày và ca đã chọn nên tạm khóa nhập liệu: {loadError}
      </span>
      <button type="button" onClick={onRetry} className="vico-hit underline font-semibold shrink-0">
        Thử lại
      </button>
    </div>
  );
};
