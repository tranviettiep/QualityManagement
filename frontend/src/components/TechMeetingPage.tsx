import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CheckCircle2,
  ClipboardCheck,
  Columns3,
  FolderSearch,
  Layers,
  PlusCircle,
  RefreshCw,
  RotateCcw,
  Search,
} from 'lucide-react';
import { apiFetch } from '../api';
import {
  AggregationBucketItem,
  AuthSession,
  CustomerComplaintItem,
  DefectTicketItem,
  DefectTypeItem,
  ProductItem,
  WorkshopUnitItem,
} from '../types';
import { CustomerComplaintsTab } from './CustomerComplaintsTab';
import { KphBookAndDetailView } from './KphBookAndDetailView';
import { QuickDatePresetBar } from './QuickDatePresetBar';
import { useToast } from './ui/ToastProvider';

interface Props {
  session: AuthSession;
  externalFocusTicketId?: number | null;
  onClearExternalFocusTicket?: () => void;
  onTicketsSynced?: (tickets: DefectTicketItem[]) => void;
  onJumpToProductDossier?: (productId: number) => void;
}

type SortField =
  | 'latest_date'
  | 'product_name'
  | 'defect_name'
  | 'workshops'
  | 'total_affected_qty'
  | 'total_scrap_qty';

type SortDir = 'asc' | 'desc';

interface AggColumnDef {
  key: string;
  label: string;
  defaultVisible: boolean;
}

const AGG_COLUMNS: AggColumnDef[] = [
  { key: 'stt', label: 'STT', defaultVisible: true },
  { key: 'product_code', label: 'Mã SP', defaultVisible: true },
  { key: 'product', label: 'Tên sản phẩm', defaultVisible: true },
  { key: 'customer', label: 'Khách hàng', defaultVisible: true },
  { key: 'steel_grade', label: 'Mác thép', defaultVisible: true },
  { key: 'defect', label: 'Loại lỗi ghi nhận', defaultVisible: true },
  { key: 'workshops', label: 'Phân xưởng phát hiện', defaultVisible: true },
  { key: 'latest_date', label: 'Ngày báo cáo', defaultVisible: true },
  { key: 'latest_rate', label: '% Mới nhất', defaultVisible: true },
  { key: 'affected_qty', label: 'Tổng bị lỗi', defaultVisible: true },
  { key: 'scrap_qty', label: 'Tổng bị hỏng', defaultVisible: true },
  { key: 'alerts', label: 'Cờ Cảnh báo tự động', defaultVisible: true },
  { key: 'kph_ticket', label: 'Hồ sơ KPH', defaultVisible: true },
];

const AGG_COL_STORAGE_KEY = 'vico_qms_agg_cols_v2';

