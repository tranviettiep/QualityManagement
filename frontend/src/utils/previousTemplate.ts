/**
 * Nút "Lấy từ phiếu trước" (BM.KTCN.04.03): chỉ mang sang danh mục sản phẩm và gợi ý loại lỗi.
 * Không bao giờ chép số lượng của phiếu trước vào phiếu đang lập.
 */
export type Disposition = 'REWORK' | 'SCRAP';

export interface PreviousDefect {
  defect_type_id: number;
  name: string;
  disposition: Disposition;
}

export interface PreviousProduct {
  product_id: number;
  code: string;
  name: string;
  evaluated_qty: number;
  defects: PreviousDefect[];
}

export interface PreviousTemplate {
  source_report_date: string;
  source_shift_code: string;
  source_shift_label: string;
  is_same_shift: boolean;
  products: PreviousProduct[];
}

/** Phần dữ liệu tối thiểu của một dòng nháp mà các hàm dưới đây cần */
export interface TemplateLine {
  product_id: number;
  evaluated_qty: number;
  is_100_pass: boolean;
  note: string;
  defect_rows: {
    disposition: Disposition;
    qty: number;
    defect_type_id: number | null;
    note: string;
    attachments: unknown[];
    pendingPhotos: unknown[];
  }[];
}

export type PickStatus = 'available' | 'already' | 'inactive';

export function isBlankDefectRow(row: TemplateLine['defect_rows'][number]): boolean {
  return (
    !(Number(row.qty) > 0) &&
    row.defect_type_id === null &&
    !row.note.trim() &&
    row.attachments.length === 0 &&
    row.pendingPhotos.length === 0
  );
}

/** Dòng chưa nhập gì: trống SL đánh giá, không tích Đạt 100%, không lỗi/ghi chú/ảnh */
export function isUntouchedLine(line: TemplateLine): boolean {
  return (
    !(Number(line.evaluated_qty) > 0) &&
    !line.is_100_pass &&
    !line.note.trim() &&
    line.defect_rows.every(isBlankDefectRow)
  );
}

/** Dòng trống mặc định của phiếu mới (người dùng chưa đổi sản phẩm) -> được thay thế khi lấy phiếu trước */
export function isDefaultPlaceholder(
  lines: TemplateLine[],
  defaultProductId: number | undefined,
): boolean {
  return (
    lines.length === 1 && lines[0].product_id === defaultProductId && isUntouchedLine(lines[0])
  );
}

export function getPickStatus(
  product: PreviousProduct,
  lines: TemplateLine[],
  activeProductIds: Set<number>,
  defaultProductId: number | undefined,
): PickStatus {
  if (!activeProductIds.has(product.product_id)) return 'inactive';
  if (
    !isDefaultPlaceholder(lines, defaultProductId) &&
    lines.some((l) => l.product_id === product.product_id)
  ) {
    return 'already';
  }
  return 'available';
}

/** Thêm sản phẩm đã chọn vào cuối phiếu; giữ nguyên dòng đã nhập và không tạo mã trùng */
export function mergePickedProducts<L extends TemplateLine>(
  lines: L[],
  picked: PreviousProduct[],
  defaultProductId: number | undefined,
  makeLine: (product: PreviousProduct) => L,
): L[] {
  if (picked.length === 0) return lines;
  const kept = isDefaultPlaceholder(lines, defaultProductId) ? [] : lines;
  const existing = new Set(kept.map((l) => l.product_id));
  return [...kept, ...picked.filter((p) => !existing.has(p.product_id)).map(makeLine)];
}

/** Loại lỗi lần trước chưa có trong dòng sản phẩm hôm nay */
export function remainingDefectHints(
  line: TemplateLine,
  hints: PreviousDefect[] | undefined,
): PreviousDefect[] {
  if (!hints || line.is_100_pass) return [];
  return hints.filter(
    (h) =>
      !line.defect_rows.some(
        (r) => r.defect_type_id === h.defect_type_id && r.disposition === h.disposition,
      ),
  );
}
