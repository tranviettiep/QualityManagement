import React, { useEffect, useId, useState } from 'react';
import { X } from 'lucide-react';
import { formatDateVn } from '../utils/formatters';
import { PickStatus, PreviousProduct, PreviousTemplate } from '../utils/previousTemplate';

interface Props {
  template: PreviousTemplate;
  statusOf: (product: PreviousProduct) => PickStatus;
  onConfirm: (picked: PreviousProduct[]) => void;
  onCancel: () => void;
}

const STATUS_LABEL: Record<Exclude<PickStatus, 'available'>, string> = {
  already: 'Đã có trong phiếu',
  inactive: 'Ngừng sản xuất',
};

export const PreviousTemplateModal: React.FC<Props> = ({
  template,
  statusOf,
  onConfirm,
  onCancel,
}) => {
  const titleId = useId();
  const available = template.products.filter((p) => statusOf(p) === 'available');
  const [checkedIds, setCheckedIds] = useState<Set<number>>(
    () => new Set(available.map((p) => p.product_id)),
  );
  const picked = available.filter((p) => checkedIds.has(p.product_id));
  const allChecked = available.length > 0 && picked.length === available.length;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onCancel]);

  const toggle = (id: number) =>
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center px-3 sm:px-4 bg-black/60"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onClick={onCancel}
    >
      <div
        className="w-full max-w-lg max-h-[92dvh] flex flex-col rounded-xl border overflow-hidden"
        style={{
          backgroundColor: 'var(--vico-bg-surface)',
          borderColor: 'var(--vico-border)',
          color: 'var(--vico-text-primary)',
          boxShadow: 'var(--vico-shadow-md)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="px-4 py-3 border-b flex items-start justify-between gap-3"
          style={{ borderColor: 'var(--vico-border)' }}
        >
          <div>
            <h3 id={titleId} className="text-sm font-semibold">
              Lấy sản phẩm từ phiếu {formatDateVn(template.source_report_date)}
            </h3>
            <p className="text-xs mt-0.5" style={{ color: 'var(--vico-text-muted)' }}>
              {template.source_shift_label}. Chỉ lấy danh sách sản phẩm, số lượng nhập mới.
            </p>
            {!template.is_same_shift && (
              <p className="text-xs mt-1 font-medium" style={{ color: 'var(--vico-warning-text)' }}>
                Chưa có phiếu trước cùng ca, đang dùng phiếu của ca khác.
              </p>
            )}
          </div>
          <button
            type="button"
            aria-label="Đóng"
            onClick={onCancel}
            className="vico-btn-secondary shrink-0 min-h-[44px] min-w-[44px] lg:min-h-0 lg:min-w-0 lg:h-8 lg:w-8 rounded-lg inline-flex items-center justify-center"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-2">
          {available.length > 1 && (
            <label className="min-h-[44px] lg:min-h-[34px] px-2 flex items-center gap-3 text-xs font-semibold cursor-pointer">
              <input
                type="checkbox"
                className="w-4 h-4 shrink-0"
                checked={allChecked}
                onChange={() =>
                  setCheckedIds(new Set(allChecked ? [] : available.map((p) => p.product_id)))
                }
              />
              Chọn tất cả
            </label>
          )}
          {template.products.map((p) => {
            const status = statusOf(p);
            const selectable = status === 'available';
            return (
              <label
                key={p.product_id}
                className={`min-h-[44px] lg:min-h-[36px] px-2 py-1 rounded-lg flex items-center gap-3 text-[13px] ${
                  selectable ? 'cursor-pointer' : 'opacity-60'
                }`}
              >
                <input
                  type="checkbox"
                  className="w-4 h-4 shrink-0"
                  disabled={!selectable}
                  checked={selectable && checkedIds.has(p.product_id)}
                  onChange={() => toggle(p.product_id)}
                />
                <span className="flex-1 min-w-0 break-words">
                  <span className="font-medium">{p.name}</span>{' '}
                  <span className="text-xs" style={{ color: 'var(--vico-text-muted)' }}>
                    ({p.code})
                  </span>
                </span>
                <span
                  className="text-xs shrink-0 tabular-nums"
                  style={{ color: 'var(--vico-text-muted)' }}
                >
                  {status === 'available' ? `trước: ${p.evaluated_qty}` : STATUS_LABEL[status]}
                </span>
              </label>
            );
          })}
        </div>

        <div
          className="px-4 py-3 border-t flex justify-end gap-2"
          style={{ borderColor: 'var(--vico-border)' }}
        >
          <button
            type="button"
            onClick={onCancel}
            className="vico-btn-secondary min-h-[44px] lg:min-h-0 lg:h-9 px-3.5 rounded-lg text-[13px] font-medium"
          >
            Hủy
          </button>
          <button
            type="button"
            autoFocus
            disabled={picked.length === 0}
            onClick={() => onConfirm(picked)}
            className="vico-btn-primary min-h-[44px] lg:min-h-0 lg:h-9 px-3.5 rounded-lg text-[13px] font-semibold disabled:opacity-60"
          >
            Thêm {picked.length} sản phẩm
          </button>
        </div>
      </div>
    </div>
  );
};
