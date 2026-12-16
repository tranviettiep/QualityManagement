import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Info,
  type LucideIcon,
  X,
  XCircle,
} from 'lucide-react';
import { findGuideErrorCode } from '../../api';
import { ErrorHelpLink } from '../guide/ErrorHelpLink';

export type ToastVariant = 'success' | 'error' | 'warning' | 'info';

export interface ToastOptions {
  title?: string;
  durationMs?: number;
}

export interface ToastItem {
  id: string;
  variant: ToastVariant;
  title?: string;
  message: string;
  durationMs: number;
}

export interface ToastApi {
  success: (message: string, options?: ToastOptions | number) => string;
  error: (message: string, options?: ToastOptions | number) => string;
  warning: (message: string, options?: ToastOptions | number) => string;
  info: (message: string, options?: ToastOptions | number) => string;
}

interface ToastContextValue {
  toast: ToastApi;
  dismissToast: (id: string) => void;
  clearToasts: () => void;
}

const DEFAULT_DURATION_MS = 4500;
// Lỗi có bài hướng dẫn: giữ lâu hơn để kịp đọc và bấm "Xem cách xử lý"
const GUIDED_ERROR_DURATION_MS = 12000;
const MAX_VISIBLE_TOASTS = 5;

const ToastContext = createContext<ToastContextValue | null>(null);

function normalizeOptions(options?: ToastOptions | number): ToastOptions {
  if (typeof options === 'number') {
    return { durationMs: options };
  }
  return options || {};
}

const VARIANT_STYLES: Record<
  ToastVariant,
  {
    accentVar: string;
    iconBgVar: string;
    iconColorVar: string;
    Icon: LucideIcon;
  }
> = {
  success: {
    accentVar: 'var(--vico-success)',
    iconBgVar: 'var(--vico-success-soft)',
    iconColorVar: 'var(--vico-success)',
    Icon: CheckCircle2,
  },
  error: {
    accentVar: 'var(--vico-danger)',
    iconBgVar: 'var(--vico-danger-soft)',
    iconColorVar: 'var(--vico-danger)',
    Icon: XCircle,
  },
  warning: {
    accentVar: 'var(--vico-warning)',
    iconBgVar: 'var(--vico-warning-soft)',
    iconColorVar: 'var(--vico-warning)',
    Icon: AlertTriangle,
  },
  info: {
    accentVar: 'var(--vico-info)',
    iconBgVar: 'var(--vico-info-soft)',
    iconColorVar: 'var(--vico-info)',
    Icon: Info,
  },
};

export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [items, setItems] = useState<ToastItem[]>([]);
  const timersRef = useRef<Map<string, number>>(new Map());

  const dismissToast = useCallback((id: string) => {
    const timerId = timersRef.current.get(id);
    if (timerId !== undefined) {
      window.clearTimeout(timerId);
      timersRef.current.delete(id);
    }
    setItems((prev) => prev.filter((it) => it.id !== id));
  }, []);

  const clearToasts = useCallback(() => {
    timersRef.current.forEach((timerId) => window.clearTimeout(timerId));
    timersRef.current.clear();
    setItems([]);
  }, []);

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      timers.forEach((timerId) => window.clearTimeout(timerId));
      timers.clear();
    };
  }, []);

  const pushToast = useCallback(
    (
      variant: ToastVariant,
      message: string,
      options?: ToastOptions | number,
    ): string => {
      const opts = normalizeOptions(options);
      const isGuided = variant === 'error' && findGuideErrorCode(message) !== null;
      const durationMs =
        opts.durationMs ?? (isGuided ? GUIDED_ERROR_DURATION_MS : DEFAULT_DURATION_MS);
      const id =
        typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : `toast_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

      setItems((prev) => {
        const next = [
          ...prev,
          { id, variant, title: opts.title, message, durationMs },
        ];
        if (next.length > MAX_VISIBLE_TOASTS) {
          const removed = next.slice(0, next.length - MAX_VISIBLE_TOASTS);
          for (const rem of removed) {
            const tId = timersRef.current.get(rem.id);
            if (tId !== undefined) {
              window.clearTimeout(tId);
              timersRef.current.delete(rem.id);
            }
          }
          return next.slice(next.length - MAX_VISIBLE_TOASTS);
        }
        return next;
      });

      if (durationMs > 0) {
        const timerId = window.setTimeout(() => {
          dismissToast(id);
        }, durationMs);
        timersRef.current.set(id, timerId);
      }

      return id;
    },
    [dismissToast],
  );

  const toast = useMemo<ToastApi>(
    () => ({
      success: (message, options) => pushToast('success', message, options),
      error: (message, options) => pushToast('error', message, options),
      warning: (message, options) => pushToast('warning', message, options),
      info: (message, options) => pushToast('info', message, options),
    }),
    [pushToast],
  );

  const value = useMemo<ToastContextValue>(
    () => ({ toast, dismissToast, clearToasts }),
    [toast, dismissToast, clearToasts],
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        aria-live="polite"
        aria-label="Thông báo hệ thống"
        className="vico-no-print fixed top-[calc(3.75rem+env(safe-area-inset-top))] right-3 sm:right-5 z-[95] flex flex-col gap-2 w-[calc(100vw-1.5rem)] max-w-sm pointer-events-none"
      >
        {items.map((item) => {
          const style = VARIANT_STYLES[item.variant];
          const IconComp = style.Icon;
          return (
            <div
              key={item.id}
              role={item.variant === 'error' ? 'alert' : 'status'}
              className="pointer-events-auto rounded-xl border p-3 flex items-start gap-2.5 transition-all duration-150"
              style={{
                backgroundColor: 'var(--vico-bg-surface)',
                borderColor: 'var(--vico-border)',
                borderLeftWidth: '4px',
                borderLeftColor: style.accentVar,
                color: 'var(--vico-text-primary)',
                boxShadow: 'var(--vico-shadow-md)',
              }}
            >
              <span
                className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0 mt-0.5"
                style={{
                  backgroundColor: style.iconBgVar,
                  color: style.iconColorVar,
                }}
              >
                <IconComp className="w-4 h-4" aria-hidden={true} />
              </span>
              <div className="min-w-0 flex-1 text-xs leading-relaxed">
                {item.title && (
                  <div
                    className="font-semibold mb-0.5"
                    style={{ color: 'var(--vico-text-primary)' }}
                  >
                    {item.title}
                  </div>
                )}
                <div
                  className="break-words"
                  style={{ color: 'var(--vico-text-secondary)' }}
                >
                  {item.message}
                  {item.variant === 'error' && <ErrorHelpLink message={item.message} />}
                </div>
              </div>
              <button
                type="button"
                onClick={() => dismissToast(item.id)}
                aria-label="Đóng thông báo"
                className="w-11 h-11 md:w-7 md:h-7 rounded-md inline-flex items-center justify-center shrink-0 transition-colors hover:opacity-80"
                style={{ color: 'var(--vico-text-muted)' }}
              >
                <X className="w-3.5 h-3.5" aria-hidden={true} />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
};

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast phải được sử dụng bên trong <ToastProvider>.');
  }
  return ctx;
}
