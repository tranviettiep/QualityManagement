import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  ArrowRight,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Flame,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Smartphone,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { apiFetch, apiPostFormData } from '../api';
import { downloadCastingPlanTemplate } from '../utils/download';
import {
  AuthSession,
  CastingPlanData,
  CastingPlanItemData,
  CastingPlanPreview,
  CastingPlanPreviewItem,
  LfcFlaskData,
  ProductItem,
  ResolvedShift,
  ShiftItem,
} from '../types';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { ConfirmReasonModal } from './ui/ConfirmReasonModal';
import { useToast } from './ui/ToastProvider';

interface Props {
  session: AuthSession;
  embedded?: boolean;
  controlledDate?: string;
  controlledShiftCode?: string;
  onDateShiftChange?: (reportDate: string, shiftCode: string) => void;
  onOpenMobilePouring?: (reportDate: string, shiftCode: string) => void;
  onSwitchToBm0402?: (reportDate: string, shiftCode: string) => void;
}

function parseFlaskNosInput(raw: string): { nos: number[]; error: string | null } {
  const cleaned = raw.trim();
  if (!cleaned) {
    return { nos: [], error: 'Vui lòng nhập ít nhất 1 số thùng (VD: 5 hoặc 1,2,3 hoặc 1-8).' };
  }
  const tokens = cleaned
    .split(/[,\s;]+/)
    .map((t) => t.trim())
    .filter(Boolean);
  const result: number[] = [];
  const seen = new Set<number>();

  for (const tok of tokens) {
    const rangeMatch = tok.match(/^(\d+)-(\d+)$/);
    if (rangeMatch) {
      const start = Number(rangeMatch[1]);
      const end = Number(rangeMatch[2]);
      if (start < 1 || end > 9999) {
        return { nos: [], error: `Dải "${tok}" phải nằm trong khoảng 1..9999.` };
      }
      if (start > end) {
        return { nos: [], error: `Dải "${tok}" bị ngược (số đầu phải nhỏ hơn hoặc bằng số cuối).` };
      }
      if (end - start + 1 > 60) {
        return { nos: [], error: `Dải "${tok}" vượt quá 60 thùng một lần nhập.` };
      }
      for (let n = start; n <= end; n += 1) {
        if (!seen.has(n)) {
          seen.add(n);
          result.push(n);
        }
      }
      continue;
    }

    if (/^\d+$/.test(tok)) {
      const n = Number(tok);
      if (n < 1 || n > 9999) {
        return { nos: [], error: `Số thùng "${tok}" phải nằm trong khoảng 1..9999.` };
      }
      if (!seen.has(n)) {
        seen.add(n);
        result.push(n);
      }
      continue;
    }

    return {
      nos: [],
      error: `Ký tự "${tok}" không hợp lệ. Chỉ nhập số (VD: 5), danh sách (1,2,3) hoặc dải (1-8).`,
    };
  }

  return { nos: result, error: null };
}

function isFlaskLocked(flask: LfcFlaskData): boolean {
  return (
    ['POURING', 'POURED', 'SYNCED_BM0402'].includes(flask.status) ||
    flask.clusters.some((c) => c.status === 'POURING' || c.status === 'POURED')
  );
}

