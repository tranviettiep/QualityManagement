import React, { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { ApiActivity, subscribeApiActivity } from '../../api';

// Chỉ hiện khi chờ đủ lâu để thấy được, tránh nhấp nháy với các yêu cầu nhanh
const BAR_DELAY_MS = 300;
const NOTICE_DELAY_MS = 1200;

/**
 * Báo cho người dùng biết hệ thống đang xử lý (đặc biệt các thao tác có Google Drive ~vài giây):
 * - Thanh chạy mảnh ở mép trên màn hình khi có yêu cầu bất kỳ chạy quá 0,3 s.
 * - Khung "Đang xử lý…" khi thao tác GHI dữ liệu (tạo/sửa/tải lên) chạy quá 1,2 s,
 *   nhắc không cần bấm lại (bấm lại cũng không gửi trùng — xem runTrackedRequest trong api.ts).
 */
export const GlobalActivityIndicator: React.FC = () => {
  const [activity, setActivity] = useState<ApiActivity>({ pending: 0, mutating: 0 });
  const [showBar, setShowBar] = useState(false);
  const [showNotice, setShowNotice] = useState(false);
  const barTimer = useRef<number | null>(null);
  const noticeTimer = useRef<number | null>(null);

  useEffect(() => subscribeApiActivity(setActivity), []);

  useEffect(() => {
    if (activity.pending > 0) {
      if (!showBar && barTimer.current === null) {
        barTimer.current = window.setTimeout(() => {
          barTimer.current = null;
          setShowBar(true);
        }, BAR_DELAY_MS);
      }
    } else {
      if (barTimer.current !== null) {
        window.clearTimeout(barTimer.current);
        barTimer.current = null;
      }
      setShowBar(false);
    }
  }, [activity.pending, showBar]);

  useEffect(() => {
    if (activity.mutating > 0) {
      if (!showNotice && noticeTimer.current === null) {
        noticeTimer.current = window.setTimeout(() => {
          noticeTimer.current = null;
          setShowNotice(true);
        }, NOTICE_DELAY_MS);
      }
    } else {
      if (noticeTimer.current !== null) {
        window.clearTimeout(noticeTimer.current);
        noticeTimer.current = null;
      }
      setShowNotice(false);
    }
  }, [activity.mutating, showNotice]);

  useEffect(
    () => () => {
      if (barTimer.current !== null) window.clearTimeout(barTimer.current);
      if (noticeTimer.current !== null) window.clearTimeout(noticeTimer.current);
    },
    [],
  );

  return (
    <>
      {showBar && (
        <div
          className="vico-activity-bar"
          role="progressbar"
          aria-label="Đang tải dữ liệu"
          aria-busy="true"
        />
      )}
      {showNotice && (
        <div
          role="status"
          aria-live="polite"
          className="fixed left-1/2 -translate-x-1/2 top-[calc(3.75rem+env(safe-area-inset-top))] z-[90] flex items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold shadow-lg"
          style={{
            backgroundColor: 'var(--vico-bg-surface, #fff)',
            color: 'var(--vico-text-primary, #101828)',
            border: '1px solid var(--vico-border, #EAECF0)',
          }}
        >
          <Loader2 className="w-4 h-4 animate-spin text-[#4F46E5]" />
          <span>Đang xử lý, vui lòng đợi… Không cần bấm lại.</span>
        </div>
      )}
    </>
  );
};
