import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Mail,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { apiFetch } from '../api';

interface ForgotPasswordRequestResponse {
  message: string;
  cooldown_seconds: number;
  expires_in_minutes: number;
  delivery_mode: 'smtp' | 'console';
}

interface ForgotPasswordConfirmResponse {
  message: string;
}

interface ForgotPasswordModalProps {
  open: boolean;
  initialEmail?: string;
  onClose: () => void;
  onResetSuccess: (email: string) => void;
}

export const ForgotPasswordModal: React.FC<ForgotPasswordModalProps> = ({
  open,
  initialEmail = '',
  onClose,
  onResetSuccess,
}) => {
  const [step, setStep] = useState<'email' | 'otp'>('email');
  const [email, setEmail] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);
  const [cooldownSec, setCooldownSec] = useState(0);
  const [expireMinutes, setExpireMinutes] = useState(10);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [doneMsg, setDoneMsg] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setStep('email');
      setEmail((initialEmail || '').trim());
      setOtpCode('');
      setNewPassword('');
      setConfirmPassword('');
      setShowNew(false);
      setShowConfirm(false);
      setSubmitting(false);
      setResending(false);
      setCooldownSec(0);
      setExpireMinutes(10);
      setInfoMsg(null);
      setError(null);
      setDoneMsg(null);
    }
  }, [open, initialEmail]);

  useEffect(() => {
    if (!open || cooldownSec <= 0) return;
    const timer = window.setInterval(() => {
      setCooldownSec((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [open, cooldownSec]);

  useEffect(() => {
    if (!open || submitting || resending) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, submitting, resending, onClose]);

  if (!open) return null;

  const sendOtpRequest = async (targetEmail: string, isResend: boolean) => {
    const cleanedEmail = targetEmail.trim().toLowerCase();
    if (!cleanedEmail || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(cleanedEmail)) {
      setError('Vui lòng nhập đúng định dạng địa chỉ email.');
      return;
    }

    setError(null);
    setDoneMsg(null);
    if (isResend) {
      setResending(true);
    } else {
      setSubmitting(true);
    }

    try {
      const res = await apiFetch<ForgotPasswordRequestResponse>(
        '/api/auth/forgot-password/request',
        {
          method: 'POST',
          body: JSON.stringify({ email: cleanedEmail }),
        },
      );
      setEmail(cleanedEmail);
      setInfoMsg(res.message);
      setCooldownSec(res.cooldown_seconds || 60);
      setExpireMinutes(res.expires_in_minutes || 10);
      setOtpCode('');
      setStep('otp');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
      setResending(false);
    }
  };

  const handleRequestSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await sendOtpRequest(email, false);
  };

  const handleConfirmSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setDoneMsg(null);

    const cleanedOtp = otpCode.replace(/\s+/g, '');
    if (!/^\d{6}$/.test(cleanedOtp)) {
      setError('Mã OTP phải gồm đúng 6 chữ số.');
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
      const res = await apiFetch<ForgotPasswordConfirmResponse>(
        '/api/auth/forgot-password/confirm',
        {
          method: 'POST',
          body: JSON.stringify({
            email: email.trim().toLowerCase(),
            otp_code: cleanedOtp,
            new_password: newPassword,
          }),
        },
      );
      setDoneMsg(res.message);
      window.setTimeout(() => {
        onResetSuccess(email.trim().toLowerCase());
        onClose();
      }, 900);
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
      aria-labelledby="forgot-password-modal-title"
    >
      <div className="bg-white rounded-xl border border-[#EAECF0] shadow-xl w-full max-w-md max-h-[92dvh] flex flex-col overflow-hidden text-[#101828]">
        <div className="shrink-0 flex items-start justify-between gap-3 px-4 sm:px-5 py-3.5 border-b border-[#EAECF0]">
          <div className="flex items-start sm:items-center gap-2 min-w-0 flex-1">
            <KeyRound className="w-4 h-4 text-[#4F46E5] shrink-0 mt-0.5 sm:mt-0" aria-hidden="true" />
            <div className="min-w-0">
              <h2
                id="forgot-password-modal-title"
                className="text-sm font-bold text-[#101828] whitespace-normal break-words leading-snug"
              >
                {step === 'email'
                  ? 'Quên mật khẩu — Gửi mã OTP'
                  : 'Xác thực OTP & Đặt mật khẩu mới'}
              </h2>
              <p className="text-[11px] text-[#667085] mt-0.5">
                {step === 'email'
                  ? 'Bước 1/2: Nhập email tài khoản để nhận mã xác thực 6 chữ số'
                  : `Bước 2/2: Nhập mã OTP (hiệu lực ${expireMinutes} phút) và mật khẩu mới`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting || resending}
            title="Đóng"
            aria-label="Đóng hộp thoại quên mật khẩu"
            className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 sm:h-8 sm:w-8 inline-flex items-center justify-center rounded-lg border border-[#EAECF0] text-[#667085] hover:bg-[#F2F4F7] shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {step === 'email' ? (
          <form onSubmit={handleRequestSubmit} className="flex-1 min-h-0 flex flex-col text-xs">
            <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-3.5">
              {error && (
                <div
                  role="alert"
                  className="bg-[#FEF3F2] border border-[#FECDCA] text-[#B42318] rounded-lg px-3 py-2 font-medium"
                >
                  {error}
                </div>
              )}

              <div>
                <label
                  htmlFor="vico-forgot-email"
                  className="block font-semibold text-[#344054] mb-1.5"
                >
                  Email tài khoản đăng nhập
                </label>
                <div className="relative">
                  <Mail
                    className="w-4 h-4 text-[#667085] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    id="vico-forgot-email"
                    type="email"
                    autoComplete="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="vd: nguyenvana@vico.vn"
                    className="w-full border border-[#D0D5DD] rounded-lg pl-9 pr-3 py-2 text-sm text-[#101828] bg-white focus:outline-none focus:border-[#4F46E5]"
                  />
                </div>
                <p className="text-[11px] text-[#667085] mt-1.5 leading-relaxed">
                  Hệ thống sẽ gửi mã OTP gồm 6 chữ số về địa chỉ email này (mã có hiệu lực trong{' '}
                  {expireMinutes} phút và chỉ dùng được 1 lần).
                </p>
              </div>
            </div>

            <div className="shrink-0 px-4 sm:px-5 py-3 border-t border-[#EAECF0] bg-[#F9FAFB] flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                disabled={submitting}
                className="min-h-[44px] sm:min-h-0 w-full sm:w-auto px-3.5 py-2 rounded-lg border border-[#D0D5DD] bg-white hover:bg-[#F9FAFB] text-[#344054] font-semibold"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[44px] sm:min-h-0 w-full sm:w-auto px-4 py-2 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] disabled:opacity-60 text-white font-semibold"
              >
                {submitting ? 'Đang gửi mã...' : 'Gửi mã xác thực OTP'}
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleConfirmSubmit} className="flex-1 min-h-0 flex flex-col text-xs">
            <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-3.5">
              <div className="bg-[#F9FAFB] border border-[#EAECF0] rounded-lg px-3 py-2 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[11px] text-[#667085]">Email nhận mã</div>
                  <div className="font-mono text-xs font-semibold text-[#101828] break-all">
                    {email}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setStep('email');
                    setError(null);
                    setDoneMsg(null);
                  }}
                  className="shrink-0 text-[11px] font-semibold text-[#4F46E5] hover:underline inline-flex items-center gap-1"
                >
                  <ArrowLeft className="w-3 h-3" aria-hidden="true" />
                  Đổi email
                </button>
              </div>

              {infoMsg && !doneMsg && (
                <div className="flex items-start gap-2 bg-indigo-50 border border-indigo-200 text-indigo-900 rounded-lg px-3 py-2 font-medium leading-relaxed">
                  <ShieldCheck className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{infoMsg}</span>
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
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
                  <span>{doneMsg}</span>
                </div>
              )}

              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label htmlFor="vico-forgot-otp" className="font-semibold text-[#344054]">
                    Mã OTP (6 chữ số)
                  </label>
                  <button
                    type="button"
                    disabled={cooldownSec > 0 || resending || submitting}
                    onClick={() => sendOtpRequest(email, true)}
                    className="text-[11px] font-semibold text-[#4F46E5] hover:underline disabled:text-[#98A2B3] disabled:no-underline inline-flex items-center gap-1"
                  >
                    <RefreshCw
                      className={`w-3 h-3 ${resending ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    {resending
                      ? 'Đang gửi lại...'
                      : cooldownSec > 0
                        ? `Gửi lại mã (${cooldownSec}s)`
                        : 'Gửi lại mã'}
                  </button>
                </div>
                <input
                  id="vico-forgot-otp"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  required
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="Nhập 6 chữ số"
                  className="w-full border border-[#D0D5DD] rounded-lg px-3 py-2 text-base font-mono font-bold tracking-[0.35em] text-center text-[#101828] bg-white focus:outline-none focus:border-[#4F46E5]"
                />
              </div>

              <div>
                <label
                  htmlFor="vico-forgot-new-password"
                  className="block font-semibold text-[#344054] mb-1"
                >
                  Mật khẩu mới (tối thiểu 6 ký tự)
                </label>
                <div className="relative">
                  <input
                    id="vico-forgot-new-password"
                    type={showNew ? 'text' : 'password'}
                    autoComplete="new-password"
                    required
                    minLength={6}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Nhập mật khẩu mới"
                    className="w-full border border-[#D0D5DD] rounded-lg pl-3 pr-11 py-2 text-sm text-[#101828] bg-white focus:outline-none focus:border-[#4F46E5]"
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
                <label
                  htmlFor="vico-forgot-confirm-password"
                  className="block font-semibold text-[#344054] mb-1"
                >
                  Xác nhận mật khẩu mới
                </label>
                <div className="relative">
                  <input
                    id="vico-forgot-confirm-password"
                    type={showConfirm ? 'text' : 'password'}
                    autoComplete="new-password"
                    required
                    minLength={6}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Nhập lại mật khẩu mới"
                    className="w-full border border-[#D0D5DD] rounded-lg pl-3 pr-11 py-2 text-sm text-[#101828] bg-white focus:outline-none focus:border-[#4F46E5]"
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
              <button
                type="button"
                onClick={onClose}
                disabled={submitting}
                className="min-h-[44px] sm:min-h-0 w-full sm:w-auto px-3.5 py-2 rounded-lg border border-[#D0D5DD] bg-white hover:bg-[#F9FAFB] text-[#344054] font-semibold"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={submitting || Boolean(doneMsg)}
                className="min-h-[44px] sm:min-h-0 w-full sm:w-auto px-4 py-2 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] disabled:opacity-60 text-white font-semibold"
              >
                {submitting ? 'Đang đặt lại...' : 'Đặt lại mật khẩu'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
