import { useRef, useState } from 'react';

/**
 * Chống ghi đè nhầm phiếu khi đổi ngày/ca: biểu mẫu chỉ được sửa/lưu khi phiếu trên màn hình
 * đúng là phiếu của ngữ cảnh (Xưởng + Ngày + Ca, hoặc phiếu chỉ định) đang chọn.
 */
export function useReportContextGuard(contextKey: string | null, switching: boolean) {
  const [loaded, setLoaded] = useState<{ key: string | null; error: string | null }>({
    key: null,
    error: null,
  });
  const [reloadTick, setReloadTick] = useState(0);
  const liveKeyRef = useRef(contextKey);
  liveKeyRef.current = contextKey;

  const isLoadedForKey = contextKey !== null && loaded.key === contextKey;

  return {
    /** Phiếu trên màn hình khớp ngữ cảnh đang chọn -> cho phép sửa/lưu */
    ready: !switching && isLoadedForKey && !loaded.error,
    loadError: !switching && isLoadedForKey ? loaded.error : null,
    isLoadedForKey,
    reloadTick,
    reload: () => {
      setLoaded({ key: null, error: null });
      setReloadTick((t) => t + 1);
    },
    markLoading: () => setLoaded({ key: null, error: null }),
    markLoaded: () => setLoaded({ key: contextKey, error: null }),
    markFailed: (error: string) => setLoaded({ key: contextKey, error }),
    /** Lấy khóa lúc bắt đầu thao tác, rồi kiểm lại khi có kết quả để bỏ kết quả của phiếu cũ */
    currentKey: () => liveKeyRef.current,
    isStillCurrent: (key: string | null) => liveKeyRef.current === key,
  };
}

export function reportContextKey(
  targetReportId: number | null | undefined,
  workshopId: number | undefined,
  reportDate: string | undefined,
  shiftCode: string | undefined,
): string | null {
  if (targetReportId) return `report:${targetReportId}`;
  if (!workshopId || !reportDate || !shiftCode) return null;
  return `ctx:${workshopId}|${reportDate}|${shiftCode}`;
}
