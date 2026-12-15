import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useBusyAction } from '../hooks/useBusyAction';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Coins,
  Download,
  Eye,
  FileCheck2,
  FileText,
  Hammer,
  History,
  Layers,
  Lock,
  MoreHorizontal,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Send,
  ShieldCheck,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import { apiFetch, apiFetchBlob, getSavedToken } from '../api';
import {
  AuthSession,
  BM0403PieceworkSuggestionItem,
  DefectTypeItem,
  PieceworkBatchReviewOut,
  PieceworkClaimSheetItem,
  PieceworkEntryItem,
  PieceworkItemType,
  PieceworkSheetHistoryItem,
  ProductFamilyItem,
  ProductItem,
  WorkshopBrief,
} from '../types';
import { QuickDatePresetBar } from './QuickDatePresetBar';
import { useToast } from './ui/ToastProvider';
import { ConfirmReasonModal } from './ui/ConfirmReasonModal';
import { formatDateTimeVn, formatDateVn } from '../utils/formatters';

interface PieceworkClaimsPageProps {
  session: AuthSession;
  embedded?: boolean;
  fixedTab?: MainTab;
  initialTab?: MainTab;
  onNavigateToSheet?: (sheetId: number) => void;
  externalFocusSheetId?: number | null;
  onClearExternalFocusSheet?: () => void;
  onSheetsChanged?: () => void;
}

type MainTab = 'scrap_ledger' | 'rework_ledger' | 'claim_sheets';

interface DraftScrapPieceRow {
  piece_serial_code: string;
  weight_kg: string;
  stage_completion_pct: string;
  handover_destination: string;
  unit_price_vnd: string;
  note: string;
}

interface DirtySheetRowDraft {
  piece_serial_code?: string;
  cause_text?: string;
  weight_kg?: string;
  stage_completion_pct?: string;
  handover_destination?: string;
  unit_price_vnd?: string;
  quantity?: string;
  rework_hours?: string;
}

const SHEET_HISTORY_FIELD_LABELS: Record<string, string> = {
  title: 'Tiêu đề phiếu',
  period_start: 'Từ ngày',
  period_end: 'Đến ngày',
  prepared_by: 'Người lập',
  notes: 'Ghi chú phiếu',
  entry_ids: 'Danh sách dòng',
  piece_serial_code: 'Mã phôi',
  cause_text: 'Nguyên nhân',
  handover_destination: 'Nơi giao',
  weight_kg: 'KL (kg)',
  stage_completion_pct: '% CĐ',
  unit_price_vnd: 'Đơn giá',
  amount_vnd: 'Thành tiền',
  quantity: 'SL',
  rework_hours: 'Giờ XL',
  note: 'Ghi chú dòng',
  entry_date: 'Ngày phát sinh',
};

const SHEET_HISTORY_ACTION_LABELS: Record<string, { label: string; tone: 'neutral' | 'primary' | 'warning' | 'danger' | 'success' }> = {
  CREATE: { label: 'Lập phiếu tổng hợp', tone: 'primary' },
  UPDATE: { label: 'Cập nhật thông tin / dòng phiếu', tone: 'primary' },
  UPDATE_SHEET_ENTRY: { label: 'Sửa dữ liệu dòng trên phiếu', tone: 'warning' },
  KCS_VERIFY_ENTRIES: { label: 'KCS xác nhận lại hiện trường', tone: 'success' },
  KCS_UNVERIFY_ENTRIES: { label: 'KCS mở khóa xác nhận', tone: 'warning' },
  SUBMIT_TO_KSCL: { label: 'Gửi Phòng KSCL thẩm tra', tone: 'primary' },
  KSCL_APPROVE: { label: 'Phòng KSCL thẩm tra đạt → Chuyển GĐKT', tone: 'success' },
  KSCL_RETURN: { label: 'Phòng KSCL trả lại chỉnh sửa', tone: 'danger' },
  TECH_DIRECTOR_APPROVE: { label: 'GĐKT phê duyệt chính thức', tone: 'success' },
  TECH_DIRECTOR_RETURN: { label: 'GĐKT trả lại chỉnh sửa', tone: 'danger' },
};

function formatHistoryFieldVal(val: unknown): string {
  if (val === null || val === undefined || val === '') return 'Trống';
  if (Array.isArray(val)) return `${val.length} dòng (#${val.join(', #')})`;
  if (typeof val === 'number') return val.toLocaleString('en-US', { maximumFractionDigits: 2 });
  return String(val);
}

function getOriginalSheetRowField(
  ent: PieceworkEntryItem,
  field: keyof DirtySheetRowDraft,
): string {
  switch (field) {
    case 'piece_serial_code':
      return ent.piece_serial_code || '';
    case 'cause_text':
      return ent.cause_text || '';
    case 'weight_kg':
      return ent.weight_kg !== null ? String(ent.weight_kg) : '';
    case 'stage_completion_pct':
      return ent.stage_completion_pct !== null ? String(ent.stage_completion_pct) : '';
    case 'handover_destination':
      return ent.handover_destination || '';
    case 'unit_price_vnd':
      return ent.unit_price_vnd !== null ? String(ent.unit_price_vnd) : '';
    case 'quantity':
      return String(ent.quantity || 1);
    case 'rework_hours':
      return ent.rework_hours !== null ? String(ent.rework_hours) : '';
  }
}

const SCRAP_DESTINATIONS = ['Hồi liệu', 'PX Liệu', 'Kho phế'];
const REWORK_DESTINATIONS = [
  'PX Gia công cơ khí',
  'PX Hoàn thiện',
  'PX Nhiệt luyện 1',
  'Kho Thành phẩm',
];
const STAGE_PCT_PRESETS = [30, 50, 70, 80, 90, 100];

function calcHalfUpAmount(
  weightKg: number | null | undefined,
  pct: number | null | undefined,
  unitPrice: number | null | undefined,
): number | null {
  if (
    weightKg === null ||
    weightKg === undefined ||
    Number.isNaN(weightKg) ||
    pct === null ||
    pct === undefined ||
    Number.isNaN(pct) ||
    unitPrice === null ||
    unitPrice === undefined ||
    Number.isNaN(unitPrice)
  ) {
    return null;
  }
  const raw = weightKg * (pct / 100) * unitPrice;
  return Math.floor(raw + 0.5 + 1e-9);
}

function formatVnd(val: number | null | undefined): string {
  if (val === null || val === undefined || Number.isNaN(val)) return '—';
  return val.toLocaleString('en-US');
}

function calcPriceDeltaPct(
  currentPrice: number | null | undefined,
  prevPrice: number | null | undefined,
): number | null {
  if (
    currentPrice === null ||
    currentPrice === undefined ||
    Number.isNaN(currentPrice) ||
    prevPrice === null ||
    prevPrice === undefined ||
    Number.isNaN(prevPrice) ||
    prevPrice <= 0
  ) {
    return null;
  }
  return ((currentPrice - prevPrice) / prevPrice) * 100;
}

type ConfirmActionState =
  | { kind: 'delete_entry'; entryId: number; label: string }
  | { kind: 'unlock_kcs'; entryId: number; label: string }
  | { kind: 'delete_sheet'; sheet: PieceworkClaimSheetItem }
  | { kind: 'return_sheet'; sheet: PieceworkClaimSheetItem; stage: 'kscl' | 'director' }
  | { kind: 'batch_return'; sheetIds: number[]; stage: 'kscl' | 'director' };

function getMonthRange(): { start: string; end: string } {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  const first = new Date(y, m, 1);
  const last = new Date(y, m + 1, 0);
  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    start: `${first.getFullYear()}-${pad(first.getMonth() + 1)}-01`,
    end: `${last.getFullYear()}-${pad(last.getMonth() + 1)}-${pad(last.getDate())}`,
  };
}

