import { useRef } from 'react';

/**
 * Một thao tác chỉ chạy MỘT lần tại một thời điểm. Gọi lại khi lần trước chưa xong thì KHÔNG bắt đầu
 * lần mới mà trả về chính lần đang chạy (cùng kết quả).
 */
export function createSingleFlight<T>() {
  let inFlight: Promise<T> | null = null;
  return (action: () => Promise<T>): Promise<T> => {
    if (inFlight) return inFlight;
    const promise = action().finally(() => {
      inFlight = null;
    });
    inFlight = promise;
    return promise;
  };
}

/**
 * Dùng cho "Lưu báo cáo": nút Cập nhật, Ctrl+S và nút Xuất ảnh Zalo (tự lưu trước khi xuất) cùng chung
 * một lần lưu, nên không thể lưu chồng nhau làm nhân đôi dòng hoặc mất ảnh.
 */
export function useSingleFlight<T>() {
  const ref = useRef<ReturnType<typeof createSingleFlight<T>> | null>(null);
  if (ref.current === null) ref.current = createSingleFlight<T>();
  return ref.current;
}
