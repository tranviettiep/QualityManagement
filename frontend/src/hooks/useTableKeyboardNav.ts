import React, { useCallback, useEffect } from 'react';

export interface UseTableKeyboardNavOptions {
  containerRef: React.RefObject<HTMLElement | null>;
  onSave?: () => void;
  enabled?: boolean;
}

function isFocusableCellTarget(el: HTMLElement): boolean {
  if ((el as HTMLInputElement).disabled) return false;
  if (el.getAttribute('aria-disabled') === 'true') return false;
  return true;
}

function resolveFocusableElement(cellOrControl: HTMLElement): HTMLElement | null {
  if (
    cellOrControl.matches('input, select, textarea, button, [tabindex]') &&
    isFocusableCellTarget(cellOrControl)
  ) {
    return cellOrControl;
  }
  const inner = cellOrControl.querySelector<HTMLElement>(
    'input:not(:disabled), select:not(:disabled), textarea:not(:disabled), button:not(:disabled), [tabindex]:not([tabindex="-1"])',
  );
  return inner && isFocusableCellTarget(inner) ? inner : null;
}

/**
 * Hỗ trợ điều hướng ô bảng bằng phím Enter / ArrowDown / ArrowUp (qua data-nav-row, data-nav-col)
 * và phím tắt Ctrl/Cmd + S để lưu nhanh.
 */
export function useTableKeyboardNav({
  containerRef,
  onSave,
  enabled = true,
}: UseTableKeyboardNavOptions) {
  useEffect(() => {
    if (!enabled || !onSave) return;
    const onGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        onSave();
      }
    };
    window.addEventListener('keydown', onGlobalKeyDown);
    return () => window.removeEventListener('keydown', onGlobalKeyDown);
  }, [enabled, onSave]);

  const handleTableKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLElement>) => {
      if (!enabled) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        if (onSave) {
          e.preventDefault();
          onSave();
        }
        return;
      }

      const key = e.key;
      if (key !== 'Enter' && key !== 'ArrowDown' && key !== 'ArrowUp') return;

      const target = e.target as HTMLElement | null;
      if (!target) return;

      const tag = target.tagName.toLowerCase();
      // Trên <select>, giữ ArrowUp/ArrowDown để chọn option tự nhiên; Enter di chuyển xuống hàng dưới
      if (tag === 'select' && (key === 'ArrowUp' || key === 'ArrowDown')) {
        return;
      }
      // Trên <textarea> nhiều dòng, Shift+Enter xuống dòng bình thường
      if (tag === 'textarea' && key === 'Enter' && e.shiftKey) {
        return;
      }

      const currentNavEl = target.closest<HTMLElement>('[data-nav-row][data-nav-col]');
      if (!currentNavEl) return;

      const rowAttr = currentNavEl.getAttribute('data-nav-row');
      const colAttr = currentNavEl.getAttribute('data-nav-col');
      if (rowAttr == null || colAttr == null) return;

      const currentRow = Number.parseInt(rowAttr, 10);
      if (Number.isNaN(currentRow)) return;

      const direction = key === 'ArrowUp' ? -1 : 1;
      const root = containerRef.current ?? document;
      const sameColCells = Array.from(
        root.querySelectorAll<HTMLElement>(`[data-nav-col="${CSS.escape(colAttr)}"][data-nav-row]`),
      );

      let bestRow: number | null = null;
      let bestFocusTarget: HTMLElement | null = null;

      for (const cell of sameColCells) {
        const r = Number.parseInt(cell.getAttribute('data-nav-row') || '', 10);
        if (Number.isNaN(r)) continue;
        if (direction > 0 && r <= currentRow) continue;
        if (direction < 0 && r >= currentRow) continue;

        const focusable = resolveFocusableElement(cell);
        if (!focusable) continue;

        if (
          bestRow === null ||
          (direction > 0 ? r < bestRow : r > bestRow)
        ) {
          bestRow = r;
          bestFocusTarget = focusable;
        }
      }

      if (bestFocusTarget) {
        e.preventDefault();
        bestFocusTarget.focus();
        if (bestFocusTarget instanceof HTMLInputElement && bestFocusTarget.select) {
          bestFocusTarget.select();
        }
      }
    },
    [containerRef, enabled, onSave],
  );

  return { handleTableKeyDown };
}
