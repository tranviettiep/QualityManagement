import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useBusyAction } from '../hooks/useBusyAction';
import {
  AlertOctagon,
  ArrowLeft,
  Award,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  Columns3,
  Copy,
  Download,
  Eye,
  FilePlus2,
  FileText,
  FolderSearch,
  Layers,
  MoreHorizontal,
  Pencil,
  Printer,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { apiFetch, apiFetchBlob } from '../api';
import {
  AggregationBucketItem,
  AuthSession,
  CustomerComplaintItem,
  DefectTicketItem,
  DefectTypeItem,
  ProductItem,
  WorkshopUnitItem,
} from '../types';
import {
  KPH_SOURCE_TYPE_LABELS,
  formatEffectivenessStatus,
  formatKphSourceType,
} from '../vnLabels';
import { QuickDatePresetBar } from './QuickDatePresetBar';
import { useToast } from './ui/ToastProvider';
import { copyTextToClipboard } from '../utils/clipboard';
import { ConfirmReasonModal } from './ui/ConfirmReasonModal';

interface ColumnDef {
  key: string;
  label: string;
  defaultVisible: boolean;
}

const KPH_BOOK_COLUMNS: ColumnDef[] = [
  { key: 'code', label: 'Mã hồ sơ', defaultVisible: true },
  { key: 'created_at', label: 'Ngày mở', defaultVisible: true },
  { key: 'product_code', label: 'Mã SP', defaultVisible: true },
  { key: 'title_product', label: 'Tên sản phẩm', defaultVisible: true },
  { key: 'steel_grade', label: 'Mác thép', defaultVisible: true },
  { key: 'customer', label: 'Khách hàng', defaultVisible: true },
  { key: 'defect', label: 'Loại lỗi ghi nhận', defaultVisible: true },
  { key: 'source_type', label: 'Nguồn phát sinh', defaultVisible: true },
  { key: 'workshop', label: 'Phân xưởng', defaultVisible: true },
  { key: 'batch_ref', label: 'Mã mẻ / Lô / PO', defaultVisible: false },
  { key: 'affected_qty', label: 'SL ảnh hưởng', defaultVisible: true },
  { key: 'version', label: 'Phiên bản HĐKP', defaultVisible: true },
  { key: 'step_status', label: 'Bước & Trạng thái', defaultVisible: true },
  { key: 'owner_due', label: 'Phụ trách / Hạn', defaultVisible: false },
];

const KPH_COL_STORAGE_KEY = 'vico_qms_kph_book_cols_v2';

function loadSavedKphColumns(): Set<string> {
  try {
    const raw = localStorage.getItem(KPH_COL_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as string[];
      if (Array.isArray(parsed) && parsed.length >= 2) {
        return new Set(parsed);
      }
    }
  } catch {
    // ignore storage error
  }
  return new Set(KPH_BOOK_COLUMNS.filter((c) => c.defaultVisible).map((c) => c.key));
}

function formatIsoDateVn(iso: string | null | undefined): string {
  if (!iso) return '—';
  const parts = iso.slice(0, 10).split('-');
  if (parts.length !== 3) return iso;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

export function computeKphActiveStep(tk: DefectTicketItem): number {
  const st = tk.status;
  if (st === 'CLOSED_EFFECTIVE' || st === 'CLOSED') return 7;
  if (st === 'PENDING_LESSON_APPROVAL') return 6;
  if (st === 'MONITORING' || st === 'IN_PROGRESS') {
    const latestRec = tk.recommendations[tk.recommendations.length - 1];
    if (latestRec && latestRec.effectiveness_status === 'EFFECTIVE') {
      return 5;
    }
    return 4;
  }
  if (st === 'DRAFT_READY') return 3;
  if (st === 'IN_DRAFT' || st === 'IN_MEETING') return 2;
  return 1;
}

export function formatKph6StepLabel(tk: DefectTicketItem): string {
  const step = computeKphActiveStep(tk);
  switch (step) {
    case 1:
      return 'Bước 1 · Mở Hồ sơ KPH';
    case 2:
      return tk.status === 'IN_MEETING'
        ? 'Bước 2 · Lập Dự thảo mới'
        : 'Bước 2 · Bản Dự thảo NCCN';
    case 3:
      return 'Bước 3 · Chờ phê duyệt NN & BPKP';
    case 4:
      return 'Bước 4 · Đang triển khai HĐKP';
    case 5:
      return 'Bước 5 · Lập Báo cáo & Ghi Bài học';
    case 6:
      return 'Bước 6 · Trình duyệt Bài học KB';
    default:
      return 'Hoàn tất · Đã nạp Kho Tri Thức';
  }
}

const KPH_STEPS_META = [
  { no: 1, title: 'Bước 1', sub: 'Mở Hồ sơ KPH' },
  { no: 2, title: 'Bước 2', sub: 'Bản Dự thảo NCCN' },
  { no: 3, title: 'Bước 3', sub: 'Phê duyệt NN & BPKP' },
  { no: 4, title: 'Bước 4', sub: 'Triển khai HĐKP (v1, v2...)' },
  { no: 5, title: 'Bước 5', sub: 'Lập Báo cáo & Ghi Bài học' },
  { no: 6, title: 'Bước 6', sub: 'Ghi Bài học & Trình duyệt' },
];

interface Props {
  session: AuthSession;
  tickets: DefectTicketItem[];
  buckets: AggregationBucketItem[];
  complaints: CustomerComplaintItem[];
  products: ProductItem[];
  defectTypes: DefectTypeItem[];
  allWorkshops: WorkshopUnitItem[];
  meetingDate: string;
  focusedTicketId: number | null;
  onClearFocusedTicket: () => void;
  onReloadAll: (keepTicketId?: number) => Promise<void>;
  onJumpToProductDossier?: (productId: number) => void;
  onSetToast: (msg: string) => void;
}

export const KphBookAndDetailView: React.FC<Props> = ({
  session,
  tickets,
  buckets,
  complaints,
  products,
  defectTypes,
  allWorkshops,
  meetingDate,
  focusedTicketId,
  onClearFocusedTicket,
  onReloadAll,
  onJumpToProductDossier,
  onSetToast,
}) => {
  const { toast } = useToast();
  const [approvingLesson, runApproveLesson] = useBusyAction();
  const canManage = Boolean(session.permissions['tech_meeting.manage']);
  const canApproveLesson = Boolean(session.permissions['tech_meeting.approve_lesson']);
  const canCopyAiBrief =
    canManage && Boolean(session.permissions['tech_meeting.view_complaints']);
  // Hồ sơ đã được lãnh đạo duyệt đóng: chỉ người có quyền duyệt mới sửa, xóa được
  const canModifyTicket = (t: DefectTicketItem) =>
    canManage && (t.status !== 'CLOSED_EFFECTIVE' || canApproveLesson);
  const canViewDossier = Boolean(session.permissions['ai_chat.access']);

  const [subView, setSubView] = useState<'book' | 'detail'>(() =>
    focusedTicketId ? 'detail' : 'book',
  );
  const [selectedTicketId, setSelectedTicketId] = useState<number | null>(focusedTicketId);
  const [loadingRefresh, setLoadingRefresh] = useState(false);
  const [printingId, setPrintingId] = useState<number | null>(null);
  const [deletingTicket, setDeletingTicket] = useState<DefectTicketItem | null>(null);
  const [deletingLoading, setDeletingLoading] = useState(false);
  const [bookRowMenuId, setBookRowMenuId] = useState<number | null>(null);
  const [detailMenuOpen, setDetailMenuOpen] = useState(false);
  const detailMenuRef = useRef<HTMLDivElement | null>(null);
  const [openSteps, setOpenSteps] = useState<Set<number>>(() => new Set([1]));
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

  // Bộ lọc Sổ Hồ sơ KPH
  const [filterSource, setFilterSource] = useState<string>('');
  const [filterStep, setFilterStep] = useState<string>('');
  const [filterWorkshopId, setFilterWorkshopId] = useState<string>('');
  const [filterDateFrom, setFilterDateFrom] = useState<string>('');
  const [filterDateTo, setFilterDateTo] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Tùy chỉnh cột hiển thị Sổ Hồ sơ KPH
  const [visibleCols, setVisibleCols] = useState<Set<string>>(() => loadSavedKphColumns());
  const [colMenuOpen, setColMenuOpen] = useState(false);
  const colMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onDocClick = (ev: MouseEvent) => {
      if (colMenuRef.current && !colMenuRef.current.contains(ev.target as Node)) {
        setColMenuOpen(false);
      }
      if (detailMenuRef.current && !detailMenuRef.current.contains(ev.target as Node)) {
        setDetailMenuOpen(false);
      }
      const targetEl = ev.target as HTMLElement | null;
      if (!targetEl?.closest('[data-kph-row-menu]')) {
        setBookRowMenuId(null);
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setColMenuOpen(false);
        setDetailMenuOpen(false);
        setBookRowMenuId(null);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const persistVisibleCols = (nextSet: Set<string>) => {
    setVisibleCols(nextSet);
    try {
      localStorage.setItem(KPH_COL_STORAGE_KEY, JSON.stringify(Array.from(nextSet)));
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

  // Form Mở Hồ sơ KPH mới (hỗ trợ kế thừa từ Bảng tổng hợp lỗi hoặc Khiếu nại KH)
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newSourceType, setNewSourceType] = useState('INTERNAL');
  const [inheritBucketKey, setInheritBucketKey] = useState('');
  const [inheritComplaintId, setInheritComplaintId] = useState('');
  const [newProductId, setNewProductId] = useState('');
  const [newDefectId, setNewDefectId] = useState('');
  const [newWorkshopId, setNewWorkshopId] = useState('');
  const [newBatchRef, setNewBatchRef] = useState('');
  const [newAffectedQty, setNewAffectedQty] = useState('');
  const [newSourceNote, setNewSourceNote] = useState('');

  // State các bước trong Trang Chi tiết 6 Bước
  const [editingStep1, setEditingStep1] = useState(false);
  const [ctxSourceType, setCtxSourceType] = useState('INTERNAL');
  const [ctxWorkshopId, setCtxWorkshopId] = useState('');
  const [ctxBatchRef, setCtxBatchRef] = useState('');
  const [ctxAffectedQty, setCtxAffectedQty] = useState('');
  const [ctxSourceNote, setCtxSourceNote] = useState('');

  // Bước 2 — Tham vấn AI Local & Bản Dự thảo NCCN
  const [aiBriefPreview, setAiBriefPreview] = useState<string | null>(null);
  const [draftDefectClass, setDraftDefectClass] = useState('');
  const [draftRootCause, setDraftRootCause] = useState('');
  const [draftAiNote, setDraftAiNote] = useState('');
  const [draftGoodsAction, setDraftGoodsAction] = useState('');
  const [draftProcessChange, setDraftProcessChange] = useState('');

  // Bước 3 — Phê duyệt Nguyên nhân & Biện pháp khắc phục
  const [approveDefectClass, setApproveDefectClass] = useState('');
  const [approveRootCause, setApproveRootCause] = useState('');
  const [approvedBy, setApprovedBy] = useState('Chủ tịch & Hội đồng Công nghệ');
  const [actionOwner, setActionOwner] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [goodsAction, setGoodsAction] = useState('');
  const [processChange, setProcessChange] = useState('');
  const [needsHdcn, setNeedsHdcn] = useState(true);
  const [lastZaloText, setLastZaloText] = useState<string | null>(null);

  // Bước 4 — Triển khai HĐKP qua các Version (v1, v2...)
  const [recResultNotes, setRecResultNotes] = useState<Record<number, string>>({});

  // Bước 5 & Bước 6 — Lập Báo cáo PDF, Ghi Bài học Kinh nghiệm & Trình duyệt Kho Tri Thức
  const [closeRootCause, setCloseRootCause] = useState('');
  const [closeSuccessFix, setCloseSuccessFix] = useState('');
  const [closeFailedFixes, setCloseFailedFixes] = useState('');
  const [closeEvidence, setCloseEvidence] = useState('');
  const [closeHorizontalCheck, setCloseHorizontalCheck] = useState('');
  const [closeRateBefore, setCloseRateBefore] = useState('');
  const [closeRateAfter, setCloseRateAfter] = useState('');
  const [closeBy, setCloseBy] = useState(session.user.full_name || '');
  const [lessonApproveTitle, setLessonApproveTitle] = useState('');

  const selectedTicket = useMemo(
    () => tickets.find((t) => t.id === selectedTicketId) || null,
    [tickets, selectedTicketId],
  );

  const syncTicketFormState = (tk: DefectTicketItem | null) => {
    if (!tk) return;
    setEditingStep1(false);
    setAiBriefPreview(null);
    setLastZaloText(null);

    setCtxSourceType(tk.source_type || 'INTERNAL');
    setCtxWorkshopId(tk.workshop_unit_id ? String(tk.workshop_unit_id) : '');
    setCtxBatchRef(tk.batch_or_po_ref || '');
    setCtxAffectedQty(
      tk.affected_qty !== null && tk.affected_qty !== undefined ? String(tk.affected_qty) : '',
    );
    setCtxSourceNote(tk.source_note || '');

    setDraftDefectClass(tk.draft_defect_class || '');
    setDraftRootCause(tk.draft_root_cause || '');
    setDraftAiNote(tk.draft_ai_consult_note || '');
    setDraftGoodsAction(tk.draft_goods_action || '');
    setDraftProcessChange(tk.draft_process_change || '');

    setApproveDefectClass(tk.metallurgical_defect_class || tk.draft_defect_class || '');
    setApproveRootCause(tk.verified_root_cause || tk.draft_root_cause || '');
    setGoodsAction(tk.draft_goods_action || '');
    setProcessChange(tk.draft_process_change || '');

    const noteMap: Record<number, string> = {};
    for (const r of tk.recommendations) {
      noteMap[r.id] = r.notes || '';
    }
    setRecResultNotes(noteMap);

    const effectiveRec = [...tk.recommendations]
      .reverse()
      .find((r) => r.effectiveness_status === 'EFFECTIVE');
    const latestRec = tk.recommendations[tk.recommendations.length - 1];
    const autoSuccessFix =
      tk.successful_fix_summary ||
      effectiveRec?.process_change_summary ||
      effectiveRec?.current_goods_action ||
      latestRec?.process_change_summary ||
      latestRec?.current_goods_action ||
      '';
    const autoFailedFixes =
      tk.failed_fixes_summary ||
      tk.recommendations
        .filter((r) => r.effectiveness_status === 'NOT_EFFECTIVE')
        .map(
          (r) =>
            `v${r.version_no}: ${r.process_change_summary || r.current_goods_action}${r.notes ? ` (${r.notes})` : ''}`,
        )
        .join('; ');

    setCloseRootCause(tk.verified_root_cause || tk.draft_root_cause || '');
    setCloseSuccessFix(autoSuccessFix);
    setCloseFailedFixes(autoFailedFixes);
    setCloseEvidence(tk.effectiveness_evidence || '');
    setCloseHorizontalCheck(tk.horizontal_check_note || '');
    setCloseRateBefore(
      tk.rate_before_pct !== null && tk.rate_before_pct !== undefined
        ? String(tk.rate_before_pct)
        : '',
    );
    setCloseRateAfter(
      tk.rate_after_pct !== null && tk.rate_after_pct !== undefined
        ? String(tk.rate_after_pct)
        : '',
    );
    setCloseBy(tk.closed_by || session.user.full_name || '');
    setLessonApproveTitle(
      tk.lesson_kb_entry?.title ||
        `Bài học KPH ${tk.code} — ${tk.product.name} (${tk.symptom_defect_type.name})`,
    );
  };

  // Khi mở từ Bảng tổng hợp lỗi, Khiếu nại KH hoặc nhắc HDCN -> chuyển thẳng vào trang Chi tiết
  useEffect(() => {
    if (focusedTicketId) {
      const found = tickets.find((t) => t.id === focusedTicketId) || null;
      if (found) {
        setSelectedTicketId(found.id);
        syncTicketFormState(found);
        setSubView('detail');
        onClearFocusedTicket();
      }
    }
  }, [focusedTicketId, tickets]);

  // Đồng bộ lại dữ liệu form khi ticket đang mở được reload từ API
  useEffect(() => {
    if (selectedTicket) {
      syncTicketFormState(selectedTicket);
    }
  }, [
    selectedTicket?.id,
    selectedTicket?.status,
    selectedTicket?.draft_updated_at,
    selectedTicket?.recommendations.length,
    selectedTicket?.lesson_kb_entry_id,
    selectedTicket?.closed_at,
  ]);

  const selectedTicketActiveStep = selectedTicket
    ? Math.min(Math.max(computeKphActiveStep(selectedTicket), 1), 6)
    : 1;

  useEffect(() => {
    if (!selectedTicket) return;
    setOpenSteps(new Set([selectedTicketActiveStep]));
  }, [selectedTicket?.id]);

  useEffect(() => {
    if (!selectedTicket) return;
    setOpenSteps((prev) => {
      if (prev.has(selectedTicketActiveStep)) return prev;
      const next = new Set(prev);
      next.add(selectedTicketActiveStep);
      return next;
    });
  }, [selectedTicketActiveStep]);

  const toggleStepOpen = (stepNo: number) => {
    setOpenSteps((prev) => {
      const next = new Set(prev);
      if (next.has(stepNo)) {
        next.delete(stepNo);
      } else {
        next.add(stepNo);
      }
      return next;
    });
  };

  const openTicketDetail = (tk: DefectTicketItem) => {
    setSelectedTicketId(tk.id);
    syncTicketFormState(tk);
    setSubView('detail');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Bộ lọc danh sách Sổ Hồ sơ KPH
  const filteredTickets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return tickets.filter((t) => {
      if (filterSource && t.source_type !== filterSource) return false;
      if (filterStep) {
        const step = computeKphActiveStep(t);
        if (String(step) !== filterStep) return false;
      }
      if (filterWorkshopId && String(t.workshop_unit_id || '') !== filterWorkshopId) {
        return false;
      }
      const createdDate = (t.created_at || '').slice(0, 10);
      if (filterDateFrom && createdDate < filterDateFrom) return false;
      if (filterDateTo && createdDate > filterDateTo) return false;

      if (!q) return true;
      return (
        t.code.toLowerCase().includes(q) ||
        t.product.code.toLowerCase().includes(q) ||
        t.product.name.toLowerCase().includes(q) ||
        (t.product.customer?.name || '').toLowerCase().includes(q) ||
        t.product.steel_grade.toLowerCase().includes(q) ||
        t.symptom_defect_type.name.toLowerCase().includes(q) ||
        (t.batch_or_po_ref || '').toLowerCase().includes(q) ||
        (t.source_note || '').toLowerCase().includes(q)
      );
    });
  }, [
    tickets,
    filterSource,
    filterStep,
    filterWorkshopId,
    filterDateFrom,
    filterDateTo,
    searchQuery,
  ]);

  // Thông số thống kê phía trên Sổ Hồ sơ KPH (tính theo danh sách đang lọc)
  const bookStats = useMemo(() => {
    let totalAffectedQty = 0;
    let step1To3Count = 0;
    let step4Count = 0;
    let step5To6Count = 0;
    let closedCount = 0;
    let pendingHdcnCount = 0;

    for (const t of filteredTickets) {
      totalAffectedQty += t.affected_qty || 0;
      const step = computeKphActiveStep(t);
      if (step <= 3) step1To3Count += 1;
      else if (step === 4) step4Count += 1;
      else if (step === 5 || step === 6) step5To6Count += 1;
      else closedCount += 1;

      if (
        t.status !== 'CLOSED_EFFECTIVE' &&
        t.recommendations.some((r) => r.needs_hdcn_reissue && !r.hdcn_reissued_at)
      ) {
        pendingHdcnCount += 1;
      }
    }
    const closedPct =
      filteredTickets.length > 0
        ? ((closedCount * 100) / filteredTickets.length).toFixed(1)
        : '0.0';

    return {
      totalCount: filteredTickets.length,
      totalAffectedQty,
      step1To3Count,
      step4Count,
      step5To6Count,
      closedCount,
      closedPct,
      pendingHdcnCount,
    };
  }, [filteredTickets]);

  const handleRefreshBook = async () => {
    setLoadingRefresh(true);
    try {
      await onReloadAll(selectedTicketId ?? undefined);
    } finally {
      setLoadingRefresh(false);
    }
  };

  // In Hồ sơ KPH chuẩn A4 (PDF)
  const handlePrintTicket = async (ticket: DefectTicketItem) => {
    setPrintingId(ticket.id);
    try {
      const blob = await apiFetchBlob(`/api/tech-meeting/tickets/${ticket.id}/pdf`);
      const pdfUrl = URL.createObjectURL(blob);
      const printWin = window.open(pdfUrl, '_blank', 'width=1050,height=850');
      if (!printWin) {
        const a = document.createElement('a');
        a.href = pdfUrl;
        a.download = `Ho_so_KPH_${ticket.code}.pdf`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(pdfUrl), 10000);
        return;
      }
      printWin.onload = () => {
        setTimeout(() => {
          printWin.focus();
          printWin.print();
        }, 350);
      };
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setPrintingId(null);
    }
  };

  const handleDownloadTicketPdf = async (ticket: DefectTicketItem) => {
    try {
      const blob = await apiFetchBlob(`/api/tech-meeting/tickets/${ticket.id}/pdf`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Ho_so_KPH_${ticket.code}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const handleConfirmDeleteTicket = async () => {
    if (!deletingTicket) return;
    setDeletingLoading(true);
    try {
      await apiFetch(`/api/tech-meeting/tickets/${deletingTicket.id}`, {
        method: 'DELETE',
      });
      if (selectedTicketId === deletingTicket.id) {
        setSelectedTicketId(null);
        setSubView('book');
      }
      const deletedCode = deletingTicket.code;
      setDeletingTicket(null);
      await onReloadAll();
      onSetToast(`Đã xóa Hồ sơ KPH ${deletedCode}.`);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setDeletingLoading(false);
    }
  };

  // Xử lý chọn nguồn kế thừa nhanh trong Form Tạo mới
  const handleSelectInheritBucket = (key: string) => {
    setInheritBucketKey(key);
    if (!key) return;
    const [pId, dId] = key.split(':');
    const b = buckets.find(
      (x) => String(x.product_id) === pId && String(x.defect_type_id) === dId,
    );
    if (!b) return;
    setNewProductId(String(b.product_id));
    setNewDefectId(String(b.defect_type_id));
    const matchedWs = allWorkshops.find((w) => b.workshops_seen.includes(w.name));
    setNewWorkshopId(matchedWs ? String(matchedWs.id) : '');
    setNewAffectedQty(String(b.total_affected_qty));
    setNewSourceNote(
      `Kế thừa từ Bảng tổng hợp lỗi (${b.workshops_seen.join(', ') || 'Xưởng'}): Tổng lỗi ${b.total_affected_qty} SP (Hỏng ${b.total_scrap_qty} SP), tỷ lệ mới nhất ${b.latest_rate_pct}%.`,
    );
  };

  const handleSelectInheritComplaint = (compIdStr: string) => {
    setInheritComplaintId(compIdStr);
    if (!compIdStr) return;
    const c = complaints.find((x) => String(x.id) === compIdStr);
    if (!c) return;
    setNewProductId(String(c.product_id));
    setNewDefectId(String(c.defect_type_id));
    setNewBatchRef(`Phiếu ${c.code} (${formatIsoDateVn(c.received_date)})`);
    setNewAffectedQty(c.complaint_qty !== null ? String(c.complaint_qty) : '');
    setNewSourceNote(c.feedback_content);
  };

  const handleCreateStandaloneTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProductId || !newDefectId) return;
    try {
      const tk = await apiFetch<DefectTicketItem>('/api/tech-meeting/tickets', {
        method: 'POST',
        body: JSON.stringify({
          product_id: Number(newProductId),
          symptom_defect_type_id: Number(newDefectId),
          source_type: newSourceType,
          workshop_unit_id: newWorkshopId ? Number(newWorkshopId) : null,
          batch_or_po_ref: newBatchRef.trim() || null,
          affected_qty: newAffectedQty !== '' ? Number(newAffectedQty) : null,
          source_note: newSourceNote.trim() || null,
          complaint_id:
            newSourceType === 'CUSTOMER_COMPLAINT' && inheritComplaintId
              ? Number(inheritComplaintId)
              : null,
          force_new: true,
        }),
      });
      setShowCreateModal(false);
      setInheritBucketKey('');
      setInheritComplaintId('');
      setNewBatchRef('');
      setNewAffectedQty('');
      setNewSourceNote('');
      await onReloadAll(tk.id);
      setSelectedTicketId(tk.id);
      syncTicketFormState(tk);
      setSubView('detail');
      onSetToast(`Đã mở Hồ sơ KPH mới ${tk.code} (${formatKphSourceType(tk.source_type)})!`);
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  // --- CÁC HANDLER TRONG TRANG CHI TIẾT 6 BƯỚC ---
  const handleSaveStep1Context = async (
    e: React.FormEvent | null,
    advanceToStep2: boolean,
  ) => {
    if (e) e.preventDefault();
    if (!selectedTicket) return;
    try {
      const nextStatus =
        advanceToStep2 && selectedTicket.status === 'OPEN' ? 'IN_DRAFT' : undefined;
      await apiFetch<DefectTicketItem>(`/api/tech-meeting/tickets/${selectedTicket.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          source_type: ctxSourceType,
          workshop_unit_id: ctxWorkshopId ? Number(ctxWorkshopId) : null,
          batch_or_po_ref: ctxBatchRef,
          affected_qty: ctxAffectedQty !== '' ? Number(ctxAffectedQty) : null,
          source_note: ctxSourceNote,
          ...(nextStatus ? { status: nextStatus } : {}),
        }),
      });
      setEditingStep1(false);
      await onReloadAll(selectedTicket.id);
      onSetToast(
        advanceToStep2
          ? `Đã xác nhận thông tin Bước 1 — chuyển sang Bước 2 (Bản Dự thảo NCCN)!`
          : `Đã cập nhật thông tin Bước 1 cho ${selectedTicket.code}!`,
      );
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const handleCopyAiBrief = async (ticket: DefectTicketItem) => {
    try {
      const res = await apiFetch<{ drive_folder_path: string; brief_markdown: string }>(
        `/api/tech-meeting/tickets/${ticket.id}/ai-brief`,
      );
      setAiBriefPreview(res.brief_markdown);
      await copyTextToClipboard(res.brief_markdown);
      onSetToast(
        `Đã copy Hồ sơ Tham vấn AI (${ticket.code}) vào bộ nhớ tạm — dán trực tiếp vào Antigravity / Claude trên máy local!`,
      );
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const handleSaveStep2Draft = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTicket) return;
    try {
      await apiFetch<DefectTicketItem>(
        `/api/tech-meeting/tickets/${selectedTicket.id}/draft`,
        {
          method: 'PUT',
          body: JSON.stringify({
            draft_defect_class: draftDefectClass,
            draft_root_cause: draftRootCause,
            draft_ai_consult_note: draftAiNote,
            draft_goods_action: draftGoodsAction,
            draft_process_change: draftProcessChange,
          }),
        },
      );
      await onReloadAll(selectedTicket.id);
      onSetToast(
        `Đã lưu Bản Dự thảo NCCN (Bước 2) — chuyển sang Bước 3 (Phê duyệt Nguyên nhân & Biện pháp khắc phục)!`,
      );
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const handleApproveStep3Recommendation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTicket || !goodsAction.trim()) return;
    try {
      const res = await apiFetch<{ zalo_directive_text: string }>(
        `/api/tech-meeting/tickets/${selectedTicket.id}/recommendations`,
        {
          method: 'POST',
          body: JSON.stringify({
            meeting_date: meetingDate,
            approved_by: approvedBy.trim(),
            action_owner: actionOwner.trim() || null,
            due_date: dueDate || null,
            metallurgical_defect_class: approveDefectClass.trim() || null,
            verified_root_cause: approveRootCause.trim() || null,
            current_goods_action: goodsAction.trim(),
            process_change_summary: processChange.trim() || null,
            needs_hdcn_reissue: needsHdcn,
          }),
        },
      );
      setLastZaloText(res.zalo_directive_text);
      setActionOwner('');
      setDueDate('');
      await onReloadAll(selectedTicket.id);
      onSetToast(
        `Đã phê duyệt Bước 3 & chuyển ${selectedTicket.code} sang Bước 4 (Triển khai HĐKP)!`,
      );
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const handleMarkStep4RecResult = async (
    recId: number,
    statusVal: string,
    markHdcn: boolean,
  ) => {
    if (!selectedTicket) return;
    try {
      await apiFetch(`/api/tech-meeting/recommendations/${recId}/result`, {
        method: 'PUT',
        body: JSON.stringify({
          effectiveness_status: statusVal,
          mark_hdcn_reissued: markHdcn,
          notes: recResultNotes[recId]?.trim() || null,
        }),
      });
      await onReloadAll(selectedTicket.id);
      onSetToast(
        statusVal === 'EFFECTIVE'
          ? 'Đã xác nhận Phương án ĐẠT HIỆU QUẢ — chuyển sang Bước 5 (Lập Báo cáo & Ghi Bài học Kinh nghiệm)!'
          : statusVal === 'NOT_EFFECTIVE'
            ? 'Đã ghi nhận Chưa hiệu quả — quay lại Bước 2 để NCCN tham vấn & lập dự thảo phương án mới!'
            : 'Đã cập nhật trạng thái phương án!',
      );
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const handleSubmitStep5ReportAndLesson = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTicket || !closeRootCause.trim() || !closeSuccessFix.trim()) return;
    try {
      const res = await apiFetch<{
        pdf_drive_ref: string;
        lesson_card_id: number;
        lesson_sync_status: string;
      }>(`/api/tech-meeting/tickets/${selectedTicket.id}/close`, {
        method: 'POST',
        body: JSON.stringify({
          verified_root_cause: closeRootCause.trim(),
          successful_fix_summary: closeSuccessFix.trim(),
          failed_fixes_summary: closeFailedFixes.trim() || null,
          effectiveness_evidence: closeEvidence.trim() || null,
          horizontal_check_note: closeHorizontalCheck.trim() || null,
          rate_before_pct: closeRateBefore !== '' ? Number(closeRateBefore) : null,
          rate_after_pct: closeRateAfter !== '' ? Number(closeRateAfter) : null,
          closed_by: closeBy.trim() || null,
        }),
      });
      await onReloadAll(selectedTicket.id);
      onSetToast(
        `Đã lập Báo cáo PDF (${res.pdf_drive_ref}) & chuyển sang Bước 6 (Trình duyệt Thẻ bài học #${res.lesson_card_id})!`,
      );
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const handleApproveStep6LessonToKb = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTicket) return;
    try {
      const res = await apiFetch<{
        lesson_card_id: number;
        lesson_sync_status: string;
        pdf_drive_ref: string;
      }>(`/api/tech-meeting/tickets/${selectedTicket.id}/approve-lesson`, {
        method: 'POST',
        body: JSON.stringify({
          title: lessonApproveTitle.trim() || null,
          verified_root_cause: closeRootCause.trim() || null,
          successful_fix_summary: closeSuccessFix.trim() || null,
          failed_fixes_summary: closeFailedFixes.trim() || null,
        }),
      });
      await onReloadAll(selectedTicket.id);
      onSetToast(
        `Đã phê duyệt chính thức Thẻ bài học #${res.lesson_card_id} vào Kho Tri Thức (READY) & hoàn tất 6/6 bước Hồ sơ ${selectedTicket.code}!`,
      );
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  // ===========================================================================
  // CHẾ ĐỘ 1: SỔ HỒ SƠ KPH (Trình bày đồng bộ với Sổ Báo cáo Chất lượng)
  // ===========================================================================
  if (subView === 'book' || !selectedTicket) {
    const hasFilters = Boolean(
      filterSource ||
        filterStep ||
        filterWorkshopId ||
        filterDateFrom ||
        filterDateTo ||
        searchQuery,
    );

    return (
      <div className="space-y-4">
        {/* Form Mở Hồ sơ KPH mới (hỗ trợ kế thừa tự động) */}
        {canManage && showCreateModal && (
          <form
            onSubmit={handleCreateStandaloneTicket}
            className="bg-white rounded-xl border border-indigo-200 shadow-sm p-5 space-y-3.5 text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-sm text-slate-900 flex items-center gap-1.5">
                <FilePlus2 className="w-4 h-4 text-[#4F46E5]" />
                Mở Hồ sơ KPH mới (Tự động kế thừa dữ liệu vào Bước 1)
              </h3>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="text-slate-400 hover:text-slate-700 min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 sm:p-1 inline-flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Nguồn phát sinh *
                </label>
                <select
                  value={newSourceType}
                  onChange={(e) => {
                    setNewSourceType(e.target.value);
                    setInheritBucketKey('');
                    setInheritComplaintId('');
                  }}
                  className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
                >
                  {Object.entries(KPH_SOURCE_TYPE_LABELS).map(([k, lbl]) => (
                    <option key={k} value={k}>
                      {lbl}
                    </option>
                  ))}
                </select>
              </div>

              {newSourceType === 'INTERNAL' && (
                <div className="md:col-span-2">
                  <label className="block font-semibold text-indigo-900 mb-1">
                    Kế thừa nhanh từ Bảng tổng hợp lỗi (không phải nhập lại)
                  </label>
                  <select
                    value={inheritBucketKey}
                    onChange={(e) => handleSelectInheritBucket(e.target.value)}
                    className="w-full border border-indigo-300 rounded-lg px-2.5 py-1.5 bg-indigo-50/40 text-slate-900"
                  >
                    <option value="">
                      -- Chọn dòng lỗi từ Bảng tổng hợp lỗi để tự động điền (hoặc chọn thủ công bên dưới) --
                    </option>
                    {buckets.map((b) => (
                      <option
                        key={`${b.product_id}:${b.defect_type_id}`}
                        value={`${b.product_id}:${b.defect_type_id}`}
                      >
                        {b.product_code} — {b.product_name} | Lỗi: {b.defect_name} ({b.total_affected_qty} SP ·{' '}
                        {b.workshops_seen.join(', ')})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {newSourceType === 'CUSTOMER_COMPLAINT' && (
                <div className="md:col-span-2">
                  <label className="block font-semibold text-rose-900 mb-1">
                    Kế thừa nhanh từ Sổ Khiếu nại khách hàng (không phải nhập lại)
                  </label>
                  <select
                    value={inheritComplaintId}
                    onChange={(e) => handleSelectInheritComplaint(e.target.value)}
                    className="w-full border border-rose-300 rounded-lg px-2.5 py-1.5 bg-rose-50/40 text-slate-900"
                  >
                    <option value="">
                      -- Chọn phiếu Khiếu nại khách hàng để kế thừa toàn bộ thông tin --
                    </option>
                    {complaints.map((c) => (
                      <option key={c.id} value={String(c.id)}>
                        {c.code} ({formatIsoDateVn(c.received_date)}) — {c.product.code} {c.product.name} | Lỗi:{' '}
                        {c.defect_type.name}
                        {c.complaint_qty !== null ? ` (${c.complaint_qty} SP)` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Sản phẩm *</label>
                <select
                  required
                  value={newProductId}
                  onChange={(e) => setNewProductId(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
                >
                  <option value="">-- Chọn sản phẩm --</option>
                  {products.map((p) => (
                    <option key={p.id} value={String(p.id)}>
                      {p.code} — {p.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-600 mb-1">
                  Triệu chứng / Loại lỗi *
                </label>
                <select
                  required
                  value={newDefectId}
                  onChange={(e) => setNewDefectId(e.target.value)}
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
                <label className="block font-semibold text-slate-600 mb-1">
                  Phân xưởng phát hiện
                </label>
                <select
                  value={newWorkshopId}
                  onChange={(e) => setNewWorkshopId(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
                >
                  <option value="">-- Tự động / Chung --</option>
                  {allWorkshops.map((w) => (
                    <option key={w.id} value={String(w.id)}>
                      {w.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-600 mb-1">
                  SL bị ảnh hưởng (SP)
                </label>
                <input
                  type="number"
                  min={0}
                  value={newAffectedQty}
                  onChange={(e) => setNewAffectedQty(e.target.value)}
                  placeholder="Để trống để tự cộng từ báo cáo"
                  className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="block font-semibold text-slate-600 mb-1">
                  Mã mẻ / Lô / PO
                </label>
                <input
                  value={newBatchRef}
                  onChange={(e) => setNewBatchRef(e.target.value)}
                  placeholder="Tự lấy mã mẻ hoặc nhập PO..."
                  className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block font-semibold text-slate-600 mb-1">
                  Mô tả bối cảnh phát sinh / Nội dung phản ánh
                </label>
                <textarea
                  rows={2}
                  value={newSourceNote}
                  onChange={(e) => setNewSourceNote(e.target.value)}
                  placeholder="Tự động kế thừa từ Bảng tổng hợp lỗi / Khiếu nại KH hoặc ghi rõ bối cảnh..."
                  className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white resize-y"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="min-h-[44px] sm:min-h-0 inline-flex items-center justify-center px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 font-semibold hover:bg-slate-50"
              >
                Hủy
              </button>
              <button
                type="submit"
                className="min-h-[44px] sm:min-h-0 inline-flex items-center justify-center bg-[#4F46E5] hover:bg-[#4338CA] text-white font-semibold px-4 py-1.5 rounded-lg"
              >
                Tạo &amp; Mở Chi tiết Hồ sơ KPH
              </button>
            </div>
          </form>
        )}

        {/* DẢI 5 THẺ THỐNG KÊ BÊN TRÊN (Tương tự Sổ Báo cáo Chất lượng) */}
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3.5">
          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
            <div className="text-[11px] font-semibold text-slate-500">
              Tổng số Hồ sơ KPH
            </div>
            <div className="text-2xl font-extrabold text-slate-900 mt-1 tabular-nums">
              {bookStats.totalCount}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              {bookStats.totalAffectedQty.toLocaleString('vi-VN')} SP bị ảnh hưởng
            </div>
          </div>

          <div className="bg-blue-50/70 rounded-xl border border-blue-200 p-4 shadow-xs">
            <div className="text-[11px] font-bold text-blue-900 flex items-center gap-1">
              <Sparkles className="w-3.5 h-3.5" /> Dự thảo &amp; Chờ duyệt (B1–B3)
            </div>
            <div className="text-2xl font-extrabold text-blue-700 mt-1 tabular-nums">
              {bookStats.step1To3Count}
            </div>
            <div className="text-[11px] text-blue-800/80 mt-0.5">
              Mở mới, tham vấn AI &amp; chờ họp chốt
            </div>
          </div>

          <div className="bg-amber-50/70 rounded-xl border border-amber-200 p-4 shadow-xs">
            <div className="text-[11px] font-bold text-amber-900 flex items-center gap-1">
              <Wrench className="w-3.5 h-3.5" /> Đang triển khai HĐKP (B4)
            </div>
            <div className="text-2xl font-extrabold text-amber-700 mt-1 tabular-nums">
              {bookStats.step4Count}
            </div>
            <div className="text-[11px] text-amber-900/80 mt-0.5">
              {bookStats.pendingHdcnCount > 0
                ? `${bookStats.pendingHdcnCount} mã chờ ban hành lại HDCN`
                : 'Theo dõi kết quả các version v1, v2...'}
            </div>
          </div>

          <div className="bg-indigo-50/70 rounded-xl border border-indigo-200 p-4 shadow-xs">
            <div className="text-[11px] font-bold text-indigo-900 flex items-center gap-1">
              <Layers className="w-3.5 h-3.5" /> Báo cáo &amp; Chờ duyệt KB (B5–B6)
            </div>
            <div className="text-2xl font-extrabold text-indigo-700 mt-1 tabular-nums">
              {bookStats.step5To6Count}
            </div>
            <div className="text-[11px] text-indigo-800/80 mt-0.5">
              Lập báo cáo PDF &amp; trình duyệt bài học
            </div>
          </div>

          <div className="bg-emerald-50/70 rounded-xl border border-emerald-200 p-4 shadow-xs col-span-2 lg:col-span-1">
            <div className="text-[11px] font-bold text-emerald-800 flex items-center gap-1">
              <CheckCircle2 className="w-3.5 h-3.5" /> Đã đóng &amp; Nạp Tri thức
            </div>
            <div className="text-2xl font-extrabold text-emerald-700 mt-1 tabular-nums">
              {bookStats.closedCount}{' '}
              <span className="text-xs font-semibold">({bookStats.closedPct}%)</span>
            </div>
            <div className="text-[11px] text-emerald-800/80 mt-0.5">
              Hoàn tất 6/6 bước · Đã vào Kho Tri Thức
            </div>
          </div>
        </div>

        {/* KHUNG BỘ LỌC + TÙY CHỈNH TRƯỜNG DỮ LIỆU + BẢNG SỔ HỒ SƠ KPH */}
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-visible">
          <div className="p-4 border-b border-slate-200 flex flex-wrap items-end justify-between gap-3">
            <div className="flex flex-wrap items-end gap-2.5 w-full lg:w-auto">
              <div className="w-full sm:w-auto">
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Nguồn phát sinh
                </label>
                <select
                  aria-label="Lọc theo nguồn phát sinh"
                  value={filterSource}
                  onChange={(e) => setFilterSource(e.target.value)}
                  className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs font-medium bg-white text-slate-900 w-full sm:w-auto"
                >
                  <option value="">Tất cả nguồn</option>
                  {Object.entries(KPH_SOURCE_TYPE_LABELS).map(([k, lbl]) => (
                    <option key={k} value={k}>
                      {lbl}
                    </option>
                  ))}
                </select>
              </div>

              <div className="w-full sm:w-auto">
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Bước triển khai
                </label>
                <select
                  aria-label="Lọc theo bước triển khai"
                  value={filterStep}
                  onChange={(e) => setFilterStep(e.target.value)}
                  className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs font-medium bg-white text-slate-900 w-full sm:w-auto"
                >
                  <option value="">Tất cả bước (1–6 &amp; Hoàn tất)</option>
                  <option value="1">Bước 1 · Mở Hồ sơ KPH</option>
                  <option value="2">Bước 2 · Bản Dự thảo NCCN</option>
                  <option value="3">Bước 3 · Phê duyệt NN &amp; BPKP</option>
                  <option value="4">Bước 4 · Triển khai HĐKP (v1, v2...)</option>
                  <option value="5">Bước 5 · Lập Báo cáo &amp; Ghi Bài học</option>
                  <option value="6">Bước 6 · Trình duyệt Bài học KB</option>
                  <option value="7">Hoàn tất · Đã nạp Kho Tri Thức</option>
                </select>
              </div>

              <div className="w-full sm:w-auto">
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Phân xưởng
                </label>
                <select
                  aria-label="Lọc theo phân xưởng"
                  value={filterWorkshopId}
                  onChange={(e) => setFilterWorkshopId(e.target.value)}
                  className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs font-medium bg-white text-slate-900 w-full sm:w-auto"
                >
                  <option value="">Tất cả phân xưởng</option>
                  {allWorkshops.map((w) => (
                    <option key={w.id} value={String(w.id)}>
                      {w.name}
                    </option>
                  ))}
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
                  Từ ngày mở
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
                  Đến ngày mở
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
                    placeholder="Mã KPH, mã SP, tên SP, khách, lỗi..."
                    className="border border-slate-300 rounded-lg pl-8 pr-3 py-1.5 text-xs w-full sm:w-56 bg-white focus:outline-none focus:border-[#4F46E5]"
                  />
                </div>
              </div>

              {hasFilters && (
                <button
                  type="button"
                  onClick={() => {
                    setFilterSource('');
                    setFilterStep('');
                    setFilterWorkshopId('');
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
                onClick={handleRefreshBook}
                className="border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 text-slate-500 ${loadingRefresh ? 'animate-spin' : ''}`}
                />
                Làm mới
              </button>

              {/* Popover Thêm / Bớt cột hiển thị (đồng bộ Sổ Báo cáo Chất lượng) */}
              <div className="relative" ref={colMenuRef}>
                <button
                  type="button"
                  onClick={() => setColMenuOpen((v) => !v)}
                  className="border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 shadow-2xs"
                >
                  <Columns3 className="w-3.5 h-3.5 text-[#4F46E5]" />
                  <span>
                    Trường dữ liệu ({visibleCols.size}/{KPH_BOOK_COLUMNS.length})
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
                            persistVisibleCols(new Set(KPH_BOOK_COLUMNS.map((c) => c.key)))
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
                                KPH_BOOK_COLUMNS.filter((c) => c.defaultVisible).map(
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
                      {KPH_BOOK_COLUMNS.map((col) => (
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
                  onClick={() => setShowCreateModal((prev) => !prev)}
                  className="bg-[#4F46E5] hover:bg-[#4338CA] text-white px-3.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 shadow-2xs transition"
                >
                  <FilePlus2 className="w-3.5 h-3.5" />
                  Mở Hồ sơ KPH mới
                </button>
              )}
            </div>
          </div>

          {/* BẢNG SỔ HỒ SƠ KPH / THẺ MOBILE (< 768px) */}
          {isMobile ? (
            <div className="p-3 space-y-3">
              {filteredTickets.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-400">
                  Không có Hồ sơ KPH nào khớp với bộ lọc hiện tại.
                </div>
              ) : (
                filteredTickets.map((t) => {
                  const step = computeKphActiveStep(t);
                  const latestRec = t.recommendations[t.recommendations.length - 1];
                  const isClosed = step === 7;
                  return (
                    <article
                      key={t.id}
                      className="rounded-xl border p-3.5 space-y-2.5 text-xs"
                      style={{
                        backgroundColor: 'var(--vico-bg-surface)',
                        borderColor: 'var(--vico-border)',
                      }}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => openTicketDetail(t)}
                            className="vico-hit font-mono font-bold text-[#4F46E5] hover:underline whitespace-nowrap"
                          >
                            {t.code}
                          </button>
                          <span className="font-mono text-[11px] text-slate-600 whitespace-nowrap tabular-nums">
                            {formatIsoDateVn(t.created_at)}
                          </span>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10.5px] font-semibold whitespace-nowrap ${
                            t.source_type === 'CUSTOMER_COMPLAINT'
                              ? 'bg-rose-100 text-rose-800'
                              : t.source_type === 'AUDIT'
                                ? 'bg-violet-100 text-violet-800'
                                : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          {formatKphSourceType(t.source_type)}
                        </span>
                      </div>

                      <div className="space-y-1">
                        <div className="flex flex-wrap items-baseline gap-1.5">
                          <span className="font-mono font-bold text-blue-700 whitespace-nowrap">
                            {t.product.code}
                          </span>
                          <button
                            type="button"
                            onClick={() => openTicketDetail(t)}
                            className="vico-hit font-semibold text-slate-900 hover:text-[#4F46E5] text-left whitespace-normal break-words leading-snug"
                          >
                            {t.product.name}
                          </button>
                        </div>
                        <div className="text-[11.5px] text-slate-600 whitespace-normal break-words leading-snug">
                          {t.product.customer?.name ? `KH: ${t.product.customer.name} · ` : ''}
                          Mác: {t.product.steel_grade || '—'} · PX:{' '}
                          {t.workshop_unit?.name || 'Theo báo cáo'}
                        </div>
                      </div>

                      <div className="rounded-lg bg-rose-50/70 border border-rose-200/80 px-2.5 py-2 space-y-1">
                        <div className="font-semibold text-rose-800 whitespace-normal break-words leading-snug">
                          Lỗi: {t.symptom_defect_type.name}
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
                          <span className="font-mono whitespace-normal break-words">
                            Mẻ/PO: {t.batch_or_po_ref || '—'}
                          </span>
                          <span className="font-mono font-bold text-slate-900 whitespace-nowrap tabular-nums">
                            {t.affected_qty !== null ? `${t.affected_qty} SP` : '—'}
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap ${
                            isClosed
                              ? 'bg-[#ECFDF3] text-[#027A48]'
                              : step === 6 || step === 5
                                ? 'bg-[#FFFAEB] text-[#B54708]'
                                : 'bg-[#EEF2FF] text-[#4338CA]'
                          }`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              isClosed
                                ? 'bg-[#12B76A]'
                                : step === 6 || step === 5
                                  ? 'bg-[#F79009]'
                                  : 'bg-[#4F46E5]'
                            }`}
                          />
                          {formatKph6StepLabel(t)}
                        </span>

                        {latestRec && (
                          <span className="inline-flex items-center gap-1 font-mono font-semibold text-slate-800 text-[11px]">
                            <span className="px-1.5 py-0.5 rounded bg-slate-100">
                              v{latestRec.version_no}
                            </span>
                            <span className="font-sans text-slate-500">
                              ({formatEffectivenessStatus(latestRec.effectiveness_status)})
                            </span>
                          </span>
                        )}
                      </div>

                      {(latestRec?.action_owner || latestRec?.due_date) && (
                        <div className="text-[11px] text-slate-600 whitespace-normal break-words leading-snug">
                          Chủ trì: <strong className="text-slate-800">{latestRec?.action_owner || '—'}</strong>
                          {latestRec?.due_date ? ` · Hạn ${formatIsoDateVn(latestRec.due_date)}` : ''}
                        </div>
                      )}

                      <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openTicketDetail(t)}
                          className="vico-btn-tonal min-h-[44px] flex-1 px-3 py-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                        >
                          {canModifyTicket(t) ? (
                            <>
                              <Pencil className="w-3.5 h-3.5" />
                              <span>Sửa chi tiết</span>
                            </>
                          ) : (
                            <>
                              <Eye className="w-3.5 h-3.5" />
                              <span>Xem chi tiết</span>
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          disabled={printingId === t.id}
                          onClick={() => handlePrintTicket(t)}
                          className="vico-btn-secondary min-h-[44px] px-3 py-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          <span>{printingId === t.id ? 'Nạp...' : 'In A4'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownloadTicketPdf(t)}
                          className="vico-btn-secondary min-h-[44px] px-3 py-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>PDF</span>
                        </button>
                        {canModifyTicket(t) && (
                          <button
                            type="button"
                            onClick={() => setDeletingTicket(t)}
                            className="min-h-[44px] px-3 py-2 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Xóa</span>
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
                  {KPH_BOOK_COLUMNS.filter((c) => visibleCols.has(c.key)).map((col) => (
                    <th key={col.key} className="py-2.5 px-3 font-bold whitespace-nowrap">
                      {col.label}
                    </th>
                  ))}
                  <th className="py-2.5 px-3 font-bold text-right whitespace-nowrap sticky right-0 z-20 bg-slate-100 dark:bg-[#1E2430] border-l border-slate-200/80 shadow-[-4px_0_8px_-4px_rgba(15,23,42,0.08)]">
                    Thao tác
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredTickets.map((t) => {
                  const step = computeKphActiveStep(t);
                  const latestRec = t.recommendations[t.recommendations.length - 1];
                  const isClosed = step === 7;
                  return (
                    <tr key={t.id} className="hover:bg-slate-50/80 transition">
                      {visibleCols.has('code') && (
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openTicketDetail(t)}
                            className="vico-hit font-mono font-bold text-[#4F46E5] hover:underline"
                          >
                            {t.code}
                          </button>
                        </td>
                      )}

                      {visibleCols.has('created_at') && (
                        <td className="py-2.5 px-3 font-mono text-slate-800 whitespace-nowrap">
                          {formatIsoDateVn(t.created_at)}
                        </td>
                      )}

                      {visibleCols.has('product_code') && (
                        <td className="py-2.5 px-3 font-mono font-bold text-blue-700 whitespace-nowrap">
                          {t.product.code}
                        </td>
                      )}

                      {visibleCols.has('title_product') && (
                        <td className="py-2.5 px-3 min-w-[160px] max-w-[240px] whitespace-normal break-words leading-snug">
                          <button
                            type="button"
                            onClick={() => openTicketDetail(t)}
                            title={`${t.product.name} · CN: ${t.product.casting_process}`}
                            className="vico-hit font-semibold text-slate-900 hover:text-[#4F46E5] transition-colors block text-left whitespace-normal break-words leading-snug"
                          >
                            {t.product.name}
                          </button>
                        </td>
                      )}

                      {visibleCols.has('steel_grade') && (
                        <td
                          className="py-2.5 px-3 text-slate-600 min-w-[120px] max-w-[180px] whitespace-normal break-words leading-snug"
                          title={t.product.steel_grade}
                        >
                          {t.product.steel_grade || '—'}
                        </td>
                      )}

                      {visibleCols.has('customer') && (
                        <td
                          className="py-2.5 px-3 text-slate-700 min-w-[140px] max-w-[200px] whitespace-normal break-words leading-snug"
                          title={t.product.customer?.name || '—'}
                        >
                          {t.product.customer?.name || '—'}
                        </td>
                      )}

                      {visibleCols.has('defect') && (
                        <td
                          className="py-2.5 px-3 font-semibold text-rose-800 min-w-[160px] max-w-[240px] whitespace-normal break-words leading-snug"
                          title={t.symptom_defect_type.name}
                        >
                          {t.symptom_defect_type.name}
                        </td>
                      )}

                      {visibleCols.has('source_type') && (
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10.5px] font-semibold ${
                              t.source_type === 'CUSTOMER_COMPLAINT'
                                ? 'bg-rose-100 text-rose-800'
                                : t.source_type === 'AUDIT'
                                  ? 'bg-violet-100 text-violet-800'
                                  : 'bg-slate-100 text-slate-700'
                            }`}
                          >
                            {formatKphSourceType(t.source_type)}
                          </span>
                        </td>
                      )}

                      {visibleCols.has('workshop') && (
                        <td className="py-2.5 px-3 text-slate-700 min-w-[120px] whitespace-normal break-words leading-snug">
                          {t.workshop_unit?.name || 'Theo báo cáo'}
                        </td>
                      )}

                      {visibleCols.has('batch_ref') && (
                        <td className="py-2.5 px-3 font-mono text-slate-600 min-w-[120px] max-w-[200px] whitespace-normal break-words leading-snug">
                          {t.batch_or_po_ref || '—'}
                        </td>
                      )}

                      {visibleCols.has('affected_qty') && (
                        <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900 whitespace-nowrap">
                          {t.affected_qty !== null ? `${t.affected_qty} SP` : '—'}
                        </td>
                      )}

                      {visibleCols.has('version') && (
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          {latestRec ? (
                            <span className="inline-flex items-center gap-1 font-mono font-semibold text-slate-800">
                              <span className="px-1.5 py-0.5 rounded bg-slate-100">
                                v{latestRec.version_no}
                              </span>
                              <span className="text-[10.5px] font-sans text-slate-500">
                                ({formatEffectivenessStatus(latestRec.effectiveness_status)})
                              </span>
                            </span>
                          ) : (
                            <span className="text-slate-400">Chưa có</span>
                          )}
                        </td>
                      )}

                      {visibleCols.has('step_status') && (
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                              isClosed
                                ? 'bg-[#ECFDF3] text-[#027A48]'
                                : step === 6 || step === 5
                                  ? 'bg-[#FFFAEB] text-[#B54708]'
                                  : 'bg-[#EEF2FF] text-[#4338CA]'
                            }`}
                          >
                            <span
                              className={`w-1.5 h-1.5 rounded-full ${
                                isClosed
                                  ? 'bg-[#12B76A]'
                                  : step === 6 || step === 5
                                    ? 'bg-[#F79009]'
                                    : 'bg-[#4F46E5]'
                              }`}
                            />
                            {formatKph6StepLabel(t)}
                          </span>
                        </td>
                      )}

                      {visibleCols.has('owner_due') && (
                        <td className="py-2.5 px-3 text-slate-600 min-w-[130px] whitespace-normal break-words leading-snug">
                          {latestRec?.action_owner || '—'}
                          {latestRec?.due_date ? ` (${formatIsoDateVn(latestRec.due_date)})` : ''}
                        </td>
                      )}

                      {/* Cột Thao tác: Sửa (Chi tiết), In, Xóa */}
                      <td className="py-2 px-3 text-right whitespace-nowrap sticky right-0 z-10 bg-white dark:bg-[#161B26] border-l border-slate-200/80 shadow-[-4px_0_8px_-4px_rgba(15,23,42,0.08)]">
                        <div className="inline-flex items-center gap-1.5" data-kph-row-menu>
                          <button
                            type="button"
                            onClick={() => openTicketDetail(t)}
                            title={
                              canModifyTicket(t)
                                ? 'Mở & chỉnh sửa chi tiết 6 bước Hồ sơ KPH'
                                : 'Xem chi tiết 6 bước Hồ sơ KPH'
                            }
                            className="vico-btn-tonal px-2.5 py-1 rounded-md text-xs font-semibold inline-flex items-center gap-1"
                          >
                            {canModifyTicket(t) ? (
                              <>
                                <Pencil className="w-3.5 h-3.5" />
                                <span>Sửa</span>
                              </>
                            ) : (
                              <>
                                <Eye className="w-3.5 h-3.5" />
                                <span>Xem</span>
                              </>
                            )}
                          </button>

                          <div className="relative inline-block">
                            <button
                              type="button"
                              aria-label={`Thao tác khác cho ${t.code}`}
                              aria-expanded={bookRowMenuId === t.id}
                              onClick={(ev) => {
                                ev.stopPropagation();
                                setBookRowMenuId((prev) => (prev === t.id ? null : t.id));
                              }}
                              className="vico-btn-secondary w-7 h-7 rounded-md inline-flex items-center justify-center"
                            >
                              <MoreHorizontal className="w-3.5 h-3.5" />
                            </button>

                            {bookRowMenuId === t.id && (
                              <div
                                role="menu"
                                className="absolute right-0 mt-1 w-40 rounded-xl border py-1 z-40 text-left"
                                style={{
                                  backgroundColor: 'var(--vico-bg-surface)',
                                  borderColor: 'var(--vico-border)',
                                  boxShadow: 'var(--vico-shadow-md)',
                                }}
                              >
                                <button
                                  type="button"
                                  role="menuitem"
                                  disabled={printingId === t.id}
                                  onClick={() => {
                                    setBookRowMenuId(null);
                                    handlePrintTicket(t);
                                  }}
                                  className="w-full px-3 py-1.5 text-xs font-medium flex items-center gap-2 hover:bg-slate-100 disabled:opacity-50"
                                  style={{ color: 'var(--vico-text-primary)' }}
                                >
                                  <Printer className="w-3.5 h-3.5" />
                                  <span>{printingId === t.id ? 'Đang nạp...' : 'In A4'}</span>
                                </button>
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => {
                                    setBookRowMenuId(null);
                                    handleDownloadTicketPdf(t);
                                  }}
                                  className="w-full px-3 py-1.5 text-xs font-medium flex items-center gap-2 hover:bg-slate-100"
                                  style={{ color: 'var(--vico-text-primary)' }}
                                >
                                  <Download className="w-3.5 h-3.5" />
                                  <span>Tải PDF</span>
                                </button>
                                {canModifyTicket(t) && (
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                      setBookRowMenuId(null);
                                      setDeletingTicket(t);
                                    }}
                                    className="w-full px-3 py-1.5 text-xs font-semibold flex items-center gap-2 hover:bg-rose-50"
                                    style={{ color: 'var(--vico-danger-text)' }}
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                    <span>Xóa</span>
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      </td>
                    </tr>
                  );
                })}

                {filteredTickets.length === 0 && (
                  <tr>
                    <td
                      colSpan={visibleCols.size + 1}
                      className="py-10 text-center text-slate-400"
                    >
                      Không có Hồ sơ KPH nào khớp với bộ lọc hiện tại.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          )}
        </div>

        <ConfirmReasonModal
          open={deletingTicket !== null}
          title="Xác nhận xóa Hồ sơ KPH"
          description={
            deletingTicket
              ? `Bạn có chắc chắn muốn xóa Hồ sơ KPH ${deletingTicket.code} (${deletingTicket.product.code} — ${deletingTicket.product.name})?`
              : undefined
          }
          confirmLabel="Xóa Hồ sơ"
          variant="destructive"
          reasonRequired={false}
          loading={deletingLoading}
          onConfirm={handleConfirmDeleteTicket}
          onCancel={() => {
            if (!deletingLoading) setDeletingTicket(null);
          }}
        />
      </div>
    );
  }

  // ===========================================================================
  // CHẾ ĐỘ 2: TRANG CHI TIẾT HỒ SƠ KPH — 6 BƯỚC TÁCH THẺ RIÊNG & HIGHLIGHT BƯỚC ĐANG TRIỂN KHAI
  // ===========================================================================
  const activeStep = computeKphActiveStep(selectedTicket);
  const isClosed = selectedTicket.status === 'CLOSED_EFFECTIVE';
  const isPendingLesson = selectedTicket.status === 'PENDING_LESSON_APPROVAL';
  const driveFolderRef =
    selectedTicket.product.drive_folder_ref ||
    `${selectedTicket.product.customer?.name || 'Khách hàng'}/${selectedTicket.product.code} - ${selectedTicket.product.name}`;

  const getStepCardClasses = (stepNo: number): string => {
    if (stepNo === activeStep) {
      return 'bg-white rounded-xl border-2 border-[#4F46E5] ring-4 ring-[#4F46E5]/10 shadow-md p-3.5 sm:p-5 space-y-4 text-xs transition-all';
    }
    if (stepNo < activeStep) {
      return 'bg-white rounded-xl border border-emerald-200/90 shadow-2xs p-3.5 sm:p-5 space-y-3.5 text-xs transition-all';
    }
    return 'bg-slate-50/75 rounded-xl border border-slate-200 p-3.5 sm:p-5 space-y-3.5 text-xs opacity-90 transition-all';
  };

  const renderStepStateBadge = (stepNo: number) => {
    if (stepNo === activeStep) {
      return (
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#4F46E5] text-white text-[11px] font-bold shadow-2xs">
          <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
          Đang triển khai (Bước {stepNo}/6)
        </span>
      );
    }
    if (stepNo < activeStep) {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 text-[11px] font-semibold">
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
          Đã hoàn thành
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-500 text-[11px] font-medium">
        Chờ thực hiện
      </span>
    );
  };

  return (
    <div className="space-y-4">
      {/* THẺ HEADER ĐIỀU HƯỚNG & ĐỊNH DANH HỒ SƠ KPH */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
          <button
            type="button"
            onClick={() => setSubView('book')}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 hover:text-[#4F46E5] transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            Quay lại danh sách Hồ sơ KPH ({tickets.length} hồ sơ)
          </button>

          <div className="flex flex-wrap items-center gap-2">
            {canViewDossier && onJumpToProductDossier && (
              <button
                type="button"
                onClick={() => onJumpToProductDossier(selectedTicket.product_id)}
                className="vico-btn-secondary inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg"
              >
                <FolderSearch className="w-3.5 h-3.5" />
                Hồ sơ Kỹ thuật SP
              </button>
            )}

            <div className="relative" ref={detailMenuRef}>
              <button
                type="button"
                aria-expanded={detailMenuOpen}
                aria-label="Thao tác Hồ sơ KPH"
                onClick={() => setDetailMenuOpen((prev) => !prev)}
                className="vico-btn-secondary inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg"
              >
                <MoreHorizontal className="w-3.5 h-3.5" />
                <span>Thao tác</span>
              </button>

              {detailMenuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 mt-1.5 w-48 rounded-xl border py-1 z-40"
                  style={{
                    backgroundColor: 'var(--vico-bg-surface)',
                    borderColor: 'var(--vico-border)',
                    boxShadow: 'var(--vico-shadow-md)',
                  }}
                >
                  <button
                    type="button"
                    role="menuitem"
                    disabled={printingId === selectedTicket.id}
                    onClick={() => {
                      setDetailMenuOpen(false);
                      handlePrintTicket(selectedTicket);
                    }}
                    className="w-full px-3 py-2 text-xs font-medium flex items-center gap-2 hover:bg-slate-100 disabled:opacity-50"
                    style={{ color: 'var(--vico-text-primary)' }}
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>{printingId === selectedTicket.id ? 'Đang nạp in...' : 'In Hồ sơ'}</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setDetailMenuOpen(false);
                      handleDownloadTicketPdf(selectedTicket);
                    }}
                    className="w-full px-3 py-2 text-xs font-medium flex items-center gap-2 hover:bg-slate-100"
                    style={{ color: 'var(--vico-text-primary)' }}
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Tải PDF</span>
                  </button>
                  {canModifyTicket(selectedTicket) && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setDetailMenuOpen(false);
                        setDeletingTicket(selectedTicket);
                      }}
                      className="w-full px-3 py-2 text-xs font-semibold flex items-center gap-2 hover:bg-rose-50"
                      style={{ color: 'var(--vico-danger-text)' }}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Xóa Hồ sơ KPH</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono font-extrabold text-base text-[#4F46E5]">
                {selectedTicket.code}
              </span>
              <h2 className="font-bold text-base text-slate-900">
                {selectedTicket.product.code} — {selectedTicket.product.name} (
                {selectedTicket.product.steel_grade})
              </h2>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="px-2 py-0.5 rounded bg-rose-50 text-rose-800 border border-rose-200 font-semibold">
                Lỗi: {selectedTicket.symptom_defect_type.name}
              </span>
              <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-semibold">
                Nguồn: {formatKphSourceType(selectedTicket.source_type)}
              </span>
              {selectedTicket.product.customer && (
                <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                  KH: {selectedTicket.product.customer.name}
                </span>
              )}
              {selectedTicket.workshop_unit && (
                <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                  PX: {selectedTicket.workshop_unit.name}
                </span>
              )}
              <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-800 font-semibold">
                Công nghệ: {selectedTicket.product.casting_process}
              </span>
            </div>
          </div>

          <span
            className={`px-3 py-1 rounded-full text-xs font-bold ${
              isClosed
                ? 'bg-emerald-100 text-emerald-900 border border-emerald-300'
                : 'bg-[#EEF2FF] text-[#4F46E5] border border-[#C7D2FE]'
            }`}
          >
            {formatKph6StepLabel(selectedTicket)}
          </span>
        </div>
      </div>

      {/* THẺ RIÊNG BIỆT CHO THANH TIẾN TRÌNH 6 BƯỚC (Tách riêng theo ảnh yêu cầu) */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-bold text-slate-800">
            Tiến trình thực hiện Hồ sơ KPH (6 Bước khép kín)
          </span>
          <span className="text-[11px] text-slate-500">
            Bấm vào từng bước để di chuyển nhanh đến phần nội dung tương ứng
          </span>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2.5">
          {KPH_STEPS_META.map((step) => {
            const done = activeStep > step.no;
            const active = activeStep === step.no;
            return (
              <button
                key={step.no}
                type="button"
                onClick={() => {
                  setOpenSteps((prev) => {
                    const next = new Set(prev);
                    next.add(step.no);
                    return next;
                  });
                  window.requestAnimationFrame(() => {
                    document
                      .getElementById(`kph-step-${step.no}`)
                      ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  });
                }}
                className={`text-left rounded-xl p-3 transition-all ${
                  active
                    ? 'bg-[#EEF2FF] border-2 border-[#4F46E5] text-[#101828] shadow-sm ring-2 ring-[#4F46E5]/20'
                    : done
                      ? 'bg-emerald-50/90 border border-emerald-200 text-emerald-950 hover:bg-emerald-100/70'
                      : 'bg-slate-50 border border-slate-200 text-slate-500 hover:bg-slate-100'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span
                    className={`text-xs font-extrabold ${
                      active ? 'text-[#4F46E5]' : done ? 'text-emerald-900' : 'text-slate-600'
                    }`}
                  >
                    {step.title}
                  </span>
                  {done && <span className="text-emerald-700 font-bold text-xs">✓</span>}
                  {active && (
                    <span className="px-1.5 py-0.5 rounded-full bg-[#4F46E5] text-white text-[9.5px] font-bold">
                      Đang làm
                    </span>
                  )}
                </div>
                <div
                  className={`text-[11px] mt-1 leading-snug ${
                    active ? 'font-semibold text-slate-900' : ''
                  }`}
                >
                  {step.sub}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* =====================================================================
          BƯỚC 1: MỞ HỒ SƠ KPH (Kế thừa tự động từ Bảng tổng hợp lỗi / Khiếu nại KH)
      ===================================================================== */}
      <div id="kph-step-1" className={getStepCardClasses(1)}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => toggleStepOpen(1)}
            aria-expanded={openSteps.has(1)}
            aria-controls="kph-step-1-body"
            className="flex items-center gap-2 text-left group"
          >
            {openSteps.has(1) ? (
              <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
            ) : (
              <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
            )}
            <FileText className="w-4 h-4 text-[#4F46E5] shrink-0" />
            <h3 className="font-bold text-sm text-slate-900 group-hover:text-[#4F46E5] transition-colors">
              Bước 1 — Mở Hồ sơ KPH (Thông tin kế thừa)
            </h3>
          </button>
          <div className="flex items-center gap-2">
            {canManage && !isClosed && !editingStep1 && (
              <button
                type="button"
                onClick={() => {
                  setOpenSteps((prev) => new Set(prev).add(1));
                  setEditingStep1(true);
                }}
                className="vico-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-semibold text-[11px]"
              >
                <Pencil className="w-3 h-3" />
                Chỉnh sửa bổ sung
              </button>
            )}
            {renderStepStateBadge(1)}
          </div>
        </div>

        {openSteps.has(1) && (
          <div id="kph-step-1-body" className="space-y-3">
        {editingStep1 && canManage && !isClosed ? (
          <form
            onSubmit={(e) => handleSaveStep1Context(e, activeStep === 1)}
            className="bg-slate-50 rounded-lg border border-slate-200 p-4 space-y-3"
          >
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <div>
                <label className="block text-slate-700 font-semibold mb-1">
                  Nguồn phát sinh
                </label>
                <select
                  value={ctxSourceType}
                  onChange={(e) => setCtxSourceType(e.target.value)}
                  className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white"
                >
                  {Object.entries(KPH_SOURCE_TYPE_LABELS).map(([k, lbl]) => (
                    <option key={k} value={k}>
                      {lbl}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-slate-700 font-semibold mb-1">
                  Phân xưởng phát hiện
                </label>
                <select
                  value={ctxWorkshopId}
                  onChange={(e) => setCtxWorkshopId(e.target.value)}
                  className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white"
                >
                  <option value="">-- Theo báo cáo ngày --</option>
                  {allWorkshops.map((w) => (
                    <option key={w.id} value={String(w.id)}>
                      {w.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-slate-700 font-semibold mb-1">
                  Mã mẻ / Lô / PO
                </label>
                <input
                  value={ctxBatchRef}
                  onChange={(e) => setCtxBatchRef(e.target.value)}
                  placeholder="VD: ME-1024-A / KN-2026-001"
                  className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white"
                />
              </div>
              <div>
                <label className="block text-slate-700 font-semibold mb-1">
                  SL bị ảnh hưởng (SP)
                </label>
                <input
                  type="number"
                  min={0}
                  value={ctxAffectedQty}
                  onChange={(e) => setCtxAffectedQty(e.target.value)}
                  className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white"
                />
              </div>
            </div>

            <div>
              <label className="block text-slate-700 font-semibold mb-1">
                Nội dung bối cảnh phát sinh / Phản ánh kế thừa
              </label>
              <textarea
                rows={2}
                value={ctxSourceNote}
                onChange={(e) => setCtxSourceNote(e.target.value)}
                className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white resize-y"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingStep1(false)}
                className="vico-btn-secondary px-3 py-1.5 rounded-lg text-xs font-semibold"
              >
                Hủy
              </button>
              <button
                type="submit"
                className={`${activeStep === 1 ? 'vico-btn-primary' : 'vico-btn-tonal'} inline-flex items-center gap-1.5 text-xs font-semibold px-3.5 py-1.5 rounded-lg`}
              >
                <Save className="w-3.5 h-3.5" />
                {activeStep === 1 ? 'Lưu & Chuyển sang Bước 2' : 'Lưu cập nhật Bước 1'}
              </button>
            </div>
          </form>
        ) : (
          <div className="space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3 bg-slate-50/90 rounded-lg border border-slate-200 p-3.5">
              <div>
                <div className="text-[11px] text-slate-500">Nguồn kế thừa</div>
                <div className="font-bold text-slate-900 mt-0.5">
                  {formatKphSourceType(selectedTicket.source_type)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">Sản phẩm &amp; Khách hàng</div>
                <div className="font-bold text-slate-900 mt-0.5">
                  {selectedTicket.product.code} — {selectedTicket.product.name}
                  {selectedTicket.product.customer
                    ? ` (${selectedTicket.product.customer.name})`
                    : ''}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">Loại lỗi &amp; Phân xưởng</div>
                <div className="font-bold text-rose-800 mt-0.5">
                  {selectedTicket.symptom_defect_type.name} ·{' '}
                  <span className="text-slate-700 font-semibold">
                    {selectedTicket.workshop_unit?.name || 'Theo báo cáo ngày'}
                  </span>
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">Mẻ / Lô / PO &amp; SL ảnh hưởng</div>
                <div className="font-mono font-bold text-slate-900 mt-0.5 tabular-nums">
                  {selectedTicket.batch_or_po_ref || '—'} ·{' '}
                  {selectedTicket.affected_qty !== null
                    ? `${selectedTicket.affected_qty} SP`
                    : 'Theo báo cáo'}
                </div>
              </div>
              <div className="md:col-span-4 pt-2 border-t border-slate-200/80 whitespace-pre-line text-slate-700">
                <strong>Nội dung bối cảnh / Phản ánh kế thừa:</strong>{' '}
                {selectedTicket.source_note ||
                  'Đã kế thừa mã sản phẩm và loại lỗi từ dữ liệu chất lượng.'}
              </div>
            </div>

            {activeStep === 1 && canManage && !isClosed && (
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => handleSaveStep1Context(null, true)}
                  className="vico-btn-primary font-bold px-4 py-2 rounded-lg text-xs"
                >
                  Xác nhận thông tin Bước 1 → Chuyển sang Bước 2 (Bản Dự thảo NCCN)
                </button>
              </div>
            )}
          </div>
        )}
          </div>
        )}
      </div>

      {/* =====================================================================
          BƯỚC 2 (2b cũ): BẢN DỰ THẢO NCCN (Giữ nguyên tiện ích Copy Hồ sơ cho AI đọc Google Drive Local)
      ===================================================================== */}
      <div id="kph-step-2" className={getStepCardClasses(2)}>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <button
            type="button"
            onClick={() => toggleStepOpen(2)}
            aria-expanded={openSteps.has(2)}
            aria-controls="kph-step-2-body"
            className="text-left group"
          >
            <h3 className="font-bold text-sm text-slate-900 group-hover:text-[#4F46E5] transition-colors flex items-center gap-2">
              {openSteps.has(2) ? (
                <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
              ) : (
                <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
              )}
              <Sparkles className="w-4 h-4 text-[#4F46E5] shrink-0" />
              <span>Bước 2 — Bản Dự thảo NCCN (Tham vấn AI Local &amp; Đánh giá trước họp)</span>
            </h3>
            <p className="text-slate-500 mt-0.5 pl-6">
              Copy hồ sơ tóm tắt để AI đọc trực tiếp thư mục Google Drive đồng bộ trên máy nhân viên NCCN, sau đó ghi nhận Bản dự thảo trước khi họp chốt.
            </p>
          </button>
          <div className="flex flex-wrap items-center gap-2">
            {canCopyAiBrief && (
              <button
                type="button"
                onClick={() => handleCopyAiBrief(selectedTicket)}
                className="vico-btn-tonal inline-flex items-center gap-1.5 font-semibold px-3 py-1.5 rounded-lg text-xs shrink-0"
              >
                <Copy className="w-3.5 h-3.5" />
                Copy Hồ sơ cho AI (Antigravity / Claude)
              </button>
            )}
            {renderStepStateBadge(2)}
          </div>
        </div>

        {openSteps.has(2) && (
          <div id="kph-step-2-body" className="space-y-3.5">

        {/* Đường dẫn thư mục Google Drive của sản phẩm */}
        <div className="bg-indigo-50/60 border border-indigo-200 rounded-lg p-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="text-[11px] font-semibold text-indigo-900">
              Thư mục Google Drive sản phẩm (HDCN, Bản vẽ, Báo cáo CL):
            </span>
            <div className="font-mono font-bold text-indigo-950 mt-0.5">{driveFolderRef}</div>
          </div>
          <button
            type="button"
            onClick={async () => {
              await copyTextToClipboard(driveFolderRef);
              onSetToast(`Đã copy đường dẫn thư mục Drive: ${driveFolderRef}`);
            }}
            className="inline-flex items-center gap-1 border border-indigo-300 bg-white hover:bg-indigo-50 text-indigo-900 px-2.5 py-1 rounded font-semibold text-[11px]"
          >
            <Copy className="w-3 h-3" /> Copy đường dẫn
          </button>
        </div>

        {aiBriefPreview && (
          <div className="bg-slate-900 text-slate-100 rounded-lg p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-bold text-indigo-300">
                Nội dung Hồ sơ Tham vấn AI vừa copy (Markdown — 0 tốn phí API):
              </span>
              <button
                type="button"
                onClick={() => setAiBriefPreview(null)}
                className="vico-hit text-slate-400 hover:text-white text-[11px] underline"
              >
                Thu gọn
              </button>
            </div>
            <pre className="whitespace-pre-wrap font-mono text-[11px] max-h-56 overflow-y-auto">
              {aiBriefPreview}
            </pre>
          </div>
        )}

        {canManage && !isClosed ? (
          <form
            onSubmit={handleSaveStep2Draft}
            className="border border-slate-200 rounded-lg p-4 bg-slate-50/50 space-y-3"
          >
            {selectedTicket.draft_updated_at && (
              <div className="text-[11px] text-slate-500 flex justify-end">
                Cập nhật dự thảo gần nhất bởi{' '}
                <strong className="mx-1">{selectedTicket.draft_updated_by || 'NCCN'}</strong> (
                {formatIsoDateVn(selectedTicket.draft_updated_at)})
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Dự thảo Bản chất khuyết tật đúc (Lớp 2)
                </label>
                <textarea
                  rows={2}
                  value={draftDefectClass}
                  onChange={(e) => setDraftDefectClass(e.target.value)}
                  placeholder="VD: Rỗ khí chân không cục bộ do khí phân hủy keo..."
                  className="w-full bg-white border border-slate-300 rounded px-2.5 py-1.5 resize-y"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Dự thảo Nguyên nhân gốc rễ (Lớp 3)
                </label>
                <textarea
                  rows={2}
                  value={draftRootCause}
                  onChange={(e) => setDraftRootCause(e.target.value)}
                  placeholder="VD: Keo dán mép bích dày + độ chân không tụt dưới -0,52 kg/cm²..."
                  className="w-full bg-white border border-slate-300 rounded px-2.5 py-1.5 resize-y"
                />
              </div>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Ghi chú tham vấn AI &amp; phân tích đối chiếu tài liệu Drive
              </label>
              <textarea
                rows={2}
                value={draftAiNote}
                onChange={(e) => setDraftAiNote(e.target.value)}
                placeholder="Tóm tắt ý kiến tham vấn từ Antigravity / Claude và đánh giá thực tế của kỹ sư NCCN..."
                className="w-full bg-white border border-slate-300 rounded px-2.5 py-1.5 resize-y"
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Dự thảo xử lý lô hiện tại
                </label>
                <textarea
                  rows={2}
                  value={draftGoodsAction}
                  onChange={(e) => setDraftGoodsAction(e.target.value)}
                  placeholder="VD: Khoanh vùng mài mở rỗ, hàn đắp theo quy trình & kiểm tra PT 100%"
                  className="w-full bg-white border border-slate-300 rounded px-2.5 py-1.5 resize-y"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Dự thảo điều chỉnh công nghệ đợt đúc tới
                </label>
                <textarea
                  rows={2}
                  value={draftProcessChange}
                  onChange={(e) => setDraftProcessChange(e.target.value)}
                  placeholder="VD: Giảm lượng keo mép bích, duy trì CK >= -0,58 kg/cm² trong 60s đầu"
                  className="w-full bg-white border border-slate-300 rounded px-2.5 py-1.5 resize-y"
                />
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                className={`${activeStep === 2 ? 'vico-btn-primary' : 'vico-btn-secondary'} inline-flex items-center gap-1.5 font-semibold px-4 py-1.5 rounded-lg text-xs`}
              >
                <Save className="w-3.5 h-3.5" />
                Lưu Bản Dự thảo NCCN → Chuyển sang Bước 3
              </button>
            </div>
          </form>
        ) : (
          <div className="border border-slate-200 rounded-lg p-3.5 bg-slate-50 space-y-1.5">
            <div className="whitespace-pre-line">
              <strong>Dự thảo Bản chất khuyết tật (Lớp 2):</strong>{' '}
              {selectedTicket.draft_defect_class || '—'}
            </div>
            <div className="whitespace-pre-line">
              <strong>Dự thảo Nguyên nhân gốc (Lớp 3):</strong>{' '}
              {selectedTicket.draft_root_cause || '—'}
            </div>
            {selectedTicket.draft_ai_consult_note && (
              <div className="text-slate-600 whitespace-pre-line">
                <strong>Ghi chú tham vấn AI (NCCN):</strong>{' '}
                {selectedTicket.draft_ai_consult_note}
              </div>
            )}
          </div>
        )}
          </div>
        )}
      </div>

      {/* =====================================================================
          BƯỚC 3 (2c cũ): PHÊ DUYỆT NGUYÊN NHÂN & BIỆN PHÁP KHẮC PHỤC
      ===================================================================== */}
      <div id="kph-step-3" className={getStepCardClasses(3)}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => toggleStepOpen(3)}
            aria-expanded={openSteps.has(3)}
            aria-controls="kph-step-3-body"
            className="flex items-center gap-2 text-left group"
          >
            {openSteps.has(3) ? (
              <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
            ) : (
              <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
            )}
            <ShieldCheck className="w-4 h-4 text-[#4F46E5] shrink-0" />
            <h3 className="font-bold text-sm text-slate-900 group-hover:text-[#4F46E5] transition-colors">
              Bước 3 — Phê duyệt Nguyên nhân &amp; Biện pháp khắc phục (Phương án v
              {selectedTicket.recommendations.length + 1})
            </h3>
          </button>
          <div className="flex items-center gap-2">
            {canManage && !isClosed && (
              <button
                type="button"
                onClick={() => {
                  setOpenSteps((prev) => new Set(prev).add(3));
                  setApproveDefectClass(draftDefectClass);
                  setApproveRootCause(draftRootCause);
                  setGoodsAction(draftGoodsAction);
                  setProcessChange(draftProcessChange);
                }}
                className="vico-btn-tonal inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold"
              >
                <RefreshCw className="w-3 h-3" />
                Đồng bộ lại từ Bước 2
              </button>
            )}
            {renderStepStateBadge(3)}
          </div>
        </div>

        {openSteps.has(3) && (
          <div id="kph-step-3-body" className="space-y-3.5">

        {canManage && !isClosed ? (
          <form
            onSubmit={handleApproveStep3Recommendation}
            className="border border-indigo-200 rounded-lg p-4 bg-indigo-50/30 space-y-3"
          >
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Bản chất khuyết tật chốt sau họp (Lớp 2)
                </label>
                <textarea
                  rows={2}
                  value={approveDefectClass}
                  onChange={(e) => setApproveDefectClass(e.target.value)}
                  placeholder="Bản chất khuyết tật đúc chính thức..."
                  className="w-full bg-white border border-slate-300 rounded px-2.5 py-1.5 resize-y"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Nguyên nhân gốc chốt sau họp (Lớp 3)
                </label>
                <textarea
                  rows={2}
                  value={approveRootCause}
                  onChange={(e) => setApproveRootCause(e.target.value)}
                  placeholder="Nguyên nhân gốc thống nhất tại cuộc họp..."
                  className="w-full bg-white border border-slate-300 rounded px-2.5 py-1.5 resize-y"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="block text-slate-700 font-semibold mb-1">
                  Cấp phê duyệt tại cuộc họp *
                </label>
                <input
                  required
                  value={approvedBy}
                  onChange={(e) => setApprovedBy(e.target.value)}
                  className="w-full bg-white border border-slate-300 rounded px-2.5 py-1.5"
                />
              </div>
              <div>
                <label className="block text-slate-700 font-semibold mb-1">
                  Người / Bộ phận phụ trách thực hiện
                </label>
                <input
                  value={actionOwner}
                  onChange={(e) => setActionOwner(e.target.value)}
                  placeholder="VD: Kỹ sư NCCN + Quản đốc Đúc 1"
                  className="w-full bg-white border border-slate-300 rounded px-2.5 py-1.5"
                />
              </div>
              <div>
                <label className="block text-slate-700 font-semibold mb-1">
                  Hạn hoàn thành
                </label>
                <input
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="w-full bg-white border border-slate-300 rounded px-2.5 py-1.5"
                />
              </div>
            </div>

            <div>
              <label className="block text-slate-700 font-semibold mb-1">
                1. Biện pháp xử lý / kiểm soát lô hiện tại *
              </label>
              <textarea
                rows={2}
                required
                value={goodsAction}
                onChange={(e) => setGoodsAction(e.target.value)}
                placeholder="VD: Kiểm tra PT 100% vùng mép bích, theo dõi tách biệt lô..."
                className="w-full bg-white border border-slate-300 rounded px-2.5 py-1.5 resize-y"
              />
            </div>

            <div>
              <label className="block text-slate-700 font-semibold mb-1">
                2. Biện pháp thay đổi thông số công nghệ cho đợt đúc tiếp theo
              </label>
              <textarea
                rows={2}
                value={processChange}
                onChange={(e) => setProcessChange(e.target.value)}
                placeholder="VD: Giảm keo dán mép bích, giữ áp âm >= -0,58 kg/cm² suốt khi cháy lên đậu..."
                className="w-full bg-white border border-slate-300 rounded px-2.5 py-1.5 resize-y"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <label className="inline-flex items-center gap-2 font-semibold text-amber-900">
                <input
                  type="checkbox"
                  checked={needsHdcn}
                  onChange={(e) => setNeedsHdcn(e.target.checked)}
                />
                Nhắc Phòng NCCN ban hành lại HDCN cho mã này
              </label>

              <button
                type="submit"
                className={`${activeStep === 3 ? 'vico-btn-primary' : 'vico-btn-secondary'} font-bold px-4 py-2 rounded-lg text-xs`}
              >
                Phê duyệt &amp; Chuyển sang Bước 4 (Phương án v
                {selectedTicket.recommendations.length + 1})
              </button>
            </div>

            {lastZaloText && (
              <div className="bg-slate-900 text-slate-100 p-3 rounded-lg space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-orange-400">
                    Nội dung Chỉ đạo chuẩn gửi nhóm Zalo:
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      void copyTextToClipboard(lastZaloText);
                      onSetToast('Đã copy nội dung Zalo vào Clipboard.');
                    }}
                    className="flex items-center gap-1 bg-slate-700 hover:bg-slate-600 px-2.5 py-1 rounded text-[11px]"
                  >
                    <Copy className="w-3 h-3" /> Copy Zalo
                  </button>
                </div>
                <pre className="whitespace-pre-wrap font-sans text-xs">{lastZaloText}</pre>
              </div>
            )}
          </form>
        ) : (
          <div className="border border-slate-200 rounded-lg p-3.5 bg-slate-50 space-y-1.5">
            <div className="whitespace-pre-line">
              <strong>Bản chất khuyết tật đã phê duyệt (Lớp 2):</strong>{' '}
              {selectedTicket.metallurgical_defect_class || '—'}
            </div>
            <div className="whitespace-pre-line">
              <strong>Nguyên nhân gốc đã phê duyệt (Lớp 3):</strong>{' '}
              {selectedTicket.verified_root_cause || '—'}
            </div>
          </div>
        )}
          </div>
        )}
      </div>

      {/* =====================================================================
          BƯỚC 4 (Bước 3 cũ giữ nguyên nội dung): TRIỂN KHAI HĐKP, KIỂM TRA & CẢI TIẾN QUA CÁC VERSION
      ===================================================================== */}
      <div id="kph-step-4" className={getStepCardClasses(4)}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => toggleStepOpen(4)}
            aria-expanded={openSteps.has(4)}
            aria-controls="kph-step-4-body"
            className="font-bold text-sm text-slate-900 hover:text-[#4F46E5] transition-colors flex items-center gap-2 text-left"
          >
            {openSteps.has(4) ? (
              <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
            ) : (
              <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
            )}
            <ClipboardCheck className="w-4 h-4 text-[#4F46E5] shrink-0" />
            <span>Bước 4 — Triển khai HĐKP, Kiểm tra &amp; Cải tiến qua các Version (v1, v2...)</span>
          </button>
          {renderStepStateBadge(4)}
        </div>

        {openSteps.has(4) && (
          <div id="kph-step-4-body" className="space-y-3.5">

        {selectedTicket.recommendations.length === 0 && (
          <p className="text-slate-400">
            Chưa có phiên bản HĐKP nào được phê duyệt ở Bước 3.
          </p>
        )}

        {selectedTicket.recommendations.map((rec) => (
          <div
            key={rec.id}
            className={`border rounded-lg p-3.5 space-y-2 ${
              rec.effectiveness_status === 'EFFECTIVE'
                ? 'border-emerald-300 bg-emerald-50/50'
                : rec.effectiveness_status === 'NOT_EFFECTIVE'
                  ? 'border-rose-200 bg-rose-50/40'
                  : 'border-slate-200 bg-slate-50/60'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-indigo-950">
                Phương án v{rec.version_no} · Ngày chốt {formatIsoDateVn(rec.meeting_date)} · Duyệt bởi:{' '}
                {rec.approved_by}
              </span>
              <span
                className={`px-2 py-0.5 rounded font-semibold border ${
                  rec.effectiveness_status === 'EFFECTIVE'
                    ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
                    : rec.effectiveness_status === 'NOT_EFFECTIVE'
                      ? 'bg-rose-100 text-rose-900 border-rose-300'
                      : 'bg-white text-slate-700 border-slate-200'
                }`}
              >
                {formatEffectivenessStatus(rec.effectiveness_status)}
              </span>
            </div>

            {(rec.action_owner || rec.due_date) && (
              <div className="text-[11px] text-slate-600 flex flex-wrap gap-3">
                {rec.action_owner && (
                  <span>
                    <strong>Phụ trách:</strong> {rec.action_owner}
                  </span>
                )}
                {rec.due_date && (
                  <span>
                    <strong>Hạn hoàn thành:</strong> {formatIsoDateVn(rec.due_date)}
                  </span>
                )}
              </div>
            )}

            <div className="whitespace-pre-line">
              <strong>1. Lô hiện tại:</strong> {rec.current_goods_action}
            </div>
            <div className="whitespace-pre-line">
              <strong>2. Điều chỉnh công nghệ:</strong>{' '}
              {rec.process_change_summary || 'Giữ nguyên HDCN hiện hành'}
            </div>

            {rec.notes && (!canManage || isClosed) && (
              <div className="text-slate-600 italic whitespace-pre-line">
                Ghi chú kiểm tra kết quả: {rec.notes}
              </div>
            )}

            {canManage && !isClosed && (
              <div className="space-y-2 pt-1">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Ghi chú kết quả kiểm tra thực tế (v{rec.version_no})
                  </label>
                  <textarea
                    rows={2}
                    value={recResultNotes[rec.id] ?? ''}
                    onChange={(e) =>
                      setRecResultNotes((prev) => ({
                        ...prev,
                        [rec.id]: e.target.value,
                      }))
                    }
                    placeholder={`Ghi chú kết quả kiểm tra thực tế cho v${rec.version_no} (VD: Đúc thử 20 SP đạt 100% / Vẫn còn rỗ nhẹ...)`}
                    className="w-full bg-white border border-slate-300 rounded px-2.5 py-1.5 resize-y"
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => handleMarkStep4RecResult(rec.id, 'EFFECTIVE', false)}
                    className={`${activeStep === 4 ? 'vico-btn-primary' : 'vico-btn-secondary'} px-3 py-1.5 rounded-lg text-xs font-semibold`}
                  >
                    ✓ Đạt hiệu quả (Đủ điều kiện sang Bước 5)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleMarkStep4RecResult(rec.id, 'NOT_EFFECTIVE', false)}
                    className="vico-btn-secondary px-3 py-1.5 rounded-lg text-xs font-semibold"
                    style={{ color: 'var(--vico-danger-text)' }}
                  >
                    Chưa hiệu quả (Quay lại Bước 2 lập dự thảo v{rec.version_no + 1})
                  </button>
                  {rec.needs_hdcn_reissue && !rec.hdcn_reissued_at && (
                    <button
                      type="button"
                      onClick={() =>
                        handleMarkStep4RecResult(rec.id, rec.effectiveness_status, true)
                      }
                      className="vico-btn-tonal px-3 py-1.5 rounded-lg text-xs font-semibold"
                    >
                      ✓ Xác nhận đã ban hành lại HDCN mới
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        ))}
          </div>
        )}
      </div>

      {/* =====================================================================
          BƯỚC 5 (4a cũ): LẬP BÁO CÁO & GHI BÀI HỌC KINH NGHIỆM
      ===================================================================== */}
      <div id="kph-step-5" className={getStepCardClasses(5)}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => toggleStepOpen(5)}
            aria-expanded={openSteps.has(5)}
            aria-controls="kph-step-5-body"
            className="flex items-center gap-2 text-left group"
          >
            {openSteps.has(5) ? (
              <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
            ) : (
              <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
            )}
            <Award className="w-4 h-4 text-emerald-700 shrink-0" />
            <h3 className="font-bold text-sm text-slate-900 group-hover:text-[#4F46E5] transition-colors">
              Bước 5 — Lập Báo cáo &amp; Ghi Bài học Kinh nghiệm
            </h3>
          </button>
          {renderStepStateBadge(5)}
        </div>

        {openSteps.has(5) && (
          <div id="kph-step-5-body" className="space-y-3.5">

        {canManage && !isClosed ? (
          <form onSubmit={handleSubmitStep5ReportAndLesson} className="space-y-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Nguyên nhân gốc đã kiểm chứng thực tế *
              </label>
              <textarea
                rows={2}
                required
                value={closeRootCause}
                onChange={(e) => setCloseRootCause(e.target.value)}
                placeholder="Nguyên nhân gốc đã được chứng minh qua kết quả cải tiến..."
                className="w-full bg-white border border-slate-300 rounded px-2.5 py-1.5 resize-y"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Giải pháp khắc phục thành công &amp; chuẩn hóa vào HDCN *
              </label>
              <textarea
                rows={2}
                required
                value={closeSuccessFix}
                onChange={(e) => setCloseSuccessFix(e.target.value)}
                placeholder="Giải pháp thành công áp dụng ổn định..."
                className="w-full bg-white border border-slate-300 rounded px-2.5 py-1.5 resize-y"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Các phương án đã thử nhưng không hiệu quả (ghi lại để tránh lặp lại)
              </label>
              <textarea
                rows={2}
                value={closeFailedFixes}
                onChange={(e) => setCloseFailedFixes(e.target.value)}
                placeholder="Tự động tổng hợp từ các version Chưa hiệu quả (có thể chỉnh sửa thêm)..."
                className="w-full bg-white border border-slate-300 rounded px-2.5 py-1.5 resize-y"
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Bằng chứng lô sản xuất đối chứng
                </label>
                <textarea
                  rows={2}
                  value={closeEvidence}
                  onChange={(e) => setCloseEvidence(e.target.value)}
                  placeholder="VD: Theo dõi 3 mẻ ME-1029..ME-1031 (120 SP), đạt 100%..."
                  className="w-full bg-white border border-slate-300 rounded px-2.5 py-1.5 resize-y"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Rà soát mở rộng sản phẩm / nhóm mã tương tự
                </label>
                <textarea
                  rows={2}
                  value={closeHorizontalCheck}
                  onChange={(e) => setCloseHorizontalCheck(e.target.value)}
                  placeholder="VD: Rà soát các mã cùng nhóm bích tương tự..."
                  className="w-full bg-white border border-slate-300 rounded px-2.5 py-1.5 resize-y"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  % Lỗi trước cải tiến
                </label>
                <input
                  type="number"
                  step="0.1"
                  min={0}
                  max={100}
                  value={closeRateBefore}
                  onChange={(e) => setCloseRateBefore(e.target.value)}
                  placeholder="VD: 35.0"
                  className="w-full bg-white border border-slate-300 rounded px-2.5 py-1.5"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  % Lỗi sau cải tiến
                </label>
                <input
                  type="number"
                  step="0.1"
                  min={0}
                  max={100}
                  value={closeRateAfter}
                  onChange={(e) => setCloseRateAfter(e.target.value)}
                  placeholder="VD: 1.5"
                  className="w-full bg-white border border-slate-300 rounded px-2.5 py-1.5"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Người lập báo cáo tổng kết
                </label>
                <input
                  value={closeBy}
                  onChange={(e) => setCloseBy(e.target.value)}
                  placeholder="Họ tên kỹ sư NCCN"
                  className="w-full bg-white border border-slate-300 rounded px-2.5 py-1.5"
                />
              </div>
            </div>

            {selectedTicket.closed_report_drive_ref && (
              <div className="text-slate-600 font-mono text-[11px]">
                Bản PDF báo cáo hiện tại trên Drive: {selectedTicket.closed_report_drive_ref}
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="submit"
                className={`${activeStep === 5 ? 'vico-btn-primary' : 'vico-btn-secondary'} font-bold px-4 py-2 rounded-lg text-xs`}
              >
                {isPendingLesson
                  ? 'Cập nhật Báo cáo PDF & Thẻ bài học ở Bước 6'
                  : 'Lập Báo cáo PDF & Gửi Bài học sang Bước 6 chờ duyệt'}
              </button>
            </div>
          </form>
        ) : (
          <div className="border border-slate-200 rounded-lg p-3.5 bg-slate-50 space-y-1.5">
            <div className="whitespace-pre-line">
              <strong>Nguyên nhân gốc đã kiểm chứng:</strong>{' '}
              {selectedTicket.verified_root_cause || '—'}
            </div>
            <div className="whitespace-pre-line">
              <strong>Giải pháp khắc phục thành công:</strong>{' '}
              {selectedTicket.successful_fix_summary || '—'}
            </div>
            {selectedTicket.failed_fixes_summary && (
              <div className="whitespace-pre-line">
                <strong>Phương án đã thử nhưng chưa hiệu quả:</strong>{' '}
                {selectedTicket.failed_fixes_summary}
              </div>
            )}
            {(selectedTicket.rate_before_pct !== null ||
              selectedTicket.rate_after_pct !== null) && (
              <div>
                <strong>Tỷ lệ lỗi trước → sau cải tiến:</strong>{' '}
                <span className="font-mono font-bold">
                  {selectedTicket.rate_before_pct ?? '—'}% →{' '}
                  {selectedTicket.rate_after_pct ?? '—'}%
                </span>
              </div>
            )}
            {selectedTicket.effectiveness_evidence && (
              <div className="whitespace-pre-line">
                <strong>Bằng chứng đối chứng:</strong> {selectedTicket.effectiveness_evidence}
              </div>
            )}
            {selectedTicket.closed_report_drive_ref && (
              <div className="font-mono text-[11px] text-emerald-800">
                Lưu trữ Báo cáo PDF trên Drive: {selectedTicket.closed_report_drive_ref}
              </div>
            )}
          </div>
        )}
          </div>
        )}
      </div>

      {/* =====================================================================
          BƯỚC 6 (4b cũ): GHI BÀI HỌC KINH NGHIỆM & TRÌNH DUYỆT VÀO KHO TRI THỨC
      ===================================================================== */}
      <div id="kph-step-6" className={getStepCardClasses(6)}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => toggleStepOpen(6)}
            aria-expanded={openSteps.has(6)}
            aria-controls="kph-step-6-body"
            className="flex items-center gap-2 text-left group"
          >
            {openSteps.has(6) ? (
              <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
            ) : (
              <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
            )}
            <ShieldCheck className="w-4 h-4 text-[#4F46E5] shrink-0" />
            <h3 className="font-bold text-sm text-slate-900 group-hover:text-[#4F46E5] transition-colors">
              Bước 6 — Ghi Bài học Kinh nghiệm &amp; Trình duyệt vào Kho Tri Thức
            </h3>
          </button>
          {renderStepStateBadge(6)}
        </div>

        {openSteps.has(6) && (
          <div id="kph-step-6-body" className="space-y-3.5">

        {isClosed ? (
          <div className="bg-emerald-50/80 border border-emerald-200 rounded-lg p-4 space-y-2 text-emerald-950">
            <div className="flex flex-wrap items-center justify-between gap-2 font-bold">
              <span>
                ✓ Đã phê duyệt chính thức Thẻ bài học #{selectedTicket.lesson_kb_entry_id} vào Kho Tri Thức (READY)
              </span>
              <span className="font-mono text-[11px] text-emerald-800">
                Duyệt bởi: {selectedTicket.lesson_approved_by || '—'} (
                {formatIsoDateVn(selectedTicket.lesson_approved_at || selectedTicket.closed_at)})
              </span>
            </div>
            {selectedTicket.lesson_kb_entry?.raw_text && (
              <pre className="whitespace-pre-wrap font-sans text-xs bg-white border border-emerald-200 rounded-lg p-3 text-slate-800">
                {selectedTicket.lesson_kb_entry.raw_text}
              </pre>
            )}
          </div>
        ) : isPendingLesson || selectedTicket.lesson_kb_entry ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between text-[11px] bg-amber-50 border border-amber-200 text-amber-950 px-3 py-2 rounded-lg font-semibold">
              <span>
                Thẻ bài học #{selectedTicket.lesson_kb_entry_id} đang ở trạng thái Chờ phê duyệt (NEEDS_REVIEW — chưa mở tìm kiếm chung)
              </span>
              <span>Người trình: {selectedTicket.closed_by || 'Phòng NCCN'}</span>
            </div>

            {canApproveLesson ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void runApproveLesson(() => handleApproveStep6LessonToKb(e));
                }}
                className="space-y-3"
              >
                <div>
                  <label className="block font-semibold text-slate-800 mb-1">
                    Tiêu đề Thẻ bài học lưu vào Kho Tri Thức *
                  </label>
                  <input
                    required
                    value={lessonApproveTitle}
                    onChange={(e) => setLessonApproveTitle(e.target.value)}
                    className="w-full bg-white border border-slate-300 rounded px-2.5 py-1.5 font-medium"
                  />
                </div>

                {selectedTicket.lesson_kb_entry?.raw_text && (
                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1 text-slate-800">
                    <div className="text-[11px] font-bold text-slate-700">
                      Nội dung Thẻ bài học kinh nghiệm trình duyệt:
                    </div>
                    <pre className="whitespace-pre-wrap font-sans text-xs">
                      {selectedTicket.lesson_kb_entry.raw_text}
                    </pre>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <span className="text-[11px] text-slate-600">
                    Sau khi phê duyệt, Thẻ bài học sẽ chuyển sang trạng thái{' '}
                    <strong>Sẵn sàng (READY)</strong> trong Kho Tri Thức và đóng hoàn tất Hồ sơ KPH.
                  </span>
                  <button
                    type="submit"
                    disabled={approvingLesson}
                    className={`${activeStep === 6 ? 'vico-btn-primary' : 'vico-btn-secondary'} font-bold px-4 py-2 rounded-lg text-xs`}
                  >
                    ✓ Phê duyệt &amp; Chuyển chính thức vào Kho Tri Thức
                  </button>
                </div>
              </form>
            ) : (
              <div className="space-y-2 text-slate-700">
                {selectedTicket.lesson_kb_entry?.raw_text && (
                  <pre className="whitespace-pre-wrap font-sans text-xs bg-slate-50 border border-slate-200 rounded-lg p-3 text-slate-800">
                    {selectedTicket.lesson_kb_entry.raw_text}
                  </pre>
                )}
                <p className="font-medium text-amber-900 flex items-center gap-1.5">
                  <AlertOctagon className="w-4 h-4 text-amber-600 shrink-0" />
                  Đã trình duyệt Thẻ bài học kinh nghiệm. Đang chờ{' '}
                  <strong>Giám đốc Kỹ thuật / Ban Giám đốc</strong> phê duyệt đưa vào Kho Tri Thức Công Nghệ.
                </p>
              </div>
            )}
          </div>
        ) : (
          <p className="text-slate-400">
            Hoàn tất lập Báo cáo &amp; Ghi Bài học Kinh nghiệm ở Bước 5 để trình duyệt Thẻ bài học tại bước này.
          </p>
        )}
          </div>
        )}
      </div>

      <ConfirmReasonModal
        open={deletingTicket !== null}
        title="Xác nhận xóa Hồ sơ KPH"
        description={
          deletingTicket
            ? `Bạn có chắc chắn muốn xóa Hồ sơ KPH ${deletingTicket.code} (${deletingTicket.product.code} — ${deletingTicket.product.name})?`
            : undefined
        }
        confirmLabel="Xóa Hồ sơ"
        variant="destructive"
        reasonRequired={false}
        loading={deletingLoading}
        onConfirm={handleConfirmDeleteTicket}
        onCancel={() => {
          if (!deletingLoading) setDeletingTicket(null);
        }}
      />
    </div>
  );
};
