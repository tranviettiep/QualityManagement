import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  Camera,
  CheckCircle2,
  Download,
  ExternalLink,
  Eye,
  FilePlus2,
  Flame,
  Layers,
  List,
  Lock,
  MoreHorizontal,
  Package,
  Pencil,
  Printer,
  RefreshCw,
  Search,
  Unlock,
  Wrench,
} from 'lucide-react';
import { apiFetch, apiFetchBlob } from '../api';
import {
  type ColumnVisibilityDef,
  useColumnVisibility,
} from '../hooks/useColumnVisibility';
import {
  AuthSession,
  BM0402ReportItem,
  BM0403ReportItem,
  WorkshopUnitItem,
} from '../types';
import {
  fmtNegVac,
  formatDateTimeVn,
  formatDateVn,
} from '../utils/formatters';
import { QuickDatePresetBar } from './QuickDatePresetBar';
import { ColumnPickerPopover } from './ui/ColumnPickerPopover';
import { ConfirmReasonModal } from './ui/ConfirmReasonModal';
import { useToast } from './ui/ToastProvider';
import { VacuumCurveModal } from './VacuumCurveModal';
import { EditingReportTarget } from './WorkshopPortalPage';

type FormTabKey = 'BM0403' | 'BM0402';
type GranularityMode = 'REPORT' | 'PRODUCT_LINE';

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const BM0403_REPORT_COLUMNS: ColumnVisibilityDef[] = [
  { key: 'report_date', label: 'Ngày báo cáo', defaultVisible: true, locked: true },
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

const BM0403_LINE_COLUMNS: ColumnVisibilityDef[] = [
  { key: 'report_date', label: 'Ngày báo cáo', defaultVisible: true, locked: true },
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

const BM0402_REPORT_COLUMNS: ColumnVisibilityDef[] = [
  { key: 'report_date', label: 'Ngày báo cáo', defaultVisible: true, locked: true },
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

const BM0402_LINE_COLUMNS: ColumnVisibilityDef[] = [
  { key: 'report_date', label: 'Ngày báo cáo', defaultVisible: true, locked: true },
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

const COL_STORAGE_PREFIX = 'vico_qms_rb_v2_cols_';

interface Props {
  session: AuthSession;
  fixedFormTab?: FormTabKey;
  initialFormTab?: FormTabKey;
  onEditReport: (target: EditingReportTarget) => void;
  onCreateNewDailyReport: () => void;
}

function useIsMobile(breakpointPx = 767): boolean {
  const [isMobile, setIsMobile] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(`(max-width: ${breakpointPx}px)`).matches
      : false,
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mql = window.matchMedia(`(max-width: ${breakpointPx}px)`);
    const update = () => setIsMobile(mql.matches);
    update();
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', update);
      return () => mql.removeEventListener('change', update);
    }
    mql.addListener(update);
    return () => mql.removeListener(update);
  }, [breakpointPx]);

  return isMobile;
}

export const QualityReportBookPage: React.FC<Props> = ({
  session,
  fixedFormTab,
  initialFormTab,
  onEditReport,
  onCreateNewDailyReport,
}) => {
  const { toast } = useToast();
  const isMobile = useIsMobile();

  const canViewAll = Boolean(session.permissions['reports.view_all']);
  // Bẫy RBAC #1: Chỉ người có quyền tạo/sửa mới thấy nút Lập báo cáo hàng ngày
  const canCreateReport = Boolean(session.permissions['reports.create_edit_own_24h']);
  const canUnlock24h = Boolean(session.permissions['reports.unlock_override_24h']);
  const ownWorkshop = session.user.workshop_unit || null;

  // Bẫy RBAC #2: Chỉ cho sửa khi có reports.create_edit_own_24h & đúng xưởng (nếu gắn workshop_unit_id)
  const canEditRow = (rep: { is_editable_now: boolean; workshop_unit_id: number }): boolean =>
    Boolean(rep.is_editable_now) &&
    Boolean(session.permissions['reports.create_edit_own_24h']) &&
    (!session.user.workshop_unit_id || session.user.workshop_unit_id === rep.workshop_unit_id);

  // Quyền truy cập từng biểu mẫu theo xưởng / NCCN & Quản lý
  const allowBM0403 =
    canViewAll || ownWorkshop?.default_form_code === 'BM.KTCN.04.03';
  const allowBM0402 =
    canViewAll || ownWorkshop?.default_form_code === 'BM.KTCN.04.02';

  const [activeTab, setActiveTab] = useState<FormTabKey>(() => {
    if (fixedFormTab) return fixedFormTab;
    if (initialFormTab) {
      if (initialFormTab === 'BM0402' && allowBM0402) return 'BM0402';
      if (initialFormTab === 'BM0403' && allowBM0403) return 'BM0403';
    }
    return allowBM0403 ? 'BM0403' : 'BM0402';
  });
  const [granularity, setGranularity] = useState<GranularityMode>('REPORT');

  useEffect(() => {
    if (fixedFormTab) {
      setActiveTab(fixedFormTab);
    } else if (initialFormTab) {
      if (initialFormTab === 'BM0402' && allowBM0402) {
        setActiveTab('BM0402');
      } else if (initialFormTab === 'BM0403' && allowBM0403) {
        setActiveTab('BM0403');
      }
    }
  }, [fixedFormTab, initialFormTab, allowBM0402, allowBM0403]);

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
  const [printingId, setPrintingId] = useState<number | null>(null);
  const [exportingPngId, setExportingPngId] = useState<number | null>(null);
  const menuOpenedAtRef = useRef<number>(0);
  const [openRowMenu, setOpenRowMenu] = useState<{
    key: string;
    formCode: 'BM.KTCN.04.03' | 'BM.KTCN.04.02';
    formType: FormTabKey;
    rep: {
      id: number;
      report_date: string;
      is_editable_now: boolean;
      workshop_unit_id: number;
      workshop_unit: { code: string; name: string };
    };
    top: number;
    right: number;
  } | null>(null);
  const [unlockTarget, setUnlockTarget] = useState<{
    formType: FormTabKey;
    reportId: number;
    label: string;
  } | null>(null);
  const [unlockBusy, setUnlockBusy] = useState(false);

  const [vacChartTarget, setVacChartTarget] = useState<{
    batchId: number;
    startAt?: string | null;
    endAt?: string | null;
    specMin?: number | null;
    specMax?: number | null;
    title?: string;
  } | null>(null);

  const col0403Report = useColumnVisibility(
    `${COL_STORAGE_PREFIX}BM0403_REPORT`,
    BM0403_REPORT_COLUMNS,
  );
  const col0403Line = useColumnVisibility(
    `${COL_STORAGE_PREFIX}BM0403_LINE`,
    BM0403_LINE_COLUMNS,
  );
  const col0402Report = useColumnVisibility(
    `${COL_STORAGE_PREFIX}BM0402_REPORT`,
    BM0402_REPORT_COLUMNS,
  );
  const col0402Line = useColumnVisibility(
    `${COL_STORAGE_PREFIX}BM0402_LINE`,
    BM0402_LINE_COLUMNS,
  );

  const activeColDefs = useMemo(() => {
    if (activeTab === 'BM0403') {
      return granularity === 'REPORT' ? BM0403_REPORT_COLUMNS : BM0403_LINE_COLUMNS;
    }
    return granularity === 'REPORT' ? BM0402_REPORT_COLUMNS : BM0402_LINE_COLUMNS;
  }, [activeTab, granularity]);

  const activeColState =
    activeTab === 'BM0403'
      ? granularity === 'REPORT'
        ? col0403Report
        : col0403Line
      : granularity === 'REPORT'
        ? col0402Report
        : col0402Line;

  const isColVisible = activeColState.isVisible;

  useEffect(() => {
    const onDocMouseDown = (ev: MouseEvent) => {
      const target = ev.target as HTMLElement | null;
      if (
        target &&
        !target.closest('[data-rb-row-menu]') &&
        !target.closest('[data-rb-portal-menu]')
      ) {
        setOpenRowMenu(null);
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setOpenRowMenu(null);
      }
    };
    const onScrollOrResize = (ev: Event) => {
      if (Date.now() - menuOpenedAtRef.current < 250) return;
      if (ev.type === 'scroll' && ev.target instanceof Element) {
        if (ev.target.closest('[data-rb-portal-menu]')) return;
      }
      setOpenRowMenu(null);
    };
    document.addEventListener('mousedown', onDocMouseDown);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    return () => {
      document.removeEventListener('mousedown', onDocMouseDown);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
    };
  }, []);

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
      const qs = new URLSearchParams({ limit: '500' });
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
      totalViolations += r.summary_stats.violation_count ?? 0;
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

  const handleExportPng = async (
    formCode: 'BM.KTCN.04.03' | 'BM.KTCN.04.02',
    formType: FormTabKey,
    rep: {
      id: number;
      report_date: string;
      workshop_unit: { code: string; name: string };
    },
  ) => {
    setExportingPngId(rep.id);
    setOpenRowMenu(null);
    try {
      const endpoint =
        formType === 'BM0403'
          ? `/api/reports/bm0403/${rep.id}/export-image.png`
          : `/api/reports/bm0402/${rep.id}/export-image.png`;
      const blob = await apiFetchBlob(endpoint);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${formCode.replace(/\./g, '_')}_${rep.workshop_unit.code}_${rep.report_date}.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast.success(`Đã xuất ảnh PNG phiếu ${formCode} (${formatDateVn(rep.report_date)}).`);
    } catch (err) {
      toast.error((err as Error).message || 'Không thể xuất ảnh báo cáo.');
    } finally {
      setExportingPngId(null);
    }
  };

  const handlePrintReport = async (
    formType: FormTabKey,
    reportId: number,
    titleLabel: string,
  ) => {
    setPrintingId(reportId);
    setOpenRowMenu(null);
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
        toast.warning('Trình duyệt đang chặn cửa sổ bật lên (Popup). Vui lòng cho phép để In phiếu.');
        return;
      }

      const safeTitle = escapeHtml(titleLabel);
      const safeImgSrc = escapeHtml(imgUrl);

      printWin.document.open();
      printWin.document.write(`<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <title>${safeTitle}</title>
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
  <img id="reportSheet" src="${safeImgSrc}" alt="${safeTitle}" />
  <script>
    const img = document.getElementById('reportSheet');
    const urlToRevoke = ${JSON.stringify(imgUrl)};
    img.onload = function() {
      setTimeout(function() {
        window.focus();
        window.print();
      }, 150);
    };
    window.onafterprint = function() {
      URL.revokeObjectURL(urlToRevoke);
    };
  </script>
</body>
</html>`);
      printWin.document.close();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setPrintingId(null);
    }
  };

  const handleConfirmUnlock = async (reason: string) => {
    if (!unlockTarget) return;
    setUnlockBusy(true);
    try {
      if (unlockTarget.formType === 'BM0403') {
        const updated = await apiFetch<BM0403ReportItem>(
          `/api/reports/bm0403/${unlockTarget.reportId}/unlock`,
          {
            method: 'POST',
            body: JSON.stringify({ hours: 24, reason }),
          },
        );
        setBm0403Reports((prev) =>
          prev.map((r) => (r.id === unlockTarget.reportId ? updated : r)),
        );
      } else {
        const updated = await apiFetch<BM0402ReportItem>(
          `/api/reports/bm0402/${unlockTarget.reportId}/unlock`,
          {
            method: 'POST',
            body: JSON.stringify({ hours: 24, reason }),
          },
        );
        setBm0402Reports((prev) =>
          prev.map((r) => (r.id === unlockTarget.reportId ? updated : r)),
        );
      }
      toast.success('Đã mở khóa chỉnh sửa thêm 24h cho phiếu báo cáo!');
      setUnlockTarget(null);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setUnlockBusy(false);
    }
  };

  const evalWorkshopsOnly = workshops.filter(
    (w) => w.default_form_code === 'BM.KTCN.04.03',
  );

  const showSubTabs = !fixedFormTab && allowBM0403 && allowBM0402;

  const isNumericHeader = (colKey: string): boolean =>
    [
      'product_count',
      'evaluated_qty',
      'pass_qty',
      'rework_qty',
      'scrap_qty',
      'pass_info',
      'rework_info',
      'scrap_info',
      'photos',
      'line_count',
      'pour_groups',
      'total_cast_pcs',
      'cast_total',
      'vacuum',
      'pour_temp',
      'weight_time',
      'pour_speed',
    ].includes(colKey);

  const renderRowActions = (
    formCode: 'BM.KTCN.04.03' | 'BM.KTCN.04.02',
    formType: FormTabKey,
    rep: {
      id: number;
      report_date: string;
      is_editable_now: boolean;
      workshop_unit_id: number;
      workshop_unit: { code: string; name: string };
    },
    menuKey: string,
  ) => {
    const editable = canEditRow(rep);
    const isMenuOpen = openRowMenu?.key === menuKey;

    return (
      <td
        className={`py-2 px-2.5 text-right whitespace-nowrap sticky right-0 border-l border-slate-200/80 shadow-[-4px_0_8px_-4px_rgba(15,23,42,0.08)] ${
          isMenuOpen ? 'z-30' : 'z-10'
        }`}
        style={{ backgroundColor: 'var(--vico-bg-surface)' }}
        data-rb-row-menu
        onClick={(e) => e.stopPropagation()}
      >
        <div className="inline-flex items-center gap-1 relative">
          <button
            type="button"
            onClick={() =>
              onEditReport({
                formCode,
                reportId: rep.id,
                workshopCode: rep.workshop_unit.code,
                mode: 'view',
              })
            }
            title="Xem báo cáo (chế độ chỉ đọc)"
            className="vico-btn-tonal h-7 px-2 rounded-md text-xs font-semibold inline-flex items-center gap-1"
          >
            <Eye className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Xem</span>
          </button>

          {editable && (
            <button
              type="button"
              onClick={() =>
                onEditReport({
                  formCode,
                  reportId: rep.id,
                  workshopCode: rep.workshop_unit.code,
                  mode: 'edit',
                })
              }
              title="Chuyển sang trang Báo cáo hàng ngày để sửa"
              className="vico-btn-secondary h-7 px-2 rounded-md text-xs font-semibold inline-flex items-center gap-1"
            >
              <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Sửa</span>
            </button>
          )}

          <button
            type="button"
            disabled={exportingPngId === rep.id}
            onClick={() => void handleExportPng(formCode, formType, rep)}
            title="Xuất ảnh PNG"
            aria-label={`Xuất ảnh PNG phiếu #${rep.id}`}
            className="vico-btn-secondary h-7 w-7 rounded-md inline-flex items-center justify-center disabled:opacity-50"
          >
            <Camera className="w-3.5 h-3.5" aria-hidden="true" />
          </button>

          <button
            type="button"
            aria-label={`Thao tác khác phiếu #${rep.id}`}
            aria-expanded={isMenuOpen}
            onClick={(ev) => {
              const rect = ev.currentTarget.getBoundingClientRect();
              const menuHeightEst = !rep.is_editable_now && canUnlock24h ? 132 : 96;
              const openAbove = rect.bottom + menuHeightEst + 12 > window.innerHeight;
              const top = openAbove
                ? Math.max(8, rect.top - menuHeightEst - 4)
                : rect.bottom + 6;
              const right = Math.max(8, window.innerWidth - rect.right);
              menuOpenedAtRef.current = Date.now();
              setOpenRowMenu((cur) =>
                cur?.key === menuKey
                  ? null
                  : { key: menuKey, formCode, formType, rep, top, right },
              );
            }}
            className="vico-btn-secondary h-7 w-7 rounded-md inline-flex items-center justify-center"
          >
            <MoreHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      </td>
    );
  };

  const renderMobileCardActions = (
    formCode: 'BM.KTCN.04.03' | 'BM.KTCN.04.02',
    formType: FormTabKey,
    rep: {
      id: number;
      report_date: string;
      is_editable_now: boolean;
      workshop_unit_id: number;
      workshop_unit: { code: string; name: string };
    },
  ) => {
    const editable = canEditRow(rep);
    const showUnlock = !rep.is_editable_now && canUnlock24h;

    return (
      <div
        className="pt-2.5 border-t flex flex-wrap items-center gap-2"
        style={{ borderColor: 'var(--vico-border)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={() =>
            onEditReport({
              formCode,
              reportId: rep.id,
              workshopCode: rep.workshop_unit.code,
              mode: 'view',
            })
          }
          className="vico-btn-tonal min-h-[44px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5"
        >
          <Eye className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Xem</span>
        </button>

        {editable && (
          <button
            type="button"
            onClick={() =>
              onEditReport({
                formCode,
                reportId: rep.id,
                workshopCode: rep.workshop_unit.code,
                mode: 'edit',
              })
            }
            className="vico-btn-secondary min-h-[44px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Sửa</span>
          </button>
        )}

        <button
          type="button"
          disabled={exportingPngId === rep.id}
          onClick={() => void handleExportPng(formCode, formType, rep)}
          className="vico-btn-secondary min-h-[44px] px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-50"
        >
          <Camera className="w-3.5 h-3.5" aria-hidden="true" />
          <span>{exportingPngId === rep.id ? 'Đang xuất...' : 'Xuất ảnh PNG'}</span>
        </button>

        <button
          type="button"
          disabled={printingId === rep.id}
          onClick={() =>
            handlePrintReport(
              formType,
              rep.id,
              `${formCode} - ${rep.workshop_unit.name} - ${rep.report_date}`,
            )
          }
          className="vico-btn-secondary min-h-[44px] px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-50"
        >
          <Printer className="w-3.5 h-3.5" aria-hidden="true" />
          <span>{printingId === rep.id ? 'Đang in...' : 'In'}</span>
        </button>

        {showUnlock && (
          <button
            type="button"
            onClick={() =>
              setUnlockTarget({
                formType,
                reportId: rep.id,
                label: `${formCode} — ${rep.workshop_unit.name} (${formatDateVn(rep.report_date)})`,
              })
            }
            className="min-h-[44px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 border"
            style={{
              backgroundColor: 'var(--vico-warning-soft)',
              borderColor: 'var(--vico-warning)',
              color: 'var(--vico-warning-text)',
            }}
          >
            <Unlock className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Mở khóa 24h</span>
          </button>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* Header Trang Tổng hợp Báo cáo */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1
              className="text-[22px] leading-7 font-bold tracking-[-0.015em]"
              style={{ color: 'var(--vico-text-primary)' }}
            >
              {showSubTabs
                ? 'Sổ Báo cáo Chất lượng'
                : activeTab === 'BM0402'
                  ? 'Tổng hợp báo cáo công nghệ đúc'
                  : 'Tổng hợp đánh giá chất lượng'}
            </h1>
            {canViewAll ? (
              <span
                className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11.5px] font-medium"
                style={{
                  backgroundColor: 'var(--vico-success-soft)',
                  color: 'var(--vico-success-text)',
                }}
              >
                <span
                  aria-hidden="true"
                  className="w-1.5 h-1.5 rounded-full"
                  style={{ backgroundColor: 'var(--vico-success)' }}
                />
                {activeTab === 'BM0402'
                  ? 'Biểu mẫu: BM.KTCN.04.02 (PX Đúc 1)'
                  : 'Biểu mẫu: BM.KTCN.04.03 (Tất cả phân xưởng đánh giá)'}
              </span>
            ) : (
              <span
                className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11.5px] font-medium"
                style={{
                  backgroundColor: 'var(--vico-primary-soft)',
                  color: 'var(--vico-primary-text)',
                }}
              >
                <span
                  aria-hidden="true"
                  className="w-1.5 h-1.5 rounded-full"
                  style={{ backgroundColor: 'var(--vico-primary)' }}
                />
                Phạm vi riêng: {ownWorkshop?.name || 'Phân xưởng cố định'}
              </span>
            )}
          </div>

          {showSubTabs && (
            <div
              role="tablist"
              aria-label="Chọn loại sổ biểu mẫu"
              className="inline-flex flex-wrap w-full sm:w-auto rounded-lg border p-0.5 gap-0.5"
              style={{
                backgroundColor: 'var(--vico-bg-muted)',
                borderColor: 'var(--vico-border)',
              }}
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'BM0403'}
                onClick={() => setActiveTab('BM0403')}
                className="flex-1 sm:flex-initial min-h-[40px] md:min-h-0 px-3 py-1.5 md:py-1 rounded-md text-xs font-semibold transition whitespace-normal text-center"
                style={
                  activeTab === 'BM0403'
                    ? {
                        backgroundColor: 'var(--vico-bg-surface)',
                        color: 'var(--vico-text-primary)',
                        boxShadow: 'var(--vico-shadow-sm)',
                      }
                    : { color: 'var(--vico-text-muted)' }
                }
              >
                BM.04.03 · Đánh giá chất lượng
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'BM0402'}
                onClick={() => setActiveTab('BM0402')}
                className="flex-1 sm:flex-initial min-h-[40px] md:min-h-0 px-3 py-1.5 md:py-1 rounded-md text-xs font-semibold transition whitespace-normal text-center"
                style={
                  activeTab === 'BM0402'
                    ? {
                        backgroundColor: 'var(--vico-bg-surface)',
                        color: 'var(--vico-text-primary)',
                        boxShadow: 'var(--vico-shadow-sm)',
                      }
                    : { color: 'var(--vico-text-muted)' }
                }
              >
                BM.04.02 · Công nghệ đúc
              </button>
            </div>
          )}
        </div>

        <div className="w-full sm:w-auto flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={fetchReports}
            className="vico-btn-secondary min-h-[44px] md:min-h-0 md:h-9 text-[13px] font-medium px-3.5 rounded-lg flex items-center gap-1.5"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            Làm mới
          </button>
          {canCreateReport && (
            <button
              type="button"
              onClick={onCreateNewDailyReport}
              className="vico-btn-primary min-h-[44px] md:min-h-0 md:h-9 text-[13px] font-semibold px-4 rounded-lg flex items-center gap-1.5"
            >
              <FilePlus2 className="w-4 h-4" aria-hidden="true" />
              Lập báo cáo hàng ngày
            </button>
          )}
        </div>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="border px-4 py-3 rounded-xl text-xs font-semibold"
          style={{
            backgroundColor: 'var(--vico-danger-soft)',
            borderColor: 'var(--vico-danger)',
            color: 'var(--vico-danger-text)',
          }}
        >
          {errorMsg}
        </div>
      )}

      {/* PHÍA TRÊN: 10 KPI CARDS (5 BM0403 / 5 BM0402) — tabular-nums + căn phải */}
      {activeTab === 'BM0403' ? (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <div
            className="rounded-xl border border-t-2 p-3.5"
            style={{
              backgroundColor: 'var(--vico-bg-surface)',
              borderColor: 'var(--vico-border)',
              borderTopColor: 'var(--vico-strip-neutral)',
              boxShadow: 'var(--vico-shadow-sm)',
            }}
          >
            <div className="text-[11px] font-semibold" style={{ color: 'var(--vico-text-muted)' }}>
              Số phiếu báo cáo
            </div>
            <div
              className="text-2xl font-extrabold mt-1 text-right tabular-nums"
              style={{ color: 'var(--vico-text-primary)' }}
            >
              {stats0403.reportCount.toLocaleString('vi-VN')}
            </div>
            <div
              className="text-[11px] mt-0.5 text-right tabular-nums"
              style={{ color: 'var(--vico-text-muted)' }}
            >
              {stats0403.totalLines.toLocaleString('vi-VN')} lượt mã sản phẩm
            </div>
          </div>

          <div
            className="rounded-xl border border-t-2 p-3.5"
            style={{
              backgroundColor: 'var(--vico-bg-surface)',
              borderColor: 'var(--vico-border)',
              borderTopColor: 'var(--vico-strip-info)',
              boxShadow: 'var(--vico-shadow-sm)',
            }}
          >
            <div className="text-[11px] font-semibold" style={{ color: 'var(--vico-text-muted)' }}>
              Tổng SL Đánh giá
            </div>
            <div
              className="text-2xl font-extrabold mt-1 text-right tabular-nums"
              style={{ color: 'var(--vico-info-text)' }}
            >
              {stats0403.totalEval.toLocaleString('vi-VN')}{' '}
              <span className="text-xs font-semibold">SP</span>
            </div>
            <div
              className="text-[11px] mt-0.5 text-right tabular-nums"
              style={{ color: 'var(--vico-text-muted)' }}
            >
              Tổng kiểm tra trong sổ đang lọc
            </div>
          </div>

          <div
            className="rounded-xl border border-t-2 p-3.5"
            style={{
              backgroundColor: 'var(--vico-success-soft)',
              borderColor: 'var(--vico-border)',
              borderTopColor: 'var(--vico-strip-success)',
              boxShadow: 'var(--vico-shadow-sm)',
            }}
          >
            <div
              className="text-[11px] font-bold flex items-center gap-1"
              style={{ color: 'var(--vico-success-text)' }}
            >
              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" /> Tỷ lệ Đạt ngay
            </div>
            <div
              className="text-2xl font-extrabold mt-1 text-right tabular-nums"
              style={{ color: 'var(--vico-success-text)' }}
            >
              {stats0403.passPct}%
            </div>
            <div
              className="text-[11px] mt-0.5 text-right tabular-nums"
              style={{ color: 'var(--vico-success-text)' }}
            >
              {stats0403.totalPass.toLocaleString('vi-VN')} /{' '}
              {stats0403.totalEval.toLocaleString('vi-VN')} SP đạt
            </div>
          </div>

          <div
            className="rounded-xl border border-t-2 p-3.5"
            style={{
              backgroundColor: 'var(--vico-warning-soft)',
              borderColor: 'var(--vico-border)',
              borderTopColor: 'var(--vico-strip-warning)',
              boxShadow: 'var(--vico-shadow-sm)',
            }}
          >
            <div
              className="text-[11px] font-bold flex items-center gap-1"
              style={{ color: 'var(--vico-warning-text)' }}
            >
              <Wrench className="w-3.5 h-3.5" aria-hidden="true" /> Tỷ lệ Xử lý (Sửa lại)
            </div>
            <div
              className="text-2xl font-extrabold mt-1 text-right tabular-nums"
              style={{ color: 'var(--vico-warning-text)' }}
            >
              {stats0403.reworkPct}%
            </div>
            <div
              className="text-[11px] mt-0.5 text-right tabular-nums"
              style={{ color: 'var(--vico-warning-text)' }}
            >
              {stats0403.totalRework.toLocaleString('vi-VN')} SP xử lý (không trùng)
            </div>
          </div>

          <div
            className="rounded-xl border border-t-2 p-3.5 col-span-2 lg:col-span-1"
            style={{
              backgroundColor: 'var(--vico-danger-soft)',
              borderColor: 'var(--vico-border)',
              borderTopColor: 'var(--vico-strip-danger)',
              boxShadow: 'var(--vico-shadow-sm)',
            }}
          >
            <div
              className="text-[11px] font-bold flex items-center gap-1"
              style={{ color: 'var(--vico-danger-text)' }}
            >
              <AlertOctagon className="w-3.5 h-3.5" aria-hidden="true" /> Tỷ lệ Hỏng (Phế hủy)
            </div>
            <div
              className="text-2xl font-extrabold mt-1 text-right tabular-nums"
              style={{ color: 'var(--vico-danger-text)' }}
            >
              {stats0403.scrapPct}%
            </div>
            <div
              className="text-[11px] mt-0.5 text-right tabular-nums"
              style={{ color: 'var(--vico-danger-text)' }}
            >
              {stats0403.totalScrap.toLocaleString('vi-VN')} SP hỏng ·{' '}
              {stats0403.totalPhotos.toLocaleString('vi-VN')} ảnh lỗi
            </div>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <div
            className="rounded-xl border border-t-2 p-3.5"
            style={{
              backgroundColor: 'var(--vico-bg-surface)',
              borderColor: 'var(--vico-border)',
              borderTopColor: 'var(--vico-strip-neutral)',
              boxShadow: 'var(--vico-shadow-sm)',
            }}
          >
            <div className="text-[11px] font-semibold" style={{ color: 'var(--vico-text-muted)' }}>
              Số ca báo cáo
            </div>
            <div
              className="text-2xl font-extrabold mt-1 text-right tabular-nums"
              style={{ color: 'var(--vico-text-primary)' }}
            >
              {stats0402.reportCount.toLocaleString('vi-VN')}
            </div>
            <div
              className="text-[11px] mt-0.5 text-right tabular-nums"
              style={{ color: 'var(--vico-text-muted)' }}
            >
              {stats0402.totalLines.toLocaleString('vi-VN')} dòng sản phẩm rót
            </div>
          </div>

          <div
            className="rounded-xl border border-t-2 p-3.5"
            style={{
              backgroundColor: 'var(--vico-success-soft)',
              borderColor: 'var(--vico-border)',
              borderTopColor: 'var(--vico-strip-success)',
              boxShadow: 'var(--vico-shadow-sm)',
            }}
          >
            <div
              className="text-[11px] font-bold flex items-center gap-1"
              style={{ color: 'var(--vico-success-text)' }}
            >
              <Flame className="w-3.5 h-3.5" aria-hidden="true" /> Tổng Sản lượng Đúc
            </div>
            <div
              className="text-2xl font-extrabold mt-1 text-right tabular-nums"
              style={{ color: 'var(--vico-success-text)' }}
            >
              {stats0402.totalCastPcs.toLocaleString('vi-VN')}{' '}
              <span className="text-xs font-semibold">SP</span>
            </div>
            <div
              className="text-[11px] mt-0.5 text-right tabular-nums"
              style={{ color: 'var(--vico-success-text)' }}
            >
              Đã quy đổi từ chùm đúc
            </div>
          </div>

          <div
            className="rounded-xl border border-t-2 p-3.5"
            style={{
              backgroundColor: 'var(--vico-info-soft)',
              borderColor: 'var(--vico-border)',
              borderTopColor: 'var(--vico-strip-info)',
              boxShadow: 'var(--vico-shadow-sm)',
            }}
          >
            <div
              className="text-[11px] font-bold flex items-center gap-1"
              style={{ color: 'var(--vico-info-text)' }}
            >
              <Layers className="w-3.5 h-3.5" aria-hidden="true" /> Thùng rót chung
            </div>
            <div
              className="text-2xl font-extrabold mt-1 text-right tabular-nums"
              style={{ color: 'var(--vico-info-text)' }}
            >
              {stats0402.totalPourGroups.toLocaleString('vi-VN')}
            </div>
            <div
              className="text-[11px] mt-0.5 text-right"
              style={{ color: 'var(--vico-info-text)' }}
            >
              Nhóm thùng dùng chung thông số
            </div>
          </div>

          <div
            className="rounded-xl border border-t-2 p-3.5"
            style={{
              backgroundColor: 'var(--vico-danger-soft)',
              borderColor: 'var(--vico-border)',
              borderTopColor: 'var(--vico-strip-danger)',
              boxShadow: 'var(--vico-shadow-sm)',
            }}
          >
            <div
              className="text-[11px] font-bold flex items-center gap-1"
              style={{ color: 'var(--vico-danger-text)' }}
            >
              <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" /> Vượt ngưỡng CN
            </div>
            <div
              className="text-2xl font-extrabold mt-1 text-right tabular-nums"
              style={{ color: 'var(--vico-danger-text)' }}
            >
              {stats0402.totalViolations.toLocaleString('vi-VN')}{' '}
              <span className="text-xs font-semibold">dòng</span>
            </div>
            <div
              className="text-[11px] mt-0.5 text-right tabular-nums"
              style={{ color: 'var(--vico-danger-text)' }}
            >
              Chiếm {stats0402.violationPct}% tổng dòng rót
            </div>
          </div>

          <div
            className="rounded-xl border border-t-2 p-3.5 col-span-2 lg:col-span-1"
            style={{
              backgroundColor: 'var(--vico-bg-surface)',
              borderColor: 'var(--vico-border)',
              borderTopColor: 'var(--vico-strip-primary)',
              boxShadow: 'var(--vico-shadow-sm)',
            }}
          >
            <div className="text-[11px] font-semibold" style={{ color: 'var(--vico-text-muted)' }}>
              Ảnh hiện trường đúc
            </div>
            <div
              className="text-2xl font-extrabold mt-1 text-right tabular-nums"
              style={{ color: 'var(--vico-text-primary)' }}
            >
              {stats0402.totalPhotos.toLocaleString('vi-VN')}{' '}
              <span className="text-xs font-semibold">ảnh</span>
            </div>
            <div
              className="text-[11px] mt-0.5 text-right"
              style={{ color: 'var(--vico-text-muted)' }}
            >
              Đính kèm theo dòng đúc
            </div>
          </div>
        </div>
      )}

      {/* BỘ LỌC + CHUYỂN CHẾ ĐỘ DÒNG + COLUMN PICKER POPOVER */}
      <div
        className="rounded-xl border overflow-visible"
        style={{
          backgroundColor: 'var(--vico-bg-surface)',
          borderColor: 'var(--vico-border)',
          boxShadow: 'var(--vico-shadow-sm)',
        }}
      >
        <div
          className="p-3.5 border-b flex flex-wrap items-end justify-between gap-3"
          style={{ borderColor: 'var(--vico-border)' }}
        >
          <div className="w-full lg:w-auto flex flex-wrap items-end gap-2.5">
            {canViewAll && activeTab === 'BM0403' && (
              <div className="w-full sm:w-auto">
                <label
                  className="block text-[11px] font-semibold mb-1"
                  style={{ color: 'var(--vico-text-secondary)' }}
                >
                  Phân xưởng
                </label>
                <select
                  aria-label="Lọc theo phân xưởng"
                  value={selectedWorkshopId}
                  onChange={(e) => setSelectedWorkshopId(e.target.value)}
                  className="min-h-[44px] md:min-h-0 md:h-9 w-full sm:w-auto border rounded-lg px-2.5 text-xs font-semibold"
                  style={{
                    backgroundColor: 'var(--vico-bg-surface)',
                    borderColor: 'var(--vico-border-strong)',
                    color: 'var(--vico-text-primary)',
                  }}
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

            <QuickDatePresetBar
              dateFrom={dateFrom}
              dateTo={dateTo}
              onSelectRange={(from, to) => {
                setDateFrom(from);
                setDateTo(to);
              }}
            />

            <div className="flex-1 min-w-[135px] sm:flex-initial">
              <label
                className="block text-[11px] font-semibold mb-1"
                style={{ color: 'var(--vico-text-secondary)' }}
              >
                Từ ngày
              </label>
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                className="min-h-[44px] md:min-h-0 md:h-9 w-full sm:w-auto border rounded-lg px-2.5 text-xs"
                style={{
                  backgroundColor: 'var(--vico-bg-surface)',
                  borderColor: 'var(--vico-border-strong)',
                  color: 'var(--vico-text-primary)',
                }}
              />
            </div>

            <div className="flex-1 min-w-[135px] sm:flex-initial">
              <label
                className="block text-[11px] font-semibold mb-1"
                style={{ color: 'var(--vico-text-secondary)' }}
              >
                Đến ngày
              </label>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                className="min-h-[44px] md:min-h-0 md:h-9 w-full sm:w-auto border rounded-lg px-2.5 text-xs"
                style={{
                  backgroundColor: 'var(--vico-bg-surface)',
                  borderColor: 'var(--vico-border-strong)',
                  color: 'var(--vico-text-primary)',
                }}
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
                className="min-h-[44px] md:min-h-0 text-xs px-2 py-1.5 underline"
                style={{ color: 'var(--vico-text-muted)' }}
              >
                Xóa lọc
              </button>
            )}

            <div className="relative w-full sm:w-auto">
              <label
                className="block text-[11px] font-semibold mb-1"
                style={{ color: 'var(--vico-text-secondary)' }}
              >
                Tìm kiếm nhanh
              </label>
              <div className="relative">
                <Search
                  className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2"
                  style={{ color: 'var(--vico-text-muted)' }}
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Mã SP, tên SP, khách, người lập..."
                  className="min-h-[44px] md:min-h-0 md:h-9 border rounded-lg pl-8 pr-3 text-xs w-full sm:w-56 focus:outline-none"
                  style={{
                    backgroundColor: 'var(--vico-bg-surface)',
                    borderColor: 'var(--vico-border-strong)',
                    color: 'var(--vico-text-primary)',
                  }}
                />
              </div>
            </div>
          </div>

          <div className="w-full lg:w-auto flex flex-wrap items-center gap-2">
            {/* Chuyển đổi 2 chế độ dòng: Theo phiếu báo cáo vs Chi tiết từng SP */}
            <div
              className="inline-flex flex-wrap w-full sm:w-auto rounded-lg border p-0.5 gap-0.5"
              style={{
                backgroundColor: 'var(--vico-bg-muted)',
                borderColor: 'var(--vico-border)',
              }}
            >
              <button
                type="button"
                onClick={() => setGranularity('REPORT')}
                className="flex-1 sm:flex-initial min-h-[40px] md:min-h-0 px-2.5 py-1.5 rounded-md text-xs font-semibold flex items-center justify-center gap-1.5 transition"
                style={
                  granularity === 'REPORT'
                    ? {
                        backgroundColor: 'var(--vico-bg-surface)',
                        color: 'var(--vico-text-primary)',
                        boxShadow: 'var(--vico-shadow-sm)',
                      }
                    : { color: 'var(--vico-text-muted)' }
                }
              >
                <List className="w-3.5 h-3.5" aria-hidden="true" />
                Theo phiếu báo cáo
              </button>
              <button
                type="button"
                onClick={() => setGranularity('PRODUCT_LINE')}
                className="flex-1 sm:flex-initial min-h-[40px] md:min-h-0 px-2.5 py-1.5 rounded-md text-xs font-semibold flex items-center justify-center gap-1.5 transition"
                style={
                  granularity === 'PRODUCT_LINE'
                    ? {
                        backgroundColor: 'var(--vico-bg-surface)',
                        color: 'var(--vico-text-primary)',
                        boxShadow: 'var(--vico-shadow-sm)',
                      }
                    : { color: 'var(--vico-text-muted)' }
                }
              >
                <Package className="w-3.5 h-3.5" aria-hidden="true" />
                Chi tiết từng SP
              </button>
            </div>

            {!isMobile && (
              <ColumnPickerPopover
                columns={activeColDefs}
                visibleCols={activeColState.visibleCols}
                onToggle={activeColState.toggleCol}
                onReset={activeColState.resetCols}
                buttonLabel="Trường dữ liệu"
              />
            )}
          </div>
        </div>

        {/* BẢNG DỮ LIỆU DANH SÁCH (Mobile Card View < 768px | Desktop Table >= 768px) */}
        <div className={isMobile ? 'p-3 space-y-3' : 'overflow-x-auto'}>
          {loading ? (
            <div className="p-10 text-center text-xs" style={{ color: 'var(--vico-text-muted)' }}>
              Đang tải Sổ báo cáo chất lượng...
            </div>
          ) : isMobile && activeTab === 'BM0403' && granularity === 'REPORT' ? (
            <div className="space-y-3">
              {filtered0403.map((rep) => {
                const st = rep.summary_stats;
                const passQty = Math.max(
                  0,
                  st.total_evaluated_qty - st.total_scrap_qty - st.total_rework_qty,
                );
                const passPct =
                  st.total_evaluated_qty > 0
                    ? ((passQty * 100) / st.total_evaluated_qty).toFixed(1)
                    : '0.0';
                const prodCodes = rep.lines.map((l) => l.product.name).join(', ');

                return (
                  <div
                    key={rep.id}
                    onClick={() =>
                      onEditReport({
                        formCode: 'BM.KTCN.04.03',
                        reportId: rep.id,
                        workshopCode: rep.workshop_unit.code,
                        mode: 'view',
                      })
                    }
                    className="rounded-xl border p-3.5 space-y-2.5 text-xs cursor-pointer"
                    style={{
                      backgroundColor: 'var(--vico-bg-surface)',
                      borderColor: 'var(--vico-border)',
                      boxShadow: 'var(--vico-shadow-sm)',
                    }}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className="font-mono font-bold tabular-nums"
                            style={{ color: 'var(--vico-text-primary)' }}
                          >
                            {formatDateVn(rep.report_date)}
                          </span>
                          <span style={{ color: 'var(--vico-text-muted)' }}>·</span>
                          <span
                            className="font-semibold whitespace-normal break-words leading-snug"
                            style={{ color: 'var(--vico-text-primary)' }}
                          >
                            {rep.workshop_unit.name}
                          </span>
                        </div>
                        <div
                          className="text-[11px] whitespace-normal break-words leading-snug"
                          style={{ color: 'var(--vico-text-secondary)' }}
                        >
                          {rep.shift_label} · Người lập: <strong>{rep.reporter_name}</strong>
                        </div>
                      </div>
                      {rep.is_editable_now ? (
                        <span
                          className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold"
                          style={{
                            backgroundColor: 'var(--vico-success-soft)',
                            color: 'var(--vico-success-text)',
                          }}
                        >
                          Đang mở sửa
                        </span>
                      ) : (
                        <span
                          className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium"
                          style={{
                            backgroundColor: 'var(--vico-bg-muted)',
                            color: 'var(--vico-text-muted)',
                          }}
                        >
                          <Lock className="w-3 h-3" aria-hidden="true" /> Đã khóa 24h
                        </span>
                      )}
                    </div>

                    {prodCodes && (
                      <div
                        className="text-[11.5px] whitespace-normal break-words leading-snug"
                        style={{ color: 'var(--vico-text-secondary)' }}
                      >
                        <span className="font-semibold">Sản phẩm ({rep.lines.length}):</span>{' '}
                        {prodCodes}
                      </div>
                    )}

                    <div
                      className="grid grid-cols-2 gap-2 rounded-lg p-2.5 text-[11px] tabular-nums"
                      style={{ backgroundColor: 'var(--vico-bg-elevated)' }}
                    >
                      <div>
                        <div style={{ color: 'var(--vico-text-muted)' }}>SL Đánh giá</div>
                        <div className="font-extrabold text-sm" style={{ color: 'var(--vico-text-primary)' }}>
                          {st.total_evaluated_qty.toLocaleString('vi-VN')}
                        </div>
                      </div>
                      <div>
                        <div style={{ color: 'var(--vico-text-muted)' }}>Đạt</div>
                        <div className="font-bold text-sm" style={{ color: 'var(--vico-success-text)' }}>
                          {passQty.toLocaleString('vi-VN')} ({passPct}%)
                        </div>
                      </div>
                      <div>
                        <div style={{ color: 'var(--vico-text-muted)' }}>Xử lý</div>
                        <div className="font-semibold" style={{ color: 'var(--vico-warning-text)' }}>
                          {st.total_rework_qty.toLocaleString('vi-VN')} ({st.rework_rate_pct}%)
                        </div>
                      </div>
                      <div>
                        <div style={{ color: 'var(--vico-text-muted)' }}>Hủy</div>
                        <div className="font-bold" style={{ color: 'var(--vico-danger-text)' }}>
                          {st.total_scrap_qty.toLocaleString('vi-VN')} ({st.scrap_rate_pct}%)
                        </div>
                      </div>
                    </div>

                    {(rep.notes || st.total_photos > 0) && (
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        {rep.notes && (
                          <div
                            className="whitespace-normal break-words leading-snug flex-1"
                            style={{ color: 'var(--vico-text-secondary)' }}
                          >
                            Ghi chú: {rep.notes}
                          </div>
                        )}
                        {st.total_photos > 0 && (
                          <a
                            href={`/?album=${rep.album_share_token}`}
                            target="_blank"
                            rel="noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-semibold shrink-0"
                            style={{
                              backgroundColor: 'var(--vico-info-soft)',
                              color: 'var(--vico-info-text)',
                            }}
                          >
                            {st.total_photos} ảnh
                            <ExternalLink className="w-3 h-3" aria-hidden="true" />
                          </a>
                        )}
                      </div>
                    )}

                    {renderMobileCardActions('BM.KTCN.04.03', 'BM0403', rep)}
                  </div>
                );
              })}
              {filtered0403.length === 0 && (
                <div className="py-10 text-center text-xs" style={{ color: 'var(--vico-text-muted)' }}>
                  Không có phiếu báo cáo BM.KTCN.04.03 nào phù hợp bộ lọc.
                </div>
              )}
            </div>
          ) : isMobile && activeTab === 'BM0403' && granularity === 'PRODUCT_LINE' ? (
            <div className="space-y-3">
              {flatLines0403.map(({ rep, ln }) => {
                const lineScrap = ln.defect_rows.reduce((s, r) => s + r.scrap_qty, 0);
                const lineRework = ln.defect_rows.reduce(
                  (m, r) => Math.max(m, r.rework_qty),
                  0,
                );
                const linePass = ln.is_100_pass
                  ? ln.evaluated_qty
                  : Math.max(0, ln.evaluated_qty - lineScrap - lineRework);
                const linePassPct =
                  ln.evaluated_qty > 0
                    ? ((linePass * 100) / ln.evaluated_qty).toFixed(1)
                    : '0.0';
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

                return (
                  <div
                    key={`${rep.id}_${ln.id}`}
                    onClick={() =>
                      onEditReport({
                        formCode: 'BM.KTCN.04.03',
                        reportId: rep.id,
                        workshopCode: rep.workshop_unit.code,
                        mode: 'view',
                      })
                    }
                    className="rounded-xl border p-3.5 space-y-2.5 text-xs cursor-pointer"
                    style={{
                      backgroundColor: 'var(--vico-bg-surface)',
                      borderColor: 'var(--vico-border)',
                      boxShadow: 'var(--vico-shadow-sm)',
                    }}
                  >
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <span
                          className="font-mono font-bold tabular-nums"
                          style={{ color: 'var(--vico-text-primary)' }}
                        >
                          {formatDateVn(rep.report_date)} · {rep.workshop_unit.name}
                        </span>
                        <span
                          className="font-mono font-bold"
                          style={{ color: 'var(--vico-primary-text)' }}
                        >
                          {ln.product.code}
                        </span>
                      </div>
                      <div
                        className="text-sm font-bold whitespace-normal break-words leading-snug"
                        style={{ color: 'var(--vico-text-primary)' }}
                      >
                        {ln.product.name}
                      </div>
                      <div
                        className="text-[11px] whitespace-normal break-words leading-snug"
                        style={{ color: 'var(--vico-text-secondary)' }}
                      >
                        {ln.product.customer?.name || ln.product.customer?.code || '—'} ·{' '}
                        {ln.product.steel_grade}
                        {ln.heat_code ? ` · Mẻ ${ln.heat_code}` : ''} · {rep.shift_label} ·{' '}
                        {rep.reporter_name}
                      </div>
                    </div>

                    <div
                      className="grid grid-cols-2 gap-2 rounded-lg p-2.5 text-[11px] tabular-nums"
                      style={{ backgroundColor: 'var(--vico-bg-elevated)' }}
                    >
                      <div>
                        <div style={{ color: 'var(--vico-text-muted)' }}>SL Đánh giá</div>
                        <div className="font-extrabold text-sm" style={{ color: 'var(--vico-text-primary)' }}>
                          {ln.evaluated_qty.toLocaleString('vi-VN')}
                        </div>
                      </div>
                      <div>
                        <div style={{ color: 'var(--vico-text-muted)' }}>Đạt</div>
                        <div className="font-bold text-sm" style={{ color: 'var(--vico-success-text)' }}>
                          {ln.is_100_pass ? `100% (${ln.evaluated_qty})` : `${linePass} (${linePassPct}%)`}
                        </div>
                      </div>
                      <div>
                        <div style={{ color: 'var(--vico-text-muted)' }}>Xử lý</div>
                        <div
                          className="font-semibold whitespace-normal break-words leading-snug"
                          style={{ color: 'var(--vico-warning-text)' }}
                        >
                          {lineRework > 0 ? reworkNames : '0'}
                        </div>
                      </div>
                      <div>
                        <div style={{ color: 'var(--vico-text-muted)' }}>Hủy</div>
                        <div
                          className="font-semibold whitespace-normal break-words leading-snug"
                          style={{ color: 'var(--vico-danger-text)' }}
                        >
                          {lineScrap > 0 ? scrapNames : '0'}
                        </div>
                      </div>
                    </div>

                    {(ln.note || linePhotos > 0) && (
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        {ln.note && (
                          <span
                            className="whitespace-normal break-words leading-snug"
                            style={{ color: 'var(--vico-text-secondary)' }}
                          >
                            Ghi chú: {ln.note}
                          </span>
                        )}
                        {linePhotos > 0 && (
                          <span className="font-semibold tabular-nums" style={{ color: 'var(--vico-info-text)' }}>
                            {linePhotos} ảnh
                          </span>
                        )}
                      </div>
                    )}

                    {renderMobileCardActions('BM.KTCN.04.03', 'BM0403', rep)}
                  </div>
                );
              })}
              {flatLines0403.length === 0 && (
                <div className="py-10 text-center text-xs" style={{ color: 'var(--vico-text-muted)' }}>
                  Không có dòng sản phẩm BM.KTCN.04.03 nào phù hợp bộ lọc.
                </div>
              )}
            </div>
          ) : isMobile && activeTab === 'BM0402' && granularity === 'REPORT' ? (
            <div className="space-y-3">
              {filtered0402.map((rep) => {
                const st = rep.summary_stats;
                const prodSummary = rep.lines.map((l) => l.product.name).join(', ');
                return (
                  <div
                    key={rep.id}
                    onClick={() =>
                      onEditReport({
                        formCode: 'BM.KTCN.04.02',
                        reportId: rep.id,
                        workshopCode: rep.workshop_unit.code,
                        mode: 'view',
                      })
                    }
                    className="rounded-xl border p-3.5 space-y-2.5 text-xs cursor-pointer"
                    style={{
                      backgroundColor: 'var(--vico-bg-surface)',
                      borderColor: 'var(--vico-border)',
                      boxShadow: 'var(--vico-shadow-sm)',
                    }}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className="font-mono font-bold tabular-nums"
                            style={{ color: 'var(--vico-text-primary)' }}
                          >
                            {formatDateVn(rep.report_date)}
                          </span>
                          <span style={{ color: 'var(--vico-text-muted)' }}>·</span>
                          <span
                            className="font-semibold whitespace-normal break-words leading-snug"
                            style={{ color: 'var(--vico-text-primary)' }}
                          >
                            {rep.workshop_unit.name}
                          </span>
                        </div>
                        <div
                          className="text-[11px] whitespace-normal break-words leading-snug"
                          style={{ color: 'var(--vico-text-secondary)' }}
                        >
                          {rep.shift_label} · Người lập: <strong>{rep.reporter_name}</strong>
                        </div>
                      </div>
                      {rep.is_editable_now ? (
                        <span
                          className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold"
                          style={{
                            backgroundColor: 'var(--vico-success-soft)',
                            color: 'var(--vico-success-text)',
                          }}
                        >
                          Đang mở sửa
                        </span>
                      ) : (
                        <span
                          className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium"
                          style={{
                            backgroundColor: 'var(--vico-bg-muted)',
                            color: 'var(--vico-text-muted)',
                          }}
                        >
                          <Lock className="w-3 h-3" aria-hidden="true" /> Đã khóa 24h
                        </span>
                      )}
                    </div>

                    {prodSummary && (
                      <div
                        className="text-[11.5px] whitespace-normal break-words leading-snug"
                        style={{ color: 'var(--vico-text-secondary)' }}
                      >
                        <span className="font-semibold">Sản phẩm ({st.total_lines}):</span>{' '}
                        {prodSummary}
                      </div>
                    )}

                    <div
                      className="grid grid-cols-2 gap-2 rounded-lg p-2.5 text-[11px] tabular-nums"
                      style={{ backgroundColor: 'var(--vico-bg-elevated)' }}
                    >
                      <div>
                        <div style={{ color: 'var(--vico-text-muted)' }}>Tổng SL Đúc</div>
                        <div className="font-extrabold text-sm" style={{ color: 'var(--vico-success-text)' }}>
                          {st.total_cast_pcs.toLocaleString('vi-VN')} SP
                        </div>
                      </div>
                      <div>
                        <div style={{ color: 'var(--vico-text-muted)' }}>Ngưỡng CN</div>
                        <div>
                          {st.violation_count > 0 ? (
                            <span
                              className="inline-block px-2 py-0.5 rounded-full font-bold"
                              style={{
                                backgroundColor: 'var(--vico-danger-soft)',
                                color: 'var(--vico-danger-text)',
                              }}
                            >
                              {st.violation_count} dòng đỏ
                            </span>
                          ) : (
                            <span className="font-semibold" style={{ color: 'var(--vico-success-text)' }}>
                              Đạt chuẩn
                            </span>
                          )}
                        </div>
                      </div>
                      <div>
                        <div style={{ color: 'var(--vico-text-muted)' }}>Dòng rót / Thùng chung</div>
                        <div className="font-semibold" style={{ color: 'var(--vico-text-primary)' }}>
                          {st.total_lines} dòng · {rep.pour_groups.length} thùng
                        </div>
                      </div>
                      <div>
                        <div style={{ color: 'var(--vico-text-muted)' }}>Ảnh đính kèm</div>
                        <div className="font-semibold" style={{ color: 'var(--vico-info-text)' }}>
                          {st.total_photos} ảnh
                        </div>
                      </div>
                    </div>

                    {rep.notes && (
                      <div
                        className="text-[11px] whitespace-normal break-words leading-snug"
                        style={{ color: 'var(--vico-text-secondary)' }}
                      >
                        Ghi chú: {rep.notes}
                      </div>
                    )}

                    {renderMobileCardActions('BM.KTCN.04.02', 'BM0402', rep)}
                  </div>
                );
              })}
              {filtered0402.length === 0 && (
                <div className="py-10 text-center text-xs" style={{ color: 'var(--vico-text-muted)' }}>
                  Không có phiếu báo cáo BM.KTCN.04.02 nào phù hợp bộ lọc.
                </div>
              )}
            </div>
          ) : isMobile ? (
            <div className="space-y-3">
              {flatLines0402.map(({ rep, ln }) => (
                <div
                  key={`${rep.id}_${ln.id}`}
                  onClick={() =>
                    onEditReport({
                      formCode: 'BM.KTCN.04.02',
                      reportId: rep.id,
                      workshopCode: rep.workshop_unit.code,
                      mode: 'view',
                    })
                  }
                  className="rounded-xl border p-3.5 space-y-2.5 text-xs cursor-pointer"
                  style={{
                    backgroundColor: 'var(--vico-bg-surface)',
                    borderColor: 'var(--vico-border)',
                    boxShadow: 'var(--vico-shadow-sm)',
                  }}
                >
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span
                        className="font-mono font-bold tabular-nums"
                        style={{ color: 'var(--vico-text-primary)' }}
                      >
                        {formatDateVn(rep.report_date)} · {rep.shift_label}
                      </span>
                      {ln.has_spec_violation ? (
                        <span
                          className="px-2 py-0.5 rounded font-bold text-[11px]"
                          style={{
                            backgroundColor: 'var(--vico-danger-soft)',
                            color: 'var(--vico-danger-text)',
                          }}
                        >
                          Vượt ngưỡng
                        </span>
                      ) : (
                        <span
                          className="font-semibold text-[11px]"
                          style={{ color: 'var(--vico-success-text)' }}
                        >
                          Chuẩn
                        </span>
                      )}
                    </div>
                    <div
                      className="text-sm font-bold whitespace-normal break-words leading-snug"
                      style={{ color: 'var(--vico-text-primary)' }}
                    >
                      <span className="font-mono" style={{ color: 'var(--vico-primary-text)' }}>
                        {ln.product.code}
                      </span>{' '}
                      — {ln.product.name}
                    </div>
                    <div
                      className="text-[11px] whitespace-normal break-words leading-snug"
                      style={{ color: 'var(--vico-text-secondary)' }}
                    >
                      {ln.product.customer?.name || '—'} · {ln.product.steel_grade}
                      {ln.heat_code ? ` · Mẻ ${ln.heat_code}` : ''}
                      {ln.pour_group?.group_code ? ` · Thùng ${ln.pour_group.group_code}` : ''} ·{' '}
                      {rep.reporter_name}
                    </div>
                  </div>

                  <div
                    className="grid grid-cols-2 gap-2 rounded-lg p-2.5 text-[11px] tabular-nums"
                    style={{ backgroundColor: 'var(--vico-bg-elevated)' }}
                  >
                    <div>
                      <div style={{ color: 'var(--vico-text-muted)' }}>SL Đúc</div>
                      <div className="font-extrabold" style={{ color: 'var(--vico-success-text)' }}>
                        {ln.cast_qty_text || '—'} ({ln.cast_total_pcs ?? 0} SP)
                      </div>
                    </div>
                    <div>
                      <div style={{ color: 'var(--vico-text-muted)' }}>Nhiệt rót (°C)</div>
                      <div
                        className="font-mono"
                        style={{
                          color: ln.violation_flags_json?.temperature
                            ? 'var(--vico-danger-text)'
                            : 'var(--vico-text-primary)',
                          fontWeight: ln.violation_flags_json?.temperature ? 700 : 500,
                        }}
                      >
                        {ln.pour_temp_actual_c ?? '—'}
                      </div>
                    </div>
                    <div>
                      <div style={{ color: 'var(--vico-text-muted)' }}>Áp suất</div>
                      <div
                        className="font-mono"
                        style={{
                          color: ln.violation_flags_json?.vacuum
                            ? 'var(--vico-danger-text)'
                            : 'var(--vico-text-primary)',
                          fontWeight: ln.violation_flags_json?.vacuum ? 700 : 500,
                        }}
                      >
                        {fmtNegVac(ln.vacuum_actual_min_kgcm2, ln.vacuum_actual_max_kgcm2)}
                      </div>
                    </div>
                    <div>
                      <div style={{ color: 'var(--vico-text-muted)' }}>KL/TG · Vận tốc</div>
                      <div
                        className="font-mono"
                        style={{
                          color: ln.violation_flags_json?.speed
                            ? 'var(--vico-danger-text)'
                            : 'var(--vico-text-primary)',
                          fontWeight: ln.violation_flags_json?.speed ? 700 : 500,
                        }}
                      >
                        {ln.pour_weight_kg ?? '—'}/{ln.pour_time_s ?? '—'} ·{' '}
                        {ln.pour_speed_actual_kgs ?? '—'} kg/s
                      </div>
                    </div>
                  </div>

                  {ln.vacuum_batch_id && (
                    <div onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() =>
                          setVacChartTarget({
                            batchId: ln.vacuum_batch_id!,
                            startAt: ln.vacuum_window_start_at,
                            endAt: ln.vacuum_window_end_at,
                            specMin: ln.product.vacuum_min_kgcm2,
                            specMax: ln.product.vacuum_max_kgcm2,
                            title: `${ln.product.code} — ${ln.product.name} (${formatDateVn(rep.report_date)})`,
                          })
                        }
                        className="vico-btn-tonal min-h-[44px] px-3 rounded-lg font-sans text-xs font-bold inline-flex items-center gap-1.5"
                      >
                        <Activity className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Biểu đồ chân không 1 Hz</span>
                      </button>
                    </div>
                  )}

                  {ln.anomaly_note && (
                    <div
                      className="text-[11px] whitespace-normal break-words leading-snug"
                      style={{ color: 'var(--vico-text-secondary)' }}
                    >
                      Ghi chú: {ln.anomaly_note}
                    </div>
                  )}

                  {renderMobileCardActions('BM.KTCN.04.02', 'BM0402', rep)}
                </div>
              ))}
              {flatLines0402.length === 0 && (
                <div className="py-10 text-center text-xs" style={{ color: 'var(--vico-text-muted)' }}>
                  Không có dòng sản phẩm đúc BM.KTCN.04.02 nào phù hợp bộ lọc.
                </div>
              )}
            </div>
          ) : activeTab === 'BM0403' && granularity === 'REPORT' ? (
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr
                  className="border-b"
                  style={{
                    backgroundColor: 'var(--vico-bg-elevated)',
                    borderColor: 'var(--vico-border)',
                    color: 'var(--vico-text-secondary)',
                  }}
                >
                  {activeColDefs
                    .filter((c) => isColVisible(c.key))
                    .map((col) => (
                      <th
                        key={col.key}
                        className={`py-2.5 px-3 font-bold whitespace-nowrap ${
                          isNumericHeader(col.key) ? 'text-right tabular-nums' : 'text-left'
                        }`}
                      >
                        {col.label}
                      </th>
                    ))}
                  <th
                    className="py-2.5 px-3 font-bold text-right whitespace-nowrap sticky right-0 z-20 border-l border-slate-200/80 shadow-[-4px_0_8px_-4px_rgba(15,23,42,0.08)]"
                    style={{ backgroundColor: 'var(--vico-bg-elevated)' }}
                  >
                    Thao tác
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--vico-border)' }}>
                {filtered0403.map((rep) => {
                  const st = rep.summary_stats;
                  const passQty = Math.max(
                    0,
                    st.total_evaluated_qty - st.total_scrap_qty - st.total_rework_qty,
                  );
                  const passPct =
                    st.total_evaluated_qty > 0
                      ? ((passQty * 100) / st.total_evaluated_qty).toFixed(1)
                      : '0.0';
                  const prodCodes = rep.lines.map((l) => l.product.name).join(', ');

                  return (
                    <tr
                      key={rep.id}
                      onClick={() =>
                        onEditReport({
                          formCode: 'BM.KTCN.04.03',
                          reportId: rep.id,
                          workshopCode: rep.workshop_unit.code,
                          mode: 'view',
                        })
                      }
                      className="cursor-pointer transition-colors hover:opacity-95"
                      style={{ borderColor: 'var(--vico-border)' }}
                    >
                      {isColVisible('report_date') && (
                        <td
                          className="py-2.5 px-3 font-mono font-bold whitespace-nowrap tabular-nums"
                          style={{ color: 'var(--vico-text-primary)' }}
                        >
                          {formatDateVn(rep.report_date)}
                        </td>
                      )}
                      {isColVisible('workshop') && (
                        <td
                          className="py-2.5 px-3 font-semibold whitespace-normal break-words leading-snug"
                          style={{ color: 'var(--vico-text-primary)' }}
                        >
                          {rep.workshop_unit.name}
                        </td>
                      )}
                      {isColVisible('shift') && (
                        <td
                          className="py-2.5 px-3 whitespace-normal break-words leading-snug"
                          style={{ color: 'var(--vico-text-secondary)' }}
                        >
                          {rep.shift_label}
                        </td>
                      )}
                      {isColVisible('reporter') && (
                        <td
                          className="py-2.5 px-3 font-medium whitespace-normal break-words leading-snug"
                          style={{ color: 'var(--vico-text-primary)' }}
                        >
                          {rep.reporter_name}
                        </td>
                      )}
                      {isColVisible('product_count') && (
                        <td
                          className="py-2.5 px-3 text-right font-bold tabular-nums"
                          style={{ color: 'var(--vico-text-primary)' }}
                        >
                          {rep.lines.length}
                        </td>
                      )}
                      {isColVisible('product_summary') && (
                        <td
                          className="py-2.5 px-3 min-w-[180px] max-w-[300px] whitespace-normal break-words leading-snug"
                          style={{ color: 'var(--vico-text-secondary)' }}
                          title={prodCodes}
                        >
                          {prodCodes || '—'}
                        </td>
                      )}
                      {isColVisible('evaluated_qty') && (
                        <td
                          className="py-2.5 px-3 font-extrabold text-right whitespace-nowrap tabular-nums"
                          style={{ color: 'var(--vico-text-primary)' }}
                        >
                          {st.total_evaluated_qty.toLocaleString('vi-VN')}
                        </td>
                      )}
                      {isColVisible('pass_qty') && (
                        <td
                          className="py-2.5 px-3 font-semibold text-right whitespace-nowrap tabular-nums"
                          style={{ color: 'var(--vico-success-text)' }}
                        >
                          {passQty.toLocaleString('vi-VN')} ({passPct}%)
                        </td>
                      )}
                      {isColVisible('rework_qty') && (
                        <td
                          className="py-2.5 px-3 font-semibold text-right whitespace-nowrap tabular-nums"
                          style={{ color: 'var(--vico-warning-text)' }}
                        >
                          {st.total_rework_qty.toLocaleString('vi-VN')} ({st.rework_rate_pct}%)
                        </td>
                      )}
                      {isColVisible('scrap_qty') && (
                        <td
                          className="py-2.5 px-3 font-bold text-right whitespace-nowrap tabular-nums"
                          style={{ color: 'var(--vico-danger-text)' }}
                        >
                          {st.total_scrap_qty.toLocaleString('vi-VN')} ({st.scrap_rate_pct}%)
                        </td>
                      )}
                      {isColVisible('photos') && (
                        <td
                          className="py-2.5 px-3 text-right whitespace-nowrap tabular-nums"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {st.total_photos > 0 ? (
                            <a
                              href={`/?album=${rep.album_share_token}`}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-semibold"
                              style={{
                                backgroundColor: 'var(--vico-info-soft)',
                                color: 'var(--vico-info-text)',
                              }}
                            >
                              {st.total_photos} ảnh
                              <ExternalLink className="w-3 h-3" aria-hidden="true" />
                            </a>
                          ) : (
                            <span style={{ color: 'var(--vico-text-muted)' }}>0</span>
                          )}
                        </td>
                      )}
                      {isColVisible('lock_status') && (
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          {rep.is_editable_now ? (
                            <span
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-semibold"
                              style={{
                                backgroundColor: 'var(--vico-success-soft)',
                                color: 'var(--vico-success-text)',
                              }}
                            >
                              Đang mở sửa
                            </span>
                          ) : (
                            <span
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-medium"
                              style={{
                                backgroundColor: 'var(--vico-bg-muted)',
                                color: 'var(--vico-text-muted)',
                              }}
                            >
                              <Lock className="w-3 h-3" aria-hidden="true" /> Đã khóa 24h
                            </span>
                          )}
                        </td>
                      )}
                      {isColVisible('submitted_at') && (
                        <td
                          className="py-2.5 px-3 whitespace-nowrap tabular-nums"
                          style={{ color: 'var(--vico-text-muted)' }}
                        >
                          {formatDateTimeVn(rep.submitted_at)}
                        </td>
                      )}
                      {isColVisible('notes') && (
                        <td
                          className="py-2.5 px-3 min-w-[160px] max-w-[260px] whitespace-normal break-words leading-snug"
                          style={{ color: 'var(--vico-text-secondary)' }}
                        >
                          {rep.notes || '—'}
                        </td>
                      )}

                      {renderRowActions('BM.KTCN.04.03', 'BM0403', rep, `0403_rep_${rep.id}`)}
                    </tr>
                  );
                })}
                {filtered0403.length === 0 && (
                  <tr>
                    <td
                      colSpan={activeColState.visibleCount + 1}
                      className="py-10 text-center"
                      style={{ color: 'var(--vico-text-muted)' }}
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
                <tr
                  className="border-b"
                  style={{
                    backgroundColor: 'var(--vico-bg-elevated)',
                    borderColor: 'var(--vico-border)',
                    color: 'var(--vico-text-secondary)',
                  }}
                >
                  {activeColDefs
                    .filter((c) => isColVisible(c.key))
                    .map((col) => (
                      <th
                        key={col.key}
                        className={`py-2.5 px-3 font-bold whitespace-nowrap ${
                          isNumericHeader(col.key) ? 'text-right tabular-nums' : 'text-left'
                        }`}
                      >
                        {col.label}
                      </th>
                    ))}
                  <th
                    className="py-2.5 px-3 font-bold text-right whitespace-nowrap sticky right-0 z-20 border-l border-slate-200/80 shadow-[-4px_0_8px_-4px_rgba(15,23,42,0.08)]"
                    style={{ backgroundColor: 'var(--vico-bg-elevated)' }}
                  >
                    Thao tác phiếu
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--vico-border)' }}>
                {flatLines0403.map(({ rep, ln }) => {
                  const lineScrap = ln.defect_rows.reduce((s, r) => s + r.scrap_qty, 0);
                  const lineRework = ln.defect_rows.reduce(
                    (m, r) => Math.max(m, r.rework_qty),
                    0,
                  );
                  const linePass = ln.is_100_pass
                    ? ln.evaluated_qty
                    : Math.max(0, ln.evaluated_qty - lineScrap - lineRework);
                  const linePassPct =
                    ln.evaluated_qty > 0
                      ? ((linePass * 100) / ln.evaluated_qty).toFixed(1)
                      : '0.0';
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
                      onClick={() =>
                        onEditReport({
                          formCode: 'BM.KTCN.04.03',
                          reportId: rep.id,
                          workshopCode: rep.workshop_unit.code,
                          mode: 'view',
                        })
                      }
                      className="cursor-pointer transition-colors"
                      style={{ borderColor: 'var(--vico-border)' }}
                    >
                      {isColVisible('report_date') && (
                        <td
                          className="py-2.5 px-3 font-mono font-bold whitespace-nowrap tabular-nums"
                          style={{ color: 'var(--vico-text-primary)' }}
                        >
                          {formatDateVn(rep.report_date)}
                        </td>
                      )}
                      {isColVisible('workshop') && (
                        <td
                          className="py-2.5 px-3 font-semibold whitespace-normal break-words leading-snug"
                          style={{ color: 'var(--vico-text-primary)' }}
                        >
                          {rep.workshop_unit.name}
                        </td>
                      )}
                      {isColVisible('shift') && (
                        <td
                          className="py-2.5 px-3 whitespace-normal break-words leading-snug"
                          style={{ color: 'var(--vico-text-secondary)' }}
                        >
                          {rep.shift_label}
                        </td>
                      )}
                      {isColVisible('reporter') && (
                        <td
                          className="py-2.5 px-3 whitespace-normal break-words leading-snug"
                          style={{ color: 'var(--vico-text-secondary)' }}
                        >
                          {rep.reporter_name}
                        </td>
                      )}
                      {isColVisible('product_code') && (
                        <td
                          className="py-2.5 px-3 font-mono font-bold whitespace-nowrap"
                          style={{ color: 'var(--vico-primary-text)' }}
                        >
                          {ln.product.code}
                        </td>
                      )}
                      {isColVisible('product_name') && (
                        <td
                          className="py-2.5 px-3 font-bold min-w-[160px] whitespace-normal break-words leading-snug"
                          style={{ color: 'var(--vico-text-primary)' }}
                        >
                          {ln.product.name}
                        </td>
                      )}
                      {isColVisible('customer') && (
                        <td
                          className="py-2.5 px-3 whitespace-normal break-words leading-snug"
                          style={{ color: 'var(--vico-text-secondary)' }}
                        >
                          {ln.product.customer?.name || ln.product.customer?.code || '—'}
                        </td>
                      )}
                      {isColVisible('steel_grade') && (
                        <td
                          className="py-2.5 px-3 font-medium whitespace-normal break-words leading-snug"
                          style={{ color: 'var(--vico-text-secondary)' }}
                        >
                          {ln.product.steel_grade}
                        </td>
                      )}
                      {isColVisible('heat_code') && (
                        <td
                          className="py-2.5 px-3 font-mono whitespace-nowrap"
                          style={{ color: 'var(--vico-text-muted)' }}
                        >
                          {ln.heat_code || '—'}
                        </td>
                      )}
                      {isColVisible('evaluated_qty') && (
                        <td
                          className="py-2.5 px-3 font-extrabold text-right tabular-nums"
                          style={{ color: 'var(--vico-text-primary)' }}
                        >
                          {ln.evaluated_qty.toLocaleString('vi-VN')}
                        </td>
                      )}
                      {isColVisible('pass_info') && (
                        <td className="py-2.5 px-3 text-right whitespace-nowrap tabular-nums">
                          {ln.is_100_pass ? (
                            <span
                              className="px-2 py-0.5 rounded-full font-bold"
                              style={{
                                backgroundColor: 'var(--vico-success-soft)',
                                color: 'var(--vico-success-text)',
                              }}
                            >
                              100% ({ln.evaluated_qty})
                            </span>
                          ) : (
                            <span className="font-semibold" style={{ color: 'var(--vico-success-text)' }}>
                              {linePass} ({linePassPct}%)
                            </span>
                          )}
                        </td>
                      )}
                      {isColVisible('rework_info') && (
                        <td
                          className="py-2.5 px-3 text-right min-w-[160px] max-w-[280px] whitespace-normal break-words leading-snug tabular-nums"
                          style={{ color: 'var(--vico-warning-text)' }}
                          title={reworkNames}
                        >
                          {lineRework > 0 ? reworkNames : '0'}
                        </td>
                      )}
                      {isColVisible('scrap_info') && (
                        <td
                          className="py-2.5 px-3 text-right font-semibold min-w-[160px] max-w-[280px] whitespace-normal break-words leading-snug tabular-nums"
                          style={{ color: 'var(--vico-danger-text)' }}
                          title={scrapNames}
                        >
                          {lineScrap > 0 ? scrapNames : '0'}
                        </td>
                      )}
                      {isColVisible('handling_mode') && (
                        <td className="py-2.5 px-3 whitespace-normal break-words leading-snug">
                          {ln.is_100_pass ? (
                            '—'
                          ) : hasReqNccn ? (
                            <span
                              className="inline-block px-2 py-0.5 rounded border font-semibold whitespace-nowrap"
                              style={{
                                backgroundColor: 'var(--vico-danger-soft)',
                                borderColor: 'var(--vico-danger)',
                                color: 'var(--vico-danger-text)',
                              }}
                            >
                              Đề nghị NCCN
                            </span>
                          ) : (
                            <span style={{ color: 'var(--vico-text-secondary)' }}>
                              Xưởng tự xử lý
                            </span>
                          )}
                        </td>
                      )}
                      {isColVisible('photos') && (
                        <td className="py-2.5 px-3 text-right tabular-nums">
                          {linePhotos > 0 ? (
                            <span className="font-semibold" style={{ color: 'var(--vico-info-text)' }}>
                              {linePhotos} ảnh
                            </span>
                          ) : (
                            <span style={{ color: 'var(--vico-text-muted)' }}>0</span>
                          )}
                        </td>
                      )}
                      {isColVisible('note') && (
                        <td
                          className="py-2.5 px-3 min-w-[150px] max-w-[240px] whitespace-normal break-words leading-snug"
                          style={{ color: 'var(--vico-text-secondary)' }}
                        >
                          {ln.note || '—'}
                        </td>
                      )}

                      {renderRowActions(
                        'BM.KTCN.04.03',
                        'BM0403',
                        rep,
                        `0403_line_${rep.id}_${ln.id}`,
                      )}
                    </tr>
                  );
                })}
                {flatLines0403.length === 0 && (
                  <tr>
                    <td
                      colSpan={activeColState.visibleCount + 1}
                      className="py-10 text-center"
                      style={{ color: 'var(--vico-text-muted)' }}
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
                <tr
                  className="border-b"
                  style={{
                    backgroundColor: 'var(--vico-bg-elevated)',
                    borderColor: 'var(--vico-border)',
                    color: 'var(--vico-text-secondary)',
                  }}
                >
                  {activeColDefs
                    .filter((c) => isColVisible(c.key))
                    .map((col) => (
                      <th
                        key={col.key}
                        className={`py-2.5 px-3 font-bold whitespace-nowrap ${
                          isNumericHeader(col.key) ? 'text-right tabular-nums' : 'text-left'
                        }`}
                      >
                        {col.label}
                      </th>
                    ))}
                  <th
                    className="py-2.5 px-3 font-bold text-right whitespace-nowrap sticky right-0 z-20 border-l border-slate-200/80 shadow-[-4px_0_8px_-4px_rgba(15,23,42,0.08)]"
                    style={{ backgroundColor: 'var(--vico-bg-elevated)' }}
                  >
                    Thao tác
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--vico-border)' }}>
                {filtered0402.map((rep) => {
                  const st = rep.summary_stats;
                  const prodSummary = rep.lines.map((l) => l.product.name).join(', ');
                  return (
                    <tr
                      key={rep.id}
                      onClick={() =>
                        onEditReport({
                          formCode: 'BM.KTCN.04.02',
                          reportId: rep.id,
                          workshopCode: rep.workshop_unit.code,
                          mode: 'view',
                        })
                      }
                      className="cursor-pointer transition-colors"
                      style={{ borderColor: 'var(--vico-border)' }}
                    >
                      {isColVisible('report_date') && (
                        <td
                          className="py-2.5 px-3 font-mono font-bold whitespace-nowrap tabular-nums"
                          style={{ color: 'var(--vico-text-primary)' }}
                        >
                          {formatDateVn(rep.report_date)}
                        </td>
                      )}
                      {isColVisible('workshop') && (
                        <td
                          className="py-2.5 px-3 font-semibold whitespace-normal break-words leading-snug"
                          style={{ color: 'var(--vico-text-primary)' }}
                        >
                          {rep.workshop_unit.name}
                        </td>
                      )}
                      {isColVisible('shift') && (
                        <td
                          className="py-2.5 px-3 whitespace-normal break-words leading-snug"
                          style={{ color: 'var(--vico-text-secondary)' }}
                        >
                          {rep.shift_label}
                        </td>
                      )}
                      {isColVisible('reporter') && (
                        <td
                          className="py-2.5 px-3 font-medium whitespace-normal break-words leading-snug"
                          style={{ color: 'var(--vico-text-primary)' }}
                        >
                          {rep.reporter_name}
                        </td>
                      )}
                      {isColVisible('line_count') && (
                        <td
                          className="py-2.5 px-3 text-right font-bold tabular-nums"
                          style={{ color: 'var(--vico-text-primary)' }}
                        >
                          {st.total_lines}
                        </td>
                      )}
                      {isColVisible('product_summary') && (
                        <td
                          className="py-2.5 px-3 min-w-[180px] max-w-[300px] whitespace-normal break-words leading-snug"
                          style={{ color: 'var(--vico-text-secondary)' }}
                          title={prodSummary}
                        >
                          {prodSummary || '—'}
                        </td>
                      )}
                      {isColVisible('pour_groups') && (
                        <td
                          className="py-2.5 px-3 text-right font-semibold tabular-nums"
                          style={{ color: 'var(--vico-info-text)' }}
                        >
                          {rep.pour_groups.length}
                        </td>
                      )}
                      {isColVisible('total_cast_pcs') && (
                        <td
                          className="py-2.5 px-3 text-right font-extrabold whitespace-nowrap tabular-nums"
                          style={{ color: 'var(--vico-success-text)' }}
                        >
                          {st.total_cast_pcs.toLocaleString('vi-VN')} SP
                        </td>
                      )}
                      {isColVisible('violations') && (
                        <td className="py-2.5 px-3 text-center whitespace-nowrap">
                          {st.violation_count > 0 ? (
                            <span
                              className="px-2 py-0.5 rounded-full font-bold tabular-nums"
                              style={{
                                backgroundColor: 'var(--vico-danger-soft)',
                                color: 'var(--vico-danger-text)',
                              }}
                            >
                              {st.violation_count} dòng đỏ
                            </span>
                          ) : (
                            <span className="font-semibold" style={{ color: 'var(--vico-success-text)' }}>
                              Đạt chuẩn
                            </span>
                          )}
                        </td>
                      )}
                      {isColVisible('photos') && (
                        <td
                          className="py-2.5 px-3 text-right tabular-nums"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {st.total_photos > 0 ? (
                            <a
                              href={`/?album=${rep.album_share_token}`}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-semibold"
                              style={{
                                backgroundColor: 'var(--vico-info-soft)',
                                color: 'var(--vico-info-text)',
                              }}
                            >
                              {st.total_photos} ảnh
                              <ExternalLink className="w-3 h-3" aria-hidden="true" />
                            </a>
                          ) : (
                            <span style={{ color: 'var(--vico-text-muted)' }}>0</span>
                          )}
                        </td>
                      )}
                      {isColVisible('lock_status') && (
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          {rep.is_editable_now ? (
                            <span
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-semibold"
                              style={{
                                backgroundColor: 'var(--vico-success-soft)',
                                color: 'var(--vico-success-text)',
                              }}
                            >
                              Đang mở sửa
                            </span>
                          ) : (
                            <span
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-medium"
                              style={{
                                backgroundColor: 'var(--vico-bg-muted)',
                                color: 'var(--vico-text-muted)',
                              }}
                            >
                              <Lock className="w-3 h-3" aria-hidden="true" /> Đã khóa 24h
                            </span>
                          )}
                        </td>
                      )}
                      {isColVisible('submitted_at') && (
                        <td
                          className="py-2.5 px-3 whitespace-nowrap tabular-nums"
                          style={{ color: 'var(--vico-text-muted)' }}
                        >
                          {formatDateTimeVn(rep.submitted_at)}
                        </td>
                      )}
                      {isColVisible('notes') && (
                        <td
                          className="py-2.5 px-3 min-w-[160px] max-w-[260px] whitespace-normal break-words leading-snug"
                          style={{ color: 'var(--vico-text-secondary)' }}
                        >
                          {rep.notes || '—'}
                        </td>
                      )}

                      {renderRowActions('BM.KTCN.04.02', 'BM0402', rep, `0402_rep_${rep.id}`)}
                    </tr>
                  );
                })}
                {filtered0402.length === 0 && (
                  <tr>
                    <td
                      colSpan={activeColState.visibleCount + 1}
                      className="py-10 text-center"
                      style={{ color: 'var(--vico-text-muted)' }}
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
                <tr
                  className="border-b"
                  style={{
                    backgroundColor: 'var(--vico-bg-elevated)',
                    borderColor: 'var(--vico-border)',
                    color: 'var(--vico-text-secondary)',
                  }}
                >
                  {activeColDefs
                    .filter((c) => isColVisible(c.key))
                    .map((col) => (
                      <th
                        key={col.key}
                        className={`py-2.5 px-3 font-bold whitespace-nowrap ${
                          isNumericHeader(col.key) ? 'text-right tabular-nums' : 'text-left'
                        }`}
                      >
                        {col.label}
                      </th>
                    ))}
                  <th
                    className="py-2.5 px-3 font-bold text-right whitespace-nowrap sticky right-0 z-20 border-l border-slate-200/80 shadow-[-4px_0_8px_-4px_rgba(15,23,42,0.08)]"
                    style={{ backgroundColor: 'var(--vico-bg-elevated)' }}
                  >
                    Thao tác phiếu
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--vico-border)' }}>
                {flatLines0402.map(({ rep, ln }) => (
                  <tr
                    key={`${rep.id}_${ln.id}`}
                    onClick={() =>
                      onEditReport({
                        formCode: 'BM.KTCN.04.02',
                        reportId: rep.id,
                        workshopCode: rep.workshop_unit.code,
                        mode: 'view',
                      })
                    }
                    className="cursor-pointer transition-colors"
                    style={{ borderColor: 'var(--vico-border)' }}
                  >
                    {isColVisible('report_date') && (
                      <td
                        className="py-2.5 px-3 font-mono font-bold whitespace-nowrap tabular-nums"
                        style={{ color: 'var(--vico-text-primary)' }}
                      >
                        {formatDateVn(rep.report_date)}
                      </td>
                    )}
                    {isColVisible('shift') && (
                      <td
                        className="py-2.5 px-3 whitespace-normal break-words leading-snug"
                        style={{ color: 'var(--vico-text-secondary)' }}
                      >
                        {rep.shift_label}
                      </td>
                    )}
                    {isColVisible('reporter') && (
                      <td
                        className="py-2.5 px-3 whitespace-normal break-words leading-snug"
                        style={{ color: 'var(--vico-text-secondary)' }}
                      >
                        {rep.reporter_name}
                      </td>
                    )}
                    {isColVisible('product_code') && (
                      <td
                        className="py-2.5 px-3 font-mono font-bold whitespace-nowrap"
                        style={{ color: 'var(--vico-primary-text)' }}
                      >
                        {ln.product.code}
                      </td>
                    )}
                    {isColVisible('product_name') && (
                      <td
                        className="py-2.5 px-3 font-bold min-w-[160px] whitespace-normal break-words leading-snug"
                        style={{ color: 'var(--vico-text-primary)' }}
                      >
                        {ln.product.name}
                      </td>
                    )}
                    {isColVisible('customer') && (
                      <td
                        className="py-2.5 px-3 whitespace-normal break-words leading-snug"
                        style={{ color: 'var(--vico-text-secondary)' }}
                      >
                        {ln.product.customer?.name || '—'}
                      </td>
                    )}
                    {isColVisible('steel_grade') && (
                      <td
                        className="py-2.5 px-3 whitespace-normal break-words leading-snug"
                        style={{ color: 'var(--vico-text-secondary)' }}
                      >
                        {ln.product.steel_grade}
                      </td>
                    )}
                    {isColVisible('heat_code') && (
                      <td
                        className="py-2.5 px-3 font-mono whitespace-nowrap"
                        style={{ color: 'var(--vico-text-secondary)' }}
                      >
                        {ln.heat_code || '—'}
                      </td>
                    )}
                    {isColVisible('pour_group') && (
                      <td
                        className="py-2.5 px-3 font-mono whitespace-nowrap"
                        style={{ color: 'var(--vico-info-text)' }}
                      >
                        {ln.pour_group?.group_code || '—'}
                      </td>
                    )}
                    {isColVisible('cast_expr') && (
                      <td className="py-2.5 px-3 font-mono text-center tabular-nums">
                        {ln.cast_qty_text || '—'}
                      </td>
                    )}
                    {isColVisible('cast_total') && (
                      <td
                        className="py-2.5 px-3 font-extrabold text-right tabular-nums"
                        style={{ color: 'var(--vico-success-text)' }}
                      >
                        {ln.cast_total_pcs ?? 0}
                      </td>
                    )}
                    {isColVisible('vacuum') && (
                      <td
                        className="py-2.5 px-3 font-mono whitespace-nowrap text-right tabular-nums"
                        style={{
                          color: ln.violation_flags_json?.vacuum
                            ? 'var(--vico-danger-text)'
                            : 'var(--vico-text-primary)',
                          fontWeight: ln.violation_flags_json?.vacuum ? 700 : 400,
                        }}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <span>
                            {fmtNegVac(
                              ln.vacuum_actual_min_kgcm2,
                              ln.vacuum_actual_max_kgcm2,
                            )}
                          </span>
                          {ln.vacuum_batch_id && (
                            <button
                              type="button"
                              onClick={() =>
                                setVacChartTarget({
                                  batchId: ln.vacuum_batch_id!,
                                  startAt: ln.vacuum_window_start_at,
                                  endAt: ln.vacuum_window_end_at,
                                  specMin: ln.product.vacuum_min_kgcm2,
                                  specMax: ln.product.vacuum_max_kgcm2,
                                  title: `${ln.product.code} — ${ln.product.name} (${formatDateVn(rep.report_date)})`,
                                })
                              }
                              title="Xem biểu đồ chân không 1 Hz"
                              className="vico-btn-tonal px-1.5 py-0.5 rounded font-sans text-[10.5px] font-bold inline-flex items-center gap-0.5"
                            >
                              <Activity className="w-3 h-3" aria-hidden="true" />
                              1 Hz
                            </button>
                          )}
                        </div>
                      </td>
                    )}
                    {isColVisible('pour_temp') && (
                      <td
                        className="py-2.5 px-3 font-mono text-right tabular-nums"
                        style={{
                          color: ln.violation_flags_json?.temperature
                            ? 'var(--vico-danger-text)'
                            : 'var(--vico-text-primary)',
                          fontWeight: ln.violation_flags_json?.temperature ? 700 : 400,
                        }}
                      >
                        {ln.pour_temp_actual_c ?? '—'}
                      </td>
                    )}
                    {isColVisible('weight_time') && (
                      <td
                        className="py-2.5 px-3 font-mono text-right whitespace-nowrap tabular-nums"
                        style={{ color: 'var(--vico-text-muted)' }}
                      >
                        {ln.pour_weight_kg ?? '—'} / {ln.pour_time_s ?? '—'}
                      </td>
                    )}
                    {isColVisible('pour_speed') && (
                      <td
                        className="py-2.5 px-3 font-mono text-right tabular-nums"
                        style={{
                          color: ln.violation_flags_json?.speed
                            ? 'var(--vico-danger-text)'
                            : 'var(--vico-text-primary)',
                          fontWeight: ln.violation_flags_json?.speed ? 700 : 400,
                        }}
                      >
                        {ln.pour_speed_actual_kgs ?? '—'}
                      </td>
                    )}
                    {isColVisible('violation') && (
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        {ln.has_spec_violation ? (
                          <span
                            className="px-2 py-0.5 rounded font-bold"
                            style={{
                              backgroundColor: 'var(--vico-danger-soft)',
                              color: 'var(--vico-danger-text)',
                            }}
                          >
                            Vượt ngưỡng
                          </span>
                        ) : (
                          <span className="font-semibold" style={{ color: 'var(--vico-success-text)' }}>
                            Chuẩn
                          </span>
                        )}
                      </td>
                    )}
                    {isColVisible('anomaly_note') && (
                      <td
                        className="py-2.5 px-3 min-w-[160px] max-w-[260px] whitespace-normal break-words leading-snug"
                        style={{ color: 'var(--vico-text-secondary)' }}
                      >
                        {ln.anomaly_note || '—'}
                      </td>
                    )}
                    {isColVisible('photos') && (
                      <td className="py-2.5 px-3 text-right tabular-nums">
                        {ln.line_attachments?.length || 0}
                      </td>
                    )}

                    {renderRowActions(
                      'BM.KTCN.04.02',
                      'BM0402',
                      rep,
                      `0402_line_${rep.id}_${ln.id}`,
                    )}
                  </tr>
                ))}
                {flatLines0402.length === 0 && (
                  <tr>
                    <td
                      colSpan={activeColState.visibleCount + 1}
                      className="py-10 text-center"
                      style={{ color: 'var(--vico-text-muted)' }}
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

      <VacuumCurveModal
        open={Boolean(vacChartTarget)}
        batchId={vacChartTarget?.batchId ?? null}
        highlightStartAt={vacChartTarget?.startAt}
        highlightEndAt={vacChartTarget?.endAt}
        specMinKgcm2={vacChartTarget?.specMin}
        specMaxKgcm2={vacChartTarget?.specMax}
        titleHint={vacChartTarget?.title}
        onClose={() => setVacChartTarget(null)}
      />

      <ConfirmReasonModal
        open={unlockTarget !== null}
        title="Mở khóa chỉnh sửa phiếu báo cáo 24h"
        description={
          unlockTarget
            ? `Cho phép phân xưởng sửa bổ sung số liệu/ảnh cho phiếu ${unlockTarget.label}. Lý do sẽ được lưu vào Audit Log.`
            : undefined
        }
        variant="warning"
        reasonRequired={true}
        showReasonInput={true}
        minReasonLength={5}
        reasonLabel="Lý do mở khóa 24h"
        reasonPlaceholder="Nhập lý do chi tiết (tối thiểu 5 ký tự)..."
        confirmLabel="Mở khóa 24h"
        loading={unlockBusy}
        onConfirm={handleConfirmUnlock}
        onCancel={() => {
          if (!unlockBusy) setUnlockTarget(null);
        }}
      />

      {openRowMenu &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            data-rb-portal-menu
            role="menu"
            className="fixed z-[120] w-48 rounded-xl border p-1.5 space-y-1 text-left"
            style={{
              top: `${openRowMenu.top}px`,
              right: `${openRowMenu.right}px`,
              backgroundColor: 'var(--vico-bg-surface)',
              borderColor: 'var(--vico-border)',
              boxShadow: 'var(--vico-shadow-md)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              disabled={exportingPngId === openRowMenu.rep.id}
              onClick={() =>
                void handleExportPng(
                  openRowMenu.formCode,
                  openRowMenu.formType,
                  openRowMenu.rep,
                )
              }
              className="w-full h-8 px-2.5 rounded-lg text-xs font-semibold flex items-center gap-2 transition hover:opacity-85 disabled:opacity-50"
              style={{
                backgroundColor: 'var(--vico-bg-elevated)',
                color: 'var(--vico-primary-text)',
              }}
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>
                {exportingPngId === openRowMenu.rep.id
                  ? 'Đang xuất ảnh...'
                  : 'Xuất ảnh PNG'}
              </span>
            </button>

            <button
              type="button"
              disabled={printingId === openRowMenu.rep.id}
              onClick={() =>
                handlePrintReport(
                  openRowMenu.formType,
                  openRowMenu.rep.id,
                  `${openRowMenu.formCode} - ${openRowMenu.rep.workshop_unit.name} - ${openRowMenu.rep.report_date}`,
                )
              }
              className="w-full h-8 px-2.5 rounded-lg text-xs font-medium flex items-center gap-2 transition hover:opacity-85 disabled:opacity-50"
              style={{
                backgroundColor: 'var(--vico-bg-elevated)',
                color: 'var(--vico-text-primary)',
              }}
            >
              <Printer className="w-3.5 h-3.5" aria-hidden="true" />
              <span>
                {printingId === openRowMenu.rep.id
                  ? 'Đang tạo bản in...'
                  : 'In phiếu A4'}
              </span>
            </button>

            {!openRowMenu.rep.is_editable_now && canUnlock24h && (
              <button
                type="button"
                onClick={() => {
                  const target = openRowMenu;
                  setOpenRowMenu(null);
                  setUnlockTarget({
                    formType: target.formType,
                    reportId: target.rep.id,
                    label: `${target.formCode} — ${target.rep.workshop_unit.name} (${formatDateVn(target.rep.report_date)})`,
                  });
                }}
                className="w-full h-8 px-2.5 rounded-lg text-xs font-semibold flex items-center gap-2 transition hover:opacity-85"
                style={{
                  backgroundColor: 'var(--vico-warning-soft)',
                  color: 'var(--vico-warning-text)',
                }}
              >
                <Unlock className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Mở khóa 24h</span>
              </button>
            )}
          </div>,
          document.body,
        )}
    </div>
  );
};