function loadSavedAggColumns(): Set<string> {
  try {
    const raw = localStorage.getItem(AGG_COL_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as string[];
      if (Array.isArray(parsed) && parsed.length >= 2) {
        return new Set(parsed);
      }
    }
  } catch {
    // ignore storage errors
  }
  return new Set(AGG_COLUMNS.filter((c) => c.defaultVisible).map((c) => c.key));
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function getDaysInMonth(ym: string): { year: number; month: number; lastDay: number } {
  const [yStr, mStr] = ym.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const lastDay = new Date(year, month, 0).getDate();
  return { year, month, lastDay };
}

function computeMonthWeekRange(
  ym: string,
  weekStr: string,
): { from: string; to: string; normalizedWeek: string } {
  const { year, month, lastDay } = getDaysInMonth(ym);
  if (!weekStr) {
    return {
      from: `${year}-${pad2(month)}-01`,
      to: `${year}-${pad2(month)}-${pad2(lastDay)}`,
      normalizedWeek: '',
    };
  }
  let w = Number(weekStr);
  if ((w - 1) * 7 + 1 > lastDay) {
    w = 4;
  }
  const startDay = (w - 1) * 7 + 1;
  const endDay = w === 5 ? lastDay : Math.min(w * 7, lastDay);
  return {
    from: `${year}-${pad2(month)}-${pad2(startDay)}`,
    to: `${year}-${pad2(month)}-${pad2(endDay)}`,
    normalizedWeek: String(w),
  };
}

function formatIsoDateVn(iso: string | null): string {
  if (!iso) return '—';
  const parts = iso.slice(0, 10).split('-');
  if (parts.length !== 3) return iso;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

export const TechMeetingPage: React.FC<Props> = ({
  session,
  externalFocusTicketId,
  onClearExternalFocusTicket,
  onTicketsSynced,
  onJumpToProductDossier,
}) => {
  const canManage = Boolean(session.permissions['tech_meeting.manage']);
  const canUseComplaints =
    canManage && Boolean(session.permissions['tech_meeting.view_complaints']);
  const canViewDossier = Boolean(session.permissions['ai_chat.access']);
  const { toast } = useToast();

  const [viewMode, setViewMode] = useState<'aggregation' | 'complaints' | 'tickets'>(() =>
    externalFocusTicketId ? 'tickets' : 'aggregation',
  );
  const todayDate = useMemo(() => new Date().toISOString().slice(0, 10), []);

  // Bộ lọc cho Bảng tổng hợp lỗi
  const [selectedMonth, setSelectedMonth] = useState<string>('');
  const [selectedWeek, setSelectedWeek] = useState<string>('');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  const [selectedProductId, setSelectedProductId] = useState<string>('');
  const [selectedDefectTypeId, setSelectedDefectTypeId] = useState<string>('');
  const [selectedWorkshopId, setSelectedWorkshopId] = useState<string>('');
  const [selectedKphFilter, setSelectedKphFilter] = useState<string>('');
  const [aggSearchQuery, setAggSearchQuery] = useState<string>('');
  const [loadingRefreshAgg, setLoadingRefreshAgg] = useState(false);

  // Tùy chỉnh cột hiển thị Bảng tổng hợp lỗi
  const [visibleAggCols, setVisibleAggCols] = useState<Set<string>>(() =>
    loadSavedAggColumns(),
  );
  const [aggColMenuOpen, setAggColMenuOpen] = useState(false);
  const aggColMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onDocClick = (ev: MouseEvent) => {
      if (aggColMenuRef.current && !aggColMenuRef.current.contains(ev.target as Node)) {
        setAggColMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const persistAggCols = (nextSet: Set<string>) => {
    setVisibleAggCols(nextSet);
    try {
      localStorage.setItem(AGG_COL_STORAGE_KEY, JSON.stringify(Array.from(nextSet)));
    } catch {
      // ignore storage errors
    }
  };

  const toggleAggCol = (key: string) => {
    const next = new Set(visibleAggCols);
    if (next.has(key)) {
      if (next.size <= 2) return;
      next.delete(key);
    } else {
      next.add(key);
    }
    persistAggCols(next);
  };

  // Sắp xếp bảng — mặc định ngày mới nhất ở trên
  const [sortField, setSortField] = useState<SortField>('latest_date');
  const [sortDir, setSortDir] = useState<SortDir>('desc');

  // Danh mục phục vụ bộ lọc & tạo Hồ sơ KPH
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [defectTypes, setDefectTypes] = useState<DefectTypeItem[]>([]);
  const [workshops, setWorkshops] = useState<WorkshopUnitItem[]>([]);
  const [allWorkshops, setAllWorkshops] = useState<WorkshopUnitItem[]>([]);

  const [buckets, setBuckets] = useState<AggregationBucketItem[]>([]);
  const [complaints, setComplaints] = useState<CustomerComplaintItem[]>([]);
  const [tickets, setTickets] = useState<DefectTicketItem[]>([]);
  const [focusedTicketId, setFocusedTicketId] = useState<number | null>(
    externalFocusTicketId || null,
  );
  const [isMobile, setIsMobile] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 767px)').matches
      : false,
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(max-width: 767px)');
    const sync = () => setIsMobile(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    if (!canUseComplaints && viewMode === 'complaints') {
      setViewMode('aggregation');
    }
  }, [canUseComplaints, viewMode]);

  // Đồng bộ khi bấm "Mở xử lý →" từ Chuông thông báo trên Topbar
  useEffect(() => {
    if (externalFocusTicketId) {
      setFocusedTicketId(externalFocusTicketId);
      setViewMode('tickets');
      if (onClearExternalFocusTicket) {
        onClearExternalFocusTicket();
      }
    }
  }, [externalFocusTicketId]);

  const weekOptions = useMemo(() => {
    const refMonth = selectedMonth || new Date().toISOString().slice(0, 7);
    const { month, lastDay } = getDaysInMonth(refMonth);
    const mm = pad2(month);
    const list: { value: string; label: string }[] = [
      { value: '1', label: `Tuần 1 (01/${mm} – 07/${mm})` },
      { value: '2', label: `Tuần 2 (08/${mm} – 14/${mm})` },
      { value: '3', label: `Tuần 3 (15/${mm} – 21/${mm})` },
      { value: '4', label: `Tuần 4 (22/${mm} – ${pad2(Math.min(28, lastDay))}/${mm})` },
    ];
    if (lastDay >= 29) {
      list.push({
        value: '5',
        label: `Tuần 5 (29/${mm} – ${pad2(lastDay)}/${mm})`,
      });
    }
    return list;
  }, [selectedMonth]);

  const handleMonthChange = (val: string) => {
    setSelectedMonth(val);
    if (!val) {
      setSelectedWeek('');
      setDateFrom('');
      setDateTo('');
      return;
    }
    const { from, to, normalizedWeek } = computeMonthWeekRange(val, selectedWeek);
    setSelectedWeek(normalizedWeek);
    setDateFrom(from);
    setDateTo(to);
  };

  const handleWeekChange = (val: string) => {
    if (!val) {
      setSelectedWeek('');
      if (selectedMonth) {
        const { from, to } = computeMonthWeekRange(selectedMonth, '');
        setDateFrom(from);
        setDateTo(to);
      }
      return;
    }
    const effMonth = selectedMonth || new Date().toISOString().slice(0, 7);
    if (!selectedMonth) {
      setSelectedMonth(effMonth);
    }
    const { from, to, normalizedWeek } = computeMonthWeekRange(effMonth, val);
    setSelectedWeek(normalizedWeek);
    setDateFrom(from);
    setDateTo(to);
  };

  const handleManualDateFrom = (val: string) => {
    setSelectedMonth('');
    setSelectedWeek('');
    setDateFrom(val);
  };

  const handleManualDateTo = (val: string) => {
    setSelectedMonth('');
    setSelectedWeek('');
    setDateTo(val);
  };

  const buildAggregationUrl = () => {
    const qs = new URLSearchParams();
    if (dateFrom) qs.set('date_from', dateFrom);
    if (dateTo) qs.set('date_to', dateTo);
    if (!dateFrom && !dateTo) qs.set('all_time', 'true');
    if (selectedProductId) qs.set('product_id', selectedProductId);
    if (selectedDefectTypeId) qs.set('defect_type_id', selectedDefectTypeId);
    if (selectedWorkshopId) qs.set('workshop_unit_id', selectedWorkshopId);
    return `/api/tech-meeting/aggregation?${qs.toString()}`;
  };

  useEffect(() => {
    Promise.all([
      apiFetch<ProductItem[]>('/api/products/workshop-active'),
      apiFetch<DefectTypeItem[]>('/api/catalog/defect-types'),
      apiFetch<WorkshopUnitItem[]>('/api/catalog/workshops'),
    ])
      .then(([prods, defs, wss]) => {
        setProducts(prods);
        setDefectTypes(defs.filter((d) => d.is_active));
        setAllWorkshops(wss.filter((w) => w.is_active));
        setWorkshops(
          wss.filter(
            (w) => w.is_active && w.has_daily_report && w.default_form_code === 'BM.KTCN.04.03',
          ),
        );
      })
      .catch(console.error);
  }, [session.user.id]);

  const loadAggregation = async () => {
    const agg = await apiFetch<AggregationBucketItem[]>(buildAggregationUrl());
    setBuckets(agg);
  };

  const loadAll = async (_keepTicketId?: number) => {
    const [agg, tks, comps] = await Promise.all([
      apiFetch<AggregationBucketItem[]>(buildAggregationUrl()),
      apiFetch<DefectTicketItem[]>('/api/tech-meeting/tickets'),
      canUseComplaints
        ? apiFetch<CustomerComplaintItem[]>('/api/tech-meeting/complaints')
        : Promise.resolve([] as CustomerComplaintItem[]),
    ]);
    setBuckets(agg);
    setTickets(tks);
    setComplaints(comps);
    if (onTicketsSynced) {
      onTicketsSynced(tks);
    }
  };

  useEffect(() => {
    loadAll().catch(console.error);
  }, [session.user.id]);

  useEffect(() => {
    loadAggregation().catch(console.error);
  }, [dateFrom, dateTo, selectedProductId, selectedDefectTypeId, selectedWorkshopId]);

  const handleRefreshAggregation = async () => {
    setLoadingRefreshAgg(true);
    try {
      await loadAll();
    } finally {
      setLoadingRefreshAgg(false);
    }
  };

  const hasActiveFilters = Boolean(
    selectedMonth ||
      selectedWeek ||
      dateFrom ||
      dateTo ||
      selectedProductId ||
      selectedDefectTypeId ||
      selectedWorkshopId ||
      selectedKphFilter ||
      aggSearchQuery.trim(),
  );

  const resetFilters = () => {
    setSelectedMonth('');
    setSelectedWeek('');
    setDateFrom('');
    setDateTo('');
    setSelectedProductId('');
    setSelectedDefectTypeId('');
    setSelectedWorkshopId('');
    setSelectedKphFilter('');
    setAggSearchQuery('');
  };

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
      return;
    }
    setSortField(field);
    if (
      field === 'latest_date' ||
      field === 'total_affected_qty' ||
      field === 'total_scrap_qty'
    ) {
      setSortDir('desc');
    } else {
      setSortDir('asc');
    }
  };

  const sortedBuckets = useMemo(() => {
    const q = aggSearchQuery.trim().toLowerCase();
    const filtered = buckets.filter((b) => {
      if (selectedKphFilter === 'NONE' && b.ticket_id !== null) return false;
      if (selectedKphFilter === 'OPENED' && b.ticket_id === null) return false;

      if (!q) return true;
      return (
        b.product_code.toLowerCase().includes(q) ||
        b.product_name.toLowerCase().includes(q) ||
        b.customer_name.toLowerCase().includes(q) ||
        b.steel_grade.toLowerCase().includes(q) ||
        b.defect_name.toLowerCase().includes(q) ||
        b.workshops_seen.join(' ').toLowerCase().includes(q) ||
        (b.ticket_code || '').toLowerCase().includes(q)
      );
    });

    const arr = [...filtered];
    const mul = sortDir === 'asc' ? 1 : -1;
    arr.sort((a, b) => {
      let cmp = 0;
      switch (sortField) {
        case 'latest_date':
          cmp = (a.latest_date || '').localeCompare(b.latest_date || '');
          break;
        case 'product_name':
          cmp = a.product_name.localeCompare(b.product_name, 'vi', {
            sensitivity: 'base',
            numeric: true,
          });
          if (cmp === 0) {
            cmp = a.product_code.localeCompare(b.product_code, 'vi', { numeric: true });
          }
          break;
        case 'defect_name':
          cmp = a.defect_name.localeCompare(b.defect_name, 'vi', {
            sensitivity: 'base',
            numeric: true,
          });
          break;
        case 'workshops':
          cmp = a.workshops_seen
            .join(', ')
            .localeCompare(b.workshops_seen.join(', '), 'vi', {
              sensitivity: 'base',
              numeric: true,
            });
          break;
        case 'total_affected_qty':
          cmp = a.total_affected_qty - b.total_affected_qty;
          break;
        case 'total_scrap_qty':
          cmp = a.total_scrap_qty - b.total_scrap_qty;
          break;
      }
      if (cmp !== 0) return cmp * mul;

      const dateTie = (b.latest_date || '').localeCompare(a.latest_date || '');
      if (dateTie !== 0) return dateTie;
      if (b.alert_score !== a.alert_score) return b.alert_score - a.alert_score;
      if (b.latest_rate_pct !== a.latest_rate_pct) return b.latest_rate_pct - a.latest_rate_pct;
      return b.total_affected_qty - a.total_affected_qty;
    });
    return arr;
  }, [buckets, selectedKphFilter, aggSearchQuery, sortField, sortDir]);

  // Dashboard 5 thẻ thống kê cho Bảng tổng hợp lỗi (đồng bộ Sổ Hồ sơ KPH)
  const aggStats = useMemo(() => {
    let totalAffectedQty = 0;
    let totalScrapQty = 0;
    let scrapGroupCount = 0;
    let hotspotCount = 0;
    let openedTicketCount = 0;
    const productSet = new Set<number>();

    for (const b of sortedBuckets) {
      productSet.add(b.product_id);
      totalAffectedQty += b.total_affected_qty || 0;
      totalScrapQty += b.total_scrap_qty || 0;
      if (b.total_scrap_qty > 0) scrapGroupCount += 1;
      if (b.alerts.no_improvement_streak || b.alerts.is_new) hotspotCount += 1;
      if (b.ticket_id !== null) openedTicketCount += 1;
    }

    const totalGroups = sortedBuckets.length;
    const openedPct =
      totalGroups > 0 ? Math.round((openedTicketCount / totalGroups) * 100) : 0;

    return {
      totalGroups,
      uniqueProductCount: productSet.size,
      totalAffectedQty,
      totalScrapQty,
      scrapGroupCount,
      hotspotCount,
      openedTicketCount,
      unopenedCount: totalGroups - openedTicketCount,
      openedPct,
    };
  }, [sortedBuckets]);

  const renderSortIcon = (field: SortField) => {
    if (sortField !== field) {
      return <ArrowUpDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />;
    }
    return sortDir === 'asc' ? (
      <ArrowUp className="w-3.5 h-3.5 text-[#4F46E5] shrink-0" />
    ) : (
      <ArrowDown className="w-3.5 h-3.5 text-[#4F46E5] shrink-0" />
    );
  };

  // Mở / Tạo Hồ sơ KPH kế thừa từ Bảng tổng hợp lỗi -> chuyển sang Chi tiết Hồ sơ 6 Bước
  const handleOpenOrFocusTicket = async (productId: number, defectTypeId: number) => {
    try {
      const tk = await apiFetch<DefectTicketItem>('/api/tech-meeting/tickets', {
        method: 'POST',
        body: JSON.stringify({
          product_id: productId,
          symptom_defect_type_id: defectTypeId,
        }),
      });
      await loadAll(tk.id);
      setFocusedTicketId(tk.id);
      setViewMode('tickets');
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  // Mở / Tạo Hồ sơ KPH kế thừa từ Sổ Khiếu nại khách hàng -> chuyển sang Chi tiết Hồ sơ 6 Bước
  const handleOpenTicketFromComplaint = async (complaintId: number) => {
    try {
      const tk = await apiFetch<DefectTicketItem>(
        `/api/tech-meeting/complaints/${complaintId}/open-ticket`,
        {
          method: 'POST',
        },
      );
      await loadAll(tk.id);
      setFocusedTicketId(tk.id);
      setViewMode('tickets');
      toast.success(`Đã kế thừa thông tin khiếu nại sang Hồ sơ KPH ${tk.code}!`);
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  return (
    <div className="space-y-5">
      {/* Tiêu đề trang & Tab gạch chân */}
      <div className="space-y-4">
        <h1 className="text-[22px] leading-7 font-bold tracking-[-0.015em] text-[#101828]">
          KPH và HĐKP
        </h1>

        <div className="flex items-center gap-6 border-b border-[#EAECF0] overflow-x-auto no-scrollbar">
          {[
            { id: 'aggregation', label: `Bảng tổng hợp lỗi (${sortedBuckets.length})` },
            ...(canUseComplaints
              ? [{ id: 'complaints', label: `Khiếu nại khách hàng (${complaints.length})` }]
              : []),
            { id: 'tickets', label: `Hồ sơ KPH (${tickets.length})` },
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => setViewMode(t.id as typeof viewMode)}
              className={`pb-2.5 -mb-px border-b-2 text-[13.5px] whitespace-nowrap transition-colors ${
                viewMode === t.id
                  ? 'border-[#4F46E5] text-[#4F46E5] font-semibold'
                  : 'border-transparent text-[#667085] hover:text-[#101828] font-medium'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* VIEW 1: BẢNG TỔNG HỢP LỖI (Dashboard 5 thẻ + Bộ lọc + Bảng dữ liệu) */}
      {viewMode === 'aggregation' && (
        <div className="space-y-4">
          {/* DẢI 5 THẺ DASHBOARD TỔNG HỢP LỖI */}
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3">
            <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
              <div className="text-[11px] font-bold text-slate-600 flex items-center gap-1">
                <Layers className="w-3.5 h-3.5 text-[#4F46E5]" /> Nhóm lỗi phát sinh
              </div>
              <div className="text-2xl font-extrabold text-slate-900 mt-1 tabular-nums">
                {aggStats.totalGroups}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                Trên {aggStats.uniqueProductCount} mã sản phẩm có lỗi
              </div>
            </div>

            <div className="bg-blue-50/70 rounded-xl border border-blue-200 p-4 shadow-xs">
              <div className="text-[11px] font-bold text-blue-900 flex items-center gap-1">
                <ClipboardCheck className="w-3.5 h-3.5" /> Tổng SL bị lỗi
              </div>
              <div className="text-2xl font-extrabold text-blue-700 mt-1 tabular-nums">
                {aggStats.totalAffectedQty.toLocaleString('vi-VN')}{' '}
                <span className="text-xs font-semibold">SP</span>
              </div>
              <div className="text-[11px] text-blue-800/80 mt-0.5">
                Cộng dồn hàng sửa chữa &amp; hỏng
              </div>
            </div>

            <div className="bg-rose-50/70 rounded-xl border border-rose-200 p-4 shadow-xs">
              <div className="text-[11px] font-bold text-rose-900 flex items-center gap-1">
                <AlertOctagon className="w-3.5 h-3.5" /> Tổng SL bị hỏng
              </div>
              <div className="text-2xl font-extrabold text-rose-700 mt-1 tabular-nums">
                {aggStats.totalScrapQty.toLocaleString('vi-VN')}{' '}
                <span className="text-xs font-semibold">SP</span>
              </div>
              <div className="text-[11px] text-rose-800/80 mt-0.5">
                {aggStats.scrapGroupCount} nhóm lỗi phát sinh phế phẩm
              </div>
            </div>

            <div className="bg-amber-50/70 rounded-xl border border-amber-200 p-4 shadow-xs">
              <div className="text-[11px] font-bold text-amber-900 flex items-center gap-1">
                <AlertTriangle className="w-3.5 h-3.5" /> Điểm nóng cảnh báo
              </div>
              <div className="text-2xl font-extrabold text-amber-700 mt-1 tabular-nums">
                {aggStats.hotspotCount}
              </div>
              <div className="text-[11px] text-amber-900/80 mt-0.5">
                Chưa cải thiện hoặc mới phát sinh
              </div>
            </div>

            <div className="bg-emerald-50/70 rounded-xl border border-emerald-200 p-4 shadow-xs col-span-2 lg:col-span-1">
              <div className="text-[11px] font-bold text-emerald-800 flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" /> Đã lập Hồ sơ KPH
              </div>
              <div className="text-2xl font-extrabold text-emerald-700 mt-1 tabular-nums">
                {aggStats.openedTicketCount}{' '}
                <span className="text-xs font-semibold">({aggStats.openedPct}%)</span>
              </div>
              <div className="text-[11px] text-emerald-800/80 mt-0.5">
                Còn {aggStats.unopenedCount} nhóm lỗi chưa mở KPH
              </div>
            </div>
          </div>

          {/* KHUNG BỘ LỌC + TÙY CHỈNH CỘT + BẢNG TỔNG HỢP LỖI */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-visible">
            <div className="p-4 border-b border-slate-200 flex flex-wrap items-end justify-between gap-3">
              <div className="flex flex-wrap items-end gap-2.5">
                <QuickDatePresetBar
                  dateFrom={dateFrom}
                  dateTo={dateTo}
                  onSelectRange={(from, to, preset) => {
                    if (preset === 'THIS_MONTH' && from) {
                      setSelectedMonth(from.slice(0, 7));
                    } else {
                      setSelectedMonth('');
                    }
                    setSelectedWeek('');
                    setDateFrom(from);
                    setDateTo(to);
                  }}
                />

                <div className="w-full sm:w-auto">
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Tháng
                  </label>
                  <input
                    type="month"
                    aria-label="Lọc theo tháng"
                    value={selectedMonth}
                    onChange={(e) => handleMonthChange(e.target.value)}
                    className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white text-slate-900 w-full sm:w-auto"
                  />
                </div>

                <div className="w-full sm:w-auto">
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Tuần trong tháng
                  </label>
                  <select
                    aria-label="Lọc theo tuần"
                    value={selectedWeek}
                    onChange={(e) => handleWeekChange(e.target.value)}
                    className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white text-slate-900 w-full sm:w-auto"
                  >
                    <option value="">Cả tháng / Tất cả</option>
                    {weekOptions.map((w) => (
                      <option key={w.value} value={w.value}>
                        {w.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="w-full sm:w-auto">
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Từ ngày
                  </label>
                  <input
                    type="date"
                    value={dateFrom}
                    onChange={(e) => handleManualDateFrom(e.target.value)}
                    className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white text-slate-900 w-full sm:w-auto"
                  />
                </div>

                <div className="w-full sm:w-auto">
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Đến ngày
                  </label>
                  <input
                    type="date"
                    value={dateTo}
                    onChange={(e) => handleManualDateTo(e.target.value)}
                    className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white text-slate-900 w-full sm:w-auto"
                  />
                </div>

                <div className="w-full sm:w-auto">
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Sản phẩm
                  </label>
                  <select
                    aria-label="Lọc theo sản phẩm"
                    value={selectedProductId}
                    onChange={(e) => setSelectedProductId(e.target.value)}
                    className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white text-slate-900 w-full sm:w-auto sm:max-w-[200px]"
                  >
                    <option value="">Tất cả sản phẩm</option>
                    {products.map((p) => (
                      <option key={p.id} value={String(p.id)}>
                        {p.code} — {p.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="w-full sm:w-auto">
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Loại lỗi
                  </label>
                  <select
                    aria-label="Lọc theo loại lỗi"
                    value={selectedDefectTypeId}
                    onChange={(e) => setSelectedDefectTypeId(e.target.value)}
                    className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white text-slate-900 w-full sm:w-auto sm:max-w-[180px]"
                  >
                    <option value="">Tất cả loại lỗi</option>
                    {defectTypes.map((d) => (
                      <option key={d.id} value={String(d.id)}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="w-full sm:w-auto">
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Phân xưởng
                  </label>
                  <select
                    aria-label="Lọc theo phân xưởng"
                    value={selectedWorkshopId}
                    onChange={(e) => setSelectedWorkshopId(e.target.value)}
                    className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white text-slate-900 w-full sm:w-auto"
                  >
                    <option value="">Tất cả phân xưởng</option>
                    {workshops.map((w) => (
                      <option key={w.id} value={String(w.id)}>
                        {w.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="w-full sm:w-auto">
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Hồ sơ KPH
                  </label>
                  <select
                    aria-label="Lọc theo trạng thái mở KPH"
                    value={selectedKphFilter}
                    onChange={(e) => setSelectedKphFilter(e.target.value)}
                    className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white text-slate-900 w-full sm:w-auto"
                  >
                    <option value="">Tất cả</option>
                    <option value="NONE">Chưa mở KPH</option>
                    <option value="OPENED">Đã mở KPH</option>
                  </select>
                </div>

                <div className="w-full sm:w-auto">
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Tìm kiếm nhanh
                  </label>
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={aggSearchQuery}
                      onChange={(e) => setAggSearchQuery(e.target.value)}
                      placeholder="Mã SP, tên SP, khách, lỗi..."
                      className="border border-slate-300 rounded-lg pl-8 pr-3 py-1.5 text-xs w-full sm:w-52 bg-white focus:outline-none focus:border-[#4F46E5]"
                    />
                  </div>
                </div>

                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="text-xs text-slate-500 hover:text-slate-900 px-2 py-1.5 underline"
                  >
                    Xóa lọc
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleRefreshAggregation}
                  className="border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 text-slate-500 ${
                      loadingRefreshAgg ? 'animate-spin' : ''
                    }`}
                  />
                  Làm mới
                </button>

                <div className="relative" ref={aggColMenuRef}>
                  <button
                    type="button"
                    onClick={() => setAggColMenuOpen((v) => !v)}
                    className="border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 shadow-2xs"
                  >
                    <Columns3 className="w-3.5 h-3.5 text-[#4F46E5]" />
                    <span>
                      Trường dữ liệu ({visibleAggCols.size}/{AGG_COLUMNS.length})
                    </span>
                  </button>

                  {aggColMenuOpen && (
                    <div className="absolute right-0 mt-1.5 w-64 bg-white rounded-xl border border-slate-200 shadow-xl p-3 z-40 space-y-2">
                      <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                        <span className="text-xs font-bold text-slate-900">
                          Thêm / Bớt cột hiển thị
                        </span>
                        <div className="flex items-center gap-2 text-[11px]">
                          <button
                            type="button"
                            onClick={() =>
                              persistAggCols(new Set(AGG_COLUMNS.map((c) => c.key)))
                            }
                            className="vico-hit text-[#4F46E5] hover:underline font-semibold"
                          >
                            Hiện hết
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              persistAggCols(
                                new Set(
                                  AGG_COLUMNS.filter((c) => c.defaultVisible).map((c) => c.key),
                                ),
                              )
                            }
                            className="text-slate-500 hover:text-slate-900 inline-flex items-center gap-0.5"
                          >
                            <RotateCcw className="w-3 h-3" />
                            Mặc định
                          </button>
                        </div>
                      </div>

                      <div className="max-h-64 overflow-y-auto space-y-1 pr-1">
                        {AGG_COLUMNS.map((col) => (
                          <label
                            key={col.key}
                            className="flex items-center gap-2 px-2 py-1 rounded hover:bg-slate-50 cursor-pointer text-xs text-slate-800"
                          >
                            <input
                              type="checkbox"
                              checked={visibleAggCols.has(col.key)}
                              onChange={() => toggleAggCol(col.key)}
                              className="rounded border-slate-300 text-[#4F46E5]"
                            />
                            <span>{col.label}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {isMobile ? (
              <div className="p-3 space-y-3">
                {sortedBuckets.length === 0 ? (
                  <div className="py-10 text-center text-xs text-slate-400">
                    Không có dữ liệu lỗi nào khớp với bộ lọc hiện tại.
                  </div>
                ) : (
                  sortedBuckets.map((b, i) => {
                    const uniqueDates = Array.from(
                      new Set(b.daily_series.map((s) => s.date)),
                    );
                    const workshopsStr = b.workshops_seen.join(', ');
                    return (
                      <article
                        key={`${b.product_id}-${b.defect_type_id}`}
                        className="rounded-xl border p-3.5 space-y-2.5 text-xs"
                        style={{
                          backgroundColor: 'var(--vico-bg-surface)',
                          borderColor: 'var(--vico-border)',
                        }}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="px-1.5 py-0.5 rounded bg-slate-100 font-mono text-[11px] font-bold text-slate-600 tabular-nums">
                              #{i + 1}
                            </span>
                            {canViewDossier && onJumpToProductDossier ? (
                              <button
                                type="button"
                                onClick={() => onJumpToProductDossier(b.product_id)}
                                className="vico-hit font-mono font-bold text-[#4F46E5] hover:underline whitespace-nowrap"
                              >
                                {b.product_code}
                              </button>
                            ) : (
                              <span className="font-mono font-bold text-[#4F46E5] whitespace-nowrap">
                                {b.product_code}
                              </span>
                            )}
                            {b.steel_grade && (
                              <span className="text-[11px] text-slate-600 whitespace-normal break-words">
                                · {b.steel_grade}
                              </span>
                            )}
                          </div>
                          <span className="font-mono font-bold text-rose-700 whitespace-nowrap tabular-nums">
                            {b.latest_rate_pct}%
                          </span>
                        </div>

                        <div className="space-y-1">
                          <div className="font-semibold text-slate-900 whitespace-normal break-words leading-snug">
                            {b.product_name}
                          </div>
                          {b.customer_name && (
                            <div className="text-[11.5px] text-slate-600 whitespace-normal break-words leading-snug">
                              KH: <strong className="text-slate-800">{b.customer_name}</strong>
                            </div>
                          )}
                        </div>

                        <div className="rounded-lg bg-rose-50/70 border border-rose-200/80 px-2.5 py-2 space-y-1">
                          <div className="font-semibold text-rose-800 whitespace-normal break-words leading-snug">
                            Lỗi: {b.defect_name}
                          </div>
                          <div className="text-[11.5px] text-slate-700 whitespace-normal break-words leading-snug">
                            Phân xưởng: <span className="font-medium">{workshopsStr}</span>
                          </div>
                        </div>

                        <div className="grid grid-cols-3 gap-2 rounded-lg bg-slate-50 border border-slate-200 p-2 text-[11.5px] tabular-nums">
                          <div>
                            <div className="text-[10.5px] text-slate-500">Ngày BC</div>
                            <div className="font-mono font-semibold text-slate-800 whitespace-nowrap">
                              {formatIsoDateVn(b.latest_date)}
                            </div>
                          </div>
                          <div>
                            <div className="text-[10.5px] text-slate-500">Tổng bị lỗi</div>
                            <div className="font-mono font-bold text-slate-900 whitespace-nowrap">
                              {b.total_affected_qty} SP
                            </div>
                          </div>
                          <div>
                            <div className="text-[10.5px] text-slate-500">Tổng bị hỏng</div>
                            <div
                              className={`font-mono font-bold whitespace-nowrap ${
                                b.total_scrap_qty > 0 ? 'text-rose-700' : 'text-slate-400'
                              }`}
                            >
                              {b.total_scrap_qty} SP
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          {b.alerts.no_improvement_streak && (
                            <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 font-semibold text-[10.5px] whitespace-nowrap">
                              Chưa cải thiện
                            </span>
                          )}
                          {b.alerts.is_new && (
                            <span className="px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 font-semibold text-[10.5px] whitespace-nowrap">
                              Mới phát sinh
                            </span>
                          )}
                          {b.ticket_code ? (
                            <button
                              type="button"
                              onClick={() => {
                                if (b.ticket_id) {
                                  setFocusedTicketId(b.ticket_id);
                                  setViewMode('tickets');
                                }
                              }}
                              className="vico-hit px-2 py-0.5 rounded-full bg-indigo-50 text-[#4F46E5] font-mono font-bold text-[10.5px] hover:underline whitespace-nowrap"
                            >
                              {b.ticket_code}{' '}
                              {b.latest_version_no ? `(v${b.latest_version_no})` : ''}
                            </button>
                          ) : (
                            <span className="text-[11px] text-slate-500">Chưa mở KPH</span>
                          )}
                          {uniqueDates.length > 1 && (
                            <span className="text-[11px] text-slate-500 whitespace-nowrap">
                              · {uniqueDates.length} ngày BC
                            </span>
                          )}
                        </div>

                        <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center gap-2">
                          {canManage && (
                            <button
                              type="button"
                              onClick={() =>
                                handleOpenOrFocusTicket(b.product_id, b.defect_type_id)
                              }
                              className={`min-h-[44px] flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold ${
                                b.ticket_id ? 'vico-btn-tonal' : 'vico-btn-primary'
                              }`}
                            >
                              <PlusCircle className="w-4 h-4" />
                              {b.ticket_id ? 'Mở Hồ sơ KPH' : 'Lập Hồ sơ KPH'}
                            </button>
                          )}
                          {canViewDossier && onJumpToProductDossier && (
                            <button
                              type="button"
                              onClick={() => onJumpToProductDossier(b.product_id)}
                              className="vico-btn-secondary min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold"
                            >
                              <FolderSearch className="w-4 h-4" />
                              Hồ sơ SP
                            </button>
                          )}
                        </div>
                      </article>
                    );
                  })
                )}
              </div>
            ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-100/90 text-slate-700 border-b border-slate-200 text-left">
                    {visibleAggCols.has('stt') && (
                      <th className="py-2.5 px-3 text-center w-12 font-bold whitespace-nowrap">
                        STT
                      </th>
                    )}
                    {visibleAggCols.has('product_code') && (
                      <th className="py-2.5 px-3 font-bold whitespace-nowrap">Mã SP</th>
                    )}
                    {visibleAggCols.has('product') && (
                      <th className="py-2.5 px-3 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => handleSort('product_name')}
                          className="inline-flex items-center gap-1 font-bold hover:text-[#4F46E5] transition-colors whitespace-nowrap"
                        >
                          <span>Tên sản phẩm</span>
                          {renderSortIcon('product_name')}
                        </button>
                      </th>
                    )}
                    {visibleAggCols.has('customer') && (
                      <th className="py-2.5 px-3 font-bold whitespace-nowrap">Khách hàng</th>
                    )}
                    {visibleAggCols.has('steel_grade') && (
                      <th className="py-2.5 px-3 font-bold whitespace-nowrap">Mác thép</th>
                    )}
                    {visibleAggCols.has('defect') && (
                      <th className="py-2.5 px-3 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => handleSort('defect_name')}
                          className="inline-flex items-center gap-1 font-bold hover:text-[#4F46E5] transition-colors whitespace-nowrap"
                        >
                          <span>Loại lỗi ghi nhận</span>
                          {renderSortIcon('defect_name')}
                        </button>
                      </th>
                    )}
                    {visibleAggCols.has('workshops') && (
                      <th className="py-2.5 px-3 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => handleSort('workshops')}
                          className="inline-flex items-center gap-1 font-bold hover:text-[#4F46E5] transition-colors whitespace-nowrap"
                        >
                          <span>Phân xưởng phát hiện</span>
                          {renderSortIcon('workshops')}
                        </button>
                      </th>
                    )}
                    {visibleAggCols.has('latest_date') && (
                      <th className="py-2.5 px-3 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => handleSort('latest_date')}
                          className="inline-flex items-center gap-1 font-bold hover:text-[#4F46E5] transition-colors whitespace-nowrap"
                        >
                          <span>Ngày báo cáo</span>
                          {renderSortIcon('latest_date')}
                        </button>
                      </th>
                    )}
                    {visibleAggCols.has('latest_rate') && (
                      <th className="py-2.5 px-3 text-right whitespace-nowrap font-bold">
                        % Mới nhất
                      </th>
                    )}
                    {visibleAggCols.has('affected_qty') && (
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => handleSort('total_affected_qty')}
                          className="inline-flex items-center justify-end gap-1 font-bold hover:text-[#4F46E5] transition-colors whitespace-nowrap"
                        >
                          <span>Tổng bị lỗi</span>
                          {renderSortIcon('total_affected_qty')}
                        </button>
                      </th>
                    )}
                    {visibleAggCols.has('scrap_qty') && (
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => handleSort('total_scrap_qty')}
                          className="inline-flex items-center justify-end gap-1 font-bold hover:text-[#4F46E5] transition-colors whitespace-nowrap"
                        >
                          <span>Tổng bị hỏng</span>
                          {renderSortIcon('total_scrap_qty')}
                        </button>
                      </th>
                    )}
                    {visibleAggCols.has('alerts') && (
                      <th className="py-2.5 px-3 font-bold whitespace-nowrap">
                        Cờ Cảnh báo tự động
                      </th>
                    )}
                    {visibleAggCols.has('kph_ticket') && (
                      <th className="py-2.5 px-3 font-bold whitespace-nowrap">Hồ sơ KPH</th>
                    )}
                    <th className="py-2.5 px-3 text-right font-bold whitespace-nowrap sticky right-0 z-20 bg-slate-100 dark:bg-[#1E2430] border-l border-slate-200/80 shadow-[-4px_0_8px_-4px_rgba(15,23,42,0.08)]">
                      Thao tác
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sortedBuckets.map((b, i) => {
                    const uniqueDates = Array.from(
                      new Set(b.daily_series.map((s) => s.date)),
                    );
                    const workshopsStr = b.workshops_seen.join(', ');
                    const dateRangeHint =
                      uniqueDates.length > 1
                        ? `Từ ${formatIsoDateVn(uniqueDates[0])} đến ${formatIsoDateVn(b.latest_date)} (${uniqueDates.length} ngày)`
                        : formatIsoDateVn(b.latest_date);
                    return (
                      <tr
                        key={`${b.product_id}-${b.defect_type_id}`}
                        className="hover:bg-slate-50/80 transition"
                      >
                        {visibleAggCols.has('stt') && (
                          <td className="py-2.5 px-3 text-center font-semibold text-slate-500 tabular-nums whitespace-nowrap">
                            {i + 1}
                          </td>
                        )}
                        {visibleAggCols.has('product_code') && (
                          <td className="py-2.5 px-3 font-mono font-bold text-[#4F46E5] whitespace-nowrap">
                            {canViewDossier && onJumpToProductDossier ? (
                              <button
                                type="button"
                                onClick={() => onJumpToProductDossier(b.product_id)}
                                className="vico-hit hover:underline font-mono font-bold"
                                title="Mở Hồ sơ Kỹ thuật sản phẩm"
                              >
                                {b.product_code}
                              </button>
                            ) : (
                              b.product_code
                            )}
                          </td>
                        )}
                        {visibleAggCols.has('product') && (
                          <td
                            className="py-2.5 px-3 font-semibold text-slate-900 min-w-[160px] max-w-[240px] whitespace-normal break-words leading-snug"
                            title={b.product_name}
                          >
                            {b.product_name}
                          </td>
                        )}
                        {visibleAggCols.has('customer') && (
                          <td
                            className="py-2.5 px-3 text-slate-700 min-w-[140px] max-w-[200px] whitespace-normal break-words leading-snug"
                            title={b.customer_name}
                          >
                            {b.customer_name || '—'}
                          </td>
                        )}
                        {visibleAggCols.has('steel_grade') && (
                          <td
                            className="py-2.5 px-3 text-slate-600 min-w-[120px] max-w-[180px] whitespace-normal break-words leading-snug"
                            title={b.steel_grade}
                          >
                            {b.steel_grade || '—'}
                          </td>
                        )}
                        {visibleAggCols.has('defect') && (
                          <td
                            className="py-2.5 px-3 font-semibold text-rose-800 min-w-[160px] max-w-[240px] whitespace-normal break-words leading-snug"
                            title={b.defect_name}
                          >
                            {b.defect_name}
                          </td>
                        )}
                        {visibleAggCols.has('workshops') && (
                          <td
                            className="py-2.5 px-3 text-slate-600 min-w-[150px] max-w-[240px] whitespace-normal break-words leading-snug"
                            title={workshopsStr}
                          >
                            {workshopsStr}
                          </td>
                        )}
                        {visibleAggCols.has('latest_date') && (
                          <td
                            className="py-2.5 px-3 whitespace-nowrap"
                            title={dateRangeHint}
                          >
                            <span className="font-mono font-semibold text-slate-800">
                              {formatIsoDateVn(b.latest_date)}
                            </span>
                            {uniqueDates.length > 1 && (
                              <span className="ml-1 text-[11px] text-slate-400">
                                ({uniqueDates.length} ngày)
                              </span>
                            )}
                          </td>
                        )}
                        {visibleAggCols.has('latest_rate') && (
                          <td className="py-2.5 px-3 text-right font-mono font-bold text-rose-700 whitespace-nowrap tabular-nums">
                            {b.latest_rate_pct}%
                          </td>
                        )}
                        {visibleAggCols.has('affected_qty') && (
                          <td className="py-2.5 px-3 text-right font-mono font-semibold text-slate-900 whitespace-nowrap tabular-nums">
                            {b.total_affected_qty} SP
                          </td>
                        )}
                        {visibleAggCols.has('scrap_qty') && (
                          <td className="py-2.5 px-3 text-right font-mono whitespace-nowrap tabular-nums">
                            {b.total_scrap_qty > 0 ? (
                              <span className="font-bold text-rose-700">
                                {b.total_scrap_qty} SP
                              </span>
                            ) : (
                              <span className="text-slate-400">0 SP</span>
                            )}
                          </td>
                        )}
                        {visibleAggCols.has('alerts') && (
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <div className="inline-flex items-center gap-1 whitespace-nowrap">
                              {b.alerts.no_improvement_streak && (
                                <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 font-semibold text-[10.5px] whitespace-nowrap">
                                  Chưa cải thiện
                                </span>
                              )}
                              {b.alerts.is_new && (
                                <span className="px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 font-semibold text-[10.5px] whitespace-nowrap">
                                  Mới phát sinh
                                </span>
                              )}
                              {!b.alerts.no_improvement_streak && !b.alerts.is_new && (
                                <span className="text-slate-400">—</span>
                              )}
                            </div>
                          </td>
                        )}
                        {visibleAggCols.has('kph_ticket') && (
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            {b.ticket_code ? (
                              <button
                                type="button"
                                onClick={() => {
                                  if (b.ticket_id) {
                                    setFocusedTicketId(b.ticket_id);
                                    setViewMode('tickets');
                                  }
                                }}
                                className="vico-hit font-mono font-bold text-[#4F46E5] hover:underline whitespace-nowrap"
                              >
                                {b.ticket_code}{' '}
                                {b.latest_version_no ? `(v${b.latest_version_no})` : ''}
                              </button>
                            ) : (
                              <span className="text-slate-400">Chưa mở</span>
                            )}
                          </td>
                        )}
                        <td className="py-2 px-3 text-right whitespace-nowrap sticky right-0 z-10 bg-white dark:bg-[#161B26] border-l border-slate-200/80 shadow-[-4px_0_8px_-4px_rgba(15,23,42,0.08)]">
                          <div className="inline-flex items-center gap-1.5">
                            {canManage && (
                              <button
                                type="button"
                                onClick={() =>
                                  handleOpenOrFocusTicket(b.product_id, b.defect_type_id)
                                }
                                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold ${
                                  b.ticket_id ? 'vico-btn-tonal' : 'vico-btn-primary'
                                }`}
                              >
                                <PlusCircle className="w-3.5 h-3.5" />
                                {b.ticket_id ? 'Mở Hồ sơ KPH' : 'Lập Hồ sơ KPH'}
                              </button>
                            )}
                            {canViewDossier && onJumpToProductDossier && (
                              <button
                                type="button"
                                onClick={() => onJumpToProductDossier(b.product_id)}
                                className="vico-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold"
                              >
                                <FolderSearch className="w-3.5 h-3.5" />
                                Hồ sơ SP
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {sortedBuckets.length === 0 && (
                    <tr>
                      <td
                        colSpan={visibleAggCols.size + 1}
                        className="py-10 text-center text-slate-400"
                      >
                        Không có dữ liệu lỗi nào khớp với bộ lọc hiện tại.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            )}
          </div>
        </div>
      )}

      {/* VIEW 2: SỔ KHIẾU NẠI KHÁCH HÀNG (Chỉ hiển thị khi có quyền tech_meeting.manage) */}
      {viewMode === 'complaints' && canUseComplaints && (
        <CustomerComplaintsTab
          complaints={complaints}
          tickets={tickets}
          products={products}
          defectTypes={defectTypes}
          canManage={canManage}
          onRefresh={() => loadAll()}
          onOpenTicketFromComplaint={handleOpenTicketFromComplaint}
          onFocusExistingTicket={(ticketId) => {
            setFocusedTicketId(ticketId);
            setViewMode('tickets');
          }}
          onSetToast={(msg) => toast.success(msg)}
        />
      )}

      {/* VIEW 3: HỒ SƠ KPH & CHI TIẾT HỒ SƠ 6 BƯỚC */}
      {viewMode === 'tickets' && (
        <KphBookAndDetailView
          session={session}
          tickets={tickets}
          buckets={buckets}
          complaints={complaints}
          products={products}
          defectTypes={defectTypes}
          allWorkshops={allWorkshops}
          meetingDate={todayDate}
          focusedTicketId={focusedTicketId}
          onClearFocusedTicket={() => setFocusedTicketId(null)}
          onReloadAll={loadAll}
          onJumpToProductDossier={onJumpToProductDossier}
          onSetToast={(msg) => toast.success(msg)}
        />
      )}
    </div>
  );
};
