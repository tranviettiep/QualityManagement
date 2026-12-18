import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Database,
  Download,
  ExternalLink,
  FileSpreadsheet,
  Flame,
  FlaskConical,
  GitCompare,
  Layers,
  Link2,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { apiFetch, apiFetchBlob, apiPostFormData } from '../api';
import { ConfirmReasonModal } from './ui/ConfirmReasonModal';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { downloadAuthedFile } from '../utils/download';
import { useToast } from './ui/ToastProvider';
import {
  MaterialChemRow,
  MaterialCompareResponse,
  MaterialDetailItem,
  MaterialListResponse,
  MaterialMechRow,
  MaterialMetaResponse,
  MaterialSummaryItem,
  SpectrometerMatchResponse,
} from '../types';

type CatalogViewMode = 'internal' | 'international' | 'spectrometer' | 'compare';

function useIsMobile(): boolean {
  const [isMobile, setIsMobile] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.matchMedia ? window.matchMedia('(max-width: 767px)').matches : window.innerWidth < 768;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(max-width: 767px)');
    const sync = () => setIsMobile(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  return isMobile;
}

const VICO_GSHEET_URL =
  'https://docs.google.com/spreadsheets/d/1IcZfCBDyr1oQjFc1bkEJ_0ZdO2imQ114SVj0KYR5u4c/edit';

const DEFAULT_ELEMENTS = [
  'C',
  'Si',
  'Mn',
  'P',
  'S',
  'Cr',
  'Ni',
  'Mo',
  'Cu',
  'V',
  'W',
  'Al',
  'Ti',
  'Nb',
  'Co',
  'Mg',
  'B',
  'N',
];

const SPECTROMETER_PRESETS: {
  id: string;
  label: string;
  grpCode: number | null;
  values: Record<string, string>;
}[] = [
  {
    id: 'wcb',
    label: 'Mẫu Thép đúc WCB / SCW480',
    grpCode: 6,
    values: { C: '0.22', Si: '0.45', Mn: '0.78', P: '0.020', S: '0.015', Cr: '0.12', Mo: '0.05' },
  },
  {
    id: 'fcd450',
    label: 'Mẫu Gang cầu FCD450',
    grpCode: 10,
    values: { C: '3.65', Si: '2.55', Mn: '0.32', P: '0.035', S: '0.012', Mg: '0.042' },
  },
  {
    id: 'cf8m',
    label: 'Mẫu Inox đúc CF8M (SCS14)',
    grpCode: null,
    values: { C: '0.05', Si: '0.85', Mn: '1.10', Cr: '18.8', Ni: '9.6', Mo: '2.25' },
  },
  {
    id: '42crmo4',
    label: 'Mẫu Hợp kim 42CrMo4 / SCM440',
    grpCode: 2,
    values: { C: '0.41', Si: '0.28', Mn: '0.75', P: '0.018', S: '0.012', Cr: '1.05', Mo: '0.22' },
  },
];

function formatRangeValue(
  minVal: number | null | undefined,
  maxVal: number | null | undefined,
  approxVal?: number | null,
  fallbackText?: string,
): string {
  if (minVal != null && maxVal != null) {
    return minVal === maxVal ? `${minVal}` : `${minVal} – ${maxVal}`;
  }
  if (maxVal != null) return `≤ ${maxVal}`;
  if (minVal != null) return `≥ ${minVal}`;
  if (approxVal != null) return `≈ ${approxVal}`;
  if (fallbackText && fallbackText.trim()) return fallbackText.trim();
  return '—';
}

function parseQuickChemString(raw: string): MaterialChemRow[] {
  if (!raw.trim()) return [];
  const clean = raw.replace(/,/g, '.').replace(/÷/g, '-');
  const regex =
    /(?:^|[\s;|(/])([A-Za-z]{1,2})\s*(?:từ|=|:)?\s*([<>≤≥≈~]?\s*\d+(?:\.\d+)?(?:\s*-\s*\d+(?:\.\d+)?)?)\s*%?/g;
  const rows: MaterialChemRow[] = [];
  const seen = new Set<string>();
  let match: RegExpExecArray | null = regex.exec(clean);
  while (match) {
    const rawSym = match[1];
    const sym = rawSym.charAt(0).toUpperCase() + rawSym.slice(1).toLowerCase();
    const valStr = match[2].replace(/\s+/g, '');
    if (!seen.has(sym.toUpperCase())) {
      let c_min: number | null = null;
      let c_max: number | null = null;
      let c_approx: number | null = null;
      if (valStr.includes('-')) {
        const [a, b] = valStr.replace(/^[<>≤≥≈~]+/, '').split('-');
        c_min = Number.isFinite(Number(a)) ? Number(a) : null;
        c_max = Number.isFinite(Number(b)) ? Number(b) : null;
      } else if (valStr.startsWith('<') || valStr.startsWith('≤')) {
        const v = Number(valStr.replace(/^[<≤]+/, ''));
        c_max = Number.isFinite(v) ? v : null;
      } else if (valStr.startsWith('>') || valStr.startsWith('≥')) {
        const v = Number(valStr.replace(/^[>≥]+/, ''));
        c_min = Number.isFinite(v) ? v : null;
      } else if (valStr.startsWith('≈') || valStr.startsWith('~')) {
        const v = Number(valStr.replace(/^[≈~]+/, ''));
        c_approx = Number.isFinite(v) ? v : null;
      } else {
        const v = Number(valStr);
        if (Number.isFinite(v)) {
          c_min = v;
          c_max = v;
        }
      }
      seen.add(sym.toUpperCase());
      rows.push({
        element: sym,
        c_min,
        c_max,
        c_approx,
        internal_min: c_min,
        internal_max: c_max,
        c_text: '',
      });
    }
    match = regex.exec(clean);
  }
  return rows;
}

export interface MaterialCatalogPanelProps {
  canManage: boolean;
  externalSearchGrade?: string | null;
  onClearExternalSearchGrade?: () => void;
  onJumpToProductsByGrade: (steelGrade: string) => void;
  onNotify: (msg: string) => void;
  onMetaChanged?: (meta: MaterialMetaResponse) => void;
}

export const MaterialCatalogPanel: React.FC<MaterialCatalogPanelProps> = ({
  canManage,
  externalSearchGrade = null,
  onClearExternalSearchGrade,
  onJumpToProductsByGrade,
  onNotify,
  onMetaChanged,
}) => {
  const { toast } = useToast();
  const isMobile = useIsMobile();
  const [meta, setMeta] = useState<MaterialMetaResponse | null>(null);
  const [mode, setMode] = useState<CatalogViewMode>('internal');

  // --- Bộ lọc danh sách tra cứu ---
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [selectedSubgroup, setSelectedSubgroup] = useState('');
  const [selectedStandard, setSelectedStandard] = useState('');
  const [selectedGrpCode, setSelectedGrpCode] = useState<number | ''>('');
  const [onlyQmsLinked, setOnlyQmsLinked] = useState(false);
  const [showAdvancedMech, setShowAdvancedMech] = useState(false);
  const [yMin, setYMin] = useState('');
  const [tMin, setTMin] = useState('');
  const [tMax, setTMax] = useState('');
  const [eMin, setEMin] = useState('');
  const [iMin, setIMin] = useState('');
  const [hardnessQ, setHardnessQ] = useState('');
  const [htQ, setHtQ] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize] = useState(30);

  const [listData, setListData] = useState<MaterialListResponse>({
    total: 0,
    page: 1,
    page_size: 30,
    items: [],
  });
  const [loadingList, setLoadingList] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const excelInputRef = useRef<HTMLInputElement | null>(null);

  // --- Modal chi tiết mác & Bảng quy đổi ---
  const [detailItem, setDetailItem] = useState<MaterialDetailItem | null>(null);
  useEscapeKey(detailItem !== null, () => setDetailItem(null));
  const [loadingDetail, setLoadingDetail] = useState(false);

  // --- So sánh đối chiếu tối đa 6 mác ---
  const [compareKeys, setCompareKeys] = useState<number[]>([]);
  const [compareData, setCompareData] = useState<MaterialCompareResponse | null>(null);
  const [loadingCompare, setLoadingCompare] = useState(false);

  // --- Đối sánh quang phổ lò nấu ---
  const [specInputs, setSpecInputs] = useState<Record<string, string>>({});
  const [specTolPct, setSpecTolPct] = useState('15');
  const [specStandard, setSpecStandard] = useState('');
  const [specGrpCode, setSpecGrpCode] = useState<number | ''>('');
  const [specOnlyInternal, setSpecOnlyInternal] = useState(false);
  const [specResult, setSpecResult] = useState<SpectrometerMatchResponse | null>(null);
  const [loadingSpec, setLoadingSpec] = useState(false);

  // --- Form Thêm mới / Chỉnh sửa / Nhân bản Mác Nội bộ ---
  const [showWriteForm, setShowWriteForm] = useState(false);
  const [editingVkKey, setEditingVkKey] = useState<number | null>(null);
  const [formMaterial, setFormMaterial] = useState('');
  const [formInternalCode, setFormInternalCode] = useState('');
  const [formStandard, setFormStandard] = useState('NOI_BO');
  const [formGrpCode, setFormGrpCode] = useState<number>(6);
  const [formSubgroup, setFormSubgroup] = useState('');
  const [formProductForm, setFormProductForm] = useState('');
  const [formHeatTreatment, setFormHeatTreatment] = useState('');
  const [formApplication, setFormApplication] = useState('');
  const [formCastingNotes, setFormCastingNotes] = useState('');
  const [formEqVkKey, setFormEqVkKey] = useState<number | null>(null);
  const [formEqLabel, setFormEqLabel] = useState<string>('');
  const [formCrtNum, setFormCrtNum] = useState<number | null>(null);
  const [quickChemText, setQuickChemText] = useState('');
  const [formChemRows, setFormChemRows] = useState<MaterialChemRow[]>([
    { element: 'C', c_min: null, c_max: null, c_approx: null, internal_min: null, internal_max: null, c_text: '' },
    { element: 'Si', c_min: null, c_max: null, c_approx: null, internal_min: null, internal_max: null, c_text: '' },
    { element: 'Mn', c_min: null, c_max: null, c_approx: null, internal_min: null, internal_max: null, c_text: '' },
    { element: 'P', c_min: null, c_max: null, c_approx: null, internal_min: null, internal_max: null, c_text: '' },
    { element: 'S', c_min: null, c_max: null, c_approx: null, internal_min: null, internal_max: null, c_text: '' },
  ]);
  const [formMechRows, setFormMechRows] = useState<MaterialMechRow[]>([
    { dimen: 'Mẫu đúc tiêu chuẩn', y_min: null, y_max: null, t_min: null, t_max: null, e_min: null, i_min: null, hardness: '' },
  ]);
  const [savingForm, setSavingForm] = useState(false);
  const [pendingDeleteGrade, setPendingDeleteGrade] = useState<MaterialSummaryItem | null>(null);
  const [deletingGrade, setDeletingGrade] = useState(false);
  const [confirmSyncSheetOpen, setConfirmSyncSheetOpen] = useState(false);

  const loadMeta = useCallback(async () => {
    const m = await apiFetch<MaterialMetaResponse>('/api/materials/meta');
    setMeta(m);
    onMetaChanged?.(m);
    return m;
  }, [onMetaChanged]);

  useEffect(() => {
    loadMeta().catch(console.error);
  }, [loadMeta]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
      setPage(1);
    }, 240);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    if (externalSearchGrade) {
      setMode('international');
      setSelectedSubgroup('');
      setSelectedStandard('');
      setSelectedGrpCode('');
      setOnlyQmsLinked(false);
      setSearchInput(externalSearchGrade);
      setDebouncedQuery(externalSearchGrade);
      setPage(1);
      onClearExternalSearchGrade?.();
    }
  }, [externalSearchGrade, onClearExternalSearchGrade]);

  const loadCatalogList = useCallback(async () => {
    if (mode !== 'internal' && mode !== 'international') return;
    setLoadingList(true);
    try {
      const qs = new URLSearchParams();
      if (debouncedQuery) qs.set('q', debouncedQuery);
      if (mode === 'internal') {
        qs.set('only_internal', 'true');
        if (selectedSubgroup) qs.set('internal_subgroup', selectedSubgroup);
      } else if (selectedStandard) {
        qs.set('standard', selectedStandard);
      }
      if (selectedGrpCode !== '') qs.set('grp_code', String(selectedGrpCode));
      if (onlyQmsLinked) qs.set('only_qms_linked', 'true');
      if (yMin.trim()) qs.set('y_min', yMin.trim());
      if (tMin.trim()) qs.set('t_min', tMin.trim());
      if (tMax.trim()) qs.set('t_max', tMax.trim());
      if (eMin.trim()) qs.set('e_min', eMin.trim());
      if (iMin.trim()) qs.set('i_min', iMin.trim());
      if (hardnessQ.trim()) qs.set('hardness_q', hardnessQ.trim());
      if (htQ.trim()) qs.set('ht_q', htQ.trim());
      qs.set('page', String(page));
      qs.set('page_size', String(pageSize));

      const data = await apiFetch<MaterialListResponse>(`/api/materials?${qs.toString()}`);
      setListData(data);
    } catch (err) {
      toast.error(`Không tải được danh sách vật liệu: ${(err as Error).message}`);
    } finally {
      setLoadingList(false);
    }
  }, [
    mode,
    debouncedQuery,
    selectedSubgroup,
    selectedStandard,
    selectedGrpCode,
    onlyQmsLinked,
    yMin,
    tMin,
    tMax,
    eMin,
    iMin,
    hardnessQ,
    htQ,
    page,
    pageSize,
  ]);

  useEffect(() => {
    loadCatalogList().catch(console.error);
  }, [loadCatalogList]);

  useEffect(() => {
    if (compareKeys.length === 0) {
      setCompareData(null);
      return;
    }
    if (mode !== 'compare') return;
    setLoadingCompare(true);
    apiFetch<MaterialCompareResponse>(`/api/materials/compare?vk_keys=${compareKeys.join(',')}`)
      .then(setCompareData)
      .catch((err) => toast.error((err as Error).message))
      .finally(() => setLoadingCompare(false));
  }, [mode, compareKeys, toast]);

  const openMaterialDetail = async (vkKey: number) => {
    setLoadingDetail(true);
    try {
      const d = await apiFetch<MaterialDetailItem>(`/api/materials/${vkKey}`);
      setDetailItem(d);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setLoadingDetail(false);
    }
  };

  const toggleCompareKey = (vkKey: number) => {
    if (!compareKeys.includes(vkKey) && compareKeys.length >= 6) {
      toast.warning('Chỉ có thể chọn tối đa 6 mác vật liệu để so sánh đối chiếu cùng lúc.');
      return;
    }
    setCompareKeys((prev) =>
      prev.includes(vkKey) ? prev.filter((k) => k !== vkKey) : [...prev, vkKey],
    );
  };

  const resetAllFilters = () => {
    setSearchInput('');
    setDebouncedQuery('');
    setSelectedSubgroup('');
    setSelectedStandard('');
    setSelectedGrpCode('');
    setOnlyQmsLinked(false);
    setYMin('');
    setTMin('');
    setTMax('');
    setEMin('');
    setIMin('');
    setHardnessQ('');
    setHtQ('');
    setPage(1);
  };

  const hasActiveFilters =
    Boolean(searchInput.trim()) ||
    Boolean(selectedSubgroup) ||
    Boolean(selectedStandard) ||
    selectedGrpCode !== '' ||
    onlyQmsLinked ||
    Boolean(yMin.trim()) ||
    Boolean(tMin.trim()) ||
    Boolean(tMax.trim()) ||
    Boolean(eMin.trim()) ||
    Boolean(iMin.trim()) ||
    Boolean(hardnessQ.trim()) ||
    Boolean(htQ.trim());

  // --- Khởi tạo Form Thêm mới / Chỉnh sửa / Nhân bản ---
  const openBlankCreateForm = () => {
    setEditingVkKey(null);
    setFormMaterial('');
    setFormInternalCode('');
    setFormStandard('NOI_BO');
    setFormGrpCode(6);
    setFormSubgroup(selectedSubgroup || 'Thép đúc Carbon & Hợp kim thấp');
    setFormProductForm('Đúc khuôn cát nhựa Alphaset / Mẫu cháy LFC');
    setFormHeatTreatment('');
    setFormApplication('');
    setFormCastingNotes('');
    setFormEqVkKey(null);
    setFormEqLabel('');
    setFormCrtNum(null);
    setQuickChemText('');
    setFormChemRows([
      { element: 'C', c_min: null, c_max: null, c_approx: null, internal_min: null, internal_max: null, c_text: '' },
      { element: 'Si', c_min: null, c_max: null, c_approx: null, internal_min: null, internal_max: null, c_text: '' },
      { element: 'Mn', c_min: null, c_max: null, c_approx: null, internal_min: null, internal_max: null, c_text: '' },
      { element: 'P', c_min: null, c_max: null, c_approx: null, internal_min: null, internal_max: null, c_text: '' },
      { element: 'S', c_min: null, c_max: null, c_approx: null, internal_min: null, internal_max: null, c_text: '' },
    ]);
    setFormMechRows([
      { dimen: 'Mẫu đúc tiêu chuẩn', y_min: null, y_max: null, t_min: null, t_max: null, e_min: null, i_min: null, hardness: '' },
    ]);
    setShowWriteForm(true);
  };

  const openEditInternalGrade = async (vkKey: number) => {
    try {
      const d = await apiFetch<MaterialDetailItem>(`/api/materials/${vkKey}`);
      setEditingVkKey(d.vk_key);
      setFormMaterial(d.material);
      setFormInternalCode(d.internal_code || '');
      setFormStandard(d.standard || 'NOI_BO');
      setFormGrpCode(d.grp_code || 6);
      setFormSubgroup(d.subgroup || '');
      setFormProductForm(d.product_form || '');
      setFormHeatTreatment(d.heat_treatment || '');
      setFormApplication(d.application || '');
      setFormCastingNotes(d.casting_notes || '');
      setFormEqVkKey(null);
      setFormEqLabel('');
      setFormCrtNum(d.crt_nums?.[0] ?? null);
      setQuickChemText('');
      setFormChemRows(
        d.chem.length > 0
          ? d.chem.map((c) => ({ ...c }))
          : [{ element: 'C', c_min: null, c_max: null, c_approx: null, internal_min: null, internal_max: null, c_text: '' }],
      );
      setFormMechRows(
        d.mech.length > 0
          ? d.mech.map((m) => ({ ...m }))
          : [{ dimen: '', y_min: null, y_max: null, t_min: null, t_max: null, e_min: null, i_min: null, hardness: '' }],
      );
      setDetailItem(null);
      setShowWriteForm(true);
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const openCloneToInternal = async (vkKey: number) => {
    try {
      const d = await apiFetch<MaterialDetailItem>(`/api/materials/${vkKey}`);
      setEditingVkKey(null);
      setFormMaterial(`${d.material}-VICO`);
      setFormInternalCode('');
      setFormStandard('NOI_BO');
      setFormGrpCode(d.grp_code || 6);
      setFormSubgroup(d.grp_desc_vi || d.subgroup || 'Mác nội bộ VICO');
      setFormProductForm(d.product_form || 'Đúc VICO');
      setFormHeatTreatment(d.heat_treatment || '');
      setFormApplication(d.application || '');
      setFormCastingNotes(
        d.casting_notes || `Nhân bản nội bộ từ mác chuẩn ${d.material} (${d.standard})`,
      );
      setFormEqVkKey(d.vk_key);
      setFormEqLabel(`${d.material} (${d.standard})`);
      setFormCrtNum(d.crt_nums?.[0] ?? null);
      setQuickChemText('');
      setFormChemRows(
        d.chem.length > 0
          ? d.chem.map((c) => ({
              ...c,
              internal_min: c.internal_min ?? c.c_min,
              internal_max: c.internal_max ?? c.c_max,
            }))
          : [{ element: 'C', c_min: null, c_max: null, c_approx: null, internal_min: null, internal_max: null, c_text: '' }],
      );
      setFormMechRows(
        d.mech.length > 0
          ? d.mech.map((m) => ({ ...m }))
          : [{ dimen: '', y_min: null, y_max: null, t_min: null, t_max: null, e_min: null, i_min: null, hardness: '' }],
      );
      setDetailItem(null);
      setShowWriteForm(true);
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const handleSaveInternalMaterial = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formMaterial.trim()) {
      toast.warning('Vui lòng nhập Tên mác vật liệu.');
      return;
    }
    setSavingForm(true);
    try {
      const cleanChem = formChemRows.filter((r) => r.element.trim() !== '');
      const cleanMech = formMechRows.filter(
        (r) =>
          r.dimen.trim() !== '' ||
          r.hardness.trim() !== '' ||
          r.y_min != null ||
          r.t_min != null ||
          r.t_max != null ||
          r.e_min != null ||
          r.i_min != null,
      );

      const payload = {
        material: formMaterial.trim(),
        internal_code: formInternalCode.trim(),
        standard: formStandard,
        country: formStandard === 'NOI_BO' ? 'Tiêu chuẩn Nội bộ VICO' : '',
        grp_code: formGrpCode,
        subgroup: formSubgroup.trim(),
        subgroup_desc: formSubgroup.trim(),
        product_form: formProductForm.trim(),
        heat_treatment: formHeatTreatment.trim(),
        application: formApplication.trim(),
        casting_notes: formCastingNotes.trim(),
        equivalent_vk_key: formEqVkKey,
        crt_num: formCrtNum,
        chem: cleanChem,
        mech: cleanMech,
      };

      const saved = await apiFetch<MaterialDetailItem>(
        editingVkKey != null ? `/api/materials/internal/${editingVkKey}` : '/api/materials/internal',
        {
          method: editingVkKey != null ? 'PATCH' : 'POST',
          body: JSON.stringify(payload),
        },
      );

      onNotify(
        editingVkKey != null
          ? `Đã cập nhật mác nội bộ "${saved.material}".`
          : `Đã thêm mác vật liệu nội bộ "${saved.material}" vào Danh mục Chuẩn NCCN.`,
      );
      setShowWriteForm(false);
      setEditingVkKey(null);
      await Promise.all([loadMeta(), loadCatalogList()]);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSavingForm(false);
    }
  };

  const handleDeleteInternalGrade = (item: MaterialSummaryItem) => {
    setPendingDeleteGrade(item);
  };

  const executeDeleteInternalGrade = async () => {
    if (!pendingDeleteGrade) return;
    setDeletingGrade(true);
    try {
      await apiFetch(`/api/materials/internal/${pendingDeleteGrade.vk_key}`, { method: 'DELETE' });
      const msg = `Đã xóa mác nội bộ "${pendingDeleteGrade.material}".`;
      onNotify(msg);
      toast.success(msg);
      setCompareKeys((prev) => prev.filter((k) => k !== pendingDeleteGrade.vk_key));
      if (detailItem?.vk_key === pendingDeleteGrade.vk_key) setDetailItem(null);
      setPendingDeleteGrade(null);
      await Promise.all([loadMeta(), loadCatalogList()]);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setDeletingGrade(false);
    }
  };

  // --- Export / Import Excel & Đồng bộ Google Sheet ---
  const handleExportExcel = async (vkKeys?: number[]) => {
    setBusyAction(true);
    try {
      const qs = vkKeys && vkKeys.length > 0 ? `?vk_keys=${vkKeys.join(',')}` : '';
      const blob = await apiFetchBlob(`/api/materials/export.xlsx${qs}`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const prefix =
        vkKeys && vkKeys.length > 0
          ? 'Phieu_Ky_Thuat_Vat_Lieu_VICO'
          : 'Danh_Muc_Vat_Lieu_Mac_Thep_VICO';
      a.download = `${prefix}_${new Date().toISOString().slice(0, 10)}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusyAction(false);
    }
  };

  const handleDownloadTemplate = async () => {
    setBusyAction(true);
    try {
      await downloadAuthedFile('/api/materials/template.xlsx', 'Mau_Import_Mac_Vat_Lieu_VICO.xlsx');
    } catch (err) {
      toast.error((err as Error).message || 'Không thể tải file mẫu.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleImportExcelFile = async (file: File | null) => {
    if (!file) return;
    setBusyAction(true);
    try {
      const fd = new FormData();
      fd.append('file', file, file.name);
      const res = await apiPostFormData<{ created_count: number; updated_count: number }>(
        '/api/materials/import-excel',
        fd,
      );
      const msg = `Đã nạp Excel Danh mục Vật liệu & Mác thép: thêm mới ${res.created_count} mác, cập nhật ${res.updated_count} mác!`;
      onNotify(msg);
      toast.success(msg);
      await Promise.all([loadMeta(), loadCatalogList()]);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusyAction(false);
      if (excelInputRef.current) excelInputRef.current.value = '';
    }
  };

  const handleSyncGoogleSheet = () => {
    setConfirmSyncSheetOpen(true);
  };

  const executeSyncGoogleSheet = async () => {
    setBusyAction(true);
    try {
      const res = await apiFetch<{
        sheet_rows: number;
        created_count: number;
        updated_count: number;
        message: string;
      }>('/api/materials/sync-google-sheet', { method: 'POST' });
      onNotify(res.message);
      toast.success(res.message);
      setConfirmSyncSheetOpen(false);
      await Promise.all([loadMeta(), loadCatalogList()]);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusyAction(false);
    }
  };

  // --- Đối sánh quang phổ ---
  const runSpectrometerMatch = async (
    overrideInputs?: Record<string, string>,
    overrideGrp?: number | '',
  ) => {
    const src = overrideInputs ?? specInputs;
    const elements: Record<string, number> = {};
    for (const [el, raw] of Object.entries(src)) {
      const v = Number(String(raw).replace(',', '.').trim());
      if (String(raw).trim() !== '' && Number.isFinite(v) && v >= 0) {
        elements[el] = v;
      }
    }
    if (Object.keys(elements).length === 0) {
      toast.warning('Vui lòng nhập hàm lượng (%) ít nhất 1 nguyên tố hóa học từ phiếu bắn quang phổ.');
      return;
    }
    setLoadingSpec(true);
    try {
      const grp = overrideGrp !== undefined ? overrideGrp : specGrpCode;
      const res = await apiFetch<SpectrometerMatchResponse>(
        '/api/materials/spectrometer-match',
        {
          method: 'POST',
          body: JSON.stringify({
            elements,
            tolerance_pct: Number(specTolPct) || 15,
            standard: specStandard || null,
            grp_code: grp === '' ? null : grp,
            only_internal: specOnlyInternal,
            limit: 40,
          }),
        },
      );
      setSpecResult(res);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setLoadingSpec(false);
    }
  };

  const elementList = useMemo(
    () => (meta?.common_elements?.length ? meta.common_elements : DEFAULT_ELEMENTS),
    [meta],
  );

  const totalPages = Math.max(1, Math.ceil(listData.total / pageSize));

  return (
    <div className="space-y-4">
      {/* ==================================================================== */}
      {/* DẢI 5 THẺ KPI TỔNG HỢP (ĐỒNG BỘ 100% BỐ CỤC DANH MỤC NCCN)            */}
      {/* ==================================================================== */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3">
        <button
          type="button"
          onClick={() => {
            setMode('international');
            resetAllFilters();
          }}
          className="text-left bg-white hover:bg-slate-50 rounded-xl border border-slate-200 p-4 shadow-xs transition cursor-pointer"
        >
          <div className="text-[11px] font-bold text-slate-600 flex items-center gap-1">
            <Database className="w-3.5 h-3.5 text-[#4F46E5]" /> Tổng kho mác vật liệu
          </div>
          <div className="text-2xl font-extrabold text-slate-900 mt-1 tabular-nums">
            {(meta?.total_materials ?? 0).toLocaleString('vi-VN')}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            Trên {meta?.standards.length ?? 37} bộ tiêu chuẩn quốc tế &amp; nội bộ
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setMode('internal');
            resetAllFilters();
          }}
          className="text-left bg-indigo-50/70 hover:bg-indigo-100/70 rounded-xl border border-indigo-200 p-4 shadow-xs transition cursor-pointer"
        >
          <div className="text-[11px] font-bold text-indigo-900 flex items-center gap-1">
            <ShieldCheck className="w-3.5 h-3.5" /> Mác nội bộ VICO (NCCN)
          </div>
          <div className="text-2xl font-extrabold text-indigo-700 mt-1 tabular-nums">
            {(meta?.internal_materials ?? 0).toLocaleString('vi-VN')}
          </div>
          <div className="text-[11px] text-indigo-800/80 mt-0.5">
            {meta?.internal_subgroups.length ?? 0} phân nhóm chuẩn phòng NCCN
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setMode('international');
            setSelectedSubgroup('');
            setSelectedStandard('');
            setOnlyQmsLinked(false);
            setSelectedGrpCode(6);
            setPage(1);
          }}
          className="text-left bg-amber-50/70 hover:bg-amber-100/70 rounded-xl border border-amber-200 p-4 shadow-xs transition cursor-pointer"
        >
          <div className="text-[11px] font-bold text-amber-900 flex items-center gap-1">
            <Flame className="w-3.5 h-3.5" /> Thép đúc &amp; Kết cấu
          </div>
          <div className="text-2xl font-extrabold text-amber-700 mt-1 tabular-nums">
            {(meta?.cast_steel_count ?? 0).toLocaleString('vi-VN')}
          </div>
          <div className="text-[11px] text-amber-900/80 mt-0.5">
            SCW, WCB, G20Mn5, Thép Mn cao...
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setMode('international');
            setSelectedSubgroup('');
            setSelectedStandard('');
            setOnlyQmsLinked(false);
            setSelectedGrpCode(10);
            setPage(1);
          }}
          className="text-left bg-blue-50/70 hover:bg-blue-100/70 rounded-xl border border-blue-200 p-4 shadow-xs transition cursor-pointer"
        >
          <div className="text-[11px] font-bold text-blue-900 flex items-center gap-1">
            <Layers className="w-3.5 h-3.5" /> Gang cầu, Xám &amp; Cr cao
          </div>
          <div className="text-2xl font-extrabold text-blue-700 mt-1 tabular-nums">
            {(meta?.cast_iron_count ?? 0).toLocaleString('vi-VN')}
          </div>
          <div className="text-[11px] text-blue-800/80 mt-0.5">
            FCD, FC, ADI, Gang trắng hợp kim Cr
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setMode('internal');
            setSelectedSubgroup('');
            setSelectedStandard('');
            setSelectedGrpCode('');
            setOnlyQmsLinked((prev) => !prev);
            setPage(1);
          }}
          className="text-left bg-emerald-50/70 hover:bg-emerald-100/70 rounded-xl border border-emerald-200 p-4 shadow-xs col-span-2 lg:col-span-1 transition cursor-pointer"
        >
          <div className="text-[11px] font-bold text-emerald-800 flex items-center gap-1">
            <Link2 className="w-3.5 h-3.5" /> Mác gắn Sản phẩm QMS
          </div>
          <div className="text-2xl font-extrabold text-emerald-700 mt-1 tabular-nums">
            {meta?.qms_linked_grade_count ?? 0}
          </div>
          <div className="text-[11px] text-emerald-800/80 mt-0.5">
            Đang gắn mã SP chuẩn · So sánh {compareKeys.length}/6
          </div>
        </button>
      </div>

      {/* ==================================================================== */}
      {/* FORM THÊM MỚI / SỬA / NHÂN BẢN MÁC NỘI BỘ VICO (COLLAPSIBLE)          */}
      {/* ==================================================================== */}
      {showWriteForm && canManage && (
        <form
          onSubmit={handleSaveInternalMaterial}
          className="bg-white rounded-xl border-2 border-[#4F46E5] shadow-md p-5 space-y-4 text-xs"
        >
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div>
              <h4 className="font-bold text-slate-900 text-sm">
                {editingVkKey != null
                  ? `Chỉnh sửa Mác Vật liệu Nội bộ (#${editingVkKey})`
                  : formEqVkKey
                    ? `Nhân bản sang Mác Nội bộ VICO (từ ${formEqLabel})`
                    : 'Thêm Mác Vật liệu Nội bộ VICO mới'}
              </h4>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Hỗ trợ lưu song song dải thành phần tiêu chuẩn quốc tế và dải khống chế nội bộ lò nấu VICO.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowWriteForm(false)}
              className="text-slate-400 hover:text-slate-700 p-1 rounded"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {formEqVkKey && (
            <div className="bg-[#EEF2FF] border border-indigo-200 text-[#4338CA] px-3 py-2 rounded-lg flex items-center justify-between">
              <span className="font-medium">
                Đang liên kết quy đổi tương đương trực tiếp với mác chuẩn:{' '}
                <strong>{formEqLabel}</strong>
              </span>
              <button
                type="button"
                onClick={() => {
                  setFormEqVkKey(null);
                  setFormEqLabel('');
                }}
                className="vico-hit text-[11px] font-semibold underline"
              >
                Bỏ liên kết
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Tên Mác Vật Liệu *
              </label>
              <input
                required
                value={formMaterial}
                onChange={(e) => setFormMaterial(e.target.value)}
                placeholder="VD: SCW480-VICO, Cr27Mo..."
                className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 font-mono font-bold bg-white"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Mã Quản Lý Nội Bộ
              </label>
              <input
                value={formInternalCode}
                onChange={(e) => setFormInternalCode(e.target.value)}
                placeholder="VD: VICO-025"
                className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 font-mono bg-white"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Bộ Tiêu Chuẩn</label>
              <select
                value={formStandard}
                onChange={(e) => setFormStandard(e.target.value)}
                className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
              >
                <option value="NOI_BO">NOI_BO — Nội bộ VICO</option>
                <option value="JIS">JIS — Nhật Bản</option>
                <option value="ASTM">ASTM — Hoa Kỳ</option>
                <option value="DIN">DIN — Đức</option>
                <option value="EN">EN — Châu Âu</option>
                <option value="GB">GB — Trung Quốc</option>
                <option value="GOST">GOST — Nga</option>
                <option value="TCVN">TCVN — Việt Nam</option>
                <option value="ISO">ISO — Quốc tế</option>
              </select>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Nhóm Vật Liệu *</label>
              <select
                value={formGrpCode}
                onChange={(e) => setFormGrpCode(Number(e.target.value))}
                className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
              >
                {(meta?.steel_groups ?? []).map((g) => (
                  <option key={g.grp_code} value={g.grp_code}>
                    Nhóm {g.grp_code} — {g.grp_desc_vi}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Phân Nhóm NCCN
              </label>
              <input
                list="nccn-material-subgroups-list"
                value={formSubgroup}
                onChange={(e) => setFormSubgroup(e.target.value)}
                placeholder="VD: Thép đúc chịu mài mòn, Gang cầu..."
                className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
              />
              <datalist id="nccn-material-subgroups-list">
                {(meta?.internal_subgroups ?? []).map((sg) => (
                  <option key={sg.name} value={sg.name} />
                ))}
              </datalist>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Dạng Phôi / Công Nghệ Khuôn
              </label>
              <input
                value={formProductForm}
                onChange={(e) => setFormProductForm(e.target.value)}
                placeholder="VD: Đúc LFC / Khuôn cát nhựa Alphaset"
                className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Chế Độ Nhiệt Luyện Chuẩn
              </label>
              <input
                value={formHeatTreatment}
                onChange={(e) => setFormHeatTreatment(e.target.value)}
                placeholder="VD: Thường hóa 920°C / Tôi nước 1080°C..."
                className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Ứng Dụng &amp; Sản Phẩm Điển Hình
              </label>
              <input
                value={formApplication}
                onChange={(e) => setFormApplication(e.target.value)}
                placeholder="VD: Thân van áp lực, răng gầu, tấm lót nghiền..."
                className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Ghi Chú Nấu Luyện &amp; Đúc Nội Bộ
              </label>
              <input
                value={formCastingNotes}
                onChange={(e) => setFormCastingNotes(e.target.value)}
                placeholder="VD: Nhiệt độ ra lò 1580-1610°C, khử oxy bằng Al..."
                className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
              />
            </div>
          </div>

          {/* BẢNG NHẬP HÓA HỌC */}
          <div className="border border-slate-200 rounded-xl p-3.5 bg-slate-50/60 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-bold text-slate-800">
                1. Thành phần hóa học (% khối lượng)
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  value={quickChemText}
                  onChange={(e) => setQuickChemText(e.target.value)}
                  placeholder="Dán nhanh VD: C: 0.2-0.25; Si: 0.3-0.6; Mn: 0.7-1.0"
                  className="border border-slate-300 rounded-lg px-2.5 py-1 bg-white w-72 font-mono text-[11px]"
                />
                <button
                  type="button"
                  onClick={() => {
                    const parsed = parseQuickChemString(quickChemText);
                    if (parsed.length === 0) {
                      toast.warning('Không tách được nguyên tố nào từ chuỗi vừa nhập.');
                      return;
                    }
                    setFormChemRows(parsed);
                    setQuickChemText('');
                  }}
                  className="px-2.5 py-1 rounded-lg border border-indigo-200 bg-[#EEF2FF] text-[#4338CA] font-semibold hover:bg-indigo-100"
                >
                  Tách nhanh TPHH
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setFormChemRows((prev) => [
                      ...prev,
                      {
                        element: '',
                        c_min: null,
                        c_max: null,
                        c_approx: null,
                        internal_min: null,
                        internal_max: null,
                        c_text: '',
                      },
                    ])
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-700"
                >
                  <Plus className="w-3 h-3 text-[#4F46E5]" /> Thêm nguyên tố
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-[11px] border-collapse">
                <thead>
                  <tr className="text-left text-slate-600 border-b border-slate-200">
                    <th className="py-1.5 pr-2">Nguyên tố</th>
                    <th className="py-1.5 px-2">Min chuẩn (%)</th>
                    <th className="py-1.5 px-2">Max chuẩn (%)</th>
                    <th className="py-1.5 px-2 text-emerald-800">Min nội bộ lò (%)</th>
                    <th className="py-1.5 px-2 text-emerald-800">Max nội bộ lò (%)</th>
                    <th className="py-1.5 px-2">Ghi chú</th>
                    <th className="py-1.5 pl-2 w-8" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {formChemRows.map((row, idx) => (
                    <tr key={idx}>
                      <td className="py-1 pr-2">
                        <input
                          list="common-chem-elements-list"
                          value={row.element}
                          onChange={(e) =>
                            setFormChemRows((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, element: e.target.value } : item,
                              ),
                            )
                          }
                          placeholder="C, Si..."
                          className="w-20 border border-slate-300 rounded px-2 py-1 font-mono font-bold bg-white"
                        />
                      </td>
                      <td className="py-1 px-2">
                        <input
                          type="number"
                          step="any"
                          value={row.c_min ?? ''}
                          onChange={(e) =>
                            setFormChemRows((prev) =>
                              prev.map((item, i) =>
                                i === idx
                                  ? {
                                      ...item,
                                      c_min: e.target.value === '' ? null : Number(e.target.value),
                                    }
                                  : item,
                              ),
                            )
                          }
                          className="w-24 border border-slate-300 rounded px-2 py-1 font-mono bg-white"
                        />
                      </td>
                      <td className="py-1 px-2">
                        <input
                          type="number"
                          step="any"
                          value={row.c_max ?? ''}
                          onChange={(e) =>
                            setFormChemRows((prev) =>
                              prev.map((item, i) =>
                                i === idx
                                  ? {
                                      ...item,
                                      c_max: e.target.value === '' ? null : Number(e.target.value),
                                    }
                                  : item,
                              ),
                            )
                          }
                          className="w-24 border border-slate-300 rounded px-2 py-1 font-mono bg-white"
                        />
                      </td>
                      <td className="py-1 px-2">
                        <input
                          type="number"
                          step="any"
                          value={row.internal_min ?? ''}
                          onChange={(e) =>
                            setFormChemRows((prev) =>
                              prev.map((item, i) =>
                                i === idx
                                  ? {
                                      ...item,
                                      internal_min:
                                        e.target.value === '' ? null : Number(e.target.value),
                                    }
                                  : item,
                              ),
                            )
                          }
                          className="w-24 border border-emerald-300 rounded px-2 py-1 font-mono bg-white"
                        />
                      </td>
                      <td className="py-1 px-2">
                        <input
                          type="number"
                          step="any"
                          value={row.internal_max ?? ''}
                          onChange={(e) =>
                            setFormChemRows((prev) =>
                              prev.map((item, i) =>
                                i === idx
                                  ? {
                                      ...item,
                                      internal_max:
                                        e.target.value === '' ? null : Number(e.target.value),
                                    }
                                  : item,
                              ),
                            )
                          }
                          className="w-24 border border-emerald-300 rounded px-2 py-1 font-mono bg-white"
                        />
                      </td>
                      <td className="py-1 px-2">
                        <input
                          value={row.c_text}
                          onChange={(e) =>
                            setFormChemRows((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, c_text: e.target.value } : item,
                              ),
                            )
                          }
                          placeholder="Tùy chọn"
                          className="w-full min-w-[110px] border border-slate-300 rounded px-2 py-1 bg-white"
                        />
                      </td>
                      <td className="py-1 pl-2 text-right">
                        <button
                          type="button"
                          onClick={() =>
                            setFormChemRows((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="text-slate-400 hover:text-rose-600 p-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <datalist id="common-chem-elements-list">
              {elementList.map((el) => (
                <option key={el} value={el} />
              ))}
            </datalist>
          </div>

          {/* BẢNG NHẬP CƠ TÍNH */}
          <div className="border border-slate-200 rounded-xl p-3.5 bg-slate-50/60 space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="font-bold text-slate-800">
                2. Chỉ tiêu cơ tính &amp; Độ cứng
              </div>
              <button
                type="button"
                onClick={() =>
                  setFormMechRows((prev) => [
                    ...prev,
                    {
                      dimen: '',
                      y_min: null,
                      y_max: null,
                      t_min: null,
                      t_max: null,
                      e_min: null,
                      i_min: null,
                      hardness: '',
                    },
                  ])
                }
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-700"
              >
                <Plus className="w-3 h-3 text-[#4F46E5]" /> Thêm dòng cơ tính
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-[11px] border-collapse">
                <thead>
                  <tr className="text-left text-slate-600 border-b border-slate-200">
                    <th className="py-1.5 pr-2">Quy cách mẫu / Trạng thái</th>
                    <th className="py-1.5 px-2">Re Min (MPa)</th>
                    <th className="py-1.5 px-2">Rm Min (MPa)</th>
                    <th className="py-1.5 px-2">Rm Max (MPa)</th>
                    <th className="py-1.5 px-2">A5 Min (%)</th>
                    <th className="py-1.5 px-2">KV Min (J)</th>
                    <th className="py-1.5 px-2">Độ cứng (HB / HRC)</th>
                    <th className="py-1.5 pl-2 w-8" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {formMechRows.map((row, idx) => (
                    <tr key={idx}>
                      <td className="py-1 pr-2">
                        <input
                          value={row.dimen}
                          onChange={(e) =>
                            setFormMechRows((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, dimen: e.target.value } : item,
                              ),
                            )
                          }
                          placeholder="VD: Thường hóa, Ø25..."
                          className="w-40 border border-slate-300 rounded px-2 py-1 bg-white"
                        />
                      </td>
                      <td className="py-1 px-2">
                        <input
                          type="number"
                          step="any"
                          value={row.y_min ?? ''}
                          onChange={(e) =>
                            setFormMechRows((prev) =>
                              prev.map((item, i) =>
                                i === idx
                                  ? {
                                      ...item,
                                      y_min: e.target.value === '' ? null : Number(e.target.value),
                                    }
                                  : item,
                              ),
                            )
                          }
                          className="w-20 border border-slate-300 rounded px-2 py-1 font-mono bg-white"
                        />
                      </td>
                      <td className="py-1 px-2">
                        <input
                          type="number"
                          step="any"
                          value={row.t_min ?? ''}
                          onChange={(e) =>
                            setFormMechRows((prev) =>
                              prev.map((item, i) =>
                                i === idx
                                  ? {
                                      ...item,
                                      t_min: e.target.value === '' ? null : Number(e.target.value),
                                    }
                                  : item,
                              ),
                            )
                          }
                          className="w-20 border border-slate-300 rounded px-2 py-1 font-mono bg-white"
                        />
                      </td>
                      <td className="py-1 px-2">
                        <input
                          type="number"
                          step="any"
                          value={row.t_max ?? ''}
                          onChange={(e) =>
                            setFormMechRows((prev) =>
                              prev.map((item, i) =>
                                i === idx
                                  ? {
                                      ...item,
                                      t_max: e.target.value === '' ? null : Number(e.target.value),
                                    }
                                  : item,
                              ),
                            )
                          }
                          className="w-20 border border-slate-300 rounded px-2 py-1 font-mono bg-white"
                        />
                      </td>
                      <td className="py-1 px-2">
                        <input
                          type="number"
                          step="any"
                          value={row.e_min ?? ''}
                          onChange={(e) =>
                            setFormMechRows((prev) =>
                              prev.map((item, i) =>
                                i === idx
                                  ? {
                                      ...item,
                                      e_min: e.target.value === '' ? null : Number(e.target.value),
                                    }
                                  : item,
                              ),
                            )
                          }
                          className="w-16 border border-slate-300 rounded px-2 py-1 font-mono bg-white"
                        />
                      </td>
                      <td className="py-1 px-2">
                        <input
                          type="number"
                          step="any"
                          value={row.i_min ?? ''}
                          onChange={(e) =>
                            setFormMechRows((prev) =>
                              prev.map((item, i) =>
                                i === idx
                                  ? {
                                      ...item,
                                      i_min: e.target.value === '' ? null : Number(e.target.value),
                                    }
                                  : item,
                              ),
                            )
                          }
                          className="w-16 border border-slate-300 rounded px-2 py-1 font-mono bg-white"
                        />
                      </td>
                      <td className="py-1 px-2">
                        <input
                          value={row.hardness}
                          onChange={(e) =>
                            setFormMechRows((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, hardness: e.target.value } : item,
                              ),
                            )
                          }
                          placeholder="VD: 180-220 HB"
                          className="w-32 border border-slate-300 rounded px-2 py-1 bg-white"
                        />
                      </td>
                      <td className="py-1 pl-2 text-right">
                        <button
                          type="button"
                          onClick={() =>
                            setFormMechRows((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="text-slate-400 hover:text-rose-600 p-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setShowWriteForm(false)}
              className="px-3.5 py-1.5 rounded-lg border border-slate-300 text-slate-700 font-semibold hover:bg-slate-50"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={savingForm}
              className="bg-[#4F46E5] hover:bg-[#4338CA] disabled:opacity-60 text-white font-semibold px-4 py-1.5 rounded-lg"
            >
              {savingForm
                ? 'Đang lưu...'
                : editingVkKey != null
                  ? 'Lưu cập nhật mác nội bộ'
                  : 'Lưu vào Danh mục Mác Nội bộ'}
            </button>
          </div>
        </form>
      )}

      {/* ==================================================================== */}
      {/* KHUNG CHÍNH: CHẾ ĐỘ TRA CỨU / QUANG PHỔ / SO SÁNH + TOOLBAR          */}
      {/* ==================================================================== */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-visible">
        {/* THANH CHUYỂN CHẾ ĐỘ & TOOLBAR CHUẨN NCCN */}
        <div className="p-3.5 sm:p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex flex-wrap items-center bg-[#F9FAFB] border border-[#EAECF0] rounded-lg p-0.5 gap-0.5 text-xs w-full xl:w-auto">
            <button
              type="button"
              onClick={() => {
                setMode('internal');
                setPage(1);
              }}
              className={`min-h-[44px] md:min-h-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md font-semibold transition ${
                mode === 'internal'
                  ? 'bg-[#4F46E5] text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
              Mác Nội bộ NCCN ({meta?.internal_materials ?? 0})
            </button>

            <button
              type="button"
              onClick={() => {
                setMode('international');
                setPage(1);
              }}
              className={`min-h-[44px] md:min-h-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md font-semibold transition ${
                mode === 'international'
                  ? 'bg-[#4F46E5] text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Database className="w-3.5 h-3.5 shrink-0" />
              Tra cứu &amp; Quy đổi Quốc tế ({(meta?.total_materials ?? 0).toLocaleString('vi-VN')})
            </button>

            <button
              type="button"
              onClick={() => setMode('spectrometer')}
              className={`min-h-[44px] md:min-h-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md font-semibold transition ${
                mode === 'spectrometer'
                  ? 'bg-[#4F46E5] text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <FlaskConical className="w-3.5 h-3.5 shrink-0" />
              Đối sánh Quang phổ Lò nấu
            </button>

            <button
              type="button"
              onClick={() => setMode('compare')}
              className={`min-h-[44px] md:min-h-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md font-semibold transition ${
                mode === 'compare'
                  ? 'bg-[#4F46E5] text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <GitCompare className="w-3.5 h-3.5 shrink-0" />
              So sánh Đối chiếu ({compareKeys.length}/6)
            </button>
          </div>

          {/* TOOLBAR BÊN PHẢI ĐỒNG BỘ CÁC DANH MỤC HIỆN CÓ */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <button
              type="button"
              disabled={loadingList || busyAction}
              onClick={() => Promise.all([loadMeta(), loadCatalogList()]).catch(console.error)}
              className="min-h-[44px] md:min-h-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-700"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingList ? 'animate-spin' : ''}`} />
              Làm mới
            </button>

            <a
              href={VICO_GSHEET_URL}
              target="_blank"
              rel="noreferrer"
              className="min-h-[44px] md:min-h-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-700"
              title="Mở bảng Google Sheet gốc NCCN-Vật liệu - Mác thép"
            >
              Sheet gốc
              <ExternalLink className="w-3.5 h-3.5 text-slate-500" />
            </a>

            {canManage && (
              <>
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={handleSyncGoogleSheet}
                  className="min-h-[44px] md:min-h-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-indigo-200 bg-[#EEF2FF] hover:bg-indigo-100 disabled:opacity-60 text-[#4338CA] font-semibold transition"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${busyAction ? 'animate-spin' : ''}`} />
                  Đồng bộ Sheet
                </button>

                <input
                  ref={excelInputRef}
                  type="file"
                  accept=".xlsx,.xls"
                  className="hidden"
                  onChange={(e) => handleImportExcelFile(e.target.files?.[0] || null)}
                />
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={handleDownloadTemplate}
                  title="Tải file Excel mẫu để điền Mác vật liệu nội bộ rồi Import"
                  className="min-h-[44px] md:min-h-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-60 text-slate-700 font-semibold transition"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                  Tải file mẫu
                </button>
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={() => excelInputRef.current?.click()}
                  className="min-h-[44px] md:min-h-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-60 text-slate-700 font-semibold transition"
                >
                  <Upload className="w-3.5 h-3.5 text-[#4F46E5]" />
                  Import Excel
                </button>
              </>
            )}

            <button
              type="button"
              disabled={busyAction}
              onClick={() => handleExportExcel()}
              className="min-h-[44px] md:min-h-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-60 text-slate-700 font-semibold transition"
            >
              <Download className="w-3.5 h-3.5 text-emerald-600" />
              Export Excel
            </button>

            {canManage && (
              <button
                type="button"
                onClick={() =>
                  showWriteForm ? setShowWriteForm(false) : openBlankCreateForm()
                }
                className="min-h-[44px] md:min-h-0 bg-[#4F46E5] hover:bg-[#4338CA] text-white font-semibold px-3.5 py-1.5 rounded-lg inline-flex items-center gap-1.5 shadow-2xs transition"
              >
                <Plus className="w-3.5 h-3.5" />
                Thêm mác nội bộ
              </button>
            )}
          </div>
        </div>

        {/* ================================================================== */}
        {/* CHẾ ĐỘ 1 & 2: DANH MỤC MÁC NỘI BỘ & TRA CỨU QUỐC TẾ (40.852 MÁC)   */}
        {/* ================================================================== */}
        {(mode === 'internal' || mode === 'international') && (
          <>
            <div className="px-3.5 sm:px-4 py-3 bg-slate-50/70 border-b border-slate-200 space-y-2.5 text-xs">
              <div className="flex flex-wrap items-end gap-2.5">
                {mode === 'internal' ? (
                  <div className="w-full sm:w-auto">
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Phân nhóm NCCN
                    </label>
                    <select
                      value={selectedSubgroup}
                      onChange={(e) => {
                        setSelectedSubgroup(e.target.value);
                        setPage(1);
                      }}
                      className="border border-slate-300 rounded-lg px-2.5 py-2 md:py-1.5 font-medium bg-white text-slate-900 w-full sm:w-auto sm:max-w-[260px]"
                    >
                      <option value="">
                        Tất cả phân nhóm NCCN ({meta?.internal_materials ?? 0})
                      </option>
                      {(meta?.internal_subgroups ?? []).map((sg) => (
                        <option key={sg.name} value={sg.name}>
                          {sg.name} ({sg.count})
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <div className="w-full sm:w-auto">
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Bộ tiêu chuẩn ({meta?.standards.length ?? 37})
                    </label>
                    <select
                      value={selectedStandard}
                      onChange={(e) => {
                        setSelectedStandard(e.target.value);
                        setPage(1);
                      }}
                      className="border border-slate-300 rounded-lg px-2.5 py-2 md:py-1.5 font-medium bg-white text-slate-900 w-full sm:w-auto sm:max-w-[230px]"
                    >
                      <option value="">Tất cả tiêu chuẩn</option>
                      {(meta?.standards ?? []).map((s) => (
                        <option key={s.standard} value={s.standard}>
                          {s.standard} — {s.country} ({s.mat_count})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="w-full sm:w-auto">
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Nhóm vật liệu
                  </label>
                  <select
                    value={selectedGrpCode}
                    onChange={(e) => {
                      setSelectedGrpCode(e.target.value === '' ? '' : Number(e.target.value));
                      setPage(1);
                    }}
                    className="border border-slate-300 rounded-lg px-2.5 py-2 md:py-1.5 font-medium bg-white text-slate-900 w-full sm:w-auto sm:max-w-[240px]"
                  >
                    <option value="">Tất cả nhóm thép &amp; gang</option>
                    {(meta?.steel_groups ?? []).map((g) => (
                      <option key={g.grp_code} value={g.grp_code}>
                        Nhóm {g.grp_code} — {g.grp_desc_vi} ({g.mat_count})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="w-full sm:w-auto">
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Liên kết SP QMS
                  </label>
                  <select
                    value={onlyQmsLinked ? 'LINKED' : 'ALL'}
                    onChange={(e) => {
                      setOnlyQmsLinked(e.target.value === 'LINKED');
                      setPage(1);
                    }}
                    className="border border-slate-300 rounded-lg px-2.5 py-2 md:py-1.5 font-medium bg-white text-slate-900 w-full sm:w-auto"
                  >
                    <option value="ALL">Tất cả mác</option>
                    <option value="LINKED">
                      Đang gắn mã SP chuẩn ({meta?.qms_linked_grade_count ?? 0})
                    </option>
                  </select>
                </div>

                <div className="w-full sm:w-auto">
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Tìm kiếm nhanh mác / thành phần
                  </label>
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-[15px] md:top-2" />
                    <input
                      value={searchInput}
                      onChange={(e) => setSearchInput(e.target.value)}
                      placeholder="VD: SCW480, WCB, FCD450, SUS304, Cr27..."
                      className="border border-slate-300 rounded-lg pl-8 pr-2.5 py-2 md:py-1.5 bg-white w-full sm:w-64"
                    />
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setShowAdvancedMech((prev) => !prev)}
                  className={`min-h-[44px] md:min-h-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border font-semibold transition ${
                    showAdvancedMech
                      ? 'border-[#4F46E5] bg-[#EEF2FF] text-[#4338CA]'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  Lọc cơ tính &amp; nhiệt luyện
                </button>

                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={resetAllFilters}
                    className="min-h-[44px] md:min-h-0 text-xs font-semibold text-[#4F46E5] hover:underline py-1.5 px-1"
                  >
                    Xóa lọc
                  </button>
                )}
              </div>

              {showAdvancedMech && (
                <div className="pt-2 border-t border-slate-200 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Re tối thiểu (MPa)
                    </label>
                    <input
                      type="number"
                      value={yMin}
                      onChange={(e) => {
                        setYMin(e.target.value);
                        setPage(1);
                      }}
                      placeholder="≥ MPa"
                      className="w-full border border-slate-300 rounded-lg px-2.5 py-1 bg-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Rm tối thiểu (MPa)
                    </label>
                    <input
                      type="number"
                      value={tMin}
                      onChange={(e) => {
                        setTMin(e.target.value);
                        setPage(1);
                      }}
                      placeholder="≥ MPa"
                      className="w-full border border-slate-300 rounded-lg px-2.5 py-1 bg-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Rm tối đa (MPa)
                    </label>
                    <input
                      type="number"
                      value={tMax}
                      onChange={(e) => {
                        setTMax(e.target.value);
                        setPage(1);
                      }}
                      placeholder="≤ MPa"
                      className="w-full border border-slate-300 rounded-lg px-2.5 py-1 bg-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Giãn dài A5 (%)
                    </label>
                    <input
                      type="number"
                      value={eMin}
                      onChange={(e) => {
                        setEMin(e.target.value);
                        setPage(1);
                      }}
                      placeholder="≥ %"
                      className="w-full border border-slate-300 rounded-lg px-2.5 py-1 bg-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Va đập KV (J)
                    </label>
                    <input
                      type="number"
                      value={iMin}
                      onChange={(e) => {
                        setIMin(e.target.value);
                        setPage(1);
                      }}
                      placeholder="≥ J"
                      className="w-full border border-slate-300 rounded-lg px-2.5 py-1 bg-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Độ cứng (HB/HRC)
                    </label>
                    <input
                      value={hardnessQ}
                      onChange={(e) => {
                        setHardnessQ(e.target.value);
                        setPage(1);
                      }}
                      placeholder="VD: HRC, 200..."
                      className="w-full border border-slate-300 rounded-lg px-2.5 py-1 bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Nhiệt luyện / Đúc
                    </label>
                    <input
                      value={htQ}
                      onChange={(e) => {
                        setHtQ(e.target.value);
                        setPage(1);
                      }}
                      placeholder="VD: tôi, ram, LFC..."
                      className="w-full border border-slate-300 rounded-lg px-2.5 py-1 bg-white"
                    />
                  </div>
                </div>
              )}
            </div>

            {isMobile ? (
              <div className="p-3 space-y-3 text-xs">
                {loadingList ? (
                  <div className="py-10 text-center text-slate-400">
                    Đang tải dữ liệu danh mục mác vật liệu...
                  </div>
                ) : listData.items.length === 0 ? (
                  <div className="py-10 text-center text-slate-400">
                    Không tìm thấy mác vật liệu nào khớp với điều kiện lọc hiện tại.
                  </div>
                ) : (
                  listData.items.map((item) => {
                    const inCompare = compareKeys.includes(item.vk_key);
                    return (
                      <div
                        key={item.vk_key}
                        className="rounded-xl border border-slate-200 p-3.5 bg-white space-y-2.5 shadow-2xs"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => openMaterialDetail(item.vk_key)}
                                className="vico-hit font-mono font-bold text-sm text-[#4F46E5] hover:underline text-left whitespace-normal break-words leading-snug"
                              >
                                {item.material}
                              </button>
                              {item.is_internal === 1 && (
                                <span className="px-1.5 py-0.5 rounded bg-[#EEF2FF] text-[#4338CA] font-semibold text-[10px]">
                                  NỘI BỘ
                                </span>
                              )}
                            </div>
                            {item.internal_code && (
                              <div className="text-[11px] font-mono text-slate-400 mt-0.5">
                                {item.internal_code}
                              </div>
                            )}
                          </div>
                          <div className="text-right shrink-0">
                            <span className="font-mono font-semibold bg-slate-100 text-slate-800 px-2 py-0.5 rounded">
                              {item.standard}
                            </span>
                            {item.country && (
                              <div className="text-[11px] text-slate-500 mt-0.5 whitespace-normal break-words leading-snug">
                                {item.country}
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="space-y-1">
                          <div className="font-semibold text-slate-800 whitespace-normal break-words leading-snug">
                            {item.subgroup || item.grp_desc_vi || '—'}
                          </div>
                          <div className="text-[11px] text-slate-500 whitespace-normal break-words leading-snug">
                            Nhóm {item.grp_code}: {item.grp_desc_vi}
                          </div>
                        </div>

                        <div className="bg-slate-50 rounded-lg border border-slate-200 p-2.5 space-y-1 text-[11px]">
                          <div className="font-mono text-slate-700 whitespace-normal break-words leading-snug">
                            <span className="font-sans font-semibold text-slate-500">Hóa học: </span>
                            {item.chem_preview || 'Xem chi tiết quy đổi'}
                          </div>
                          <div className="text-slate-700 whitespace-normal break-words leading-snug">
                            <span className="font-semibold text-slate-500">Cơ tính: </span>
                            {item.mech_preview || item.application || '—'}
                          </div>
                        </div>

                        {item.qms_product_count > 0 && (
                          <div>
                            <button
                              type="button"
                              onClick={() =>
                                onJumpToProductsByGrade(item.qms_matched_grade || item.material)
                              }
                              className="min-h-[36px] inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 font-semibold transition"
                            >
                              {item.qms_product_count} mã SP QMS
                            </button>
                          </div>
                        )}

                        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100">
                          <button
                            type="button"
                            onClick={() => openMaterialDetail(item.vk_key)}
                            className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-1 font-semibold text-[#4338CA] bg-[#EEF2FF] hover:bg-indigo-100 px-2.5 py-1.5 rounded-lg transition"
                          >
                            Chi tiết
                          </button>

                          <button
                            type="button"
                            onClick={() => toggleCompareKey(item.vk_key)}
                            className={`min-h-[44px] flex-1 inline-flex items-center justify-center gap-1 font-semibold px-2.5 py-1.5 rounded-lg border transition ${
                              inCompare
                                ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                                : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            <GitCompare className="w-3.5 h-3.5" />
                            {inCompare ? 'Đã chọn' : 'So sánh'}
                          </button>

                          {canManage && item.is_internal === 1 && (
                            <>
                              <button
                                type="button"
                                onClick={() => openEditInternalGrade(item.vk_key)}
                                className="min-h-[44px] inline-flex items-center justify-center gap-1 font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 px-3 py-1.5 rounded-lg transition"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                                Sửa
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteInternalGrade(item)}
                                aria-label={`Xóa ${item.material}`}
                                className="min-h-[44px] inline-flex items-center justify-center gap-1 font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 px-3 py-1.5 rounded-lg transition"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}

                          {canManage && item.is_internal !== 1 && (
                            <button
                              type="button"
                              onClick={() => openCloneToInternal(item.vk_key)}
                              className="min-h-[44px] inline-flex items-center justify-center gap-1 font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 px-3 py-1.5 rounded-lg transition"
                            >
                              <Copy className="w-3.5 h-3.5" />
                              Nhân bản
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            ) : (
            <div className="overflow-x-auto">
              <table className="vico-table-fit w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-100/90 text-slate-700 border-b border-slate-200 text-left">
                    <th className="py-2.5 px-3 font-bold whitespace-nowrap">Mác vật liệu</th>
                    <th className="py-2.5 px-3 font-bold whitespace-nowrap">Bộ tiêu chuẩn</th>
                    <th className="py-2.5 px-3 font-bold whitespace-nowrap">
                      Nhóm &amp; Phân nhóm NCCN
                    </th>
                    <th className="py-2.5 px-3 font-bold whitespace-nowrap">
                      Thành phần hóa học (%)
                    </th>
                    <th className="py-2.5 px-3 font-bold whitespace-nowrap">
                      Cơ tính / Độ cứng
                    </th>
                    <th className="py-2.5 px-3 font-bold whitespace-nowrap">Mã SP QMS</th>
                    <th className="py-2.5 px-3 font-bold text-right whitespace-nowrap sticky right-0 z-20 bg-slate-100 dark:bg-[#1E2430] border-l border-slate-200/80 shadow-[-4px_0_8px_-4px_rgba(15,23,42,0.08)]">
                      Thao tác
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loadingList ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-slate-400">
                        Đang tải dữ liệu danh mục mác vật liệu...
                      </td>
                    </tr>
                  ) : listData.items.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-slate-400">
                        Không tìm thấy mác vật liệu nào khớp với điều kiện lọc hiện tại.
                      </td>
                    </tr>
                  ) : (
                    listData.items.map((item) => {
                      const inCompare = compareKeys.includes(item.vk_key);
                      return (
                        <tr
                          key={item.vk_key}
                          className="hover:bg-slate-50/80 transition-colors"
                        >
                          <td className="py-2.5 px-3 whitespace-normal break-words leading-snug">
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                onClick={() => openMaterialDetail(item.vk_key)}
                                className="vico-hit font-mono font-bold text-[#4F46E5] hover:text-[#4338CA] hover:underline text-left"
                              >
                                {item.material}
                              </button>
                              {item.is_internal === 1 && (
                                <span className="px-1.5 py-0.5 rounded bg-[#EEF2FF] text-[#4338CA] font-semibold text-[10px]">
                                  NỘI BỘ
                                </span>
                              )}
                            </div>
                            {item.internal_code && (
                              <div className="text-[11px] font-mono text-slate-400">
                                {item.internal_code}
                              </div>
                            )}
                          </td>

                          <td className="py-2.5 px-3 whitespace-normal break-words leading-snug">
                            <span className="font-mono font-semibold bg-slate-100 text-slate-800 px-2 py-0.5 rounded">
                              {item.standard}
                            </span>
                            {item.country && (
                              <div
                                className="text-[11px] text-slate-500 mt-0.5 whitespace-normal break-words leading-snug"
                                title={item.country}
                              >
                                {item.country}
                              </div>
                            )}
                          </td>

                          <td className="py-2.5 px-3 min-w-[140px]">
                            <div
                              className="font-semibold text-slate-800 whitespace-normal break-words leading-snug"
                              title={item.subgroup || item.grp_desc_vi}
                            >
                              {item.subgroup || item.grp_desc_vi || '—'}
                            </div>
                            <div className="text-[11px] text-slate-500 whitespace-normal break-words leading-snug mt-0.5">
                              Nhóm {item.grp_code}: {item.grp_desc_vi}
                            </div>
                          </td>

                          <td
                            className="py-2.5 px-3 font-mono text-[11px] text-slate-700 min-w-[170px] whitespace-normal break-words leading-snug"
                            title={item.chem_preview || item.casting_notes || ''}
                          >
                            {item.chem_preview || (
                              <span className="font-sans text-slate-400">
                                Xem chi tiết quy đổi
                              </span>
                            )}
                          </td>

                          <td
                            className="py-2.5 px-3 text-[11px] text-slate-700 min-w-[130px] whitespace-normal break-words leading-snug"
                            title={item.mech_preview || item.application || ''}
                          >
                            {item.mech_preview || item.application || '—'}
                          </td>

                          <td className="py-2.5 px-3 whitespace-nowrap">
                            {item.qms_product_count > 0 ? (
                              <button
                                type="button"
                                onClick={() =>
                                  onJumpToProductsByGrade(
                                    item.qms_matched_grade || item.material,
                                  )
                                }
                                title=" Bấm để mở danh sách Sản phẩm đang dùng mác này"
                                className="vico-hit inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 font-semibold transition"
                              >
                                {item.qms_product_count} mã SP
                              </button>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>

                          <td className="py-2 px-3 text-right whitespace-nowrap sticky right-0 z-10 bg-white dark:bg-[#161B26] border-l border-slate-200/80 shadow-[-4px_0_8px_-4px_rgba(15,23,42,0.08)]">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => openMaterialDetail(item.vk_key)}
                                className="inline-flex items-center gap-1 font-semibold text-[#4338CA] bg-[#EEF2FF] hover:bg-indigo-100 px-2.5 py-1 rounded-md transition"
                              >
                                Chi tiết
                              </button>

                              <button
                                type="button"
                                onClick={() => toggleCompareKey(item.vk_key)}
                                className={`inline-flex items-center gap-1 font-semibold px-2 py-1 rounded-md border transition ${
                                  inCompare
                                    ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                                    : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                                }`}
                                title="Đưa vào bảng So sánh đối chiếu (tối đa 6 mác)"
                              >
                                <GitCompare className="w-3 h-3" />
                                {inCompare ? 'Đã chọn' : 'So sánh'}
                              </button>

                              {canManage && item.is_internal === 1 && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => openEditInternalGrade(item.vk_key)}
                                    className="inline-flex items-center gap-1 font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 px-2 py-1 rounded-md transition"
                                  >
                                    <Pencil className="w-3 h-3" />
                                    Sửa
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteInternalGrade(item)}
                                    className="inline-flex items-center gap-1 font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 px-2 py-1 rounded-md transition"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </button>
                                </>
                              )}

                              {canManage && item.is_internal !== 1 && (
                                <button
                                  type="button"
                                  onClick={() => openCloneToInternal(item.vk_key)}
                                  title="Nhân bản mác chuẩn quốc tế này sang Mác Nội bộ VICO"
                                  className="inline-flex items-center gap-1 font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 px-2 py-1 rounded-md transition"
                                >
                                  <Copy className="w-3 h-3" />
                                  Nhân bản
                                </button>
                              )}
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

            {/* PHÂN TRANG */}
            <div className="px-4 py-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
              <div>
                Hiển thị{' '}
                <strong className="text-slate-900">
                  {listData.total === 0 ? 0 : (page - 1) * pageSize + 1}–
                  {Math.min(page * pageSize, listData.total)}
                </strong>{' '}
                trên tổng số{' '}
                <strong className="text-slate-900">
                  {listData.total.toLocaleString('vi-VN')}
                </strong>{' '}
                mác vật liệu
              </div>

              <div className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="min-h-[44px] md:min-h-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40 font-semibold text-slate-700"
                >
                  <ChevronLeft className="w-3.5 h-3.5" /> Trước
                </button>
                <span className="px-2 font-semibold text-slate-800 tabular-nums">
                  Trang {page} / {totalPages.toLocaleString('vi-VN')}
                </span>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="min-h-[44px] md:min-h-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40 font-semibold text-slate-700"
                >
                  Sau <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </>
        )}

        {/* ================================================================== */}
        {/* CHẾ ĐỘ 3: ĐỐI SÁNH QUANG PHỔ LÒ NẤU                                */}
        {/* ================================================================== */}
        {mode === 'spectrometer' && (
          <div className="p-4 space-y-4 text-xs">
            <div className="bg-slate-50 rounded-xl border border-slate-200 p-4 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="font-bold text-slate-900 text-sm">
                    Nhập kết quả phân tích thành phần hóa học mẫu lò (% khối lượng)
                  </h4>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Hệ thống tự động chấm điểm trọng số các nguyên tố chính (C, Si, Mn, Cr, Ni, Mo, Mg) trên 40.852 mác chuẩn &amp; nội bộ VICO.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {SPECTROMETER_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => {
                        setSpecInputs(preset.values);
                        setSpecGrpCode(preset.grpCode ?? '');
                        runSpectrometerMatch(preset.values, preset.grpCode ?? '');
                      }}
                      className="px-2.5 py-1 rounded-lg border border-indigo-200 bg-[#EEF2FF] hover:bg-indigo-100 text-[#4338CA] font-semibold transition"
                    >
                      {preset.label}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => {
                      setSpecInputs({});
                      setSpecResult(null);
                    }}
                    className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-600 font-semibold"
                  >
                    Xóa trắng
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-3 sm:grid-cols-6 lg:grid-cols-9 gap-2.5">
                {elementList.map((el) => {
                  const hasVal = Boolean(specInputs[el]?.trim());
                  return (
                    <div
                      key={el}
                      className={`rounded-lg border p-2 transition ${
                        hasVal
                          ? 'border-[#4F46E5] bg-[#EEF2FF]/40'
                          : 'border-slate-200 bg-white'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-1">
                        <span className="font-mono font-bold text-slate-800">{el}</span>
                        <span className="text-[10px] text-slate-400">%</span>
                      </div>
                      <input
                        type="number"
                        step="any"
                        min="0"
                        value={specInputs[el] || ''}
                        onChange={(e) =>
                          setSpecInputs((prev) => ({ ...prev, [el]: e.target.value }))
                        }
                        placeholder="—"
                        className="w-full border border-slate-300 rounded px-2 py-1 font-mono text-xs bg-white"
                      />
                    </div>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-end justify-between gap-3 pt-2 border-t border-slate-200">
                <div className="flex flex-wrap items-end gap-3 w-full lg:w-auto">
                  <div className="w-full sm:w-auto">
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Dung sai mở rộng
                    </label>
                    <select
                      value={specTolPct}
                      onChange={(e) => setSpecTolPct(e.target.value)}
                      className="w-full sm:w-auto border border-slate-300 rounded-lg px-2.5 py-2 md:py-1.5 bg-white font-medium"
                    >
                      <option value="10">Chặt (±10%)</option>
                      <option value="15">Tiêu chuẩn (±15%)</option>
                      <option value="25">Mở rộng (±25%)</option>
                    </select>
                  </div>

                  <div className="w-full sm:w-auto">
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Giới hạn Tiêu chuẩn
                    </label>
                    <select
                      value={specStandard}
                      onChange={(e) => setSpecStandard(e.target.value)}
                      className="w-full sm:w-auto border border-slate-300 rounded-lg px-2.5 py-2 md:py-1.5 bg-white font-medium sm:max-w-[200px]"
                    >
                      <option value="">Tất cả tiêu chuẩn</option>
                      {(meta?.standards ?? []).map((s) => (
                        <option key={s.standard} value={s.standard}>
                          {s.standard} — {s.country}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="w-full sm:w-auto">
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Giới hạn Nhóm vật liệu
                    </label>
                    <select
                      value={specGrpCode}
                      onChange={(e) =>
                        setSpecGrpCode(e.target.value === '' ? '' : Number(e.target.value))
                      }
                      className="w-full sm:w-auto border border-slate-300 rounded-lg px-2.5 py-2 md:py-1.5 bg-white font-medium sm:max-w-[220px]"
                    >
                      <option value="">Tất cả nhóm vật liệu</option>
                      {(meta?.steel_groups ?? []).map((g) => (
                        <option key={g.grp_code} value={g.grp_code}>
                          Nhóm {g.grp_code} — {g.grp_desc_vi}
                        </option>
                      ))}
                    </select>
                  </div>

                  <label className="inline-flex items-center gap-2 font-semibold text-slate-700 py-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={specOnlyInternal}
                      onChange={(e) => setSpecOnlyInternal(e.target.checked)}
                    />
                    Chỉ dò trong Mác Nội bộ VICO
                  </label>
                </div>

                <button
                  type="button"
                  disabled={loadingSpec}
                  onClick={() => runSpectrometerMatch()}
                  className="min-h-[44px] md:min-h-0 w-full sm:w-auto justify-center bg-[#4F46E5] hover:bg-[#4338CA] disabled:opacity-60 text-white font-semibold px-4 py-2 rounded-lg inline-flex items-center gap-1.5 shadow-2xs"
                >
                  <FlaskConical className="w-4 h-4" />
                  {loadingSpec ? 'Đang chấm điểm quang phổ...' : 'Đối sánh mẫu quang phổ'}
                </button>
              </div>
            </div>

            {specResult && (
              <div className="space-y-2.5">
                <div className="text-xs text-slate-600 flex items-center justify-between">
                  <span>
                    Đã quét{' '}
                    <strong className="text-slate-900">
                      {specResult.total_evaluated.toLocaleString('vi-VN')}
                    </strong>{' '}
                    hồ sơ hóa học — Tìm thấy{' '}
                    <strong className="text-[#4F46E5]">{specResult.items.length}</strong> mác
                    tương thích cao nhất:
                  </span>
                </div>

                {isMobile ? (
                  <div className="space-y-2.5">
                    {specResult.items.length === 0 ? (
                      <div className="py-8 text-center text-slate-400 border border-slate-200 rounded-xl">
                        Không có mác nào đạt ngưỡng tương thích (≥ 40%) với mẫu hóa học trên.
                      </div>
                    ) : (
                      specResult.items.map((row) => (
                        <div
                          key={row.vk_key}
                          className="rounded-xl border border-slate-200 p-3.5 bg-white space-y-2.5 text-xs"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => openMaterialDetail(row.vk_key)}
                                  className="vico-hit font-mono font-bold text-sm text-[#4F46E5] hover:underline text-left whitespace-normal break-words leading-snug"
                                >
                                  {row.material}
                                </button>
                                {row.is_internal === 1 && (
                                  <span className="px-1.5 py-0.5 rounded bg-[#EEF2FF] text-[#4338CA] font-semibold text-[10px]">
                                    NỘI BỘ
                                  </span>
                                )}
                              </div>
                              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                                <span className="font-mono font-semibold bg-slate-100 px-2 py-0.5 rounded">
                                  {row.standard}
                                </span>
                                <span className="text-[11px] text-slate-500 whitespace-normal break-words leading-snug">
                                  {row.grp_desc_vi}
                                </span>
                              </div>
                            </div>

                            <div className="text-right shrink-0">
                              <span
                                className={`font-mono font-extrabold text-sm tabular-nums ${
                                  row.match_pct >= 92
                                    ? 'text-emerald-700'
                                    : row.match_pct >= 75
                                      ? 'text-[#4F46E5]'
                                      : 'text-amber-700'
                                }`}
                              >
                                {row.match_pct}%
                              </span>
                              <div className="w-20 h-1.5 bg-slate-200 rounded-full overflow-hidden mt-1">
                                <div
                                  className={`h-full rounded-full ${
                                    row.match_pct >= 92
                                      ? 'bg-emerald-500'
                                      : row.match_pct >= 75
                                        ? 'bg-[#4F46E5]'
                                        : 'bg-amber-500'
                                  }`}
                                  style={{ width: `${Math.min(100, row.match_pct)}%` }}
                                />
                              </div>
                            </div>
                          </div>

                          <div className="flex flex-wrap gap-1.5">
                            {row.elem_details.map((ed, i) => {
                              const chipCls =
                                ed.status === 'ok'
                                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                  : ed.status === 'low'
                                    ? 'bg-amber-50 text-amber-800 border-amber-200'
                                    : ed.status === 'missing'
                                      ? 'bg-slate-100 text-slate-600 border-slate-300'
                                      : 'bg-rose-50 text-rose-800 border-rose-200';
                              return (
                                <span
                                  key={`${ed.element}-${i}`}
                                  className={`inline-flex flex-wrap items-center gap-1 px-2 py-0.5 rounded border font-mono text-[11px] ${chipCls}`}
                                >
                                  <strong>{ed.element}</strong>: {ed.actual}%{' '}
                                  <span className="opacity-75">[{ed.range}]</span>
                                </span>
                              );
                            })}
                          </div>

                          <div className="flex items-center gap-2 pt-2 border-t border-slate-100">
                            <button
                              type="button"
                              onClick={() => openMaterialDetail(row.vk_key)}
                              className="min-h-[44px] flex-1 px-2.5 py-1.5 rounded-lg bg-[#EEF2FF] text-[#4338CA] font-semibold hover:bg-indigo-100"
                            >
                              Chi tiết
                            </button>
                            <button
                              type="button"
                              onClick={() => toggleCompareKey(row.vk_key)}
                              className="min-h-[44px] flex-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-700"
                            >
                              {compareKeys.includes(row.vk_key) ? 'Đã chọn' : '+ So sánh'}
                            </button>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                ) : (
                <div className="overflow-x-auto border border-slate-200 rounded-xl">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="bg-slate-100/90 text-slate-700 border-b border-slate-200 text-left">
                        <th className="py-2.5 px-3 font-bold whitespace-nowrap">Độ khớp</th>
                        <th className="py-2.5 px-3 font-bold whitespace-nowrap">Mác vật liệu</th>
                        <th className="py-2.5 px-3 font-bold whitespace-nowrap">
                          Tiêu chuẩn &amp; Nhóm
                        </th>
                        <th className="py-2.5 px-3 font-bold">
                          Đánh giá sai lệch từng nguyên tố
                        </th>
                        <th className="py-2.5 px-3 font-bold text-right whitespace-nowrap">
                          Thao tác
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {specResult.items.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="py-8 text-center text-slate-400">
                            Không có mác nào đạt ngưỡng tương thích (≥ 40%) với mẫu hóa học trên.
                          </td>
                        </tr>
                      ) : (
                        specResult.items.map((row) => (
                          <tr key={row.vk_key} className="hover:bg-slate-50/80">
                            <td className="py-2.5 px-3 whitespace-nowrap w-36">
                              <div className="flex items-center gap-2">
                                <span
                                  className={`font-mono font-extrabold text-sm tabular-nums ${
                                    row.match_pct >= 92
                                      ? 'text-emerald-700'
                                      : row.match_pct >= 75
                                        ? 'text-[#4F46E5]'
                                        : 'text-amber-700'
                                  }`}
                                >
                                  {row.match_pct}%
                                </span>
                              </div>
                              <div className="w-24 h-1.5 bg-slate-200 rounded-full overflow-hidden mt-1">
                                <div
                                  className={`h-full rounded-full ${
                                    row.match_pct >= 92
                                      ? 'bg-emerald-500'
                                      : row.match_pct >= 75
                                        ? 'bg-[#4F46E5]'
                                        : 'bg-amber-500'
                                  }`}
                                  style={{ width: `${Math.min(100, row.match_pct)}%` }}
                                />
                              </div>
                            </td>

                            <td className="py-2.5 px-3 whitespace-normal break-words leading-snug">
                              <button
                                type="button"
                                onClick={() => openMaterialDetail(row.vk_key)}
                                className="vico-hit font-mono font-bold text-[#4F46E5] hover:underline text-left"
                              >
                                {row.material}
                              </button>
                              {row.is_internal === 1 && (
                                <span className="ml-1.5 px-1.5 py-0.5 rounded bg-[#EEF2FF] text-[#4338CA] font-semibold text-[10px]">
                                  NỘI BỘ
                                </span>
                              )}
                            </td>

                            <td className="py-2.5 px-3 whitespace-normal break-words leading-snug">
                              <span className="font-mono font-semibold bg-slate-100 px-2 py-0.5 rounded">
                                {row.standard}
                              </span>
                              <div className="text-[11px] text-slate-500 mt-0.5">
                                {row.grp_desc_vi}
                              </div>
                            </td>

                            <td className="py-2.5 px-3">
                              <div className="flex flex-wrap gap-1.5">
                                {row.elem_details.map((ed, i) => {
                                  const chipCls =
                                    ed.status === 'ok'
                                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                      : ed.status === 'low'
                                        ? 'bg-amber-50 text-amber-800 border-amber-200'
                                        : ed.status === 'missing'
                                          ? 'bg-slate-100 text-slate-600 border-slate-300'
                                          : 'bg-rose-50 text-rose-800 border-rose-200';
                                  return (
                                    <span
                                      key={`${ed.element}-${i}`}
                                      title={`${ed.note} (Chuẩn: ${ed.range})`}
                                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border font-mono text-[11px] ${chipCls}`}
                                    >
                                      <strong>{ed.element}</strong>: {ed.actual}%{' '}
                                      <span className="opacity-75">[{ed.range}]</span>
                                    </span>
                                  );
                                })}
                              </div>
                            </td>

                            <td className="py-2.5 px-3 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => openMaterialDetail(row.vk_key)}
                                  className="px-2.5 py-1 rounded-md bg-[#EEF2FF] text-[#4338CA] font-semibold hover:bg-indigo-100"
                                >
                                  Chi tiết
                                </button>
                                <button
                                  type="button"
                                  onClick={() => toggleCompareKey(row.vk_key)}
                                  className="px-2 py-1 rounded-md border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-700"
                                >
                                  {compareKeys.includes(row.vk_key) ? 'Đã chọn' : '+ So sánh'}
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* ================================================================== */}
        {/* CHẾ ĐỘ 4: SO SÁNH ĐỐI CHIẾU TỐI ĐA 6 MÁC                           */}
        {/* ================================================================== */}
        {mode === 'compare' && (
          <div className="p-4 space-y-4 text-xs">
            {compareKeys.length === 0 ? (
              <div className="py-12 text-center space-y-2 text-slate-500">
                <GitCompare className="w-8 h-8 text-slate-300 mx-auto" />
                <div className="font-semibold text-slate-700">
                  Chưa có mác vật liệu nào trong khay So sánh Đối chiếu
                </div>
                <div>
                  Hãy bấm nút <strong>So sánh</strong> ở danh sách Mác Nội bộ, Tra cứu Quốc tế hoặc Đối sánh Quang phổ (tối đa 6 mác cùng lúc).
                </div>
              </div>
            ) : loadingCompare || !compareData ? (
              <div className="py-10 text-center text-slate-400">
                Đang tải ma trận đối chiếu kỹ thuật...
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-xl p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    {compareData.materials.map((m) => (
                      <span
                        key={m.vk_key}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-slate-300 font-mono font-bold text-[#4F46E5]"
                      >
                        {m.material}
                        <span className="text-[10px] font-sans font-semibold text-slate-500">
                          ({m.standard})
                        </span>
                        <button
                          type="button"
                          onClick={() => toggleCompareKey(m.vk_key)}
                          className="vico-hit text-slate-400 hover:text-rose-600"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </span>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleExportExcel(compareKeys)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-700"
                    >
                      <Download className="w-3.5 h-3.5 text-emerald-600" />
                      Xuất Phiếu Excel
                    </button>
                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-700"
                    >
                      <Printer className="w-3.5 h-3.5 text-[#4F46E5]" />
                      In phiếu kỹ thuật
                    </button>
                    <button
                      type="button"
                      onClick={() => setCompareKeys([])}
                      className="px-3 py-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 font-semibold text-rose-700"
                    >
                      Xóa tất cả
                    </button>
                  </div>
                </div>

                <div className="overflow-x-auto border border-slate-200 rounded-xl">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="bg-slate-100 text-slate-800 border-b border-slate-200 text-left">
                        <th className="py-2.5 px-3 font-bold w-48">Chỉ tiêu kỹ thuật</th>
                        {compareData.materials.map((m) => (
                          <th key={m.vk_key} className="py-2.5 px-3 font-bold min-w-[180px]">
                            <button
                              type="button"
                              onClick={() => openMaterialDetail(m.vk_key)}
                              className="vico-hit font-mono text-sm text-[#4F46E5] hover:underline"
                            >
                              {m.material}
                            </button>
                            <div className="text-[11px] font-normal text-slate-500">
                              {m.standard} · {m.country || 'Nội bộ'}
                            </div>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      <tr>
                        <td className="py-2 px-3 font-semibold text-slate-700 bg-slate-50/70">
                          Nhóm &amp; Phân nhóm
                        </td>
                        {compareData.materials.map((m) => (
                          <td key={m.vk_key} className="py-2 px-3 text-slate-800">
                            <div className="font-semibold">{m.grp_desc_vi}</div>
                            {m.subgroup && (
                              <div className="text-[11px] text-slate-500">{m.subgroup}</div>
                            )}
                          </td>
                        ))}
                      </tr>
                      <tr>
                        <td className="py-2 px-3 font-semibold text-slate-700 bg-slate-50/70">
                          Nhiệt luyện &amp; Đúc
                        </td>
                        {compareData.materials.map((m) => (
                          <td key={m.vk_key} className="py-2 px-3 text-slate-700">
                            {m.heat_treatment || m.casting_notes || '—'}
                          </td>
                        ))}
                      </tr>
                      <tr>
                        <td className="py-2 px-3 font-semibold text-slate-700 bg-slate-50/70">
                          Cơ tính tóm tắt
                        </td>
                        {compareData.materials.map((m) => (
                          <td key={m.vk_key} className="py-2 px-3 font-mono text-[11px]">
                            {m.mech_preview || '—'}
                          </td>
                        ))}
                      </tr>

                      <tr className="bg-[#EEF2FF]/60">
                        <td
                          colSpan={compareData.materials.length + 1}
                          className="py-1.5 px-3 font-bold text-[#4338CA]"
                        >
                          Ma trận Thành phần hóa học (% khối lượng)
                        </td>
                      </tr>

                      {compareData.all_elements.map((el) => (
                        <tr key={el} className="hover:bg-slate-50/80">
                          <td className="py-2 px-3 font-mono font-bold text-slate-800 bg-slate-50/70">
                            % {el}
                          </td>
                          {compareData.materials.map((m) => {
                            const hit = m.chem.find(
                              (c) => c.element.toUpperCase() === el.toUpperCase(),
                            );
                            const hasInternal =
                              hit && (hit.internal_min != null || hit.internal_max != null);
                            return (
                              <td key={m.vk_key} className="py-2 px-3 font-mono">
                                {hit ? (
                                  <div>
                                    <span className="text-slate-900 font-semibold">
                                      {formatRangeValue(
                                        hit.c_min,
                                        hit.c_max,
                                        hit.c_approx,
                                        hit.c_text,
                                      )}
                                    </span>
                                    {hasInternal && (
                                      <div className="text-[11px] text-emerald-700">
                                        Lò VICO:{' '}
                                        {formatRangeValue(hit.internal_min, hit.internal_max)}
                                      </div>
                                    )}
                                  </div>
                                ) : (
                                  <span className="text-slate-300">—</span>
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {/* ==================================================================== */}
      {/* MODAL CHI TIẾT KỸ THUẬT MÁC VẬT LIỆU & BẢNG QUY ĐỔI TƯƠNG ĐƯƠNG       */}
      {/* ==================================================================== */}
      {(detailItem || loadingDetail) && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-3 sm:p-4"
        >
          <div className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-4xl max-h-[92dvh] flex flex-col overflow-hidden text-xs">
            {loadingDetail || !detailItem ? (
              <div className="p-4 sm:p-5 flex items-start justify-between gap-3">
                <div className="flex-1 py-8 text-center text-slate-500">
                  Đang tải hồ sơ kỹ thuật mác vật liệu...
                </div>
                <button
                  type="button"
                  onClick={() => setDetailItem(null)}
                  title="Đóng"
                  aria-label="Đóng chi tiết mác vật liệu"
                  className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 sm:h-8 sm:w-8 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg inline-flex items-center justify-center shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <>
                <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex items-start justify-between gap-3 bg-slate-50 shrink-0">
                  <div className="min-w-0 flex-1 flex flex-wrap items-start justify-between gap-2.5">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-extrabold text-base text-[#4F46E5]">
                          {detailItem.material}
                        </span>
                        {detailItem.is_internal === 1 && (
                          <span className="px-2 py-0.5 rounded bg-[#EEF2FF] text-[#4338CA] font-semibold text-[11px]">
                            MÁC NỘI BỘ VICO
                          </span>
                        )}
                        <span className="font-mono font-semibold bg-slate-200/80 text-slate-800 px-2 py-0.5 rounded">
                          {detailItem.standard}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-600 mt-0.5 whitespace-normal break-words leading-snug">
                        Nhóm {detailItem.grp_code}: {detailItem.grp_desc_vi}
                        {detailItem.country ? ` · ${detailItem.country}` : ''}
                        {detailItem.internal_code ? ` · Mã quản lý: ${detailItem.internal_code}` : ''}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => toggleCompareKey(detailItem.vk_key)}
                        className="min-h-[44px] md:min-h-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-700"
                      >
                        <GitCompare className="w-3.5 h-3.5 text-[#4F46E5]" />
                        {compareKeys.includes(detailItem.vk_key)
                          ? 'Đã trong khay So sánh'
                          : 'Đưa vào So sánh'}
                      </button>

                      <button
                        type="button"
                        onClick={() => handleExportExcel([detailItem.vk_key])}
                        className="min-h-[44px] md:min-h-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-700"
                      >
                        <Download className="w-3.5 h-3.5 text-emerald-600" />
                        Xuất Excel
                      </button>

                      {canManage &&
                        (detailItem.is_internal === 1 ? (
                          <button
                            type="button"
                            onClick={() => openEditInternalGrade(detailItem.vk_key)}
                            className="min-h-[44px] md:min-h-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white font-semibold"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            Chỉnh sửa mác nội bộ
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => openCloneToInternal(detailItem.vk_key)}
                            className="min-h-[44px] md:min-h-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white font-semibold"
                          >
                            <Copy className="w-3.5 h-3.5" />
                            Nhân bản sang Mác Nội bộ
                          </button>
                        ))}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setDetailItem(null)}
                    title="Đóng"
                    aria-label="Đóng chi tiết mác vật liệu"
                    className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 sm:h-8 sm:w-8 text-slate-500 hover:text-slate-700 hover:bg-slate-100 border border-slate-200 bg-white rounded-lg inline-flex items-center justify-center shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-5">
                  {/* THÔNG TIN PHÂN LOẠI & LIÊN KẾT QMS */}
                  <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                    <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                      <div className="text-[11px] font-semibold text-slate-500">
                        Phân nhóm NCCN / Chi tiết
                      </div>
                      <div className="font-bold text-slate-900 mt-0.5">
                        {detailItem.subgroup || detailItem.subgroup_desc || '—'}
                      </div>
                    </div>
                    <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                      <div className="text-[11px] font-semibold text-slate-500">
                        Dạng phôi / Khuôn đúc
                      </div>
                      <div className="font-bold text-slate-900 mt-0.5">
                        {detailItem.product_form || '—'}
                      </div>
                    </div>
                    <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                      <div className="text-[11px] font-semibold text-slate-500">
                        Ứng dụng điển hình
                      </div>
                      <div className="font-bold text-slate-900 mt-0.5">
                        {detailItem.application || '—'}
                      </div>
                    </div>
                    <div className="bg-emerald-50/70 border border-emerald-200 rounded-lg p-3">
                      <div className="text-[11px] font-semibold text-emerald-800">
                        Sản phẩm QMS đang sử dụng
                      </div>
                      {detailItem.qms_product_count > 0 ? (
                        <button
                          type="button"
                          onClick={() => {
                            const g = detailItem.qms_matched_grade || detailItem.material;
                            setDetailItem(null);
                            onJumpToProductsByGrade(g);
                          }}
                          className="font-bold text-emerald-700 hover:underline mt-0.5 inline-flex items-center gap-1"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          {detailItem.qms_product_count} mã SP chuẩn — Xem ngay
                        </button>
                      ) : (
                        <div className="text-slate-500 mt-0.5">Chưa gắn mã SP nào</div>
                      )}
                    </div>
                  </div>

                  {(detailItem.heat_treatment ||
                    detailItem.casting_notes ||
                    detailItem.comment) && (
                    <div className="bg-amber-50/70 border border-amber-200 rounded-lg p-3 space-y-1 text-slate-800">
                      {detailItem.heat_treatment && (
                        <div>
                          <strong className="text-amber-900">Chế độ nhiệt luyện:</strong>{' '}
                          {detailItem.heat_treatment}
                        </div>
                      )}
                      {detailItem.casting_notes && (
                        <div>
                          <strong className="text-amber-900">Ghi chú nấu luyện &amp; đúc:</strong>{' '}
                          {detailItem.casting_notes}
                        </div>
                      )}
                      {detailItem.comment && (
                        <div>
                          <strong className="text-amber-900">Ghi chú tiêu chuẩn:</strong>{' '}
                          {detailItem.comment}
                        </div>
                      )}
                    </div>
                  )}

                  {/* 1. BẢNG HÓA HỌC */}
                  <div className="space-y-2">
                    <h5 className="font-bold text-slate-900 text-sm">
                      1. Thành phần hóa học (% khối lượng)
                    </h5>
                    {detailItem.chem.length === 0 ? (
                      <div className="text-slate-400 italic">
                        Chưa có bảng chi tiết nguyên tố cho mác này.
                      </div>
                    ) : (
                      <div className="overflow-x-auto border border-slate-200 rounded-xl">
                        <table className="w-full text-xs border-collapse">
                          <thead>
                            <tr className="bg-slate-100 text-slate-700 border-b border-slate-200 text-left">
                              <th className="py-2 px-3 font-bold">Nguyên tố</th>
                              <th className="py-2 px-3 font-bold">Dải tiêu chuẩn (%)</th>
                              <th className="py-2 px-3 font-bold text-emerald-800">
                                Dải khống chế nội bộ lò VICO (%)
                              </th>
                              <th className="py-2 px-3 font-bold">Ghi chú</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {detailItem.chem.map((c, idx) => (
                              <tr key={`${c.element}-${idx}`}>
                                <td className="py-2 px-3 font-mono font-bold text-slate-900">
                                  {c.element}
                                </td>
                                <td className="py-2 px-3 font-mono font-semibold text-[#4F46E5]">
                                  {formatRangeValue(c.c_min, c.c_max, c.c_approx, c.c_text)}
                                </td>
                                <td className="py-2 px-3 font-mono font-semibold text-emerald-700">
                                  {formatRangeValue(c.internal_min, c.internal_max)}
                                </td>
                                <td className="py-2 px-3 text-slate-600">{c.c_text || '—'}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  {/* 2. BẢNG CƠ TÍNH */}
                  <div className="space-y-2">
                    <h5 className="font-bold text-slate-900 text-sm">
                      2. Chỉ tiêu cơ tính &amp; Độ cứng
                    </h5>
                    {detailItem.mech.length === 0 ? (
                      <div className="text-slate-400 italic">
                        Chưa có dữ liệu cơ tính chi tiết cho mác này.
                      </div>
                    ) : (
                      <div className="overflow-x-auto border border-slate-200 rounded-xl">
                        <table className="w-full text-xs border-collapse">
                          <thead>
                            <tr className="bg-slate-100 text-slate-700 border-b border-slate-200 text-left">
                              <th className="py-2 px-3 font-bold">Quy cách mẫu / Trạng thái</th>
                              <th className="py-2 px-3 font-bold">Giới hạn chảy Re (MPa)</th>
                              <th className="py-2 px-3 font-bold">Giới hạn bền Rm (MPa)</th>
                              <th className="py-2 px-3 font-bold">Độ giãn dài A (%)</th>
                              <th className="py-2 px-3 font-bold">Va đập KV (J)</th>
                              <th className="py-2 px-3 font-bold">Độ cứng</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {detailItem.mech.map((m, idx) => (
                              <tr key={idx}>
                                <td className="py-2 px-3 font-medium text-slate-800">
                                  {m.dimen || 'Mẫu tiêu chuẩn'}
                                </td>
                                <td className="py-2 px-3 font-mono">
                                  {formatRangeValue(m.y_min, m.y_max)}
                                </td>
                                <td className="py-2 px-3 font-mono">
                                  {formatRangeValue(m.t_min, m.t_max)}
                                </td>
                                <td className="py-2 px-3 font-mono">
                                  {m.e_min != null ? `≥ ${m.e_min}%` : '—'}
                                </td>
                                <td className="py-2 px-3 font-mono">
                                  {m.i_min != null ? `≥ ${m.i_min} J` : '—'}
                                </td>
                                <td className="py-2 px-3 font-mono font-semibold text-slate-800">
                                  {m.hardness || '—'}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  {/* 3. BẢNG QUY ĐỔI MÁC TƯƠNG ĐƯƠNG */}
                  <div className="space-y-2">
                    <h5 className="font-bold text-slate-900 text-sm">
                      3. Bảng quy đổi Mác tương đương Quốc tế &amp; Nội bộ VICO (
                      {detailItem.equivalents.length})
                    </h5>
                    {detailItem.equivalents.length === 0 ? (
                      <div className="text-slate-400 italic">
                        Chưa ghi nhận mác quy đổi tương đương trực tiếp trong bảng Cross-Reference.
                      </div>
                    ) : isMobile ? (
                      <div className="space-y-2 max-h-64 overflow-y-auto">
                        {detailItem.equivalents.map((eq) => (
                          <div
                            key={eq.vk_key}
                            className="border border-slate-200 rounded-lg p-3 bg-slate-50/70 space-y-1.5"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => openMaterialDetail(eq.vk_key)}
                                  className="vico-hit font-mono font-bold text-[#4F46E5] hover:underline"
                                >
                                  {eq.material}
                                </button>
                                {eq.is_internal === 1 && (
                                  <span className="px-1.5 py-0.5 rounded bg-[#EEF2FF] text-[#4338CA] font-semibold text-[10px]">
                                    NỘI BỘ
                                  </span>
                                )}
                              </div>
                              <span className="font-mono font-semibold bg-white border border-slate-200 px-2 py-0.5 rounded">
                                {eq.standard} {eq.country ? `· ${eq.country}` : ''}
                              </span>
                            </div>
                            <div className="font-mono text-[11px] text-slate-600 whitespace-normal break-words leading-snug">
                              {eq.chem_preview || '—'}
                            </div>
                            <button
                              type="button"
                              onClick={() => toggleCompareKey(eq.vk_key)}
                              className="min-h-[44px] w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-700"
                            >
                              {compareKeys.includes(eq.vk_key) ? 'Đã chọn' : '+ So sánh'}
                            </button>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="overflow-x-auto border border-slate-200 rounded-xl max-h-64 overflow-y-auto">
                        <table className="w-full text-xs border-collapse">
                          <thead>
                            <tr className="bg-slate-100 text-slate-700 border-b border-slate-200 text-left sticky top-0">
                              <th className="py-2 px-3 font-bold">Mác tương đương</th>
                              <th className="py-2 px-3 font-bold">Tiêu chuẩn</th>
                              <th className="py-2 px-3 font-bold">Thành phần hóa học (%)</th>
                              <th className="py-2 px-3 font-bold text-right">Thao tác</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {detailItem.equivalents.map((eq) => (
                              <tr key={eq.vk_key} className="hover:bg-slate-50">
                                <td className="py-2 px-3 whitespace-normal break-words leading-snug">
                                  <button
                                    type="button"
                                    onClick={() => openMaterialDetail(eq.vk_key)}
                                    className="vico-hit font-mono font-bold text-[#4F46E5] hover:underline"
                                  >
                                    {eq.material}
                                  </button>
                                  {eq.is_internal === 1 && (
                                    <span className="ml-1.5 px-1.5 py-0.5 rounded bg-[#EEF2FF] text-[#4338CA] font-semibold text-[10px]">
                                      NỘI BỘ
                                    </span>
                                  )}
                                </td>
                                <td className="py-2 px-3 whitespace-normal break-words leading-snug">
                                  <span className="font-mono font-semibold bg-slate-100 px-2 py-0.5 rounded">
                                    {eq.standard}
                                  </span>{' '}
                                  <span className="text-slate-500">{eq.country}</span>
                                </td>
                                <td className="py-2 px-3 font-mono text-[11px] text-slate-600 whitespace-normal break-words leading-snug">
                                  {eq.chem_preview || '—'}
                                </td>
                                <td className="py-2 px-3 text-right whitespace-nowrap">
                                  <button
                                    type="button"
                                    onClick={() => toggleCompareKey(eq.vk_key)}
                                    className="px-2 py-0.5 rounded border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-700"
                                  >
                                    {compareKeys.includes(eq.vk_key) ? 'Đã chọn' : '+ So sánh'}
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      <ConfirmReasonModal
        open={pendingDeleteGrade !== null}
        variant="destructive"
        loading={deletingGrade}
        title="Xác nhận xóa mác vật liệu nội bộ"
        description={
          pendingDeleteGrade ? (
            <>
              Bạn chuẩn bị xóa mác nội bộ{' '}
              <strong>{pendingDeleteGrade.material}</strong> khỏi Danh mục Chuẩn NCCN.
            </>
          ) : undefined
        }
        confirmLabel="Xóa mác nội bộ"
        onCancel={() => {
          if (!deletingGrade) setPendingDeleteGrade(null);
        }}
        onConfirm={executeDeleteInternalGrade}
      />

      <ConfirmReasonModal
        open={confirmSyncSheetOpen}
        variant="primary"
        loading={busyAction}
        title="Đồng bộ mác vật liệu từ Google Sheet"
        description="Hệ thống sẽ đồng bộ trực tiếp các mác mới từ Google Sheet 'NCCN-Vật liệu - Mác thép' về danh mục QMS."
        confirmLabel="Đồng bộ ngay"
        onCancel={() => {
          if (!busyAction) setConfirmSyncSheetOpen(false);
        }}
        onConfirm={executeSyncGoogleSheet}
      />
    </div>
  );
};
