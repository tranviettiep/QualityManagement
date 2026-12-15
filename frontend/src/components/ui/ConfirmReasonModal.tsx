import React, { useEffect, useId, useState } from 'react';
import { AlertTriangle, HelpCircle, X } from 'lucide-react';

export function validateConfirmReason(
  rawReason: string,
  reasonRequired: boolean,
  minReasonLength: number,
): { valid: boolean; trimmed: string; error: string | null } {
  const trimmed = rawReason.trim();
  if (!reasonRequired) {
    return { valid: true, trimmed, error: null };
  }
  const minLen = Math.max(1, minReasonLength);
  if (trimmed.length < minLen) {
    return {
      valid: false,
      trimmed,
      error: `Vui lòng nhập lý do tối thiểu ${minLen} ký tự (hiện tại ${trimmed.length}/${minLen}).`,
    };
  }
  return { valid: true, trimmed, error: null };
}

export interface ConfirmReasonModalProps {
  open: boolean;
  title: string;
  description?: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'primary' | 'destructive' | 'warning';
  reasonRequired?: boolean;
  showReasonInput?: boolean;
  minReasonLength?: number;
  reasonLabel?: string;
  reasonPlaceholder?: string;
  initialReason?: string;
  loading?: boolean;
  errorMessage?: string | null;
  onConfirm: (reason: string) => void | Promise<void>;
  onCancel: () => void;
}

export const ConfirmReasonModal: React.FC<ConfirmReasonModalProps> = ({
  open,
  title,
  description,
  confirmLabel = 'Xác nhận',
  cancelLabel = 'Hủy',
  variant = 'primary',
  reasonRequired = false,
  showReasonInput,
  minReasonLength = 5,
  reasonLabel = 'Lý do thực hiện',
  reasonPlaceholder = 'Nhập lý do chi tiết...',
  initialReason = '',
  loading = false,
  errorMessage = null,
  onConfirm,
  onCancel,
}) => {
  const titleId = useId();
  const reasonId = useId();
  const [reason, setReason] = useState(initialReason);
  const [validationError, setValidationError] = useState<string | null>(null);

  const renderReasonField = showReasonInput ?? reasonRequired;

  useEffect(() => {
    if (open) {
      setReason(initialReason);
      setValidationError(null);
    }
  }, [open, initialReason]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !loading) {
        e.preventDefault();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, loading, onCancel]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    const check = validateConfirmReason(reason, reasonRequired, minReasonLength);
    if (!check.valid) {
      setValidationError(check.error);
      return;
    }
    setValidationError(null);
    await onConfirm(check.trimmed);
  };

  const confirmBtnClass =
    variant === 'destructive'
      ? 'vico-btn-destructive'
      : 'vico-btn-primary';

  const iconWrapStyle: React.CSSProperties =
    variant === 'destructive'
      ? {
          backgroundColor: 'var(--vico-danger-soft)',
          color: 'var(--vico-danger)',
        }
      : variant === 'warning'
        ? {
            backgroundColor: 'var(--vico-warning-soft)',
            color: 'var(--vico-warning)',
          }
        : {
            backgroundColor: 'var(--vico-primary-soft)',
            color: 'var(--vico-primary-text)',
          };

  const displayError = errorMessage || validationError;

  return (
    <div
      className="vico-no-print fixed inset-0 z-[90] flex items-center justify-center px-3 sm:px-4 bg-black/60 backdrop-blur-2xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onClick={() => {
        if (!loading) onCancel();
      }}
    >
      <div
        className="w-full max-w-md max-h-[92dvh] flex flex-col rounded-xl border overflow-hidden"
        style={{
          backgroundColor: 'var(--vico-bg-surface)',
          borderColor: 'var(--vico-border)',
          color: 'var(--vico-text-primary)',
          boxShadow: 'var(--vico-shadow-md)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col">
          <div
            className="shrink-0 px-4 sm:px-5 py-3.5 sm:py-4 border-b flex items-start justify-between gap-3"
            style={{ borderColor: 'var(--vico-border)' }}
          >
            <div className="flex items-start gap-3 min-w-0">
              <span
                className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0"
                style={iconWrapStyle}
              >
                {variant === 'destructive' || variant === 'warning' ? (
                  <AlertTriangle className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <HelpCircle className="w-4 h-4" aria-hidden="true" />
                )}
              </span>
              <div className="min-w-0">
                <h3
                  id={titleId}
                  className="text-sm font-bold leading-snug whitespace-normal break-words"
                  style={{ color: 'var(--vico-text-primary)' }}
                >
                  {title}
                </h3>
                {description && (
                  <div
                    className="text-xs mt-1 leading-relaxed whitespace-normal break-words"
                    style={{ color: 'var(--vico-text-muted)' }}
                  >
                    {description}
                  </div>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={onCancel}
              disabled={loading}
              title="Đóng"
              aria-label="Đóng hộp thoại"
              className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 sm:w-8 sm:h-8 rounded-lg inline-flex items-center justify-center shrink-0 transition-colors hover:opacity-80"
              style={{ color: 'var(--vico-text-muted)' }}
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-5 py-4 space-y-3">
            {renderReasonField && (
              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label
                    htmlFor={reasonId}
                    className="text-xs font-semibold"
                    style={{ color: 'var(--vico-text-primary)' }}
                  >
                    {reasonLabel}
                    {reasonRequired && (
                      <span
                        className="ml-1"
                        style={{ color: 'var(--vico-danger)' }}
                      >
                        *
                      </span>
                    )}
                  </label>
                  {reasonRequired && (
                    <span
                      className="text-[11px] tabular-nums"
                      style={{ color: 'var(--vico-text-muted)' }}
                    >
                      {reason.trim().length}/{Math.max(1, minReasonLength)} ký tự
                    </span>
                  )}
                </div>
                <textarea
                  id={reasonId}
                  rows={3}
                  autoFocus
                  value={reason}
                  onChange={(e) => {
                    setReason(e.target.value);
                    if (validationError) setValidationError(null);
                  }}
                  placeholder={reasonPlaceholder}
                  className="w-full rounded-lg border px-3 py-2 text-sm focus:outline-none"
                  style={{
                    backgroundColor: 'var(--vico-bg-elevated)',
                    borderColor: displayError
                      ? 'var(--vico-danger)'
                      : 'var(--vico-border-strong)',
                    color: 'var(--vico-text-primary)',
                  }}
                />
              </div>
            )}

            {displayError && (
              <div
                role="alert"
                className="text-xs rounded-lg border px-3 py-2 font-medium"
                style={{
                  backgroundColor: 'var(--vico-danger-soft)',
                  borderColor: 'var(--vico-danger)',
                  color: 'var(--vico-danger-text)',
                }}
              >
                {displayError}
              </div>
            )}
          </div>

          <div
            className="shrink-0 px-4 sm:px-5 py-3 border-t flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2"
            style={{
              borderColor: 'var(--vico-border)',
              backgroundColor: 'var(--vico-bg-elevated)',
            }}
          >
            <button
              type="button"
              onClick={onCancel}
              disabled={loading}
              className="vico-btn-secondary w-full sm:w-auto px-3.5 py-2 rounded-lg text-xs font-semibold min-h-[44px] sm:min-h-[38px]"
            >
              {cancelLabel}
            </button>
            <button
              type="submit"
              disabled={loading}
              autoFocus={!renderReasonField}
              className={`${confirmBtnClass} w-full sm:w-auto px-4 py-2 rounded-lg text-xs font-semibold min-h-[44px] sm:min-h-[38px]`}
            >
              {loading ? 'Đang xử lý...' : confirmLabel}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
