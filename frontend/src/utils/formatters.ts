/**
 * Định dạng ngày theo chuẩn Việt Nam DD/MM/YYYY.
 * Trả về '—' nếu giá trị rỗng hoặc không hợp lệ.
 */
export function formatDateVn(isoOrDate: string | Date | null | undefined): string {
  if (!isoOrDate) return '—';
  if (isoOrDate instanceof Date) {
    if (Number.isNaN(isoOrDate.getTime())) return '—';
    const d = String(isoOrDate.getDate()).padStart(2, '0');
    const m = String(isoOrDate.getMonth() + 1).padStart(2, '0');
    const y = isoOrDate.getFullYear();
    return `${d}/${m}/${y}`;
  }
  const trimmed = isoOrDate.trim();
  if (!trimmed) return '—';
  const parts = trimmed.slice(0, 10).split('-');
  if (parts.length === 3 && parts[0].length === 4) {
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return trimmed;
  const d = String(parsed.getDate()).padStart(2, '0');
  const m = String(parsed.getMonth() + 1).padStart(2, '0');
  const y = parsed.getFullYear();
  return `${d}/${m}/${y}`;
}

/**
 * Định dạng áp suất chân không âm (kg/cm²) với dấu phẩy thập phân Việt Nam (VD: -0,52 hoặc -0,45 ÷ -0,58).
 */
export function fmtNegVac(
  min: number | null | undefined,
  max?: number | null | undefined,
  options?: { withUnit?: boolean; digits?: number },
): string {
  if (min == null && max == null) return '—';
  const digits = options?.digits ?? 2;
  const fmtOne = (v: number) => `-${Math.abs(v).toFixed(digits).replace('.', ',')}`;
  let body: string;
  if (min != null && max != null) {
    body =
      Math.abs(min - max) < 1e-6 ? fmtOne(min) : `${fmtOne(min)} ÷ ${fmtOne(max)}`;
  } else {
    body = fmtOne((min ?? max)!);
  }
  return options?.withUnit ? `${body} kg/cm²` : body;
}

/**
 * Định dạng ngày giờ Việt Nam DD/MM/YYYY HH:mm.
 */
export function formatDateTimeVn(iso: string | null | undefined): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
