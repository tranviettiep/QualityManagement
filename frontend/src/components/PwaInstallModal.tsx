import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Info,
  Monitor,
  MoreVertical,
  PlusSquare,
  Share,
  Smartphone,
  Tablet,
  X,
} from 'lucide-react';
import { DevicePlatform } from '../pwa';

interface PwaInstallModalProps {
  open: boolean;
  onClose: () => void;
  isDark: boolean;
  initialPlatform: DevicePlatform;
  canPromptNative: boolean;
  isSecureContext: boolean;
  onTriggerNative: () => Promise<void>;
}

export const PwaInstallModal: React.FC<PwaInstallModalProps> = ({
  open,
  onClose,
  isDark,
  initialPlatform,
  canPromptNative,
  isSecureContext,
  onTriggerNative,
}) => {
  const [tab, setTab] = useState<DevicePlatform>(initialPlatform);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (open) {
      setTab(initialPlatform);
      setCopied(false);
    }
  }, [open, initialPlatform]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const appUrl = typeof window !== 'undefined' ? window.location.origin : '';

  const handleCopyUrl = async () => {
    if (!appUrl) return;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(appUrl);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
        return;
      }
    } catch {
      // Fallback sang execCommand ben duoi
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = appUrl;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      if (ok) {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      }
    } catch {
      setCopied(false);
    }
  };

  const tabItems: Array<{
    id: DevicePlatform;
    label: string;
    icon: React.ReactNode;
  }> = [
    {
      id: 'ios',
      label: 'iPhone / iPad',
      icon: <Tablet className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
    },
    {
      id: 'android',
      label: 'Android',
      icon: <Smartphone className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
    },
    {
      id: 'desktop',
      label: 'Máy tính',
      icon: <Monitor className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
    },
  ];

  const surfaceCls = isDark
    ? 'bg-[#111827] border-slate-700 text-slate-100'
    : 'bg-white border-[#EAECF0] text-[#101828]';
  const mutedTextCls = isDark ? 'text-slate-400' : 'text-[#667085]';
  const stepBoxCls = isDark
    ? 'bg-slate-800/70 border-slate-700'
    : 'bg-[#F9FAFB] border-[#EAECF0]';

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-2xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pwa-install-modal-title"
      onClick={onClose}
    >
      <div
        className={`w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl border shadow-2xl overflow-hidden max-h-[92dvh] flex flex-col ${surfaceCls}`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className={`shrink-0 px-4 sm:px-5 py-3.5 sm:py-4 border-b flex items-start justify-between gap-3 ${
            isDark ? 'border-slate-800 bg-[#161D2C]' : 'border-[#EAECF0] bg-[#F8F9FB]'
          }`}
        >
          <div className="flex items-start sm:items-center gap-3 min-w-0 flex-1">
            <img
              src="/pwa-192x192.png"
              alt="Biểu tượng VICO QMS"
              className="w-10 h-10 rounded-xl shadow-xs shrink-0"
            />
            <div className="min-w-0">
              <h2
                id="pwa-install-modal-title"
                className="text-sm sm:text-base font-bold whitespace-normal break-words leading-snug"
              >
                Cài đặt Ứng dụng VICO QMS
              </h2>
              <p className={`text-xs whitespace-normal break-words leading-snug mt-0.5 ${mutedTextCls}`}>
                Mở nhanh toàn màn hình trên PC, Android, iPhone &amp; iPad
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            title="Đóng"
            aria-label="Đóng hộp thoại cài đặt"
            className={`min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 sm:w-8 sm:h-8 rounded-lg inline-flex items-center justify-center shrink-0 transition-colors ${
              isDark
                ? 'text-slate-400 hover:bg-slate-800 hover:text-white'
                : 'text-[#667085] hover:bg-[#EAECF0] hover:text-[#101828]'
            }`}
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Platform Tabs */}
        <div
          className={`shrink-0 px-4 sm:px-5 pt-3 border-b flex items-center gap-4 overflow-x-auto no-scrollbar ${
            isDark ? 'border-slate-800' : 'border-[#EAECF0]'
          }`}
        >
          {tabItems.map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`flex items-center gap-1.5 pb-2.5 -mb-px border-b-2 text-[13px] whitespace-nowrap transition-colors ${
                  active
                    ? 'border-[#4F46E5] text-[#4F46E5] font-semibold'
                    : isDark
                      ? 'border-transparent text-slate-400 hover:text-slate-200 font-medium'
                      : 'border-transparent text-[#667085] hover:text-[#101828] font-medium'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 p-4 sm:p-5 space-y-4 overflow-y-auto text-[13px]">
          {canPromptNative && (tab === 'android' || tab === 'desktop') && (
            <button
              type="button"
              onClick={async () => {
                await onTriggerNative();
                onClose();
              }}
              className="w-full h-10 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white font-semibold inline-flex items-center justify-center gap-2 shadow-xs transition-colors"
            >
              <Download className="w-4 h-4" aria-hidden="true" />
              <span>
                {tab === 'android'
                  ? 'Cài đặt ngay lên thiết bị'
                  : 'Cài đặt VICO QMS cho Máy tính'}
              </span>
            </button>
          )}

          {tab === 'ios' && (
            <div className="space-y-2.5">
              <div className={`p-3 rounded-xl border flex items-start gap-3 ${stepBoxCls}`}>
                <span className="w-6 h-6 rounded-full bg-[#4F46E5] text-white text-xs font-bold flex items-center justify-center shrink-0">
                  1
                </span>
                <div className="space-y-1">
                  <div className="font-semibold">
                    Mở trang bằng trình duyệt Safari (hoặc Chrome trên iOS)
                  </div>
                  <p className={`text-xs leading-relaxed ${mutedTextCls}`}>
                    Chạm vào biểu tượng{' '}
                    <span className="inline-flex items-center gap-1 font-semibold text-[#4F46E5]">
                      <Share className="w-3.5 h-3.5 inline" aria-hidden="true" /> Chia sẻ (Share)
                    </span>{' '}
                    ở thanh công cụ phía dưới (iPhone) hoặc góc trên phải (iPad).
                  </p>
                </div>
              </div>

              <div className={`p-3 rounded-xl border flex items-start gap-3 ${stepBoxCls}`}>
                <span className="w-6 h-6 rounded-full bg-[#4F46E5] text-white text-xs font-bold flex items-center justify-center shrink-0">
                  2
                </span>
                <div className="space-y-1">
                  <div className="font-semibold">
                    Chọn &ldquo;Thêm vào Màn hình chính&rdquo;
                  </div>
                  <p className={`text-xs leading-relaxed ${mutedTextCls}`}>
                    Cuộn xuống và nhấn{' '}
                    <span className="inline-flex items-center gap-1 font-semibold text-[#4F46E5]">
                      <PlusSquare className="w-3.5 h-3.5 inline" aria-hidden="true" /> Thêm vào MH chính (Add to Home Screen)
                    </span>
                    .
                  </p>
                </div>
              </div>

              <div className={`p-3 rounded-xl border flex items-start gap-3 ${stepBoxCls}`}>
                <span className="w-6 h-6 rounded-full bg-[#4F46E5] text-white text-xs font-bold flex items-center justify-center shrink-0">
                  3
                </span>
                <div className="space-y-1">
                  <div className="font-semibold">Nhấn &ldquo;Thêm (Add)&rdquo; ở góc trên phải</div>
                  <p className={`text-xs leading-relaxed ${mutedTextCls}`}>
                    Biểu tượng <strong>VICO QMS</strong> sẽ xuất hiện trên màn hình chính và mở toàn màn hình như ứng dụng riêng.
                  </p>
                </div>
              </div>
            </div>
          )}

          {tab === 'android' && (
            <div className="space-y-2.5">
              <div className={`p-3 rounded-xl border flex items-start gap-3 ${stepBoxCls}`}>
                <span className="w-6 h-6 rounded-full bg-[#4F46E5] text-white text-xs font-bold flex items-center justify-center shrink-0">
                  1
                </span>
                <div className="space-y-1">
                  <div className="font-semibold">Mở menu trình duyệt Chrome / Edge</div>
                  <p className={`text-xs leading-relaxed ${mutedTextCls}`}>
                    Chạm nút{' '}
                    <span className="inline-flex items-center gap-0.5 font-semibold text-[#4F46E5]">
                      <MoreVertical className="w-3.5 h-3.5 inline" aria-hidden="true" /> Ba chấm
                    </span>{' '}
                    ở góc trên bên phải màn hình.
                  </p>
                </div>
              </div>

              <div className={`p-3 rounded-xl border flex items-start gap-3 ${stepBoxCls}`}>
                <span className="w-6 h-6 rounded-full bg-[#4F46E5] text-white text-xs font-bold flex items-center justify-center shrink-0">
                  2
                </span>
                <div className="space-y-1">
                  <div className="font-semibold">Chọn &ldquo;Cài đặt ứng dụng&rdquo; hoặc &ldquo;Thêm vào màn hình chính&rdquo;</div>
                  <p className={`text-xs leading-relaxed ${mutedTextCls}`}>
                    Chọn <strong>Cài đặt ứng dụng (Install app)</strong> hoặc{' '}
                    <strong>Thêm vào màn hình chính (Add to Home screen)</strong>.
                  </p>
                </div>
              </div>

              <div className={`p-3 rounded-xl border flex items-start gap-3 ${stepBoxCls}`}>
                <span className="w-6 h-6 rounded-full bg-[#4F46E5] text-white text-xs font-bold flex items-center justify-center shrink-0">
                  3
                </span>
                <div className="space-y-1">
                  <div className="font-semibold">Xác nhận &ldquo;Cài đặt&rdquo;</div>
                  <p className={`text-xs leading-relaxed ${mutedTextCls}`}>
                    Ứng dụng <strong>VICO QMS</strong> sẽ được tạo lối tắt ngay trên màn hình chính và khay ứng dụng Android.
                  </p>
                </div>
              </div>
            </div>
          )}

          {tab === 'desktop' && (
            <div className="space-y-2.5">
              <div className={`p-3 rounded-xl border flex items-start gap-3 ${stepBoxCls}`}>
                <span className="w-6 h-6 rounded-full bg-[#4F46E5] text-white text-xs font-bold flex items-center justify-center shrink-0">
                  1
                </span>
                <div className="space-y-1">
                  <div className="font-semibold">Trên Google Chrome hoặc Microsoft Edge</div>
                  <p className={`text-xs leading-relaxed ${mutedTextCls}`}>
                    Nhấn vào biểu tượng{' '}
                    <span className="font-semibold text-[#4F46E5]">Cài đặt (màn hình có mũi tên)</span>{' '}
                    nằm ở phía cuối bên phải thanh địa chỉ URL, hoặc mở{' '}
                    <strong>Menu ⋮ → Lưu và chia sẻ / Ứng dụng → Cài đặt trang này làm ứng dụng</strong>.
                  </p>
                </div>
              </div>

              <div className={`p-3 rounded-xl border flex items-start gap-3 ${stepBoxCls}`}>
                <span className="w-6 h-6 rounded-full bg-[#4F46E5] text-white text-xs font-bold flex items-center justify-center shrink-0">
                  2
                </span>
                <div className="space-y-1">
                  <div className="font-semibold">Trên máy Mac dùng Safari</div>
                  <p className={`text-xs leading-relaxed ${mutedTextCls}`}>
                    Chọn thanh thực đơn trên cùng <strong>Tệp (File) → Thêm vào Dock (Add to Dock)</strong> để ghim thành app độc lập.
                  </p>
                </div>
              </div>
            </div>
          )}

          {!isSecureContext && (
            <div
              className={`p-3 rounded-xl border flex items-start gap-2.5 text-xs ${
                isDark
                  ? 'bg-amber-950/30 border-amber-700/50 text-amber-200'
                  : 'bg-[#FFFDF5] border-[#FDE68A] text-[#B54708]'
              }`}
            >
              <Info className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                Đang truy cập qua địa chỉ mạng nội bộ HTTP. Trên iPhone/iPad và Android bạn vẫn có thể chọn{' '}
                <strong>Thêm vào Màn hình chính</strong> theo hướng dẫn trên để mở nhanh dạng ứng dụng; tính năng cài đặt 1 chạm tự động sẽ kích hoạt khi triển khai HTTPS hoặc <code>localhost</code>.
              </span>
            </div>
          )}

          {/* Sao chép liên kết mở sang thiết bị khác */}
          <div className={`p-3 rounded-xl border space-y-2 ${stepBoxCls}`}>
            <div className={`text-[11.5px] font-semibold ${mutedTextCls}`}>
              Đường dẫn truy cập trên điện thoại / iPad cùng Wi-Fi hoặc Internet:
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={appUrl}
                aria-label="Đường dẫn ứng dụng VICO QMS"
                onFocus={(e) => e.currentTarget.select()}
                className={`flex-1 min-w-0 h-9 px-2.5 rounded-lg border font-mono text-xs ${
                  isDark
                    ? 'bg-slate-900 border-slate-700 text-slate-200'
                    : 'bg-white border-[#D0D5DD] text-[#101828]'
                }`}
              />
              <button
                type="button"
                onClick={handleCopyUrl}
                className={`h-9 px-3 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 transition-colors ${
                  copied
                    ? 'bg-[#ECFDF3] border-[#ABEFC6] text-[#027A48]'
                    : isDark
                      ? 'bg-slate-800 border-slate-700 text-slate-100 hover:bg-slate-700'
                      : 'bg-white border-[#D0D5DD] text-[#344054] hover:bg-[#F9FAFB]'
                }`}
              >
                {copied ? (
                  <>
                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Đã chép</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Sao chép</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div
          className={`shrink-0 px-4 sm:px-5 py-3 border-t flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] ${
            isDark ? 'border-slate-800 bg-[#161D2C]' : 'border-[#EAECF0] bg-[#F8F9FB]'
          }`}
        >
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] sm:min-h-0 sm:h-9 w-full sm:w-auto px-4 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white text-xs font-semibold transition-colors"
          >
            Đã hiểu
          </button>
        </div>
      </div>
    </div>
  );
};
