import type { WorkshopBrief } from '../types';

/**
 * Phân xưởng CỐ ĐỊNH của tài khoản trên màn hình Báo cáo Ca sản xuất.
 * Chỉ tính khi đơn vị được gắn là nơi lập báo cáo ngày (PX Đúc 1, Hoàn thiện, GCCK...).
 * Tài khoản gắn vào đơn vị KHÔNG lập báo cáo (VD Phòng KSCL / KCS) thì không bị khóa vào đơn vị đó:
 * được xem phiếu của mọi xưởng như các vai trò quản lý. Trước đây KCS bị ép vào "Phòng KSCL"
 * (không có báo cáo) nên mở chi tiết BM.04.02 chỉ thấy màn hình trắng.
 */
export function fixedReportWorkshop(user: {
  workshop_unit?: WorkshopBrief | null;
}): WorkshopBrief | null {
  const ws = user.workshop_unit;
  return ws && ws.has_daily_report ? ws : null;
}
