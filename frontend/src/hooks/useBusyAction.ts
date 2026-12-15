import { useRef, useState } from 'react';

/** Khi một thao tác chưa xong thì các lần bấm tiếp theo bị bỏ qua, tránh gửi trùng. */
export function useBusyAction() {
  // ref chặn ngay trong cùng một nhịp bấm, state chỉ để làm mờ nút
  const running = useRef(false);
  const [busy, setBusy] = useState(false);

  const run = async (action: () => Promise<unknown>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try {
      await action();
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  return [busy, run] as const;
}
