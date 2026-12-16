import { apiFetchBlob } from '../api';

/** Tải 1 file từ API (kèm token đăng nhập) và lưu về máy với tên cho sẵn. */
export async function downloadAuthedFile(path: string, filename: string): Promise<void> {
  const blob = await apiFetchBlob(path);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/** File mẫu Kế hoạch đúc BM.KHVT.01.11 (dùng chung cho Vận hành Bãi rót LFC và modal BM.04.02). */
export function downloadCastingPlanTemplate(): Promise<void> {
  return downloadAuthedFile('/api/lfc/plans/template.xlsx', 'Mau_Ke_Hoach_Duc_BM_KHVT_01_11.xlsx');
}
