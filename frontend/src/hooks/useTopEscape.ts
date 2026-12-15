import { useEffect, useRef } from 'react';

const stack: { current: () => void }[] = [];

/**
 * Esc cho các lớp nằm trên cùng (bảng hướng dẫn, ảnh phóng to): chỉ lớp mở sau cùng nhận phím,
 * hộp thoại đang nhập dở bên dưới không bị đóng theo.
 */
export function useTopEscape(active: boolean, onEscape: () => void) {
  const handlerRef = useRef(onEscape);
  handlerRef.current = onEscape;

  useEffect(() => {
    if (!active) return;
    stack.push(handlerRef);
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape' || ev.defaultPrevented) return;
      if (stack[stack.length - 1] !== handlerRef) return;
      ev.preventDefault();
      ev.stopImmediatePropagation();
      handlerRef.current();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      const index = stack.indexOf(handlerRef);
      if (index >= 0) stack.splice(index, 1);
    };
  }, [active]);
}
