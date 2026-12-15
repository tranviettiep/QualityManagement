import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertOctagon,
  CheckCircle2,
  Clock,
  Columns3,
  FilePlus2,
  FolderOpen,
  Layers,
  MessageSquareWarning,
  Pencil,
  PlusCircle,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch } from '../api';
import {
  CustomerComplaintItem,
  DefectTicketItem,
  DefectTypeItem,
  ProductItem,
} from '../types';
import { computeKphActiveStep, formatKph6StepLabel } from './KphBookAndDetailView';
import { QuickDatePresetBar } from './QuickDatePresetBar';
import { useToast } from './ui/ToastProvider';
import { ConfirmReasonModal } from './ui/ConfirmReasonModal';
import { formatDateVn } from '../utils/formatters';

interface ColumnDef {
  key: string;
  label: string;
  defaultVisible: boolean;
}

const COMPLAINT_COLUMNS: ColumnDef[] = [
  { key: 'code', label: 'Mã KN', defaultVisible: true },
  { key: 'received_date', label: 'Ngày tiếp nhận', defaultVisible: true },
  { key: 'product_code', label: 'Mã SP', defaultVisible: true },
  { key: 'product_customer', label: 'Tên sản phẩm', defaultVisible: true },
  { key: 'customer', label: 'Khách hàng', defaultVisible: true },
  { key: 'defect', label: 'Loại lỗi', defaultVisible: true },
  { key: 'complaint_qty', label: 'SL khiếu nại', defaultVisible: true },
  { key: 'feedback_content', label: 'Nội dung phản ánh', defaultVisible: true },
  { key: 'kph_status', label: 'Hồ sơ KPH & Tiến độ', defaultVisible: true },
];

const COMPLAINT_COL_STORAGE_KEY = 'vico_qms_complaints_cols_v2';

function loadSavedComplaintColumns(): Set<string> {
  try {
    const raw = localStorage.getItem(COMPLAINT_COL_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as string[];
      if (Array.isArray(parsed) && parsed.length >= 2) {
        return new Set(parsed);
      }
    }
  } catch {
    // ignore storage errors
  }
  return new Set(COMPLAINT_COLUMNS.filter((c) => c.defaultVisible).map((c) => c.key));
}

