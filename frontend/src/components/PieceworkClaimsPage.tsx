import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  Coins,
  Download,
  Eye,
  FileCheck2,
  FileText,
  Hammer,
  Layers,
  Lock,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldCheck,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import { apiFetch, apiFetchBlob } from '../api';
import {
  AuthSession,
  BM0403PieceworkSuggestionItem,
  DefectTypeItem,
  PieceworkClaimSheetItem,
  PieceworkEntryItem,
  PieceworkItemType,
  ProductFamilyItem,
  ProductItem,
  WorkshopBrief,
} from '../types';
import { QuickDatePresetBar } from './QuickDatePresetBar';

interface PieceworkClaimsPageProps {
  session: AuthSession;
  embedded?: boolean;
  fixedTab?: MainTab;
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

function formatDateVn(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = iso.slice(0, 10).split('-');
  if (d.length !== 3) return iso;
  return `${d[2]}/${d[1]}/${d[0]}`;
}

function formatDateTimeVn(iso: string | null | undefined): string {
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
  onNavigateToSheet,
  externalFocusSheetId,
  onClearExternalFocusSheet,
  onSheetsChanged,
}) => {
  const perms = session.permissions;
  const canCreateEdit = Boolean(perms['piecework.create_edit_own']);
  const canVerifyKscl = Boolean(perms['piecework.verify_kscl']);
  const canApproveDirector = Boolean(perms['piecework.approve_tech_director']);
  const isWorkshopRole = session.user.role_code === 'PHAN_XUONG';

  const defaultMonth = useMemo(() => getMonthRange(), []);
  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);

  const [mainTab, setMainTab] = useState<MainTab>(fixedTab || 'scrap_ledger');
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
  const [loading, setLoading] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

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

  // Modal gom Phiếu tổng hợp kỳ
  const [createSheetModalOpen, setCreateSheetModalOpen] = useState<boolean>(false);
  const [sheetTitle, setSheetTitle] = useState<string>('');
  const [sheetPreparedBy, setSheetPreparedBy] = useState<string>(session.user.full_name);
  const [sheetNotes, setSheetNotes] = useState<string>('');

  // Duyệt / Trả lại trên Phiếu tổng hợp
  const [decisionActorName, setDecisionActorName] = useState<string>(
    session.user.full_name,
  );
  const [decisionNote, setDecisionNote] = useState<string>('');
  const [printPreviewOpen, setPrintPreviewOpen] = useState<boolean>(false);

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
      setDecisionActorName(session.user.full_name);
      if (isWorkshopRole && session.user.workshop_unit_id) {
        setSelectedWorkshopId(session.user.workshop_unit_id);
      } else {
        setSelectedWorkshopId(null);
      }
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  const loadWorkspaceData = async () => {
    if (!isEligibleUserWorkshop) return;
    setLoading(true);
    setErrorMsg(null);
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
      if (targetWs) {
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
      setErrorMsg((err as Error).message);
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
    }
  }, [fixedTab]);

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
      setErrorMsg('Vui lòng chọn Phân xưởng và Sản phẩm.');
      return;
    }
    setSavingEntry(true);
    setErrorMsg(null);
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
      setSuccessMsg('Đã lưu vào Sổ kê khai công phát sinh.');
      await loadWorkspaceData();
    } catch (err) {
      setErrorMsg((err as Error).message);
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
    setErrorMsg(null);
    try {
      const body: Record<string, unknown> = {
        note: editNote.trim() || null,
      };
      if (editingEntry.item_type === 'SCRAP') {
        body.unit_price_vnd = editUnitPrice.trim() ? Number(editUnitPrice) : null;
      }
      if (!editingEntry.kcs_verified) {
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

      await apiFetch<PieceworkEntryItem>(
        `/api/piecework/entries/${editingEntry.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify(body),
        },
      );
      setEditingEntry(null);
      setSuccessMsg('Đã cập nhật dòng kê khai.');
      await loadWorkspaceData();
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  const handleDeleteEntry = async (entryId: number) => {
    if (!window.confirm('Xóa dòng kê khai này khỏi sổ?')) return;
    setErrorMsg(null);
    try {
      await apiFetch<void>(`/api/piecework/entries/${entryId}`, {
        method: 'DELETE',
      });
      setSelectedEntryIds((prev) => prev.filter((id) => id !== entryId));
      await loadWorkspaceData();
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  const handleKcsVerify = async (targetIds: number[], verified: boolean) => {
    if (targetIds.length === 0) return;
    setErrorMsg(null);
    try {
      await apiFetch<PieceworkEntryItem[]>('/api/piecework/entries/kcs-verify', {
        method: 'POST',
        body: JSON.stringify({
          entry_ids: targetIds,
          verified,
          verifier_name: session.user.full_name,
        }),
      });
      setSelectedEntryIds([]);
      setSuccessMsg(
        verified
          ? `KCS đã xác nhận ${targetIds.length} dòng hiện trường.`
          : 'Đã mở khóa xác nhận KCS để phân xưởng điều chỉnh.',
      );
      await loadWorkspaceData();
    } catch (err) {
      setErrorMsg((err as Error).message);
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
      setErrorMsg(
        'Chưa có dòng nào đã được KCS xác nhận để lập Phiếu tổng hợp. Hãy chờ KCS xác nhận trước.',
      );
      return;
    }
    const wsSet = new Set(pool.map((e) => e.workshop_unit_id));
    if (wsSet.size > 1) {
      setErrorMsg('Vui lòng lọc theo 1 phân xưởng trước khi gom Phiếu tổng hợp.');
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
      setErrorMsg('Không có dòng hợp lệ được chọn.');
      return;
    }
    setErrorMsg(null);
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
      setSuccessMsg(`Đã tạo phiếu tổng hợp ${created.code}.`);
      await loadWorkspaceData();
      if (onSheetsChanged) onSheetsChanged();
      if (onNavigateToSheet) onNavigateToSheet(created.id);
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  const handleSubmitSheetToKscl = async (sheet: PieceworkClaimSheetItem) => {
    setErrorMsg(null);
    try {
      await apiFetch<PieceworkClaimSheetItem>(
        `/api/piecework/sheets/${sheet.id}/submit`,
        {
          method: 'POST',
          body: JSON.stringify({
            actor_name: decisionActorName.trim() || sheet.prepared_by,
          }),
        },
      );
      setSuccessMsg(`Đã gửi phiếu ${sheet.code} sang Phòng KSCL thẩm tra.`);
      await loadWorkspaceData();
      if (onSheetsChanged) onSheetsChanged();
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  const handleKsclSheetDecision = async (
    sheet: PieceworkClaimSheetItem,
    decision: 'approve' | 'return',
  ) => {
    setErrorMsg(null);
    try {
      await apiFetch<PieceworkClaimSheetItem>(
        `/api/piecework/sheets/${sheet.id}/kscl-review?decision=${decision}`,
        {
          method: 'POST',
          body: JSON.stringify({
            actor_name: decisionActorName.trim() || session.user.full_name,
            note: decisionNote.trim() || null,
          }),
        },
      );
      setDecisionNote('');
      setSuccessMsg(
        decision === 'approve'
          ? `Phòng KSCL đã thẩm tra phiếu ${sheet.code} và trình GĐKT phê duyệt.`
          : `Đã trả lại phiếu ${sheet.code} cho phân xưởng điều chỉnh.`,
      );
      await loadWorkspaceData();
      if (onSheetsChanged) onSheetsChanged();
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  const handleDirectorSheetDecision = async (
    sheet: PieceworkClaimSheetItem,
    decision: 'approve' | 'return',
  ) => {
    setErrorMsg(null);
    try {
      await apiFetch<PieceworkClaimSheetItem>(
        `/api/piecework/sheets/${sheet.id}/director-decision?decision=${decision}`,
        {
          method: 'POST',
          body: JSON.stringify({
            actor_name: decisionActorName.trim() || session.user.full_name,
            note: decisionNote.trim() || null,
          }),
        },
      );
      setDecisionNote('');
      setSuccessMsg(
        decision === 'approve'
          ? `GĐKT đã phê duyệt chính thức phiếu ${sheet.code}.`
          : `GĐKT đã trả lại phiếu ${sheet.code} để rà soát.`,
      );
      await loadWorkspaceData();
      if (onSheetsChanged) onSheetsChanged();
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  const handleDeleteDraftSheet = async (sheet: PieceworkClaimSheetItem) => {
    if (
      !window.confirm(
        `Hủy phiếu ${sheet.code}? (Các dòng kê khai bên trong sẽ quay về Sổ hằng ngày, không bị mất).`,
      )
    ) {
      return;
    }
    setErrorMsg(null);
    try {
      await apiFetch<void>(`/api/piecework/sheets/${sheet.id}`, {
        method: 'DELETE',
      });
      if (activeSheetId === sheet.id) {
        setSheetDetailModalOpen(false);
      }
      setSuccessMsg(`Đã hủy phiếu ${sheet.code}.`);
      await loadWorkspaceData();
      if (onSheetsChanged) onSheetsChanged();
    } catch (err) {
      setErrorMsg((err as Error).message);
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
      setErrorMsg((err as Error).message);
    }
  };

  const handleInlineUnitPriceBlur = async (
    ent: PieceworkEntryItem,
    rawVal: string,
  ) => {
    const trimmed = rawVal.trim();
    const nextPrice = trimmed === '' ? null : Number(trimmed);
    if (nextPrice !== null && (Number.isNaN(nextPrice) || nextPrice < 0)) return;
    if (nextPrice === ent.unit_price_vnd) return;
    try {
      await apiFetch<PieceworkEntryItem>(`/api/piecework/entries/${ent.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ unit_price_vnd: nextPrice }),
      });
      await loadWorkspaceData();
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  const toggleSelectEntry = (id: number) => {
    setSelectedEntryIds((prev) =>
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
      <div className="flex flex-wrap items-end gap-2.5">
        {!isWorkshopRole && (
          <div>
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
              className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs font-semibold bg-white text-slate-900"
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

        <div>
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
            className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs font-medium bg-white text-slate-900 min-w-[165px]"
          >
            <option value="">Tất cả họ sản phẩm</option>
            {productFamilies.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </div>

        <div>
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
            className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs font-medium bg-white text-slate-900 min-w-[200px] max-w-[240px]"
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

        <div>
          <label className="block text-[11px] font-semibold text-slate-600 mb-1">
            Từ ngày
          </label>
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white text-slate-900"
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
            className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white text-slate-900"
          />
        </div>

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
              placeholder="Mã SP, tên SP, số phôi, nguyên nhân..."
              className="border border-slate-300 rounded-lg pl-8 pr-3 py-1.5 text-xs w-52 bg-white text-slate-900"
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
              className="h-9 px-3.5 rounded-lg bg-white border border-[#D0D5DD] text-[13px] font-medium text-[#344054] hover:bg-[#F9FAFB] inline-flex items-center gap-1.5 transition"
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
                className="h-9 px-4 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white text-[13px] font-semibold inline-flex items-center gap-1.5 shadow-2xs transition"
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
              className={`pb-2.5 -mb-px text-[13.5px] inline-flex items-center gap-2 whitespace-nowrap transition-colors ${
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
              className={`pb-2.5 -mb-px text-[13.5px] inline-flex items-center gap-2 whitespace-nowrap transition-colors ${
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
              className={`pb-2.5 -mb-px text-[13.5px] inline-flex items-center gap-2 whitespace-nowrap transition-colors ${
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

      {/* Thông báo lỗi / thành công */}
      {errorMsg && (
        <div className="p-3 rounded-xl bg-[#FEF3F2] border border-[#FECDCA] text-[#B42318] text-xs font-medium flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            {errorMsg}
          </span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="p-1 hover:bg-rose-100 rounded"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
      {successMsg && (
        <div className="p-3 rounded-xl bg-[#ECFDF3] border border-[#ABEFC6] text-[#027A48] text-xs font-medium flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {successMsg}
          </span>
          <button
            type="button"
            onClick={() => setSuccessMsg(null)}
            className="p-1 hover:bg-emerald-100 rounded"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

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
                <div className="text-xs font-bold text-[#92400E] flex items-center gap-1.5">
                  <FileText className="w-3.5 h-3.5 text-[#D97706]" />
                  <span>
                    Có {scrapSuggestions.length} mục Hàng Hủy từ Báo cáo Ca (BM.KTCN.04.03) chờ kê khai bù công đoạn
                  </span>
                </div>
                <span className="text-[11px] text-[#B45309]">
                  Bấm &ldquo;Kê khai hủy&rdquo; để kế thừa tự động
                </span>
              </div>

              <div className="space-y-1.5">
                {scrapSuggestions.map((sug) => (
                  <div
                    key={`${sug.source_defect_row_id}-SCRAP`}
                    className="bg-white border border-[#EAECF0] rounded-lg px-3 py-1.5 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0 truncate">
                      <span className="px-1.5 py-0.5 rounded text-[11px] font-bold bg-[#FEF3F2] text-[#B42318] shrink-0">
                        Hủy: {sug.remaining_qty} phôi
                      </span>
                      <span className="font-bold text-slate-900 shrink-0">
                        {sug.product.name}
                      </span>
                      <span className="text-slate-500 shrink-0">
                        ({sug.product.steel_grade} · {formatDateVn(sug.report_date)} ·{' '}
                        {sug.workshop_unit.name})
                      </span>
                      <span className="text-slate-600 truncate">
                        — Nguyên nhân: {sug.suggested_cause_text || '—'}
                      </span>
                    </div>

                    {canCreateEdit && (
                      <button
                        type="button"
                        onClick={() => openModalFromSuggestion(sug)}
                        className="shrink-0 h-7 px-2.5 rounded-md bg-[#4F46E5] hover:bg-[#4338CA] text-white text-[11.5px] font-semibold inline-flex items-center gap-1"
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
                    <th className="py-2 px-2.5 font-bold text-right whitespace-nowrap sticky right-0 bg-slate-100">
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
                            <td className="py-1.5 px-2.5 font-semibold text-slate-800 whitespace-nowrap">
                              {ent.workshop_unit.name}
                            </td>
                          )}
                          <td
                            className="py-1.5 px-2.5 whitespace-nowrap max-w-[200px] truncate"
                            title={`${ent.product.name}${famName ? ` · Họ SP: ${famName}` : ''}`}
                          >
                            <span className="font-bold text-slate-900">
                              {ent.product.name}
                            </span>
                            {ent.claim_sheet_code && (
                              <span className="ml-1 text-[11px] font-semibold text-[#4F46E5]">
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
                          <td className="py-1.5 px-2.5 text-slate-700 whitespace-nowrap">
                            {ent.product.steel_grade}
                          </td>
                          <td
                            className="py-1.5 px-2.5 text-rose-800 font-medium max-w-[180px] truncate whitespace-nowrap"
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
                          <td className="py-1.5 px-2.5 text-slate-700 whitespace-nowrap">
                            {ent.handover_destination || '—'}
                          </td>
                          <td className="py-1.5 px-2.5 text-right tabular-nums whitespace-nowrap">
                            {canCreateEdit && !lockedBySheet ? (
                              <input
                                key={`${ent.id}-${ent.unit_price_vnd ?? 'empty'}`}
                                type="number"
                                min={0}
                                step="any"
                                defaultValue={ent.unit_price_vnd ?? ''}
                                placeholder="Giá..."
                                onBlur={(ev) =>
                                  handleInlineUnitPriceBlur(ent, ev.target.value)
                                }
                                className="w-20 h-6 px-1.5 text-right border border-slate-300 rounded text-xs tabular-nums bg-white focus:border-[#4F46E5]"
                              />
                            ) : (
                              formatVnd(ent.unit_price_vnd)
                            )}
                          </td>
                          <td className="py-1.5 px-2.5 text-right tabular-nums font-extrabold text-slate-900 whitespace-nowrap">
                            {formatVnd(ent.amount_vnd)}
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
                                className="px-2 py-0.5 rounded bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-semibold"
                              >
                                Xác nhận
                              </button>
                            ) : (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 font-medium">
                                Chờ KCS
                              </span>
                            )}
                          </td>
                          <td className="py-1.5 px-2.5 text-right whitespace-nowrap sticky right-0 bg-white/95">
                            <div className="inline-flex items-center gap-1">
                              {canVerifyKscl &&
                                ent.kcs_verified &&
                                !lockedBySheet && (
                                  <button
                                    type="button"
                                    title="Mở khóa xác nhận KCS"
                                    onClick={() =>
                                      handleKcsVerify([ent.id], false)
                                    }
                                    className="px-1.5 py-0.5 rounded bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 font-semibold inline-flex items-center gap-1"
                                  >
                                    <Unlock className="w-3 h-3 text-amber-700" />
                                    <span>Mở khóa</span>
                                  </button>
                                )}
                              {canCreateEdit && !lockedBySheet && (
                                <button
                                  type="button"
                                  title="Chỉnh sửa dòng"
                                  onClick={() => openEditEntry(ent)}
                                  className="px-1.5 py-0.5 rounded bg-orange-50 hover:bg-orange-100 text-orange-800 border border-orange-200 font-semibold inline-flex items-center gap-1"
                                >
                                  <Pencil className="w-3 h-3 text-orange-600" />
                                  <span>Sửa</span>
                                </button>
                              )}
                              {canCreateEdit &&
                                !ent.kcs_verified &&
                                ent.claim_sheet_id === null && (
                                  <button
                                    type="button"
                                    title="Xóa dòng"
                                    onClick={() => handleDeleteEntry(ent.id)}
                                    className="px-1.5 py-0.5 rounded bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-semibold inline-flex items-center gap-1"
                                  >
                                    <Trash2 className="w-3 h-3 text-rose-600" />
                                    <span>Xóa</span>
                                  </button>
                                )}
                            </div>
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
                <div className="text-xs font-bold text-[#92400E] flex items-center gap-1.5">
                  <FileText className="w-3.5 h-3.5 text-[#D97706]" />
                  <span>
                    Có {reworkSuggestions.length} mục Hàng Lỗi xử lý từ Báo cáo Ca (BM.KTCN.04.03) chờ kê khai giờ công
                  </span>
                </div>
                <span className="text-[11px] text-[#B45309]">
                  Bấm &ldquo;Kê khai giờ công&rdquo; để kế thừa tự động
                </span>
              </div>

              <div className="space-y-1.5">
                {reworkSuggestions.map((sug) => (
                  <div
                    key={`${sug.source_defect_row_id}-REWORK`}
                    className="bg-white border border-[#EAECF0] rounded-lg px-3 py-1.5 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0 truncate">
                      <span className="px-1.5 py-0.5 rounded text-[11px] font-bold bg-[#FFFAEB] text-[#B54708] shrink-0">
                        Xử lý: {sug.remaining_qty} cái
                      </span>
                      <span className="font-bold text-slate-900 shrink-0">
                        {sug.product.name}
                      </span>
                      <span className="text-slate-500 shrink-0">
                        ({sug.product.steel_grade} · {formatDateVn(sug.report_date)} ·{' '}
                        {sug.workshop_unit.name})
                      </span>
                      <span className="text-slate-600 truncate">
                        — Nguyên nhân: {sug.suggested_cause_text || '—'}
                      </span>
                    </div>

                    {canCreateEdit && (
                      <button
                        type="button"
                        onClick={() => openModalFromSuggestion(sug)}
                        className="shrink-0 h-7 px-2.5 rounded-md bg-[#4F46E5] hover:bg-[#4338CA] text-white text-[11.5px] font-semibold inline-flex items-center gap-1"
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
                    <th className="py-2 px-2.5 font-bold text-right whitespace-nowrap sticky right-0 bg-slate-100">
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
                            <td className="py-1.5 px-2.5 font-semibold text-slate-800 whitespace-nowrap">
                              {ent.workshop_unit.name}
                            </td>
                          )}
                          <td
                            className="py-1.5 px-2.5 whitespace-nowrap max-w-[200px] truncate"
                            title={`${ent.product.name}${famName ? ` · Họ SP: ${famName}` : ''}`}
                          >
                            <span className="font-bold text-slate-900">
                              {ent.product.name}
                            </span>
                            {ent.claim_sheet_code && (
                              <span className="ml-1 text-[11px] font-semibold text-[#4F46E5]">
                                [{ent.claim_sheet_code}]
                              </span>
                            )}
                          </td>
                          <td
                            className="py-1.5 px-2.5 text-slate-600 max-w-[130px] truncate whitespace-nowrap"
                            title={ent.product.customer?.name || ''}
                          >
                            {ent.product.customer?.name || '—'}
                          </td>
                          <td className="py-1.5 px-2.5 text-slate-700 whitespace-nowrap">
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
                            className="py-1.5 px-2.5 text-amber-900 font-medium max-w-[180px] truncate whitespace-nowrap"
                            title={ent.cause_text || ''}
                          >
                            {ent.cause_text || '—'}
                          </td>
                          <td className="py-1.5 px-2.5 text-slate-700 whitespace-nowrap">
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
                                className="px-2 py-0.5 rounded bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-semibold"
                              >
                                Xác nhận
                              </button>
                            ) : (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 font-medium">
                                Chờ KCS
                              </span>
                            )}
                          </td>
                          <td className="py-1.5 px-2.5 text-slate-700 whitespace-nowrap">
                            {ent.workshop_preparer_name || '—'}
                          </td>
                          <td
                            className="py-1.5 px-2.5 text-slate-600 max-w-[130px] truncate whitespace-nowrap"
                            title={ent.note || ''}
                          >
                            {ent.note || '—'}
                          </td>
                          <td className="py-1.5 px-2.5 text-right whitespace-nowrap sticky right-0 bg-white/95">
                            <div className="inline-flex items-center gap-1">
                              {canVerifyKscl &&
                                ent.kcs_verified &&
                                !lockedBySheet && (
                                  <button
                                    type="button"
                                    title="Mở khóa xác nhận KCS"
                                    onClick={() =>
                                      handleKcsVerify([ent.id], false)
                                    }
                                    className="px-1.5 py-0.5 rounded bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 font-semibold inline-flex items-center gap-1"
                                  >
                                    <Unlock className="w-3 h-3 text-amber-700" />
                                    <span>Mở khóa</span>
                                  </button>
                                )}
                              {canCreateEdit && !lockedBySheet && (
                                <button
                                  type="button"
                                  title="Chỉnh sửa dòng"
                                  onClick={() => openEditEntry(ent)}
                                  className="px-1.5 py-0.5 rounded bg-orange-50 hover:bg-orange-100 text-orange-800 border border-orange-200 font-semibold inline-flex items-center gap-1"
                                >
                                  <Pencil className="w-3 h-3 text-orange-600" />
                                  <span>Sửa</span>
                                </button>
                              )}
                              {canCreateEdit &&
                                !ent.kcs_verified &&
                                ent.claim_sheet_id === null && (
                                  <button
                                    type="button"
                                    title="Xóa dòng"
                                    onClick={() => handleDeleteEntry(ent.id)}
                                    className="px-1.5 py-0.5 rounded bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-semibold inline-flex items-center gap-1"
                                  >
                                    <Trash2 className="w-3 h-3 text-rose-600" />
                                    <span>Xóa</span>
                                  </button>
                                )}
                            </div>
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

            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-100/90 text-slate-700 border-b border-slate-200 text-left">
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
                    <th className="py-2 px-2.5 font-bold text-right whitespace-nowrap sticky right-0 bg-slate-100">
                      Thao tác
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredSheets.length === 0 ? (
                    <tr>
                      <td
                        colSpan={9}
                        className="py-10 text-center text-slate-400"
                      >
                        Chưa có Phiếu tổng hợp trình duyệt nào phù hợp bộ lọc.
                      </td>
                    </tr>
                  ) : (
                    filteredSheets.map((s) => (
                      <tr
                        key={s.id}
                        onClick={() => {
                          setActiveSheetId(s.id);
                          setSheetDetailModalOpen(true);
                        }}
                        className="cursor-pointer hover:bg-slate-50/80 transition"
                      >
                        <td className="py-1.5 px-2.5 font-mono font-bold text-[#4F46E5] whitespace-nowrap">
                          {s.code}
                        </td>
                        <td
                          className="py-1.5 px-2.5 font-semibold text-slate-900 max-w-[240px] truncate whitespace-nowrap"
                          title={s.title}
                        >
                          {s.title}
                        </td>
                        <td className="py-1.5 px-2.5 font-semibold text-slate-800 whitespace-nowrap">
                          {s.workshop_unit.name}
                        </td>
                        <td className="py-1.5 px-2.5 font-mono text-slate-600 whitespace-nowrap">
                          {formatDateVn(s.period_start)} – {formatDateVn(s.period_end)}
                        </td>
                        <td className="py-1.5 px-2.5 text-slate-700 whitespace-nowrap">
                          {s.prepared_by || '—'}
                        </td>
                        <td className="py-1.5 px-2.5 text-right tabular-nums whitespace-nowrap">
                          {s.summary.scrap_piece_count > 0 ? (
                            <span className="font-semibold text-rose-700">
                              {s.summary.scrap_piece_count} phôi ·{' '}
                              {s.summary.scrap_total_weight_kg} kg ·{' '}
                              <strong>{formatVnd(s.summary.scrap_total_amount_vnd)} đ</strong>
                            </span>
                          ) : (
                            <span className="text-slate-400">0</span>
                          )}
                        </td>
                        <td className="py-1.5 px-2.5 text-right tabular-nums whitespace-nowrap">
                          {s.summary.rework_total_qty > 0 ? (
                            <span className="font-semibold text-amber-700">
                              {s.summary.rework_total_qty} cái ·{' '}
                              <strong>{s.summary.rework_total_hours}h</strong>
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
                          className="py-1.5 px-2.5 text-right whitespace-nowrap sticky right-0 bg-white/95"
                        >
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                setActiveSheetId(s.id);
                                setSheetDetailModalOpen(true);
                              }}
                              className="px-1.5 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold inline-flex items-center gap-1"
                            >
                              <Eye className="w-3 h-3 text-blue-600" />
                              <span>Xem</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => handleDownloadXlsx(s)}
                              title="Xuất file Excel (.xlsx)"
                              className="px-1.5 py-0.5 rounded bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 font-semibold inline-flex items-center gap-1"
                            >
                              <Download className="w-3 h-3 text-emerald-700" />
                              <span>Excel</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                setActiveSheetId(s.id);
                                setPrintPreviewOpen(true);
                              }}
                              title="In phiếu chuẩn A4"
                              className="px-1.5 py-0.5 rounded bg-slate-900 hover:bg-slate-800 text-white font-semibold inline-flex items-center gap-1"
                            >
                              <Printer className="w-3 h-3" />
                              <span>In</span>
                            </button>

                            {canCreateEdit &&
                              (s.status === 'DRAFT' || s.status === 'RETURNED') && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteDraftSheet(s)}
                                  title="Hủy phiếu nháp"
                                  className="px-1.5 py-0.5 rounded bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-semibold inline-flex items-center gap-1"
                                >
                                  <Trash2 className="w-3 h-3 text-rose-600" />
                                  <span>Xóa</span>
                                </button>
                              )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* POPUP MODAL CHI TIẾT & PHÊ DUYỆT PHIẾU TỔNG HỢP (KHI BẤM "XEM")      */}
      {/* ===================================================================== */}
      {sheetDetailModalOpen && activeSheet && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-5xl max-h-[90vh] overflow-y-auto p-5 space-y-4">
            {/* Header Phiếu */}
            <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 border-b border-slate-200 pb-3">
              <div className="space-y-1">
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
                <h2 className="text-base font-bold text-[#101828]">
                  {activeSheet.title}
                </h2>
                <div className="text-[12px] text-[#667085]">
                  Đơn vị: <strong>{activeSheet.workshop_unit.name}</strong> · Kỳ:{' '}
                  {formatDateVn(activeSheet.period_start)} –{' '}
                  {formatDateVn(activeSheet.period_end)} · Người lập:{' '}
                  {activeSheet.prepared_by || '—'}
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => handleDownloadXlsx(activeSheet)}
                  className="h-8 px-3 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5 text-emerald-700" />
                  <span>Xuất Excel (.xlsx)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPrintPreviewOpen(true)}
                  className="h-8 px-3.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Xem Bản in A4</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSheetDetailModalOpen(false)}
                  className="h-8 w-8 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-600 inline-flex items-center justify-center"
                  title="Đóng"
                >
                  <X className="w-4 h-4" />
                </button>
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
                className={`p-2.5 rounded-lg border text-xs ${
                  activeSheet.status === 'RETURNED'
                    ? 'bg-[#FEF3F2] border-[#FECDCA] text-[#B42318]'
                    : 'bg-[#EEF2FF] border-[#C7D2FE] text-[#3730A3]'
                }`}
              >
                <strong>Ý kiến phê duyệt / phản hồi:</strong>{' '}
                {activeSheet.approval_note}
              </div>
            )}

            {canCreateEdit &&
              (activeSheet.status === 'DRAFT' ||
                activeSheet.status === 'RETURNED') && (
                <div className="p-3 rounded-xl bg-[#EEF2FF]/60 border border-[#C7D2FE] flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs text-[#344054]">
                    Kiểm tra kỹ cột <strong>Đơn giá</strong> của các phôi hủy trước khi gửi Phòng KSCL thẩm tra.
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleDeleteDraftSheet(activeSheet)}
                      className="h-8 px-3 rounded-lg bg-white border border-rose-200 text-rose-700 hover:bg-rose-50 text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Hủy phiếu nháp</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSubmitSheetToKscl(activeSheet)}
                      className="h-8 px-4 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>Gửi Phòng KSCL thẩm tra</span>
                    </button>
                  </div>
                </div>
              )}

            {canVerifyKscl && activeSheet.status === 'PENDING_KSCL' && (
              <div className="p-3.5 rounded-xl bg-[#FFFDF5] border border-[#FDE68A] space-y-2.5">
                <div className="text-xs font-bold text-[#92400E]">
                  Bước 1 — Phòng KSCL thẩm tra Phiếu bổ sung lương khoán
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    value={decisionActorName}
                    onChange={(e) => setDecisionActorName(e.target.value)}
                    placeholder="Họ tên người thẩm tra KSCL"
                    className="h-8 px-2.5 rounded-lg border border-slate-300 bg-white text-xs"
                  />
                  <input
                    type="text"
                    value={decisionNote}
                    onChange={(e) => setDecisionNote(e.target.value)}
                    placeholder="Nhận xét thẩm tra / Lý do trả lại (bắt buộc nếu trả lại)"
                    className="sm:col-span-2 h-8 px-2.5 rounded-lg border border-slate-300 bg-white text-xs"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => handleKsclSheetDecision(activeSheet, 'return')}
                    className="h-8 px-3 rounded-lg bg-white border border-rose-300 text-rose-700 hover:bg-rose-50 text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Trả lại Phân xưởng</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleKsclSheetDecision(activeSheet, 'approve')}
                    className="h-8 px-3.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>KSCL Thẩm tra Đạt → Trình GĐKT</span>
                  </button>
                </div>
              </div>
            )}

            {canApproveDirector &&
              activeSheet.status === 'PENDING_TECH_DIRECTOR' && (
                <div className="p-3.5 rounded-xl bg-[#EEF2FF] border border-[#C7D2FE] space-y-2.5">
                  <div className="text-xs font-bold text-[#3730A3]">
                    Bước 2 — Giám đốc Kỹ thuật Phê duyệt cuối Bổ sung Lương khoán
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <input
                      type="text"
                      value={decisionActorName}
                      onChange={(e) => setDecisionActorName(e.target.value)}
                      placeholder="Họ tên người phê duyệt (GĐKT)"
                      className="h-8 px-2.5 rounded-lg border border-slate-300 bg-white text-xs"
                    />
                    <input
                      type="text"
                      value={decisionNote}
                      onChange={(e) => setDecisionNote(e.target.value)}
                      placeholder="Ý kiến chỉ đạo / Lý do trả lại (bắt buộc nếu trả lại)"
                      className="sm:col-span-2 h-8 px-2.5 rounded-lg border border-slate-300 bg-white text-xs"
                    />
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        handleDirectorSheetDecision(activeSheet, 'return')
                      }
                      className="h-8 px-3 rounded-lg bg-white border border-rose-300 text-rose-700 hover:bg-rose-50 text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Trả lại rà soát</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        handleDirectorSheetDecision(activeSheet, 'approve')
                      }
                      className="h-8 px-3.5 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>Phê duyệt Bổ sung Lương khoán</span>
                    </button>
                  </div>
                </div>
              )}

            {/* Bảng chi tiết I: Hàng Hủy (Trình bày gọn 1 dòng) */}
            {activeSheet.entries.some((e) => e.item_type === 'SCRAP') && (
              <div className="space-y-1.5">
                <h3 className="text-xs font-bold text-slate-900">
                  I. Bảng kê Hàng Hủy bù lương khoán công đoạn (
                  {activeSheet.summary.scrap_piece_count} phôi —{' '}
                  {activeSheet.summary.scrap_total_weight_kg} kg —{' '}
                  {formatVnd(activeSheet.summary.scrap_total_amount_vnd)} đ)
                </h3>
                <div className="overflow-x-auto border border-slate-200 rounded-xl">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="bg-slate-100/90 text-slate-700 border-b border-slate-200 text-left">
                        <th className="py-2 px-2.5 text-center font-bold whitespace-nowrap">
                          STT
                        </th>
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
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {activeSheet.entries
                        .filter((e) => e.item_type === 'SCRAP')
                        .map((ent, idx) => {
                          const editablePrice =
                            canCreateEdit &&
                            (activeSheet.status === 'DRAFT' ||
                              activeSheet.status === 'RETURNED');
                          return (
                            <tr key={ent.id} className="hover:bg-slate-50/80 transition">
                              <td className="py-1.5 px-2.5 text-center font-semibold text-slate-700 whitespace-nowrap">
                                {idx + 1}
                              </td>
                              <td className="py-1.5 px-2.5 font-bold text-slate-900 whitespace-nowrap">
                                {ent.product.name}
                              </td>
                              <td className="py-1.5 px-2.5 font-mono text-blue-800 font-bold whitespace-nowrap">
                                {ent.piece_serial_code}
                              </td>
                              <td className="py-1.5 px-2.5 text-slate-700 whitespace-nowrap">
                                {ent.product.steel_grade}
                              </td>
                              <td
                                className="py-1.5 px-2.5 text-rose-800 font-medium max-w-[220px] truncate whitespace-nowrap"
                                title={ent.cause_text || ''}
                              >
                                {ent.cause_text}
                              </td>
                              <td className="py-1.5 px-2.5 text-right tabular-nums font-bold text-slate-900 whitespace-nowrap">
                                {ent.weight_kg}
                              </td>
                              <td className="py-1.5 px-2.5 text-center tabular-nums font-semibold text-slate-800 whitespace-nowrap">
                                {ent.stage_completion_pct}%
                              </td>
                              <td className="py-1.5 px-2.5 text-slate-700 whitespace-nowrap">
                                {ent.handover_destination}
                              </td>
                              <td className="py-1.5 px-2.5 text-right tabular-nums whitespace-nowrap">
                                {editablePrice ? (
                                  <input
                                    key={`${ent.id}-${ent.unit_price_vnd ?? 'empty'}`}
                                    type="number"
                                    min={0}
                                    step="any"
                                    defaultValue={ent.unit_price_vnd ?? ''}
                                    onBlur={(ev) =>
                                      handleInlineUnitPriceBlur(
                                        ent,
                                        ev.target.value,
                                      )
                                    }
                                    className="w-20 h-6 px-1.5 text-right border border-slate-300 rounded text-xs bg-white"
                                  />
                                ) : (
                                  formatVnd(ent.unit_price_vnd)
                                )}
                              </td>
                              <td className="py-1.5 px-2.5 text-right tabular-nums font-extrabold text-slate-900 whitespace-nowrap">
                                {formatVnd(ent.amount_vnd)}
                              </td>
                            </tr>
                          );
                        })}
                    </tbody>
                    <tfoot>
                      <tr className="bg-slate-100/80 border-t border-slate-200 font-bold text-slate-900 whitespace-nowrap">
                        <td colSpan={5} className="py-2 px-2.5 text-right">
                          Tổng cộng:
                        </td>
                        <td className="py-2 px-2.5 text-right tabular-nums">
                          {activeSheet.summary.scrap_total_weight_kg} kg
                        </td>
                        <td colSpan={3} />
                        <td className="py-2 px-2.5 text-right tabular-nums text-[#4F46E5]">
                          {formatVnd(activeSheet.summary.scrap_total_amount_vnd)} đ
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
            )}

            {/* Bảng chi tiết II: Hàng Lỗi Xử lý (Trình bày gọn 1 dòng) */}
            {activeSheet.entries.some((e) => e.item_type === 'REWORK') && (
              <div className="space-y-1.5">
                <h3 className="text-xs font-bold text-slate-900">
                  II. Bảng tổng hợp Hàng Lỗi phải Xử lý phát sinh (
                  {activeSheet.summary.rework_total_qty} chi tiết —{' '}
                  {activeSheet.summary.rework_total_hours} giờ công)
                </h3>
                <div className="overflow-x-auto border border-slate-200 rounded-xl">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="bg-slate-100/90 text-slate-700 border-b border-slate-200 text-left">
                        <th className="py-2 px-2.5 text-center font-bold whitespace-nowrap">
                          STT
                        </th>
                        <th className="py-2 px-2.5 font-bold whitespace-nowrap">
                          Ngày
                        </th>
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
                        <th className="py-2 px-2.5 font-bold whitespace-nowrap">
                          KCS
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {activeSheet.entries
                        .filter((e) => e.item_type === 'REWORK')
                        .map((ent, idx) => (
                          <tr key={ent.id} className="hover:bg-slate-50/80 transition">
                            <td className="py-1.5 px-2.5 text-center font-semibold text-slate-700 whitespace-nowrap">
                              {idx + 1}
                            </td>
                            <td className="py-1.5 px-2.5 font-mono font-bold text-slate-900 whitespace-nowrap">
                              {formatDateVn(ent.entry_date)}
                            </td>
                            <td className="py-1.5 px-2.5 font-bold text-slate-900 whitespace-nowrap">
                              {ent.product.name}
                            </td>
                            <td className="py-1.5 px-2.5 text-slate-600 whitespace-nowrap">
                              {ent.product.customer?.name || '—'}
                            </td>
                            <td className="py-1.5 px-2.5 text-slate-700 whitespace-nowrap">
                              {ent.product.steel_grade}
                            </td>
                            <td className="py-1.5 px-2.5 text-center tabular-nums font-extrabold text-slate-900 whitespace-nowrap">
                              {ent.quantity}
                            </td>
                            <td className="py-1.5 px-2.5 text-right tabular-nums font-bold text-amber-700 whitespace-nowrap">
                              {ent.rework_hours}h
                            </td>
                            <td
                              className="py-1.5 px-2.5 text-amber-900 font-medium max-w-[220px] truncate whitespace-nowrap"
                              title={ent.cause_text || ''}
                            >
                              {ent.cause_text}
                            </td>
                            <td className="py-1.5 px-2.5 text-slate-700 whitespace-nowrap">
                              {ent.handover_destination}
                            </td>
                            <td className="py-1.5 px-2.5 text-emerald-700 font-semibold whitespace-nowrap">
                              {ent.kcs_verified_by || 'Đã XN'}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                    <tfoot>
                      <tr className="bg-slate-100/80 border-t border-slate-200 font-bold text-slate-900 whitespace-nowrap">
                        <td colSpan={5} className="py-2 px-2.5 text-right">
                          Tổng cộng:
                        </td>
                        <td className="py-2 px-2.5 text-center tabular-nums text-[#4F46E5]">
                          {activeSheet.summary.rework_total_qty} cái
                        </td>
                        <td className="py-2 px-2.5 text-right tabular-nums text-[#4F46E5]">
                          {activeSheet.summary.rework_total_hours} giờ
                        </td>
                        <td colSpan={3} />
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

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
            <div className="flex items-center justify-between border-b border-[#EAECF0] pb-3">
              <div>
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
                className="p-1.5 rounded-lg hover:bg-slate-100 text-[#667085]"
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
                      className="text-xs font-semibold text-[#4F46E5] hover:underline inline-flex items-center gap-1"
                    >
                      <Plus className="w-3.5 h-3.5" /> Thêm 1 phôi
                    </button>
                  </div>

                  <div className="border border-[#EAECF0] rounded-xl overflow-x-auto">
                    <table className="w-full text-xs border-collapse">
                      <thead>
                        <tr className="bg-[#F9FAFB] border-b border-[#EAECF0] text-[#475467]">
                          <th className="py-2 px-2.5 text-center">#</th>
                          <th className="py-2 px-2.5">Mã số phôi (VF...) *</th>
                          <th className="py-2 px-2.5">Khối lượng (kg) *</th>
                          <th className="py-2 px-2.5">% Công đoạn *</th>
                          <th className="py-2 px-2.5">Nơi bàn giao *</th>
                          <th className="py-2 px-2.5">Đơn giá (đ/kg)</th>
                          <th className="py-2 px-2.5 text-right">Thành tiền</th>
                          <th className="py-2 px-2 w-8" />
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F2F4F7]">
                        {formScrapRows.map((row, idx) => {
                          const previewAmt = calcHalfUpAmount(
                            row.weight_kg ? Number(row.weight_kg) : null,
                            row.stage_completion_pct
                              ? Number(row.stage_completion_pct)
                              : null,
                            row.unit_price_vnd ? Number(row.unit_price_vnd) : null,
                          );
                          return (
                            <tr key={idx}>
                              <td className="py-2 px-2.5 text-center font-semibold">
                                {idx + 1}
                              </td>
                              <td className="py-2 px-2.5">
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
                                  className="w-32 h-8 border border-[#D0D5DD] rounded px-2 font-mono"
                                />
                              </td>
                              <td className="py-2 px-2.5">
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
                                  className="w-24 h-8 border border-[#D0D5DD] rounded px-2 text-right tabular-nums"
                                />
                              </td>
                              <td className="py-2 px-2.5">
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
                                    className="w-16 h-8 border border-[#D0D5DD] rounded px-2 text-center tabular-nums"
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
                              <td className="py-2 px-2.5">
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
                                  className="w-28 h-8 border border-[#D0D5DD] rounded px-2"
                                />
                              </td>
                              <td className="py-2 px-2.5">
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
                                  className="w-24 h-8 border border-[#D0D5DD] rounded px-2 text-right tabular-nums"
                                />
                              </td>
                              <td className="py-2 px-2.5 text-right font-bold tabular-nums text-[#4F46E5]">
                                {formatVnd(previewAmt)}
                              </td>
                              <td className="py-2 px-2 text-center">
                                {formScrapRows.length > 1 && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setFormScrapRows((prev) =>
                                        prev.filter((_, i) => i !== idx),
                                      )
                                    }
                                    className="p-1 text-rose-600 hover:bg-rose-50 rounded"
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
      {editingEntry && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white rounded-2xl border border-[#EAECF0] shadow-2xl w-full max-w-lg p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-[#EAECF0] pb-2.5">
              <h3 className="text-sm font-bold text-[#101828]">
                Cập nhật dòng: {editingEntry.product.name}
              </h3>
              <button
                type="button"
                onClick={() => setEditingEntry(null)}
                className="p-1 text-[#667085]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {editingEntry.kcs_verified && (
              <div className="p-2.5 rounded-lg bg-[#FFFAEB] border border-[#FDE68A] text-[11.5px] text-[#92400E]">
                Dòng này đã được KCS xác nhận hiện trường — chỉ cập nhật được Đơn giá &amp; Ghi chú.
              </div>
            )}

            <form onSubmit={handleSaveEditEntry} className="space-y-3 text-xs">
              {!editingEntry.kcs_verified && (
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
                  {!editingEntry.kcs_verified && (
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
                !editingEntry.kcs_verified && (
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
      )}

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
            <div className="flex items-center justify-between border-b border-[#EAECF0] pb-2.5">
              <h3 className="text-sm font-bold text-[#101828]">
                Lập Phiếu Tổng hợp Bổ sung Lương khoán
              </h3>
              <button
                type="button"
                onClick={() => setCreateSheetModalOpen(false)}
                className="p-1 text-[#667085]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateClaimSheet} className="space-y-3 text-xs">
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
                  className="h-9 px-4 rounded-lg bg-[#4F46E5] text-white font-semibold"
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
          <div className="vico-keep-surface bg-white w-full max-w-5xl rounded-xl shadow-2xl p-4 sm:p-8 space-y-6 sm:space-y-8 text-black print:shadow-none print:rounded-none print:p-2">
            {/* Thanh điều khiển ẩn khi in */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3 print:hidden">
              <div className="text-xs text-[#475467]">
                Bản in chuẩn A4 — Mang theo khi bàn giao phôi thực tế để{' '}
                <strong>Nơi bàn giao (PX Liệu)</strong> ký nhận trực tiếp.
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="h-9 px-4 rounded-lg bg-[#4F46E5] text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>In ngay (A4)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPrintPreviewOpen(false)}
                  className="h-9 px-3 rounded-lg border border-[#D0D5DD] text-xs font-semibold"
                >
                  Đóng
                </button>
              </div>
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
                          <td className="border border-black py-1.5 px-2 text-center font-semibold">
                            {ent.quantity}
                          </td>
                          <td className="border border-black py-1.5 px-2 text-right font-semibold">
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
                      <td className="border border-black py-1.5 px-2 text-center">
                        {activeSheet.summary.rework_total_qty}
                      </td>
                      <td className="border border-black py-1.5 px-2 text-right">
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
    </div>
  );
};
