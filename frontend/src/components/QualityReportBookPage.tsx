import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  Camera,
  CheckCircle2,
  ClipboardCopy,
  Columns3,
  Download,
  ExternalLink,
  Eye,
  FilePlus2,
  Flame,
  Layers,
  List,
  Lock,
  Package,
  Pencil,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  Unlock,
  Wrench,
  X,
} from 'lucide-react';
import { API_BASE, apiFetch, apiFetchBlob } from '../api';
import {
  AuthSession,
  BM0402ReportItem,
  BM0403ReportItem,
  WorkshopUnitItem,
} from '../types';
import { EditingReportTarget } from './WorkshopPortalPage';

type FormTabKey = 'BM0403' | 'BM0402';
type GranularityMode = 'REPORT' | 'PRODUCT_LINE';

interface ColumnDef {
  key: string;
  label: string;
  defaultVisible: boolean;
}

const BM0403_REPORT_COLUMNS: ColumnDef[] = [
  { key: 'report_date', label: 'Ngày báo cáo', defaultVisible: true },
  { key: 'workshop', label: 'Phân xưởng', defaultVisible: true },
  { key: 'shift', label: 'Ca làm việc', defaultVisible: true },
  { key: 'reporter', label: 'Người lập', defaultVisible: true },
  { key: 'product_count', label: 'Số mã SP', defaultVisible: true },
  { key: 'product_summary', label: 'Danh sách SP', defaultVisible: true },
  { key: 'evaluated_qty', label: 'Tổng SL Đánh giá', defaultVisible: true },
  { key: 'pass_qty', label: 'SL Đạt & %', defaultVisible: true },
  { key: 'rework_qty', label: 'SL Xử lý & %', defaultVisible: true },
  { key: 'scrap_qty', label: 'SL Hỏng & %', defaultVisible: true },
  { key: 'photos', label: 'Ảnh lỗi', defaultVisible: true },
  { key: 'lock_status', label: 'Trạng thái sửa', defaultVisible: true },
  { key: 'submitted_at', label: 'Thời gian gửi', defaultVisible: false },
  { key: 'notes', label: 'Ghi chú phiếu', defaultVisible: false },
];

const BM0403_LINE_COLUMNS: ColumnDef[] = [
  { key: 'report_date', label: 'Ngày báo cáo', defaultVisible: true },
  { key: 'workshop', label: 'Phân xưởng', defaultVisible: true },
  { key: 'shift', label: 'Ca', defaultVisible: false },
  { key: 'reporter', label: 'Người lập', defaultVisible: false },
  { key: 'product_code', label: 'Mã SP', defaultVisible: true },
  { key: 'product_name', label: 'Tên sản phẩm', defaultVisible: true },
  { key: 'customer', label: 'Khách hàng', defaultVisible: true },
  { key: 'steel_grade', label: 'Mác thép', defaultVisible: true },
  { key: 'heat_code', label: 'Mẻ nấu', defaultVisible: false },
  { key: 'evaluated_qty', label: 'SL Đánh giá', defaultVisible: true },
  { key: 'pass_info', label: 'Kết quả Đạt', defaultVisible: true },
  { key: 'rework_info', label: 'SL & Lỗi Xử lý', defaultVisible: true },
  { key: 'scrap_info', label: 'SL & Lỗi Hỏng', defaultVisible: true },
  { key: 'handling_mode', label: 'Hướng xử lý', defaultVisible: false },
  { key: 'photos', label: 'Ảnh lỗi', defaultVisible: true },
  { key: 'note', label: 'Ghi chú dòng', defaultVisible: false },
];

const BM0402_REPORT_COLUMNS: ColumnDef[] = [
  { key: 'report_date', label: 'Ngày báo cáo', defaultVisible: true },
  { key: 'workshop', label: 'Phân xưởng', defaultVisible: false },
  { key: 'shift', label: 'Ca đúc', defaultVisible: true },
  { key: 'reporter', label: 'Người lập', defaultVisible: true },
  { key: 'line_count', label: 'Số dòng rót', defaultVisible: true },
  { key: 'product_summary', label: 'Danh sách SP rót', defaultVisible: true },
  { key: 'pour_groups', label: 'Thùng rót chung', defaultVisible: true },
  { key: 'total_cast_pcs', label: 'Tổng SL Đúc (SP)', defaultVisible: true },
  { key: 'violations', label: 'Vượt ngưỡng CN', defaultVisible: true },
  { key: 'photos', label: 'Ảnh hiện trường', defaultVisible: true },
  { key: 'lock_status', label: 'Trạng thái sửa', defaultVisible: true },
  { key: 'submitted_at', label: 'Thời gian gửi', defaultVisible: false },
  { key: 'notes', label: 'Ghi chú phiếu', defaultVisible: false },
];

const BM0402_LINE_COLUMNS: ColumnDef[] = [
  { key: 'report_date', label: 'Ngày báo cáo', defaultVisible: true },
  { key: 'shift', label: 'Ca đúc', defaultVisible: false },
  { key: 'reporter', label: 'Người lập', defaultVisible: false },
  { key: 'product_code', label: 'Mã SP', defaultVisible: true },
  { key: 'product_name', label: 'Tên sản phẩm', defaultVisible: true },
  { key: 'customer', label: 'Khách hàng', defaultVisible: false },
  { key: 'steel_grade', label: 'Mác thép', defaultVisible: true },
  { key: 'heat_code', label: 'Mẻ nấu', defaultVisible: true },
  { key: 'pour_group', label: 'Thùng chung', defaultVisible: true },
  { key: 'cast_expr', label: 'Chùm đúc', defaultVisible: true },
  { key: 'cast_total', label: 'SL Đúc (SP)', defaultVisible: true },
  { key: 'vacuum', label: 'Chân không (kg/cm²)', defaultVisible: true },
  { key: 'pour_temp', label: 'Nhiệt độ rót (°C)', defaultVisible: true },
  { key: 'weight_time', label: 'KL (kg) / TG (s)', defaultVisible: false },
  { key: 'pour_speed', label: 'Vận tốc (kg/s)', defaultVisible: true },
  { key: 'violation', label: 'Cảnh báo CN', defaultVisible: true },
  { key: 'anomaly_note', label: 'Ghi chú bất thường', defaultVisible: true },
  { key: 'photos', label: 'Ảnh', defaultVisible: false },
];

const COL_STORAGE_PREFIX = 'vico_qms_report_book_cols_';

function loadSavedColumns(storageKey: string, defs: ColumnDef[]): Set<string> {
  try {
    const raw = localStorage.getItem(storageKey);
    if (raw) {
      const parsed = JSON.parse(raw) as string[];
      if (Array.isArray(parsed) && parsed.length > 0) {
        return new Set(parsed);
      }
    }
  } catch {
    // ignore storage parse error
  }
  return new Set(defs.filter((d) => d.defaultVisible).map((d) => d.key));
}

function fmtNegVac(min: number | null, max: number | null): string {
  if (min == null && max == null) return '—';
  const f = (v: number) => `-${Math.abs(v).toFixed(2).replace('.', ',')}`;
  if (min != null && max != null) {
    if (Math.abs(min - max) < 1e-6) return f(min);
    return `${f(min)} ÷ ${f(max)}`;
  }
  return f((min ?? max)!);
}

interface Props {
  session: AuthSession;
  fixedFormTab?: FormTabKey;
  onEditReport: (target: EditingReportTarget) => void;
  onCreateNewDailyReport: () => void;
}

