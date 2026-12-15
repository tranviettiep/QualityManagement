import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Eye, EyeOff, KeyRound, X } from 'lucide-react';
import { apiFetch, saveToken } from '../api';
import { UserOut } from '../types';

interface ChangePasswordModalProps {
  open: boolean;
  onClose: () => void;
  user: UserOut;
  forceChange?: boolean;
  onSuccess: () => Promise<void> | void;
}

export const ChangePasswordModal: React.FC<ChangePasswordModalProps> = ({
  open,
  onClose,
  user,
  forceChange = false,
  onSuccess,
}) => {
  const hasPassword = Boolean(user.has_password);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [doneMsg, setDoneMsg] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setShowCurrent(false);
      setShowNew(false);
      setShowConfirm(false);
      setError(null);
      setDoneMsg(null);
    }
  }, [open, user.id]);

  useEffect(() => {
    if (!open || forceChange || submitting) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, forceChange, submitting, onClose]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setDoneMsg(null);

    if (hasPassword && !currentPassword) {
      setError('Vui lòng nhập mật khẩu hiện tại.');
      return;
    }
    if (newPassword.length < 6) {
      setError('Mật khẩu mới phải có ít nhất 6 ký tự.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Xác nhận mật khẩu mới không khớp.');
      return;
    }

    setSubmitting(true);
    try {
      const changed = await apiFetch<UserOut & { access_token: string }>('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({
          current_password: hasPassword ? currentPassword : null,
          new_password: newPassword,
        }),
      });
      // Đổi mật khẩu làm mọi phiên cũ hết hiệu lực, kể cả phiên của chính thiết bị này
      saveToken(changed.access_token);
      await onSuccess();
      setDoneMsg('Đã cập nhật mật khẩu thành công.');
      setTimeout(() => {
        onClose();
      }, 650);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-xs p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="change-password-modal-title"
    >
      <div className="bg-white rounded-xl border border-[#EAECF0] shadow-xl w-full max-w-md max-h-[92dvh] flex flex-col overflow-hidden">
        <div className="shrink-0 flex items-start justify-between gap-3 px-4 sm:px-5 py-3.5 border-b border-[#EAECF0]">
          <div className="flex items-start sm:items-center gap-2 min-w-0 flex-1">
            <KeyRound className="w-4 h-4 text-[#4F46E5] shrink-0 mt-0.5 sm:mt-0" aria-hidden="true" />
            <h2
              id="change-password-modal-title"
              className="text-sm font-bold text-[#101828] whitespace-normal break-words leading-snug"
            >
              {hasPassword ? 'Đổi mật khẩu tài khoản' : 'Thiết lập Mật khẩu nội bộ'}
            </h2>
          </div>
          {!forceChange && (
            <button
              type="button"
              onClick={onClose}
              title="Đóng"
              aria-label="Đóng hộp thoại đổi mật khẩu"
              className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 sm:h-8 sm:w-8 inline-flex items-center justify-center rounded-lg border border-[#EAECF0] text-[#667085] hover:bg-[#F2F4F7] shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col text-xs">
          <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-3.5">
            <div className="bg-[#F9FAFB] border border-[#EAECF0] rounded-lg px-3 py-2">
              <div className="font-semibold text-[#101828] whitespace-normal break-words leading-snug">
                {user.full_name}
              </div>
              <div className="font-mono text-[11px] text-[#667085] mt-0.5 whitespace-normal break-words leading-snug">
                {user.email}
              </div>
            </div>

          {forceChange && (
            <div className="flex items-start gap-2 bg-amber-50 border border-amber-200 text-amber-900 rounded-lg px-3 py-2.5">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>
                Quản trị viên yêu cầu đổi mật khẩu trong lần đăng nhập này để bảo mật tài khoản.
              </span>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="bg-[#FEF3F2] border border-[#FECDCA] text-[#B42318] rounded-lg px-3 py-2 font-medium"
            >
              {error}
            </div>
          )}

          {doneMsg && (
            <div className="flex items-center gap-2 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-lg px-3 py-2 font-medium">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{doneMsg}</span>
            </div>
          )}

          {hasPassword && (
            <div>
              <label className="block font-semibold text-[#344054] mb-1">
                Mật khẩu hiện tại
              </label>
              <div className="relative">
                <input
                  type={showCurrent ? 'text' : 'password'}
                  autoComplete="current-password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="w-full border border-[#D0D5DD] rounded-lg pl-3 pr-11 py-2 text-sm text-[#101828]"
                  placeholder="Nhập mật khẩu hiện tại"
                />
                <button
                  type="button"
                  onClick={() => setShowCurrent((v) => !v)}
                  aria-label={showCurrent ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                  className="absolute right-0 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] inline-flex items-center justify-center text-[#667085] hover:text-[#101828]"
                >
                  {showCurrent ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
          )}

          <div>
            <label className="block font-semibold text-[#344054] mb-1">
              Mật khẩu mới (tối thiểu 6 ký tự)
            </label>
            <div className="relative">
              <input
                type={showNew ? 'text' : 'password'}
                autoComplete="new-password"
                required
                minLength={6}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full border border-[#D0D5DD] rounded-lg pl-3 pr-11 py-2 text-sm text-[#101828]"
                placeholder="Nhập mật khẩu mới"
              />
              <button
                type="button"
                onClick={() => setShowNew((v) => !v)}
                aria-label={showNew ? 'Ẩn mật khẩu mới' : 'Hiện mật khẩu mới'}
                className="absolute right-0 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] inline-flex items-center justify-center text-[#667085] hover:text-[#101828]"
              >
                {showNew ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div>
            <label className="block font-semibold text-[#344054] mb-1">
              Xác nhận mật khẩu mới
            </label>
            <div className="relative">
              <input
                type={showConfirm ? 'text' : 'password'}
                autoComplete="new-password"
                required
                minLength={6}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="w-full border border-[#D0D5DD] rounded-lg pl-3 pr-11 py-2 text-sm text-[#101828]"
                placeholder="Nhập lại mật khẩu mới"
              />
              <button
                type="button"
                onClick={() => setShowConfirm((v) => !v)}
                aria-label={showConfirm ? 'Ẩn xác nhận mật khẩu mới' : 'Hiện xác nhận mật khẩu mới'}
                className="absolute right-0 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] inline-flex items-center justify-center text-[#667085] hover:text-[#101828]"
              >
                {showConfirm ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          </div>

          <div className="shrink-0 px-4 sm:px-5 py-3 border-t border-[#EAECF0] bg-[#F9FAFB] flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2">
            {!forceChange && (
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] sm:min-h-0 w-full sm:w-auto px-3.5 py-2 rounded-lg border border-[#D0D5DD] bg-white hover:bg-[#F9FAFB] text-[#344054] font-semibold"
              >
                Hủy
              </button>
            )}
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[44px] sm:min-h-0 w-full sm:w-auto px-4 py-2 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] disabled:opacity-60 text-white font-semibold"
            >
              {submitting ? 'Đang lưu...' : 'Lưu mật khẩu'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