function formatIsoDateVn(iso: string | null): string {
  if (!iso) return '—';
  const parts = iso.slice(0, 10).split('-');
  if (parts.length !== 3) return iso;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

interface Props {
  complaints: CustomerComplaintItem[];
  tickets: DefectTicketItem[];
  products: ProductItem[];
  defectTypes: DefectTypeItem[];
  canManage: boolean;
  onRefresh: () => Promise<void>;
  onOpenTicketFromComplaint: (complaintId: number) => Promise<void>;
  onFocusExistingTicket: (ticketId: number) => void;
  onSetToast: (msg: string) => void;
}

export const CustomerComplaintsTab: React.FC<Props> = ({
  complaints,
  tickets,
  products,
  defectTypes,
  canManage,
  onRefresh,
  onOpenTicketFromComplaint,
  onFocusExistingTicket,
  onSetToast,
}) => {
  const { toast } = useToast();
  const [deletingComplaint, setDeletingComplaint] =
    useState<CustomerComplaintItem | null>(null);
  const [deletingLoading, setDeletingLoading] = useState(false);

  // Bộ lọc Sổ Khiếu nại khách hàng (tương tự Sổ Hồ sơ KPH)
  const [filterCustomerName, setFilterCustomerName] = useState('');
  const [filterProductId, setFilterProductId] = useState('');
  const [filterDefectId, setFilterDefectId] = useState('');
  const [filterKphState, setFilterKphState] = useState('');
  const [filterDateFrom, setFilterDateFrom] = useState('');
  const [filterDateTo, setFilterDateTo] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [loadingRefresh, setLoadingRefresh] = useState(false);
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

  // Tùy chỉnh cột hiển thị
  const [visibleCols, setVisibleCols] = useState<Set<string>>(() =>
    loadSavedComplaintColumns(),
  );
  const [colMenuOpen, setColMenuOpen] = useState(false);
  const colMenuRef = useRef<HTMLDivElement | null>(null);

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
      localStorage.setItem(COMPLAINT_COL_STORAGE_KEY, JSON.stringify(Array.from(nextSet)));
    } catch {
      // ignore storage quota errors
    }
  };

  const toggleColumn = (key: string) => {
    const next = new Set(visibleCols);
    if (next.has(key)) {
      if (next.size <= 2) return;
      next.delete(key);
    } else {
      next.add(key);
    }
    persistVisibleCols(next);
  };

  // Biểu mẫu Thêm / Sửa Khiếu nại khách hàng
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [receivedDate, setReceivedDate] = useState<string>(
    new Date().toISOString().slice(0, 10),
  );
  const [productId, setProductId] = useState<string>('');
  const [defectTypeId, setDefectTypeId] = useState<string>('');
  const [complaintQty, setComplaintQty] = useState<string>('');
  const [feedbackContent, setFeedbackContent] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);

  const ticketById = useMemo(() => {
    const map = new Map<number, DefectTicketItem>();
    for (const t of tickets) {
      map.set(t.id, t);
    }
    return map;
  }, [tickets]);

  const customerOptions = useMemo(() => {
    const names = new Set<string>();
    for (const p of products) {
      if (p.customer?.name) names.add(p.customer.name);
    }
    for (const c of complaints) {
      if (c.product.customer?.name) names.add(c.product.customer.name);
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b, 'vi'));
  }, [products, complaints]);

  const selectedProduct = useMemo(
    () => products.find((p) => String(p.id) === productId) || null,
    [products, productId],
  );

  const hasFilters = Boolean(
    filterCustomerName ||
      filterProductId ||
      filterDefectId ||
      filterKphState ||
      filterDateFrom ||
      filterDateTo ||
      searchQuery.trim(),
  );

  const filteredComplaints = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return complaints.filter((c) => {
      const custName = c.product.customer?.name || '';
      if (filterCustomerName && custName !== filterCustomerName) return false;
      if (filterProductId && String(c.product_id) !== filterProductId) return false;
      if (filterDefectId && String(c.defect_type_id) !== filterDefectId) return false;
      if (filterDateFrom && c.received_date < filterDateFrom) return false;
      if (filterDateTo && c.received_date > filterDateTo) return false;

      if (filterKphState) {
        const linkedTicket = c.ticket_id ? ticketById.get(c.ticket_id) : undefined;
        const isClosed = linkedTicket
          ? computeKphActiveStep(linkedTicket) > 6
          : c.ticket_status === 'CLOSED_EFFECTIVE';
        if (filterKphState === 'NONE' && c.ticket_id !== null) return false;
        if (filterKphState === 'OPEN' && (c.ticket_id === null || isClosed)) return false;
        if (filterKphState === 'CLOSED' && (c.ticket_id === null || !isClosed)) return false;
      }

      if (!q) return true;
      return (
        c.code.toLowerCase().includes(q) ||
        c.product.code.toLowerCase().includes(q) ||
        c.product.name.toLowerCase().includes(q) ||
        custName.toLowerCase().includes(q) ||
        c.defect_type.name.toLowerCase().includes(q) ||
        c.feedback_content.toLowerCase().includes(q) ||
        (c.ticket_code || '').toLowerCase().includes(q)
      );
    });
  }, [
    complaints,
    filterCustomerName,
    filterProductId,
    filterDefectId,
    filterKphState,
    filterDateFrom,
    filterDateTo,
    searchQuery,
    ticketById,
  ]);

  // Dashboard 5 thẻ thống kê phía trên (đồng bộ Sổ Hồ sơ KPH)
  const stats = useMemo(() => {
    let totalQty = 0;
    let noTicketCount = 0;
    let inProgressCount = 0;
    let closedCount = 0;
    const customerSet = new Set<string>();
    const productSet = new Set<number>();

    for (const c of filteredComplaints) {
      totalQty += c.complaint_qty || 0;
      productSet.add(c.product_id);
      if (c.product.customer?.name) {
        customerSet.add(c.product.customer.name);
      }

      if (!c.ticket_id) {
        noTicketCount += 1;
      } else {
        const linkedTicket = ticketById.get(c.ticket_id);
        const isClosed = linkedTicket
          ? computeKphActiveStep(linkedTicket) > 6
          : c.ticket_status === 'CLOSED_EFFECTIVE';
        if (isClosed) closedCount += 1;
        else inProgressCount += 1;
      }
    }

    const closedPct =
      filteredComplaints.length > 0
        ? Math.round((closedCount / filteredComplaints.length) * 100)
        : 0;

    return {
      totalCount: filteredComplaints.length,
      totalQty,
      uniqueCustomerCount: customerSet.size,
      uniqueProductCount: productSet.size,
      noTicketCount,
      inProgressCount,
      closedCount,
      closedPct,
    };
  }, [filteredComplaints, ticketById]);

  const handleRefresh = async () => {
    setLoadingRefresh(true);
    try {
      await onRefresh();
    } finally {
      setLoadingRefresh(false);
    }
  };

  const openCreateForm = () => {
    setEditingId(null);
    setReceivedDate(new Date().toISOString().slice(0, 10));
    setProductId('');
    setDefectTypeId('');
    setComplaintQty('');
    setFeedbackContent('');
    setShowForm(true);
  };

  const openEditForm = (c: CustomerComplaintItem) => {
    setEditingId(c.id);
    setReceivedDate(c.received_date);
    setProductId(String(c.product_id));
    setDefectTypeId(String(c.defect_type_id));
    setComplaintQty(c.complaint_qty !== null ? String(c.complaint_qty) : '');
    setFeedbackContent(c.feedback_content || '');
    setShowForm(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!productId || !defectTypeId || !feedbackContent.trim()) return;
    setSubmitting(true);
    try {
      const payload = {
        received_date: receivedDate,
        product_id: Number(productId),
        defect_type_id: Number(defectTypeId),
        complaint_qty: complaintQty !== '' ? Number(complaintQty) : null,
        feedback_content: feedbackContent.trim(),
      };
      if (editingId !== null) {
        const updated = await apiFetch<CustomerComplaintItem>(
          `/api/tech-meeting/complaints/${editingId}`,
          {
            method: 'PUT',
            body: JSON.stringify(payload),
          },
        );
        onSetToast(`Đã cập nhật phiếu khiếu nại ${updated.code}!`);
      } else {
        const created = await apiFetch<CustomerComplaintItem>(
          '/api/tech-meeting/complaints',
          {
            method: 'POST',
            body: JSON.stringify(payload),
          },
        );
        onSetToast(`Đã ghi nhận phiếu khiếu nại khách hàng ${created.code}!`);
      }
      setShowForm(false);
      setEditingId(null);
      await onRefresh();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletingComplaint) return;
    setDeletingLoading(true);
    try {
      await apiFetch(`/api/tech-meeting/complaints/${deletingComplaint.id}`, {
        method: 'DELETE',
      });
      onSetToast(`Đã xóa phiếu khiếu nại ${deletingComplaint.code}.`);
      setDeletingComplaint(null);
      await onRefresh();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setDeletingLoading(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* BIỂU MẪU THÊM / CẬP NHẬT KHIẾU NẠI KHÁCH HÀNG */}
      {canManage && showForm && (
        <form
          onSubmit={handleSubmit}
          className="bg-white rounded-xl border-2 border-[#4F46E5] shadow-md p-5 space-y-3.5 text-xs"
        >
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-sm text-slate-900 flex items-center gap-1.5">
              <MessageSquareWarning className="w-4 h-4 text-[#4F46E5]" />
              {editingId !== null
                ? 'Cập nhật Khiếu nại khách hàng'
                : 'Ghi nhận Khiếu nại khách hàng mới'}
            </h3>
            <button
              type="button"
              onClick={() => {
                setShowForm(false);
                setEditingId(null);
              }}
              className="text-slate-400 hover:text-slate-700 p-1"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Ngày tiếp nhận *
              </label>
              <input
                type="date"
                required
                value={receivedDate}
                onChange={(e) => setReceivedDate(e.target.value)}
                className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Sản phẩm *
              </label>
              <select
                required
                value={productId}
                onChange={(e) => setProductId(e.target.value)}
                className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
              >
                <option value="">-- Chọn sản phẩm --</option>
                {products.map((p) => (
                  <option key={p.id} value={String(p.id)}>
                    {p.code} — {p.name}
                  </option>
                ))}
              </select>
              {selectedProduct && (
                <div className="text-[11px] text-slate-500 mt-1">
                  KH: <strong>{selectedProduct.customer?.name || '—'}</strong> · Mác:{' '}
                  {selectedProduct.steel_grade}
                </div>
              )}
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Loại lỗi *
              </label>
              <select
                required
                value={defectTypeId}
                onChange={(e) => setDefectTypeId(e.target.value)}
                className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
              >
                <option value="">-- Chọn loại lỗi --</option>
                {defectTypes.map((d) => (
                  <option key={d.id} value={String(d.id)}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                SL khiếu nại (SP)
              </label>
              <input
                type="number"
                min={0}
                value={complaintQty}
                onChange={(e) => setComplaintQty(e.target.value)}
                placeholder="VD: 12"
                className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
              />
            </div>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Nội dung phản ánh của khách hàng *
            </label>
            <textarea
              rows={2}
              required
              value={feedbackContent}
              onChange={(e) => setFeedbackContent(e.target.value)}
              placeholder="Ghi rõ hiện tượng lỗi khách hàng phản ánh, vị trí khuyết tật, lô giao hàng..."
              className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white resize-y"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                setShowForm(false);
                setEditingId(null);
              }}
              className="px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 font-semibold hover:bg-slate-50"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="bg-[#4F46E5] hover:bg-[#4338CA] text-white font-semibold px-4 py-1.5 rounded-lg"
            >
              {editingId !== null ? 'Lưu cập nhật' : 'Lưu khiếu nại'}
            </button>
          </div>
        </form>
      )}

      {/* DẢI 5 THẺ DASHBOARD THỐNG KÊ (ĐỒNG BỘ SỔ HỒ SƠ KPH) */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3">
        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
          <div className="text-[11px] font-bold text-slate-600 flex items-center gap-1">
            <MessageSquareWarning className="w-3.5 h-3.5 text-[#4F46E5]" /> Tổng phiếu khiếu nại
          </div>
          <div className="text-2xl font-extrabold text-slate-900 mt-1 tabular-nums">
            {stats.totalCount}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {stats.uniqueCustomerCount} khách hàng phản ánh
          </div>
        </div>

        <div className="bg-rose-50/70 rounded-xl border border-rose-200 p-4 shadow-xs">
          <div className="text-[11px] font-bold text-rose-900 flex items-center gap-1">
            <AlertOctagon className="w-3.5 h-3.5" /> Tổng SL khiếu nại
          </div>
          <div className="text-2xl font-extrabold text-rose-700 mt-1 tabular-nums">
            {stats.totalQty.toLocaleString('vi-VN')}{' '}
            <span className="text-xs font-semibold">SP</span>
          </div>
          <div className="text-[11px] text-rose-800/80 mt-0.5">
            Trên {stats.uniqueProductCount} mã sản phẩm
          </div>
        </div>

        <div className="bg-amber-50/70 rounded-xl border border-amber-200 p-4 shadow-xs">
          <div className="text-[11px] font-bold text-amber-900 flex items-center gap-1">
            <Clock className="w-3.5 h-3.5" /> Chờ mở Hồ sơ KPH
          </div>
          <div className="text-2xl font-extrabold text-amber-700 mt-1 tabular-nums">
            {stats.noTicketCount}
          </div>
          <div className="text-[11px] text-amber-900/80 mt-0.5">
            Chưa kế thừa lập Hồ sơ KPH
          </div>
        </div>

        <div className="bg-indigo-50/70 rounded-xl border border-indigo-200 p-4 shadow-xs">
          <div className="text-[11px] font-bold text-indigo-900 flex items-center gap-1">
            <Layers className="w-3.5 h-3.5" /> Đang xử lý HĐKP
          </div>
          <div className="text-2xl font-extrabold text-indigo-700 mt-1 tabular-nums">
            {stats.inProgressCount}
          </div>
          <div className="text-[11px] text-indigo-800/80 mt-0.5">
            Đang triển khai 6 bước KPH
          </div>
        </div>

        <div className="bg-emerald-50/70 rounded-xl border border-emerald-200 p-4 shadow-xs col-span-2 lg:col-span-1">
          <div className="text-[11px] font-bold text-emerald-800 flex items-center gap-1">
            <CheckCircle2 className="w-3.5 h-3.5" /> Đã đóng KPH hiệu quả
          </div>
          <div className="text-2xl font-extrabold text-emerald-700 mt-1 tabular-nums">
            {stats.closedCount}{' '}
            <span className="text-xs font-semibold">({stats.closedPct}%)</span>
          </div>
          <div className="text-[11px] text-emerald-800/80 mt-0.5">
            Đã khắc phục &amp; nạp Kho Tri Thức
          </div>
        </div>
      </div>

      {/* KHUNG BỘ LỌC + TÙY CHỈNH TRƯỜNG DỮ LIỆU + BẢNG KHIẾU NẠI KHÁCH HÀNG */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-visible">
        <div className="p-4 border-b border-slate-200 flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-wrap items-end gap-2.5">
            <div className="w-full sm:w-auto">
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Khách hàng
              </label>
              <select
                aria-label="Lọc theo khách hàng"
                value={filterCustomerName}
                onChange={(e) => setFilterCustomerName(e.target.value)}
                className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs font-medium bg-white text-slate-900 w-full sm:w-auto sm:max-w-[180px]"
              >
                <option value="">Tất cả khách hàng</option>
                {customerOptions.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </div>

            <div className="w-full sm:w-auto">
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Sản phẩm
              </label>
              <select
                aria-label="Lọc theo sản phẩm"
                value={filterProductId}
                onChange={(e) => setFilterProductId(e.target.value)}
                className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs font-medium bg-white text-slate-900 w-full sm:w-auto sm:max-w-[210px]"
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
                value={filterDefectId}
                onChange={(e) => setFilterDefectId(e.target.value)}
                className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs font-medium bg-white text-slate-900 w-full sm:w-auto sm:max-w-[180px]"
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
                Trạng thái KPH
              </label>
              <select
                aria-label="Lọc theo trạng thái KPH"
                value={filterKphState}
                onChange={(e) => setFilterKphState(e.target.value)}
                className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs font-medium bg-white text-slate-900 w-full sm:w-auto"
              >
                <option value="">Tất cả trạng thái</option>
                <option value="NONE">Chưa mở Hồ sơ KPH</option>
                <option value="OPEN">Đang xử lý HĐKP (B1–B6)</option>
                <option value="CLOSED">Đã đóng KPH hiệu quả</option>
              </select>
            </div>

            <QuickDatePresetBar
              dateFrom={filterDateFrom}
              dateTo={filterDateTo}
              onSelectRange={(from, to) => {
                setFilterDateFrom(from);
                setFilterDateTo(to);
              }}
            />

            <div className="w-full sm:w-auto">
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Từ ngày nhận
              </label>
              <input
                type="date"
                value={filterDateFrom}
                onChange={(e) => setFilterDateFrom(e.target.value)}
                className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white w-full sm:w-auto"
              />
            </div>

            <div className="w-full sm:w-auto">
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Đến ngày nhận
              </label>
              <input
                type="date"
                value={filterDateTo}
                onChange={(e) => setFilterDateTo(e.target.value)}
                className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white w-full sm:w-auto"
              />
            </div>

            <div className="w-full sm:w-auto">
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Tìm kiếm nhanh
              </label>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Mã KN, mã SP, khách hàng, nội dung..."
                  className="border border-slate-300 rounded-lg pl-8 pr-3 py-1.5 text-xs w-full sm:w-56 bg-white focus:outline-none focus:border-[#4F46E5]"
                />
              </div>
            </div>

            {hasFilters && (
              <button
                type="button"
                onClick={() => {
                  setFilterCustomerName('');
                  setFilterProductId('');
                  setFilterDefectId('');
                  setFilterKphState('');
                  setFilterDateFrom('');
                  setFilterDateTo('');
                  setSearchQuery('');
                }}
                className="text-xs text-slate-500 hover:text-slate-900 px-2 py-1.5 underline"
              >
                Xóa lọc
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleRefresh}
              className="border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 text-slate-500 ${loadingRefresh ? 'animate-spin' : ''}`}
              />
              Làm mới
            </button>

            <div className="relative" ref={colMenuRef}>
              <button
                type="button"
                onClick={() => setColMenuOpen((v) => !v)}
                className="border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 shadow-2xs"
              >
                <Columns3 className="w-3.5 h-3.5 text-[#4F46E5]" />
                <span>
                  Trường dữ liệu ({visibleCols.size}/{COMPLAINT_COLUMNS.length})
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
                          persistVisibleCols(new Set(COMPLAINT_COLUMNS.map((c) => c.key)))
                        }
                        className="vico-hit text-[#4F46E5] hover:underline font-semibold"
                      >
                        Hiện hết
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          persistVisibleCols(
                            new Set(
                              COMPLAINT_COLUMNS.filter((c) => c.defaultVisible).map(
                                (c) => c.key,
                              ),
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
                    {COMPLAINT_COLUMNS.map((col) => (
                      <label
                        key={col.key}
                        className="flex items-center gap-2 px-2 py-1 rounded hover:bg-slate-50 cursor-pointer text-xs text-slate-800"
                      >
                        <input
                          type="checkbox"
                          checked={visibleCols.has(col.key)}
                          onChange={() => toggleColumn(col.key)}
                          className="rounded border-slate-300 text-[#4F46E5]"
                        />
                        <span>{col.label}</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {canManage && (
              <button
                type="button"
                onClick={openCreateForm}
                className="bg-[#4F46E5] hover:bg-[#4338CA] text-white text-xs font-semibold px-3.5 py-1.5 rounded-lg inline-flex items-center gap-1.5 shadow-2xs transition"
              >
                <FilePlus2 className="w-3.5 h-3.5" />
                Ghi nhận khiếu nại mới
              </button>
            )}
          </div>
        </div>

        {/* BẢNG SỔ KHIẾU NẠI KHÁCH HÀNG / THẺ MOBILE (< 768px) */}
        {isMobile ? (
          <div className="p-3 space-y-3">
            {filteredComplaints.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-400">
                Không có phiếu Khiếu nại khách hàng nào khớp với bộ lọc hiện tại.
              </div>
            ) : (
              filteredComplaints.map((c) => {
                const linkedTicket = c.ticket_id ? ticketById.get(c.ticket_id) : undefined;
                const step = linkedTicket ? computeKphActiveStep(linkedTicket) : null;
                const isClosed = step !== null ? step > 6 : c.ticket_status === 'CLOSED_EFFECTIVE';

                return (
                  <article
                    key={c.id}
                    className="rounded-xl border p-3.5 space-y-2.5 text-xs"
                    style={{
                      backgroundColor: 'var(--vico-bg-surface)',
                      borderColor: 'var(--vico-border)',
                    }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-bold text-[#4F46E5] whitespace-nowrap">
                          {c.code}
                        </span>
                        <span className="font-mono text-[11px] text-slate-600 whitespace-nowrap tabular-nums">
                          {formatDateVn(c.received_date) || formatIsoDateVn(c.received_date)}
                        </span>
                      </div>
                      {c.complaint_qty !== null && (
                        <span className="px-2 py-0.5 rounded-md bg-rose-50 text-rose-800 border border-rose-200 font-mono font-bold whitespace-nowrap tabular-nums">
                          {c.complaint_qty} SP
                        </span>
                      )}
                    </div>

                    <div className="space-y-1">
                      <div className="flex flex-wrap items-baseline gap-1.5">
                        <span className="font-mono font-bold text-blue-700 whitespace-nowrap">
                          {c.product.code}
                        </span>
                        <span className="font-semibold text-slate-900 whitespace-normal break-words leading-snug">
                          {c.product.name}
                        </span>
                      </div>
                      <div className="text-[11.5px] text-slate-600 whitespace-normal break-words leading-snug">
                        Khách hàng:{' '}
                        <strong className="text-slate-800">
                          {c.product.customer?.name || '—'}
                        </strong>
                      </div>
                    </div>

                    <div className="rounded-lg bg-rose-50/70 border border-rose-200/80 px-2.5 py-2 space-y-1">
                      <div className="font-semibold text-rose-800 whitespace-normal break-words leading-snug">
                        Lỗi: {c.defect_type.name}
                      </div>
                      <p className="text-slate-700 whitespace-normal break-words leading-snug">
                        {c.feedback_content}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {c.ticket_code && c.ticket_id ? (
                        <>
                          <button
                            type="button"
                            onClick={() => onFocusExistingTicket(c.ticket_id!)}
                            className="vico-hit font-mono font-bold text-[#4F46E5] hover:underline text-xs whitespace-nowrap"
                          >
                            {c.ticket_code}
                          </button>
                          {linkedTicket && (
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-semibold whitespace-nowrap ${
                                isClosed
                                  ? 'bg-[#ECFDF3] text-[#027A48]'
                                  : step === 5 || step === 6
                                    ? 'bg-[#FFFAEB] text-[#B54708]'
                                    : 'bg-[#EEF2FF] text-[#4338CA]'
                              }`}
                            >
                              <span
                                className={`w-1.5 h-1.5 rounded-full ${
                                  isClosed
                                    ? 'bg-[#12B76A]'
                                    : step === 5 || step === 6
                                      ? 'bg-[#F79009]'
                                      : 'bg-[#4F46E5]'
                                }`}
                              />
                              {formatKph6StepLabel(linkedTicket)}
                            </span>
                          )}
                        </>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[10.5px] font-semibold whitespace-nowrap">
                          Chưa mở KPH
                        </span>
                      )}
                    </div>

                    <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center gap-2">
                      {c.ticket_id ? (
                        <button
                          type="button"
                          onClick={() => onFocusExistingTicket(c.ticket_id!)}
                          className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-1.5 bg-indigo-50 hover:bg-indigo-100 text-[#4F46E5] px-3 py-2 rounded-lg font-semibold"
                        >
                          <FolderOpen className="w-4 h-4" />
                          <span>Mở KPH</span>
                        </button>
                      ) : (
                        canManage && (
                          <button
                            type="button"
                            onClick={() => onOpenTicketFromComplaint(c.id)}
                            className="vico-btn-primary min-h-[44px] flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold"
                          >
                            <PlusCircle className="w-4 h-4" />
                            <span>Kế thừa lập KPH</span>
                          </button>
                        )
                      )}

                      {canManage && (
                        <>
                          <button
                            type="button"
                            onClick={() => openEditForm(c)}
                            title="Sửa khiếu nại"
                            className="min-h-[44px] px-3 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold inline-flex items-center justify-center gap-1.5"
                          >
                            <Pencil className="w-3.5 h-3.5 text-amber-600" />
                            <span>Sửa</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeletingComplaint(c)}
                            title="Xóa khiếu nại"
                            className="min-h-[44px] px-3 py-2 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 font-semibold inline-flex items-center justify-center gap-1.5"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Xóa</span>
                          </button>
                        </>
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
                {COMPLAINT_COLUMNS.filter((c) => visibleCols.has(c.key)).map((col) => (
                  <th
                    key={col.key}
                    className={`py-2.5 px-2.5 font-bold whitespace-nowrap ${
                      col.key === 'complaint_qty' ? 'text-right min-w-[95px]' : ''
                    }`}
                  >
                    {col.label}
                  </th>
                ))}
                <th className="py-2.5 px-3 font-bold text-right whitespace-nowrap sticky right-0 z-20 bg-slate-100 dark:bg-[#1E2430] border-l border-slate-200/80 shadow-[-4px_0_8px_-4px_rgba(15,23,42,0.08)]">
                  Thao tác
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredComplaints.map((c) => {
                const linkedTicket = c.ticket_id ? ticketById.get(c.ticket_id) : undefined;
                const step = linkedTicket ? computeKphActiveStep(linkedTicket) : null;
                const isClosed = step !== null ? step > 6 : c.ticket_status === 'CLOSED_EFFECTIVE';

                return (
                  <tr key={c.id} className="hover:bg-slate-50/80 transition">
                    {visibleCols.has('code') && (
                      <td className="py-2.5 px-3 font-mono font-bold text-[#4F46E5] whitespace-nowrap">
                        {c.code}
                      </td>
                    )}

                    {visibleCols.has('received_date') && (
                      <td className="py-2.5 px-3 font-mono font-semibold text-slate-800 whitespace-nowrap tabular-nums">
                        {formatDateVn(c.received_date) || formatIsoDateVn(c.received_date)}
                      </td>
                    )}

                    {visibleCols.has('product_code') && (
                      <td className="py-2.5 px-3 font-mono font-bold text-blue-700 whitespace-nowrap">
                        {c.product.code}
                      </td>
                    )}

                    {visibleCols.has('product_customer') && (
                      <td
                        className="py-2.5 px-3 font-semibold text-slate-900 min-w-[160px] max-w-[240px] whitespace-normal break-words leading-snug"
                        title={`${c.product.name} · Mác: ${c.product.steel_grade}`}
                      >
                        {c.product.name}
                      </td>
                    )}

                    {visibleCols.has('customer') && (
                      <td
                        className="py-2.5 px-3 text-slate-700 min-w-[140px] max-w-[200px] whitespace-normal break-words leading-snug"
                        title={c.product.customer?.name || '—'}
                      >
                        {c.product.customer?.name || '—'}
                      </td>
                    )}

                    {visibleCols.has('defect') && (
                      <td
                        className="py-2.5 px-3 font-semibold text-rose-800 min-w-[150px] max-w-[240px] whitespace-normal break-words leading-snug"
                        title={c.defect_type.name}
                      >
                        {c.defect_type.name}
                      </td>
                    )}

                    {visibleCols.has('complaint_qty') && (
                      <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900 whitespace-nowrap tabular-nums">
                        {c.complaint_qty !== null ? `${c.complaint_qty} SP` : '—'}
                      </td>
                    )}

                    {visibleCols.has('feedback_content') && (
                      <td
                        className="py-2.5 px-3 text-slate-700 min-w-[200px] max-w-[320px] whitespace-normal break-words leading-snug"
                        title={c.feedback_content}
                      >
                        {c.feedback_content}
                      </td>
                    )}

                    {visibleCols.has('kph_status') && (
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        {c.ticket_code && c.ticket_id ? (
                          <div className="inline-flex items-center gap-1.5 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => onFocusExistingTicket(c.ticket_id!)}
                              className="vico-hit font-mono font-bold text-[#4F46E5] hover:underline text-xs whitespace-nowrap"
                            >
                              {c.ticket_code}
                            </button>
                            {linkedTicket && (
                              <span
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-semibold whitespace-nowrap ${
                                  isClosed
                                    ? 'bg-[#ECFDF3] text-[#027A48]'
                                    : step === 5 || step === 6
                                      ? 'bg-[#FFFAEB] text-[#B54708]'
                                      : 'bg-[#EEF2FF] text-[#4338CA]'
                                }`}
                              >
                                <span
                                  className={`w-1.5 h-1.5 rounded-full ${
                                    isClosed
                                      ? 'bg-[#12B76A]'
                                      : step === 5 || step === 6
                                        ? 'bg-[#F79009]'
                                        : 'bg-[#4F46E5]'
                                  }`}
                                />
                                {formatKph6StepLabel(linkedTicket)}
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[10.5px] font-semibold whitespace-nowrap">
                            Chưa mở KPH
                          </span>
                        )}
                      </td>
                    )}

                    <td className="py-2.5 px-3 text-right whitespace-nowrap sticky right-0 z-10 bg-white dark:bg-[#161B26] border-l border-slate-200/80 shadow-[-4px_0_8px_-4px_rgba(15,23,42,0.08)]">
                      <div className="inline-flex items-center gap-1">
                        {c.ticket_id ? (
                          <button
                            type="button"
                            onClick={() => onFocusExistingTicket(c.ticket_id!)}
                            className="inline-flex items-center gap-1 bg-indigo-50 hover:bg-indigo-100 text-[#4F46E5] px-2.5 py-1 rounded-md font-semibold"
                          >
                            <FolderOpen className="w-3.5 h-3.5" />
                            <span>Mở KPH</span>
                          </button>
                        ) : (
                          canManage && (
                            <button
                              type="button"
                              onClick={() => onOpenTicketFromComplaint(c.id)}
                              className="vico-btn-primary inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold"
                            >
                              <PlusCircle className="w-3.5 h-3.5" />
                              <span>Kế thừa lập KPH</span>
                            </button>
                          )
                        )}

                        {canManage && (
                          <>
                            <button
                              type="button"
                              onClick={() => openEditForm(c)}
                              title="Sửa khiếu nại"
                              className="px-2 py-1 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold inline-flex items-center gap-1"
                            >
                              <Pencil className="w-3.5 h-3.5 text-amber-600" />
                              <span>Sửa</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeletingComplaint(c)}
                              title="Xóa khiếu nại"
                              className="px-2 py-1 rounded-md bg-rose-50 hover:bg-rose-100 text-rose-700 font-semibold inline-flex items-center gap-1"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Xóa</span>
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}

              {filteredComplaints.length === 0 && (
                <tr>
                  <td
                    colSpan={visibleCols.size + 1}
                    className="py-10 text-center text-slate-400"
                  >
                    Không có phiếu Khiếu nại khách hàng nào khớp với bộ lọc hiện tại.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        )}
      </div>

      <ConfirmReasonModal
        open={deletingComplaint !== null}
        title="Xác nhận xóa phiếu khiếu nại"
        description={
          deletingComplaint
            ? `Bạn có chắc chắn muốn xóa phiếu khiếu nại ${deletingComplaint.code}?`
            : undefined
        }
        confirmLabel="Xóa phiếu"
        variant="destructive"
        reasonRequired={false}
        loading={deletingLoading}
        onConfirm={handleConfirmDelete}
        onCancel={() => {
          if (!deletingLoading) setDeletingComplaint(null);
        }}
      />
    </div>
  );
};