export const QualityReportBookPage: React.FC<Props> = ({
  session,
  fixedFormTab,
  onEditReport,
  onCreateNewDailyReport,
}) => {
  const canViewAll = Boolean(session.permissions['reports.view_all']);
  const canCreateReport = Boolean(
    session.permissions['reports.create_edit_own_24h'] ||
      session.permissions['reports.unlock_override_24h'],
  );
  const canUnlock24h = Boolean(session.permissions['reports.unlock_override_24h']);
  const ownWorkshop = session.user.workshop_unit || null;

  // Quyền truy cập từng biểu mẫu theo xưởng / NCCN & Quản lý
  const allowBM0403 =
    canViewAll || ownWorkshop?.default_form_code === 'BM.KTCN.04.03';
  const allowBM0402 =
    canViewAll || ownWorkshop?.default_form_code === 'BM.KTCN.04.02';

  const [activeTab, setActiveTab] = useState<FormTabKey>(() => {
    if (fixedFormTab) return fixedFormTab;
    return allowBM0403 ? 'BM0403' : 'BM0402';
  });
  const [granularity, setGranularity] = useState<GranularityMode>('REPORT');

  useEffect(() => {
    if (fixedFormTab) {
      setActiveTab(fixedFormTab);
    }
  }, [fixedFormTab]);

  // Đảm bảo chuyển đúng Tab khi đổi tài khoản Dev Persona
  useEffect(() => {
    if (fixedFormTab) return;
    if (activeTab === 'BM0403' && !allowBM0403 && allowBM0402) {
      setActiveTab('BM0402');
    } else if (activeTab === 'BM0402' && !allowBM0402 && allowBM0403) {
      setActiveTab('BM0403');
    }
  }, [allowBM0403, allowBM0402, fixedFormTab, session.user.id]);

  const [workshops, setWorkshops] = useState<WorkshopUnitItem[]>([]);
  const [selectedWorkshopId, setSelectedWorkshopId] = useState<string>('');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const [bm0403Reports, setBm0403Reports] = useState<BM0403ReportItem[]>([]);
  const [bm0402Reports, setBm0402Reports] = useState<BM0402ReportItem[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Cấu hình ẩn/hiện trường dữ liệu (tách riêng cho 4 tổ hợp Tab × Chế độ dòng)
  const colContextKey = `${activeTab}_${granularity}`;
  const activeColDefs = useMemo(() => {
    if (activeTab === 'BM0403') {
      return granularity === 'REPORT' ? BM0403_REPORT_COLUMNS : BM0403_LINE_COLUMNS;
    }
    return granularity === 'REPORT' ? BM0402_REPORT_COLUMNS : BM0402_LINE_COLUMNS;
  }, [activeTab, granularity]);

  const [visibleCols, setVisibleCols] = useState<Set<string>>(() =>
    loadSavedColumns(`${COL_STORAGE_PREFIX}${colContextKey}`, activeColDefs),
  );
  const [colMenuOpen, setColMenuOpen] = useState(false);
  const colMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setVisibleCols(
      loadSavedColumns(`${COL_STORAGE_PREFIX}${colContextKey}`, activeColDefs),
    );
  }, [colContextKey, activeColDefs]);

  useEffect(() => {
    const onDocClick = (ev: MouseEvent) => {
      if (colMenuRef.current && !colMenuRef.current.contains(ev.target as Node)) {
        setColMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const persistVisibleCols = (nextSet: Set<string>) => {
    setVisibleCols(nextSet);
    try {
      localStorage.setItem(
        `${COL_STORAGE_PREFIX}${colContextKey}`,
        JSON.stringify(Array.from(nextSet)),
      );
    } catch {
      // ignore storage quota errors
    }
  };

  const toggleColumn = (key: string) => {
    const next = new Set(visibleCols);
    if (next.has(key)) {
      if (next.size <= 2) return; // Giữ tối thiểu 2 cột
      next.delete(key);
    } else {
      next.add(key);
    }
    persistVisibleCols(next);
  };

  // Modal Xem chi tiết / Xuất Zalo / In
  const [detail0403, setDetail0403] = useState<BM0403ReportItem | null>(null);
  const [detail0402, setDetail0402] = useState<BM0402ReportItem | null>(null);
  const [previewPngBlob, setPreviewPngBlob] = useState<Blob | null>(null);
  const [previewPngUrl, setPreviewPngUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState<boolean>(false);
  const [printingId, setPrintingId] = useState<number | null>(null);

  useEffect(() => {
    return () => {
      if (previewPngUrl) URL.revokeObjectURL(previewPngUrl);
    };
  }, [previewPngUrl]);

  // Nạp danh sách phân xưởng đánh giá cho bộ lọc của NCCN & Quản lý
  useEffect(() => {
    apiFetch<WorkshopUnitItem[]>('/api/catalog/workshops')
      .then((list) => setWorkshops(list.filter((w) => w.has_daily_report)))
      .catch(console.error);
    setSelectedWorkshopId('');
  }, [session.user.id]);

  const fetchReports = async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const qs = new URLSearchParams({ limit: '200' });
      if (dateFrom) qs.set('date_from', dateFrom);
      if (dateTo) qs.set('date_to', dateTo);

      if (activeTab === 'BM0403' && allowBM0403) {
        if (canViewAll && selectedWorkshopId) {
          qs.set('workshop_unit_id', selectedWorkshopId);
        }
        const list = await apiFetch<BM0403ReportItem[]>(
          `/api/reports/bm0403?${qs.toString()}`,
        );
        setBm0403Reports(list);
      } else if (activeTab === 'BM0402' && allowBM0402) {
        const list = await apiFetch<BM0402ReportItem[]>(
          `/api/reports/bm0402?${qs.toString()}`,
        );
        setBm0402Reports(list);
      }
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchReports();
  }, [activeTab, selectedWorkshopId, dateFrom, dateTo, session.user.id]);

  // Lọc từ khóa tìm kiếm trên Client
  const filtered0403 = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return bm0403Reports;
    return bm0403Reports.filter((rep) => {
      if (
        rep.report_date.toLowerCase().includes(q) ||
        rep.workshop_unit.name.toLowerCase().includes(q) ||
        rep.reporter_name.toLowerCase().includes(q) ||
        rep.shift_label.toLowerCase().includes(q) ||
        (rep.notes || '').toLowerCase().includes(q)
      ) {
        return true;
      }
      return rep.lines.some(
        (ln) =>
          ln.product.code.toLowerCase().includes(q) ||
          ln.product.name.toLowerCase().includes(q) ||
          (ln.product.customer?.name || '').toLowerCase().includes(q) ||
          ln.product.steel_grade.toLowerCase().includes(q) ||
          (ln.heat_code || '').toLowerCase().includes(q),
      );
    });
  }, [bm0403Reports, searchQuery]);

  const filtered0402 = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return bm0402Reports;
    return bm0402Reports.filter((rep) => {
      if (
        rep.report_date.toLowerCase().includes(q) ||
        rep.workshop_unit.name.toLowerCase().includes(q) ||
        rep.reporter_name.toLowerCase().includes(q) ||
        rep.shift_label.toLowerCase().includes(q) ||
        (rep.notes || '').toLowerCase().includes(q)
      ) {
        return true;
      }
      return rep.lines.some(
        (ln) =>
          ln.product.code.toLowerCase().includes(q) ||
          ln.product.name.toLowerCase().includes(q) ||
          (ln.product.customer?.name || '').toLowerCase().includes(q) ||
          ln.product.steel_grade.toLowerCase().includes(q) ||
          (ln.heat_code || '').toLowerCase().includes(q) ||
          (ln.anomaly_note || '').toLowerCase().includes(q),
      );
    });
  }, [bm0402Reports, searchQuery]);

  // Phẳng hóa sang chế độ Chi tiết từng dòng Sản phẩm
  const flatLines0403 = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return filtered0403.flatMap((rep) =>
      rep.lines
        .filter((ln) => {
          if (!q) return true;
          const repMatch =
            rep.report_date.toLowerCase().includes(q) ||
            rep.workshop_unit.name.toLowerCase().includes(q) ||
            rep.reporter_name.toLowerCase().includes(q);
          if (repMatch) return true;
          return (
            ln.product.code.toLowerCase().includes(q) ||
            ln.product.name.toLowerCase().includes(q) ||
            (ln.product.customer?.name || '').toLowerCase().includes(q) ||
            ln.product.steel_grade.toLowerCase().includes(q) ||
            (ln.heat_code || '').toLowerCase().includes(q)
          );
        })
        .map((ln) => ({ rep, ln })),
    );
  }, [filtered0403, searchQuery]);

  const flatLines0402 = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return filtered0402.flatMap((rep) =>
      rep.lines
        .filter((ln) => {
          if (!q) return true;
          const repMatch =
            rep.report_date.toLowerCase().includes(q) ||
            rep.reporter_name.toLowerCase().includes(q);
          if (repMatch) return true;
          return (
            ln.product.code.toLowerCase().includes(q) ||
            ln.product.name.toLowerCase().includes(q) ||
            (ln.product.customer?.name || '').toLowerCase().includes(q) ||
            ln.product.steel_grade.toLowerCase().includes(q) ||
            (ln.heat_code || '').toLowerCase().includes(q) ||
            (ln.anomaly_note || '').toLowerCase().includes(q)
          );
        })
        .map((ln) => ({ rep, ln })),
    );
  }, [filtered0402, searchQuery]);

  // Tính Dashboard thông số cơ bản phía trên theo đúng dữ liệu đang lọc
  const stats0403 = useMemo(() => {
    let totalEval = 0;
    let totalScrap = 0;
    let totalRework = 0;
    let totalPhotos = 0;
    let totalLines = 0;

    for (const r of filtered0403) {
      totalEval += r.summary_stats.total_evaluated_qty;
      totalScrap += r.summary_stats.total_scrap_qty;
      totalRework += r.summary_stats.total_rework_qty;
      totalPhotos += r.summary_stats.total_photos;
      totalLines += r.lines.length;
    }
    const totalPass = Math.max(0, totalEval - totalScrap - totalRework);
    const passPct = totalEval > 0 ? ((totalPass * 100) / totalEval).toFixed(1) : '0.0';
    const reworkPct =
      totalEval > 0 ? ((totalRework * 100) / totalEval).toFixed(1) : '0.0';
    const scrapPct = totalEval > 0 ? ((totalScrap * 100) / totalEval).toFixed(1) : '0.0';

    return {
      reportCount: filtered0403.length,
      totalLines,
      totalEval,
      totalPass,
      totalRework,
      totalScrap,
      totalPhotos,
      passPct,
      reworkPct,
      scrapPct,
    };
  }, [filtered0403]);

  const stats0402 = useMemo(() => {
    let totalCastPcs = 0;
    let totalLines = 0;
    let totalViolations = 0;
    let totalPhotos = 0;
    let totalPourGroups = 0;

    for (const r of filtered0402) {
      totalCastPcs += r.summary_stats.total_cast_pcs;
      totalLines += r.summary_stats.total_lines;
      totalViolations += r.summary_stats.violation_line_count;
      totalPhotos += r.summary_stats.total_photos;
      totalPourGroups += r.pour_groups.length;
    }
    const violationPct =
      totalLines > 0 ? ((totalViolations * 100) / totalLines).toFixed(1) : '0.0';

    return {
      reportCount: filtered0402.length,
      totalLines,
      totalCastPcs,
      totalPourGroups,
      totalViolations,
      violationPct,
      totalPhotos,
    };
  }, [filtered0402]);

  // Xem chi tiết phiếu & nạp ảnh kết xuất chuẩn
  const openViewModal0403 = async (rep: BM0403ReportItem) => {
    setDetail0402(null);
    setDetail0403(rep);
    setPreviewLoading(true);
    if (previewPngUrl) {
      URL.revokeObjectURL(previewPngUrl);
      setPreviewPngUrl(null);
      setPreviewPngBlob(null);
    }
    try {
      const blob = await apiFetchBlob(`/api/reports/bm0403/${rep.id}/export-image.png`);
      setPreviewPngBlob(blob);
      setPreviewPngUrl(URL.createObjectURL(blob));
    } catch {
      // ignore preview error
    } finally {
      setPreviewLoading(false);
    }
  };

  const openViewModal0402 = async (rep: BM0402ReportItem) => {
    setDetail0403(null);
    setDetail0402(rep);
    setPreviewLoading(true);
    if (previewPngUrl) {
      URL.revokeObjectURL(previewPngUrl);
      setPreviewPngUrl(null);
      setPreviewPngBlob(null);
    }
    try {
      const blob = await apiFetchBlob(`/api/reports/bm0402/${rep.id}/export-image.png`);
      setPreviewPngBlob(blob);
      setPreviewPngUrl(URL.createObjectURL(blob));
    } catch {
      // ignore preview error
    } finally {
      setPreviewLoading(false);
    }
  };

  const closeDetailModal = () => {
    setDetail0403(null);
    setDetail0402(null);
    if (previewPngUrl) {
      URL.revokeObjectURL(previewPngUrl);
      setPreviewPngUrl(null);
      setPreviewPngBlob(null);
    }
  };

  // In phiếu biểu mẫu chuẩn VICO khổ A4 ngang nét cao
  const handlePrintReport = async (
    formType: FormTabKey,
    reportId: number,
    titleLabel: string,
  ) => {
    setPrintingId(reportId);
    try {
      const endpoint =
        formType === 'BM0403'
          ? `/api/reports/bm0403/${reportId}/export-image.png`
          : `/api/reports/bm0402/${reportId}/export-image.png`;
      const blob = await apiFetchBlob(endpoint);
      const imgUrl = URL.createObjectURL(blob);

      const printWin = window.open('', '_blank', 'width=1200,height=850');
      if (!printWin) {
        URL.revokeObjectURL(imgUrl);
        alert('Trình duyệt đang chặn cửa sổ bật lên (Popup). Vui lòng cho phép để In phiếu.');
        return;
      }

      printWin.document.open();
      printWin.document.write(`<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <title>${titleLabel}</title>
  <style>
    @page { size: A4 landscape; margin: 8mm; }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      background: #ffffff;
      display: flex;
      justify-content: center;
      align-items: flex-start;
      font-family: Arial, sans-serif;
    }
    img {
      max-width: 100%;
      max-height: 192mm;
      width: auto;
      height: auto;
      object-fit: contain;
    }
  </style>
</head>
<body>
  <img id="reportSheet" src="${imgUrl}" alt="${titleLabel}" />
  <script>
    const img = document.getElementById('reportSheet');
    img.onload = function() {
      setTimeout(function() {
        window.focus();
        window.print();
      }, 150);
    };
    window.onafterprint = function() {
      URL.revokeObjectURL("${imgUrl}");
    };
  </script>
</body>
</html>`);
      printWin.document.close();
    } catch (err) {
      alert((err as Error).message);
    } finally {
      setPrintingId(null);
    }
  };

  // Mở khóa 24h trực tiếp trên Sổ báo cáo cho NCCN / Admin
  const handleUnlockReport = async (formType: FormTabKey, reportId: number) => {
    try {
      if (formType === 'BM0403') {
        const updated = await apiFetch<BM0403ReportItem>(
          `/api/reports/bm0403/${reportId}/unlock`,
          {
            method: 'POST',
            body: JSON.stringify({
              hours: 24,
              reason: 'Mở khóa 24h từ Sổ báo cáo chất lượng',
            }),
          },
        );
        setBm0403Reports((prev) => prev.map((r) => (r.id === reportId ? updated : r)));
        if (detail0403?.id === reportId) setDetail0403(updated);
      } else {
        const updated = await apiFetch<BM0402ReportItem>(
          `/api/reports/bm0402/${reportId}/unlock`,
          {
            method: 'POST',
            body: JSON.stringify({
              hours: 24,
              reason: 'Mở khóa 24h từ Sổ báo cáo chất lượng',
            }),
          },
        );
        setBm0402Reports((prev) => prev.map((r) => (r.id === reportId ? updated : r)));
        if (detail0402?.id === reportId) setDetail0402(updated);
      }
      setToastMsg('Đã mở khóa chỉnh sửa thêm 24h cho phiếu báo cáo!');
      setTimeout(() => setToastMsg(null), 4000);
    } catch (err) {
      alert((err as Error).message);
    }
  };

  const handleCopyPreviewClipboard = async () => {
    if (!previewPngBlob) return;
    try {
      await navigator.clipboard.write([
        new ClipboardItem({ 'image/png': previewPngBlob }),
      ]);
      setToastMsg('✓ Đã copy Ảnh bảng báo cáo vào Clipboard! Mở Zalo bấm Ctrl+V.');
      setTimeout(() => setToastMsg(null), 4000);
    } catch {
      setToastMsg('Trình duyệt chặn copy ảnh trực tiếp — hãy bấm Tải PNG.');
      setTimeout(() => setToastMsg(null), 4000);
    }
  };

  const evalWorkshopsOnly = workshops.filter(
    (w) => w.default_form_code === 'BM.KTCN.04.03',
  );

  return (
    <div className="space-y-5">
      {/* Header Trang Tổng hợp Báo cáo Chuẩn XBuddy */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-[22px] leading-7 font-bold tracking-[-0.015em] text-[#101828]">
              {activeTab === 'BM0402'
                ? 'Tổng hợp báo cáo công nghệ đúc'
                : 'Tổng hợp đánh giá chất lượng'}
            </h1>
            {canViewAll ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11.5px] font-medium bg-[#ECFDF3] text-[#027A48]">
                <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-[#12B76A]" />
                {activeTab === 'BM0402'
                  ? 'Biểu mẫu: BM.KTCN.04.02 (PX Đúc 1)'
                  : 'Biểu mẫu: BM.KTCN.04.03 (Tất cả phân xưởng đánh giá)'}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11.5px] font-medium bg-[#EEF2FF] text-[#4338CA]">
                <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-[#4F46E5]" />
                Phạm vi riêng: {ownWorkshop?.name || 'Phân xưởng cố định'}
              </span>
            )}
          </div>
          <p className="text-[13px] text-[#667085] mt-1">
            {activeTab === 'BM0402'
              ? 'Tra cứu, lọc, tùy chỉnh cột dữ liệu, xem chi tiết, mở sửa 24h và in biểu mẫu báo cáo công nghệ đúc BM.KTCN.04.02.'
              : 'Tra cứu, lọc, tùy chỉnh cột dữ liệu, xem chi tiết, mở sửa 24h và in biểu mẫu đánh giá chất lượng BM.KTCN.04.03.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={fetchReports}
            className="h-9 bg-white border border-[#D0D5DD] hover:bg-[#F9FAFB] text-[#344054] text-[13px] font-medium px-3.5 rounded-lg flex items-center gap-1.5 transition"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#667085] ${loading ? 'animate-spin' : ''}`} />
            Làm mới
          </button>
          {canCreateReport && (
            <button
              type="button"
              onClick={onCreateNewDailyReport}
              className="h-9 bg-[#4F46E5] hover:bg-[#4338CA] text-white text-[13px] font-semibold px-4 rounded-lg flex items-center gap-1.5 shadow-2xs transition"
            >
              <FilePlus2 className="w-4 h-4" />
              Lập báo cáo hàng ngày
            </button>
          )}
        </div>
      </div>

      {toastMsg && (
        <div className="bg-emerald-50 border border-emerald-300 text-emerald-900 px-4 py-2.5 rounded-xl text-xs font-semibold flex items-center justify-between">
          <span>{toastMsg}</span>
          <button
            type="button"
            onClick={() => setToastMsg(null)}
            className="underline ml-3"
          >
            Đóng
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="bg-rose-50 border border-rose-200 text-rose-800 px-4 py-3 rounded-xl text-xs font-semibold">
          {errorMsg}
        </div>
      )}

      {/* PHÍA TRÊN: DASHBOARD CÁC THÔNG SỐ CƠ BẢN (CÓ VIỀN RÕ NÉT XUNG QUANH) */}
      {activeTab === 'BM0403' ? (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3.5">
          <div className="bg-white rounded-xl border border-slate-300 p-4 shadow-xs">
            <div className="text-[11px] font-semibold text-slate-500">
              Số phiếu báo cáo
            </div>
            <div className="text-2xl font-extrabold text-slate-900 mt-1">
              {stats0403.reportCount}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              {stats0403.totalLines} lượt mã sản phẩm
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-300 p-4 shadow-xs">
            <div className="text-[11px] font-semibold text-slate-500">
              Tổng SL Đánh giá
            </div>
            <div className="text-2xl font-extrabold text-blue-700 mt-1">
              {stats0403.totalEval.toLocaleString('vi-VN')}{' '}
              <span className="text-xs font-semibold">SP</span>
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              Tổng kiểm tra trong sổ đang lọc
            </div>
          </div>

          <div className="bg-emerald-50/70 rounded-xl border border-emerald-300 p-4 shadow-xs">
            <div className="text-[11px] font-bold text-emerald-800 flex items-center gap-1">
              <CheckCircle2 className="w-3.5 h-3.5" /> Tỷ lệ Đạt ngay
            </div>
            <div className="text-2xl font-extrabold text-emerald-700 mt-1">
              {stats0403.passPct}%
            </div>
            <div className="text-[11px] text-emerald-800/80 mt-0.5">
              {stats0403.totalPass.toLocaleString('vi-VN')} /{' '}
              {stats0403.totalEval.toLocaleString('vi-VN')} SP đạt
            </div>
          </div>

          <div className="bg-amber-50/70 rounded-xl border border-amber-300 p-4 shadow-xs">
            <div className="text-[11px] font-bold text-amber-900 flex items-center gap-1">
              <Wrench className="w-3.5 h-3.5" /> Tỷ lệ Xử lý (Sửa lại)
            </div>
            <div className="text-2xl font-extrabold text-amber-700 mt-1">
              {stats0403.reworkPct}%
            </div>
            <div className="text-[11px] text-amber-900/80 mt-0.5">
              {stats0403.totalRework.toLocaleString('vi-VN')} SP xử lý (không trùng)
            </div>
          </div>

          <div className="bg-rose-50/70 rounded-xl border border-rose-300 p-4 shadow-xs col-span-2 lg:col-span-1">
            <div className="text-[11px] font-bold text-rose-900 flex items-center gap-1">
              <AlertOctagon className="w-3.5 h-3.5" /> Tỷ lệ Hỏng (Phế hủy)
            </div>
            <div className="text-2xl font-extrabold text-rose-700 mt-1">
              {stats0403.scrapPct}%
            </div>
            <div className="text-[11px] text-rose-800/80 mt-0.5">
              {stats0403.totalScrap.toLocaleString('vi-VN')} SP hỏng ·{' '}
              {stats0403.totalPhotos} ảnh lỗi
            </div>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3.5">
          <div className="bg-white rounded-xl border border-slate-300 p-4 shadow-xs">
            <div className="text-[11px] font-semibold text-slate-500">Số ca báo cáo</div>
            <div className="text-2xl font-extrabold text-slate-900 mt-1">
              {stats0402.reportCount}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              {stats0402.totalLines} dòng sản phẩm rót
            </div>
          </div>

          <div className="bg-emerald-50/70 rounded-xl border border-emerald-300 p-4 shadow-xs">
            <div className="text-[11px] font-bold text-emerald-800 flex items-center gap-1">
              <Flame className="w-3.5 h-3.5" /> Tổng Sản lượng Đúc
            </div>
            <div className="text-2xl font-extrabold text-emerald-700 mt-1">
              {stats0402.totalCastPcs.toLocaleString('vi-VN')}{' '}
              <span className="text-xs font-semibold">SP</span>
            </div>
            <div className="text-[11px] text-emerald-800/80 mt-0.5">
              Đã quy đổi từ chùm đúc
            </div>
          </div>

          <div className="bg-blue-50/70 rounded-xl border border-blue-300 p-4 shadow-xs">
            <div className="text-[11px] font-bold text-blue-900 flex items-center gap-1">
              <Layers className="w-3.5 h-3.5" /> Thùng rót chung
            </div>
            <div className="text-2xl font-extrabold text-blue-700 mt-1">
              {stats0402.totalPourGroups}
            </div>
            <div className="text-[11px] text-blue-800/80 mt-0.5">
              Nhóm thùng dùng chung thông số
            </div>
          </div>

          <div className="bg-rose-50/70 rounded-xl border border-rose-300 p-4 shadow-xs">
            <div className="text-[11px] font-bold text-rose-900 flex items-center gap-1">
              <AlertTriangle className="w-3.5 h-3.5" /> Vượt ngưỡng CN
            </div>
            <div className="text-2xl font-extrabold text-rose-700 mt-1">
              {stats0402.totalViolations}{' '}
              <span className="text-xs font-semibold">dòng</span>
            </div>
            <div className="text-[11px] text-rose-800/80 mt-0.5">
              Chiếm {stats0402.violationPct}% tổng dòng rót
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-300 p-4 shadow-xs col-span-2 lg:col-span-1">
            <div className="text-[11px] font-semibold text-slate-500">
              Ảnh hiện trường đúc
            </div>
            <div className="text-2xl font-extrabold text-slate-800 mt-1">
              {stats0402.totalPhotos} <span className="text-xs font-semibold">ảnh</span>
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              Đính kèm theo dòng đúc
            </div>
          </div>
        </div>
      )}

      {/* BỘ LỌC + CHUYỂN CHẾ ĐỘ DÒNG + THÊM/BỚT CỘT HIỂN THỊ */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-visible">
        <div className="p-4 border-b border-slate-200 flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-wrap items-end gap-2.5">
            {canViewAll && activeTab === 'BM0403' && (
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Phân xưởng
                </label>
                <select
                  aria-label="Lọc theo phân xưởng"
                  value={selectedWorkshopId}
                  onChange={(e) => setSelectedWorkshopId(e.target.value)}
                  className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs font-semibold bg-white text-slate-900"
                >
                  <option value="">Tất cả phân xưởng đánh giá</option>
                  {evalWorkshopsOnly.map((w) => (
                    <option key={w.id} value={String(w.id)}>
                      {w.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Từ ngày
              </label>
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Đến ngày
              </label>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white"
              />
            </div>

            {(dateFrom || dateTo || selectedWorkshopId) && (
              <button
                type="button"
                onClick={() => {
                  setDateFrom('');
                  setDateTo('');
                  setSelectedWorkshopId('');
                }}
                className="text-xs text-slate-500 hover:text-slate-900 px-2 py-1.5 underline"
              >
                Xóa lọc
              </button>
            )}

            <div className="relative">
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Tìm kiếm nhanh
              </label>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Mã SP, tên SP, khách, người lập..."
                  className="border border-slate-300 rounded-lg pl-8 pr-3 py-1.5 text-xs w-56 focus:outline-none focus:ring-2 focus:ring-orange-500"
                />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Chuyển đổi 2 chế độ dòng: Theo phiếu báo cáo vs Chi tiết từng SP */}
            <div className="inline-flex rounded-lg border border-slate-300 bg-slate-100 p-0.5">
              <button
                type="button"
                onClick={() => setGranularity('REPORT')}
                className={`px-2.5 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 transition ${
                  granularity === 'REPORT'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <List className="w-3.5 h-3.5" />
                Theo phiếu báo cáo
              </button>
              <button
                type="button"
                onClick={() => setGranularity('PRODUCT_LINE')}
                className={`px-2.5 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 transition ${
                  granularity === 'PRODUCT_LINE'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Package className="w-3.5 h-3.5" />
                Chi tiết từng SP
              </button>
            </div>

            {/* Popover Thêm / Bớt trường dữ liệu (Cột hiển thị) */}
            <div className="relative" ref={colMenuRef}>
              <button
                type="button"
                onClick={() => setColMenuOpen((v) => !v)}
                className="border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 shadow-2xs"
              >
                <Columns3 className="w-3.5 h-3.5 text-orange-600" />
                <span>
                  Trường dữ liệu ({visibleCols.size}/{activeColDefs.length})
                </span>
              </button>

              {colMenuOpen && (
                <div className="absolute right-0 mt-1.5 w-64 bg-white rounded-xl border border-slate-200 shadow-xl p-3 z-40 space-y-2">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                    <span className="text-xs font-bold text-slate-900">
                      Thêm / Bớt cột hiển thị
                    </span>
                    <div className="flex items-center gap-2 text-[11px]">
                      <button
                        type="button"
                        onClick={() =>
                          persistVisibleCols(new Set(activeColDefs.map((d) => d.key)))
                        }
                        className="text-blue-700 hover:underline font-semibold"
                      >
                        Hiện hết
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          persistVisibleCols(
                            new Set(
                              activeColDefs
                                .filter((d) => d.defaultVisible)
                                .map((d) => d.key),
                            ),
                          )
                        }
                        title="Khôi phục cột mặc định"
                        className="text-slate-500 hover:text-slate-900 inline-flex items-center gap-0.5"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Mặc định
                      </button>
                    </div>
                  </div>

                  <div className="max-h-64 overflow-y-auto space-y-1 pr-1">
                    {activeColDefs.map((col) => {
                      const checked = visibleCols.has(col.key);
                      return (
                        <label
                          key={col.key}
                          className="flex items-center gap-2 px-2 py-1 rounded hover:bg-slate-50 cursor-pointer text-xs text-slate-800"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleColumn(col.key)}
                            className="rounded border-slate-300 text-orange-600 focus:ring-orange-500"
                          />
                          <span>{col.label}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* BẢNG DỮ LIỆU DANH SÁCH (LIST TABLE) */}
        <div className="overflow-x-auto">
          {loading ? (
            <div className="p-10 text-center text-xs text-slate-500">
              Đang tải Sổ báo cáo chất lượng...
            </div>
          ) : activeTab === 'BM0403' && granularity === 'REPORT' ? (
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="bg-slate-100/90 text-slate-700 border-b border-slate-200 text-left">
                  {activeColDefs
                    .filter((c) => visibleCols.has(c.key))
                    .map((col) => (
                      <th key={col.key} className="py-2.5 px-3 font-bold whitespace-nowrap">
                        {col.label}
                      </th>
                    ))}
                  <th className="py-2.5 px-3 font-bold text-right whitespace-nowrap sticky right-0 bg-slate-100">
                    Thao tác
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered0403.map((rep) => {
                  const st = rep.summary_stats;
                  const passQty = Math.max(
                    0,
                    st.total_evaluated_qty - st.total_scrap_qty - st.total_rework_qty,
                  );
                  const passPct =
                    st.total_evaluated_qty > 0
                      ? Math.round((passQty * 100) / st.total_evaluated_qty)
                      : 0;
                  const prodCodes = rep.lines.map((l) => l.product.name).join(', ');

                  return (
                    <tr key={rep.id} className="hover:bg-slate-50/80 transition">
                      {visibleCols.has('report_date') && (
                        <td className="py-2.5 px-3 font-mono font-bold text-slate-900 whitespace-nowrap">
                          {rep.report_date}
                        </td>
                      )}
                      {visibleCols.has('workshop') && (
                        <td className="py-2.5 px-3 font-semibold text-slate-800 whitespace-nowrap">
                          {rep.workshop_unit.name}
                        </td>
                      )}
                      {visibleCols.has('shift') && (
                        <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">
                          {rep.shift_label}
                        </td>
                      )}
                      {visibleCols.has('reporter') && (
                        <td className="py-2.5 px-3 font-medium text-slate-800 whitespace-nowrap">
                          {rep.reporter_name}
                        </td>
                      )}
                      {visibleCols.has('product_count') && (
                        <td className="py-2.5 px-3 text-center font-bold text-slate-800">
                          {rep.lines.length}
                        </td>
                      )}
                      {visibleCols.has('product_summary') && (
                        <td
                          className="py-2.5 px-3 text-slate-700 max-w-xs truncate"
                          title={prodCodes}
                        >
                          {prodCodes || '—'}
                        </td>
                      )}
                      {visibleCols.has('evaluated_qty') && (
                        <td className="py-2.5 px-3 font-extrabold text-slate-900 text-right whitespace-nowrap">
                          {st.total_evaluated_qty}
                        </td>
                      )}
                      {visibleCols.has('pass_qty') && (
                        <td className="py-2.5 px-3 font-semibold text-emerald-700 text-right whitespace-nowrap">
                          {passQty} ({passPct}%)
                        </td>
                      )}
                      {visibleCols.has('rework_qty') && (
                        <td className="py-2.5 px-3 font-semibold text-amber-700 text-right whitespace-nowrap">
                          {st.total_rework_qty} ({st.rework_rate_pct}%)
                        </td>
                      )}
                      {visibleCols.has('scrap_qty') && (
                        <td className="py-2.5 px-3 font-bold text-rose-700 text-right whitespace-nowrap">
                          {st.total_scrap_qty} ({st.scrap_rate_pct}%)
                        </td>
                      )}
                      {visibleCols.has('photos') && (
                        <td className="py-2.5 px-3 text-center whitespace-nowrap">
                          {st.total_photos > 0 ? (
                            <a
                              href={`/?album=${rep.album_share_token}`}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 hover:bg-blue-100 font-semibold"
                            >
                              {st.total_photos} ảnh
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          ) : (
                            <span className="text-slate-400">0</span>
                          )}
                        </td>
                      )}
                      {visibleCols.has('lock_status') && (
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          {rep.is_editable_now ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 font-semibold">
                              Đang mở sửa
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 font-medium">
                              <Lock className="w-3 h-3" /> Đã khóa 24h
                            </span>
                          )}
                        </td>
                      )}
                      {visibleCols.has('submitted_at') && (
                        <td className="py-2.5 px-3 text-slate-500 whitespace-nowrap">
                          {new Date(rep.submitted_at).toLocaleString('vi-VN')}
                        </td>
                      )}
                      {visibleCols.has('notes') && (
                        <td className="py-2.5 px-3 text-slate-600 max-w-[200px] truncate">
                          {rep.notes || '—'}
                        </td>
                      )}

                      {/* Cột Thao tác: Xem, Sửa, In, Mở khóa */}
                      <td className="py-2 px-3 text-right whitespace-nowrap sticky right-0 bg-white/95">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openViewModal0403(rep)}
                            title="Xem chi tiết & Xuất Zalo"
                            className="px-2 py-1 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold inline-flex items-center gap-1"
                          >
                            <Eye className="w-3.5 h-3.5 text-blue-600" />
                            <span>Xem</span>
                          </button>

                          {rep.is_editable_now ? (
                            <button
                              type="button"
                              onClick={() =>
                                onEditReport({
                                  formCode: 'BM.KTCN.04.03',
                                  reportId: rep.id,
                                  workshopCode: rep.workshop_unit.code,
                                })
                              }
                              title="Chuyển sang trang Báo cáo hàng ngày để sửa"
                              className="px-2 py-1 rounded-md bg-orange-50 hover:bg-orange-100 text-orange-800 border border-orange-200 font-semibold inline-flex items-center gap-1"
                            >
                              <Pencil className="w-3.5 h-3.5 text-orange-600" />
                              <span>Sửa</span>
                            </button>
                          ) : canUnlock24h ? (
                            <button
                              type="button"
                              onClick={() => handleUnlockReport('BM0403', rep.id)}
                              title="Mở khóa thêm 24h cho phân xưởng sửa"
                              className="px-2 py-1 rounded-md bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 font-semibold inline-flex items-center gap-1"
                            >
                              <Unlock className="w-3.5 h-3.5 text-amber-700" />
                              <span>Mở khóa</span>
                            </button>
                          ) : null}

                          <button
                            type="button"
                            disabled={printingId === rep.id}
                            onClick={() =>
                              handlePrintReport(
                                'BM0403',
                                rep.id,
                                `BM.KTCN.04.03 - ${rep.workshop_unit.name} - ${rep.report_date}`,
                              )
                            }
                            title="In phiếu biểu mẫu chuẩn A4 ngang"
                            className="px-2 py-1 rounded-md bg-slate-900 hover:bg-slate-800 text-white font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                          >
                            <Printer className="w-3.5 h-3.5" />
                            <span>In</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {filtered0403.length === 0 && (
                  <tr>
                    <td
                      colSpan={visibleCols.size + 1}
                      className="py-10 text-center text-slate-400"
                    >
                      Không có phiếu báo cáo BM.KTCN.04.03 nào phù hợp bộ lọc.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          ) : activeTab === 'BM0403' && granularity === 'PRODUCT_LINE' ? (
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="bg-slate-100/90 text-slate-700 border-b border-slate-200 text-left">
                  {activeColDefs
                    .filter((c) => visibleCols.has(c.key))
                    .map((col) => (
                      <th key={col.key} className="py-2.5 px-3 font-bold whitespace-nowrap">
                        {col.label}
                      </th>
                    ))}
                  <th className="py-2.5 px-3 font-bold text-right whitespace-nowrap sticky right-0 bg-slate-100">
                    Thao tác phiếu
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {flatLines0403.map(({ rep, ln }) => {
                  const lineScrap = ln.defect_rows.reduce((s, r) => s + r.scrap_qty, 0);
                  const lineRework = ln.defect_rows.reduce(
                    (m, r) => Math.max(m, r.rework_qty),
                    0,
                  );
                  const linePhotos = ln.defect_rows.reduce(
                    (s, r) => s + r.attachments.length,
                    0,
                  );
                  const reworkNames = ln.defect_rows
                    .filter((r) => r.rework_qty > 0 && r.rework_defect_type)
                    .map((r) => `${r.rework_defect_type!.name} (${r.rework_qty})`)
                    .join('; ');
                  const scrapNames = ln.defect_rows
                    .filter((r) => r.scrap_qty > 0 && r.scrap_defect_type)
                    .map((r) => `${r.scrap_defect_type!.name} (${r.scrap_qty})`)
                    .join('; ');
                  const hasReqNccn = ln.defect_rows.some(
                    (r) => r.handling_mode === 'REQUEST_NCCN',
                  );

                  return (
                    <tr
                      key={`${rep.id}_${ln.id}`}
                      className="hover:bg-slate-50/80 transition"
                    >
                      {visibleCols.has('report_date') && (
                        <td className="py-2.5 px-3 font-mono font-bold text-slate-900 whitespace-nowrap">
                          {rep.report_date}
                        </td>
                      )}
                      {visibleCols.has('workshop') && (
                        <td className="py-2.5 px-3 font-semibold text-slate-800 whitespace-nowrap">
                          {rep.workshop_unit.name}
                        </td>
                      )}
                      {visibleCols.has('shift') && (
                        <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">
                          {rep.shift_label}
                        </td>
                      )}
                      {visibleCols.has('reporter') && (
                        <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">
                          {rep.reporter_name}
                        </td>
                      )}
                      {visibleCols.has('product_code') && (
                        <td className="py-2.5 px-3 font-mono font-bold text-blue-800 whitespace-nowrap">
                          {ln.product.code}
                        </td>
                      )}
                      {visibleCols.has('product_name') && (
                        <td className="py-2.5 px-3 font-bold text-slate-900 whitespace-nowrap">
                          {ln.product.name}
                        </td>
                      )}
                      {visibleCols.has('customer') && (
                        <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">
                          {ln.product.customer?.name || ln.product.customer?.code || '—'}
                        </td>
                      )}
                      {visibleCols.has('steel_grade') && (
                        <td className="py-2.5 px-3 font-medium text-slate-700 whitespace-nowrap">
                          {ln.product.steel_grade}
                        </td>
                      )}
                      {visibleCols.has('heat_code') && (
                        <td className="py-2.5 px-3 font-mono text-slate-600 whitespace-nowrap">
                          {ln.heat_code || '—'}
                        </td>
                      )}
                      {visibleCols.has('evaluated_qty') && (
                        <td className="py-2.5 px-3 font-extrabold text-right text-slate-900">
                          {ln.evaluated_qty}
                        </td>
                      )}
                      {visibleCols.has('pass_info') && (
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          {ln.is_100_pass ? (
                            <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold">
                              Đạt 100% ({ln.evaluated_qty})
                            </span>
                          ) : (
                            <span className="font-semibold text-emerald-700">
                              {Math.max(0, ln.evaluated_qty - lineScrap - lineRework)} đạt
                            </span>
                          )}
                        </td>
                      )}
                      {visibleCols.has('rework_info') && (
                        <td
                          className="py-2.5 px-3 text-amber-800 max-w-xs truncate"
                          title={reworkNames}
                        >
                          {lineRework > 0 ? reworkNames : '0'}
                        </td>
                      )}
                      {visibleCols.has('scrap_info') && (
                        <td
                          className="py-2.5 px-3 font-semibold text-rose-700 max-w-xs truncate"
                          title={scrapNames}
                        >
                          {lineScrap > 0 ? scrapNames : '0'}
                        </td>
                      )}
                      {visibleCols.has('handling_mode') && (
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          {ln.is_100_pass ? (
                            '—'
                          ) : hasReqNccn ? (
                            <span className="px-2 py-0.5 rounded bg-rose-50 text-rose-800 border border-rose-200 font-semibold">
                              Đề nghị NCCN
                            </span>
                          ) : (
                            <span className="text-slate-600">Xưởng tự xử lý</span>
                          )}
                        </td>
                      )}
                      {visibleCols.has('photos') && (
                        <td className="py-2.5 px-3 text-center">
                          {linePhotos > 0 ? (
                            <span className="font-semibold text-blue-700">
                              {linePhotos} ảnh
                            </span>
                          ) : (
                            <span className="text-slate-400">0</span>
                          )}
                        </td>
                      )}
                      {visibleCols.has('note') && (
                        <td className="py-2.5 px-3 text-slate-600 max-w-[180px] truncate">
                          {ln.note || '—'}
                        </td>
                      )}

                      <td className="py-2 px-3 text-right whitespace-nowrap sticky right-0 bg-white/95">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openViewModal0403(rep)}
                            className="px-2 py-1 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold inline-flex items-center gap-1"
                          >
                            <Eye className="w-3.5 h-3.5 text-blue-600" />
                            <span>Xem</span>
                          </button>
                          {rep.is_editable_now && (
                            <button
                              type="button"
                              onClick={() =>
                                onEditReport({
                                  formCode: 'BM.KTCN.04.03',
                                  reportId: rep.id,
                                  workshopCode: rep.workshop_unit.code,
                                })
                              }
                              className="px-2 py-1 rounded-md bg-orange-50 hover:bg-orange-100 text-orange-800 border border-orange-200 font-semibold inline-flex items-center gap-1"
                            >
                              <Pencil className="w-3.5 h-3.5 text-orange-600" />
                              <span>Sửa</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              handlePrintReport(
                                'BM0403',
                                rep.id,
                                `BM.KTCN.04.03 - ${rep.workshop_unit.name} - ${rep.report_date}`,
                              )
                            }
                            className="px-2 py-1 rounded-md bg-slate-900 hover:bg-slate-800 text-white font-semibold inline-flex items-center gap-1"
                          >
                            <Printer className="w-3.5 h-3.5" />
                            <span>In</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {flatLines0403.length === 0 && (
                  <tr>
                    <td
                      colSpan={visibleCols.size + 1}
                      className="py-10 text-center text-slate-400"
                    >
                      Không có dòng sản phẩm BM.KTCN.04.03 nào phù hợp bộ lọc.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          ) : activeTab === 'BM0402' && granularity === 'REPORT' ? (
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="bg-slate-100/90 text-slate-700 border-b border-slate-200 text-left">
                  {activeColDefs
                    .filter((c) => visibleCols.has(c.key))
                    .map((col) => (
                      <th key={col.key} className="py-2.5 px-3 font-bold whitespace-nowrap">
                        {col.label}
                      </th>
                    ))}
                  <th className="py-2.5 px-3 font-bold text-right whitespace-nowrap sticky right-0 bg-slate-100">
                    Thao tác
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered0402.map((rep) => {
                  const st = rep.summary_stats;
                  const prodSummary = rep.lines.map((l) => l.product.name).join(', ');
                  return (
                    <tr key={rep.id} className="hover:bg-slate-50/80 transition">
                      {visibleCols.has('report_date') && (
                        <td className="py-2.5 px-3 font-mono font-bold text-slate-900 whitespace-nowrap">
                          {rep.report_date}
                        </td>
                      )}
                      {visibleCols.has('workshop') && (
                        <td className="py-2.5 px-3 font-semibold text-slate-800 whitespace-nowrap">
                          {rep.workshop_unit.name}
                        </td>
                      )}
                      {visibleCols.has('shift') && (
                        <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">
                          {rep.shift_label}
                        </td>
                      )}
                      {visibleCols.has('reporter') && (
                        <td className="py-2.5 px-3 font-medium text-slate-800 whitespace-nowrap">
                          {rep.reporter_name}
                        </td>
                      )}
                      {visibleCols.has('line_count') && (
                        <td className="py-2.5 px-3 text-center font-bold text-slate-800">
                          {st.total_lines}
                        </td>
                      )}
                      {visibleCols.has('product_summary') && (
                        <td
                          className="py-2.5 px-3 text-slate-700 max-w-xs truncate"
                          title={prodSummary}
                        >
                          {prodSummary || '—'}
                        </td>
                      )}
                      {visibleCols.has('pour_groups') && (
                        <td className="py-2.5 px-3 text-center text-blue-700 font-semibold">
                          {rep.pour_groups.length}
                        </td>
                      )}
                      {visibleCols.has('total_cast_pcs') && (
                        <td className="py-2.5 px-3 text-right font-extrabold text-emerald-700 whitespace-nowrap">
                          {st.total_cast_pcs} SP
                        </td>
                      )}
                      {visibleCols.has('violations') && (
                        <td className="py-2.5 px-3 text-center whitespace-nowrap">
                          {st.violation_line_count > 0 ? (
                            <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 font-bold">
                              {st.violation_line_count} dòng đỏ
                            </span>
                          ) : (
                            <span className="text-emerald-700 font-semibold">Đạt chuẩn</span>
                          )}
                        </td>
                      )}
                      {visibleCols.has('photos') && (
                        <td className="py-2.5 px-3 text-center">
                          {st.total_photos > 0 ? (
                            <a
                              href={`/?album=${rep.album_share_token}`}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 font-semibold"
                            >
                              {st.total_photos} ảnh
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          ) : (
                            <span className="text-slate-400">0</span>
                          )}
                        </td>
                      )}
                      {visibleCols.has('lock_status') && (
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          {rep.is_editable_now ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 font-semibold">
                              Đang mở sửa
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 font-medium">
                              <Lock className="w-3 h-3" /> Đã khóa 24h
                            </span>
                          )}
                        </td>
                      )}
                      {visibleCols.has('submitted_at') && (
                        <td className="py-2.5 px-3 text-slate-500 whitespace-nowrap">
                          {new Date(rep.submitted_at).toLocaleString('vi-VN')}
                        </td>
                      )}
                      {visibleCols.has('notes') && (
                        <td className="py-2.5 px-3 text-slate-600 max-w-[200px] truncate">
                          {rep.notes || '—'}
                        </td>
                      )}

                      <td className="py-2 px-3 text-right whitespace-nowrap sticky right-0 bg-white/95">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openViewModal0402(rep)}
                            className="px-2 py-1 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold inline-flex items-center gap-1"
                          >
                            <Eye className="w-3.5 h-3.5 text-blue-600" />
                            <span>Xem</span>
                          </button>

                          {rep.is_editable_now ? (
                            <button
                              type="button"
                              onClick={() =>
                                onEditReport({
                                  formCode: 'BM.KTCN.04.02',
                                  reportId: rep.id,
                                  workshopCode: rep.workshop_unit.code,
                                })
                              }
                              className="px-2 py-1 rounded-md bg-orange-50 hover:bg-orange-100 text-orange-800 border border-orange-200 font-semibold inline-flex items-center gap-1"
                            >
                              <Pencil className="w-3.5 h-3.5 text-orange-600" />
                              <span>Sửa</span>
                            </button>
                          ) : canUnlock24h ? (
                            <button
                              type="button"
                              onClick={() => handleUnlockReport('BM0402', rep.id)}
                              className="px-2 py-1 rounded-md bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 font-semibold inline-flex items-center gap-1"
                            >
                              <Unlock className="w-3.5 h-3.5 text-amber-700" />
                              <span>Mở khóa</span>
                            </button>
                          ) : null}

                          <button
                            type="button"
                            disabled={printingId === rep.id}
                            onClick={() =>
                              handlePrintReport(
                                'BM0402',
                                rep.id,
                                `BM.KTCN.04.02 - ${rep.workshop_unit.name} - ${rep.report_date}`,
                              )
                            }
                            className="px-2 py-1 rounded-md bg-slate-900 hover:bg-slate-800 text-white font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                          >
                            <Printer className="w-3.5 h-3.5" />
                            <span>In</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {filtered0402.length === 0 && (
                  <tr>
                    <td
                      colSpan={visibleCols.size + 1}
                      className="py-10 text-center text-slate-400"
                    >
                      Không có phiếu báo cáo BM.KTCN.04.02 nào phù hợp bộ lọc.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="bg-slate-100/90 text-slate-700 border-b border-slate-200 text-left">
                  {activeColDefs
                    .filter((c) => visibleCols.has(c.key))
                    .map((col) => (
                      <th key={col.key} className="py-2.5 px-3 font-bold whitespace-nowrap">
                        {col.label}
                      </th>
                    ))}
                  <th className="py-2.5 px-3 font-bold text-right whitespace-nowrap sticky right-0 bg-slate-100">
                    Thao tác phiếu
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {flatLines0402.map(({ rep, ln }) => (
                  <tr
                    key={`${rep.id}_${ln.id}`}
                    className="hover:bg-slate-50/80 transition"
                  >
                    {visibleCols.has('report_date') && (
                      <td className="py-2.5 px-3 font-mono font-bold text-slate-900 whitespace-nowrap">
                        {rep.report_date}
                      </td>
                    )}
                    {visibleCols.has('shift') && (
                      <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">
                        {rep.shift_label}
                      </td>
                    )}
                    {visibleCols.has('reporter') && (
                      <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">
                        {rep.reporter_name}
                      </td>
                    )}
                    {visibleCols.has('product_code') && (
                      <td className="py-2.5 px-3 font-mono font-bold text-blue-800 whitespace-nowrap">
                        {ln.product.code}
                      </td>
                    )}
                    {visibleCols.has('product_name') && (
                      <td className="py-2.5 px-3 font-bold text-slate-900 whitespace-nowrap">
                        {ln.product.name}
                      </td>
                    )}
                    {visibleCols.has('customer') && (
                      <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">
                        {ln.product.customer?.name || '—'}
                      </td>
                    )}
                    {visibleCols.has('steel_grade') && (
                      <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">
                        {ln.product.steel_grade}
                      </td>
                    )}
                    {visibleCols.has('heat_code') && (
                      <td className="py-2.5 px-3 font-mono text-slate-700 whitespace-nowrap">
                        {ln.heat_code || '—'}
                      </td>
                    )}
                    {visibleCols.has('pour_group') && (
                      <td className="py-2.5 px-3 font-mono text-blue-700 whitespace-nowrap">
                        {ln.pour_group?.group_code || '—'}
                      </td>
                    )}
                    {visibleCols.has('cast_expr') && (
                      <td className="py-2.5 px-3 font-mono text-center">
                        {ln.cast_qty_text || '—'}
                      </td>
                    )}
                    {visibleCols.has('cast_total') && (
                      <td className="py-2.5 px-3 font-extrabold text-right text-emerald-700">
                        {ln.cast_total_pcs ?? 0}
                      </td>
                    )}
                    {visibleCols.has('vacuum') && (
                      <td
                        className={`py-2.5 px-3 font-mono whitespace-nowrap ${
                          ln.violation_flags_json?.vacuum
                            ? 'text-rose-700 font-bold'
                            : 'text-slate-800'
                        }`}
                      >
                        {fmtNegVac(
                          ln.vacuum_actual_min_kgcm2,
                          ln.vacuum_actual_max_kgcm2,
                        )}
                      </td>
                    )}
                    {visibleCols.has('pour_temp') && (
                      <td
                        className={`py-2.5 px-3 font-mono text-right ${
                          ln.violation_flags_json?.temperature
                            ? 'text-rose-700 font-bold'
                            : 'text-slate-800'
                        }`}
                      >
                        {ln.pour_temp_actual_c ?? '—'}
                      </td>
                    )}
                    {visibleCols.has('weight_time') && (
                      <td className="py-2.5 px-3 font-mono text-slate-600 whitespace-nowrap">
                        {ln.pour_weight_kg ?? '—'} / {ln.pour_time_s ?? '—'}
                      </td>
                    )}
                    {visibleCols.has('pour_speed') && (
                      <td
                        className={`py-2.5 px-3 font-mono text-right ${
                          ln.violation_flags_json?.speed
                            ? 'text-rose-700 font-bold'
                            : 'text-slate-800'
                        }`}
                      >
                        {ln.pour_speed_actual_kgs ?? '—'}
                      </td>
                    )}
                    {visibleCols.has('violation') && (
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        {ln.has_spec_violation ? (
                          <span className="px-2 py-0.5 rounded bg-rose-100 text-rose-800 font-bold">
                            Vượt ngưỡng
                          </span>
                        ) : (
                          <span className="text-emerald-700 font-semibold">Chuẩn</span>
                        )}
                      </td>
                    )}
                    {visibleCols.has('anomaly_note') && (
                      <td className="py-2.5 px-3 text-slate-700 max-w-xs truncate">
                        {ln.anomaly_note || '—'}
                      </td>
                    )}
                    {visibleCols.has('photos') && (
                      <td className="py-2.5 px-3 text-center">
                        {ln.line_attachments?.length || 0}
                      </td>
                    )}

                    <td className="py-2 px-3 text-right whitespace-nowrap sticky right-0 bg-white/95">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openViewModal0402(rep)}
                          className="px-2 py-1 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold inline-flex items-center gap-1"
                        >
                          <Eye className="w-3.5 h-3.5 text-blue-600" />
                          <span>Xem</span>
                        </button>
                        {rep.is_editable_now && (
                          <button
                            type="button"
                            onClick={() =>
                              onEditReport({
                                formCode: 'BM.KTCN.04.02',
                                reportId: rep.id,
                                workshopCode: rep.workshop_unit.code,
                              })
                            }
                            className="px-2 py-1 rounded-md bg-orange-50 hover:bg-orange-100 text-orange-800 border border-orange-200 font-semibold inline-flex items-center gap-1"
                          >
                            <Pencil className="w-3.5 h-3.5 text-orange-600" />
                            <span>Sửa</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            handlePrintReport(
                              'BM0402',
                              rep.id,
                              `BM.KTCN.04.02 - ${rep.workshop_unit.name} - ${rep.report_date}`,
                            )
                          }
                          className="px-2 py-1 rounded-md bg-slate-900 hover:bg-slate-800 text-white font-semibold inline-flex items-center gap-1"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          <span>In</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
                {flatLines0402.length === 0 && (
                  <tr>
                    <td
                      colSpan={visibleCols.size + 1}
                      className="py-10 text-center text-slate-400"
                    >
                      Không có dòng sản phẩm đúc BM.KTCN.04.02 nào phù hợp bộ lọc.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* MODAL XEM CHI TIẾT, XUẤT ZALO & IN BIỂU MẪU CHUẨN */}
      {(detail0403 || detail0402) && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-3 sm:p-6">
          <div className="bg-white rounded-2xl max-w-6xl w-full max-h-[92vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="bg-slate-900 text-white px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-bold text-sm sm:text-base">
                  {detail0403
                    ? `Phiếu Báo cáo ${detail0403.form_code} — ${detail0403.workshop_unit.name} (Ngày ${detail0403.report_date})`
                    : `Phiếu Báo cáo ${detail0402!.form_code} — ${detail0402!.workshop_unit.name} (Ngày ${detail0402!.report_date})`}
                </h3>
                <p className="text-xs text-slate-300 mt-0.5">
                  Ca:{' '}
                  <strong>
                    {detail0403 ? detail0403.shift_label : detail0402!.shift_label}
                  </strong>{' '}
                  · Người lập:{' '}
                  <strong>
                    {detail0403 ? detail0403.reporter_name : detail0402!.reporter_name}
                  </strong>
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {(detail0403?.is_editable_now || detail0402?.is_editable_now) && (
                  <button
                    type="button"
                    onClick={() => {
                      const target: EditingReportTarget = detail0403
                        ? {
                            formCode: 'BM.KTCN.04.03',
                            reportId: detail0403.id,
                            workshopCode: detail0403.workshop_unit.code,
                          }
                        : {
                            formCode: 'BM.KTCN.04.02',
                            reportId: detail0402!.id,
                            workshopCode: detail0402!.workshop_unit.code,
                          };
                      closeDetailModal();
                      onEditReport(target);
                    }}
                    className="bg-orange-500 hover:bg-orange-600 text-slate-950 text-xs font-extrabold px-3 py-1.5 rounded-lg inline-flex items-center gap-1.5"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    Mở trang sửa báo cáo
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    if (detail0403) {
                      handlePrintReport(
                        'BM0403',
                        detail0403.id,
                        `BM.KTCN.04.03 - ${detail0403.workshop_unit.name} - ${detail0403.report_date}`,
                      );
                    } else if (detail0402) {
                      handlePrintReport(
                        'BM0402',
                        detail0402.id,
                        `BM.KTCN.04.02 - ${detail0402.workshop_unit.name} - ${detail0402.report_date}`,
                      );
                    }
                  }}
                  className="bg-white/10 hover:bg-white/20 text-white text-xs font-bold px-3 py-1.5 rounded-lg inline-flex items-center gap-1.5"
                >
                  <Printer className="w-3.5 h-3.5" />
                  In khổ A4 ngang
                </button>

                <button
                  type="button"
                  onClick={closeDetailModal}
                  className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="p-4 sm:p-5 bg-slate-100 flex-1 overflow-y-auto space-y-4">
              {/* Ảnh kết xuất biểu mẫu chuẩn VICO */}
              <div className="bg-white rounded-xl border border-slate-200 p-3 flex items-center justify-center min-h-[200px]">
                {previewLoading ? (
                  <span className="text-xs text-slate-500 font-medium">
                    Đang kết xuất tờ biểu mẫu chuẩn VICO độ nét cao...
                  </span>
                ) : previewPngUrl ? (
                  <img
                    src={previewPngUrl}
                    alt="Biểu mẫu báo cáo VICO"
                    className="max-w-full h-auto rounded border border-slate-200"
                  />
                ) : (
                  <span className="text-xs text-slate-400">
                    Không tải được ảnh xem trước.
                  </span>
                )}
              </div>

              {/* Chùm ảnh đính kèm thực tế nếu có */}
              {detail0403 && detail0403.summary_stats.total_photos > 0 && (
                <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-2.5">
                  <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                    <Camera className="w-4 h-4 text-blue-600" />
                    Ảnh lỗi đính kèm trên phiếu ({detail0403.summary_stats.total_photos}{' '}
                    ảnh)
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {detail0403.lines.flatMap((ln) =>
                      ln.defect_rows.flatMap((r) =>
                        r.attachments.map((att) => (
                          <a
                            key={att.id}
                            href={`${API_BASE}/api/reports/public-album/${detail0403.album_share_token}/photos/${att.id}`}
                            target="_blank"
                            rel="noreferrer"
                            className="w-16 h-16 rounded-lg overflow-hidden border border-slate-300 block hover:ring-2 hover:ring-orange-500"
                            title={`${ln.product.name}: ${att.original_filename}`}
                          >
                            <img
                              src={`${API_BASE}/api/reports/public-album/${detail0403.album_share_token}/photos/${att.id}`}
                              alt={att.original_filename}
                              className="w-full h-full object-cover"
                            />
                          </a>
                        )),
                      ),
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="p-3.5 border-t border-slate-200 bg-white flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={!previewPngBlob}
                  onClick={handleCopyPreviewClipboard}
                  className="bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-bold px-3.5 py-2 rounded-lg inline-flex items-center gap-1.5"
                >
                  <ClipboardCopy className="w-4 h-4" />
                  Copy Ảnh vào Clipboard (Dán Zalo)
                </button>

                {previewPngUrl && (
                  <a
                    href={previewPngUrl}
                    download={
                      detail0403
                        ? `BM_KTCN_04_03_${detail0403.workshop_unit.code}_${detail0403.report_date}.png`
                        : `BM_KTCN_04_02_${detail0402!.workshop_unit.code}_${detail0402!.report_date}.png`
                    }
                    className="bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold px-3.5 py-2 rounded-lg inline-flex items-center gap-1.5"
                  >
                    <Download className="w-4 h-4" />
                    Tải file PNG
                  </a>
                )}
              </div>

              <a
                href={`/?album=${
                  detail0403
                    ? detail0403.album_share_token
                    : detail0402!.album_share_token
                }`}
                target="_blank"
                rel="noreferrer"
                className="text-xs font-bold text-blue-700 hover:underline inline-flex items-center gap-1"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Mở Album ảnh Zalo
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