export const LfcPlanAndPackingPage: React.FC<Props> = ({
  session,
  embedded = false,
  controlledDate,
  controlledShiftCode,
  onDateShiftChange,
  onOpenMobilePouring,
  onSwitchToBm0402,
}) => {
  const { toast } = useToast();
  const canOperate = Boolean(session.permissions['lfc_ops.operate']);

  const [products, setProducts] = useState<ProductItem[]>([]);
  const [shifts, setShifts] = useState<ShiftItem[]>([]);
  const [reportDate, setReportDate] = useState<string>(
    () => controlledDate || new Date().toISOString().slice(0, 10),
  );
  const [shiftCode, setShiftCode] = useState<string>(
    () => controlledShiftCode || 'DUC1_CA_DEM',
  );

  const [plans, setPlans] = useState<CastingPlanData[]>([]);
  const [selectedPlanId, setSelectedPlanId] = useState<number | null>(null);
  const [flasks, setFlasks] = useState<LfcFlaskData[]>([]);
  const [loadingData, setLoadingData] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Chip action & safe delete confirmation modals
  const [chipActionFlask, setChipActionFlask] = useState<LfcFlaskData | null>(null);
  useEscapeKey(chipActionFlask !== null && busyKey === null, () => setChipActionFlask(null));
  const [deleteTargetFlask, setDeleteTargetFlask] = useState<LfcFlaskData | null>(null);
  const [deletingFlask, setDeletingFlask] = useState(false);

  // Per-row input values keyed by `${rowKey}:1` and `${rowKey}:2`
  const [pumpInputs, setPumpInputs] = useState<Record<string, string>>({});

  // Excel import drawer
  const [showImportPanel, setShowImportPanel] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<CastingPlanPreview | null>(null);
  const [previewRows, setPreviewRows] = useState<CastingPlanPreviewItem[]>([]);
  const [saveAliasMap, setSaveAliasMap] = useState<Record<string, boolean>>({});
  const [importPlanDate, setImportPlanDate] = useState<string>(
    () => controlledDate || new Date().toISOString().slice(0, 10),
  );
  const [importShiftCode, setImportShiftCode] = useState<string>(
    () => controlledShiftCode || 'DUC1_CA_DEM',
  );
  const [importNotes, setImportNotes] = useState('');
  const [uploadingPreview, setUploadingPreview] = useState(false);
  const [committingPlan, setCommittingPlan] = useState(false);

  // Off-plan (ngoài kế hoạch) quick add form
  const [showCustomForm, setShowCustomForm] = useState(false);
  const [customProdId, setCustomProdId] = useState<number>(0);
  const [customPump1Text, setCustomPump1Text] = useState('');
  const [customPump2Text, setCustomPump2Text] = useState('');
  const [customHeatCode, setCustomHeatCode] = useState('');

  const effectiveDate = controlledDate || reportDate;
  const effectiveShift = controlledShiftCode || shiftCode;

  const loadContext = async (targetDate: string, targetShift: string) => {
    setLoadingData(true);
    try {
      const [planList, flaskList] = await Promise.all([
        apiFetch<CastingPlanData[]>('/api/lfc/plans?limit=30'),
        apiFetch<LfcFlaskData[]>(
          `/api/lfc/flasks?report_date=${encodeURIComponent(targetDate)}&shift_code=${encodeURIComponent(targetShift)}&limit=150`,
        ),
      ]);
      setPlans(planList);
      setFlasks(flaskList);

      const matchedPlan =
        planList.find((p) => p.plan_date === targetDate && p.shift_code === targetShift) ||
        planList.find((p) => p.plan_date === targetDate) ||
        planList[0] ||
        null;
      setSelectedPlanId((prev) =>
        prev && planList.some((p) => p.id === prev) ? prev : matchedPlan?.id ?? null,
      );
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setLoadingData(false);
    }
  };

  useEffect(() => {
    const boot = async () => {
      const [prodList, shiftList, resolved] = await Promise.all([
        apiFetch<ProductItem[]>('/api/products/workshop-active'),
        apiFetch<ShiftItem[]>('/api/catalog/shifts'),
        controlledDate && controlledShiftCode
          ? Promise.resolve(null)
          : apiFetch<ResolvedShift>('/api/catalog/shifts/resolve?workshop_code=PX_DUC_1').catch(
              () => null,
            ),
      ]);
      setProducts(prodList);
      if (prodList.length > 0) setCustomProdId(prodList[0].id);
      const duc1Shifts = shiftList.filter((s) => s.is_active && s.code.startsWith('DUC1'));
      setShifts(duc1Shifts.length ? duc1Shifts : shiftList.filter((s) => s.is_active));

      const initDate = controlledDate || resolved?.report_date || reportDate;
      const initShift = controlledShiftCode || resolved?.shift_code || shiftCode;
      setReportDate(initDate);
      setShiftCode(initShift);
      setImportPlanDate(initDate);
      setImportShiftCode(initShift);
      onDateShiftChange?.(initDate, initShift);
      await loadContext(initDate, initShift);
    };
    boot().catch((err) => toast.error((err as Error).message));
  }, []);

  // Re-sync when parent shift changes in embedded mode
  useEffect(() => {
    if (!embedded || !controlledDate || !controlledShiftCode) return;
    setReportDate(controlledDate);
    setShiftCode(controlledShiftCode);
    setImportPlanDate(controlledDate);
    setImportShiftCode(controlledShiftCode);
    loadContext(controlledDate, controlledShiftCode).catch(console.error);
  }, [embedded, controlledDate, controlledShiftCode]);

  const selectedPlan = useMemo(
    () => plans.find((p) => p.id === selectedPlanId) || null,
    [plans, selectedPlanId],
  );

  const lfcPlanItems = useMemo(
    () => (selectedPlan ? selectedPlan.items.filter((i) => i.process_type === 'LFC') : []),
    [selectedPlan],
  );

  // Group flasks by casting_plan_item_id for quick lookup per row
  const flasksByPlanItemId = useMemo(() => {
    const map = new Map<number, LfcFlaskData[]>();
    for (const f of flasks) {
      const itemId = f.clusters[0]?.casting_plan_item_id;
      if (!itemId) continue;
      const list = map.get(itemId) || [];
      list.push(f);
      map.set(itemId, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.flask_no - b.flask_no);
    }
    return map;
  }, [flasks]);

  // Extra flasks not linked to any item of currently selected plan
  const offPlanGroups = useMemo(() => {
    const planItemIds = new Set(lfcPlanItems.map((i) => i.id));
    const groups = new Map<
      string,
      {
        key: string;
        productId: number | null;
        productName: string;
        weightKg: number | null;
        flasks: LfcFlaskData[];
      }
    >();
    for (const f of flasks) {
      const first = f.clusters[0];
      if (!first) continue;
      if (first.casting_plan_item_id && planItemIds.has(first.casting_plan_item_id)) continue;
      const key = `${first.product_id ?? 'x'}:${first.product_name_snapshot}`;
      const existing = groups.get(key) || {
        key,
        productId: first.product_id,
        productName: first.product_name_snapshot,
        weightKg: first.weight_per_cluster_kg,
        flasks: [],
      };
      existing.flasks.push(f);
      groups.set(key, existing);
    }
    for (const g of groups.values()) {
      g.flasks.sort((a, b) => a.flask_no - b.flask_no);
    }
    return Array.from(groups.values());
  }, [flasks, lfcPlanItems]);

  const pumpStats = useMemo(() => {
    let p1 = 0;
    let p2 = 0;
    for (const f of flasks) {
      if ((f.pump_code || 1) === 2) p2 += 1;
      else p1 += 1;
    }
    return { total: flasks.length, p1, p2 };
  }, [flasks]);

  const runPreviewUpload = async (file: File, sheetName?: string) => {
    setUploadingPreview(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      if (sheetName) fd.append('sheet_name', sheetName);
      const res = await apiPostFormData<CastingPlanPreview>('/api/lfc/plans/preview', fd);
      setPreview(res);
      setPreviewRows(res.rows);
      if (res.detected_date) {
        setImportPlanDate(res.detected_date);
      }
      const aliasDefaults: Record<string, boolean> = {};
      for (const name of res.unmatched_product_names) {
        aliasDefaults[name] = true;
      }
      setSaveAliasMap(aliasDefaults);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setUploadingPreview(false);
    }
  };

  const handleDownloadTemplate = async () => {
    try {
      await downloadCastingPlanTemplate();
    } catch (err) {
      toast.error((err as Error).message || 'Không thể tải file mẫu Kế hoạch đúc.');
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSelectedFile(file);
    runPreviewUpload(file).catch(console.error);
    e.target.value = '';
  };

  const handleCommitPlan = async () => {
    if (!preview || previewRows.length === 0) return;
    setCommittingPlan(true);
    try {
      const aliasMap = new Map<string, number>();
      for (const r of previewRows) {
        if (
          r.product_id &&
          !r.matched_product_code &&
          saveAliasMap[r.product_name_clean] !== false &&
          !r.is_test_sample
        ) {
          aliasMap.set(r.product_name_clean, r.product_id);
        }
      }
      const created = await apiFetch<CastingPlanData>('/api/lfc/plans/commit', {
        method: 'POST',
        body: JSON.stringify({
          plan_date: importPlanDate,
          shift_code: importShiftCode,
          source_filename: selectedFile?.name || null,
          sheet_name: preview.sheet_name,
          notes: importNotes.trim() || null,
          rows: previewRows,
          alias_bindings: Array.from(aliasMap.entries()).map(
            ([clean_product_name, product_id]) => ({
              clean_product_name,
              product_id,
            }),
          ),
        }),
      });
      setPreview(null);
      setPreviewRows([]);
      setSelectedFile(null);
      setShowImportPanel(false);
      setSelectedPlanId(created.id);
      await loadContext(effectiveDate, effectiveShift);
      toast.success(
        `Đã nạp Kế hoạch đúc ${created.items.filter((i) => i.process_type === 'LFC').length} dòng LFC thành công!`,
      );
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setCommittingPlan(false);
    }
  };

  const handleAssignFlasksForTarget = async (params: {
    inputKey: string;
    pumpCode: 1 | 2;
    castingPlanItemId: number | null;
    productId: number | null;
    productName: string;
    pcsPerCluster: number;
    weightKg: number | null;
    heatCode: string | null;
  }) => {
    if (!canOperate) return;
    const raw = pumpInputs[params.inputKey] || '';
    const parsed = parseFlaskNosInput(raw);
    if (parsed.error) {
      toast.error(parsed.error);
      return;
    }

    setBusyKey(params.inputKey);
    try {
      const created = await apiFetch<LfcFlaskData[]>('/api/lfc/flasks/bulk-assign', {
        method: 'POST',
        body: JSON.stringify({
          report_date: effectiveDate,
          shift_code: effectiveShift,
          casting_plan_id: selectedPlan?.id || null,
          casting_plan_item_id: params.castingPlanItemId,
          product_id: params.productId,
          product_name_snapshot: params.productName,
          pcs_per_cluster: params.pcsPerCluster || 1,
          weight_per_cluster_kg: params.weightKg,
          heat_code: params.heatCode || null,
          pump_code: params.pumpCode,
          flask_nos: parsed.nos,
        }),
      });
      setPumpInputs((prev) => ({ ...prev, [params.inputKey]: '' }));
      await loadContext(effectiveDate, effectiveShift);
      toast.success(
        `Đã xếp ${created.length} thùng (${created.map((f) => `#${f.flask_no}`).join(', ')}) vào Bơm ${params.pumpCode} cho ${params.productName}!`,
      );
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleFlaskPump = async (flask: LfcFlaskData) => {
    if (!canOperate || isFlaskLocked(flask)) return;
    const targetPump = (flask.pump_code || 1) === 1 ? 2 : 1;
    setBusyKey(`flask-${flask.id}`);
    try {
      const updated = await apiFetch<LfcFlaskData>(`/api/lfc/flasks/${flask.id}`, {
        method: 'PUT',
        body: JSON.stringify({ pump_code: targetPump }),
      });
      setFlasks((prev) => prev.map((f) => (f.id === updated.id ? updated : f)));
      setChipActionFlask(null);
      toast.success(`Đã chuyển Thùng #${flask.flask_no} sang Bơm ${targetPump}.`);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusyKey(null);
    }
  };

  // Safe delete workflow: require ConfirmReasonModal instead of 1-click delete
  const handleDeleteFlask = (flask: LfcFlaskData) => {
    if (!canOperate || isFlaskLocked(flask)) return;
    setChipActionFlask(null);
    setDeleteTargetFlask(flask);
  };

  const confirmDeleteFlask = async () => {
    if (!deleteTargetFlask || !canOperate || isFlaskLocked(deleteTargetFlask)) return;
    const target = deleteTargetFlask;
    setDeletingFlask(true);
    setBusyKey(`flask-${target.id}`);
    try {
      await apiFetch(`/api/lfc/flasks/${target.id}`, { method: 'DELETE' });
      setDeleteTargetFlask(null);
      await loadContext(effectiveDate, effectiveShift);
      toast.success(`Đã xóa Thùng #${target.flask_no}.`);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setDeletingFlask(false);
      setBusyKey(null);
    }
  };

  const handleAddCustomProductFlasks = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canOperate) return;
    const prod = products.find((p) => p.id === customProdId);
    if (!prod) {
      toast.error('Vui lòng chọn sản phẩm.');
      return;
    }

    const p1Parsed = customPump1Text.trim()
      ? parseFlaskNosInput(customPump1Text)
      : { nos: [], error: null };
    if (p1Parsed.error) {
      toast.error(`Bơm 1: ${p1Parsed.error}`);
      return;
    }
    const p2Parsed = customPump2Text.trim()
      ? parseFlaskNosInput(customPump2Text)
      : { nos: [], error: null };
    if (p2Parsed.error) {
      toast.error(`Bơm 2: ${p2Parsed.error}`);
      return;
    }
    if (p1Parsed.nos.length === 0 && p2Parsed.nos.length === 0) {
      toast.error('Nhập số thùng cho Bơm 1 hoặc Bơm 2.');
      return;
    }
    const overlap = p1Parsed.nos.filter((n) => p2Parsed.nos.includes(n));
    if (overlap.length > 0) {
      toast.error(`Số thùng bị trùng giữa Bơm 1 và Bơm 2: #${overlap.join(', #')}.`);
      return;
    }

    setBusyKey('custom-add');
    try {
      let count = 0;
      if (p1Parsed.nos.length > 0) {
        const res1 = await apiFetch<LfcFlaskData[]>('/api/lfc/flasks/bulk-assign', {
          method: 'POST',
          body: JSON.stringify({
            report_date: effectiveDate,
            shift_code: effectiveShift,
            casting_plan_id: selectedPlan?.id || null,
            product_id: prod.id,
            product_name_snapshot: prod.name,
            pcs_per_cluster: 1,
            weight_per_cluster_kg: prod.weight_per_piece_kg || null,
            heat_code: customHeatCode.trim() || null,
            pump_code: 1,
            flask_nos: p1Parsed.nos,
          }),
        });
        count += res1.length;
      }
      if (p2Parsed.nos.length > 0) {
        const res2 = await apiFetch<LfcFlaskData[]>('/api/lfc/flasks/bulk-assign', {
          method: 'POST',
          body: JSON.stringify({
            report_date: effectiveDate,
            shift_code: effectiveShift,
            casting_plan_id: selectedPlan?.id || null,
            product_id: prod.id,
            product_name_snapshot: prod.name,
            pcs_per_cluster: 1,
            weight_per_cluster_kg: prod.weight_per_piece_kg || null,
            heat_code: customHeatCode.trim() || null,
            pump_code: 2,
            flask_nos: p2Parsed.nos,
          }),
        });
        count += res2.length;
      }
      setCustomPump1Text('');
      setCustomPump2Text('');
      setCustomHeatCode('');
      setShowCustomForm(false);
      await loadContext(effectiveDate, effectiveShift);
      toast.success(`Đã thêm ${count} thùng ngoài kế hoạch cho ${prod.name}!`);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusyKey(null);
    }
  };

  const renderFlaskChip = (f: LfcFlaskData) => {
    const locked = isFlaskLocked(f);
    const isBusy = busyKey === `flask-${f.id}`;
    const pouredTime = f.clusters[0]?.pour_time_s;

    if (f.status === 'POURING' || f.clusters.some((c) => c.status === 'POURING')) {
      return (
        <span
          key={f.id}
          className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1 rounded-xl border text-xs font-bold"
          style={{
            backgroundColor: 'var(--vico-danger-soft)',
            borderColor: 'var(--vico-danger)',
            color: 'var(--vico-danger-text)',
          }}
        >
          <Flame className="w-3.5 h-3.5 animate-pulse" aria-hidden="true" />
          Thùng {f.flask_no} · Đang rót
        </span>
      );
    }

    if (locked) {
      return (
        <span
          key={f.id}
          className="inline-flex items-center gap-1 min-h-[36px] px-3 py-1 rounded-xl border text-xs font-semibold"
          style={{
            backgroundColor: 'var(--vico-success-soft)',
            borderColor: 'var(--vico-success)',
            color: 'var(--vico-success-text)',
          }}
        >
          ✓ Thùng {f.flask_no}
          {pouredTime != null ? ` (${pouredTime}s)` : ''}
        </span>
      );
    }

    if (!canOperate) {
      return (
        <span
          key={f.id}
          className="inline-flex items-center min-h-[36px] px-3 py-1 rounded-xl border text-xs font-semibold"
          style={{
            backgroundColor: 'var(--vico-info-soft)',
            borderColor: 'var(--vico-info)',
            color: 'var(--vico-info-text)',
          }}
        >
          Thùng {f.flask_no}
        </span>
      );
    }

    return (
      <button
        key={f.id}
        type="button"
        disabled={isBusy}
        onClick={() => setChipActionFlask(f)}
        title={`Bấm để chuyển bơm hoặc xóa Thùng #${f.flask_no}`}
        className="inline-flex items-center gap-1.5 min-h-[44px] md:min-h-[38px] px-3 py-1.5 rounded-xl border text-xs font-semibold transition hover:opacity-90 active:scale-[0.98] disabled:opacity-50"
        style={{
          backgroundColor: 'var(--vico-info-soft)',
          borderColor: 'var(--vico-info)',
          color: 'var(--vico-info-text)',
        }}
      >
        <span>Thùng {f.flask_no}</span>
        <SlidersHorizontal className="w-3 h-3 opacity-80" aria-hidden="true" />
      </button>
    );
  };

  const renderPumpRow = (params: {
    pumpCode: 1 | 2;
    rowFlasks: LfcFlaskData[];
    inputKey: string;
    onAssign: () => void;
  }) => {
    const isP1 = params.pumpCode === 1;
    const isSubmitting = busyKey === params.inputKey;
    return (
      <div
        className="rounded-xl border p-2.5 flex flex-wrap items-center gap-2"
        style={{
          backgroundColor: isP1 ? 'var(--vico-info-soft)' : 'var(--vico-warning-soft)',
          borderColor: isP1 ? 'var(--vico-info)' : 'var(--vico-warning)',
        }}
      >
        <span
          className="shrink-0 px-2.5 py-1 rounded-md text-xs font-bold text-white"
          style={{ backgroundColor: isP1 ? '#1D4ED8' : '#C2410C' }}
        >
          BƠM {params.pumpCode}
        </span>

        <div className="flex flex-wrap items-center gap-1.5 flex-1 min-w-0">
          {params.rowFlasks.length === 0 ? (
            <span className="text-xs italic" style={{ color: 'var(--vico-text-muted)' }}>
              Chưa gán thùng nào
            </span>
          ) : (
            params.rowFlasks.map(renderFlaskChip)
          )}
        </div>

        {canOperate && (
          <div className="flex items-center gap-1.5 w-full sm:w-auto">
            <input
              type="text"
              value={pumpInputs[params.inputKey] || ''}
              onChange={(e) =>
                setPumpInputs((prev) => ({ ...prev, [params.inputKey]: e.target.value }))
              }
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  params.onAssign();
                }
              }}
              placeholder={isP1 ? 'Số thùng Bơm 1 (VD: 1,2,3 hoặc 1-4)' : 'Số thùng Bơm 2 (VD: 5-8)'}
              className="min-h-[44px] md:min-h-0 md:h-9 flex-1 min-w-0 sm:w-52 border rounded-lg px-2.5 text-xs font-medium focus:outline-none"
              style={{
                backgroundColor: 'var(--vico-bg-surface)',
                borderColor: 'var(--vico-border-strong)',
                color: 'var(--vico-text-primary)',
              }}
            />
            <button
              type="button"
              disabled={isSubmitting}
              onClick={params.onAssign}
              className="min-h-[44px] md:min-h-0 md:h-9 px-3 rounded-lg text-xs font-semibold text-white shrink-0 inline-flex items-center gap-1 transition disabled:opacity-50"
              style={{ backgroundColor: isP1 ? '#1D4ED8' : '#C2410C' }}
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              {isSubmitting ? 'Đang lưu...' : `Bơm ${params.pumpCode}`}
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* Standalone header if not embedded */}
      {!embedded && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1
              className="text-[22px] leading-7 font-bold tracking-[-0.015em]"
              style={{ color: 'var(--vico-text-primary)' }}
            >
              Kế hoạch &amp; Xếp thùng LFC
            </h1>
            <p className="text-xs mt-0.5" style={{ color: 'var(--vico-text-muted)' }}>
              Nhập danh sách số thùng cho từng sản phẩm (chia sẵn Bơm 1 / Bơm 2) để chuyển ra Bãi rót.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            <input
              type="date"
              value={reportDate}
              onChange={(e) => {
                const d = e.target.value;
                setReportDate(d);
                setImportPlanDate(d);
                onDateShiftChange?.(d, shiftCode);
                loadContext(d, shiftCode).catch(console.error);
              }}
              className="min-h-[44px] md:min-h-0 md:h-9 flex-1 sm:flex-none border rounded-lg px-2.5 text-[13px]"
              style={{
                backgroundColor: 'var(--vico-bg-surface)',
                borderColor: 'var(--vico-border-strong)',
                color: 'var(--vico-text-primary)',
              }}
            />
            <select
              value={shiftCode}
              onChange={(e) => {
                const s = e.target.value;
                setShiftCode(s);
                setImportShiftCode(s);
                onDateShiftChange?.(reportDate, s);
                loadContext(reportDate, s).catch(console.error);
              }}
              className="min-h-[44px] md:min-h-0 md:h-9 flex-1 sm:flex-none border rounded-lg px-2.5 text-[13px]"
              style={{
                backgroundColor: 'var(--vico-bg-surface)',
                borderColor: 'var(--vico-border-strong)',
                color: 'var(--vico-text-primary)',
              }}
            >
              {shifts.map((s) => (
                <option key={s.id} value={s.code}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}

      {/* Thanh điều khiển 1 dòng gọn */}
      <div
        className="border rounded-xl p-3 sm:p-4 flex flex-wrap items-center justify-between gap-3"
        style={{
          backgroundColor: 'var(--vico-bg-surface)',
          borderColor: 'var(--vico-border)',
          boxShadow: 'var(--vico-shadow-sm)',
        }}
      >
        <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-0 w-full lg:w-auto">
          <select
            value={selectedPlanId || ''}
            onChange={(e) => setSelectedPlanId(e.target.value ? Number(e.target.value) : null)}
            className="min-h-[44px] md:min-h-0 md:h-9 w-full sm:w-80 max-w-full border rounded-lg px-2.5 text-xs font-medium"
            style={{
              backgroundColor: 'var(--vico-bg-surface)',
              borderColor: 'var(--vico-border-strong)',
              color: 'var(--vico-text-primary)',
            }}
          >
            {plans.length === 0 ? (
              <option value="">-- Chưa có Kế hoạch đúc nào --</option>
            ) : (
              plans.map((p) => (
                <option key={p.id} value={p.id}>
                  KH {p.plan_date} · {p.shift_code} ({p.items.filter((i) => i.process_type === 'LFC').length} mã LFC)
                </option>
              ))
            )}
          </select>

          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span
              className="px-2.5 py-1 rounded-full font-semibold"
              style={{
                backgroundColor: 'var(--vico-bg-muted)',
                color: 'var(--vico-text-secondary)',
              }}
            >
              Tổng ca: {pumpStats.total} thùng
            </span>
            <span
              className="px-2.5 py-1 rounded-full font-semibold"
              style={{
                backgroundColor: 'var(--vico-info-soft)',
                color: 'var(--vico-info-text)',
              }}
            >
              Bơm 1: {pumpStats.p1}
            </span>
            <span
              className="px-2.5 py-1 rounded-full font-semibold"
              style={{
                backgroundColor: 'var(--vico-warning-soft)',
                color: 'var(--vico-warning-text)',
              }}
            >
              Bơm 2: {pumpStats.p2}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          {canOperate && (
            <button
              type="button"
              onClick={() => setShowImportPanel((v) => !v)}
              className={`min-h-[44px] md:min-h-0 md:h-9 flex-1 sm:flex-none px-3 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition ${
                showImportPanel ? 'vico-btn-tonal' : 'vico-btn-secondary'
              }`}
            >
              <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--vico-primary)' }} />
              <span>{showImportPanel ? 'Đóng Import Excel' : 'Import KH Đúc (Excel)'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => loadContext(effectiveDate, effectiveShift)}
            className="min-h-[44px] md:min-h-0 md:h-9 px-3 rounded-lg vico-btn-secondary text-xs font-medium inline-flex items-center justify-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingData ? 'animate-spin' : ''}`} />
            Làm mới
          </button>
          {onSwitchToBm0402 && (
            <button
              type="button"
              onClick={() => onSwitchToBm0402(effectiveDate, effectiveShift)}
              className="min-h-[44px] md:min-h-0 md:h-9 w-full sm:w-auto px-3 rounded-lg vico-btn-primary text-xs font-semibold inline-flex items-center justify-center gap-1.5"
            >
              <span>Sang Báo cáo BM.04.02</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Khung Import Excel (thu gọn khi chưa bấm) */}
      {showImportPanel && (
        <div
          className="rounded-xl border p-4 sm:p-5 space-y-4"
          style={{
            backgroundColor: 'var(--vico-bg-surface)',
            borderColor: 'var(--vico-primary)',
            boxShadow: 'var(--vico-shadow-sm)',
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2
                className="text-[15px] font-bold"
                style={{ color: 'var(--vico-text-primary)' }}
              >
                Nạp file Kế hoạch đúc Excel (BM.KHVT.01.11 / KH Duc.xlsx)
              </h2>
              <p className="text-xs mt-0.5" style={{ color: 'var(--vico-text-muted)' }}>
                Tự động tách dòng LFC / Alphaset, đọc khối lượng/chùm và mẻ nấu từ file Excel.
                Chưa có file đúng mẫu? Bấm <b>Tải file mẫu</b>, điền theo sheet «Hướng dẫn» rồi nạp lên.
              </p>
            </div>
            <div className="w-full sm:w-auto flex flex-col sm:flex-row gap-2">
              <button
                type="button"
                onClick={handleDownloadTemplate}
                title="Tải file Excel mẫu Kế hoạch đúc BM.KHVT.01.11"
                className="min-h-[44px] md:min-h-0 md:h-9 w-full sm:w-auto px-3 rounded-lg vico-btn-secondary text-[13px] font-semibold inline-flex items-center justify-center gap-1.5"
              >
                <Download className="w-4 h-4 text-emerald-600" />
                Tải file mẫu
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.xlsm"
                className="hidden"
                onChange={handleFileChange}
              />
              <button
                type="button"
                disabled={uploadingPreview}
                onClick={() => fileInputRef.current?.click()}
                className="min-h-[44px] md:min-h-0 md:h-9 w-full sm:w-auto px-4 rounded-lg vico-btn-primary text-[13px] font-semibold inline-flex items-center justify-center gap-1.5"
              >
                <Upload className="w-4 h-4" />
                {uploadingPreview ? 'Đang phân tích Excel...' : 'Chọn file KH Duc.xlsx'}
              </button>
            </div>
          </div>

          {preview && (
            <div
              className="space-y-4 pt-3 border-t"
              style={{ borderColor: 'var(--vico-border)' }}
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end text-xs">
                <div>
                  <label
                    className="block font-semibold mb-1"
                    style={{ color: 'var(--vico-text-secondary)' }}
                  >
                    Sheet ngày
                  </label>
                  <select
                    value={preview.sheet_name}
                    onChange={(e) => {
                      if (selectedFile) runPreviewUpload(selectedFile, e.target.value);
                    }}
                    className="min-h-[44px] md:min-h-0 md:h-9 w-full border rounded-lg px-2.5 text-xs font-mono"
                    style={{
                      backgroundColor: 'var(--vico-bg-canvas)',
                      borderColor: 'var(--vico-border-strong)',
                      color: 'var(--vico-text-primary)',
                    }}
                  >
                    {preview.sheet_names.map((sn) => (
                      <option key={sn} value={sn}>
                        Sheet &apos;{sn}&apos;
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label
                    className="block font-semibold mb-1"
                    style={{ color: 'var(--vico-text-secondary)' }}
                  >
                    Ngày kế hoạch
                  </label>
                  <input
                    type="date"
                    value={importPlanDate}
                    onChange={(e) => setImportPlanDate(e.target.value)}
                    className="min-h-[44px] md:min-h-0 md:h-9 w-full border rounded-lg px-2.5 text-xs"
                    style={{
                      backgroundColor: 'var(--vico-bg-canvas)',
                      borderColor: 'var(--vico-border-strong)',
                      color: 'var(--vico-text-primary)',
                    }}
                  />
                </div>
                <div>
                  <label
                    className="block font-semibold mb-1"
                    style={{ color: 'var(--vico-text-secondary)' }}
                  >
                    Ca áp dụng
                  </label>
                  <select
                    value={importShiftCode}
                    onChange={(e) => setImportShiftCode(e.target.value)}
                    className="min-h-[44px] md:min-h-0 md:h-9 w-full border rounded-lg px-2.5 text-xs"
                    style={{
                      backgroundColor: 'var(--vico-bg-canvas)',
                      borderColor: 'var(--vico-border-strong)',
                      color: 'var(--vico-text-primary)',
                    }}
                  >
                    {shifts.map((s) => (
                      <option key={s.id} value={s.code}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2 lg:col-span-2">
                  <label
                    className="block font-semibold mb-1"
                    style={{ color: 'var(--vico-text-secondary)' }}
                  >
                    Ghi chú
                  </label>
                  <input
                    value={importNotes}
                    onChange={(e) => setImportNotes(e.target.value)}
                    placeholder={preview.detected_workshop || 'PX Đúc 1...'}
                    className="min-h-[44px] md:min-h-0 md:h-9 w-full border rounded-lg px-3 text-xs"
                    style={{
                      backgroundColor: 'var(--vico-bg-canvas)',
                      borderColor: 'var(--vico-border-strong)',
                      color: 'var(--vico-text-primary)',
                    }}
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span
                  className="px-2.5 py-1 rounded-full border font-semibold"
                  style={{
                    backgroundColor: 'var(--vico-primary-soft)',
                    borderColor: 'var(--vico-primary)',
                    color: 'var(--vico-primary-text)',
                  }}
                >
                  LFC: {preview.lfc_rows} dòng
                </span>
                <span
                  className="px-2.5 py-1 rounded-full border font-semibold"
                  style={{
                    backgroundColor: 'var(--vico-warning-soft)',
                    borderColor: 'var(--vico-warning)',
                    color: 'var(--vico-warning-text)',
                  }}
                >
                  Alphaset: {preview.alfaset_rows} dòng
                </span>
                {preview.unmatched_product_names.length > 0 && (
                  <span
                    className="px-2.5 py-1 rounded-full border font-semibold"
                    style={{
                      backgroundColor: 'var(--vico-danger-soft)',
                      borderColor: 'var(--vico-danger)',
                      color: 'var(--vico-danger-text)',
                    }}
                  >
                    {preview.unmatched_product_names.length} tên chưa khớp Danh mục SP
                  </span>
                )}
              </div>

              {/* Mobile Card View cho bảng Kế hoạch đúc */}
              <div className="md:hidden space-y-2.5 max-h-[55dvh] overflow-y-auto pr-0.5">
                {previewRows.map((row, idx) => (
                  <div
                    key={idx}
                    className="rounded-xl border p-3 space-y-2 text-xs"
                    style={{
                      backgroundColor: 'var(--vico-bg-elevated)',
                      borderColor: 'var(--vico-border)',
                    }}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex items-start gap-2">
                        <span
                          className="inline-flex items-center justify-center min-w-[24px] h-6 px-1.5 rounded-md border font-mono text-[11px] font-bold shrink-0"
                          style={{
                            backgroundColor: 'var(--vico-bg-surface)',
                            borderColor: 'var(--vico-border)',
                            color: 'var(--vico-text-muted)',
                          }}
                        >
                          {row.line_no}
                        </span>
                        <div className="min-w-0">
                          <div
                            className="font-semibold whitespace-normal break-words leading-snug"
                            style={{ color: 'var(--vico-text-primary)' }}
                          >
                            {row.product_name_clean}
                          </div>
                          {row.serial_range_text && (
                            <div
                              className="text-[11px] font-mono whitespace-normal break-words mt-0.5"
                              style={{ color: 'var(--vico-text-muted)' }}
                            >
                              {row.serial_range_text}
                            </div>
                          )}
                        </div>
                      </div>
                      <span
                        className="px-2 py-0.5 rounded-full text-[10.5px] font-bold shrink-0"
                        style={{
                          backgroundColor: 'var(--vico-primary-soft)',
                          color: 'var(--vico-primary-text)',
                        }}
                      >
                        {row.process_type}
                      </span>
                    </div>

                    <div className="grid grid-cols-3 gap-2 text-[11px]">
                      <div
                        className="rounded-lg px-2 py-1.5 border"
                        style={{
                          backgroundColor: 'var(--vico-bg-surface)',
                          borderColor: 'var(--vico-border)',
                        }}
                      >
                        <div style={{ color: 'var(--vico-text-muted)' }}>Kg/chùm</div>
                        <div className="font-mono font-semibold mt-0.5">
                          {row.weight_per_cluster_kg ?? '—'}
                        </div>
                      </div>
                      <div
                        className="rounded-lg px-2 py-1.5 border"
                        style={{
                          backgroundColor: 'var(--vico-bg-surface)',
                          borderColor: 'var(--vico-border)',
                        }}
                      >
                        <div style={{ color: 'var(--vico-text-muted)' }}>Kế hoạch</div>
                        <div className="font-mono font-semibold mt-0.5 whitespace-normal break-words">
                          {row.plan_expr || row.planned_clusters}
                        </div>
                      </div>
                      <div
                        className="rounded-lg px-2 py-1.5 border"
                        style={{
                          backgroundColor: 'var(--vico-bg-surface)',
                          borderColor: 'var(--vico-border)',
                        }}
                      >
                        <div style={{ color: 'var(--vico-text-muted)' }}>Mẻ</div>
                        <div className="font-mono font-semibold mt-0.5 whitespace-normal break-words">
                          {row.heat_batch_no || '—'}
                        </div>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <div
                        className="text-[11px] font-semibold"
                        style={{ color: 'var(--vico-text-secondary)' }}
                      >
                        Khớp Danh mục SP
                      </div>
                      {row.is_test_sample ? (
                        <span
                          className="inline-block px-2.5 py-1 rounded text-xs"
                          style={{
                            backgroundColor: 'var(--vico-bg-muted)',
                            color: 'var(--vico-text-secondary)',
                          }}
                        >
                          Mẫu thử
                        </span>
                      ) : (
                        <>
                          <select
                            value={row.product_id || ''}
                            onChange={(e) => {
                              const pid = e.target.value ? Number(e.target.value) : null;
                              const p = products.find((x) => x.id === pid) || null;
                              const next = [...previewRows];
                              next[idx] = {
                                ...row,
                                product_id: pid,
                                matched_product_code: p?.code || null,
                                matched_product_name: p?.name || null,
                              };
                              setPreviewRows(next);
                            }}
                            className="min-h-[44px] w-full border rounded-lg px-2.5 text-xs font-medium"
                            style={{
                              backgroundColor: 'var(--vico-bg-surface)',
                              borderColor: row.product_id
                                ? 'var(--vico-success)'
                                : 'var(--vico-danger)',
                              color: row.product_id
                                ? 'var(--vico-success-text)'
                                : 'var(--vico-danger-text)',
                            }}
                          >
                            <option value="">-- Chưa khớp --</option>
                            {products.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.code} — {p.name}
                              </option>
                            ))}
                          </select>
                          {!row.matched_product_code && row.product_id && (
                            <label
                              className="inline-flex items-center gap-2 text-[11px] min-h-[36px]"
                              style={{ color: 'var(--vico-text-secondary)' }}
                            >
                              <input
                                type="checkbox"
                                checked={saveAliasMap[row.product_name_clean] !== false}
                                onChange={(e) =>
                                  setSaveAliasMap({
                                    ...saveAliasMap,
                                    [row.product_name_clean]: e.target.checked,
                                  })
                                }
                                className="accent-[var(--vico-primary)]"
                              />
                              Lưu Alias tự động
                            </label>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              <div
                className="hidden md:block overflow-x-auto border rounded-xl max-h-80"
                style={{ borderColor: 'var(--vico-border)' }}
              >
                <table
                  className="w-full text-xs border-collapse"
                  style={{ backgroundColor: 'var(--vico-bg-surface)' }}
                >
                  <thead
                    className="sticky top-0"
                    style={{ backgroundColor: 'var(--vico-bg-elevated)' }}
                  >
                    <tr
                      className="border-b text-[11.5px] font-semibold text-left"
                      style={{
                        borderColor: 'var(--vico-border)',
                        color: 'var(--vico-text-secondary)',
                      }}
                    >
                      <th className="p-2 text-center w-10">TT</th>
                      <th className="p-2">Sản phẩm</th>
                      <th className="p-2">Khớp Danh mục SP</th>
                      <th className="p-2 text-right">Kg/chùm</th>
                      <th className="p-2">Kế hoạch</th>
                      <th className="p-2">Loại</th>
                      <th className="p-2 text-center">Mẻ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y" style={{ borderColor: 'var(--vico-border)' }}>
                    {previewRows.map((row, idx) => (
                      <tr key={idx}>
                        <td
                          className="p-2 text-center font-mono"
                          style={{ color: 'var(--vico-text-muted)' }}
                        >
                          {row.line_no}
                        </td>
                        <td
                          className="p-2 font-semibold"
                          style={{ color: 'var(--vico-text-primary)' }}
                        >
                          {row.product_name_clean}
                          {row.serial_range_text && (
                            <div
                              className="text-[11px] font-mono font-normal"
                              style={{ color: 'var(--vico-text-muted)' }}
                            >
                              {row.serial_range_text}
                            </div>
                          )}
                        </td>
                        <td className="p-2 min-w-[200px] space-y-1">
                          {row.is_test_sample ? (
                            <span
                              className="px-2 py-0.5 rounded"
                              style={{
                                backgroundColor: 'var(--vico-bg-muted)',
                                color: 'var(--vico-text-secondary)',
                              }}
                            >
                              Mẫu thử
                            </span>
                          ) : (
                            <>
                              <select
                                value={row.product_id || ''}
                                onChange={(e) => {
                                  const pid = e.target.value ? Number(e.target.value) : null;
                                  const p = products.find((x) => x.id === pid) || null;
                                  const next = [...previewRows];
                                  next[idx] = {
                                    ...row,
                                    product_id: pid,
                                    matched_product_code: p?.code || null,
                                    matched_product_name: p?.name || null,
                                  };
                                  setPreviewRows(next);
                                }}
                                className="h-8 w-full border rounded-lg px-2 text-xs font-medium"
                                style={{
                                  backgroundColor: 'var(--vico-bg-canvas)',
                                  borderColor: row.product_id
                                    ? 'var(--vico-success)'
                                    : 'var(--vico-danger)',
                                  color: row.product_id
                                    ? 'var(--vico-success-text)'
                                    : 'var(--vico-danger-text)',
                                }}
                              >
                                <option value="">-- Chưa khớp --</option>
                                {products.map((p) => (
                                  <option key={p.id} value={p.id}>
                                    {p.code} — {p.name}
                                  </option>
                                ))}
                              </select>
                              {!row.matched_product_code && row.product_id && (
                                <label
                                  className="inline-flex items-center gap-1.5 text-[11px]"
                                  style={{ color: 'var(--vico-text-secondary)' }}
                                >
                                  <input
                                    type="checkbox"
                                    checked={saveAliasMap[row.product_name_clean] !== false}
                                    onChange={(e) =>
                                      setSaveAliasMap({
                                        ...saveAliasMap,
                                        [row.product_name_clean]: e.target.checked,
                                      })
                                    }
                                    className="accent-[var(--vico-primary)]"
                                  />
                                  Lưu Alias tự động
                                </label>
                              )}
                            </>
                          )}
                        </td>
                        <td className="p-2 text-right font-mono">
                          {row.weight_per_cluster_kg ?? '—'}
                        </td>
                        <td className="p-2 font-mono">{row.plan_expr || row.planned_clusters}</td>
                        <td className="p-2">{row.process_type}</td>
                        <td className="p-2 text-center font-mono">{row.heat_batch_no || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setPreview(null);
                    setPreviewRows([]);
                  }}
                  className="min-h-[44px] md:min-h-0 md:h-9 w-full sm:w-auto px-4 rounded-lg vico-btn-secondary text-[13px] font-medium"
                >
                  Hủy xem trước
                </button>
                <button
                  type="button"
                  disabled={committingPlan}
                  onClick={handleCommitPlan}
                  className="min-h-[44px] md:min-h-0 md:h-9 w-full sm:w-auto px-4 rounded-lg vico-btn-primary text-[13px] font-semibold inline-flex items-center justify-center gap-1.5"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  {committingPlan ? 'Đang nạp...' : 'Xác nhận nạp Kế hoạch'}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Danh sách sản phẩm trong kế hoạch — 1 cột duy nhất, gõ thẳng số thùng vào Bơm 1 / Bơm 2 */}
      <div className="space-y-3">
        {lfcPlanItems.length === 0 ? (
          <div
            className="border border-dashed rounded-xl p-8 text-center space-y-3"
            style={{
              backgroundColor: 'var(--vico-bg-surface)',
              borderColor: 'var(--vico-border-strong)',
            }}
          >
            <div
              className="text-sm font-semibold"
              style={{ color: 'var(--vico-text-secondary)' }}
            >
              Chưa có danh sách sản phẩm LFC trong Kế hoạch đúc này.
            </div>
            <p className="text-xs" style={{ color: 'var(--vico-text-muted)' }}>
              Bấm nút <strong>Import KH Đúc (Excel)</strong> ở trên để nạp danh sách sản phẩm, hoặc thêm sản phẩm ngoài kế hoạch bên dưới.
            </p>
          </div>
        ) : (
          lfcPlanItems.map((item: CastingPlanItemData, idx: number) => {
            const rowFlasks = flasksByPlanItemId.get(item.id) || [];
            const pump1Flasks = rowFlasks.filter((f) => (f.pump_code || 1) === 1);
            const pump2Flasks = rowFlasks.filter((f) => f.pump_code === 2);
            const targetCount = Math.max(1, item.planned_clusters || 1);
            const currentCount = Math.max(rowFlasks.length, item.packed_clusters || 0);
            const isComplete = currentCount >= targetCount;

            return (
              <div
                key={item.id}
                className="rounded-xl border p-3.5 sm:p-4 space-y-2.5"
                style={{
                  backgroundColor: 'var(--vico-bg-surface)',
                  borderColor: isComplete ? 'var(--vico-success)' : 'var(--vico-border)',
                  boxShadow: 'var(--vico-shadow-sm)',
                }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span
                      className="inline-flex items-center justify-center min-w-[26px] h-6 px-1.5 rounded-md border text-xs font-mono font-bold tabular-nums shrink-0"
                      style={{
                        backgroundColor: 'var(--vico-bg-muted)',
                        borderColor: 'var(--vico-border)',
                        color: 'var(--vico-text-secondary)',
                      }}
                    >
                      {idx + 1}
                    </span>
                    <span
                      className="text-[15px] font-bold whitespace-normal break-words leading-snug"
                      style={{ color: 'var(--vico-text-primary)' }}
                    >
                      {item.product_name_clean}
                    </span>
                    {item.product?.code && (
                      <span
                        className="px-2 py-0.5 rounded border font-mono text-[11px] font-semibold whitespace-normal break-words"
                        style={{
                          backgroundColor: 'var(--vico-success-soft)',
                          borderColor: 'var(--vico-success)',
                          color: 'var(--vico-success-text)',
                        }}
                      >
                        {item.product.code}
                      </span>
                    )}
                    {item.weight_per_cluster_kg != null && (
                      <span
                        className="text-xs font-mono font-semibold"
                        style={{ color: 'var(--vico-text-secondary)' }}
                      >
                        · {item.weight_per_cluster_kg} kg
                      </span>
                    )}
                    {item.heat_batch_no && (
                      <span
                        className="text-xs whitespace-normal break-words"
                        style={{ color: 'var(--vico-text-muted)' }}
                      >
                        · Mẻ {item.heat_batch_no}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <span
                      className="px-2.5 py-1 rounded-full text-xs font-bold border"
                      style={
                        isComplete
                          ? {
                              backgroundColor: 'var(--vico-success-soft)',
                              borderColor: 'var(--vico-success)',
                              color: 'var(--vico-success-text)',
                            }
                          : {
                              backgroundColor: 'var(--vico-primary-soft)',
                              borderColor: 'var(--vico-primary)',
                              color: 'var(--vico-primary-text)',
                            }
                      }
                    >
                      Đã xếp: {currentCount} / {targetCount} thùng {isComplete ? '✓' : ''}
                    </span>
                  </div>
                </div>

                {renderPumpRow({
                  pumpCode: 1,
                  rowFlasks: pump1Flasks,
                  inputKey: `plan-${item.id}:1`,
                  onAssign: () =>
                    handleAssignFlasksForTarget({
                      inputKey: `plan-${item.id}:1`,
                      pumpCode: 1,
                      castingPlanItemId: item.id,
                      productId: item.product_id,
                      productName: item.product_name_clean,
                      pcsPerCluster: item.pcs_per_cluster || 1,
                      weightKg: item.weight_per_cluster_kg,
                      heatCode: item.heat_batch_no || null,
                    }),
                })}

                {renderPumpRow({
                  pumpCode: 2,
                  rowFlasks: pump2Flasks,
                  inputKey: `plan-${item.id}:2`,
                  onAssign: () =>
                    handleAssignFlasksForTarget({
                      inputKey: `plan-${item.id}:2`,
                      pumpCode: 2,
                      castingPlanItemId: item.id,
                      productId: item.product_id,
                      productName: item.product_name_clean,
                      pcsPerCluster: item.pcs_per_cluster || 1,
                      weightKg: item.weight_per_cluster_kg,
                      heatCode: item.heat_batch_no || null,
                    }),
                })}
              </div>
            );
          })
        )}

        {/* Sản phẩm ngoài kế hoạch đã gán trong ca */}
        {offPlanGroups.map((grp, idx) => {
          const p1 = grp.flasks.filter((f) => (f.pump_code || 1) === 1);
          const p2 = grp.flasks.filter((f) => f.pump_code === 2);
          return (
            <div
              key={grp.key}
              className="rounded-xl border p-3.5 sm:p-4 space-y-2.5"
              style={{
                backgroundColor: 'var(--vico-bg-surface)',
                borderColor: 'var(--vico-border)',
                boxShadow: 'var(--vico-shadow-sm)',
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className="inline-flex items-center justify-center min-w-[26px] h-6 px-1.5 rounded-md border text-xs font-mono font-bold tabular-nums shrink-0"
                    style={{
                      backgroundColor: 'var(--vico-bg-muted)',
                      borderColor: 'var(--vico-border)',
                      color: 'var(--vico-text-secondary)',
                    }}
                  >
                    {lfcPlanItems.length + idx + 1}
                  </span>
                  <span
                    className="text-[15px] font-bold whitespace-normal break-words leading-snug"
                    style={{ color: 'var(--vico-text-primary)' }}
                  >
                    {grp.productName}
                  </span>
                  <span
                    className="px-2 py-0.5 rounded text-[11px] font-semibold"
                    style={{
                      backgroundColor: 'var(--vico-bg-muted)',
                      color: 'var(--vico-text-secondary)',
                    }}
                  >
                    Ngoài kế hoạch
                  </span>
                  {grp.weightKg != null && (
                    <span
                      className="text-xs font-mono"
                      style={{ color: 'var(--vico-text-secondary)' }}
                    >
                      · {grp.weightKg} kg
                    </span>
                  )}
                </div>
                <span
                  className="px-2.5 py-1 rounded-full text-xs font-bold"
                  style={{
                    backgroundColor: 'var(--vico-bg-muted)',
                    color: 'var(--vico-text-secondary)',
                  }}
                >
                  Đã xếp: {grp.flasks.length} thùng
                </span>
              </div>

              {renderPumpRow({
                pumpCode: 1,
                rowFlasks: p1,
                inputKey: `off-${grp.key}:1`,
                onAssign: () =>
                  handleAssignFlasksForTarget({
                    inputKey: `off-${grp.key}:1`,
                    pumpCode: 1,
                    castingPlanItemId: null,
                    productId: grp.productId,
                    productName: grp.productName,
                    pcsPerCluster: 1,
                    weightKg: grp.weightKg,
                    heatCode: null,
                  }),
              })}

              {renderPumpRow({
                pumpCode: 2,
                rowFlasks: p2,
                inputKey: `off-${grp.key}:2`,
                onAssign: () =>
                  handleAssignFlasksForTarget({
                    inputKey: `off-${grp.key}:2`,
                    pumpCode: 2,
                    castingPlanItemId: null,
                    productId: grp.productId,
                    productName: grp.productName,
                    pcsPerCluster: 1,
                    weightKg: grp.weightKg,
                    heatCode: null,
                  }),
              })}
            </div>
          );
        })}

        {/* Nút thêm sản phẩm ngoài kế hoạch (tối ưu responsive 1366x768) */}
        {canOperate && (
          <div
            className="rounded-xl border p-3.5"
            style={{
              backgroundColor: 'var(--vico-bg-surface)',
              borderColor: 'var(--vico-border)',
              boxShadow: 'var(--vico-shadow-sm)',
            }}
          >
            {!showCustomForm ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setShowCustomForm(true)}
                  className="min-h-[44px] md:min-h-0 md:h-9 w-full sm:w-auto px-3.5 rounded-lg vico-btn-secondary text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" style={{ color: 'var(--vico-primary)' }} />
                  Thêm sản phẩm ngoài kế hoạch
                </button>
                {onOpenMobilePouring && (
                  <button
                    type="button"
                    onClick={() => onOpenMobilePouring(effectiveDate, effectiveShift)}
                    className="min-h-[44px] md:min-h-0 md:h-9 w-full sm:w-auto px-3.5 rounded-lg vico-btn-tonal text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                  >
                    <Smartphone className="w-3.5 h-3.5" />
                    Mở Bãi rót 1 chạm ({flasks.length} thùng)
                  </button>
                )}
              </div>
            ) : (
              <form onSubmit={handleAddCustomProductFlasks} className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="text-xs font-bold whitespace-normal break-words"
                    style={{ color: 'var(--vico-text-primary)' }}
                  >
                    Xếp thùng cho sản phẩm ngoài kế hoạch
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowCustomForm(false)}
                    aria-label="Đóng biểu mẫu thêm sản phẩm ngoài kế hoạch"
                    className="min-w-[44px] min-h-[44px] md:min-w-[36px] md:min-h-[36px] rounded-lg inline-flex items-center justify-center shrink-0 vico-btn-secondary"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div className="grid grid-cols-2 lg:grid-cols-12 gap-2.5 sm:gap-3 items-end text-xs">
                  <div className="col-span-2 lg:col-span-4">
                    <label
                      className="block font-semibold mb-1"
                      style={{ color: 'var(--vico-text-secondary)' }}
                    >
                      Sản phẩm
                    </label>
                    <select
                      value={customProdId}
                      onChange={(e) => setCustomProdId(Number(e.target.value))}
                      className="min-h-[44px] md:min-h-0 md:h-9 w-full border rounded-lg px-2.5 text-xs"
                      style={{
                        backgroundColor: 'var(--vico-bg-canvas)',
                        borderColor: 'var(--vico-border-strong)',
                        color: 'var(--vico-text-primary)',
                      }}
                    >
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.code} — {p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="col-span-1 lg:col-span-2">
                    <label
                      className="block font-semibold mb-1"
                      style={{ color: 'var(--vico-info-text)' }}
                    >
                      Số thùng Bơm 1
                    </label>
                    <input
                      value={customPump1Text}
                      onChange={(e) => setCustomPump1Text(e.target.value)}
                      placeholder="VD: 21-24"
                      className="min-h-[44px] md:min-h-0 md:h-9 w-full border rounded-lg px-2.5 text-xs"
                      style={{
                        backgroundColor: 'var(--vico-bg-canvas)',
                        borderColor: 'var(--vico-border-strong)',
                        color: 'var(--vico-text-primary)',
                      }}
                    />
                  </div>
                  <div className="col-span-1 lg:col-span-2">
                    <label
                      className="block font-semibold mb-1"
                      style={{ color: 'var(--vico-warning-text)' }}
                    >
                      Số thùng Bơm 2
                    </label>
                    <input
                      value={customPump2Text}
                      onChange={(e) => setCustomPump2Text(e.target.value)}
                      placeholder="VD: 25, 26"
                      className="min-h-[44px] md:min-h-0 md:h-9 w-full border rounded-lg px-2.5 text-xs"
                      style={{
                        backgroundColor: 'var(--vico-bg-canvas)',
                        borderColor: 'var(--vico-border-strong)',
                        color: 'var(--vico-text-primary)',
                      }}
                    />
                  </div>
                  <div className="col-span-2 sm:col-span-1 lg:col-span-2">
                    <label
                      className="block font-semibold mb-1"
                      style={{ color: 'var(--vico-text-secondary)' }}
                    >
                      Mẻ (tùy chọn)
                    </label>
                    <input
                      value={customHeatCode}
                      onChange={(e) => setCustomHeatCode(e.target.value)}
                      placeholder="VD: ME-01"
                      className="min-h-[44px] md:min-h-0 md:h-9 w-full border rounded-lg px-2.5 text-xs font-mono"
                      style={{
                        backgroundColor: 'var(--vico-bg-canvas)',
                        borderColor: 'var(--vico-border-strong)',
                        color: 'var(--vico-text-primary)',
                      }}
                    />
                  </div>
                  <div className="col-span-2 sm:col-span-1 lg:col-span-2">
                    <button
                      type="submit"
                      disabled={busyKey === 'custom-add'}
                      className="min-h-[44px] md:min-h-0 md:h-9 w-full px-3 rounded-lg vico-btn-primary text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      {busyKey === 'custom-add' ? 'Đang lưu...' : 'Lưu thùng'}
                    </button>
                  </div>
                </div>
              </form>
            )}
          </div>
        )}
      </div>

      {/* Modal thao tác an toàn trên chip thùng (Đổi bơm / Yêu cầu xóa) */}
      {chipActionFlask && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-2xs flex items-center justify-center p-3 sm:p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setChipActionFlask(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm max-h-[92dvh] flex flex-col rounded-2xl border shadow-2xl overflow-hidden"
            style={{
              backgroundColor: 'var(--vico-bg-surface)',
              borderColor: 'var(--vico-border)',
              color: 'var(--vico-text-primary)',
            }}
          >
            <div
              className="shrink-0 flex items-start justify-between gap-2 border-b px-4 sm:px-5 py-3"
              style={{ borderColor: 'var(--vico-border)' }}
            >
              <h3 className="text-sm font-bold whitespace-normal break-words leading-snug min-w-0 flex-1 pt-0.5">
                Thao tác Thùng #{chipActionFlask.flask_no} (Bơm {chipActionFlask.pump_code || 1})
              </h3>
              <button
                type="button"
                onClick={() => setChipActionFlask(null)}
                title="Đóng"
                aria-label="Đóng hộp thoại"
                className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 sm:w-8 sm:h-8 rounded-lg vico-btn-secondary inline-flex items-center justify-center shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-5 py-4">
              <p
                className="text-xs whitespace-normal break-words leading-snug"
                style={{ color: 'var(--vico-text-muted)' }}
              >
                Sản phẩm:{' '}
                <strong style={{ color: 'var(--vico-text-primary)' }}>
                  {chipActionFlask.clusters[0]?.product_name_snapshot || 'Chưa gán SP'}
                </strong>
              </p>
            </div>

            <div
              className="shrink-0 px-4 sm:px-5 py-3 border-t flex flex-col gap-2"
              style={{ borderColor: 'var(--vico-border)' }}
            >
              <button
                type="button"
                disabled={busyKey === `flask-${chipActionFlask.id}`}
                onClick={() => handleToggleFlaskPump(chipActionFlask)}
                className="min-h-[44px] w-full px-4 rounded-xl vico-btn-primary text-xs font-semibold inline-flex items-center justify-center gap-2"
              >
                <ArrowLeftRight className="w-4 h-4" />
                <span>
                  Chuyển sang Bơm {(chipActionFlask.pump_code || 1) === 1 ? 2 : 1}
                </span>
              </button>

              <button
                type="button"
                disabled={busyKey === `flask-${chipActionFlask.id}`}
                onClick={() => handleDeleteFlask(chipActionFlask)}
                className="min-h-[44px] w-full px-4 rounded-xl vico-btn-destructive text-xs font-semibold inline-flex items-center justify-center gap-2"
              >
                <Trash2 className="w-4 h-4" />
                <span>Xóa Thùng #{chipActionFlask.flask_no}</span>
              </button>

              <button
                type="button"
                onClick={() => setChipActionFlask(null)}
                className="min-h-[44px] md:min-h-[40px] w-full px-4 rounded-xl vico-btn-secondary text-xs font-medium"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal xác nhận xóa thùng (cấm xóa 1 chạm không xác nhận) */}
      <ConfirmReasonModal
        open={Boolean(deleteTargetFlask)}
        variant="destructive"
        reasonRequired={false}
        title={
          deleteTargetFlask
            ? `Xác nhận xóa Thùng #${deleteTargetFlask.flask_no}?`
            : 'Xác nhận xóa thùng?'
        }
        description={
          deleteTargetFlask
            ? `Thùng #${deleteTargetFlask.flask_no} (Bơm ${deleteTargetFlask.pump_code || 1} — ${deleteTargetFlask.clusters[0]?.product_name_snapshot || 'Chưa gán SP'}) sẽ bị xóa khỏi danh sách xếp thùng ca này.`
            : undefined
        }
        confirmLabel="Xóa thùng"
        cancelLabel="Hủy"
        loading={deletingFlask}
        onConfirm={confirmDeleteFlask}
        onCancel={() => {
          if (!deletingFlask) setDeleteTargetFlask(null);
        }}
      />
    </div>
  );
};
