import { useEffect, useRef } from 'react';

/** Bấm Esc để đóng hộp thoại đang mở; truyền active=false khi đang lưu để không đóng giữa chừng. */
export function useEscapeKey(active: boolean, onEscape: () => void) {
  const handlerRef = useRef(onEscape);
  handlerRef.current = onEscape;

  useEffect(() => {
    if (!active) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      // defaultPrevented: hộp thoại xác nhận phía trên đã nhận phím này
      if (ev.key !== 'Escape' || ev.defaultPrevented) return;
      ev.preventDefault();
      handlerRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active]);
}