export const PieceworkClaimsPage: React.FC<PieceworkClaimsPageProps> = ({
  session,
  embedded = false,
  fixedTab,
  initialTab,
  onNavigateToSheet,
  externalFocusSheetId,
  onClearExternalFocusSheet,
  onSheetsChanged,
}) => {
  const { toast } = useToast();
  const [actionBusy, runOnce] = useBusyAction();
  const perms = session.permissions;
  const canCreateEdit = Boolean(perms['piecework.create_edit_own']);
  const canVerifyKscl = Boolean(perms['piecework.verify_kscl']);
  const canApproveDirector = Boolean(perms['piecework.approve_tech_director']);
  const canBatchReviewSheets = canVerifyKscl || canApproveDirector;
  const isWorkshopRole = session.user.role_code === 'PHAN_XUONG';
  const isExecutiveRole =
    session.user.role_code === 'GIAM_DOC_KY_THUAT' ||
    session.user.role_code === 'BAN_GIAM_DOC';

  const defaultMonth = useMemo(() => getMonthRange(), []);
  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);

  const [mainTab, setMainTab] = useState<MainTab>(() => {
    if (fixedTab) return fixedTab;
    if (externalFocusSheetId) return 'claim_sheets';
    if (isExecutiveRole && (!initialTab || initialTab === 'scrap_ledger')) {
      return 'claim_sheets';
    }
    return initialTab || 'scrap_ledger';
  });
  const prevInitialTabRef = useRef<MainTab | undefined>(initialTab);
  const prevRoleCodeRef = useRef<string>(session.user.role_code);
  const [sheetDetailModalOpen, setSheetDetailModalOpen] = useState<boolean>(false);
  const [unbundledOnly, setUnbundledOnly] = useState<boolean>(true);
  const [dateFrom, setDateFrom] = useState<string>(defaultMonth.start);
  const [dateTo, setDateTo] = useState<string>(defaultMonth.end);
  const [searchQuery, setSearchQuery] = useState<string>('');

  const [workshops, setWorkshops] = useState<WorkshopBrief[]>([]);
  const [selectedWorkshopId, setSelectedWorkshopId] = useState<number | null>(
    session.user.workshop_unit_id ?? null,
  );
  const [productFamilies, setProductFamilies] = useState<ProductFamilyItem[]>([]);
  const [selectedFamilyId, setSelectedFamilyId] = useState<number | null>(null);
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [selectedProductId, setSelectedProductId] = useState<number | null>(null);
  const [defectTypes, setDefectTypes] = useState<DefectTypeItem[]>([]);
  const [lastPrices, setLastPrices] = useState<Record<number, number>>({});

  const [suggestions, setSuggestions] = useState<BM0403PieceworkSuggestionItem[]>([]);
  const [entries, setEntries] = useState<PieceworkEntryItem[]>([]);
  const [sheets, setSheets] = useState<PieceworkClaimSheetItem[]>([]);
  const [activeSheetId, setActiveSheetId] = useState<number | null>(null);

  const [selectedEntryIds, setSelectedEntryIds] = useState<number[]>([]);
  const [selectedSheetIds, setSelectedSheetIds] = useState<number[]>([]);
  const [dirtyPrices, setDirtyPrices] = useState<Record<number, string>>({});
  const [savingDirtyPrices, setSavingDirtyPrices] = useState<boolean>(false);
  const [batchProcessing, setBatchProcessing] = useState<boolean>(false);
  const [confirmAction, setConfirmAction] = useState<ConfirmActionState | null>(null);
  const [confirmLoading, setConfirmLoading] = useState<boolean>(false);
  const [openRowMenuKey, setOpenRowMenuKey] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(false);

  // Modal kê khai (từ gợi ý BM.04.03 hoặc thêm mới trực tiếp)
  const [entryModalOpen, setEntryModalOpen] = useState<boolean>(false);
  const [activeSuggestion, setActiveSuggestion] =
    useState<BM0403PieceworkSuggestionItem | null>(null);
  const [formWorkshopId, setFormWorkshopId] = useState<number | null>(null);
  const [formEntryDate, setFormEntryDate] = useState<string>(todayIso);
  const [formItemType, setFormItemType] = useState<PieceworkItemType>('SCRAP');
  const [formProductId, setFormProductId] = useState<number | null>(null);
  const [formDefectTypeId, setFormDefectTypeId] = useState<number | null>(null);
  const [formCauseText, setFormCauseText] = useState<string>('');
  const [formPreparer, setFormPreparer] = useState<string>(session.user.full_name);
  const [formScrapRows, setFormScrapRows] = useState<DraftScrapPieceRow[]>([]);
  const [formReworkQty, setFormReworkQty] = useState<string>('1');
  const [formReworkHours, setFormReworkHours] = useState<string>('');
  const [formReworkDest, setFormReworkDest] = useState<string>('Kho Thành phẩm');
  const [formReworkNote, setFormReworkNote] = useState<string>('');
  const [savingEntry, setSavingEntry] = useState<boolean>(false);

  // Modal sửa nhanh 1 dòng đã tạo
  const [editingEntry, setEditingEntry] = useState<PieceworkEntryItem | null>(null);
  const [editSerial, setEditSerial] = useState<string>('');
  const [editWeight, setEditWeight] = useState<string>('');
  const [editPct, setEditPct] = useState<string>('');
  const [editUnitPrice, setEditUnitPrice] = useState<string>('');
  const [editQty, setEditQty] = useState<string>('1');
  const [editHours, setEditHours] = useState<string>('');
  const [editCause, setEditCause] = useState<string>('');
  const [editDest, setEditDest] = useState<string>('');
  const [editNote, setEditNote] = useState<string>('');

  // Modal gom Phiếu tổng hợp kỳ & chỉnh sửa thông tin Phiếu nháp/Trả lại
  const [createSheetModalOpen, setCreateSheetModalOpen] = useState<boolean>(false);
  const [sheetTitle, setSheetTitle] = useState<string>('');
  const [sheetPreparedBy, setSheetPreparedBy] = useState<string>(session.user.full_name);
  const [sheetNotes, setSheetNotes] = useState<string>('');
  const [editSheetTitle, setEditSheetTitle] = useState<string>('');
  const [editSheetPeriodStart, setEditSheetPeriodStart] = useState<string>('');
  const [editSheetPeriodEnd, setEditSheetPeriodEnd] = useState<string>('');
  const [editSheetPreparedBy, setEditSheetPreparedBy] = useState<string>('');
  const [editSheetNotes, setEditSheetNotes] = useState<string>('');
  const [savingSheetMeta, setSavingSheetMeta] = useState<boolean>(false);
  const [addingEntryId, setAddingEntryId] = useState<string>('');
  const [dirtySheetRows, setDirtySheetRows] = useState<
    Record<number, DirtySheetRowDraft>
  >({});
  const [savingSheetRows, setSavingSheetRows] = useState<boolean>(false);
  const [sheetHistory, setSheetHistory] = useState<PieceworkSheetHistoryItem[]>([]);
  const [loadingSheetHistory, setLoadingSheetHistory] = useState<boolean>(false);
  const [historyExpanded, setHistoryExpanded] = useState<boolean>(false);

  // Duyệt / Trả lại trên Phiếu tổng hợp
  const [decisionNote, setDecisionNote] = useState<string>('');
  const [printPreviewOpen, setPrintPreviewOpen] = useState<boolean>(false);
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

  const isEligibleUserWorkshop = useMemo(() => {
    if (!isWorkshopRole) return true;
    const code = session.user.workshop_unit?.code;
    return (
      code === 'PX_HOAN_THIEN' ||
      code === 'PX_GCCK' ||
      code === 'PX_NHIET_LUYEN_1'
    );
  }, [isWorkshopRole, session.user.workshop_unit?.code]);

  const loadMasterData = async () => {
    try {
      const [wsList, famList, prodList, defList] = await Promise.all([
        apiFetch<WorkshopBrief[]>('/api/piecework/workshops'),
        apiFetch<ProductFamilyItem[]>('/api/catalog/product-families'),
        apiFetch<ProductItem[]>('/api/products/workshop-active'),
        apiFetch<DefectTypeItem[]>('/api/catalog/defect-types'),
      ]);
      setWorkshops(wsList);
      setProductFamilies(famList);
      setProducts(prodList);
      setDefectTypes(defList);
      if (isWorkshopRole && session.user.workshop_unit_id) {
        setSelectedWorkshopId(session.user.workshop_unit_id);
      } else {
        setSelectedWorkshopId(null);
      }
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const loadWorkspaceData = async () => {
    if (!isEligibleUserWorkshop) return;
    setLoading(true);
    try {
      const baseQs = new URLSearchParams();
      if (dateFrom) {
        baseQs.set('date_from', dateFrom);
      }
      if (dateTo) {
        baseQs.set('date_to', dateTo);
      }
      if (selectedWorkshopId) {
        baseQs.set('workshop_unit_id', String(selectedWorkshopId));
      }
      if (selectedFamilyId) {
        baseQs.set('product_family_id', String(selectedFamilyId));
      }
      if (selectedProductId) {
        baseQs.set('product_id', String(selectedProductId));
      }

      const entQs = new URLSearchParams(baseQs);
      if (unbundledOnly) {
        entQs.set('unbundled_only', 'true');
      }

      const sheetQs = new URLSearchParams();
      if (selectedWorkshopId) {
        sheetQs.set('workshop_unit_id', String(selectedWorkshopId));
      }
      if (selectedFamilyId) {
        sheetQs.set('product_family_id', String(selectedFamilyId));
      }
      if (selectedProductId) {
        sheetQs.set('product_id', String(selectedProductId));
      }

      const [sugRes, entRes, sheetRes] = await Promise.all([
        apiFetch<BM0403PieceworkSuggestionItem[]>(
          `/api/piecework/bm0403-suggestions?${baseQs.toString()}`,
        ),
        apiFetch<PieceworkEntryItem[]>(
          `/api/piecework/entries?${entQs.toString()}`,
        ),
        apiFetch<PieceworkClaimSheetItem[]>(
          `/api/piecework/sheets${sheetQs.toString() ? `?${sheetQs.toString()}` : ''}`,
        ),
      ]);

      setSuggestions(sugRes);
      setEntries(entRes);
      setSheets(sheetRes);
      setDirtyPrices({});
      setSelectedSheetIds((prev) =>
        prev.filter((id) => sheetRes.some((s) => s.id === id)),
      );
      if (sheetRes.length > 0) {
        setActiveSheetId((prev) =>
          prev && sheetRes.some((s) => s.id === prev) ? prev : sheetRes[0].id,
        );
      } else {
        setActiveSheetId(null);
      }

      const targetWs =
        selectedWorkshopId ||
        session.user.workshop_unit_id ||
        wsListFirstId(workshops);
      if (canCreateEdit && targetWs && getSavedToken()) {
        const prices = await apiFetch<Record<string, number>>(
          `/api/piecework/last-unit-prices?workshop_unit_id=${targetWs}`,
        );
        const mapped: Record<number, number> = {};
        for (const [k, v] of Object.entries(prices)) {
          mapped[Number(k)] = v;
        }
        setLastPrices(mapped);
      }
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  function wsListFirstId(list: WorkshopBrief[]): number | null {
    return list.length > 0 ? list[0].id : null;
  }

  useEffect(() => {
    loadMasterData();
  }, [session.user.id]);

  useEffect(() => {
    loadWorkspaceData();
  }, [
    selectedWorkshopId,
    selectedFamilyId,
    selectedProductId,
    dateFrom,
    dateTo,
    unbundledOnly,
    session.user.id,
  ]);

  useEffect(() => {
    if (fixedTab) {
      setMainTab(fixedTab);
      setSelectedEntryIds([]);
      return;
    }
    const initialChanged = prevInitialTabRef.current !== initialTab;
    const roleChanged = prevRoleCodeRef.current !== session.user.role_code;
    prevInitialTabRef.current = initialTab;
    prevRoleCodeRef.current = session.user.role_code;

    if (roleChanged && !externalFocusSheetId) {
      setMainTab(
        isExecutiveRole && (!initialTab || initialTab === 'scrap_ledger')
          ? 'claim_sheets'
          : initialTab || 'scrap_ledger',
      );
      setSelectedEntryIds([]);
      setSelectedSheetIds([]);
      return;
    }

    if (initialChanged && initialTab) {
      setMainTab(initialTab);
      setSelectedEntryIds([]);
    }
  }, [fixedTab, initialTab, session.user.role_code, isExecutiveRole, externalFocusSheetId]);

  useEffect(() => {
    const onDocMouseDown = (ev: MouseEvent) => {
      const target = ev.target as HTMLElement | null;
      if (!target?.closest('[data-pw-row-menu]')) {
        setOpenRowMenuKey(null);
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setOpenRowMenuKey(null);
        if (editingEntry) {
          setEditingEntry(null);
          return;
        }
        setEntryModalOpen(false);
        setCreateSheetModalOpen(false);
        setSheetDetailModalOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocMouseDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocMouseDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  useEffect(() => {
    if (externalFocusSheetId) {
      setMainTab('claim_sheets');
      setActiveSheetId(externalFocusSheetId);
      setSheetDetailModalOpen(true);
      if (onClearExternalFocusSheet) {
        onClearExternalFocusSheet();
      }
    }
  }, [externalFocusSheetId]);

  const filteredProductOptions = useMemo(() => {
    if (!selectedFamilyId) return products;
    return products.filter((p) => {
      const effFamId = p.product_family_id || p.product_group?.product_family_id;
      return effFamId === selectedFamilyId;
    });
  }, [products, selectedFamilyId]);

  const activeSheet = useMemo(
    () => sheets.find((s) => s.id === activeSheetId) || null,
    [sheets, activeSheetId],
  );

  useEffect(() => {
    if (!activeSheet) return;
    setEditSheetTitle(activeSheet.title || '');
    setEditSheetPeriodStart(activeSheet.period_start || '');
    setEditSheetPeriodEnd(activeSheet.period_end || '');
    setEditSheetPreparedBy(activeSheet.prepared_by || '');
    setEditSheetNotes(activeSheet.notes || '');
  }, [
    activeSheet?.id,
    activeSheet?.updated_at,
    activeSheet?.title,
    activeSheet?.period_start,
    activeSheet?.period_end,
    activeSheet?.prepared_by,
    activeSheet?.notes,
    sheetDetailModalOpen,
  ]);

  const loadSheetHistory = useCallback(async (sheetId: number) => {
    setLoadingSheetHistory(true);
    try {
      const items = await apiFetch<PieceworkSheetHistoryItem[]>(
        `/api/piecework/sheets/${sheetId}/history`,
      );
      setSheetHistory(items);
    } catch {
      setSheetHistory([]);
    } finally {
      setLoadingSheetHistory(false);
    }
  }, []);

  useEffect(() => {
    setAddingEntryId('');
    setDirtySheetRows({});
    setHistoryExpanded(false);
  }, [activeSheet?.id, sheetDetailModalOpen]);

  useEffect(() => {
    if (!sheetDetailModalOpen || !activeSheet?.id) {
      return;
    }
    void loadSheetHistory(activeSheet.id);
  }, [sheetDetailModalOpen, activeSheet?.id, activeSheet?.updated_at, loadSheetHistory]);

  const scrapSuggestions = useMemo(
    () => suggestions.filter((s) => s.item_type === 'SCRAP'),
    [suggestions],
  );
  const reworkSuggestions = useMemo(
    () => suggestions.filter((s) => s.item_type === 'REWORK'),
    [suggestions],
  );

  const matchesEntrySearch = (e: PieceworkEntryItem, q: string) => {
    if (!q) return true;
    const hay = [
      e.product.code,
      e.product.name,
      e.product.steel_grade,
      e.product.customer?.name || '',
      e.product.product_family?.name ||
        e.product.product_group?.product_family?.name ||
        '',
      e.piece_serial_code || '',
      e.cause_text || '',
      e.handover_destination || '',
      e.workshop_preparer_name || '',
      e.claim_sheet_code || '',
    ]
      .join(' ')
      .toLowerCase();
    return hay.includes(q);
  };

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const scrapEntries = useMemo(
    () =>
      entries.filter(
        (e) => e.item_type === 'SCRAP' && matchesEntrySearch(e, normalizedQuery),
      ),
    [entries, normalizedQuery],
  );
  const reworkEntries = useMemo(
    () =>
      entries.filter(
        (e) => e.item_type === 'REWORK' && matchesEntrySearch(e, normalizedQuery),
      ),
    [entries, normalizedQuery],
  );
  const filteredSheets = useMemo(() => {
    if (!normalizedQuery) return sheets;
    return sheets.filter((s) => {
      const hay = [
        s.code,
        s.title,
        s.workshop_unit.name,
        s.prepared_by || '',
        s.kscl_verified_by || '',
        s.approved_by || '',
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(normalizedQuery);
    });
  }, [sheets, normalizedQuery]);

  const readyScrapEntries = useMemo(
    () => scrapEntries.filter((e) => e.kcs_verified && e.claim_sheet_id === null),
    [scrapEntries],
  );
  const readyReworkEntries = useMemo(
    () => reworkEntries.filter((e) => e.kcs_verified && e.claim_sheet_id === null),
    [reworkEntries],
  );

  const readyToBundleEntries = useMemo(
    () => entries.filter((e) => e.kcs_verified && e.claim_sheet_id === null),
    [entries],
  );

  const openModalFromSuggestion = (sug: BM0403PieceworkSuggestionItem) => {
    setActiveSuggestion(sug);
    setFormWorkshopId(sug.workshop_unit_id);
    setFormEntryDate(sug.report_date);
    setFormItemType(sug.item_type);
    setFormProductId(sug.product.id);
    setFormDefectTypeId(sug.defect_type?.id ?? null);
    setFormCauseText(sug.suggested_cause_text);
    setFormPreparer(sug.reporter_name || session.user.full_name);

    if (sug.item_type === 'SCRAP') {
      const defWeight =
        sug.product.weight_per_piece_kg !== null &&
        sug.product.weight_per_piece_kg !== undefined
          ? String(sug.product.weight_per_piece_kg)
          : '';
      const defPrice =
        sug.suggested_unit_price_vnd !== null &&
        sug.suggested_unit_price_vnd !== undefined
          ? String(sug.suggested_unit_price_vnd)
          : lastPrices[sug.product.id] !== undefined
            ? String(lastPrices[sug.product.id])
            : '';
      const count = Math.max(1, sug.remaining_qty);
      setFormScrapRows(
        Array.from({ length: count }, () => ({
          piece_serial_code: '',
          weight_kg: defWeight,
          stage_completion_pct: '80',
          handover_destination: 'Hồi liệu',
          unit_price_vnd: defPrice,
          note: '',
        })),
      );
    } else {
      setFormReworkQty(String(Math.max(1, sug.remaining_qty)));
      setFormReworkHours('');
      setFormReworkDest('Kho Thành phẩm');
      setFormReworkNote('');
    }
    setEntryModalOpen(true);
  };

  const openManualEntryModal = (defaultType: PieceworkItemType = 'SCRAP') => {
    const defaultWs =
      selectedWorkshopId ||
      session.user.workshop_unit_id ||
      (workshops[0]?.id ?? null);
    const chosenFilterProd = selectedProductId
      ? products.find((p) => p.id === selectedProductId) || null
      : null;
    const firstProd =
      chosenFilterProd || filteredProductOptions[0] || products[0] || null;
    setActiveSuggestion(null);
    setFormWorkshopId(defaultWs);
    setFormEntryDate(todayIso);
    setFormItemType(defaultType);
    setFormProductId(firstProd?.id ?? null);
    setFormDefectTypeId(null);
    setFormCauseText('');
    setFormPreparer(session.user.full_name);

    const defWeight =
      firstProd?.weight_per_piece_kg !== null &&
      firstProd?.weight_per_piece_kg !== undefined
        ? String(firstProd.weight_per_piece_kg)
        : '';
    const defPrice =
      firstProd && lastPrices[firstProd.id] !== undefined
        ? String(lastPrices[firstProd.id])
        : '';

    setFormScrapRows([
      {
        piece_serial_code: '',
        weight_kg: defWeight,
        stage_completion_pct: '80',
        handover_destination: 'Hồi liệu',
        unit_price_vnd: defPrice,
        note: '',
      },
    ]);
    setFormReworkQty('1');
    setFormReworkHours('');
    setFormReworkDest('Kho Thành phẩm');
    setFormReworkNote('');
    setEntryModalOpen(true);
  };

  const handleProductChangeInModal = (newProdId: number) => {
    setFormProductId(newProdId);
    const prod = products.find((p) => p.id === newProdId);
    if (!prod) return;
    const wStr =
      prod.weight_per_piece_kg !== null && prod.weight_per_piece_kg !== undefined
        ? String(prod.weight_per_piece_kg)
        : '';
    const pStr =
      lastPrices[newProdId] !== undefined ? String(lastPrices[newProdId]) : '';
    setFormScrapRows((prev) =>
      prev.map((r) => ({
        ...r,
        weight_kg: wStr || r.weight_kg,
        unit_price_vnd: pStr || r.unit_price_vnd,
      })),
    );
  };

  const handleSaveEntryModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formWorkshopId || !formProductId) {
      toast.error('Vui lòng chọn Phân xưởng và Sản phẩm.');
      return;
    }
    if (formItemType === 'SCRAP') {
      for (let i = 0; i < formScrapRows.length; i += 1) {
        const r = formScrapRows[i];
        const idxLabel = `Phôi #${i + 1}`;
        if (!r.piece_serial_code.trim()) {
          toast.error(`${idxLabel}: Vui lòng nhập Mã số phôi (không để trống).`);
          return;
        }
        const w = Number(r.weight_kg);
        if (!r.weight_kg.trim() || !Number.isFinite(w) || w <= 0) {
          toast.error(`${idxLabel}: Khối lượng (kg) phải lớn hơn 0.`);
          return;
        }
        const p = Number(r.stage_completion_pct);
        if (!r.stage_completion_pct.trim() || !Number.isFinite(p) || p <= 0 || p > 100) {
          toast.error(`${idxLabel}: % Công đoạn phải từ 1% đến 100%.`);
          return;
        }
        if (r.unit_price_vnd.trim() !== '') {
          const up = Number(r.unit_price_vnd);
          if (!Number.isFinite(up) || up < 0) {
            toast.error(`${idxLabel}: Đơn giá (VNĐ/kg) không được âm.`);
            return;
          }
        }
      }
    } else {
      const q = Number(formReworkQty);
      if (!Number.isInteger(q) || q < 1) {
        toast.error('Số lượng chi tiết phải là số nguyên >= 1.');
        return;
      }
      const h = Number(formReworkHours);
      if (!formReworkHours.trim() || !Number.isFinite(h) || h <= 0) {
        toast.error('Thời gian xử lý (giờ công) phải lớn hơn 0.');
        return;
      }
    }
    setSavingEntry(true);
    try {
      const payloadEntries =
        formItemType === 'SCRAP'
          ? formScrapRows.map((r) => ({
              workshop_unit_id: formWorkshopId,
              source_defect_row_id: activeSuggestion?.source_defect_row_id ?? null,
              entry_date: formEntryDate,
              item_type: 'SCRAP',
              product_id: formProductId,
              defect_type_id: formDefectTypeId,
              cause_text: formCauseText.trim(),
              handover_destination: r.handover_destination.trim() || 'Hồi liệu',
              piece_serial_code: r.piece_serial_code.trim() || null,
              weight_kg: r.weight_kg.trim() ? Number(r.weight_kg) : null,
              stage_completion_pct: r.stage_completion_pct.trim()
                ? Number(r.stage_completion_pct)
                : null,
              unit_price_vnd: r.unit_price_vnd.trim()
                ? Number(r.unit_price_vnd)
                : null,
              quantity: 1,
              workshop_preparer_name: formPreparer.trim(),
              note: r.note.trim() || null,
            }))
          : [
              {
                workshop_unit_id: formWorkshopId,
                source_defect_row_id: activeSuggestion?.source_defect_row_id ?? null,
                entry_date: formEntryDate,
                item_type: 'REWORK',
                product_id: formProductId,
                defect_type_id: formDefectTypeId,
                cause_text: formCauseText.trim(),
                handover_destination: formReworkDest.trim(),
                quantity: Math.max(1, Number(formReworkQty) || 1),
                rework_hours: formReworkHours.trim()
                  ? Number(formReworkHours)
                  : null,
                workshop_preparer_name: formPreparer.trim(),
                note: formReworkNote.trim() || null,
              },
            ];

      await apiFetch<PieceworkEntryItem[]>('/api/piecework/entries/batch', {
        method: 'POST',
        body: JSON.stringify({ entries: payloadEntries }),
      });
      setEntryModalOpen(false);
      toast.success('Đã lưu vào Sổ kê khai công phát sinh.');
      await loadWorkspaceData();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSavingEntry(false);
    }
  };

  const openEditEntry = (ent: PieceworkEntryItem) => {
    setEditingEntry(ent);
    setEditSerial(ent.piece_serial_code || '');
    setEditWeight(ent.weight_kg !== null ? String(ent.weight_kg) : '');
    setEditPct(
      ent.stage_completion_pct !== null ? String(ent.stage_completion_pct) : '',
    );
    setEditUnitPrice(
      ent.unit_price_vnd !== null ? String(ent.unit_price_vnd) : '',
    );
    setEditQty(String(ent.quantity || 1));
    setEditHours(ent.rework_hours !== null ? String(ent.rework_hours) : '');
    setEditCause(ent.cause_text || '');
    setEditDest(ent.handover_destination || '');
    setEditNote(ent.note || '');
  };

  const handleSaveEditEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEntry) return;
    const canEditTech =
      !editingEntry.kcs_verified || editingEntry.claim_sheet_status === 'RETURNED';
    if (editingEntry.item_type === 'SCRAP') {
      if (editUnitPrice.trim() !== '') {
        const up = Number(editUnitPrice);
        if (!Number.isFinite(up) || up < 0) {
          toast.error('Đơn giá (VNĐ/kg) không được âm.');
          return;
        }
      }
      if (canEditTech) {
        if (!editSerial.trim()) {
          toast.error('Mã số phôi không được để trống.');
          return;
        }
        const w = Number(editWeight);
        if (!editWeight.trim() || !Number.isFinite(w) || w <= 0) {
          toast.error('Khối lượng (kg) phải lớn hơn 0.');
          return;
        }
        const p = Number(editPct);
        if (!editPct.trim() || !Number.isFinite(p) || p <= 0 || p > 100) {
          toast.error('% Công đoạn phải từ 1% đến 100%.');
          return;
        }
      }
    } else if (canEditTech) {
      const q = Number(editQty);
      if (!Number.isInteger(q) || q < 1) {
        toast.error('Số lượng phải là số nguyên >= 1.');
        return;
      }
      const h = Number(editHours);
      if (!editHours.trim() || !Number.isFinite(h) || h <= 0) {
        toast.error('Thời gian xử lý (giờ) phải lớn hơn 0.');
        return;
      }
    }
    try {
      const body: Record<string, unknown> = {
        note: editNote.trim() || null,
      };
      if (editingEntry.item_type === 'SCRAP') {
        body.unit_price_vnd = editUnitPrice.trim() ? Number(editUnitPrice) : null;
      }
      if (canEditTech) {
        body.cause_text = editCause.trim();
        body.handover_destination = editDest.trim();
        if (editingEntry.item_type === 'SCRAP') {
          body.piece_serial_code = editSerial.trim() || null;
          body.weight_kg = editWeight.trim() ? Number(editWeight) : null;
          body.stage_completion_pct = editPct.trim() ? Number(editPct) : null;
        } else {
          body.quantity = Math.max(1, Number(editQty) || 1);
          body.rework_hours = editHours.trim() ? Number(editHours) : null;
        }
      }

      const updated = await apiFetch<PieceworkEntryItem>(
        `/api/piecework/entries/${editingEntry.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify(body),
        },
      );
      const resetNote =
        editingEntry.kcs_verified && !updated.kcs_verified
          ? ' Thông số kỹ thuật đã đổi — cần KCS xác nhận lại dòng này trước khi trình duyệt.'
          : '';
      setEditingEntry(null);
      toast.success(`Đã cập nhật dòng kê khai.${resetNote}`);
      await loadWorkspaceData();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const executeDeleteEntry = async (entryId: number) => {
    try {
      await apiFetch<void>(`/api/piecework/entries/${entryId}`, {
        method: 'DELETE',
      });
      setSelectedEntryIds((prev) => prev.filter((id) => id !== entryId));
      toast.success('Đã xóa dòng kê khai.');
      await loadWorkspaceData();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const handleKcsVerify = async (targetIds: number[], verified: boolean) => {
    if (targetIds.length === 0) return;
    try {
      await apiFetch<PieceworkEntryItem[]>('/api/piecework/entries/kcs-verify', {
        method: 'POST',
        body: JSON.stringify({
          entry_ids: targetIds,
          verified,
        }),
      });
      setSelectedEntryIds([]);
      toast.success(
        verified
          ? `KCS đã xác nhận ${targetIds.length} dòng hiện trường.`
          : 'Đã mở khóa xác nhận KCS để phân xưởng điều chỉnh.',
      );
      await loadWorkspaceData();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const openBundleSheetModal = (targetType?: PieceworkItemType) => {
    const baseReady =
      targetType === 'SCRAP'
        ? readyScrapEntries
        : targetType === 'REWORK'
          ? readyReworkEntries
          : readyToBundleEntries;
    const eligibleSelected = baseReady.filter((e) =>
      selectedEntryIds.includes(e.id),
    );
    const pool = eligibleSelected.length > 0 ? eligibleSelected : baseReady;
    if (pool.length === 0) {
      toast.error(
        'Chưa có dòng nào đã được KCS xác nhận để lập Phiếu tổng hợp. Hãy chờ KCS xác nhận trước.',
      );
      return;
    }
    const wsSet = new Set(pool.map((e) => e.workshop_unit_id));
    if (wsSet.size > 1) {
      toast.error('Vui lòng lọc theo 1 phân xưởng trước khi gom Phiếu tổng hợp.');
      return;
    }
    setSelectedEntryIds(pool.map((e) => e.id));
    const wsName = pool[0].workshop_unit.name;
    const activeFam = selectedFamilyId
      ? productFamilies.find((f) => f.id === selectedFamilyId)
      : null;
    const famLabel = activeFam ? ` - ${activeFam.name}` : '';
    const prefixTitle =
      targetType === 'SCRAP'
        ? `Phiếu thống kê Hàng Hủy bổ sung lương khoán${famLabel}`
        : targetType === 'REWORK'
          ? `Tổng hợp Hàng Lỗi chất lượng${famLabel}`
          : `Phiếu bổ sung lương khoán${famLabel}`;
    setSheetTitle(
      `${prefixTitle} (${formatDateVn(dateFrom)} – ${formatDateVn(dateTo)}) — ${wsName}`,
    );
    setSheetPreparedBy(session.user.full_name);
    setSheetNotes('');
    setCreateSheetModalOpen(true);
  };

  const handleCreateClaimSheet = async (e: React.FormEvent) => {
    e.preventDefault();
    const chosen = entries.filter(
      (ent) =>
        selectedEntryIds.includes(ent.id) &&
        ent.kcs_verified &&
        ent.claim_sheet_id === null,
    );
    if (chosen.length === 0) {
      toast.error('Không có dòng hợp lệ được chọn.');
      return;
    }
    try {
      const created = await apiFetch<PieceworkClaimSheetItem>(
        '/api/piecework/sheets',
        {
          method: 'POST',
          body: JSON.stringify({
            workshop_unit_id: chosen[0].workshop_unit_id,
            title: sheetTitle.trim(),
            period_start: dateFrom,
            period_end: dateTo,
            prepared_by: sheetPreparedBy.trim() || session.user.full_name,
            notes: sheetNotes.trim() || null,
            entry_ids: chosen.map((c) => c.id),
          }),
        },
      );
      setCreateSheetModalOpen(false);
      setSelectedEntryIds([]);
      setMainTab('claim_sheets');
      setActiveSheetId(created.id);
      setSheetDetailModalOpen(true);
      toast.success(`Đã tạo phiếu tổng hợp ${created.code}.`);
      await loadWorkspaceData();
      if (onSheetsChanged) onSheetsChanged();
      if (onNavigateToSheet) onNavigateToSheet(created.id);
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const handleSaveSheetMeta = async (
    sheet: PieceworkClaimSheetItem,
    { silentSuccess = false }: { silentSuccess?: boolean } = {},
  ): Promise<boolean> => {
    const cleanTitle = editSheetTitle.trim();
    if (!cleanTitle) {
      toast.error('Tiêu đề phiếu không được để trống.');
      return false;
    }
    if (editSheetPeriodStart && editSheetPeriodEnd && editSheetPeriodEnd < editSheetPeriodStart) {
      toast.error('Ngày kết thúc kỳ không được nhỏ hơn ngày bắt đầu.');
      return false;
    }
    setSavingSheetMeta(true);
    try {
      await apiFetch<PieceworkClaimSheetItem>(`/api/piecework/sheets/${sheet.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          title: cleanTitle,
          period_start: editSheetPeriodStart || sheet.period_start,
          period_end: editSheetPeriodEnd || sheet.period_end,
          prepared_by: editSheetPreparedBy.trim() || sheet.prepared_by,
          notes: editSheetNotes.trim() || null,
        }),
      });
      await loadWorkspaceData();
      if (onSheetsChanged) onSheetsChanged();
      if (!silentSuccess) {
        toast.success('Đã lưu thông tin phiếu tổng hợp.');
      }
      return true;
    } catch (err) {
      toast.error((err as Error).message);
      return false;
    } finally {
      setSavingSheetMeta(false);
    }
  };

  const handleSheetEntryMembership = async (
    sheet: PieceworkClaimSheetItem,
    nextEntryIds: number[],
    successMsg: string,
  ) => {
    if (nextEntryIds.length === 0) {
      toast.error('Phiếu tổng hợp phải có ít nhất 1 dòng. Nếu muốn hủy phiếu hãy bấm "Hủy phiếu (giữ dòng sổ)".');
      return;
    }
    setSavingSheetMeta(true);
    try {
      await apiFetch<PieceworkClaimSheetItem>(`/api/piecework/sheets/${sheet.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ entry_ids: nextEntryIds }),
      });
      setAddingEntryId('');
      await loadWorkspaceData();
      if (onSheetsChanged) onSheetsChanged();
      toast.success(successMsg);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSavingSheetMeta(false);
    }
  };

  const dirtySheetRowCount = Object.keys(dirtySheetRows).length;

  const handleSheetRowFieldChange = (
    ent: PieceworkEntryItem,
    field: keyof DirtySheetRowDraft,
    value: string,
  ) => {
    const orig = getOriginalSheetRowField(ent, field);
    setDirtySheetRows((prev) => {
      const currentRow = { ...(prev[ent.id] || {}) };
      if (value === orig) {
        delete currentRow[field];
      } else {
        currentRow[field] = value;
      }
      if (Object.keys(currentRow).length === 0) {
        const next = { ...prev };
        delete next[ent.id];
        return next;
      }
      return { ...prev, [ent.id]: currentRow };
    });
  };

  const handleSaveDirtySheetRows = useCallback(
    async (
      targetSheet?: PieceworkClaimSheetItem | null,
    ): Promise<{ ok: boolean; resetKcs: boolean }> => {
      const rows = Object.entries(dirtySheetRows);
      if (rows.length === 0) return { ok: true, resetKcs: false };
      const sheetRef = targetSheet ?? activeSheet;
      const pool = sheetRef?.entries?.length ? sheetRef.entries : entries;

      const payloads: { ent: PieceworkEntryItem; body: Record<string, unknown> }[] = [];
      for (const [idStr, draft] of rows) {
        const idNum = Number(idStr);
        const ent = pool.find((x) => x.id === idNum);
        if (!ent) continue;

        const body: Record<string, unknown> = {};
        if (ent.item_type === 'SCRAP') {
          if (draft.piece_serial_code !== undefined) {
            if (!draft.piece_serial_code.trim()) {
              toast.error(`Dòng #${ent.id}: Mã số phôi không được để trống.`);
              return { ok: false, resetKcs: false };
            }
            body.piece_serial_code = draft.piece_serial_code.trim();
          }
          if (draft.weight_kg !== undefined) {
            const w = Number(draft.weight_kg);
            if (!draft.weight_kg.trim() || !Number.isFinite(w) || w <= 0) {
              toast.error(`Dòng #${ent.id}: Khối lượng (kg) phải lớn hơn 0.`);
              return { ok: false, resetKcs: false };
            }
            body.weight_kg = w;
          }
          if (draft.stage_completion_pct !== undefined) {
            const p = Number(draft.stage_completion_pct);
            if (
              !draft.stage_completion_pct.trim() ||
              !Number.isFinite(p) ||
              p <= 0 ||
              p > 100
            ) {
              toast.error(`Dòng #${ent.id}: % Công đoạn phải từ 1% đến 100%.`);
              return { ok: false, resetKcs: false };
            }
            body.stage_completion_pct = p;
          }
          if (draft.unit_price_vnd !== undefined) {
            if (draft.unit_price_vnd.trim() !== '') {
              const up = Number(draft.unit_price_vnd);
              if (!Number.isFinite(up) || up < 0) {
                toast.error(`Dòng #${ent.id}: Đơn giá (VNĐ/kg) không được âm.`);
                return { ok: false, resetKcs: false };
              }
              body.unit_price_vnd = up;
            } else {
              body.unit_price_vnd = null;
            }
          }
        } else {
          if (draft.quantity !== undefined) {
            const q = Number(draft.quantity);
            if (!Number.isInteger(q) || q < 1) {
              toast.error(`Dòng #${ent.id}: Số lượng phải là số nguyên >= 1.`);
              return { ok: false, resetKcs: false };
            }
            body.quantity = q;
          }
          if (draft.rework_hours !== undefined) {
            const h = Number(draft.rework_hours);
            if (!draft.rework_hours.trim() || !Number.isFinite(h) || h <= 0) {
              toast.error(`Dòng #${ent.id}: Thời gian xử lý (giờ) phải lớn hơn 0.`);
              return { ok: false, resetKcs: false };
            }
            body.rework_hours = h;
          }
        }

        if (draft.cause_text !== undefined) {
          body.cause_text = draft.cause_text.trim();
        }
        if (draft.handover_destination !== undefined) {
          if (!draft.handover_destination.trim()) {
            toast.error(`Dòng #${ent.id}: Nơi giao không được để trống.`);
            return { ok: false, resetKcs: false };
          }
          body.handover_destination = draft.handover_destination.trim();
        }

        if (Object.keys(body).length > 0) {
          payloads.push({ ent, body });
        }
      }

      if (payloads.length === 0) {
        setDirtySheetRows({});
        return { ok: true, resetKcs: false };
      }

      setSavingSheetRows(true);
      try {
        let anyKcsReset = false;
        for (const item of payloads) {
          const updated = await apiFetch<PieceworkEntryItem>(
            `/api/piecework/entries/${item.ent.id}`,
            {
              method: 'PATCH',
              body: JSON.stringify(item.body),
            },
          );
          if (item.ent.kcs_verified && !updated.kcs_verified) {
            anyKcsReset = true;
          }
        }
        setDirtySheetRows({});
        await loadWorkspaceData();
        if (sheetRef) {
          void loadSheetHistory(sheetRef.id);
        }
        if (onSheetsChanged) onSheetsChanged();
        if (anyKcsReset) {
          toast.warning(
            'Đã lưu thay đổi thông số kỹ thuật. Các dòng vừa sửa đã mở khóa KCS — vui lòng nhờ KCS xác nhận lại hiện trường trước khi trình duyệt.',
          );
        } else {
          toast.success(`Đã lưu ${payloads.length} dòng chỉnh sửa trên phiếu.`);
        }
        return { ok: true, resetKcs: anyKcsReset };
      } catch (err) {
        toast.error((err as Error).message);
        return { ok: false, resetKcs: false };
      } finally {
        setSavingSheetRows(false);
      }
    },
    [
      activeSheet,
      entries,
      dirtySheetRows,
      loadWorkspaceData,
      loadSheetHistory,
      onSheetsChanged,
    ],
  );

  const handleSubmitSheetToKscl = async (sheet: PieceworkClaimSheetItem) => {
    if (dirtySheetRowCount > 0 && activeSheet && activeSheet.id === sheet.id) {
      const savedRows = await handleSaveDirtySheetRows(sheet);
      if (!savedRows.ok) return;
      if (savedRows.resetKcs) return;
    }
    const unverifiedCount = sheet.entries.filter((e) => !e.kcs_verified).length;
    if (unverifiedCount > 0) {
      toast.error(
        `Còn ${unverifiedCount} dòng chưa có xác nhận KCS (hoặc vừa sửa thông số kỹ thuật). Vui lòng nhờ KCS xác nhận lại trước khi trình duyệt.`,
      );
      return;
    }
    if (Object.keys(dirtyPrices).length > 0) {
      const okPrices = await handleSaveDirtyPrices();
      if (!okPrices) return;
    }
    if (activeSheet && activeSheet.id === sheet.id) {
      const metaChanged =
        editSheetTitle.trim() !== (sheet.title || '') ||
        editSheetPeriodStart !== (sheet.period_start || '') ||
        editSheetPeriodEnd !== (sheet.period_end || '') ||
        editSheetPreparedBy.trim() !== (sheet.prepared_by || '') ||
        (editSheetNotes.trim() || '') !== (sheet.notes || '');
      if (metaChanged) {
        const okMeta = await handleSaveSheetMeta(sheet, { silentSuccess: true });
        if (!okMeta) return;
      }
    }
    try {
      await apiFetch<PieceworkClaimSheetItem>(
        `/api/piecework/sheets/${sheet.id}/submit`,
        {
          method: 'POST',
          body: JSON.stringify({
            actor_name: editSheetPreparedBy.trim() || sheet.prepared_by,
          }),
        },
      );
      toast.success(`Đã gửi phiếu ${sheet.code} sang Phòng KSCL thẩm tra.`);
      await loadWorkspaceData();
      if (onSheetsChanged) onSheetsChanged();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const findNextPendingSheet = (
    currentSheetId: number,
    expectedStatus: 'PENDING_KSCL' | 'PENDING_TECH_DIRECTOR',
  ): PieceworkClaimSheetItem | null => {
    const pool = filteredSheets.length > 0 ? filteredSheets : sheets;
    const idx = pool.findIndex((s) => s.id === currentSheetId);
    if (idx >= 0) {
      const after = pool
        .slice(idx + 1)
        .find((s) => s.status === expectedStatus && s.id !== currentSheetId);
      if (after) return after;
    }
    return (
      pool.find((s) => s.status === expectedStatus && s.id !== currentSheetId) ||
      null
    );
  };

  const handleKsclSheetDecision = async (
    sheet: PieceworkClaimSheetItem,
    decision: 'approve' | 'return',
    overrideNote?: string,
  ) => {
    const noteToSend = (overrideNote ?? decisionNote).trim() || null;
    try {
      await apiFetch<PieceworkClaimSheetItem>(
        `/api/piecework/sheets/${sheet.id}/kscl-review?decision=${decision}`,
        {
          method: 'POST',
          body: JSON.stringify({
            note: noteToSend,
          }),
        },
      );
      setDecisionNote('');
      const nextPending =
        decision === 'approve'
          ? findNextPendingSheet(sheet.id, 'PENDING_KSCL')
          : null;
      await loadWorkspaceData();
      if (onSheetsChanged) onSheetsChanged();
      if (nextPending) {
        setActiveSheetId(nextPending.id);
        toast.success(
          `KSCL đã thẩm tra ${sheet.code} → Trình GĐKT. Đã mở phiếu kế tiếp ${nextPending.code}.`,
        );
      } else {
        toast.success(
          decision === 'approve'
            ? `Phòng KSCL đã thẩm tra phiếu ${sheet.code} và trình GĐKT phê duyệt.`
            : `Đã trả lại phiếu ${sheet.code} cho phân xưởng điều chỉnh.`,
        );
      }
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const handleDirectorSheetDecision = async (
    sheet: PieceworkClaimSheetItem,
    decision: 'approve' | 'return',
    overrideNote?: string,
  ) => {
    const noteToSend = (overrideNote ?? decisionNote).trim() || null;
    try {
      await apiFetch<PieceworkClaimSheetItem>(
        `/api/piecework/sheets/${sheet.id}/director-decision?decision=${decision}`,
        {
          method: 'POST',
          body: JSON.stringify({
            note: noteToSend,
          }),
        },
      );
      setDecisionNote('');
      const nextPending =
        decision === 'approve'
          ? findNextPendingSheet(sheet.id, 'PENDING_TECH_DIRECTOR')
          : null;
      await loadWorkspaceData();
      if (onSheetsChanged) onSheetsChanged();
      if (nextPending) {
        setActiveSheetId(nextPending.id);
        toast.success(
          `GĐKT đã phê duyệt ${sheet.code}. Đã mở phiếu kế tiếp ${nextPending.code}.`,
        );
      } else {
        toast.success(
          decision === 'approve'
            ? `GĐKT đã phê duyệt chính thức phiếu ${sheet.code}.`
            : `GĐKT đã trả lại phiếu ${sheet.code} để rà soát.`,
        );
      }
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const handleBatchSheetReview = async (
    sheetIds: number[],
    stage: 'kscl' | 'director',
    decision: 'approve' | 'return',
    noteText?: string,
  ) => {
    if (sheetIds.length === 0) return;
    setBatchProcessing(true);
    try {
      const endpoint =
        stage === 'kscl'
          ? '/api/piecework/sheets/batch-kscl-review'
          : '/api/piecework/sheets/batch-director-decision';
      const res = await apiFetch<PieceworkBatchReviewOut>(endpoint, {
        method: 'POST',
        body: JSON.stringify({
          sheet_ids: sheetIds,
          decision,
          note: noteText?.trim() || null,
        }),
      });
      setSelectedSheetIds([]);
      toast.success(
        decision === 'approve'
          ? stage === 'kscl'
            ? `KSCL đã thẩm tra ${res.updated_count} phiếu và trình GĐKT phê duyệt.`
            : `GĐKT đã phê duyệt hàng loạt ${res.updated_count} phiếu.`
          : `Đã trả lại ${res.updated_count} phiếu.`,
      );
      await loadWorkspaceData();
      if (onSheetsChanged) onSheetsChanged();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBatchProcessing(false);
    }
  };

  const executeDeleteDraftSheet = async (sheet: PieceworkClaimSheetItem) => {
    try {
      await apiFetch<void>(`/api/piecework/sheets/${sheet.id}`, {
        method: 'DELETE',
      });
      if (activeSheetId === sheet.id) {
        setSheetDetailModalOpen(false);
      }
      toast.success(`Đã hủy phiếu ${sheet.code}.`);
      await loadWorkspaceData();
      if (onSheetsChanged) onSheetsChanged();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const handleDownloadXlsx = async (sheet: PieceworkClaimSheetItem) => {
    try {
      const blob = await apiFetchBlob(
        `/api/piecework/sheets/${sheet.id}/export.xlsx`,
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${sheet.code}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const handlePriceInputChange = (ent: PieceworkEntryItem, rawVal: string) => {
    const trimmed = rawVal.trim();
    const parsed = trimmed === '' ? null : Number(trimmed);
    setDirtyPrices((prev) => {
      const next = { ...prev };
      if (
        (trimmed === '' || (!Number.isNaN(parsed) && parsed !== null)) &&
        parsed === ent.unit_price_vnd
      ) {
        delete next[ent.id];
      } else {
        next[ent.id] = rawVal;
      }
      return next;
    });
  };

  const dirtyPriceCount = Object.keys(dirtyPrices).length;

  const handleSaveDirtyPrices = useCallback(async (): Promise<boolean> => {
    const entriesList = Object.entries(dirtyPrices);
    if (entriesList.length === 0) return true;

    const updates: { id: number; nextPrice: number | null }[] = [];
    for (const [idStr, rawVal] of entriesList) {
      const trimmed = rawVal.trim();
      const parsed = trimmed === '' ? null : Number(trimmed);
      if (parsed !== null && (Number.isNaN(parsed) || parsed < 0)) {
        toast.error('Đơn giá phải là số không âm hợp lệ.');
        return false;
      }
      updates.push({ id: Number(idStr), nextPrice: parsed });
    }

    setSavingDirtyPrices(true);
    try {
      await Promise.all(
        updates.map((u) =>
          apiFetch<PieceworkEntryItem>(`/api/piecework/entries/${u.id}`, {
            method: 'PATCH',
            body: JSON.stringify({ unit_price_vnd: u.nextPrice }),
          }),
        ),
      );
      setDirtyPrices({});
      toast.success(`Đã lưu ${updates.length} đơn giá đã sửa.`);
      await loadWorkspaceData();
      return true;
    } catch (err) {
      toast.error((err as Error).message);
      return false;
    } finally {
      setSavingDirtyPrices(false);
    }
  }, [dirtyPrices, toast]);

  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's') {
        if (sheetDetailModalOpen && Object.keys(dirtySheetRows).length > 0 && !savingSheetRows) {
          ev.preventDefault();
          void handleSaveDirtySheetRows();
          return;
        }
        if (Object.keys(dirtyPrices).length > 0 && !savingDirtyPrices) {
          ev.preventDefault();
          void handleSaveDirtyPrices();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    sheetDetailModalOpen,
    dirtySheetRows,
    savingSheetRows,
    handleSaveDirtySheetRows,
    dirtyPrices,
    savingDirtyPrices,
    handleSaveDirtyPrices,
  ]);

  const handleConfirmModalSubmit = async (reason: string) => {
    if (!confirmAction) return;
    setConfirmLoading(true);
    try {
      if (confirmAction.kind === 'delete_entry') {
        await executeDeleteEntry(confirmAction.entryId);
      } else if (confirmAction.kind === 'unlock_kcs') {
        await handleKcsVerify([confirmAction.entryId], false);
      } else if (confirmAction.kind === 'delete_sheet') {
        await executeDeleteDraftSheet(confirmAction.sheet);
      } else if (confirmAction.kind === 'return_sheet') {
        if (confirmAction.stage === 'kscl') {
          await handleKsclSheetDecision(confirmAction.sheet, 'return', reason);
        } else {
          await handleDirectorSheetDecision(
            confirmAction.sheet,
            'return',
            reason,
          );
        }
      } else if (confirmAction.kind === 'batch_return') {
        await handleBatchSheetReview(
          confirmAction.sheetIds,
          confirmAction.stage,
          'return',
          reason,
        );
      }
      setConfirmAction(null);
    } finally {
      setConfirmLoading(false);
    }
  };

  const toggleSelectEntry = (id: number) => {
    setSelectedEntryIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const isSheetBatchEligible = (s: PieceworkClaimSheetItem) =>
    (canVerifyKscl && s.status === 'PENDING_KSCL') ||
    (canApproveDirector && s.status === 'PENDING_TECH_DIRECTOR');

  const toggleSelectSheet = (id: number) => {
    setSelectedSheetIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const renderStatusPill = (status: string) => {
    switch (status) {
      case 'APPROVED':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11.5px] font-semibold bg-[#ECFDF3] text-[#027A48]">
            <span className="w-1.5 h-1.5 rounded-full bg-[#12B76A]" />
            Đã phê duyệt (GĐKT)
          </span>
        );
      case 'PENDING_TECH_DIRECTOR':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11.5px] font-semibold bg-[#EEF2FF] text-[#4338CA]">
            <span className="w-1.5 h-1.5 rounded-full bg-[#4F46E5]" />
            Chờ GĐKT phê duyệt
          </span>
        );
      case 'PENDING_KSCL':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11.5px] font-semibold bg-[#FFFAEB] text-[#B54708]">
            <span className="w-1.5 h-1.5 rounded-full bg-[#F79009]" />
            Chờ P.KSCL thẩm tra
          </span>
        );
      case 'RETURNED':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11.5px] font-semibold bg-[#FEF3F2] text-[#B42318]">
            <span className="w-1.5 h-1.5 rounded-full bg-[#F04438]" />
            Trả lại chỉnh sửa
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11.5px] font-semibold bg-slate-100 text-slate-700">
            <span className="w-1.5 h-1.5 rounded-full bg-slate-400" />
            Bản nháp tại xưởng
          </span>
        );
    }
  };

  if (!isEligibleUserWorkshop) {
    return (
      <div className="max-w-3xl mx-auto mt-8 bg-white border border-[#EAECF0] rounded-xl p-6 text-center space-y-2">
        <AlertTriangle className="w-7 h-7 text-amber-500 mx-auto" />
        <h2 className="text-base font-bold text-[#101828]">
          Phân hệ dành cho PX Hoàn thiện, PX Gia công cơ khí &amp; PX Nhiệt luyện 1
        </h2>
        <p className="text-xs text-[#667085]">
          Tài khoản hiện tại thuộc đơn vị {session.user.workshop_unit?.name || 'khác'} nên không phát sinh bảng kê bù lương khoán công đoạn sau đúc.
        </p>
      </div>
    );
  }

  const renderFilterToolbar = (rightActions?: React.ReactNode) => (
    <div className="p-4 border-b border-slate-200 flex flex-wrap items-end justify-between gap-3">
      <div className="flex flex-wrap items-end gap-2.5 w-full lg:w-auto">
        {!isWorkshopRole && (
          <div className="w-full sm:w-auto">
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Phân xưởng
            </label>
            <select
              value={selectedWorkshopId ?? ''}
              onChange={(e) => {
                setSelectedWorkshopId(
                  e.target.value ? Number(e.target.value) : null,
                );
                setSelectedEntryIds([]);
              }}
              aria-label="Lọc theo phân xưởng"
              className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs font-semibold bg-white text-slate-900 w-full sm:w-auto"
            >
              <option value="">Tất cả 3 phân xưởng (HT · GCCK · NL1)</option>
              {workshops.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="w-full sm:w-auto">
          <label className="block text-[11px] font-semibold text-slate-600 mb-1">
            Họ sản phẩm
          </label>
          <select
            value={selectedFamilyId ?? ''}
            onChange={(e) => {
              const nextFam = e.target.value ? Number(e.target.value) : null;
              setSelectedFamilyId(nextFam);
              if (nextFam && selectedProductId) {
                const currProd = products.find((p) => p.id === selectedProductId);
                const effFam =
                  currProd?.product_family_id ||
                  currProd?.product_group?.product_family_id;
                if (effFam !== nextFam) {
                  setSelectedProductId(null);
                }
              }
              setSelectedEntryIds([]);
            }}
            aria-label="Lọc theo họ sản phẩm"
            className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs font-medium bg-white text-slate-900 w-full sm:w-auto sm:min-w-[165px]"
          >
            <option value="">Tất cả họ sản phẩm</option>
            {productFamilies.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </div>

        <div className="w-full sm:w-auto">
          <label className="block text-[11px] font-semibold text-slate-600 mb-1">
            Sản phẩm
          </label>
          <select
            value={selectedProductId ?? ''}
            onChange={(e) => {
              setSelectedProductId(
                e.target.value ? Number(e.target.value) : null,
              );
              setSelectedEntryIds([]);
            }}
            aria-label="Lọc theo sản phẩm"
            className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs font-medium bg-white text-slate-900 w-full sm:w-auto sm:min-w-[200px] sm:max-w-[240px]"
          >
            <option value="">
              Tất cả sản phẩm ({filteredProductOptions.length})
            </option>
            {filteredProductOptions.map((p) => (
              <option key={p.id} value={p.id}>
                {p.code} — {p.name}
              </option>
            ))}
          </select>
        </div>

        {mainTab !== 'claim_sheets' && (
          <QuickDatePresetBar
            dateFrom={dateFrom}
            dateTo={dateTo}
            onSelectRange={(from, to) => {
              setDateFrom(from);
              setDateTo(to);
              setSelectedEntryIds([]);
            }}
          />
        )}

        <div className="w-full sm:w-auto">
          <label className="block text-[11px] font-semibold text-slate-600 mb-1">
            Từ ngày
          </label>
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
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
            onChange={(e) => setDateTo(e.target.value)}
            className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white text-slate-900 w-full sm:w-auto"
          />
        </div>

        <div className="relative w-full sm:w-auto">
          <label className="block text-[11px] font-semibold text-slate-600 mb-1">
            Tìm kiếm nhanh
          </label>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Mã SP, tên SP, số phôi, nguyên nhân..."
              className="border border-slate-300 rounded-lg pl-8 pr-3 py-1.5 text-xs w-full sm:w-52 bg-white text-slate-900"
            />
          </div>
        </div>

        {(selectedFamilyId !== null ||
          selectedProductId !== null ||
          searchQuery.trim() !== '' ||
          (!isWorkshopRole && selectedWorkshopId !== null) ||
          (mainTab !== 'claim_sheets' &&
            (dateFrom !== defaultMonth.start || dateTo !== defaultMonth.end))) && (
          <button
            type="button"
            onClick={() => {
              setSelectedFamilyId(null);
              setSelectedProductId(null);
              setSearchQuery('');
              if (!isWorkshopRole) setSelectedWorkshopId(null);
              setDateFrom(defaultMonth.start);
              setDateTo(defaultMonth.end);
              setSelectedEntryIds([]);
            }}
            className="text-xs text-slate-500 hover:text-slate-900 px-2 py-1.5 underline"
          >
            Xóa lọc
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">{rightActions}</div>
    </div>
  );

  const pageTitle =
    mainTab === 'scrap_ledger'
      ? 'Sổ hàng hủy bù công đoạn'
      : mainTab === 'rework_ledger'
        ? 'Sổ hàng lỗi và xử lý phát sinh'
        : 'Phiếu tổng hợp trình duyệt';

  const pageSubtitle =
    mainTab === 'scrap_ledger'
      ? 'Kê khai phôi hủy dở dang sau đúc tại PX Hoàn thiện, GCCK, Nhiệt luyện — KCS xác nhận hiện trường và tính lương bù công đoạn.'
      : mainTab === 'rework_ledger'
        ? 'Kê khai sản phẩm lỗi phải xử lý thêm (hàn, mài, nắn...) — KCS xác nhận hiện trường và chốt giờ công phát sinh.'
        : 'Tổng hợp bảng kê hàng hủy & hàng lỗi xử lý đã qua KCS xác nhận để trình Phòng KSCL thẩm tra và GĐKT phê duyệt.';

  const scrapPendingKcsCount = scrapEntries.filter((e) => !e.kcs_verified).length;
  const scrapTotalWeight = scrapEntries.reduce(
    (acc, r) => acc + (r.weight_kg || 0),
    0,
  );
  const scrapTotalAmount = scrapEntries.reduce(
    (acc, r) => acc + (r.amount_vnd || 0),
    0,
  );

  const reworkPendingKcsCount = reworkEntries.filter((e) => !e.kcs_verified).length;
  const reworkTotalQty = reworkEntries.reduce((acc, r) => acc + r.quantity, 0);
  const reworkTotalHours = reworkEntries.reduce(
    (acc, r) => acc + (r.rework_hours || 0),
    0,
  );

  const sheetsDraftOrReturnedCount = filteredSheets.filter(
    (s) => s.status === 'DRAFT' || s.status === 'RETURNED',
  ).length;
  const sheetsPendingCount = filteredSheets.filter(
    (s) => s.status === 'PENDING_KSCL' || s.status === 'PENDING_TECH_DIRECTOR',
  ).length;
  const sheetsApprovedCount = filteredSheets.filter(
    (s) => s.status === 'APPROVED',
  ).length;

  return (
    <div className="space-y-4">
      {/* 1. Header Trang Độc lập theo Mục Menu */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            {!embedded && (
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="text-[22px] leading-7 font-bold tracking-[-0.015em] text-[#101828]">
                  {fixedTab ? pageTitle : 'Thống kê lỗi và lương phát sinh'}
                </h1>
                {!isWorkshopRole ? (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11.5px] font-medium bg-[#ECFDF3] text-[#027A48]">
                    <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-[#12B76A]" />
                    Phạm vi: PX Hoàn thiện · PX GCCK · PX Nhiệt luyện 1
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11.5px] font-medium bg-[#EEF2FF] text-[#4338CA]">
                    <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-[#4F46E5]" />
                    Đơn vị: {session.user.workshop_unit?.name || 'Phân xưởng'}
                  </span>
                )}
              </div>
            )}
            <p className={`text-[13px] text-[#667085] ${embedded ? '' : 'mt-1'}`}>
              {pageSubtitle}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={loadWorkspaceData}
              className="min-h-[44px] sm:min-h-0 sm:h-9 px-3.5 rounded-lg bg-white border border-[#D0D5DD] text-[13px] font-medium text-[#344054] hover:bg-[#F9FAFB] inline-flex items-center gap-1.5 transition"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-[#667085] ${loading ? 'animate-spin' : ''}`} />
              <span>Làm mới</span>
            </button>

            {canCreateEdit && mainTab !== 'claim_sheets' && (
              <button
                type="button"
                onClick={() =>
                  openManualEntryModal(
                    mainTab === 'rework_ledger' ? 'REWORK' : 'SCRAP',
                  )
                }
                className="min-h-[44px] sm:min-h-0 sm:h-9 px-4 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white text-[13px] font-semibold inline-flex items-center gap-1.5 shadow-2xs transition"
              >
                <Plus className="w-4 h-4" />
                <span>
                  {mainTab === 'rework_ledger'
                    ? 'Thêm dòng Hàng Lỗi'
                    : 'Thêm dòng Hàng Hủy'}
                </span>
              </button>
            )}
          </div>
        </div>

        {!fixedTab && (
          <div className="border-b border-[#EAECF0] flex items-center gap-6 overflow-x-auto">
            <button
              type="button"
              onClick={() => {
                setMainTab('scrap_ledger');
                setSelectedEntryIds([]);
              }}
              className={`min-h-[44px] sm:min-h-0 pt-2 sm:pt-0 pb-2.5 -mb-px text-[13.5px] inline-flex items-center gap-2 whitespace-nowrap transition-colors ${
                mainTab === 'scrap_ledger'
                  ? 'border-b-2 border-[#4F46E5] text-[#4F46E5] font-semibold'
                  : 'text-[#667085] hover:text-[#101828] font-medium'
              }`}
            >
              <Coins className="w-4 h-4" />
              <span>Sổ hàng hủy bù công đoạn ({scrapEntries.length})</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setMainTab('rework_ledger');
                setSelectedEntryIds([]);
              }}
              className={`min-h-[44px] sm:min-h-0 pt-2 sm:pt-0 pb-2.5 -mb-px text-[13.5px] inline-flex items-center gap-2 whitespace-nowrap transition-colors ${
                mainTab === 'rework_ledger'
                  ? 'border-b-2 border-[#4F46E5] text-[#4F46E5] font-semibold'
                  : 'text-[#667085] hover:text-[#101828] font-medium'
              }`}
            >
              <Hammer className="w-4 h-4" />
              <span>Sổ hàng lỗi và xử lý phát sinh ({reworkEntries.length})</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setMainTab('claim_sheets');
                setSelectedEntryIds([]);
              }}
              className={`min-h-[44px] sm:min-h-0 pt-2 sm:pt-0 pb-2.5 -mb-px text-[13.5px] inline-flex items-center gap-2 whitespace-nowrap transition-colors ${
                mainTab === 'claim_sheets'
                  ? 'border-b-2 border-[#4F46E5] text-[#4F46E5] font-semibold'
                  : 'text-[#667085] hover:text-[#101828] font-medium'
              }`}
            >
              <FileCheck2 className="w-4 h-4" />
              <span>Phiếu tổng hợp trình duyệt ({filteredSheets.length})</span>
            </button>
          </div>
        )}
      </div>

      {/* 2. Dải 4 Thẻ Pastel Tổng kết theo đúng trang đang mở */}
      {mainTab === 'scrap_ledger' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
          <div className="rounded-xl bg-[#EFF4FF] border border-indigo-300 shadow-xs px-4 py-3 flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-white border border-indigo-200/80 flex items-center justify-center text-[#4F46E5] shrink-0">
              <Layers className="w-4 h-4" />
            </div>
            <div>
              <div className="text-[18px] font-bold tabular-nums text-[#101828]">
                {scrapSuggestions.length} mục
              </div>
              <div className="text-[11.5px] text-[#475467]">
                Hàng hủy từ BC Ca chờ kê khai
              </div>
            </div>
          </div>

          <div className="rounded-xl bg-[#FFF6ED] border border-amber-300 shadow-xs px-4 py-3 flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-white border border-amber-200/80 flex items-center justify-center text-[#F79009] shrink-0">
              <Clock className="w-4 h-4" />
            </div>
            <div>
              <div className="text-[18px] font-bold tabular-nums text-[#101828]">
                {scrapPendingKcsCount} phôi
              </div>
              <div className="text-[11.5px] text-[#475467]">
                Chờ KCS xác nhận hiện trường
              </div>
            </div>
          </div>

          <div className="rounded-xl bg-[#ECFDF3] border border-emerald-300 shadow-xs px-4 py-3 flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-white border border-emerald-200/80 flex items-center justify-center text-[#12B76A] shrink-0">
              <Coins className="w-4 h-4" />
            </div>
            <div>
              <div className="text-[18px] font-bold tabular-nums text-[#101828]">
                {readyScrapEntries.length} phôi sẵn sàng
              </div>
              <div className="text-[11.5px] text-[#475467]">
                Đã KCS xác nhận · chờ gom phiếu
              </div>
            </div>
          </div>

          <div className="rounded-xl bg-[#F9F5FF] border border-purple-300 shadow-xs px-4 py-3 flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-white border border-purple-200/80 flex items-center justify-center text-[#7F56D9] shrink-0">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div>
              <div className="text-[18px] font-bold tabular-nums text-[#101828]">
                {formatVnd(scrapTotalAmount)} đ
              </div>
              <div className="text-[11.5px] text-[#475467]">
                Tổng {scrapEntries.length} phôi ·{' '}
                {scrapTotalWeight.toLocaleString('en-US', {
                  maximumFractionDigits: 2,
                })}{' '}
                kg
              </div>
            </div>
          </div>
        </div>
      )}

      {mainTab === 'rework_ledger' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
          <div className="rounded-xl bg-[#EFF4FF] border border-indigo-300 shadow-xs px-4 py-3 flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-white border border-indigo-200/80 flex items-center justify-center text-[#4F46E5] shrink-0">
              <Layers className="w-4 h-4" />
            </div>
            <div>
              <div className="text-[18px] font-bold tabular-nums text-[#101828]">
                {reworkSuggestions.length} mục
              </div>
              <div className="text-[11.5px] text-[#475467]">
                Hàng lỗi từ BC Ca chờ kê giờ
              </div>
            </div>
          </div>

          <div className="rounded-xl bg-[#FFF6ED] border border-amber-300 shadow-xs px-4 py-3 flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-white border border-amber-200/80 flex items-center justify-center text-[#F79009] shrink-0">
              <Clock className="w-4 h-4" />
            </div>
            <div>
              <div className="text-[18px] font-bold tabular-nums text-[#101828]">
                {reworkPendingKcsCount} dòng
              </div>
              <div className="text-[11.5px] text-[#475467]">
                Chờ KCS xác nhận hiện trường
              </div>
            </div>
          </div>

          <div className="rounded-xl bg-[#ECFDF3] border border-emerald-300 shadow-xs px-4 py-3 flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-white border border-emerald-200/80 flex items-center justify-center text-[#12B76A] shrink-0">
              <Hammer className="w-4 h-4" />
            </div>
            <div>
              <div className="text-[18px] font-bold tabular-nums text-[#101828]">
                {readyReworkEntries.length} dòng sẵn sàng
              </div>
              <div className="text-[11.5px] text-[#475467]">
                Đã KCS xác nhận · chờ gom phiếu
              </div>
            </div>
          </div>

          <div className="rounded-xl bg-[#F9F5FF] border border-purple-300 shadow-xs px-4 py-3 flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-white border border-purple-200/80 flex items-center justify-center text-[#7F56D9] shrink-0">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div>
              <div className="text-[18px] font-bold tabular-nums text-[#101828]">
                {reworkTotalHours.toLocaleString('en-US', {
                  maximumFractionDigits: 2,
                })}{' '}
                giờ
              </div>
              <div className="text-[11.5px] text-[#475467]">
                Tổng {reworkTotalQty} sản phẩm lỗi xử lý
              </div>
            </div>
          </div>
        </div>
      )}

      {mainTab === 'claim_sheets' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
          <div className="rounded-xl bg-[#EFF4FF] border border-indigo-300 shadow-xs px-4 py-3 flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-white border border-indigo-200/80 flex items-center justify-center text-[#4F46E5] shrink-0">
              <FileCheck2 className="w-4 h-4" />
            </div>
            <div>
              <div className="text-[18px] font-bold tabular-nums text-[#101828]">
                {filteredSheets.length} phiếu
              </div>
              <div className="text-[11.5px] text-[#475467]">
                Tổng số phiếu trong danh sách
              </div>
            </div>
          </div>

          <div className="rounded-xl bg-[#FFF6ED] border border-amber-300 shadow-xs px-4 py-3 flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-white border border-amber-200/80 flex items-center justify-center text-[#F79009] shrink-0">
              <Clock className="w-4 h-4" />
            </div>
            <div>
              <div className="text-[18px] font-bold tabular-nums text-[#101828]">
                {sheetsDraftOrReturnedCount} phiếu
              </div>
              <div className="text-[11.5px] text-[#475467]">
                Bản nháp tại xưởng / Trả lại sửa
              </div>
            </div>
          </div>

          <div className="rounded-xl bg-[#F9F5FF] border border-purple-300 shadow-xs px-4 py-3 flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-white border border-purple-200/80 flex items-center justify-center text-[#7F56D9] shrink-0">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div>
              <div className="text-[18px] font-bold tabular-nums text-[#101828]">
                {sheetsPendingCount} phiếu
              </div>
              <div className="text-[11.5px] text-[#475467]">
                Đang trình P.KSCL &amp; GĐKT duyệt
              </div>
            </div>
          </div>

          <div className="rounded-xl bg-[#ECFDF3] border border-emerald-300 shadow-xs px-4 py-3 flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-white border border-emerald-200/80 flex items-center justify-center text-[#12B76A] shrink-0">
              <CheckCircle2 className="w-4 h-4" />
            </div>
            <div>
              <div className="text-[18px] font-bold tabular-nums text-[#101828]">
                {sheetsApprovedCount} phiếu
              </div>
              <div className="text-[11.5px] text-[#475467]">
                Đã phê duyệt chính thức (GĐKT)
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 1: SỔ HÀNG HỦY BÙ CÔNG ĐOẠN (TRÌNH BÀY GỌN TRONG 1 DÒNG)          */}
      {/* ===================================================================== */}
      {mainTab === 'scrap_ledger' && (
        <div className="space-y-3">
          {scrapSuggestions.length > 0 && (
            <div className="rounded-xl bg-[#FFFDF5] border border-[#FDE68A] p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div
                  className="text-xs font-bold flex items-center gap-1.5"
                  style={{ color: 'var(--vico-warning-text)' }}
                >
                  <FileText className="w-3.5 h-3.5 text-[#D97706]" />
                  <span>
                    Có {scrapSuggestions.length} mục Hàng Hủy từ Báo cáo Ca (BM.KTCN.04.03) chờ kê khai bù công đoạn
                  </span>
                </div>
                <span
                  className="text-[11px]"
                  style={{ color: 'var(--vico-warning-text)' }}
                >
                  Bấm &ldquo;Kê khai hủy&rdquo; để kế thừa tự động
                </span>
              </div>

              <div className="space-y-1.5">
                {scrapSuggestions.map((sug) => (
                  <div
                    key={`${sug.source_defect_row_id}-SCRAP`}
                    className="bg-white border border-[#EAECF0] rounded-lg px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <span className="px-1.5 py-0.5 rounded text-[11px] font-bold bg-[#FEF3F2] text-[#B42318] shrink-0">
                        Hủy: {sug.remaining_qty} phôi
                      </span>
                      <span className="font-bold text-slate-900 whitespace-normal break-words leading-snug">
                        {sug.product.name}
                      </span>
                      <span className="text-slate-500 whitespace-normal break-words leading-snug">
                        ({sug.product.steel_grade} · {formatDateVn(sug.report_date)} ·{' '}
                        {sug.workshop_unit.name})
                      </span>
                      <span className="text-slate-600 whitespace-normal break-words leading-snug">
                        — Nguyên nhân: {sug.suggested_cause_text || '—'}
                      </span>
                    </div>

                    {canCreateEdit && (
                      <button
                        type="button"
                        onClick={() => openModalFromSuggestion(sug)}
                        className="shrink-0 min-h-[44px] sm:min-h-0 sm:h-7 px-3 sm:px-2.5 rounded-md bg-[#4F46E5] hover:bg-[#4338CA] text-white text-[11.5px] font-semibold inline-flex items-center gap-1"
                      >
                        <span>Kê khai hủy</span>
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-visible">
            {renderFilterToolbar(
              <>
                <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer select-none px-2 py-1.5 rounded-lg border border-slate-200 bg-slate-50 whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={unbundledOnly}
                    onChange={(e) => setUnbundledOnly(e.target.checked)}
                    className="rounded border-slate-300 text-[#4F46E5]"
                  />
                  <span>Chưa gom phiếu</span>
                </label>

                {canVerifyKscl && selectedEntryIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => handleKcsVerify(selectedEntryIds, true)}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-2xs whitespace-nowrap"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>KCS xác nhận ({selectedEntryIds.length} phôi)</span>
                  </button>
                )}

                {canCreateEdit && readyScrapEntries.length > 0 && (
                  <button
                    type="button"
                    onClick={() => openBundleSheetModal('SCRAP')}
                    className="px-3.5 py-1.5 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-2xs whitespace-nowrap"
                  >
                    <FileCheck2 className="w-3.5 h-3.5" />
                    <span>
                      Lập Phiếu Trình duyệt (
                      {selectedEntryIds.filter((id) =>
                        readyScrapEntries.some((r) => r.id === id),
                      ).length || readyScrapEntries.length}{' '}
                      phôi)
                    </span>
                  </button>
                )}
              </>,
            )}

            {isMobile ? (
              <div className="p-3 space-y-3">
                {scrapEntries.length === 0 ? (
                  <div className="py-10 text-center text-xs text-slate-400">
                    Chưa có dòng Hàng Hủy bù công đoạn nào phù hợp bộ lọc.
                  </div>
                ) : (
                  <>
                    {scrapEntries.map((ent) => {
                      const lockedBySheet =
                        ent.claim_sheet_status !== null &&
                        ent.claim_sheet_status !== 'DRAFT' &&
                        ent.claim_sheet_status !== 'RETURNED';
                      const canUnlock =
                        canVerifyKscl && ent.kcs_verified && !lockedBySheet;
                      const canEdit = canCreateEdit && !lockedBySheet;
                      const canDel =
                        canCreateEdit &&
                        !ent.kcs_verified &&
                        ent.claim_sheet_id === null;
                      const previewAmt =
                        dirtyPrices[ent.id] !== undefined
                          ? (() => {
                              const raw = dirtyPrices[ent.id].trim();
                              const parsed = raw === '' ? null : Number(raw);
                              return calcHalfUpAmount(
                                ent.weight_kg,
                                ent.stage_completion_pct,
                                parsed,
                              );
                            })()
                          : ent.amount_vnd;

                      return (
                        <article
                          key={ent.id}
                          className="rounded-xl border p-3.5 space-y-2.5 text-xs"
                          style={{
                            backgroundColor: 'var(--vico-bg-surface)',
                            borderColor: 'var(--vico-border)',
                          }}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <label className="inline-flex items-center gap-2 cursor-pointer min-h-[32px]">
                              <input
                                type="checkbox"
                                checked={selectedEntryIds.includes(ent.id)}
                                onChange={() => toggleSelectEntry(ent.id)}
                                className="rounded border-slate-300 text-[#4F46E5] w-4 h-4"
                              />
                              <span className="font-mono font-bold text-slate-900 whitespace-nowrap">
                                {formatDateVn(ent.entry_date)}
                              </span>
                              {!selectedWorkshopId && (
                                <span className="font-semibold text-slate-700 whitespace-normal break-words">
                                  · {ent.workshop_unit.name}
                                </span>
                              )}
                            </label>

                            {ent.kcs_verified ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 font-semibold whitespace-nowrap">
                                <CheckCircle2 className="w-3 h-3" />
                                <span>{ent.kcs_verified_by || 'Đã XN'}</span>
                              </span>
                            ) : (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 font-medium whitespace-nowrap">
                                Chờ KCS
                              </span>
                            )}
                          </div>

                          <div className="space-y-1">
                            <div className="font-bold text-slate-900 whitespace-normal break-words leading-snug">
                              {ent.product.name}
                              {ent.claim_sheet_code && (
                                <span className="ml-1.5 text-[11px] font-semibold text-[#4F46E5] whitespace-nowrap">
                                  [{ent.claim_sheet_code}]
                                </span>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-2 text-[11.5px]">
                              <span className="font-mono font-bold text-blue-800 whitespace-nowrap">
                                Mã phôi: {ent.piece_serial_code || 'Chưa nhập'}
                              </span>
                              <span className="text-slate-600 whitespace-normal break-words">
                                · Mác: {ent.product.steel_grade}
                              </span>
                              {ent.handover_destination && (
                                <span className="text-slate-600 whitespace-normal break-words">
                                  · Giao: {ent.handover_destination}
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="rounded-lg bg-rose-50/70 border border-rose-200/80 px-2.5 py-2 text-rose-800 font-medium whitespace-normal break-words leading-snug">
                            Nguyên nhân: {ent.cause_text || '—'}
                          </div>

                          <div className="grid grid-cols-3 gap-2 rounded-lg bg-slate-50 border border-slate-200 p-2 text-[11.5px] tabular-nums">
                            <div>
                              <div className="text-[10.5px] text-slate-500">KL (kg)</div>
                              <div className="font-bold text-slate-900 whitespace-nowrap">
                                {ent.weight_kg ?? '—'}
                              </div>
                            </div>
                            <div>
                              <div className="text-[10.5px] text-slate-500">% CĐ</div>
                              <div className="font-semibold text-slate-800 whitespace-nowrap">
                                {ent.stage_completion_pct !== null
                                  ? `${ent.stage_completion_pct}%`
                                  : '—'}
                              </div>
                            </div>
                            <div className="text-right">
                              <div className="text-[10.5px] text-slate-500">Thành tiền</div>
                              <div className="font-extrabold text-[#4F46E5] whitespace-nowrap">
                                {formatVnd(previewAmt)} đ
                              </div>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-[11px] font-semibold text-slate-600">
                              Đơn giá (đ/kg):
                            </span>
                            {canCreateEdit && !lockedBySheet ? (
                              <input
                                type="number"
                                min={0}
                                step="any"
                                aria-label={`Đơn giá phôi ${ent.piece_serial_code || ent.id}`}
                                value={
                                  dirtyPrices[ent.id] !== undefined
                                    ? dirtyPrices[ent.id]
                                    : ent.unit_price_vnd ?? ''
                                }
                                placeholder="Giá..."
                                onChange={(ev) =>
                                  handlePriceInputChange(ent, ev.target.value)
                                }
                                className="w-36 min-h-[40px] px-2.5 text-right border rounded-lg text-xs tabular-nums focus:outline-none"
                                style={{
                                  backgroundColor:
                                    dirtyPrices[ent.id] !== undefined
                                      ? 'var(--vico-warning-soft)'
                                      : 'var(--vico-bg-surface)',
                                  borderColor:
                                    dirtyPrices[ent.id] !== undefined
                                      ? 'var(--vico-warning)'
                                      : 'var(--vico-border-strong)',
                                  color: 'var(--vico-text-primary)',
                                }}
                              />
                            ) : (
                              <span className="font-mono font-bold text-slate-900 tabular-nums whitespace-nowrap">
                                {formatVnd(ent.unit_price_vnd)} đ
                              </span>
                            )}
                          </div>

                          {(canVerifyKscl && !ent.kcs_verified) || canEdit || canUnlock || canDel ? (
                            <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center gap-2">
                              {!ent.kcs_verified && canVerifyKscl && (
                                <button
                                  type="button"
                                  onClick={() => handleKcsVerify([ent.id], true)}
                                  className="vico-btn-tonal min-h-[44px] flex-1 px-3 py-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                                >
                                  <Check className="w-4 h-4" />
                                  <span>Xác nhận</span>
                                </button>
                              )}
                              {canEdit && (
                                <button
                                  type="button"
                                  onClick={() => openEditEntry(ent)}
                                  className="vico-btn-secondary min-h-[44px] px-3 py-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                  <span>Sửa</span>
                                </button>
                              )}
                              {canUnlock && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setConfirmAction({
                                      kind: 'unlock_kcs',
                                      entryId: ent.id,
                                      label: `${ent.product.name}${ent.piece_serial_code ? ` (${ent.piece_serial_code})` : ''}`,
                                    })
                                  }
                                  className="vico-btn-secondary min-h-[44px] px-3 py-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                                  style={{ color: 'var(--vico-warning-text)' }}
                                >
                                  <Unlock className="w-3.5 h-3.5" />
                                  <span>Mở khóa KCS</span>
                                </button>
                              )}
                              {canDel && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setConfirmAction({
                                      kind: 'delete_entry',
                                      entryId: ent.id,
                                      label: `${ent.product.name}${ent.piece_serial_code ? ` (${ent.piece_serial_code})` : ''}`,
                                    })
                                  }
                                  className="min-h-[44px] px-3 py-2 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>Xóa</span>
                                </button>
                              )}
                            </div>
                          ) : null}
                        </article>
                      );
                    })}

                    <div className="rounded-xl bg-slate-100/90 border border-slate-200 p-3 flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-slate-900 tabular-nums">
                      <span>Tổng cộng ({scrapEntries.length} phôi):</span>
                      <div className="flex items-center gap-3">
                        <span>
                          {scrapTotalWeight.toLocaleString('en-US', {
                            maximumFractionDigits: 2,
                          })}{' '}
                          kg
                        </span>
                        <span className="text-[#4F46E5]">{formatVnd(scrapTotalAmount)} đ</span>
                      </div>
                    </div>
                  </>
                )}
              </div>
            ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-100/90 text-slate-700 border-b border-slate-200 text-left">
                    <th className="py-2 px-2.5 w-8 text-center font-bold whitespace-nowrap">
                      Chọn
                    </th>
                    <th className="py-2 px-2.5 font-bold whitespace-nowrap">
                      Ngày
                    </th>
                    {!selectedWorkshopId && (
                      <th className="py-2 px-2.5 font-bold whitespace-nowrap">
                        Phân xưởng
                      </th>
                    )}
                    <th className="py-2 px-2.5 font-bold whitespace-nowrap">
                      Sản phẩm
                    </th>
                    <th className="py-2 px-2.5 font-bold whitespace-nowrap">
                      Mã phôi
                    </th>
                    <th className="py-2 px-2.5 font-bold whitespace-nowrap">
                      Mác thép
                    </th>
                    <th className="py-2 px-2.5 font-bold whitespace-nowrap">
                      Nguyên nhân hủy
                    </th>
                    <th className="py-2 px-2.5 font-bold text-right whitespace-nowrap">
                      KL (kg)
                    </th>
                    <th className="py-2 px-2.5 font-bold text-center whitespace-nowrap">
                      % CĐ
                    </th>
                    <th className="py-2 px-2.5 font-bold whitespace-nowrap">
                      Nơi giao
                    </th>
                    <th className="py-2 px-2.5 font-bold text-right whitespace-nowrap">
                      Đơn giá
                    </th>
                    <th className="py-2 px-2.5 font-bold text-right whitespace-nowrap">
                      Thành tiền
                    </th>
                    <th className="py-2 px-2.5 font-bold text-center whitespace-nowrap">
                      KCS
                    </th>
                    <th className="py-2 px-2.5 font-bold text-right whitespace-nowrap sticky right-0 z-20 bg-slate-100 dark:bg-[#1E2430] border-l border-slate-200/80 shadow-[-4px_0_8px_-4px_rgba(15,23,42,0.08)]">
                      Thao tác
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {scrapEntries.length === 0 ? (
                    <tr>
                      <td
                        colSpan={selectedWorkshopId ? 13 : 14}
                        className="py-10 text-center text-slate-400"
                      >
                        Chưa có dòng Hàng Hủy bù công đoạn nào phù hợp bộ lọc.
                      </td>
                    </tr>
                  ) : (
                    scrapEntries.map((ent) => {
                      const lockedBySheet =
                        ent.claim_sheet_status !== null &&
                        ent.claim_sheet_status !== 'DRAFT' &&
                        ent.claim_sheet_status !== 'RETURNED';
                      const famName =
                        ent.product.product_family?.name ||
                        ent.product.product_group?.product_family?.name;

                      return (
                        <tr key={ent.id} className="hover:bg-slate-50/80 transition">
                          <td className="py-1.5 px-2.5 text-center whitespace-nowrap">
                            <input
                              type="checkbox"
                              checked={selectedEntryIds.includes(ent.id)}
                              onChange={() => toggleSelectEntry(ent.id)}
                              className="rounded border-slate-300 text-[#4F46E5]"
                            />
                          </td>
                          <td className="py-1.5 px-2.5 font-mono font-bold text-slate-900 whitespace-nowrap">
                            {formatDateVn(ent.entry_date)}
                          </td>
                          {!selectedWorkshopId && (
                            <td className="py-1.5 px-2.5 font-semibold text-slate-800 min-w-[110px] whitespace-normal break-words leading-snug">
                              {ent.workshop_unit.name}
                            </td>
                          )}
                          <td
                            className="py-1.5 px-2.5 min-w-[150px] max-w-[240px] whitespace-normal break-words leading-snug"
                            title={`${ent.product.name}${famName ? ` · Họ SP: ${famName}` : ''}`}
                          >
                            <span className="font-bold text-slate-900">
                              {ent.product.name}
                            </span>
                            {ent.claim_sheet_code && (
                              <span className="ml-1 text-[11px] font-semibold text-[#4F46E5] whitespace-nowrap">
                                [{ent.claim_sheet_code}]
                              </span>
                            )}
                          </td>
                          <td className="py-1.5 px-2.5 font-mono font-bold text-blue-800 whitespace-nowrap">
                            {ent.piece_serial_code || (
                              <span className="text-rose-600 font-sans font-semibold">
                                Chưa nhập
                              </span>
                            )}
                          </td>
                          <td className="py-1.5 px-2.5 text-slate-700 min-w-[90px] whitespace-normal break-words leading-snug">
                            {ent.product.steel_grade}
                          </td>
                          <td
                            className="py-1.5 px-2.5 text-rose-800 font-medium min-w-[150px] max-w-[240px] whitespace-normal break-words leading-snug"
                            title={ent.cause_text || ''}
                          >
                            {ent.cause_text || '—'}
                          </td>
                          <td className="py-1.5 px-2.5 text-right tabular-nums font-bold text-slate-900 whitespace-nowrap">
                            {ent.weight_kg ?? '—'}
                          </td>
                          <td className="py-1.5 px-2.5 text-center tabular-nums font-semibold text-slate-800 whitespace-nowrap">
                            {ent.stage_completion_pct !== null
                              ? `${ent.stage_completion_pct}%`
                              : '—'}
                          </td>
                          <td className="py-1.5 px-2.5 text-slate-700 min-w-[100px] whitespace-normal break-words leading-snug">
                            {ent.handover_destination || '—'}
                          </td>
                          <td className="py-1.5 px-2.5 text-right tabular-nums whitespace-nowrap">
                            {canCreateEdit && !lockedBySheet ? (
                              <input
                                type="number"
                                min={0}
                                step="any"
                                aria-label={`Đơn giá phôi ${ent.piece_serial_code || ent.id}`}
                                value={
                                  dirtyPrices[ent.id] !== undefined
                                    ? dirtyPrices[ent.id]
                                    : ent.unit_price_vnd ?? ''
                                }
                                placeholder="Giá..."
                                onChange={(ev) =>
                                  handlePriceInputChange(ent, ev.target.value)
                                }
                                className="w-24 h-7 px-1.5 text-right border rounded text-xs tabular-nums focus:outline-none"
                                style={{
                                  backgroundColor:
                                    dirtyPrices[ent.id] !== undefined
                                      ? 'var(--vico-warning-soft)'
                                      : 'var(--vico-bg-surface)',
                                  borderColor:
                                    dirtyPrices[ent.id] !== undefined
                                      ? 'var(--vico-warning)'
                                      : 'var(--vico-border-strong)',
                                  color: 'var(--vico-text-primary)',
                                }}
                              />
                            ) : (
                              formatVnd(ent.unit_price_vnd)
                            )}
                          </td>
                          <td className="py-1.5 px-2.5 text-right tabular-nums font-extrabold text-slate-900 whitespace-nowrap">
                            {(() => {
                              if (dirtyPrices[ent.id] !== undefined) {
                                const raw = dirtyPrices[ent.id].trim();
                                const parsed = raw === '' ? null : Number(raw);
                                const previewAmt = calcHalfUpAmount(
                                  ent.weight_kg,
                                  ent.stage_completion_pct,
                                  parsed,
                                );
                                return formatVnd(previewAmt);
                              }
                              return formatVnd(ent.amount_vnd);
                            })()}
                          </td>
                          <td className="py-1.5 px-2.5 text-center whitespace-nowrap">
                            {ent.kcs_verified ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 font-semibold">
                                <CheckCircle2 className="w-3 h-3" />
                                <span>{ent.kcs_verified_by || 'Đã XN'}</span>
                              </span>
                            ) : canVerifyKscl ? (
                              <button
                                type="button"
                                onClick={() => handleKcsVerify([ent.id], true)}
                                className="vico-btn-tonal px-2.5 py-0.5 rounded text-xs font-semibold"
                              >
                                Xác nhận
                              </button>
                            ) : (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 font-medium">
                                Chờ KCS
                              </span>
                            )}
                          </td>
                          <td className={`py-1.5 px-2.5 text-right whitespace-nowrap sticky right-0 bg-white dark:bg-[#161B26] border-l border-slate-200/80 shadow-[-4px_0_8px_-4px_rgba(15,23,42,0.08)] ${openRowMenuKey === `scrap-${ent.id}` ? 'z-40' : 'z-10'}`}>
                            {(() => {
                              const canUnlock =
                                canVerifyKscl && ent.kcs_verified && !lockedBySheet;
                              const canEdit = canCreateEdit && !lockedBySheet;
                              const canDel =
                                canCreateEdit &&
                                !ent.kcs_verified &&
                                ent.claim_sheet_id === null;
                              if (!canUnlock && !canEdit && !canDel) {
                                return <span className="text-slate-400">—</span>;
                              }
                              const menuKey = `scrap-${ent.id}`;
                              return (
                                <div className="relative inline-block" data-pw-row-menu>
                                  <button
                                    type="button"
                                    aria-label={`Thao tác dòng ${ent.id}`}
                                    aria-expanded={openRowMenuKey === menuKey}
                                    onClick={() =>
                                      setOpenRowMenuKey((prev) =>
                                        prev === menuKey ? null : menuKey,
                                      )
                                    }
                                    className="vico-btn-secondary w-7 h-7 rounded-md inline-flex items-center justify-center"
                                  >
                                    <MoreHorizontal className="w-3.5 h-3.5" />
                                  </button>
                                  {openRowMenuKey === menuKey && (
                                    <div
                                      role="menu"
                                      className="absolute right-0 mt-1 w-40 rounded-xl border py-1 z-50 text-left"
                                      style={{
                                        backgroundColor: 'var(--vico-bg-surface)',
                                        borderColor: 'var(--vico-border)',
                                        boxShadow: 'var(--vico-shadow-md)',
                                      }}
                                    >
                                      {canEdit && (
                                        <button
                                          type="button"
                                          role="menuitem"
                                          onClick={() => {
                                            setOpenRowMenuKey(null);
                                            openEditEntry(ent);
                                          }}
                                          className="w-full px-3 py-1.5 text-xs font-medium flex items-center gap-2 hover:bg-slate-100"
                                          style={{ color: 'var(--vico-text-primary)' }}
                                        >
                                          <Pencil className="w-3.5 h-3.5" />
                                          <span>Sửa dòng</span>
                                        </button>
                                      )}
                                      {canUnlock && (
                                        <button
                                          type="button"
                                          role="menuitem"
                                          onClick={() => {
                                            setOpenRowMenuKey(null);
                                            setConfirmAction({
                                              kind: 'unlock_kcs',
                                              entryId: ent.id,
                                              label: `${ent.product.name}${ent.piece_serial_code ? ` (${ent.piece_serial_code})` : ''}`,
                                            });
                                          }}
                                          className="w-full px-3 py-1.5 text-xs font-medium flex items-center gap-2 hover:bg-amber-50"
                                          style={{ color: 'var(--vico-warning-text)' }}
                                        >
                                          <Unlock className="w-3.5 h-3.5" />
                                          <span>Mở khóa KCS</span>
                                        </button>
                                      )}
                                      {canDel && (
                                        <button
                                          type="button"
                                          role="menuitem"
                                          onClick={() => {
                                            setOpenRowMenuKey(null);
                                            setConfirmAction({
                                              kind: 'delete_entry',
                                              entryId: ent.id,
                                              label: `${ent.product.name}${ent.piece_serial_code ? ` (${ent.piece_serial_code})` : ''}`,
                                            });
                                          }}
                                          className="w-full px-3 py-1.5 text-xs font-semibold flex items-center gap-2 hover:bg-rose-50"
                                          style={{ color: 'var(--vico-danger-text)' }}
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                          <span>Xóa dòng</span>
                                        </button>
                                      )}
                                    </div>
                                  )}
                                </div>
                              );
                            })()}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
                {scrapEntries.length > 0 && (
                  <tfoot>
                    <tr className="bg-slate-100/80 border-t border-slate-200 font-bold text-slate-900 whitespace-nowrap">
                      <td
                        colSpan={selectedWorkshopId ? 6 : 7}
                        className="py-2 px-2.5 text-right"
                      >
                        Tổng cộng ({scrapEntries.length} phôi):
                      </td>
                      <td className="py-2 px-2.5 text-right tabular-nums">
                        {scrapTotalWeight.toLocaleString('en-US', {
                          maximumFractionDigits: 2,
                        })}{' '}
                        kg
                      </td>
                      <td colSpan={3} />
                      <td className="py-2 px-2.5 text-right tabular-nums text-[#4F46E5]">
                        {formatVnd(scrapTotalAmount)} đ
                      </td>
                      <td colSpan={2} />
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
            )}

            {dirtyPriceCount > 0 && (
              <div
                className="sticky bottom-0 z-30 border-t px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 rounded-b-xl"
                style={{
                  backgroundColor: 'var(--vico-bg-elevated)',
                  borderColor: 'var(--vico-warning)',
                  boxShadow: 'var(--vico-shadow-md)',
                }}
              >
                <div className="flex items-center gap-2 text-xs font-semibold tabular-nums">
                  <span
                    className="px-2 py-0.5 rounded-full font-bold"
                    style={{
                      backgroundColor: 'var(--vico-warning-soft)',
                      color: 'var(--vico-warning-text)',
                    }}
                  >
                    {dirtyPriceCount} thay đổi
                  </span>
                  <span style={{ color: 'var(--vico-text-primary)' }}>
                    Có {dirtyPriceCount} đơn giá đã chỉnh sửa chưa lưu (Ctrl+S)
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={savingDirtyPrices}
                    onClick={() => setDirtyPrices({})}
                    className="vico-btn-secondary px-3 py-1.5 rounded-lg text-xs font-semibold"
                  >
                    Hủy
                  </button>
                  <button
                    type="button"
                    disabled={savingDirtyPrices}
                    onClick={handleSaveDirtyPrices}
                    className="vico-btn-primary px-3.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 tabular-nums"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>
                      {savingDirtyPrices
                        ? 'Đang lưu...'
                        : `Lưu đơn giá đã sửa (${dirtyPriceCount})`}
                    </span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: SỔ HÀNG LỖI VÀ XỬ LÝ PHÁT SINH (TRÌNH BÀY GỌN TRONG 1 DÒNG)     */}
      {/* ===================================================================== */}
      {mainTab === 'rework_ledger' && (
        <div className="space-y-3">
          {reworkSuggestions.length > 0 && (
            <div className="rounded-xl bg-[#FFFDF5] border border-[#FDE68A] p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div
                  className="text-xs font-bold flex items-center gap-1.5"
                  style={{ color: 'var(--vico-warning-text)' }}
                >
                  <FileText className="w-3.5 h-3.5 text-[#D97706]" />
                  <span>
                    Có {reworkSuggestions.length} mục Hàng Lỗi xử lý từ Báo cáo Ca (BM.KTCN.04.03) chờ kê khai giờ công
                  </span>
                </div>
                <span
                  className="text-[11px]"
                  style={{ color: 'var(--vico-warning-text)' }}
                >
                  Bấm &ldquo;Kê khai giờ công&rdquo; để kế thừa tự động
                </span>
              </div>

              <div className="space-y-1.5">
                {reworkSuggestions.map((sug) => (
                  <div
                    key={`${sug.source_defect_row_id}-REWORK`}
                    className="bg-white border border-[#EAECF0] rounded-lg px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <span className="px-1.5 py-0.5 rounded text-[11px] font-bold bg-[#FFFAEB] text-[#B54708] shrink-0">
                        Xử lý: {sug.remaining_qty} cái
                      </span>
                      <span className="font-bold text-slate-900 whitespace-normal break-words leading-snug">
                        {sug.product.name}
                      </span>
                      <span className="text-slate-500 whitespace-normal break-words leading-snug">
                        ({sug.product.steel_grade} · {formatDateVn(sug.report_date)} ·{' '}
                        {sug.workshop_unit.name})
                      </span>
                      <span className="text-slate-600 whitespace-normal break-words leading-snug">
                        — Nguyên nhân: {sug.suggested_cause_text || '—'}
                      </span>
                    </div>

                    {canCreateEdit && (
                      <button
                        type="button"
                        onClick={() => openModalFromSuggestion(sug)}
                        className="shrink-0 min-h-[44px] sm:min-h-0 sm:h-7 px-3 sm:px-2.5 rounded-md bg-[#4F46E5] hover:bg-[#4338CA] text-white text-[11.5px] font-semibold inline-flex items-center gap-1"
                      >
                        <span>Kê khai giờ công</span>
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-visible">
            {renderFilterToolbar(
              <>
                <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer select-none px-2 py-1.5 rounded-lg border border-slate-200 bg-slate-50 whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={unbundledOnly}
                    onChange={(e) => setUnbundledOnly(e.target.checked)}
                    className="rounded border-slate-300 text-[#4F46E5]"
                  />
                  <span>Chưa gom phiếu</span>
                </label>

                {canVerifyKscl && selectedEntryIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => handleKcsVerify(selectedEntryIds, true)}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-2xs whitespace-nowrap"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>KCS xác nhận ({selectedEntryIds.length} dòng)</span>
                  </button>
                )}

                {canCreateEdit && readyReworkEntries.length > 0 && (
                  <button
                    type="button"
                    onClick={() => openBundleSheetModal('REWORK')}
                    className="px-3.5 py-1.5 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-2xs whitespace-nowrap"
                  >
                    <FileCheck2 className="w-3.5 h-3.5" />
                    <span>
                      Lập Phiếu Trình duyệt (
                      {selectedEntryIds.filter((id) =>
                        readyReworkEntries.some((r) => r.id === id),
                      ).length || readyReworkEntries.length}{' '}
                      dòng)
                    </span>
                  </button>
                )}
              </>,
            )}

            {isMobile ? (
              <div className="p-3 space-y-3">
                {reworkEntries.length === 0 ? (
                  <div className="py-10 text-center text-xs text-slate-400">
                    Chưa có dòng Hàng Lỗi xử lý phát sinh nào phù hợp bộ lọc.
                  </div>
                ) : (
                  <>
                    {reworkEntries.map((ent) => {
                      const lockedBySheet =
                        ent.claim_sheet_status !== null &&
                        ent.claim_sheet_status !== 'DRAFT' &&
                        ent.claim_sheet_status !== 'RETURNED';
                      const canUnlock =
                        canVerifyKscl && ent.kcs_verified && !lockedBySheet;
                      const canEdit = canCreateEdit && !lockedBySheet;
                      const canDel =
                        canCreateEdit &&
                        !ent.kcs_verified &&
                        ent.claim_sheet_id === null;

                      return (
                        <article
                          key={ent.id}
                          className="rounded-xl border p-3.5 space-y-2.5 text-xs"
                          style={{
                            backgroundColor: 'var(--vico-bg-surface)',
                            borderColor: 'var(--vico-border)',
                          }}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <label className="inline-flex items-center gap-2 cursor-pointer min-h-[32px]">
                              <input
                                type="checkbox"
                                checked={selectedEntryIds.includes(ent.id)}
                                onChange={() => toggleSelectEntry(ent.id)}
                                className="rounded border-slate-300 text-[#4F46E5] w-4 h-4"
                              />
                              <span className="font-mono font-bold text-slate-900 whitespace-nowrap">
                                {formatDateVn(ent.entry_date)}
                              </span>
                              {!selectedWorkshopId && (
                                <span className="font-semibold text-slate-700 whitespace-normal break-words">
                                  · {ent.workshop_unit.name}
                                </span>
                              )}
                            </label>

                            {ent.kcs_verified ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 font-semibold whitespace-nowrap">
                                <CheckCircle2 className="w-3 h-3" />
                                <span>{ent.kcs_verified_by || 'Đã XN'}</span>
                              </span>
                            ) : (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 font-medium whitespace-nowrap">
                                Chờ KCS
                              </span>
                            )}
                          </div>

                          <div className="space-y-1">
                            <div className="font-bold text-slate-900 whitespace-normal break-words leading-snug">
                              {ent.product.name}
                              {ent.claim_sheet_code && (
                                <span className="ml-1.5 text-[11px] font-semibold text-[#4F46E5] whitespace-nowrap">
                                  [{ent.claim_sheet_code}]
                                </span>
                              )}
                            </div>
                            <div className="text-[11.5px] text-slate-600 whitespace-normal break-words leading-snug">
                              KH: {ent.product.customer?.name || '—'} · Mác:{' '}
                              {ent.product.steel_grade}
                              {ent.handover_destination
                                ? ` · Giao: ${ent.handover_destination}`
                                : ''}
                            </div>
                          </div>

                          <div className="rounded-lg bg-amber-50/70 border border-amber-200/80 px-2.5 py-2 space-y-1">
                            <div className="text-amber-900 font-medium whitespace-normal break-words leading-snug">
                              Nguyên nhân: {ent.cause_text || '—'}
                            </div>
                            {ent.note && (
                              <div className="text-[11px] text-slate-600 whitespace-normal break-words leading-snug">
                                Ghi chú: {ent.note}
                              </div>
                            )}
                          </div>

                          <div className="grid grid-cols-3 gap-2 rounded-lg bg-slate-50 border border-slate-200 p-2 text-[11.5px] tabular-nums">
                            <div>
                              <div className="text-[10.5px] text-slate-500">SL lỗi</div>
                              <div className="font-extrabold text-slate-900 whitespace-nowrap">
                                {ent.quantity} cái
                              </div>
                            </div>
                            <div>
                              <div className="text-[10.5px] text-slate-500">Giờ XL</div>
                              <div className="font-bold text-amber-700 whitespace-nowrap">
                                {ent.rework_hours !== null
                                  ? `${ent.rework_hours}h`
                                  : 'Chưa nhập'}
                              </div>
                            </div>
                            <div>
                              <div className="text-[10.5px] text-slate-500">Người lập</div>
                              <div className="font-medium text-slate-700 whitespace-normal break-words leading-snug">
                                {ent.workshop_preparer_name || '—'}
                              </div>
                            </div>
                          </div>

                          {(canVerifyKscl && !ent.kcs_verified) || canEdit || canUnlock || canDel ? (
                            <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center gap-2">
                              {!ent.kcs_verified && canVerifyKscl && (
                                <button
                                  type="button"
                                  onClick={() => handleKcsVerify([ent.id], true)}
                                  className="vico-btn-tonal min-h-[44px] flex-1 px-3 py-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                                >
                                  <Check className="w-4 h-4" />
                                  <span>Xác nhận</span>
                                </button>
                              )}
                              {canEdit && (
                                <button
                                  type="button"
                                  onClick={() => openEditEntry(ent)}
                                  className="vico-btn-secondary min-h-[44px] px-3 py-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                  <span>Sửa</span>
                                </button>
                              )}
                              {canUnlock && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setConfirmAction({
                                      kind: 'unlock_kcs',
                                      entryId: ent.id,
                                      label: ent.product.name,
                                    })
                                  }
                                  className="vico-btn-secondary min-h-[44px] px-3 py-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                                  style={{ color: 'var(--vico-warning-text)' }}
                                >
                                  <Unlock className="w-3.5 h-3.5" />
                                  <span>Mở khóa KCS</span>
                                </button>
                              )}
                              {canDel && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setConfirmAction({
                                      kind: 'delete_entry',
                                      entryId: ent.id,
                                      label: ent.product.name,
                                    })
                                  }
                                  className="min-h-[44px] px-3 py-2 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>Xóa</span>
                                </button>
                              )}
                            </div>
                          ) : null}
                        </article>
                      );
                    })}

                    <div className="rounded-xl bg-slate-100/90 border border-slate-200 p-3 flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-slate-900 tabular-nums">
                      <span>Tổng cộng chốt chuyển Kế toán:</span>
                      <div className="flex items-center gap-3 text-[#4F46E5]">
                        <span>{reworkTotalQty} cái</span>
                        <span>
                          {reworkTotalHours.toLocaleString('en-US', {
                            maximumFractionDigits: 2,
                          })}{' '}
                          giờ
                        </span>
                      </div>
                    </div>
                  </>
                )}
              </div>
            ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-100/90 text-slate-700 border-b border-slate-200 text-left">
                    <th className="py-2 px-2.5 w-8 text-center font-bold whitespace-nowrap">
                      Chọn
                    </th>
                    <th className="py-2 px-2.5 font-bold whitespace-nowrap">
                      Ngày
                    </th>
                    {!selectedWorkshopId && (
                      <th className="py-2 px-2.5 font-bold whitespace-nowrap">
                        Phân xưởng
                      </th>
                    )}
                    <th className="py-2 px-2.5 font-bold whitespace-nowrap">
                      Sản phẩm
                    </th>
                    <th className="py-2 px-2.5 font-bold whitespace-nowrap">
                      Khách hàng
                    </th>
                    <th className="py-2 px-2.5 font-bold whitespace-nowrap">
                      Mác thép
                    </th>
                    <th className="py-2 px-2.5 font-bold text-center whitespace-nowrap">
                      SL
                    </th>
                    <th className="py-2 px-2.5 font-bold text-right whitespace-nowrap">
                      Giờ XL
                    </th>
                    <th className="py-2 px-2.5 font-bold whitespace-nowrap">
                      Nguyên nhân
                    </th>
                    <th className="py-2 px-2.5 font-bold whitespace-nowrap">
                      Nơi giao
                    </th>
                    <th className="py-2 px-2.5 font-bold text-center whitespace-nowrap">
                      KCS
                    </th>
                    <th className="py-2 px-2.5 font-bold whitespace-nowrap">
                      Người lập
                    </th>
                    <th className="py-2 px-2.5 font-bold whitespace-nowrap">
                      Ghi chú
                    </th>
                    <th className="py-2 px-2.5 font-bold text-right whitespace-nowrap sticky right-0 z-20 bg-slate-100 dark:bg-[#1E2430] border-l border-slate-200/80 shadow-[-4px_0_8px_-4px_rgba(15,23,42,0.08)]">
                      Thao tác
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {reworkEntries.length === 0 ? (
                    <tr>
                      <td
                        colSpan={selectedWorkshopId ? 13 : 14}
                        className="py-10 text-center text-slate-400"
                      >
                        Chưa có dòng Hàng Lỗi xử lý phát sinh nào phù hợp bộ lọc.
                      </td>
                    </tr>
                  ) : (
                    reworkEntries.map((ent) => {
                      const lockedBySheet =
                        ent.claim_sheet_status !== null &&
                        ent.claim_sheet_status !== 'DRAFT' &&
                        ent.claim_sheet_status !== 'RETURNED';
                      const famName =
                        ent.product.product_family?.name ||
                        ent.product.product_group?.product_family?.name;

                      return (
                        <tr key={ent.id} className="hover:bg-slate-50/80 transition">
                          <td className="py-1.5 px-2.5 text-center whitespace-nowrap">
                            <input
                              type="checkbox"
                              checked={selectedEntryIds.includes(ent.id)}
                              onChange={() => toggleSelectEntry(ent.id)}
                              className="rounded border-slate-300 text-[#4F46E5]"
                            />
                          </td>
                          <td className="py-1.5 px-2.5 font-mono font-bold text-slate-900 whitespace-nowrap">
                            {formatDateVn(ent.entry_date)}
                          </td>
                          {!selectedWorkshopId && (
                            <td className="py-1.5 px-2.5 font-semibold text-slate-800 min-w-[110px] whitespace-normal break-words leading-snug">
                              {ent.workshop_unit.name}
                            </td>
                          )}
                          <td
                            className="py-1.5 px-2.5 min-w-[150px] max-w-[240px] whitespace-normal break-words leading-snug"
                            title={`${ent.product.name}${famName ? ` · Họ SP: ${famName}` : ''}`}
                          >
                            <span className="font-bold text-slate-900">
                              {ent.product.name}
                            </span>
                            {ent.claim_sheet_code && (
                              <span className="ml-1 text-[11px] font-semibold text-[#4F46E5] whitespace-nowrap">
                                [{ent.claim_sheet_code}]
                              </span>
                            )}
                          </td>
                          <td
                            className="py-1.5 px-2.5 text-slate-600 min-w-[120px] max-w-[180px] whitespace-normal break-words leading-snug"
                            title={ent.product.customer?.name || ''}
                          >
                            {ent.product.customer?.name || '—'}
                          </td>
                          <td className="py-1.5 px-2.5 text-slate-700 min-w-[90px] whitespace-normal break-words leading-snug">
                            {ent.product.steel_grade}
                          </td>
                          <td className="py-1.5 px-2.5 text-center tabular-nums font-extrabold text-slate-900 whitespace-nowrap">
                            {ent.quantity}
                          </td>
                          <td className="py-1.5 px-2.5 text-right tabular-nums font-bold text-amber-700 whitespace-nowrap">
                            {ent.rework_hours !== null ? (
                              `${ent.rework_hours}h`
                            ) : (
                              <span className="text-rose-600 font-normal">
                                Chưa nhập
                              </span>
                            )}
                          </td>
                          <td
                            className="py-1.5 px-2.5 text-amber-900 font-medium min-w-[140px] max-w-[220px] whitespace-normal break-words leading-snug"
                            title={ent.cause_text || ''}
                          >
                            {ent.cause_text || '—'}
                          </td>
                          <td className="py-1.5 px-2.5 text-slate-700 min-w-[100px] whitespace-normal break-words leading-snug">
                            {ent.handover_destination || '—'}
                          </td>
                          <td className="py-1.5 px-2.5 text-center whitespace-nowrap">
                            {ent.kcs_verified ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 font-semibold">
                                <CheckCircle2 className="w-3 h-3" />
                                <span>{ent.kcs_verified_by || 'Đã XN'}</span>
                              </span>
                            ) : canVerifyKscl ? (
                              <button
                                type="button"
                                onClick={() => handleKcsVerify([ent.id], true)}
                                className="vico-btn-tonal px-2.5 py-0.5 rounded text-xs font-semibold"
                              >
                                Xác nhận
                              </button>
                            ) : (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 font-medium">
                                Chờ KCS
                              </span>
                            )}
                          </td>
                          <td className="py-1.5 px-2.5 text-slate-700 min-w-[110px] whitespace-normal break-words leading-snug">
                            {ent.workshop_preparer_name || '—'}
                          </td>
                          <td
                            className="py-1.5 px-2.5 text-slate-600 min-w-[120px] max-w-[200px] whitespace-normal break-words leading-snug"
                            title={ent.note || ''}
                          >
                            {ent.note || '—'}
                          </td>
                          <td className={`py-1.5 px-2.5 text-right whitespace-nowrap sticky right-0 bg-white dark:bg-[#161B26] border-l border-slate-200/80 shadow-[-4px_0_8px_-4px_rgba(15,23,42,0.08)] ${openRowMenuKey === `rework-${ent.id}` ? 'z-40' : 'z-10'}`}>
                            {(() => {
                              const canUnlock =
                                canVerifyKscl && ent.kcs_verified && !lockedBySheet;
                              const canEdit = canCreateEdit && !lockedBySheet;
                              const canDel =
                                canCreateEdit &&
                                !ent.kcs_verified &&
                                ent.claim_sheet_id === null;
                              if (!canUnlock && !canEdit && !canDel) {
                                return <span className="text-slate-400">—</span>;
                              }
                              const menuKey = `rework-${ent.id}`;
                              return (
                                <div className="relative inline-block" data-pw-row-menu>
                                  <button
                                    type="button"
                                    aria-label={`Thao tác dòng ${ent.id}`}
                                    aria-expanded={openRowMenuKey === menuKey}
                                    onClick={() =>
                                      setOpenRowMenuKey((prev) =>
                                        prev === menuKey ? null : menuKey,
                                      )
                                    }
                                    className="vico-btn-secondary w-7 h-7 rounded-md inline-flex items-center justify-center"
                                  >
                                    <MoreHorizontal className="w-3.5 h-3.5" />
                                  </button>
                                  {openRowMenuKey === menuKey && (
                                    <div
                                      role="menu"
                                      className="absolute right-0 mt-1 w-40 rounded-xl border py-1 z-50 text-left"
                                      style={{
                                        backgroundColor: 'var(--vico-bg-surface)',
                                        borderColor: 'var(--vico-border)',
                                        boxShadow: 'var(--vico-shadow-md)',
                                      }}
                                    >
                                      {canEdit && (
                                        <button
                                          type="button"
                                          role="menuitem"
                                          onClick={() => {
                                            setOpenRowMenuKey(null);
                                            openEditEntry(ent);
                                          }}
                                          className="w-full px-3 py-1.5 text-xs font-medium flex items-center gap-2 hover:bg-slate-100"
                                          style={{ color: 'var(--vico-text-primary)' }}
                                        >
                                          <Pencil className="w-3.5 h-3.5" />
                                          <span>Sửa dòng</span>
                                        </button>
                                      )}
                                      {canUnlock && (
                                        <button
                                          type="button"
                                          role="menuitem"
                                          onClick={() => {
                                            setOpenRowMenuKey(null);
                                            setConfirmAction({
                                              kind: 'unlock_kcs',
                                              entryId: ent.id,
                                              label: ent.product.name,
                                            });
                                          }}
                                          className="w-full px-3 py-1.5 text-xs font-medium flex items-center gap-2 hover:bg-amber-50"
                                          style={{ color: 'var(--vico-warning-text)' }}
                                        >
                                          <Unlock className="w-3.5 h-3.5" />
                                          <span>Mở khóa KCS</span>
                                        </button>
                                      )}
                                      {canDel && (
                                        <button
                                          type="button"
                                          role="menuitem"
                                          onClick={() => {
                                            setOpenRowMenuKey(null);
                                            setConfirmAction({
                                              kind: 'delete_entry',
                                              entryId: ent.id,
                                              label: ent.product.name,
                                            });
                                          }}
                                          className="w-full px-3 py-1.5 text-xs font-semibold flex items-center gap-2 hover:bg-rose-50"
                                          style={{ color: 'var(--vico-danger-text)' }}
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                          <span>Xóa dòng</span>
                                        </button>
                                      )}
                                    </div>
                                  )}
                                </div>
                              );
                            })()}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
                {reworkEntries.length > 0 && (
                  <tfoot>
                    <tr className="bg-slate-100/80 border-t border-slate-200 font-bold text-slate-900 whitespace-nowrap">
                      <td
                        colSpan={selectedWorkshopId ? 5 : 6}
                        className="py-2 px-2.5 text-right"
                      >
                        Tổng cộng chốt chuyển Kế toán:
                      </td>
                      <td className="py-2 px-2.5 text-center tabular-nums text-[#4F46E5]">
                        {reworkTotalQty} cái
                      </td>
                      <td className="py-2 px-2.5 text-right tabular-nums text-[#4F46E5]">
                        {reworkTotalHours.toLocaleString('en-US', {
                          maximumFractionDigits: 2,
                        })}{' '}
                        giờ
                      </td>
                      <td colSpan={6} />
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 3: PHIẾU TỔNG HỢP TRÌNH DUYỆT (TRÌNH BÀY GỌN 1 DÒNG + POPUP XEM) */}
      {/* ===================================================================== */}
      {mainTab === 'claim_sheets' && (
        <div className="space-y-3">
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-visible">
            {renderFilterToolbar(
              canCreateEdit && readyToBundleEntries.length > 0 ? (
                <button
                  type="button"
                  onClick={() => openBundleSheetModal()}
                  className="px-3.5 py-1.5 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-2xs whitespace-nowrap"
                >
                  <FileCheck2 className="w-3.5 h-3.5" />
                  <span>
                    Lập Phiếu Tổng hợp mới ({readyToBundleEntries.length} dòng sẵn sàng)
                  </span>
                </button>
              ) : null,
            )}

            {isMobile ? (
              <div className="p-3 space-y-3">
                {canBatchReviewSheets && (() => {
                  const eligibleIds = filteredSheets
                    .filter(isSheetBatchEligible)
                    .map((s) => s.id);
                  const allChecked =
                    eligibleIds.length > 0 &&
                    eligibleIds.every((id) => selectedSheetIds.includes(id));
                  return eligibleIds.length > 0 ? (
                    <label className="flex items-center gap-2 px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer min-h-[44px]">
                      <input
                        type="checkbox"
                        aria-label="Chọn tất cả phiếu đủ điều kiện duyệt"
                        checked={allChecked}
                        onChange={() => {
                          if (allChecked) {
                            setSelectedSheetIds([]);
                          } else {
                            setSelectedSheetIds(eligibleIds);
                          }
                        }}
                        className="rounded border-slate-300 text-[#4F46E5] w-4 h-4"
                      />
                      <span>Chọn tất cả phiếu đủ điều kiện duyệt ({eligibleIds.length})</span>
                    </label>
                  ) : null;
                })()}

                {filteredSheets.length === 0 ? (
                  <div className="py-10 text-center text-xs text-slate-400">
                    Chưa có Phiếu tổng hợp trình duyệt nào phù hợp bộ lọc.
                  </div>
                ) : (
                  filteredSheets.map((s) => {
                    const batchEligible = isSheetBatchEligible(s);
                    const isChecked = selectedSheetIds.includes(s.id);
                    const canEditSheetRow =
                      canCreateEdit && (s.status === 'DRAFT' || s.status === 'RETURNED');
                    return (
                      <article
                        key={s.id}
                        onClick={() => {
                          setActiveSheetId(s.id);
                          setSheetDetailModalOpen(true);
                        }}
                        className="rounded-xl border p-3.5 space-y-2.5 text-xs cursor-pointer"
                        style={{
                          backgroundColor: 'var(--vico-bg-surface)',
                          borderColor: 'var(--vico-border)',
                        }}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label
                            onClick={(ev) => ev.stopPropagation()}
                            className="inline-flex items-center gap-2 min-h-[32px]"
                          >
                            {canBatchReviewSheets && (
                              <input
                                type="checkbox"
                                aria-label={`Chọn phiếu ${s.code}`}
                                disabled={!batchEligible}
                                checked={isChecked}
                                onChange={() => toggleSelectSheet(s.id)}
                                className="rounded border-slate-300 text-[#4F46E5] disabled:opacity-35 w-4 h-4"
                              />
                            )}
                            <span className="font-mono font-bold text-[#4F46E5] whitespace-nowrap">
                              {s.code}
                            </span>
                          </label>
                          {renderStatusPill(s.status)}
                        </div>

                        <div className="space-y-1">
                          <div className="font-semibold text-slate-900 whitespace-normal break-words leading-snug">
                            {s.title}
                          </div>
                          <div className="text-[11.5px] text-slate-600 whitespace-normal break-words leading-snug">
                            <strong className="text-slate-800">{s.workshop_unit.name}</strong> · Kỳ:{' '}
                            <span className="font-mono tabular-nums whitespace-nowrap">
                              {formatDateVn(s.period_start)} – {formatDateVn(s.period_end)}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500 whitespace-normal break-words">
                            Người lập: {s.prepared_by || '—'}
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2 rounded-lg bg-slate-50 border border-slate-200 p-2 text-[11.5px] tabular-nums">
                          <div>
                            <div className="text-[10.5px] text-slate-500">Hàng hủy</div>
                            {s.summary.scrap_piece_count > 0 ? (
                              <div className="font-semibold text-rose-700 whitespace-normal break-words leading-snug">
                                {s.summary.scrap_piece_count} phôi · {s.summary.scrap_total_weight_kg} kg ·{' '}
                                <strong>{formatVnd(s.summary.scrap_total_amount_vnd)} đ</strong>
                              </div>
                            ) : (
                              <div className="text-slate-400">0</div>
                            )}
                          </div>
                          <div>
                            <div className="text-[10.5px] text-slate-500">Hàng lỗi XL</div>
                            {s.summary.rework_total_qty > 0 ? (
                              <div className="font-semibold text-amber-700 whitespace-normal break-words leading-snug">
                                {s.summary.rework_total_qty} cái ·{' '}
                                <strong>{s.summary.rework_total_hours}h</strong>
                              </div>
                            ) : (
                              <div className="text-slate-400">0</div>
                            )}
                          </div>
                        </div>

                        <div
                          onClick={(ev) => ev.stopPropagation()}
                          className="pt-2 border-t border-slate-100 flex flex-wrap items-center gap-2"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setActiveSheetId(s.id);
                              setSheetDetailModalOpen(true);
                            }}
                            className="vico-btn-tonal min-h-[44px] flex-1 px-3 py-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                          >
                            {canEditSheetRow ? (
                              <>
                                <Pencil className="w-4 h-4" />
                                <span>Sửa &amp; Trình</span>
                              </>
                            ) : (
                              <>
                                <Eye className="w-4 h-4" />
                                <span>Xem</span>
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDownloadXlsx(s)}
                            className="vico-btn-secondary min-h-[44px] px-3 py-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>Excel</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setActiveSheetId(s.id);
                              setPrintPreviewOpen(true);
                            }}
                            className="vico-btn-secondary min-h-[44px] px-3 py-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                          >
                            <Printer className="w-3.5 h-3.5" />
                            <span>In A4</span>
                          </button>
                          {canEditSheetRow && (
                              <button
                                type="button"
                                onClick={() =>
                                  setConfirmAction({
                                    kind: 'delete_sheet',
                                    sheet: s,
                                  })
                                }
                                className="min-h-[44px] px-3 py-2 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>Hủy phiếu</span>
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
              <table className="vico-table-fit w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-100/90 text-slate-700 border-b border-slate-200 text-left">
                    {canBatchReviewSheets && (
                    <th className="py-2 px-2.5 w-8 text-center font-bold whitespace-nowrap">
                      {(() => {
                        const eligibleIds = filteredSheets
                          .filter(isSheetBatchEligible)
                          .map((s) => s.id);
                        const allChecked =
                          eligibleIds.length > 0 &&
                          eligibleIds.every((id) => selectedSheetIds.includes(id));
                        return (
                          <input
                            type="checkbox"
                            aria-label="Chọn tất cả phiếu đủ điều kiện duyệt"
                            disabled={eligibleIds.length === 0}
                            checked={allChecked}
                            onChange={() => {
                              if (allChecked) {
                                setSelectedSheetIds([]);
                              } else {
                                setSelectedSheetIds(eligibleIds);
                              }
                            }}
                            className="rounded border-slate-300 text-[#4F46E5] disabled:opacity-40"
                          />
                        );
                      })()}
                    </th>
                    )}
                    <th className="py-2 px-2.5 font-bold whitespace-nowrap">
                      Mã phiếu
                    </th>
                    <th className="py-2 px-2.5 font-bold whitespace-nowrap">
                      Tiêu đề phiếu
                    </th>
                    <th className="py-2 px-2.5 font-bold whitespace-nowrap">
                      Phân xưởng
                    </th>
                    <th className="py-2 px-2.5 font-bold whitespace-nowrap">
                      Kỳ thống kê
                    </th>
                    <th className="py-2 px-2.5 font-bold whitespace-nowrap">
                      Người lập
                    </th>
                    <th className="py-2 px-2.5 font-bold text-right whitespace-nowrap">
                      Hàng hủy
                    </th>
                    <th className="py-2 px-2.5 font-bold text-right whitespace-nowrap">
                      Hàng lỗi XL
                    </th>
                    <th className="py-2 px-2.5 font-bold whitespace-nowrap">
                      Trạng thái
                    </th>
                    <th className="py-2 px-2.5 font-bold text-right whitespace-nowrap sticky right-0 z-20 bg-slate-100 dark:bg-[#1E2430] border-l border-slate-200/80 shadow-[-4px_0_8px_-4px_rgba(15,23,42,0.08)]">
                      Thao tác
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredSheets.length === 0 ? (
                    <tr>
                      <td
                        colSpan={canBatchReviewSheets ? 10 : 9}
                        className="py-10 text-center text-slate-400"
                      >
                        Chưa có Phiếu tổng hợp trình duyệt nào phù hợp bộ lọc.
                      </td>
                    </tr>
                  ) : (
                    filteredSheets.map((s) => {
                      const batchEligible = isSheetBatchEligible(s);
                      const isChecked = selectedSheetIds.includes(s.id);
                      const canEditSheetRow =
                        canCreateEdit && (s.status === 'DRAFT' || s.status === 'RETURNED');
                      const menuKey = `sheet-${s.id}`;
                      return (
                        <tr
                          key={s.id}
                          onClick={() => {
                            setActiveSheetId(s.id);
                            setSheetDetailModalOpen(true);
                          }}
                          className="cursor-pointer hover:bg-slate-50/80 transition"
                        >
                          {canBatchReviewSheets && (
                          <td
                            onClick={(ev) => ev.stopPropagation()}
                            className="py-1.5 px-2.5 text-center whitespace-nowrap"
                          >
                            <input
                              type="checkbox"
                              aria-label={`Chọn phiếu ${s.code}`}
                              disabled={!batchEligible}
                              checked={isChecked}
                              title={
                                batchEligible
                                  ? 'Chọn phiếu để duyệt hàng loạt'
                                  : 'Phiếu không thuộc bước chờ duyệt của bạn'
                              }
                              onChange={() => toggleSelectSheet(s.id)}
                              className="rounded border-slate-300 text-[#4F46E5] disabled:opacity-35"
                            />
                          </td>
                          )}
                          <td className="py-1.5 px-2.5 font-mono font-bold text-[#4F46E5] whitespace-nowrap">
                            {s.code}
                          </td>
                          <td
                            className="py-1.5 px-2.5 font-semibold text-slate-900 min-w-[140px] max-w-[260px] whitespace-normal break-words leading-snug"
                            title={s.title}
                          >
                            {s.title}
                          </td>
                          <td className="py-1.5 px-2.5 font-semibold text-slate-800 min-w-[90px] whitespace-normal break-words leading-snug">
                            {s.workshop_unit.name}
                          </td>
                          <td className="py-1.5 px-2.5 font-mono text-slate-600 tabular-nums leading-snug">
                            <span className="whitespace-nowrap">{formatDateVn(s.period_start)} –</span>{' '}
                            <span className="whitespace-nowrap">{formatDateVn(s.period_end)}</span>
                          </td>
                          <td className="py-1.5 px-2.5 text-slate-700 min-w-[90px] whitespace-normal break-words leading-snug">
                            {s.prepared_by || '—'}
                          </td>
                          <td className="py-1.5 px-2.5 text-right tabular-nums leading-snug">
                            {s.summary.scrap_piece_count > 0 ? (
                              <span className="font-semibold text-rose-700">
                                <span className="whitespace-nowrap">
                                  {s.summary.scrap_piece_count} phôi ·{' '}
                                  {s.summary.scrap_total_weight_kg} kg ·
                                </span>{' '}
                                <strong className="whitespace-nowrap">{formatVnd(s.summary.scrap_total_amount_vnd)} đ</strong>
                              </span>
                            ) : (
                              <span className="text-slate-400">0</span>
                            )}
                          </td>
                          <td className="py-1.5 px-2.5 text-right tabular-nums leading-snug">
                            {s.summary.rework_total_qty > 0 ? (
                              <span className="font-semibold text-amber-700">
                                <span className="whitespace-nowrap">
                                  {s.summary.rework_total_qty} cái ·
                                </span>{' '}
                                <strong className="whitespace-nowrap">{s.summary.rework_total_hours}h</strong>
                              </span>
                            ) : (
                              <span className="text-slate-400">0</span>
                            )}
                          </td>
                          <td className="py-1.5 px-2.5 whitespace-nowrap">
                            {renderStatusPill(s.status)}
                          </td>
                          <td
                            onClick={(ev) => ev.stopPropagation()}
                            className={`py-1.5 px-2.5 text-right whitespace-nowrap sticky right-0 bg-white dark:bg-[#161B26] border-l border-slate-200/80 shadow-[-4px_0_8px_-4px_rgba(15,23,42,0.08)] ${openRowMenuKey === menuKey ? 'z-40' : 'z-10'}`}
                          >
                            <div className="inline-flex items-center gap-1" data-pw-row-menu>
                              <button
                                type="button"
                                onClick={() => {
                                  setActiveSheetId(s.id);
                                  setSheetDetailModalOpen(true);
                                }}
                                className="vico-btn-tonal px-2 py-1 rounded text-xs font-semibold inline-flex items-center gap-1"
                              >
                                {canEditSheetRow ? (
                                  <>
                                    <Pencil className="w-3 h-3" />
                                    <span>Sửa &amp; Trình</span>
                                  </>
                                ) : (
                                  <>
                                    <Eye className="w-3 h-3" />
                                    <span>Xem</span>
                                  </>
                                )}
                              </button>

                              <div className="relative inline-block">
                                <button
                                  type="button"
                                  aria-label={`Thao tác phiếu ${s.code}`}
                                  aria-expanded={openRowMenuKey === menuKey}
                                  onClick={() =>
                                    setOpenRowMenuKey((prev) =>
                                      prev === menuKey ? null : menuKey,
                                    )
                                  }
                                  className="vico-btn-secondary w-7 h-7 rounded inline-flex items-center justify-center"
                                >
                                  <MoreHorizontal className="w-3.5 h-3.5" />
                                </button>
                                {openRowMenuKey === menuKey && (
                                  <div
                                    role="menu"
                                    className="absolute right-0 mt-1 w-48 rounded-xl border py-1 z-40 text-left"
                                    style={{
                                      backgroundColor: 'var(--vico-bg-surface)',
                                      borderColor: 'var(--vico-border)',
                                      boxShadow: 'var(--vico-shadow-md)',
                                    }}
                                  >
                                    {canEditSheetRow && (
                                      <button
                                        type="button"
                                        role="menuitem"
                                        onClick={() => {
                                          setOpenRowMenuKey(null);
                                          setActiveSheetId(s.id);
                                          setSheetDetailModalOpen(true);
                                        }}
                                        className="w-full px-3 py-1.5 text-xs font-semibold flex items-center gap-2 hover:bg-indigo-50 text-[#4F46E5]"
                                      >
                                        <Pencil className="w-3.5 h-3.5" />
                                        <span>Chỉnh sửa phiếu</span>
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      role="menuitem"
                                      onClick={() => {
                                        setOpenRowMenuKey(null);
                                        handleDownloadXlsx(s);
                                      }}
                                      className="w-full px-3 py-1.5 text-xs font-medium flex items-center gap-2 hover:bg-slate-100"
                                      style={{ color: 'var(--vico-text-primary)' }}
                                    >
                                      <Download className="w-3.5 h-3.5" />
                                      <span>Xuất Excel (.xlsx)</span>
                                    </button>
                                    <button
                                      type="button"
                                      role="menuitem"
                                      onClick={() => {
                                        setOpenRowMenuKey(null);
                                        setActiveSheetId(s.id);
                                        setPrintPreviewOpen(true);
                                      }}
                                      className="w-full px-3 py-1.5 text-xs font-medium flex items-center gap-2 hover:bg-slate-100"
                                      style={{ color: 'var(--vico-text-primary)' }}
                                    >
                                      <Printer className="w-3.5 h-3.5" />
                                      <span>In phiếu chuẩn A4</span>
                                    </button>
                                    {canEditSheetRow && (
                                        <button
                                          type="button"
                                          role="menuitem"
                                          onClick={() => {
                                            setOpenRowMenuKey(null);
                                            setConfirmAction({
                                              kind: 'delete_sheet',
                                              sheet: s,
                                            });
                                          }}
                                          className="w-full px-3 py-1.5 text-xs font-semibold flex items-center gap-2 hover:bg-rose-50"
                                          style={{ color: 'var(--vico-danger-text)' }}
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                          <span>Hủy phiếu (giữ dòng sổ)</span>
                                        </button>
                                      )}
                                  </div>
                                )}
                              </div>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            )}

            {selectedSheetIds.length > 0 && (() => {
              const selectedList = filteredSheets.filter((s) =>
                selectedSheetIds.includes(s.id),
              );
              const ksclIds = selectedList
                .filter((s) => s.status === 'PENDING_KSCL' && canVerifyKscl)
                .map((s) => s.id);
              const directorIds = selectedList
                .filter((s) => s.status === 'PENDING_TECH_DIRECTOR' && canApproveDirector)
                .map((s) => s.id);
              const isMixed = ksclIds.length > 0 && directorIds.length > 0;
              const totalAmt = selectedList.reduce(
                (acc, s) => acc + (s.summary.scrap_total_amount_vnd || 0),
                0,
              );
              const totalHrs = selectedList.reduce(
                (acc, s) => acc + (s.summary.rework_total_hours || 0),
                0,
              );

              return (
                <div
                  className="sticky bottom-0 z-30 border-t px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 rounded-b-xl"
                  style={{
                    backgroundColor: 'var(--vico-bg-elevated)',
                    borderColor: 'var(--vico-primary)',
                    boxShadow: 'var(--vico-shadow-md)',
                  }}
                >
                  <div className="flex flex-wrap items-center gap-2 text-xs tabular-nums">
                    <span
                      className="px-2 py-0.5 rounded-full font-bold"
                      style={{
                        backgroundColor: 'var(--vico-primary-soft)',
                        color: 'var(--vico-primary-text)',
                      }}
                    >
                      Đã chọn {selectedList.length} phiếu
                    </span>
                    <span style={{ color: 'var(--vico-text-secondary)' }}>
                      Tổng hủy: <strong>{formatVnd(totalAmt)} đ</strong> · Xử lý:{' '}
                      <strong>{totalHrs} giờ</strong>
                    </span>
                    {isMixed && (
                      <span
                        className="font-semibold"
                        style={{ color: 'var(--vico-warning-text)' }}
                      >
                        — Vui lòng chỉ chọn các phiếu cùng 1 bước chờ duyệt (KSCL hoặc GĐKT).
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={batchProcessing}
                      onClick={() => setSelectedSheetIds([])}
                      className="vico-btn-secondary px-3 py-1.5 rounded-lg text-xs font-semibold"
                    >
                      Bỏ chọn
                    </button>

                    {!isMixed && ksclIds.length > 0 && (
                      <>
                        <button
                          type="button"
                          disabled={batchProcessing}
                          onClick={() =>
                            setConfirmAction({
                              kind: 'batch_return',
                              sheetIds: ksclIds,
                              stage: 'kscl',
                            })
                          }
                          className="vico-btn-secondary px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5"
                          style={{ color: 'var(--vico-danger-text)' }}
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Trả lại ({ksclIds.length})</span>
                        </button>
                        <button
                          type="button"
                          disabled={batchProcessing}
                          onClick={() =>
                            handleBatchSheetReview(ksclIds, 'kscl', 'approve')
                          }
                          className="vico-btn-primary px-3.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 tabular-nums"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>
                            {batchProcessing
                              ? 'Đang xử lý...'
                              : `KSCL Thẩm tra Đạt → Trình GĐKT (${ksclIds.length})`}
                          </span>
                        </button>
                      </>
                    )}

                    {!isMixed && directorIds.length > 0 && (
                      <>
                        <button
                          type="button"
                          disabled={batchProcessing}
                          onClick={() =>
                            setConfirmAction({
                              kind: 'batch_return',
                              sheetIds: directorIds,
                              stage: 'director',
                            })
                          }
                          className="vico-btn-secondary px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5"
                          style={{ color: 'var(--vico-danger-text)' }}
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Trả lại ({directorIds.length})</span>
                        </button>
                        <button
                          type="button"
                          disabled={batchProcessing}
                          onClick={() =>
                            handleBatchSheetReview(
                              directorIds,
                              'director',
                              'approve',
                            )
                          }
                          className="vico-btn-primary px-3.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 tabular-nums"
                        >
                          <ShieldCheck className="w-3.5 h-3.5" />
                          <span>
                            {batchProcessing
                              ? 'Đang xử lý...'
                              : `Phê duyệt hàng loạt (${directorIds.length})`}
                          </span>
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* POPUP MODAL CHI TIẾT & PHÊ DUYỆT PHIẾU TỔNG HỢP (GATE 2: 6 GIÂY/PHIẾU) */}
      {/* ===================================================================== */}
      {sheetDetailModalOpen && activeSheet && (() => {
        const scrapList = activeSheet.entries.filter((e) => e.item_type === 'SCRAP');
        const destinations = Array.from(
          new Set(
            activeSheet.entries
              .map((e) => (e.handover_destination || '').trim())
              .filter(Boolean),
          ),
        );
        const kcsVerifiedCount = activeSheet.entries.filter(
          (e) => e.kcs_verified,
        ).length;

        const pricePairs = scrapList
          .map((e) => {
            const curr =
              dirtyPrices[e.id] !== undefined
                ? dirtyPrices[e.id].trim() === ''
                  ? null
                  : Number(dirtyPrices[e.id])
                : e.unit_price_vnd;
            const prev = lastPrices[e.product_id];
            if (
              curr === null ||
              curr === undefined ||
              Number.isNaN(curr) ||
              prev === undefined ||
              prev <= 0
            ) {
              return null;
            }
            return { curr, prev };
          })
          .filter((x): x is { curr: number; prev: number } => x !== null);

        const avgCurrPrice =
          pricePairs.length > 0
            ? pricePairs.reduce((a, b) => a + b.curr, 0) / pricePairs.length
            : null;
        const avgPrevPrice =
          pricePairs.length > 0
            ? pricePairs.reduce((a, b) => a + b.prev, 0) / pricePairs.length
            : null;
        const avgDeltaPct = calcPriceDeltaPct(avgCurrPrice, avgPrevPrice);

        const isKsclActionable =
          canVerifyKscl && activeSheet.status === 'PENDING_KSCL';
        const isDirectorActionable =
          canApproveDirector && activeSheet.status === 'PENDING_TECH_DIRECTOR';
        const isDraftEditable =
          canCreateEdit &&
          (activeSheet.status === 'DRAFT' || activeSheet.status === 'RETURNED');
        const unverifiedSheetEntries = activeSheet.entries.filter(
          (e) => !e.kcs_verified,
        );
        const availableUnbundledEntries = entries.filter(
          (e) =>
            e.workshop_unit_id === activeSheet.workshop_unit_id &&
            e.kcs_verified &&
            e.claim_sheet_id === null,
        );
        const nextQueueCount = isKsclActionable
          ? filteredSheets.filter(
              (s) => s.status === 'PENDING_KSCL' && s.id !== activeSheet.id,
            ).length
          : isDirectorActionable
            ? filteredSheets.filter(
                (s) =>
                  s.status === 'PENDING_TECH_DIRECTOR' && s.id !== activeSheet.id,
              ).length
            : 0;

        return (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-2 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-[96vw] xl:max-w-[1440px] max-h-[92dvh] flex flex-col overflow-hidden">
            {/* Header Phiếu cố định đỉnh */}
            <div className="shrink-0 px-3.5 sm:px-5 pt-3.5 sm:pt-4 pb-3 flex items-start justify-between gap-3 border-b border-slate-200">
              <div className="min-w-0 flex-1 flex flex-wrap items-start justify-between gap-2.5">
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[13px] font-mono font-bold text-[#4F46E5]">
                      {activeSheet.code}
                    </span>
                    {renderStatusPill(activeSheet.status)}
                    {activeSheet.status === 'APPROVED' && (
                      <span className="inline-flex items-center gap-1 text-[11px] text-[#027A48] font-medium">
                        <Lock className="w-3 h-3" /> Đã khóa sổ
                      </span>
                    )}
                  </div>
                  <h2 className="text-base font-bold text-[#101828] whitespace-normal break-words leading-snug">
                    {activeSheet.title}
                  </h2>
                  <div className="text-[12px] text-[#667085] tabular-nums whitespace-normal break-words leading-snug">
                    Đơn vị: <strong>{activeSheet.workshop_unit.name}</strong> · Kỳ:{' '}
                    {formatDateVn(activeSheet.period_start)} –{' '}
                    {formatDateVn(activeSheet.period_end)} · Người lập:{' '}
                    {activeSheet.prepared_by || '—'}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleDownloadXlsx(activeSheet)}
                    className="vico-btn-secondary min-h-[44px] sm:min-h-0 sm:h-8 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5 text-emerald-700" />
                    <span>Xuất Excel (.xlsx)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPrintPreviewOpen(true)}
                    className="vico-btn-secondary min-h-[44px] sm:min-h-0 sm:h-8 px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Xem Bản in A4</span>
                  </button>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setSheetDetailModalOpen(false)}
                className="vico-btn-secondary min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 sm:h-8 sm:w-8 rounded-lg inline-flex items-center justify-center shrink-0"
                title="Đóng"
                aria-label="Đóng chi tiết phiếu"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Body cuộn */}
            <div className="flex-1 overflow-y-auto p-3.5 sm:p-5 space-y-4">
              {/* KHUNG TÓM TẮT 1 KHUNG NHÌN ("6 Giây / Phiếu") */}
              <div
                className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 p-3 rounded-xl border text-xs tabular-nums"
                style={{
                  backgroundColor: 'var(--vico-bg-elevated)',
                  borderColor: 'var(--vico-border)',
                }}
              >
                <div className="space-y-0.5">
                  <div className="text-[11px] font-semibold" style={{ color: 'var(--vico-text-muted)' }}>
                    Đối tượng &amp; Kỳ
                  </div>
                  <div className="font-bold" style={{ color: 'var(--vico-text-primary)' }}>
                    {activeSheet.workshop_unit.name}
                  </div>
                  <div className="text-[11px]" style={{ color: 'var(--vico-text-secondary)' }}>
                    Lập: {activeSheet.prepared_by || '—'} · {formatDateVn(activeSheet.period_start)}–{formatDateVn(activeSheet.period_end)}
                  </div>
                </div>

                <div className="space-y-0.5">
                  <div className="text-[11px] font-semibold" style={{ color: 'var(--vico-text-muted)' }}>
                    Nơi giao / Tồn
                  </div>
                  <div className="font-bold whitespace-normal break-words leading-snug" title={destinations.join(', ')} style={{ color: 'var(--vico-text-primary)' }}>
                    {destinations.length > 0 ? destinations.join(', ') : '—'}
                  </div>
                  <div className="text-[11px]" style={{ color: 'var(--vico-text-secondary)' }}>
                    {activeSheet.summary.scrap_piece_count} phôi hủy · {activeSheet.summary.rework_total_qty} cái lỗi
                  </div>
                </div>

                <div className="space-y-0.5">
                  <div className="text-[11px] font-semibold" style={{ color: 'var(--vico-text-muted)' }}>
                    Tổng tiền &amp; giờ công
                  </div>
                  <div className="font-bold" style={{ color: 'var(--vico-primary-text)' }}>
                    {formatVnd(activeSheet.summary.scrap_total_amount_vnd)} đ
                  </div>
                  <div className="text-[11px]" style={{ color: 'var(--vico-text-secondary)' }}>
                    {activeSheet.summary.scrap_total_weight_kg} kg · {activeSheet.summary.rework_total_hours} giờ XL
                  </div>
                </div>

                <div className="space-y-0.5">
                  <div className="text-[11px] font-semibold" style={{ color: 'var(--vico-text-muted)' }}>
                    Giá TB kỳ này vs kỳ trước (%Δ)
                  </div>
                  {avgCurrPrice !== null && avgPrevPrice !== null && avgDeltaPct !== null ? (
                    <>
                      <div className="font-bold flex items-center gap-1.5 flex-wrap" style={{ color: 'var(--vico-text-primary)' }}>
                        <span>{formatVnd(Math.round(avgCurrPrice))}</span>
                        <span
                          className="px-1.5 py-0.5 rounded text-[10.5px] font-bold"
                          style={{
                            backgroundColor:
                              avgDeltaPct > 25
                                ? 'var(--vico-danger-soft)'
                                : avgDeltaPct > 10
                                  ? 'var(--vico-warning-soft)'
                                  : 'var(--vico-success-soft)',
                            color:
                              avgDeltaPct > 25
                                ? 'var(--vico-danger-text)'
                                : avgDeltaPct > 10
                                  ? 'var(--vico-warning-text)'
                                  : 'var(--vico-success-text)',
                          }}
                        >
                          {avgDeltaPct > 0 ? '+' : ''}
                          {avgDeltaPct.toFixed(1)}%
                        </span>
                      </div>
                      <div className="text-[11px]" style={{ color: 'var(--vico-text-secondary)' }}>
                        Kỳ trước TB: {formatVnd(Math.round(avgPrevPrice))} đ/kg
                      </div>
                    </>
                  ) : (
                    <div className="text-[11px] font-medium" style={{ color: 'var(--vico-text-muted)' }}>
                      Chưa có giá kỳ trước đối chiếu
                    </div>
                  )}
                </div>

                <div className="space-y-0.5">
                  <div className="text-[11px] font-semibold" style={{ color: 'var(--vico-text-muted)' }}>
                    Ý kiến KCS / KSCL
                  </div>
                  <div className="font-bold" style={{ color: 'var(--vico-success-text)' }}>
                    KCS: {kcsVerifiedCount}/{activeSheet.entries.length} dòng đạt
                  </div>
                  <div
                    className="text-[11px] whitespace-normal break-words leading-snug"
                    title={activeSheet.kscl_note || activeSheet.approval_note || ''}
                    style={{ color: 'var(--vico-text-secondary)' }}
                  >
                    {activeSheet.kscl_note || activeSheet.approval_note || 'Chưa có ghi chú KSCL'}
                  </div>
                </div>
              </div>

              {/* Tiến trình chữ ký phê duyệt 4 ô */}
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 text-xs">
                <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="text-[11px] font-semibold text-slate-500">
                    1. {activeSheet.workshop_unit.name}
                  </div>
                  <div className="font-bold text-slate-900 mt-0.5">
                    {activeSheet.prepared_by || '—'}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    {activeSheet.submitted_at
                      ? `Trình: ${formatDateTimeVn(activeSheet.submitted_at)}`
                      : 'Chưa gửi trình'}
                  </div>
                </div>

                <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="text-[11px] font-semibold text-slate-500">
                    2. Người Kiểm tra (P.KSCL)
                  </div>
                  <div className="font-bold text-slate-900 mt-0.5">
                    {activeSheet.kscl_verified_by || 'Chờ thẩm tra'}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    {activeSheet.kscl_verified_at
                      ? formatDateTimeVn(activeSheet.kscl_verified_at)
                      : '—'}
                  </div>
                </div>

                <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="text-[11px] font-semibold text-slate-500">
                    3. Nơi nhận bàn giao
                  </div>
                  <div className="font-bold text-slate-900 mt-0.5">
                    Ký trên phiếu in giấy
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    PX Liệu / Kho nhận phôi thực tế
                  </div>
                </div>

                <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="text-[11px] font-semibold text-slate-500">
                    4. Phê Duyệt (GĐKT)
                  </div>
                  <div className="font-bold text-slate-900 mt-0.5">
                    {activeSheet.approved_by || 'Chờ phê duyệt'}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    {activeSheet.approved_at
                      ? formatDateTimeVn(activeSheet.approved_at)
                      : '—'}
                  </div>
                </div>
              </div>

              {activeSheet.approval_note && (
                <div
                  className="p-2.5 rounded-lg border text-xs"
                  style={
                    activeSheet.status === 'RETURNED'
                      ? {
                          backgroundColor: 'var(--vico-danger-soft)',
                          borderColor: 'var(--vico-danger)',
                          color: 'var(--vico-danger-text)',
                        }
                      : {
                          backgroundColor: 'var(--vico-primary-soft)',
                          borderColor: 'var(--vico-primary)',
                          color: 'var(--vico-primary-text)',
                        }
                  }
                >
                  <strong>Ý kiến phê duyệt / phản hồi:</strong>{' '}
                  {activeSheet.approval_note}
                </div>
              )}

              {!isDraftEditable && activeSheet.notes && (
                <div className="p-2.5 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-700 whitespace-normal break-words leading-snug">
                  <strong>Ghi chú / Giải trình của phân xưởng:</strong>{' '}
                  {activeSheet.notes}
                </div>
              )}

              {canVerifyKscl &&
                (activeSheet.status === 'DRAFT' || activeSheet.status === 'RETURNED') &&
                unverifiedSheetEntries.length > 0 && (
                  <div className="p-3 rounded-xl border border-emerald-300 bg-emerald-50/90 flex flex-wrap items-center justify-between gap-2.5 text-xs">
                    <div className="text-emerald-900 font-medium whitespace-normal break-words leading-snug">
                      Phân xưởng đã chỉnh sửa thông số kỹ thuật cho{' '}
                      <strong>{unverifiedSheetEntries.length} dòng</strong> trên phiếu đang sửa. Vui lòng kiểm tra lại và bấm xác nhận KCS để phân xưởng trình duyệt.
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        handleKcsVerify(
                          unverifiedSheetEntries.map((e) => e.id),
                          true,
                        )
                      }
                      className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold inline-flex items-center gap-1.5 shrink-0"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>
                        KCS xác nhận lại ({unverifiedSheetEntries.length} dòng)
                      </span>
                    </button>
                  </div>
                )}

              {isDraftEditable && unverifiedSheetEntries.length > 0 && (
                <div
                  className="p-2.5 rounded-lg border text-xs font-medium whitespace-normal break-words leading-snug"
                  style={{
                    backgroundColor: 'var(--vico-warning-soft)',
                    borderColor: 'var(--vico-warning)',
                    color: 'var(--vico-warning-text)',
                  }}
                >
                  Có <strong>{unverifiedSheetEntries.length} dòng</strong> vừa thay đổi thông số kỹ thuật và đang chờ KCS xác nhận lại. Sau khi KCS xác nhận xong, bấm &quot;Gửi Phòng KSCL thẩm tra&quot;.
                </div>
              )}

              {isDraftEditable && (
                <div className="rounded-xl border border-indigo-200/80 bg-indigo-50/40 p-3.5 space-y-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-bold text-slate-900 flex items-center gap-1.5">
                      <Pencil className="w-3.5 h-3.5 text-[#4F46E5]" />
                      <span>
                        Chỉnh sửa thông tin phiếu{' '}
                        {activeSheet.status === 'RETURNED'
                          ? '(Phiếu bị trả lại — sửa xong bấm Lưu hoặc Gửi trình lại)'
                          : '(Bản nháp)'}
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={savingSheetMeta}
                      onClick={() => handleSaveSheetMeta(activeSheet)}
                      className="vico-btn-primary h-8 px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-60"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>{savingSheetMeta ? 'Đang lưu...' : 'Lưu thông tin phiếu'}</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                    <div className="sm:col-span-2">
                      <label className="block font-semibold text-slate-700 mb-1">
                        Tiêu đề phiếu *
                      </label>
                      <input
                        type="text"
                        aria-label="Tiêu đề phiếu tổng hợp"
                        value={editSheetTitle}
                        onChange={(e) => setEditSheetTitle(e.target.value)}
                        className="w-full h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-xs text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Từ ngày *
                      </label>
                      <input
                        type="date"
                        aria-label="Từ ngày kỳ phiếu"
                        value={editSheetPeriodStart}
                        onChange={(e) => setEditSheetPeriodStart(e.target.value)}
                        className="w-full h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-xs text-slate-900 tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Đến ngày *
                      </label>
                      <input
                        type="date"
                        aria-label="Đến ngày kỳ phiếu"
                        value={editSheetPeriodEnd}
                        onChange={(e) => setEditSheetPeriodEnd(e.target.value)}
                        className="w-full h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-xs text-slate-900 tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Người lập phiếu
                      </label>
                      <input
                        type="text"
                        aria-label="Người lập phiếu tổng hợp"
                        value={editSheetPreparedBy}
                        onChange={(e) => setEditSheetPreparedBy(e.target.value)}
                        className="w-full h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-xs text-slate-900"
                      />
                    </div>
                    <div className="sm:col-span-2 lg:col-span-3">
                      <label className="block font-semibold text-slate-700 mb-1">
                        Ghi chú / Nội dung đã chỉnh sửa (gửi KSCL &amp; GĐKT)
                      </label>
                      <input
                        type="text"
                        aria-label="Ghi chú phiếu tổng hợp"
                        placeholder="Nhập giải trình hoặc ghi chú thay đổi sau khi được trả lại..."
                        value={editSheetNotes}
                        onChange={(e) => setEditSheetNotes(e.target.value)}
                        className="w-full h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-xs text-slate-900"
                      />
                    </div>
                  </div>

                  {availableUnbundledEntries.length > 0 && (
                    <div className="pt-2 border-t border-indigo-200/70 flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-slate-700 whitespace-nowrap">
                        Bổ sung dòng đã KCS xác nhận vào phiếu:
                      </span>
                      <select
                        aria-label="Chọn dòng bổ sung vào phiếu"
                        value={addingEntryId}
                        onChange={(e) => setAddingEntryId(e.target.value)}
                        className="flex-1 min-w-[220px] h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-xs text-slate-900"
                      >
                        <option value="">
                          -- Chọn 1 dòng từ sổ ({availableUnbundledEntries.length} dòng sẵn sàng) --
                        </option>
                        {availableUnbundledEntries.map((cand) => (
                          <option key={cand.id} value={String(cand.id)}>
                            {formatDateVn(cand.entry_date)} ·{' '}
                            {cand.item_type === 'SCRAP'
                              ? `Hủy ${cand.piece_serial_code || `#${cand.id}`} (${cand.weight_kg ?? '?'}kg)`
                              : `Lỗi XL (${cand.quantity} cái · ${cand.rework_hours ?? '?'}h)`}{' '}
                            — {cand.product.name}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={!addingEntryId || savingSheetMeta}
                        onClick={() => {
                          const addId = Number(addingEntryId);
                          if (!addId) return;
                          const nextIds = [
                            ...activeSheet.entries.map((e) => e.id),
                            addId,
                          ];
                          void handleSheetEntryMembership(
                            activeSheet,
                            nextIds,
                            'Đã bổ sung dòng vào phiếu tổng hợp.',
                          );
                        }}
                        className="vico-btn-tonal h-9 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Thêm vào phiếu</span>
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Bảng chi tiết I: Hàng Hủy (kèm cột Giá cũ & %Δ) */}
              {scrapList.length > 0 && (() => {
                const canEditSheetRow =
                  canCreateEdit &&
                  (activeSheet.status === 'DRAFT' ||
                    activeSheet.status === 'RETURNED');
                const liveScrapTotalWeight =
                  Math.round(
                    scrapList.reduce((acc, ent) => {
                      const d = dirtySheetRows[ent.id];
                      const w =
                        d?.weight_kg !== undefined
                          ? Number(d.weight_kg)
                          : Number(ent.weight_kg ?? 0);
                      return acc + (Number.isFinite(w) ? w : 0);
                    }, 0) * 100,
                  ) / 100;
                const liveScrapTotalAmount = scrapList.reduce((acc, ent) => {
                  const d = dirtySheetRows[ent.id];
                  if (!d) return acc + Number(ent.amount_vnd ?? 0);
                  const w =
                    d.weight_kg !== undefined
                      ? d.weight_kg.trim() === ''
                        ? null
                        : Number(d.weight_kg)
                      : ent.weight_kg;
                  const p =
                    d.stage_completion_pct !== undefined
                      ? d.stage_completion_pct.trim() === ''
                        ? null
                        : Number(d.stage_completion_pct)
                      : ent.stage_completion_pct;
                  const u =
                    d.unit_price_vnd !== undefined
                      ? d.unit_price_vnd.trim() === ''
                        ? null
                        : Number(d.unit_price_vnd)
                      : ent.unit_price_vnd;
                  const amt = calcHalfUpAmount(
                    w !== null && Number.isFinite(w) ? w : null,
                    p !== null && Number.isFinite(p) ? p : null,
                    u !== null && Number.isFinite(u) ? u : null,
                  );
                  return acc + Number(amt ?? 0);
                }, 0);

                return (
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-bold text-slate-900 tabular-nums">
                      I. Bảng kê Hàng Hủy bù lương khoán công đoạn (
                      {activeSheet.summary.scrap_piece_count} phôi —{' '}
                      {liveScrapTotalWeight} kg —{' '}
                      {formatVnd(liveScrapTotalAmount)} đ)
                    </h3>
                    {canEditSheetRow && (
                      <span className="text-[11px] text-slate-500">
                        Bấm trực tiếp vào các ô trong bảng để sửa · Nhấn Ctrl+S hoặc nút Lưu bên dưới
                      </span>
                    )}
                  </div>
                  <datalist id="sheet-scrap-dest-options">
                    {SCRAP_DESTINATIONS.map((dest) => (
                      <option key={dest} value={dest} />
                    ))}
                  </datalist>
                  {isMobile ? (
                    <div className="space-y-2.5">
                      {scrapList.map((ent, idx) => {
                        const canEditRowTech =
                          canEditSheetRow &&
                          (!ent.kcs_verified || activeSheet.status === 'RETURNED');
                        const rowDraft = dirtySheetRows[ent.id];
                        const valSerial =
                          rowDraft?.piece_serial_code !== undefined
                            ? rowDraft.piece_serial_code
                            : ent.piece_serial_code || '';
                        const valCause =
                          rowDraft?.cause_text !== undefined
                            ? rowDraft.cause_text
                            : ent.cause_text || '';
                        const valWeight =
                          rowDraft?.weight_kg !== undefined
                            ? rowDraft.weight_kg
                            : ent.weight_kg !== null
                              ? String(ent.weight_kg)
                              : '';
                        const valPct =
                          rowDraft?.stage_completion_pct !== undefined
                            ? rowDraft.stage_completion_pct
                            : ent.stage_completion_pct !== null
                              ? String(ent.stage_completion_pct)
                              : '';
                        const valDest =
                          rowDraft?.handover_destination !== undefined
                            ? rowDraft.handover_destination
                            : ent.handover_destination || '';
                        const valUnitPrice =
                          rowDraft?.unit_price_vnd !== undefined
                            ? rowDraft.unit_price_vnd
                            : ent.unit_price_vnd !== null
                              ? String(ent.unit_price_vnd)
                              : '';

                        const effWeight =
                          rowDraft?.weight_kg !== undefined
                            ? rowDraft.weight_kg.trim() === ''
                              ? null
                              : Number(rowDraft.weight_kg)
                            : ent.weight_kg;
                        const effPct =
                          rowDraft?.stage_completion_pct !== undefined
                            ? rowDraft.stage_completion_pct.trim() === ''
                              ? null
                              : Number(rowDraft.stage_completion_pct)
                            : ent.stage_completion_pct;
                        const effUnitPrice =
                          rowDraft?.unit_price_vnd !== undefined
                            ? rowDraft.unit_price_vnd.trim() === ''
                              ? null
                              : Number(rowDraft.unit_price_vnd)
                            : ent.unit_price_vnd;
                        const prevPrice = lastPrices[ent.product_id];
                        const deltaPct = calcPriceDeltaPct(
                          Number.isNaN(effUnitPrice as number) ? null : effUnitPrice,
                          prevPrice,
                        );
                        const hasCalcChange =
                          rowDraft?.weight_kg !== undefined ||
                          rowDraft?.stage_completion_pct !== undefined ||
                          rowDraft?.unit_price_vnd !== undefined;
                        const liveAmount = hasCalcChange
                          ? calcHalfUpAmount(
                              effWeight !== null && Number.isFinite(effWeight)
                                ? effWeight
                                : null,
                              effPct !== null && Number.isFinite(effPct) ? effPct : null,
                              effUnitPrice !== null && Number.isFinite(effUnitPrice)
                                ? effUnitPrice
                                : null,
                            )
                          : ent.amount_vnd;
                        const isHighIncrease = deltaPct !== null && deltaPct > 10;
                        const isExtremeIncrease = deltaPct !== null && deltaPct > 25;

                        return (
                          <div
                            key={ent.id}
                            data-entry-id={ent.id}
                            className="rounded-xl border border-slate-200 p-3 space-y-2 text-xs bg-white"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5 flex-wrap flex-1 min-w-0">
                                <span className="px-1.5 py-0.5 rounded bg-slate-100 font-mono font-bold text-slate-600 tabular-nums">
                                  #{idx + 1}
                                </span>
                                {canEditRowTech ? (
                                  <input
                                    type="text"
                                    aria-label={`Mã phôi dòng ${ent.id}`}
                                    data-entry-id={ent.id}
                                    data-field="piece_serial_code"
                                    value={valSerial}
                                    onChange={(ev) =>
                                      handleSheetRowFieldChange(
                                        ent,
                                        'piece_serial_code',
                                        ev.target.value,
                                      )
                                    }
                                    className="min-h-[36px] w-36 px-2 py-1 border rounded font-mono text-xs font-bold text-blue-800 focus:outline-none"
                                    style={{
                                      backgroundColor:
                                        rowDraft?.piece_serial_code !== undefined
                                          ? 'var(--vico-warning-soft)'
                                          : 'var(--vico-bg-surface)',
                                      borderColor:
                                        rowDraft?.piece_serial_code !== undefined
                                          ? 'var(--vico-warning)'
                                          : 'var(--vico-border-strong)',
                                    }}
                                  />
                                ) : (
                                  <span className="font-mono text-blue-800 font-bold whitespace-nowrap">
                                    {ent.piece_serial_code}
                                  </span>
                                )}
                                {!ent.kcs_verified && (
                                  <span className="px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10.5px] font-semibold">
                                    Chờ KCS XN lại
                                  </span>
                                )}
                              </div>
                              <span className="font-extrabold text-[#4F46E5] tabular-nums whitespace-nowrap">
                                {formatVnd(liveAmount)} đ
                              </span>
                            </div>

                            <div className="font-bold text-slate-900 whitespace-normal break-words leading-snug">
                              {ent.product.name} ·{' '}
                              <span className="font-normal text-slate-600">
                                Mác {ent.product.steel_grade}
                              </span>
                            </div>

                            {canEditRowTech ? (
                              <div className="space-y-2">
                                <div>
                                  <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                                    Nguyên nhân hủy
                                  </label>
                                  <textarea
                                    rows={2}
                                    aria-label={`Nguyên nhân hủy dòng ${ent.id}`}
                                    data-entry-id={ent.id}
                                    data-field="cause_text"
                                    value={valCause}
                                    onChange={(ev) =>
                                      handleSheetRowFieldChange(
                                        ent,
                                        'cause_text',
                                        ev.target.value,
                                      )
                                    }
                                    className="w-full px-2 py-1.5 border rounded-lg text-xs text-rose-900 font-medium focus:outline-none"
                                    style={{
                                      backgroundColor:
                                        rowDraft?.cause_text !== undefined
                                          ? 'var(--vico-warning-soft)'
                                          : 'var(--vico-bg-surface)',
                                      borderColor:
                                        rowDraft?.cause_text !== undefined
                                          ? 'var(--vico-warning)'
                                          : 'var(--vico-border-strong)',
                                    }}
                                  />
                                </div>
                                <div>
                                  <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                                    Nơi giao
                                  </label>
                                  <input
                                    type="text"
                                    list="sheet-scrap-dest-options"
                                    aria-label={`Nơi giao dòng ${ent.id}`}
                                    data-entry-id={ent.id}
                                    data-field="handover_destination"
                                    value={valDest}
                                    onChange={(ev) =>
                                      handleSheetRowFieldChange(
                                        ent,
                                        'handover_destination',
                                        ev.target.value,
                                      )
                                    }
                                    className="w-full min-h-[38px] px-2 py-1 border rounded-lg text-xs text-slate-800 focus:outline-none"
                                    style={{
                                      backgroundColor:
                                        rowDraft?.handover_destination !== undefined
                                          ? 'var(--vico-warning-soft)'
                                          : 'var(--vico-bg-surface)',
                                      borderColor:
                                        rowDraft?.handover_destination !== undefined
                                          ? 'var(--vico-warning)'
                                          : 'var(--vico-border-strong)',
                                    }}
                                  />
                                </div>
                              </div>
                            ) : (
                              <>
                                <div className="text-[11px] text-slate-600 whitespace-normal break-words leading-snug">
                                  Giao: {ent.handover_destination}
                                </div>
                                <div className="rounded-lg bg-rose-50/70 border border-rose-200/80 px-2.5 py-1.5 text-rose-800 font-medium whitespace-normal break-words leading-snug">
                                  Nguyên nhân: {ent.cause_text}
                                </div>
                              </>
                            )}

                            <div className="grid grid-cols-3 gap-2 rounded-lg bg-slate-50 border border-slate-200 p-2 text-[11px] tabular-nums">
                              <div>
                                <div className="text-slate-500 mb-0.5">KL (kg)</div>
                                {canEditRowTech ? (
                                  <input
                                    type="number"
                                    min={0.01}
                                    step="any"
                                    aria-label={`KL (kg) dòng ${ent.id}`}
                                    data-entry-id={ent.id}
                                    data-field="weight_kg"
                                    value={valWeight}
                                    onChange={(ev) =>
                                      handleSheetRowFieldChange(
                                        ent,
                                        'weight_kg',
                                        ev.target.value,
                                      )
                                    }
                                    className="w-full min-h-[36px] px-1.5 text-right border rounded font-bold text-slate-900 tabular-nums focus:outline-none"
                                    style={{
                                      backgroundColor:
                                        rowDraft?.weight_kg !== undefined
                                          ? 'var(--vico-warning-soft)'
                                          : 'var(--vico-bg-surface)',
                                      borderColor:
                                        rowDraft?.weight_kg !== undefined
                                          ? 'var(--vico-warning)'
                                          : 'var(--vico-border-strong)',
                                    }}
                                  />
                                ) : (
                                  <div className="font-bold text-slate-900">{ent.weight_kg}</div>
                                )}
                              </div>
                              <div>
                                <div className="text-slate-500 mb-0.5">% CĐ</div>
                                {canEditRowTech ? (
                                  <input
                                    type="number"
                                    min={1}
                                    max={100}
                                    step="any"
                                    aria-label={`% CĐ dòng ${ent.id}`}
                                    data-entry-id={ent.id}
                                    data-field="stage_completion_pct"
                                    value={valPct}
                                    onChange={(ev) =>
                                      handleSheetRowFieldChange(
                                        ent,
                                        'stage_completion_pct',
                                        ev.target.value,
                                      )
                                    }
                                    className="w-full min-h-[36px] px-1.5 text-center border rounded font-semibold text-slate-800 tabular-nums focus:outline-none"
                                    style={{
                                      backgroundColor:
                                        rowDraft?.stage_completion_pct !== undefined
                                          ? 'var(--vico-warning-soft)'
                                          : 'var(--vico-bg-surface)',
                                      borderColor:
                                        rowDraft?.stage_completion_pct !== undefined
                                          ? 'var(--vico-warning)'
                                          : 'var(--vico-border-strong)',
                                    }}
                                  />
                                ) : (
                                  <div className="font-semibold text-slate-800">
                                    {ent.stage_completion_pct}%
                                  </div>
                                )}
                              </div>
                              <div className="text-right">
                                <div className="text-slate-500 mb-0.5">Giá cũ</div>
                                {prevPrice !== undefined && prevPrice > 0 ? (
                                  <div className="inline-flex items-center gap-1 flex-wrap justify-end">
                                    <span className="text-slate-600">{formatVnd(prevPrice)}</span>
                                    {deltaPct !== null && (
                                      <span
                                        className="px-1 py-0.5 rounded text-[10px] font-bold"
                                        style={
                                          isExtremeIncrease
                                            ? {
                                                backgroundColor: 'var(--vico-danger-soft)',
                                                color: 'var(--vico-danger-text)',
                                              }
                                            : isHighIncrease
                                              ? {
                                                  backgroundColor: 'var(--vico-warning-soft)',
                                                  color: 'var(--vico-warning-text)',
                                                }
                                              : {
                                                  backgroundColor: 'var(--vico-bg-muted)',
                                                  color: 'var(--vico-text-secondary)',
                                                }
                                        }
                                      >
                                        {deltaPct > 0 ? '+' : ''}
                                        {deltaPct.toFixed(1)}%
                                      </span>
                                    )}
                                  </div>
                                ) : (
                                  <span className="text-slate-400">—</span>
                                )}
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-[11px] font-semibold text-slate-600">
                                Đơn giá (đ/kg):
                              </span>
                              {canEditSheetRow ? (
                                <input
                                  type="number"
                                  min={0}
                                  step="any"
                                  aria-label={`Đơn giá phôi ${ent.piece_serial_code || ent.id}`}
                                  data-entry-id={ent.id}
                                  data-field="unit_price_vnd"
                                  value={valUnitPrice}
                                  onChange={(ev) =>
                                    handleSheetRowFieldChange(
                                      ent,
                                      'unit_price_vnd',
                                      ev.target.value,
                                    )
                                  }
                                  className="w-36 min-h-[40px] px-2.5 text-right border rounded-lg text-xs tabular-nums focus:outline-none"
                                  style={{
                                    backgroundColor:
                                      rowDraft?.unit_price_vnd !== undefined
                                        ? 'var(--vico-warning-soft)'
                                        : 'var(--vico-bg-surface)',
                                    borderColor:
                                      rowDraft?.unit_price_vnd !== undefined
                                        ? 'var(--vico-warning)'
                                        : 'var(--vico-border-strong)',
                                    color: 'var(--vico-text-primary)',
                                  }}
                                />
                              ) : (
                                <span className="font-mono font-bold text-slate-900 tabular-nums">
                                  {formatVnd(ent.unit_price_vnd)} đ
                                </span>
                              )}
                            </div>

                            {isDraftEditable && (
                              <div className="pt-2 border-t border-slate-100 flex items-center justify-end gap-2">
                                <button
                                  type="button"
                                  disabled={
                                    activeSheet.entries.length <= 1 ||
                                    savingSheetMeta ||
                                    savingSheetRows
                                  }
                                  onClick={() =>
                                    handleSheetEntryMembership(
                                      activeSheet,
                                      activeSheet.entries
                                        .filter((x) => x.id !== ent.id)
                                        .map((x) => x.id),
                                      'Đã gỡ dòng khỏi phiếu tổng hợp.',
                                    )
                                  }
                                  className="min-h-[40px] px-3 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold inline-flex items-center justify-center gap-1 disabled:opacity-40"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>Gỡ</span>
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                  <div className="overflow-x-auto border border-slate-200 rounded-xl">
                    <table className="w-full text-xs border-collapse tabular-nums">
                      <thead>
                        <tr className="bg-slate-100/90 text-slate-700 border-b border-slate-200 text-left">
                          <th className="py-2 px-1.5 text-center font-bold whitespace-nowrap">
                            STT
                          </th>
                          <th className="py-2 px-1.5 font-bold whitespace-nowrap">
                            Sản phẩm
                          </th>
                          <th className="py-2 px-1.5 font-bold whitespace-nowrap">
                            Mã phôi
                          </th>
                          <th className="py-2 px-1.5 font-bold whitespace-nowrap">
                            Mác thép
                          </th>
                          <th className="py-2 px-1.5 font-bold whitespace-nowrap">
                            Nguyên nhân hủy
                          </th>
                          <th className="py-2 px-1.5 font-bold text-right whitespace-nowrap">
                            KL (kg)
                          </th>
                          <th className="py-2 px-1.5 font-bold text-center whitespace-nowrap">
                            % CĐ
                          </th>
                          <th className="py-2 px-1.5 font-bold whitespace-nowrap">
                            Nơi giao
                          </th>
                          <th className="py-2 px-1.5 font-bold text-right whitespace-nowrap">
                            Giá cũ &amp; %Δ
                          </th>
                          <th className="py-2 px-1.5 font-bold text-right whitespace-nowrap">
                            Đơn giá
                          </th>
                          <th className="py-2 px-1.5 font-bold text-right whitespace-nowrap">
                            Thành tiền
                          </th>
                          {isDraftEditable && (
                            <th className="py-2 px-1.5 font-bold text-right whitespace-nowrap">
                              Thao tác
                            </th>
                          )}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {scrapList.map((ent, idx) => {
                          const canEditRowTech =
                            canEditSheetRow &&
                            (!ent.kcs_verified || activeSheet.status === 'RETURNED');
                          const rowDraft = dirtySheetRows[ent.id];
                          const valSerial =
                            rowDraft?.piece_serial_code !== undefined
                              ? rowDraft.piece_serial_code
                              : ent.piece_serial_code || '';
                          const valCause =
                            rowDraft?.cause_text !== undefined
                              ? rowDraft.cause_text
                              : ent.cause_text || '';
                          const valWeight =
                            rowDraft?.weight_kg !== undefined
                              ? rowDraft.weight_kg
                              : ent.weight_kg !== null
                                ? String(ent.weight_kg)
                                : '';
                          const valPct =
                            rowDraft?.stage_completion_pct !== undefined
                              ? rowDraft.stage_completion_pct
                              : ent.stage_completion_pct !== null
                                ? String(ent.stage_completion_pct)
                                : '';
                          const valDest =
                            rowDraft?.handover_destination !== undefined
                              ? rowDraft.handover_destination
                              : ent.handover_destination || '';
                          const valUnitPrice =
                            rowDraft?.unit_price_vnd !== undefined
                              ? rowDraft.unit_price_vnd
                              : ent.unit_price_vnd !== null
                                ? String(ent.unit_price_vnd)
                                : '';

                          const effWeight =
                            rowDraft?.weight_kg !== undefined
                              ? rowDraft.weight_kg.trim() === ''
                                ? null
                                : Number(rowDraft.weight_kg)
                              : ent.weight_kg;
                          const effPct =
                            rowDraft?.stage_completion_pct !== undefined
                              ? rowDraft.stage_completion_pct.trim() === ''
                                ? null
                                : Number(rowDraft.stage_completion_pct)
                              : ent.stage_completion_pct;
                          const effUnitPrice =
                            rowDraft?.unit_price_vnd !== undefined
                              ? rowDraft.unit_price_vnd.trim() === ''
                                ? null
                                : Number(rowDraft.unit_price_vnd)
                              : ent.unit_price_vnd;
                          const prevPrice = lastPrices[ent.product_id];
                          const deltaPct = calcPriceDeltaPct(
                            Number.isNaN(effUnitPrice as number) ? null : effUnitPrice,
                            prevPrice,
                          );
                          const hasCalcChange =
                            rowDraft?.weight_kg !== undefined ||
                            rowDraft?.stage_completion_pct !== undefined ||
                            rowDraft?.unit_price_vnd !== undefined;
                          const liveAmount = hasCalcChange
                            ? calcHalfUpAmount(
                                effWeight !== null && Number.isFinite(effWeight)
                                  ? effWeight
                                  : null,
                                effPct !== null && Number.isFinite(effPct) ? effPct : null,
                                effUnitPrice !== null && Number.isFinite(effUnitPrice)
                                  ? effUnitPrice
                                  : null,
                              )
                            : ent.amount_vnd;
                          const isHighIncrease = deltaPct !== null && deltaPct > 10;
                          const isExtremeIncrease = deltaPct !== null && deltaPct > 25;

                          return (
                            <tr
                              key={ent.id}
                              data-entry-id={ent.id}
                              className="hover:bg-slate-50/80 transition"
                            >
                              <td className="py-1.5 px-1.5 text-center font-semibold text-slate-700 whitespace-nowrap tabular-nums">
                                {idx + 1}
                              </td>
                              <td className="py-1.5 px-1.5 font-bold text-slate-900 min-w-[100px] whitespace-normal break-words leading-snug">
                                {ent.product.name}
                              </td>
                              <td className="py-1.5 px-1.5 font-mono text-blue-800 font-bold whitespace-nowrap">
                                {canEditRowTech ? (
                                  <input
                                    type="text"
                                    aria-label={`Mã phôi dòng ${ent.id}`}
                                    data-entry-id={ent.id}
                                    data-field="piece_serial_code"
                                    value={valSerial}
                                    onChange={(ev) =>
                                      handleSheetRowFieldChange(
                                        ent,
                                        'piece_serial_code',
                                        ev.target.value,
                                      )
                                    }
                                    className="w-24 h-7 px-1.5 border rounded font-mono text-xs font-bold text-blue-800 focus:outline-none"
                                    style={{
                                      backgroundColor:
                                        rowDraft?.piece_serial_code !== undefined
                                          ? 'var(--vico-warning-soft)'
                                          : 'var(--vico-bg-surface)',
                                      borderColor:
                                        rowDraft?.piece_serial_code !== undefined
                                          ? 'var(--vico-warning)'
                                          : 'var(--vico-border-strong)',
                                    }}
                                  />
                                ) : (
                                  <div>{ent.piece_serial_code}</div>
                                )}
                                {!ent.kcs_verified && (
                                  <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800 font-sans text-[10px] font-semibold">
                                    Chờ KCS XN lại
                                  </span>
                                )}
                              </td>
                              <td className="py-1.5 px-1.5 text-slate-700 min-w-[75px] whitespace-normal break-words leading-snug">
                                {ent.product.steel_grade}
                              </td>
                              <td
                                className="py-1.5 px-1.5 text-rose-800 font-medium min-w-[125px] whitespace-normal break-words leading-snug"
                                title={valCause || ''}
                              >
                                {canEditRowTech ? (
                                  <textarea
                                    rows={2}
                                    aria-label={`Nguyên nhân hủy dòng ${ent.id}`}
                                    data-entry-id={ent.id}
                                    data-field="cause_text"
                                    value={valCause}
                                    onChange={(ev) =>
                                      handleSheetRowFieldChange(
                                        ent,
                                        'cause_text',
                                        ev.target.value,
                                      )
                                    }
                                    className="w-full min-w-[125px] px-1.5 py-1 border rounded text-xs text-rose-800 font-medium leading-snug focus:outline-none resize-y"
                                    style={{
                                      backgroundColor:
                                        rowDraft?.cause_text !== undefined
                                          ? 'var(--vico-warning-soft)'
                                          : 'var(--vico-bg-surface)',
                                      borderColor:
                                        rowDraft?.cause_text !== undefined
                                          ? 'var(--vico-warning)'
                                          : 'var(--vico-border-strong)',
                                    }}
                                  />
                                ) : (
                                  ent.cause_text
                                )}
                              </td>
                              <td className="py-1.5 px-1.5 text-right tabular-nums font-bold text-slate-900 whitespace-nowrap">
                                {canEditRowTech ? (
                                  <input
                                    type="number"
                                    min={0.01}
                                    step="any"
                                    aria-label={`KL (kg) dòng ${ent.id}`}
                                    data-entry-id={ent.id}
                                    data-field="weight_kg"
                                    value={valWeight}
                                    onChange={(ev) =>
                                      handleSheetRowFieldChange(
                                        ent,
                                        'weight_kg',
                                        ev.target.value,
                                      )
                                    }
                                    className="w-16 h-7 px-1 text-right border rounded text-xs font-bold tabular-nums focus:outline-none"
                                    style={{
                                      backgroundColor:
                                        rowDraft?.weight_kg !== undefined
                                          ? 'var(--vico-warning-soft)'
                                          : 'var(--vico-bg-surface)',
                                      borderColor:
                                        rowDraft?.weight_kg !== undefined
                                          ? 'var(--vico-warning)'
                                          : 'var(--vico-border-strong)',
                                      color: 'var(--vico-text-primary)',
                                    }}
                                  />
                                ) : (
                                  ent.weight_kg
                                )}
                              </td>
                              <td className="py-1.5 px-1.5 text-center tabular-nums font-semibold text-slate-800 whitespace-nowrap">
                                {canEditRowTech ? (
                                  <input
                                    type="number"
                                    min={1}
                                    max={100}
                                    step="any"
                                    aria-label={`% CĐ dòng ${ent.id}`}
                                    data-entry-id={ent.id}
                                    data-field="stage_completion_pct"
                                    value={valPct}
                                    onChange={(ev) =>
                                      handleSheetRowFieldChange(
                                        ent,
                                        'stage_completion_pct',
                                        ev.target.value,
                                      )
                                    }
                                    className="w-14 h-7 px-1 text-center border rounded text-xs font-semibold tabular-nums focus:outline-none"
                                    style={{
                                      backgroundColor:
                                        rowDraft?.stage_completion_pct !== undefined
                                          ? 'var(--vico-warning-soft)'
                                          : 'var(--vico-bg-surface)',
                                      borderColor:
                                        rowDraft?.stage_completion_pct !== undefined
                                          ? 'var(--vico-warning)'
                                          : 'var(--vico-border-strong)',
                                      color: 'var(--vico-text-primary)',
                                    }}
                                  />
                                ) : (
                                  `${ent.stage_completion_pct}%`
                                )}
                              </td>
                              <td className="py-1.5 px-1.5 text-slate-700 min-w-[80px] whitespace-normal break-words leading-snug">
                                {canEditRowTech ? (
                                  <input
                                    type="text"
                                    list="sheet-scrap-dest-options"
                                    aria-label={`Nơi giao dòng ${ent.id}`}
                                    data-entry-id={ent.id}
                                    data-field="handover_destination"
                                    value={valDest}
                                    onChange={(ev) =>
                                      handleSheetRowFieldChange(
                                        ent,
                                        'handover_destination',
                                        ev.target.value,
                                      )
                                    }
                                    className="w-24 h-7 px-1.5 border rounded text-xs text-slate-800 focus:outline-none"
                                    style={{
                                      backgroundColor:
                                        rowDraft?.handover_destination !== undefined
                                          ? 'var(--vico-warning-soft)'
                                          : 'var(--vico-bg-surface)',
                                      borderColor:
                                        rowDraft?.handover_destination !== undefined
                                          ? 'var(--vico-warning)'
                                          : 'var(--vico-border-strong)',
                                    }}
                                  />
                                ) : (
                                  ent.handover_destination
                                )}
                              </td>
                              <td className="py-1.5 px-1.5 text-right tabular-nums whitespace-nowrap">
                                {prevPrice !== undefined && prevPrice > 0 ? (
                                  <div className="inline-flex items-center justify-end gap-1">
                                    <span className="text-slate-500">
                                      {formatVnd(prevPrice)}
                                    </span>
                                    {deltaPct !== null && (
                                      <span
                                        className="px-1 py-0.5 rounded text-[10px] font-bold"
                                        title={
                                          isHighIncrease
                                            ? `Đơn giá tăng ${deltaPct.toFixed(1)}% so với kỳ trước`
                                            : undefined
                                        }
                                        style={
                                          isExtremeIncrease
                                            ? {
                                                backgroundColor: 'var(--vico-danger-soft)',
                                                color: 'var(--vico-danger-text)',
                                              }
                                            : isHighIncrease
                                              ? {
                                                  backgroundColor: 'var(--vico-warning-soft)',
                                                  color: 'var(--vico-warning-text)',
                                                }
                                              : {
                                                  backgroundColor: 'var(--vico-bg-muted)',
                                                  color: 'var(--vico-text-secondary)',
                                                }
                                        }
                                      >
                                        {deltaPct > 0 ? '+' : ''}
                                        {deltaPct.toFixed(1)}%
                                      </span>
                                    )}
                                  </div>
                                ) : (
                                  <span className="text-slate-400">—</span>
                                )}
                              </td>
                              <td className="py-1.5 px-1.5 text-right tabular-nums whitespace-nowrap">
                                {canEditSheetRow ? (
                                  <input
                                    type="number"
                                    min={0}
                                    step="any"
                                    aria-label={`Đơn giá phôi ${ent.piece_serial_code || ent.id}`}
                                    data-entry-id={ent.id}
                                    data-field="unit_price_vnd"
                                    value={valUnitPrice}
                                    onChange={(ev) =>
                                      handleSheetRowFieldChange(
                                        ent,
                                        'unit_price_vnd',
                                        ev.target.value,
                                      )
                                    }
                                    className="w-20 h-7 px-1 text-right border rounded text-xs tabular-nums focus:outline-none"
                                    style={{
                                      backgroundColor:
                                        rowDraft?.unit_price_vnd !== undefined
                                          ? 'var(--vico-warning-soft)'
                                          : 'var(--vico-bg-surface)',
                                      borderColor:
                                        rowDraft?.unit_price_vnd !== undefined
                                          ? 'var(--vico-warning)'
                                          : 'var(--vico-border-strong)',
                                      color: 'var(--vico-text-primary)',
                                    }}
                                  />
                                ) : (
                                  formatVnd(ent.unit_price_vnd)
                                )}
                              </td>
                              <td className="py-1.5 px-1.5 text-right tabular-nums font-extrabold text-slate-900 whitespace-nowrap">
                                {formatVnd(liveAmount)}
                              </td>
                              {isDraftEditable && (
                                <td className="py-1.5 px-1.5 text-right whitespace-nowrap">
                                  <button
                                    type="button"
                                    disabled={
                                      activeSheet.entries.length <= 1 ||
                                      savingSheetMeta ||
                                      savingSheetRows
                                    }
                                    title={
                                      activeSheet.entries.length <= 1
                                        ? 'Phiếu phải giữ ít nhất 1 dòng'
                                        : 'Gỡ dòng khỏi phiếu (giữ trong sổ)'
                                    }
                                    onClick={() =>
                                      handleSheetEntryMembership(
                                        activeSheet,
                                        activeSheet.entries
                                          .filter((x) => x.id !== ent.id)
                                          .map((x) => x.id),
                                        'Đã gỡ dòng khỏi phiếu tổng hợp.',
                                      )
                                    }
                                    className="px-2 py-1 rounded bg-rose-50 hover:bg-rose-100 text-rose-700 text-[11px] font-semibold disabled:opacity-40"
                                  >
                                    Gỡ
                                  </button>
                                </td>
                              )}
                            </tr>
                          );
                        })}
                      </tbody>
                      <tfoot>
                        <tr className="bg-slate-100/80 border-t border-slate-200 font-bold text-slate-900 whitespace-nowrap tabular-nums">
                          <td colSpan={5} className="py-2 px-1.5 text-right">
                            Tổng cộng:
                          </td>
                          <td className="py-2 px-1.5 text-right tabular-nums">
                            {liveScrapTotalWeight} kg
                          </td>
                          <td colSpan={4} />
                          <td className="py-2 px-1.5 text-right tabular-nums text-[#4F46E5]">
                            {formatVnd(liveScrapTotalAmount)} đ
                          </td>
                          {isDraftEditable && <td />}
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                  )}
                </div>
                );
              })()}

              {/* Bảng chi tiết II: Hàng Lỗi Xử lý */}
              {activeSheet.entries.some((e) => e.item_type === 'REWORK') && (() => {
                const reworkList = activeSheet.entries.filter(
                  (e) => e.item_type === 'REWORK',
                );
                const canEditSheetRow =
                  canCreateEdit &&
                  (activeSheet.status === 'DRAFT' ||
                    activeSheet.status === 'RETURNED');
                const liveReworkTotalQty = reworkList.reduce((acc, ent) => {
                  const d = dirtySheetRows[ent.id];
                  const q =
                    d?.quantity !== undefined ? Number(d.quantity) : Number(ent.quantity ?? 0);
                  return acc + (Number.isFinite(q) ? q : 0);
                }, 0);
                const liveReworkTotalHours =
                  Math.round(
                    reworkList.reduce((acc, ent) => {
                      const d = dirtySheetRows[ent.id];
                      const h =
                        d?.rework_hours !== undefined
                          ? Number(d.rework_hours)
                          : Number(ent.rework_hours ?? 0);
                      return acc + (Number.isFinite(h) ? h : 0);
                    }, 0) * 100,
                  ) / 100;

                return (
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-bold text-slate-900 tabular-nums">
                      II. Bảng tổng hợp Hàng Lỗi phải Xử lý phát sinh (
                      {liveReworkTotalQty} chi tiết — {liveReworkTotalHours} giờ công)
                    </h3>
                    {canEditSheetRow && scrapList.length === 0 && (
                      <span className="text-[11px] text-slate-500">
                        Bấm trực tiếp vào các ô trong bảng để sửa · Nhấn Ctrl+S hoặc nút Lưu bên dưới
                      </span>
                    )}
                  </div>
                  <datalist id="sheet-rework-dest-options">
                    {REWORK_DESTINATIONS.map((dest) => (
                      <option key={dest} value={dest} />
                    ))}
                  </datalist>
                  {isMobile ? (
                    <div className="space-y-2.5">
                      {reworkList.map((ent, idx) => {
                        const canEditRowTech =
                          canEditSheetRow &&
                          (!ent.kcs_verified || activeSheet.status === 'RETURNED');
                        const rowDraft = dirtySheetRows[ent.id];
                        const valQty =
                          rowDraft?.quantity !== undefined
                            ? rowDraft.quantity
                            : String(ent.quantity || 1);
                        const valHours =
                          rowDraft?.rework_hours !== undefined
                            ? rowDraft.rework_hours
                            : ent.rework_hours !== null
                              ? String(ent.rework_hours)
                              : '';
                        const valCause =
                          rowDraft?.cause_text !== undefined
                            ? rowDraft.cause_text
                            : ent.cause_text || '';
                        const valDest =
                          rowDraft?.handover_destination !== undefined
                            ? rowDraft.handover_destination
                            : ent.handover_destination || '';

                        return (
                          <div
                            key={ent.id}
                            data-entry-id={ent.id}
                            className="rounded-xl border border-slate-200 p-3 space-y-2 text-xs bg-white"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5">
                                <span className="px-1.5 py-0.5 rounded bg-slate-100 font-mono font-bold text-slate-600 tabular-nums">
                                  #{idx + 1}
                                </span>
                                <span className="font-mono font-bold text-slate-900 whitespace-nowrap">
                                  {formatDateVn(ent.entry_date)}
                                </span>
                              </div>
                              <span
                                className={
                                  ent.kcs_verified
                                    ? 'text-emerald-700 font-semibold whitespace-nowrap'
                                    : 'text-amber-700 font-semibold whitespace-nowrap'
                                }
                              >
                                {ent.kcs_verified
                                  ? `KCS: ${ent.kcs_verified_by || 'Đã XN'}`
                                  : 'Chờ KCS XN lại'}
                              </span>
                            </div>

                            <div className="font-bold text-slate-900 whitespace-normal break-words leading-snug">
                              {ent.product.name}
                            </div>
                            <div className="text-[11px] text-slate-600 whitespace-normal break-words leading-snug">
                              KH: {ent.product.customer?.name || '—'} · Mác:{' '}
                              {ent.product.steel_grade}
                              {!canEditRowTech ? ` · Giao: ${ent.handover_destination}` : ''}
                            </div>

                            {canEditRowTech ? (
                              <div className="space-y-2">
                                <div>
                                  <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                                    Nguyên nhân
                                  </label>
                                  <textarea
                                    rows={2}
                                    aria-label={`Nguyên nhân lỗi dòng ${ent.id}`}
                                    data-entry-id={ent.id}
                                    data-field="cause_text"
                                    value={valCause}
                                    onChange={(ev) =>
                                      handleSheetRowFieldChange(
                                        ent,
                                        'cause_text',
                                        ev.target.value,
                                      )
                                    }
                                    className="w-full px-2 py-1.5 border rounded-lg text-xs text-amber-900 font-medium focus:outline-none"
                                    style={{
                                      backgroundColor:
                                        rowDraft?.cause_text !== undefined
                                          ? 'var(--vico-warning-soft)'
                                          : 'var(--vico-bg-surface)',
                                      borderColor:
                                        rowDraft?.cause_text !== undefined
                                          ? 'var(--vico-warning)'
                                          : 'var(--vico-border-strong)',
                                    }}
                                  />
                                </div>
                                <div>
                                  <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                                    Nơi giao
                                  </label>
                                  <input
                                    type="text"
                                    list="sheet-rework-dest-options"
                                    aria-label={`Nơi giao dòng ${ent.id}`}
                                    data-entry-id={ent.id}
                                    data-field="handover_destination"
                                    value={valDest}
                                    onChange={(ev) =>
                                      handleSheetRowFieldChange(
                                        ent,
                                        'handover_destination',
                                        ev.target.value,
                                      )
                                    }
                                    className="w-full min-h-[38px] px-2 py-1 border rounded-lg text-xs text-slate-800 focus:outline-none"
                                    style={{
                                      backgroundColor:
                                        rowDraft?.handover_destination !== undefined
                                          ? 'var(--vico-warning-soft)'
                                          : 'var(--vico-bg-surface)',
                                      borderColor:
                                        rowDraft?.handover_destination !== undefined
                                          ? 'var(--vico-warning)'
                                          : 'var(--vico-border-strong)',
                                    }}
                                  />
                                </div>
                                <div className="grid grid-cols-2 gap-2">
                                  <div>
                                    <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                                      SL (cái)
                                    </label>
                                    <input
                                      type="number"
                                      min={1}
                                      step={1}
                                      aria-label={`Số lượng dòng ${ent.id}`}
                                      data-entry-id={ent.id}
                                      data-field="quantity"
                                      value={valQty}
                                      onChange={(ev) =>
                                        handleSheetRowFieldChange(
                                          ent,
                                          'quantity',
                                          ev.target.value,
                                        )
                                      }
                                      className="w-full min-h-[36px] px-2 text-center border rounded font-bold text-slate-900 tabular-nums focus:outline-none"
                                      style={{
                                        backgroundColor:
                                          rowDraft?.quantity !== undefined
                                            ? 'var(--vico-warning-soft)'
                                            : 'var(--vico-bg-surface)',
                                        borderColor:
                                          rowDraft?.quantity !== undefined
                                            ? 'var(--vico-warning)'
                                            : 'var(--vico-border-strong)',
                                      }}
                                    />
                                  </div>
                                  <div>
                                    <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                                      Giờ XL
                                    </label>
                                    <input
                                      type="number"
                                      min={0.1}
                                      step="any"
                                      aria-label={`Giờ XL dòng ${ent.id}`}
                                      data-entry-id={ent.id}
                                      data-field="rework_hours"
                                      value={valHours}
                                      onChange={(ev) =>
                                        handleSheetRowFieldChange(
                                          ent,
                                          'rework_hours',
                                          ev.target.value,
                                        )
                                      }
                                      className="w-full min-h-[36px] px-2 text-right border rounded font-bold text-amber-800 tabular-nums focus:outline-none"
                                      style={{
                                        backgroundColor:
                                          rowDraft?.rework_hours !== undefined
                                            ? 'var(--vico-warning-soft)'
                                            : 'var(--vico-bg-surface)',
                                        borderColor:
                                          rowDraft?.rework_hours !== undefined
                                            ? 'var(--vico-warning)'
                                            : 'var(--vico-border-strong)',
                                      }}
                                    />
                                  </div>
                                </div>
                              </div>
                            ) : (
                              <>
                                <div className="rounded-lg bg-amber-50/70 border border-amber-200/80 px-2.5 py-1.5 text-amber-900 font-medium whitespace-normal break-words leading-snug">
                                  Nguyên nhân: {ent.cause_text}
                                </div>
                                <div className="flex items-center justify-between gap-2 text-[11.5px] tabular-nums pt-1">
                                  <span>
                                    SL: <strong className="text-slate-900">{ent.quantity} cái</strong>
                                  </span>
                                  <span>
                                    Giờ XL: <strong className="text-amber-700">{ent.rework_hours}h</strong>
                                  </span>
                                </div>
                              </>
                            )}
                            {isDraftEditable && (
                              <div className="pt-2 border-t border-slate-100 flex items-center justify-end gap-2">
                                <button
                                  type="button"
                                  disabled={
                                    activeSheet.entries.length <= 1 ||
                                    savingSheetMeta ||
                                    savingSheetRows
                                  }
                                  onClick={() =>
                                    handleSheetEntryMembership(
                                      activeSheet,
                                      activeSheet.entries
                                        .filter((x) => x.id !== ent.id)
                                        .map((x) => x.id),
                                      'Đã gỡ dòng khỏi phiếu tổng hợp.',
                                    )
                                  }
                                  className="min-h-[40px] px-3 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold inline-flex items-center justify-center gap-1 disabled:opacity-40"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>Gỡ</span>
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                  <div className="overflow-x-auto border border-slate-200 rounded-xl">
                    <table className="w-full text-xs border-collapse tabular-nums">
                      <thead>
                        <tr className="bg-slate-100/90 text-slate-700 border-b border-slate-200 text-left">
                          <th className="py-2 px-1.5 text-center font-bold whitespace-nowrap">
                            STT
                          </th>
                          <th className="py-2 px-1.5 font-bold whitespace-nowrap">
                            Ngày
                          </th>
                          <th className="py-2 px-1.5 font-bold whitespace-nowrap">
                            Sản phẩm
                          </th>
                          <th className="py-2 px-1.5 font-bold whitespace-nowrap">
                            Khách hàng
                          </th>
                          <th className="py-2 px-1.5 font-bold whitespace-nowrap">
                            Mác thép
                          </th>
                          <th className="py-2 px-1.5 font-bold text-center whitespace-nowrap">
                            SL
                          </th>
                          <th className="py-2 px-1.5 font-bold text-right whitespace-nowrap">
                            Giờ XL
                          </th>
                          <th className="py-2 px-1.5 font-bold whitespace-nowrap">
                            Nguyên nhân
                          </th>
                          <th className="py-2 px-1.5 font-bold whitespace-nowrap">
                            Nơi giao
                          </th>
                          <th className="py-2 px-1.5 font-bold whitespace-nowrap">
                            KCS
                          </th>
                          {isDraftEditable && (
                            <th className="py-2 px-1.5 font-bold text-right whitespace-nowrap">
                              Thao tác
                            </th>
                          )}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {reworkList.map((ent, idx) => {
                          const canEditRowTech =
                            canEditSheetRow &&
                            (!ent.kcs_verified || activeSheet.status === 'RETURNED');
                          const rowDraft = dirtySheetRows[ent.id];
                          const valQty =
                            rowDraft?.quantity !== undefined
                              ? rowDraft.quantity
                              : String(ent.quantity || 1);
                          const valHours =
                            rowDraft?.rework_hours !== undefined
                              ? rowDraft.rework_hours
                              : ent.rework_hours !== null
                                ? String(ent.rework_hours)
                                : '';
                          const valCause =
                            rowDraft?.cause_text !== undefined
                              ? rowDraft.cause_text
                              : ent.cause_text || '';
                          const valDest =
                            rowDraft?.handover_destination !== undefined
                              ? rowDraft.handover_destination
                              : ent.handover_destination || '';

                          return (
                            <tr
                              key={ent.id}
                              data-entry-id={ent.id}
                              className="hover:bg-slate-50/80 transition"
                            >
                              <td className="py-1.5 px-1.5 text-center font-semibold text-slate-700 whitespace-nowrap tabular-nums">
                                {idx + 1}
                              </td>
                              <td className="py-1.5 px-1.5 font-mono font-bold text-slate-900 whitespace-nowrap">
                                {formatDateVn(ent.entry_date)}
                              </td>
                              <td className="py-1.5 px-1.5 font-bold text-slate-900 min-w-[110px] whitespace-normal break-words leading-snug">
                                {ent.product.name}
                              </td>
                              <td className="py-1.5 px-1.5 text-slate-600 min-w-[90px] whitespace-normal break-words leading-snug">
                                {ent.product.customer?.name || '—'}
                              </td>
                              <td className="py-1.5 px-1.5 text-slate-700 min-w-[75px] whitespace-normal break-words leading-snug">
                                {ent.product.steel_grade}
                              </td>
                              <td className="py-1.5 px-1.5 text-center tabular-nums font-extrabold text-slate-900 whitespace-nowrap">
                                {canEditRowTech ? (
                                  <input
                                    type="number"
                                    min={1}
                                    step={1}
                                    aria-label={`Số lượng dòng ${ent.id}`}
                                    data-entry-id={ent.id}
                                    data-field="quantity"
                                    value={valQty}
                                    onChange={(ev) =>
                                      handleSheetRowFieldChange(
                                        ent,
                                        'quantity',
                                        ev.target.value,
                                      )
                                    }
                                    className="w-14 h-7 px-1 text-center border rounded text-xs font-bold tabular-nums focus:outline-none"
                                    style={{
                                      backgroundColor:
                                        rowDraft?.quantity !== undefined
                                          ? 'var(--vico-warning-soft)'
                                          : 'var(--vico-bg-surface)',
                                      borderColor:
                                        rowDraft?.quantity !== undefined
                                          ? 'var(--vico-warning)'
                                          : 'var(--vico-border-strong)',
                                      color: 'var(--vico-text-primary)',
                                    }}
                                  />
                                ) : (
                                  ent.quantity
                                )}
                              </td>
                              <td className="py-1.5 px-1.5 text-right tabular-nums font-bold text-amber-700 whitespace-nowrap">
                                {canEditRowTech ? (
                                  <input
                                    type="number"
                                    min={0.1}
                                    step="any"
                                    aria-label={`Giờ XL dòng ${ent.id}`}
                                    data-entry-id={ent.id}
                                    data-field="rework_hours"
                                    value={valHours}
                                    onChange={(ev) =>
                                      handleSheetRowFieldChange(
                                        ent,
                                        'rework_hours',
                                        ev.target.value,
                                      )
                                    }
                                    className="w-16 h-7 px-1 text-right border rounded text-xs font-bold tabular-nums focus:outline-none"
                                    style={{
                                      backgroundColor:
                                        rowDraft?.rework_hours !== undefined
                                          ? 'var(--vico-warning-soft)'
                                          : 'var(--vico-bg-surface)',
                                      borderColor:
                                        rowDraft?.rework_hours !== undefined
                                          ? 'var(--vico-warning)'
                                          : 'var(--vico-border-strong)',
                                      color: 'var(--vico-text-primary)',
                                    }}
                                  />
                                ) : (
                                  `${ent.rework_hours}h`
                                )}
                              </td>
                              <td
                                className="py-1.5 px-1.5 text-amber-900 font-medium min-w-[130px] whitespace-normal break-words leading-snug"
                                title={valCause || ''}
                              >
                                {canEditRowTech ? (
                                  <textarea
                                    rows={2}
                                    aria-label={`Nguyên nhân lỗi dòng ${ent.id}`}
                                    data-entry-id={ent.id}
                                    data-field="cause_text"
                                    value={valCause}
                                    onChange={(ev) =>
                                      handleSheetRowFieldChange(
                                        ent,
                                        'cause_text',
                                        ev.target.value,
                                      )
                                    }
                                    className="w-full min-w-[130px] px-1.5 py-1 border rounded text-xs text-amber-900 font-medium leading-snug focus:outline-none resize-y"
                                    style={{
                                      backgroundColor:
                                        rowDraft?.cause_text !== undefined
                                          ? 'var(--vico-warning-soft)'
                                          : 'var(--vico-bg-surface)',
                                      borderColor:
                                        rowDraft?.cause_text !== undefined
                                          ? 'var(--vico-warning)'
                                          : 'var(--vico-border-strong)',
                                    }}
                                  />
                                ) : (
                                  ent.cause_text
                                )}
                              </td>
                              <td className="py-1.5 px-1.5 text-slate-700 min-w-[90px] whitespace-normal break-words leading-snug">
                                {canEditRowTech ? (
                                  <input
                                    type="text"
                                    list="sheet-rework-dest-options"
                                    aria-label={`Nơi giao dòng ${ent.id}`}
                                    data-entry-id={ent.id}
                                    data-field="handover_destination"
                                    value={valDest}
                                    onChange={(ev) =>
                                      handleSheetRowFieldChange(
                                        ent,
                                        'handover_destination',
                                        ev.target.value,
                                      )
                                    }
                                    className="w-28 h-7 px-1.5 border rounded text-xs text-slate-800 focus:outline-none"
                                    style={{
                                      backgroundColor:
                                        rowDraft?.handover_destination !== undefined
                                          ? 'var(--vico-warning-soft)'
                                          : 'var(--vico-bg-surface)',
                                      borderColor:
                                        rowDraft?.handover_destination !== undefined
                                          ? 'var(--vico-warning)'
                                          : 'var(--vico-border-strong)',
                                    }}
                                  />
                                ) : (
                                  ent.handover_destination
                                )}
                              </td>
                              <td className="py-1.5 px-1.5 whitespace-nowrap">
                                {ent.kcs_verified ? (
                                  <span className="text-emerald-700 font-semibold">
                                    {ent.kcs_verified_by || 'Đã XN'}
                                  </span>
                                ) : (
                                  <span className="px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10.5px] font-semibold">
                                    Chờ KCS XN lại
                                  </span>
                                )}
                              </td>
                              {isDraftEditable && (
                                <td className="py-1.5 px-1.5 text-right whitespace-nowrap">
                                  <button
                                    type="button"
                                    disabled={
                                      activeSheet.entries.length <= 1 ||
                                      savingSheetMeta ||
                                      savingSheetRows
                                    }
                                    title={
                                      activeSheet.entries.length <= 1
                                        ? 'Phiếu phải giữ ít nhất 1 dòng'
                                        : 'Gỡ dòng khỏi phiếu (giữ trong sổ)'
                                    }
                                    onClick={() =>
                                      handleSheetEntryMembership(
                                        activeSheet,
                                        activeSheet.entries
                                          .filter((x) => x.id !== ent.id)
                                          .map((x) => x.id),
                                        'Đã gỡ dòng khỏi phiếu tổng hợp.',
                                      )
                                    }
                                    className="px-2 py-1 rounded bg-rose-50 hover:bg-rose-100 text-rose-700 text-[11px] font-semibold disabled:opacity-40"
                                  >
                                    Gỡ
                                  </button>
                                </td>
                              )}
                            </tr>
                          );
                        })}
                      </tbody>
                      <tfoot>
                        <tr className="bg-slate-100/80 border-t border-slate-200 font-bold text-slate-900 whitespace-nowrap tabular-nums">
                          <td colSpan={5} className="py-2 px-1.5 text-right">
                            Tổng cộng:
                          </td>
                          <td className="py-2 px-1.5 text-center tabular-nums text-[#4F46E5]">
                            {liveReworkTotalQty} cái
                          </td>
                          <td className="py-2 px-1.5 text-right tabular-nums text-[#4F46E5]">
                            {liveReworkTotalHours} giờ
                          </td>
                          <td colSpan={isDraftEditable ? 4 : 3} />
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                  )}
                </div>
                );
              })()}

              {/* Lịch sử chỉnh sửa & phê duyệt phiếu */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setHistoryExpanded((prev) => !prev)}
                  className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-slate-100/80 transition"
                >
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
                    <History className="w-4 h-4 text-[#4F46E5] shrink-0" />
                    <span>
                      Lịch sử chỉnh sửa &amp; phê duyệt ({sheetHistory.length})
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
                    <span>{historyExpanded ? 'Thu gọn' : 'Xem chi tiết'}</span>
                    {historyExpanded ? (
                      <ChevronUp className="w-4 h-4" />
                    ) : (
                      <ChevronDown className="w-4 h-4" />
                    )}
                  </div>
                </button>
                {historyExpanded && (
                  <div className="border-t border-slate-200 bg-white px-3.5 py-3 space-y-2.5 max-h-64 overflow-y-auto text-xs">
                    {loadingSheetHistory ? (
                      <div className="text-slate-500 py-2">
                        Đang tải lịch sử chỉnh sửa...
                      </div>
                    ) : sheetHistory.length === 0 ? (
                      <div className="text-slate-500 py-2">
                        Chưa có nhật ký chỉnh sửa hoặc phê duyệt cho phiếu này.
                      </div>
                    ) : (
                      sheetHistory.map((item) => {
                        const meta = SHEET_HISTORY_ACTION_LABELS[item.action] || {
                          label: item.action,
                          tone: 'neutral' as const,
                        };
                        const badgeClass =
                          meta.tone === 'success'
                            ? 'bg-emerald-100 text-emerald-800'
                            : meta.tone === 'warning'
                              ? 'bg-amber-100 text-amber-800'
                              : meta.tone === 'danger'
                                ? 'bg-rose-100 text-rose-800'
                                : meta.tone === 'primary'
                                  ? 'bg-indigo-100 text-indigo-800'
                                  : 'bg-slate-100 text-slate-700';
                        const afterObj = (item.after_json || {}) as Record<
                          string,
                          unknown
                        >;
                        const beforeObj = (item.before_json || {}) as Record<
                          string,
                          unknown
                        >;
                        const explicitChanges =
                          afterObj.changes &&
                          typeof afterObj.changes === 'object' &&
                          !Array.isArray(afterObj.changes)
                            ? (afterObj.changes as Record<
                                string,
                                { from?: unknown; to?: unknown }
                              >)
                            : null;
                        const fallbackKeys = !explicitChanges
                          ? Object.keys(beforeObj).filter(
                              (k) => k in SHEET_HISTORY_FIELD_LABELS,
                            )
                          : [];
                        const entryLabel =
                          typeof afterObj.piece_serial_code === 'string' &&
                          afterObj.piece_serial_code
                            ? `${afterObj.piece_serial_code}${afterObj.product_name ? ` (${String(afterObj.product_name)})` : ''}`
                            : typeof afterObj.entry_id === 'number'
                              ? `Dòng #${afterObj.entry_id}${afterObj.product_name ? ` (${String(afterObj.product_name)})` : ''}`
                              : null;
                        const noteText =
                          typeof afterObj.note === 'string' && afterObj.note
                            ? afterObj.note
                            : typeof afterObj.approval_note === 'string' &&
                                afterObj.approval_note
                              ? afterObj.approval_note
                              : typeof afterObj.kscl_note === 'string' &&
                                  afterObj.kscl_note
                                ? afterObj.kscl_note
                                : null;

                        return (
                          <div
                            key={item.id}
                            className="rounded-lg border border-slate-200 p-2.5 space-y-1.5 bg-slate-50/50"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${badgeClass}`}
                                >
                                  {meta.label}
                                </span>
                                {entryLabel && (
                                  <span className="font-mono font-semibold text-blue-800 text-[11px]">
                                    {entryLabel}
                                  </span>
                                )}
                                {afterObj.reset_kcs === true && (
                                  <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10.5px] font-semibold">
                                    Mở khóa KCS
                                  </span>
                                )}
                              </div>
                              <span className="text-[11px] text-slate-500 tabular-nums whitespace-nowrap">
                                {item.actor_name ||
                                  (typeof afterObj.actor === 'string'
                                    ? afterObj.actor
                                    : null) ||
                                  item.actor_email ||
                                  'Hệ thống'}{' '}
                                · {formatDateTimeVn(item.created_at)}
                              </span>
                            </div>

                            {noteText && (
                              <div className="text-[11px] text-slate-700 whitespace-normal break-words">
                                Ghi chú: <span className="font-medium">{noteText}</span>
                              </div>
                            )}

                            {explicitChanges &&
                              Object.keys(explicitChanges).length > 0 && (
                                <div className="flex flex-wrap gap-1.5 pt-0.5">
                                  {Object.entries(explicitChanges).map(
                                    ([field, diff]) => (
                                      <div
                                        key={field}
                                        className="px-2 py-1 rounded bg-white border border-slate-200 text-[11px] text-slate-700 whitespace-normal break-words"
                                      >
                                        <span className="font-semibold text-slate-900">
                                          {SHEET_HISTORY_FIELD_LABELS[field] || field}:
                                        </span>{' '}
                                        <span className="text-slate-500 line-through">
                                          {formatHistoryFieldVal(diff?.from)}
                                        </span>{' '}
                                        →{' '}
                                        <span className="font-bold text-indigo-700">
                                          {formatHistoryFieldVal(diff?.to)}
                                        </span>
                                      </div>
                                    ),
                                  )}
                                </div>
                              )}

                            {fallbackKeys.length > 0 && (
                              <div className="flex flex-wrap gap-1.5 pt-0.5">
                                {fallbackKeys.map((field) => (
                                  <div
                                    key={field}
                                    className="px-2 py-1 rounded bg-white border border-slate-200 text-[11px] text-slate-700 whitespace-normal break-words"
                                  >
                                    <span className="font-semibold text-slate-900">
                                      {SHEET_HISTORY_FIELD_LABELS[field] || field}:
                                    </span>{' '}
                                    <span className="text-slate-500 line-through">
                                      {formatHistoryFieldVal(beforeObj[field])}
                                    </span>{' '}
                                    →{' '}
                                    <span className="font-bold text-indigo-700">
                                      {formatHistoryFieldVal(afterObj[field])}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* STICKY FOOTER CỐ ĐỊNH ĐÁY MODAL */}
            <div
              className="shrink-0 border-t px-3.5 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-2.5"
              style={{
                backgroundColor: 'var(--vico-bg-elevated)',
                borderColor: 'var(--vico-border)',
              }}
            >
              {dirtySheetRowCount > 0 ? (
                <div
                  className="w-full flex flex-wrap items-center justify-between gap-2 pb-2 mb-1 border-b border-dashed"
                  style={{ borderColor: 'var(--vico-warning)' }}
                >
                  <span
                    className="text-xs font-semibold tabular-nums"
                    style={{ color: 'var(--vico-warning-text)' }}
                  >
                    Có {dirtySheetRowCount} dòng đã sửa chưa lưu (Ctrl+S)
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={savingSheetRows}
                      onClick={() => setDirtySheetRows({})}
                      className="vico-btn-secondary min-h-[44px] sm:min-h-0 px-3 py-1 rounded-lg text-xs font-semibold"
                    >
                      Hủy thay đổi
                    </button>
                    <button
                      type="button"
                      disabled={savingSheetRows}
                      onClick={() => void handleSaveDirtySheetRows()}
                      className="vico-btn-tonal min-h-[44px] sm:min-h-0 px-3 py-1 rounded-lg text-xs font-semibold inline-flex items-center gap-1 tabular-nums"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>
                        {savingSheetRows
                          ? 'Đang lưu...'
                          : `Lưu các dòng đã sửa (${dirtySheetRowCount})`}
                      </span>
                    </button>
                  </div>
                </div>
              ) : null}

              {isKsclActionable || isDirectorActionable ? (
                <div className="w-full flex flex-col sm:flex-row sm:items-center gap-2.5">
                  <div className="flex-1 grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <div
                      className="min-h-[44px] sm:min-h-0 sm:h-9 px-2.5 rounded-lg border text-xs flex items-center"
                      title="Tên ký lấy theo tài khoản đang đăng nhập, không sửa được"
                      style={{
                        backgroundColor: 'var(--vico-bg-muted)',
                        borderColor: 'var(--vico-border)',
                        color: 'var(--vico-text-primary)',
                      }}
                    >
                      <span>
                        {isKsclActionable ? 'Người thẩm tra: ' : 'Người duyệt: '}
                        <strong>{session.user.full_name}</strong>
                      </span>
                    </div>
                    <input
                      type="text"
                      aria-label="Ghi chú nhanh hoặc lý do trả lại"
                      value={decisionNote}
                      onChange={(e) => setDecisionNote(e.target.value)}
                      placeholder="Ghi chú nhanh / Lý do trả lại..."
                      className="sm:col-span-2 min-h-[44px] sm:min-h-0 sm:h-9 px-2.5 rounded-lg border text-xs"
                      style={{
                        backgroundColor: 'var(--vico-bg-surface)',
                        borderColor: 'var(--vico-border-strong)',
                        color: 'var(--vico-text-primary)',
                      }}
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        const stage = isKsclActionable ? 'kscl' : 'director';
                        if (decisionNote.trim()) {
                          if (stage === 'kscl') {
                            void runOnce(() => handleKsclSheetDecision(activeSheet, 'return'));
                          } else {
                            void runOnce(() => handleDirectorSheetDecision(activeSheet, 'return'));
                          }
                        } else {
                          setConfirmAction({
                            kind: 'return_sheet',
                            sheet: activeSheet,
                            stage,
                          });
                        }
                      }}
                      className="vico-btn-secondary min-h-[44px] sm:min-h-0 sm:h-9 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5"
                      style={{ color: 'var(--vico-danger-text)' }}
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Trả lại</span>
                    </button>

                    {isKsclActionable ? (
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() =>
                          void runOnce(() => handleKsclSheetDecision(activeSheet, 'approve'))
                        }
                        className="vico-btn-primary min-h-[44px] sm:min-h-0 sm:h-9 px-4 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 tabular-nums"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>
                          KSCL Thẩm tra Đạt → Trình GĐKT
                          {nextQueueCount > 0 ? ` (còn ${nextQueueCount})` : ''}
                        </span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() =>
                          void runOnce(() => handleDirectorSheetDecision(activeSheet, 'approve'))
                        }
                        className="vico-btn-primary min-h-[44px] sm:min-h-0 sm:h-9 px-4 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 tabular-nums"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        <span>
                          Duyệt &amp; Mở phiếu kế tiếp
                          {nextQueueCount > 0 ? ` (${nextQueueCount})` : ''}
                        </span>
                      </button>
                    )}
                  </div>
                </div>
              ) : isDraftEditable ? (
                <>
                  <div className="text-xs" style={{ color: 'var(--vico-text-secondary)' }}>
                    {unverifiedSheetEntries.length > 0 ? (
                      <span style={{ color: 'var(--vico-warning-text)' }}>
                        Còn <strong>{unverifiedSheetEntries.length} dòng</strong> đang chờ KCS xác nhận lại trước khi gửi trình duyệt.
                      </span>
                    ) : (
                      <>
                        Kiểm tra kỹ thông tin phiếu &amp; cột <strong>Đơn giá</strong> trước khi trình Phòng KSCL thẩm tra.
                      </>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmAction({ kind: 'delete_sheet', sheet: activeSheet })
                      }
                      className="vico-btn-secondary min-h-[44px] sm:min-h-0 sm:h-9 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5"
                      style={{ color: 'var(--vico-danger-text)' }}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Hủy phiếu (giữ dòng sổ)</span>
                    </button>
                    <button
                      type="button"
                      disabled={savingSheetMeta || savingDirtyPrices || actionBusy}
                      onClick={() => void runOnce(() => handleSubmitSheetToKscl(activeSheet))}
                      className={`vico-btn-primary min-h-[44px] sm:min-h-0 sm:h-9 px-4 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 ${
                        unverifiedSheetEntries.length > 0 ? 'opacity-65' : ''
                      }`}
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>
                        {unverifiedSheetEntries.length > 0
                          ? `Chờ KCS XN lại (${unverifiedSheetEntries.length})`
                          : 'Gửi Phòng KSCL thẩm tra'}
                      </span>
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="text-xs" style={{ color: 'var(--vico-text-muted)' }}>
                    Phiếu ở trạng thái chỉ xem ({activeSheet.code}).
                  </div>
                  <button
                    type="button"
                    onClick={() => setSheetDetailModalOpen(false)}
                    className="vico-btn-secondary min-h-[44px] sm:min-h-0 sm:h-9 px-4 rounded-lg text-xs font-semibold"
                  >
                    Đóng
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
        );
      })()}

      {/* ===================================================================== */}
      {/* MODAL 1: THÊM MỚI / KẾ THỪA TỪ BÁO CÁO CA BM.KTCN.04.03              */}
      {/* ===================================================================== */}
      {entryModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white rounded-2xl border border-[#EAECF0] shadow-2xl w-full max-w-4xl max-h-[90vh] overflow-y-auto p-6 space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-[#EAECF0] pb-3">
              <div className="min-w-0 flex-1">
                <h3 className="text-base font-bold text-[#101828]">
                  {activeSuggestion
                    ? 'Kê khai công phát sinh từ Báo cáo Ca (BM.KTCN.04.03)'
                    : 'Thêm dòng kê khai Hàng Hủy / Hàng Lỗi xử lý'}
                </h3>
                <p className="text-xs text-[#667085]">
                  {formItemType === 'SCRAP'
                    ? 'Nhánh Hàng Hủy dở dang: Mỗi dòng tương ứng 1 phôi đúc có Mã số hiệu phôi (VD: VF0627004).'
                    : 'Nhánh Hàng Lỗi xử lý thêm: Chốt Số lượng & Thời gian xử lý (giờ công) để P. Kế toán áp giá.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEntryModalOpen(false)}
                title="Đóng"
                aria-label="Đóng hộp thoại kê khai"
                className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 sm:h-8 sm:w-8 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-500 hover:text-slate-700 inline-flex items-center justify-center shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveEntryModal} className="space-y-4">
              {/* Chuyển loại khi thêm trực tiếp */}
              {!activeSuggestion && (
                <div className="inline-flex bg-[#F9FAFB] border border-[#EAECF0] rounded-lg p-1 gap-1">
                  <button
                    type="button"
                    onClick={() => setFormItemType('SCRAP')}
                    className={`px-3.5 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 ${
                      formItemType === 'SCRAP'
                        ? 'bg-[#4F46E5] text-white'
                        : 'text-[#475467]'
                    }`}
                  >
                    <Coins className="w-3.5 h-3.5" />
                    <span>Hàng Hủy bù công đoạn (Hình 1)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setFormItemType('REWORK')}
                    className={`px-3.5 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 ${
                      formItemType === 'REWORK'
                        ? 'bg-[#4F46E5] text-white'
                        : 'text-[#475467]'
                    }`}
                  >
                    <Hammer className="w-3.5 h-3.5" />
                    <span>Hàng Lỗi phải xử lý thêm (Hình 2)</span>
                  </button>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
                <div>
                  <label className="block font-semibold text-[#344054] mb-1">
                    Phân xưởng
                  </label>
                  <select
                    value={formWorkshopId ?? ''}
                    disabled={isWorkshopRole || Boolean(activeSuggestion)}
                    onChange={(e) => setFormWorkshopId(Number(e.target.value))}
                    className="w-full h-9 border border-[#D0D5DD] rounded-lg px-2.5 bg-white disabled:bg-slate-100"
                  >
                    {workshops.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-[#344054] mb-1">
                    Ngày ghi nhận
                  </label>
                  <input
                    type="date"
                    required
                    value={formEntryDate}
                    onChange={(e) => setFormEntryDate(e.target.value)}
                    className="w-full h-9 border border-[#D0D5DD] rounded-lg px-2.5"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-[#344054] mb-1">
                    Sản phẩm
                  </label>
                  <select
                    value={formProductId ?? ''}
                    disabled={Boolean(activeSuggestion)}
                    onChange={(e) =>
                      handleProductChangeInModal(Number(e.target.value))
                    }
                    className="w-full h-9 border border-[#D0D5DD] rounded-lg px-2.5 bg-white disabled:bg-slate-100"
                  >
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.steel_grade})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-[#344054] mb-1">
                    Người lập (Phân xưởng)
                  </label>
                  <input
                    type="text"
                    value={formPreparer}
                    onChange={(e) => setFormPreparer(e.target.value)}
                    className="w-full h-9 border border-[#D0D5DD] rounded-lg px-2.5"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div>
                  <label className="block font-semibold text-[#344054] mb-1">
                    Nhóm lỗi (Tùy chọn)
                  </label>
                  <select
                    value={formDefectTypeId ?? ''}
                    onChange={(e) => {
                      const id = e.target.value ? Number(e.target.value) : null;
                      setFormDefectTypeId(id);
                      const found = defectTypes.find((d) => d.id === id);
                      if (found && !formCauseText.trim()) {
                        setFormCauseText(found.name);
                      }
                    }}
                    className="w-full h-9 border border-[#D0D5DD] rounded-lg px-2.5 bg-white"
                  >
                    <option value="">— Chọn loại lỗi —</option>
                    {defectTypes.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-2">
                  <label className="block font-semibold text-[#344054] mb-1">
                    Nguyên nhân chi tiết (hiển thị trên phiếu in) *
                  </label>
                  <input
                    type="text"
                    required
                    value={formCauseText}
                    onChange={(e) => setFormCauseText(e.target.value)}
                    placeholder="VD: Lõm đậu 9-10mm / Rỗ ngót chân đậu, sau hoàn thiện..."
                    className="w-full h-9 border border-[#D0D5DD] rounded-lg px-3"
                  />
                </div>
              </div>

              {/* CHI TIẾT TỪNG PHÔI HỦY (SCRAP) */}
              {formItemType === 'SCRAP' ? (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-[#101828]">
                      Danh sách từng phôi hủy ({formScrapRows.length} phôi)
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setFormScrapRows((prev) => [
                          ...prev,
                          {
                            ...(prev[prev.length - 1] || {
                              weight_kg: '',
                              stage_completion_pct: '80',
                              handover_destination: 'Hồi liệu',
                              unit_price_vnd: '',
                              note: '',
                            }),
                            piece_serial_code: '',
                          },
                        ])
                      }
                      className="shrink-0 whitespace-nowrap text-xs font-semibold text-[#4F46E5] hover:underline inline-flex items-center gap-1"
                    >
                      <Plus className="w-3.5 h-3.5" /> Thêm 1 phôi
                    </button>
                  </div>

                  <div className="border border-[#EAECF0] rounded-xl md:overflow-x-auto">
                    <table className="block md:table w-full text-xs border-collapse">
                      <thead className="hidden md:table-header-group">
                        <tr className="bg-[#F9FAFB] border-b border-[#EAECF0] text-[#475467]">
                          <th className="py-2 px-2 text-center">#</th>
                          <th className="py-2 px-2">Mã số phôi (VF...) *</th>
                          <th className="py-2 px-2">Khối lượng (kg) *</th>
                          <th className="py-2 px-2">% Công đoạn *</th>
                          <th className="py-2 px-2">Nơi bàn giao *</th>
                          <th className="py-2 px-2">Đơn giá (đ/kg)</th>
                          <th className="py-2 px-2 text-right whitespace-nowrap min-w-[95px]">Thành tiền</th>
                          <th className="py-2 px-1.5 w-8" />
                        </tr>
                      </thead>
                      <tbody className="block md:table-row-group divide-y divide-[#F2F4F7]">
                        {formScrapRows.map((row, idx) => {
                          const previewAmt = calcHalfUpAmount(
                            row.weight_kg ? Number(row.weight_kg) : null,
                            row.stage_completion_pct
                              ? Number(row.stage_completion_pct)
                              : null,
                            row.unit_price_vnd ? Number(row.unit_price_vnd) : null,
                          );
                          return (
                            <tr key={idx} className="grid grid-cols-2 gap-x-2.5 gap-y-3 p-3 md:table-row md:p-0">
                              <td className="order-1 self-center md:py-2 md:px-2.5 text-left md:text-center font-semibold">
                                <span className="md:hidden">Phôi #</span>
                                {idx + 1}
                              </td>
                              <td className="col-span-2 order-3 min-w-0 md:py-2 md:px-2.5">
                                <span className="md:hidden block font-semibold text-[#344054] mb-1">
                                  Mã số phôi (VF...) *
                                </span>
                                <input
                                  type="text"
                                  required
                                  placeholder="VD: VF0627004"
                                  value={row.piece_serial_code}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setFormScrapRows((prev) =>
                                      prev.map((r, i) =>
                                        i === idx
                                          ? { ...r, piece_serial_code: val }
                                          : r,
                                      ),
                                    );
                                  }}
                                  aria-label="Mã số phôi (VF...)"
                                  className="w-full md:w-32 h-8 border border-[#D0D5DD] rounded px-2 font-mono"
                                />
                              </td>
                              <td className="order-3 min-w-0 md:py-2 md:px-2.5">
                                <span className="md:hidden block font-semibold text-[#344054] mb-1">
                                  Khối lượng (kg) *
                                </span>
                                <input
                                  type="number"
                                  required
                                  min={0.01}
                                  step="any"
                                  value={row.weight_kg}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setFormScrapRows((prev) =>
                                      prev.map((r, i) =>
                                        i === idx ? { ...r, weight_kg: val } : r,
                                      ),
                                    );
                                  }}
                                  aria-label="Khối lượng (kg)"
                                  className="w-full md:w-24 h-8 border border-[#D0D5DD] rounded px-2 text-right tabular-nums"
                                />
                              </td>
                              <td className="order-3 min-w-0 md:py-2 md:px-2.5">
                                <span className="md:hidden block font-semibold text-[#344054] mb-1">
                                  % Công đoạn *
                                </span>
                                <div className="flex items-center gap-1">
                                  <input
                                    type="number"
                                    required
                                    min={1}
                                    max={100}
                                    step="any"
                                    value={row.stage_completion_pct}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      setFormScrapRows((prev) =>
                                        prev.map((r, i) =>
                                          i === idx
                                            ? { ...r, stage_completion_pct: val }
                                            : r,
                                        ),
                                      );
                                    }}
                                    aria-label="% Công đoạn"
                                  className="w-full md:w-16 h-8 border border-[#D0D5DD] rounded px-2 text-center tabular-nums"
                                  />
                                  <div className="hidden xl:flex gap-0.5">
                                    {STAGE_PCT_PRESETS.slice(1, 4).map((p) => (
                                      <button
                                        key={p}
                                        type="button"
                                        onClick={() =>
                                          setFormScrapRows((prev) =>
                                            prev.map((r, i) =>
                                              i === idx
                                                ? {
                                                    ...r,
                                                    stage_completion_pct:
                                                      String(p),
                                                  }
                                                : r,
                                            ),
                                          )
                                        }
                                        className="px-1.5 py-0.5 rounded bg-slate-100 hover:bg-indigo-50 text-[10.5px] font-medium"
                                      >
                                        {p}%
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              </td>
                              <td className="order-3 min-w-0 md:py-2 md:px-2.5">
                                <span className="md:hidden block font-semibold text-[#344054] mb-1">
                                  Nơi bàn giao *
                                </span>
                                <input
                                  type="text"
                                  required
                                  list="scrap-dest-options"
                                  value={row.handover_destination}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setFormScrapRows((prev) =>
                                      prev.map((r, i) =>
                                        i === idx
                                          ? { ...r, handover_destination: val }
                                          : r,
                                      ),
                                    );
                                  }}
                                  aria-label="Nơi bàn giao"
                                  className="w-full md:w-28 h-8 border border-[#D0D5DD] rounded px-2"
                                />
                              </td>
                              <td className="order-3 min-w-0 md:py-2 md:px-2.5">
                                <span className="md:hidden block font-semibold text-[#344054] mb-1">
                                  Đơn giá (đ/kg)
                                </span>
                                <input
                                  type="number"
                                  min={0}
                                  step="any"
                                  placeholder="Gõ tay..."
                                  value={row.unit_price_vnd}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setFormScrapRows((prev) =>
                                      prev.map((r, i) =>
                                        i === idx
                                          ? { ...r, unit_price_vnd: val }
                                          : r,
                                      ),
                                    );
                                  }}
                                  aria-label="Đơn giá (đ/kg)"
                                  className="w-full md:w-24 h-8 border border-[#D0D5DD] rounded px-2 text-right tabular-nums"
                                />
                              </td>
                              <td className="col-span-2 order-4 flex items-center justify-between md:table-cell md:py-2 md:px-2.5 text-right font-bold tabular-nums text-[#4F46E5]">
                                <span className="md:hidden font-semibold text-[#344054]">Thành tiền</span>
                                {formatVnd(previewAmt)}
                              </td>
                              <td className="order-2 md:py-2 md:px-2 text-right md:text-center">
                                {formScrapRows.length > 1 && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setFormScrapRows((prev) =>
                                        prev.filter((_, i) => i !== idx),
                                      )
                                    }
                                    aria-label={`Xóa phôi ${idx + 1}`}
                                    className="min-w-[44px] md:min-w-0 inline-flex items-center justify-center p-1 text-rose-600 hover:bg-rose-50 rounded"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    <datalist id="scrap-dest-options">
                      {SCRAP_DESTINATIONS.map((d) => (
                        <option key={d} value={d} />
                      ))}
                    </datalist>
                  </div>
                </div>
              ) : (
                /* CHI TIẾT DÒNG HÀNG XỬ LÝ (REWORK) */
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs bg-[#F9FAFB] p-3.5 rounded-xl border border-[#EAECF0]">
                  <div>
                    <label className="block font-semibold text-[#344054] mb-1">
                      Số lượng chi tiết *
                    </label>
                    <input
                      type="number"
                      required
                      min={1}
                      value={formReworkQty}
                      onChange={(e) => setFormReworkQty(e.target.value)}
                      className="w-full h-9 border border-[#D0D5DD] rounded-lg px-2.5 bg-white tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-[#344054] mb-1">
                      Thời gian xử lý (giờ công) *
                    </label>
                    <input
                      type="number"
                      required
                      min={0.1}
                      step="any"
                      placeholder="VD: 2.5"
                      value={formReworkHours}
                      onChange={(e) => setFormReworkHours(e.target.value)}
                      className="w-full h-9 border border-[#D0D5DD] rounded-lg px-2.5 bg-white tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-[#344054] mb-1">
                      Nơi bàn giao *
                    </label>
                    <input
                      type="text"
                      required
                      list="rework-dest-options"
                      value={formReworkDest}
                      onChange={(e) => setFormReworkDest(e.target.value)}
                      className="w-full h-9 border border-[#D0D5DD] rounded-lg px-2.5 bg-white"
                    />
                    <datalist id="rework-dest-options">
                      {REWORK_DESTINATIONS.map((d) => (
                        <option key={d} value={d} />
                      ))}
                    </datalist>
                  </div>
                  <div>
                    <label className="block font-semibold text-[#344054] mb-1">
                      Ghi chú công việc
                    </label>
                    <input
                      type="text"
                      placeholder="Hàn đắp, mài, nắn..."
                      value={formReworkNote}
                      onChange={(e) => setFormReworkNote(e.target.value)}
                      className="w-full h-9 border border-[#D0D5DD] rounded-lg px-2.5 bg-white"
                    />
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2 border-t border-[#EAECF0]">
                <button
                  type="button"
                  onClick={() => setEntryModalOpen(false)}
                  className="h-9 px-4 rounded-lg border border-[#D0D5DD] text-xs font-semibold text-[#344054]"
                >
                  Đóng
                </button>
                <button
                  type="submit"
                  disabled={savingEntry}
                  className="h-9 px-5 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white text-xs font-semibold"
                >
                  {savingEntry ? 'Đang lưu...' : 'Lưu vào Sổ kê khai'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL 2: SỬA NHANH 1 DÒNG ĐÃ TẠO                                      */}
      {/* ===================================================================== */}
      {editingEntry && (() => {
        const isReturnedSheetEntry = editingEntry.claim_sheet_status === 'RETURNED';
        const canEditTechInModal = !editingEntry.kcs_verified || isReturnedSheetEntry;
        return (
        <div
          className="fixed inset-0 z-[60] bg-slate-950/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white rounded-2xl border border-[#EAECF0] shadow-2xl w-full max-w-lg p-5 space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-[#EAECF0] pb-2.5">
              <h3 className="text-sm font-bold text-[#101828] min-w-0 flex-1 whitespace-normal break-words leading-snug">
                Cập nhật dòng: {editingEntry.product.name}
              </h3>
              <button
                type="button"
                onClick={() => setEditingEntry(null)}
                title="Đóng"
                aria-label="Đóng cập nhật dòng"
                className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 sm:h-8 sm:w-8 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-500 hover:text-slate-700 inline-flex items-center justify-center shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {editingEntry.kcs_verified && (
              <div
                className="p-2.5 rounded-lg border text-[11.5px] font-medium whitespace-normal break-words leading-snug"
                style={{
                  backgroundColor: isReturnedSheetEntry
                    ? 'var(--vico-primary-soft)'
                    : 'var(--vico-warning-soft)',
                  borderColor: isReturnedSheetEntry
                    ? 'var(--vico-primary)'
                    : 'var(--vico-warning)',
                  color: isReturnedSheetEntry
                    ? 'var(--vico-primary-text)'
                    : 'var(--vico-warning-text)',
                }}
              >
                {isReturnedSheetEntry
                  ? 'Phiếu đang ở trạng thái Trả lại chỉnh sửa — bạn có thể sửa cả Đơn giá và thông số kỹ thuật. Nếu thay đổi thông số kỹ thuật (KL, % CĐ, Mã phôi, SL, Giờ...), dòng sẽ cần KCS xác nhận lại trước khi trình duyệt.'
                  : 'Dòng này đã được KCS xác nhận hiện trường — chỉ cập nhật được Đơn giá & Ghi chú.'}
              </div>
            )}

            <form onSubmit={handleSaveEditEntry} className="space-y-3 text-xs">
              {canEditTechInModal && (
                <>
                  <div>
                    <label className="block font-semibold mb-1">
                      Nguyên nhân lỗi / hủy
                    </label>
                    <input
                      type="text"
                      required
                      value={editCause}
                      onChange={(e) => setEditCause(e.target.value)}
                      className="w-full h-9 border border-[#D0D5DD] rounded-lg px-2.5"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">
                      Nơi bàn giao
                    </label>
                    <input
                      type="text"
                      required
                      value={editDest}
                      onChange={(e) => setEditDest(e.target.value)}
                      className="w-full h-9 border border-[#D0D5DD] rounded-lg px-2.5"
                    />
                  </div>
                </>
              )}

              {editingEntry.item_type === 'SCRAP' ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {canEditTechInModal && (
                    <>
                      <div>
                        <label className="block font-semibold mb-1">
                          Mã số phôi (VF...)
                        </label>
                        <input
                          type="text"
                          required
                          value={editSerial}
                          onChange={(e) => setEditSerial(e.target.value)}
                          className="w-full h-9 border border-[#D0D5DD] rounded-lg px-2.5 font-mono"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold mb-1">
                          Khối lượng (kg)
                        </label>
                        <input
                          type="number"
                          min={0.01}
                          step="any"
                          required
                          value={editWeight}
                          onChange={(e) => setEditWeight(e.target.value)}
                          className="w-full h-9 border border-[#D0D5DD] rounded-lg px-2.5"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold mb-1">
                          % Công đoạn
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={100}
                          step="any"
                          required
                          value={editPct}
                          onChange={(e) => setEditPct(e.target.value)}
                          className="w-full h-9 border border-[#D0D5DD] rounded-lg px-2.5"
                        />
                      </div>
                    </>
                  )}
                  <div>
                    <label className="block font-semibold mb-1">
                      Đơn giá (VNĐ/kg)
                    </label>
                    <input
                      type="number"
                      step="any"
                      min={0}
                      value={editUnitPrice}
                      onChange={(e) => setEditUnitPrice(e.target.value)}
                      className="w-full h-9 border border-[#D0D5DD] rounded-lg px-2.5"
                    />
                  </div>
                </div>
              ) : (
                canEditTechInModal && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-semibold mb-1">
                        Số lượng
                      </label>
                      <input
                        type="number"
                        min={1}
                        required
                        value={editQty}
                        onChange={(e) => setEditQty(e.target.value)}
                        className="w-full h-9 border border-[#D0D5DD] rounded-lg px-2.5"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">
                        Thời gian xử lý (giờ)
                      </label>
                      <input
                        type="number"
                        step="any"
                        min={0.1}
                        required
                        value={editHours}
                        onChange={(e) => setEditHours(e.target.value)}
                        className="w-full h-9 border border-[#D0D5DD] rounded-lg px-2.5"
                      />
                    </div>
                  </div>
                )
              )}

              <div>
                <label className="block font-semibold mb-1">Ghi chú</label>
                <input
                  type="text"
                  value={editNote}
                  onChange={(e) => setEditNote(e.target.value)}
                  className="w-full h-9 border border-[#D0D5DD] rounded-lg px-2.5"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingEntry(null)}
                  className="h-9 px-3.5 rounded-lg border border-[#D0D5DD] font-semibold"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="h-9 px-4 rounded-lg bg-[#4F46E5] text-white font-semibold"
                >
                  Lưu thay đổi
                </button>
              </div>
            </form>
          </div>
        </div>
        );
      })()}

      {/* ===================================================================== */}
      {/* MODAL 3: LẬP PHIẾU TỔNG HỢP TRÌNH DUYỆT                               */}
      {/* ===================================================================== */}
      {createSheetModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white rounded-2xl border border-[#EAECF0] shadow-2xl w-full max-w-lg p-5 space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-[#EAECF0] pb-2.5">
              <h3 className="text-sm font-bold text-[#101828] min-w-0 flex-1">
                Lập Phiếu Tổng hợp Bổ sung Lương khoán
              </h3>
              <button
                type="button"
                onClick={() => setCreateSheetModalOpen(false)}
                title="Đóng"
                aria-label="Đóng hộp thoại lập phiếu tổng hợp"
                className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 sm:h-8 sm:w-8 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-500 hover:text-slate-700 inline-flex items-center justify-center shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void runOnce(() => handleCreateClaimSheet(e));
              }}
              className="space-y-3 text-xs"
            >
              <div>
                <label className="block font-semibold mb-1">Tiêu đề phiếu</label>
                <input
                  type="text"
                  required
                  value={sheetTitle}
                  onChange={(e) => setSheetTitle(e.target.value)}
                  className="w-full h-9 border border-[#D0D5DD] rounded-lg px-3"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">
                  Người lập biểu (Phân xưởng)
                </label>
                <input
                  type="text"
                  required
                  value={sheetPreparedBy}
                  onChange={(e) => setSheetPreparedBy(e.target.value)}
                  className="w-full h-9 border border-[#D0D5DD] rounded-lg px-3"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">
                  Ghi chú đính kèm (Tùy chọn)
                </label>
                <input
                  type="text"
                  value={sheetNotes}
                  onChange={(e) => setSheetNotes(e.target.value)}
                  placeholder="VD: Bàn giao phôi hồi liệu đợt 1 + 2..."
                  className="w-full h-9 border border-[#D0D5DD] rounded-lg px-3"
                />
              </div>
              <div className="p-3 rounded-lg bg-[#F9FAFB] border border-[#EAECF0] text-[#475467]">
                Số dòng đã KCS xác nhận đưa vào phiếu:{' '}
                <strong>{selectedEntryIds.length} dòng</strong>.
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCreateSheetModalOpen(false)}
                  className="h-9 px-3.5 rounded-lg border border-[#D0D5DD] font-semibold"
                >
                  Đóng
                </button>
                <button
                  type="submit"
                  disabled={actionBusy}
                  className="h-9 px-4 rounded-lg bg-[#4F46E5] text-white font-semibold disabled:opacity-60"
                >
                  Tạo Phiếu Tổng hợp
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL 4: BẢN IN A4 CHUẨN MẪU HÌNH 1 & HÌNH 2 (CÓ Ô KÝ PX LIỆU)         */}
      {/* ===================================================================== */}
      {printPreviewOpen && activeSheet && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 flex items-start justify-center p-4 overflow-y-auto print:bg-white print:p-0"
          role="dialog"
          aria-modal="true"
        >
          <div className="vico-print-paper vico-keep-surface bg-white w-full max-w-5xl rounded-xl shadow-2xl p-4 sm:p-8 space-y-6 sm:space-y-8 text-black print:shadow-none print:rounded-none print:p-2">
            {/* Thanh điều khiển ẩn khi in */}
            <div className="vico-no-print flex items-start justify-between gap-3 border-b pb-3 print:hidden">
              <div className="min-w-0 flex-1 flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-[#475467]">
                  Bản in chuẩn A4 — Mang theo khi bàn giao phôi thực tế để{' '}
                  <strong>Nơi bàn giao (PX Liệu)</strong> ký nhận trực tiếp.
                </div>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="h-9 px-4 rounded-lg bg-[#4F46E5] text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>In ngay (A4)</span>
                </button>
              </div>
              <button
                type="button"
                onClick={() => setPrintPreviewOpen(false)}
                title="Đóng"
                aria-label="Đóng bản in"
                className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 sm:h-8 sm:w-8 rounded-lg border border-[#D0D5DD] bg-white hover:bg-slate-100 text-slate-500 hover:text-slate-700 inline-flex items-center justify-center shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* PHẦN 1: MẪU HÌNH 1 — BẢNG KÊ HÀNG HỦY */}
            {activeSheet.entries.some((e) => e.item_type === 'SCRAP') && (
              <div className="space-y-3">
                <div className="text-center space-y-1">
                  <div className="text-sm font-bold uppercase">
                    CÔNG TY TNHH THẮNG LỢI (VICO) — {activeSheet.workshop_unit.name}
                  </div>
                  <h2 className="text-lg font-bold uppercase">
                    BẢNG THỐNG KÊ SẢN PHẨM HỦY BỔ SUNG LƯƠNG KHOÁN &amp; BÀN GIAO
                  </h2>
                  <div className="text-xs">
                    Mã phiếu: <strong>{activeSheet.code}</strong> · Kỳ:{' '}
                    {formatDateVn(activeSheet.period_start)} –{' '}
                    {formatDateVn(activeSheet.period_end)}
                  </div>
                </div>

                <div className="overflow-x-auto print:overflow-visible">
                <table className="w-full border-collapse border border-black text-[12px]">
                  <thead>
                    <tr className="font-bold text-center bg-slate-100">
                      <th className="border border-black py-1.5 px-2">STT</th>
                      <th className="border border-black py-1.5 px-2">
                        Tên sản phẩm
                      </th>
                      <th className="border border-black py-1.5 px-2">
                        Mã sản phẩm
                      </th>
                      <th className="border border-black py-1.5 px-2">
                        Mác thép
                      </th>
                      <th className="border border-black py-1.5 px-2">
                        Nguyên nhân hủy
                      </th>
                      <th className="border border-black py-1.5 px-2">
                        Khối lượng
                      </th>
                      <th className="border border-black py-1.5 px-2">
                        % Công đoạn
                      </th>
                      <th className="border border-black py-1.5 px-2">
                        Nơi bàn giao
                      </th>
                      <th className="border border-black py-1.5 px-2">
                        Đơn giá
                      </th>
                      <th className="border border-black py-1.5 px-2">
                        Thành tiền
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeSheet.entries
                      .filter((e) => e.item_type === 'SCRAP')
                      .map((ent, idx) => (
                        <tr key={ent.id}>
                          <td className="border border-black py-1.5 px-2 text-center">
                            {idx + 1}
                          </td>
                          <td className="border border-black py-1.5 px-2">
                            {ent.product.name}
                          </td>
                          <td className="border border-black py-1.5 px-2 text-center font-mono">
                            {ent.piece_serial_code}
                          </td>
                          <td className="border border-black py-1.5 px-2 text-center">
                            {ent.product.steel_grade}
                          </td>
                          <td className="border border-black py-1.5 px-2">
                            {ent.cause_text}
                          </td>
                          <td className="border border-black py-1.5 px-2 text-right tabular-nums">
                            {ent.weight_kg}
                          </td>
                          <td className="border border-black py-1.5 px-2 text-center tabular-nums">
                            {ent.stage_completion_pct}%
                          </td>
                          <td className="border border-black py-1.5 px-2 text-center">
                            {ent.handover_destination}
                          </td>
                          <td className="border border-black py-1.5 px-2 text-right tabular-nums">
                            {formatVnd(ent.unit_price_vnd)}
                          </td>
                          <td className="border border-black py-1.5 px-2 text-right tabular-nums">
                            {formatVnd(ent.amount_vnd)}
                          </td>
                        </tr>
                      ))}
                    <tr className="font-bold">
                      <td
                        colSpan={5}
                        className="border border-black py-1.5 px-2 text-center"
                      >
                        Tổng:
                      </td>
                      <td className="border border-black py-1.5 px-2 text-right tabular-nums">
                        {activeSheet.summary.scrap_total_weight_kg.toLocaleString(
                          'en-US',
                        )}
                      </td>
                      <td className="border border-black py-1.5 px-2" />
                      <td className="border border-black py-1.5 px-2" />
                      <td className="border border-black py-1.5 px-2" />
                      <td className="border border-black py-1.5 px-2 text-right tabular-nums">
                        {formatVnd(activeSheet.summary.scrap_total_amount_vnd)}
                      </td>
                    </tr>
                  </tbody>
                </table>
                </div>

                {/* 4 Chân chữ ký giống hệt Hình 1 */}
                <div className="grid grid-cols-2 sm:grid-cols-4 print:grid-cols-4 gap-4 text-center text-xs pt-3 pb-10">
                  <div>
                    <div className="font-bold">{activeSheet.workshop_unit.name}</div>
                    <div className="mt-10 font-semibold">
                      {activeSheet.prepared_by}
                    </div>
                  </div>
                  <div>
                    <div className="font-bold">Người Kiểm tra</div>
                    <div className="mt-10 font-semibold">
                      {activeSheet.kscl_verified_by || ''}
                    </div>
                    {activeSheet.kscl_verified_at && (
                      <div className="text-[10px] italic">
                        (Đã thẩm tra điện tử{' '}
                        {formatDateVn(activeSheet.kscl_verified_at)})
                      </div>
                    )}
                  </div>
                  <div>
                    <div className="font-bold">Phân xưởng Liệu / Nơi nhận</div>
                    <div className="mt-10 text-[11px] italic text-slate-500">
                      (Ký &amp; ghi rõ họ tên khi nhận phôi)
                    </div>
                  </div>
                  <div>
                    <div className="font-bold">Phê Duyệt</div>
                    <div className="mt-10 font-semibold">
                      {activeSheet.approved_by || ''}
                    </div>
                    {activeSheet.approved_at && (
                      <div className="text-[10px] italic">
                        (Đã phê duyệt điện tử{' '}
                        {formatDateVn(activeSheet.approved_at)})
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* PHẦN 2: MẪU HÌNH 2 — TỔNG HỢP HÀNG LỖI XỬ LÝ */}
            {activeSheet.entries.some((e) => e.item_type === 'REWORK') && (
              <div className="space-y-3 pt-4 border-t border-dashed border-slate-300">
                <div className="text-center space-y-1">
                  <h2 className="text-lg font-bold uppercase">
                    TỔNG HỢP HÀNG LỖI CHẤT LƯỢNG PHẢI XỬ LÝ —{' '}
                    {activeSheet.workshop_unit.name}
                  </h2>
                  <div className="text-xs">
                    Mã phiếu: <strong>{activeSheet.code}</strong> · Chốt Số lượng &amp; Giờ công phát sinh chuyển P. Kế toán - Tiền lương
                  </div>
                </div>

                <div className="overflow-x-auto print:overflow-visible">
                <table className="w-full border-collapse border border-black text-[12px]">
                  <thead>
                    <tr className="font-bold text-center bg-slate-100">
                      <th className="border border-black py-1.5 px-2">
                        Ngày tháng
                      </th>
                      <th className="border border-black py-1.5 px-2">
                        Tên sản phẩm
                      </th>
                      <th className="border border-black py-1.5 px-2">
                        Khách hàng
                      </th>
                      <th className="border border-black py-1.5 px-2">
                        Mác thép
                      </th>
                      <th className="border border-black py-1.5 px-2">
                        Số lượng
                      </th>
                      <th className="border border-black py-1.5 px-2">
                        Thời gian xử lý
                      </th>
                      <th className="border border-black py-1.5 px-2">
                        Nguyên nhân
                      </th>
                      <th className="border border-black py-1.5 px-2">
                        Nơi bàn giao
                      </th>
                      <th className="border border-black py-1.5 px-2">KCS</th>
                      <th className="border border-black py-1.5 px-2">PX</th>
                      <th className="border border-black py-1.5 px-2">
                        Ghi chú
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeSheet.entries
                      .filter((e) => e.item_type === 'REWORK')
                      .map((ent) => (
                        <tr key={ent.id}>
                          <td className="border border-black py-1.5 px-2 text-center">
                            {formatDateVn(ent.entry_date)}
                          </td>
                          <td className="border border-black py-1.5 px-2">
                            {ent.product.name}
                          </td>
                          <td className="border border-black py-1.5 px-2">
                            {ent.product.customer?.name || ''}
                          </td>
                          <td className="border border-black py-1.5 px-2 text-center">
                            {ent.product.steel_grade}
                          </td>
                          <td className="border border-black py-1.5 px-2 text-center font-semibold tabular-nums">
                            {ent.quantity}
                          </td>
                          <td className="border border-black py-1.5 px-2 text-right font-semibold tabular-nums">
                            {ent.rework_hours}h
                          </td>
                          <td className="border border-black py-1.5 px-2">
                            {ent.cause_text}
                          </td>
                          <td className="border border-black py-1.5 px-2 text-center">
                            {ent.handover_destination}
                          </td>
                          <td className="border border-black py-1.5 px-2 text-center">
                            {ent.kcs_verified_by || 'Đã XN'}
                          </td>
                          <td className="border border-black py-1.5 px-2 text-center">
                            {ent.workshop_preparer_name || ''}
                          </td>
                          <td className="border border-black py-1.5 px-2">
                            {ent.note || ''}
                          </td>
                        </tr>
                      ))}
                    <tr className="font-bold">
                      <td
                        colSpan={4}
                        className="border border-black py-1.5 px-2 text-center"
                      >
                        Tổng cộng:
                      </td>
                      <td className="border border-black py-1.5 px-2 text-center tabular-nums">
                        {activeSheet.summary.rework_total_qty}
                      </td>
                      <td className="border border-black py-1.5 px-2 text-right tabular-nums">
                        {activeSheet.summary.rework_total_hours} giờ
                      </td>
                      <td colSpan={5} className="border border-black py-1.5 px-2" />
                    </tr>
                  </tbody>
                </table>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 print:grid-cols-3 gap-4 text-center text-xs pt-3 pb-8">
                  <div>
                    <div className="font-bold">{activeSheet.workshop_unit.name}</div>
                    <div className="mt-10 font-semibold">
                      {activeSheet.prepared_by}
                    </div>
                  </div>
                  <div>
                    <div className="font-bold">Người Kiểm tra (P.KSCL)</div>
                    <div className="mt-10 font-semibold">
                      {activeSheet.kscl_verified_by || ''}
                    </div>
                  </div>
                  <div>
                    <div className="font-bold">Phê Duyệt (GĐKT)</div>
                    <div className="mt-10 font-semibold">
                      {activeSheet.approved_by || ''}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      <ConfirmReasonModal
        open={confirmAction !== null}
        title={
          confirmAction?.kind === 'delete_entry'
            ? 'Xác nhận xóa dòng kê khai'
            : confirmAction?.kind === 'unlock_kcs'
              ? 'Mở khóa xác nhận KCS?'
              : confirmAction?.kind === 'delete_sheet'
                ? `Hủy phiếu ${confirmAction.sheet.code}?`
                : confirmAction?.kind === 'return_sheet'
                  ? `Trả lại phiếu ${confirmAction.sheet.code}`
                  : confirmAction?.kind === 'batch_return'
                    ? `Trả lại ${confirmAction.sheetIds.length} phiếu đã chọn`
                    : ''
        }
        description={
          confirmAction?.kind === 'delete_entry'
            ? `Xóa dòng kê khai "${confirmAction.label}" khỏi sổ?`
            : confirmAction?.kind === 'unlock_kcs'
              ? `Mở khóa xác nhận KCS cho "${confirmAction.label}" để phân xưởng điều chỉnh và KCS xác nhận lại.`
              : confirmAction?.kind === 'delete_sheet'
                ? 'Các dòng kê khai bên trong sẽ quay về Sổ hằng ngày, không bị mất dữ liệu.'
                : confirmAction?.kind === 'return_sheet'
                  ? 'Vui lòng nhập lý do trả lại để phân xưởng / KSCL rà soát.'
                  : confirmAction?.kind === 'batch_return'
                    ? `Vui lòng nhập lý do trả lại cho ${confirmAction.sheetIds.length} phiếu đã chọn.`
                    : undefined
        }
        confirmLabel={
          confirmAction?.kind === 'delete_entry'
            ? 'Xóa dòng'
            : confirmAction?.kind === 'unlock_kcs'
              ? 'Mở khóa KCS'
              : confirmAction?.kind === 'delete_sheet'
                ? 'Hủy phiếu nháp'
                : 'Xác nhận trả lại'
        }
        variant={
          confirmAction?.kind === 'unlock_kcs' ? 'warning' : 'destructive'
        }
        reasonRequired={
          confirmAction?.kind === 'return_sheet' ||
          confirmAction?.kind === 'batch_return'
        }
        minReasonLength={5}
        reasonPlaceholder="Nhập lý do chi tiết (tối thiểu 5 ký tự)..."
        loading={confirmLoading}
        onConfirm={handleConfirmModalSubmit}
        onCancel={() => {
          if (!confirmLoading) setConfirmAction(null);
        }}
      />
    </div>
  );
};
