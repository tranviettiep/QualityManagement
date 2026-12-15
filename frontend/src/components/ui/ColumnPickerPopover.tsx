import { useEffect, useId, useRef, useState } from 'react';
import { Columns3, RotateCcw } from 'lucide-react';
import type { ColumnVisibilityDef } from '../../hooks/useColumnVisibility';

export interface ColumnPickerPopoverProps<TKey extends string = string> {
  columns: readonly ColumnVisibilityDef<TKey>[];
  visibleCols: Record<TKey, boolean>;
  onToggle: (key: TKey) => void;
  onReset?: () => void;
  buttonLabel?: string;
  align?: 'left' | 'right';
}

export function ColumnPickerPopover<TKey extends string>({
  columns,
  visibleCols,
  onToggle,
  onReset,
  buttonLabel = 'Cột hiển thị',
  align = 'right',
}: ColumnPickerPopoverProps<TKey>) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const popoverId = useId();

  useEffect(() => {
    if (!open) return;
    const onDocMouseDown = (ev: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(ev.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocMouseDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocMouseDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const visibleCount = columns.filter((c) => visibleCols[c.key]).length;

  return (
    <div className="relative inline-block" ref={wrapRef}>
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-controls={popoverId}
        className="vico-btn-secondary px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 min-h-[36px]"
      >
        <Columns3 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>{buttonLabel}</span>
        <span
          className="px-1.5 py-0.5 rounded-full text-[10px] font-bold tabular-nums"
          style={{
            backgroundColor: 'var(--vico-bg-muted)',
            color: 'var(--vico-text-secondary)',
          }}
        >
          {visibleCount}/{columns.length}
        </span>
      </button>

      {open && (
        <div
          id={popoverId}
          role="dialog"
          aria-label="Tùy chỉnh cột hiển thị"
          className={`absolute ${
            align === 'left' ? 'left-0' : 'right-0'
          } mt-1.5 w-[min(16rem,calc(100vw-2rem))] rounded-xl border p-2.5 z-40 space-y-2`}
          style={{
            backgroundColor: 'var(--vico-bg-surface)',
            borderColor: 'var(--vico-border)',
            color: 'var(--vico-text-primary)',
            boxShadow: 'var(--vico-shadow-md)',
          }}
        >
          <div
            className="flex items-center justify-between gap-2 pb-1.5 border-b"
            style={{ borderColor: 'var(--vico-border)' }}
          >
            <span
              className="text-[11px] font-bold"
              style={{ color: 'var(--vico-text-secondary)' }}
            >
              Chọn cột hiển thị
            </span>
            {onReset && (
              <button
                type="button"
                onClick={onReset}
                className="inline-flex items-center gap-1 text-[11px] font-semibold hover:underline"
                style={{ color: 'var(--vico-primary-text)' }}
              >
                <RotateCcw className="w-3 h-3" aria-hidden="true" />
                Mặc định
              </button>
            )}
          </div>

          <div className="max-h-60 overflow-y-auto space-y-1">
            {columns.map((col) => {
              const checked = Boolean(visibleCols[col.key]);
              return (
                <label
                  key={col.key}
                  className={`flex items-center gap-2 px-2 py-1.5 rounded-lg text-xs select-none ${
                    col.locked ? 'opacity-65 cursor-not-allowed' : 'cursor-pointer'
                  }`}
                  style={{
                    color: 'var(--vico-text-primary)',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={col.locked}
                    onChange={() => onToggle(col.key)}
                    className="rounded border-slate-300"
                  />
                  <span className="flex-1 whitespace-normal break-words leading-snug">{col.label}</span>
                  {col.locked && (
                    <span
                      className="text-[10px]"
                      style={{ color: 'var(--vico-text-muted)' }}
                    >
                      Cố định
                    </span>
                  )}
                </label>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
