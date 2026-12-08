import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  ArrowRight,
  CheckCircle2,
  FileSpreadsheet,
  Flame,
  Plus,
  RefreshCw,
  Smartphone,
  Upload,
  X,
} from 'lucide-react';
import { apiFetch, apiPostFormData } from '../api';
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

interface Props {
  session: AuthSession;
  embedded?: boolean;
  controlledDate?: string;
  controlledShiftCode?: string;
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
  onOpenMobilePouring,
  onSwitchToBm0402,
}) => {
  const canOperate = Boolean(
    session.permissions['lfc_ops.operate'] || session.permissions['reports.create_edit_own_24h'],
  );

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
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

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
      setFeedback({ type: 'err', text: (err as Error).message });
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
      await loadContext(initDate, initShift);
    };
    boot().catch((err) => setFeedback({ type: 'err', text: (err as Error).message }));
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
    setFeedback(null);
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
      setFeedback({ type: 'err', text: (err as Error).message });
    } finally {
      setUploadingPreview(false);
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
    setFeedback(null);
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
      setFeedback({
        type: 'ok',
        text: `Đã nạp Kế hoạch đúc ${created.items.filter((i) => i.process_type === 'LFC').length} dòng LFC thành công!`,
      });
    } catch (err) {
      setFeedback({ type: 'err', text: (err as Error).message });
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
      setFeedback({ type: 'err', text: parsed.error });
      return;
    }

    setBusyKey(params.inputKey);
    setFeedback(null);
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
      setFeedback({
        type: 'ok',
        text: `Đã xếp ${created.length} thùng (${created.map((f) => `#${f.flask_no}`).join(', ')}) vào Bơm ${params.pumpCode} cho ${params.productName}!`,
      });
    } catch (err) {
      setFeedback({ type: 'err', text: (err as Error).message });
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleFlaskPump = async (flask: LfcFlaskData) => {
    if (!canOperate || isFlaskLocked(flask)) return;
    const targetPump = (flask.pump_code || 1) === 1 ? 2 : 1;
    setBusyKey(`flask-${flask.id}`);
    setFeedback(null);
    try {
      const updated = await apiFetch<LfcFlaskData>(`/api/lfc/flasks/${flask.id}`, {
        method: 'PUT',
        body: JSON.stringify({ pump_code: targetPump }),
      });
      setFlasks((prev) => prev.map((f) => (f.id === updated.id ? updated : f)));
      setFeedback({
        type: 'ok',
        text: `Đã chuyển Thùng #${flask.flask_no} sang Bơm ${targetPump}.`,
      });
    } catch (err) {
      setFeedback({ type: 'err', text: (err as Error).message });
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteFlask = async (flask: LfcFlaskData) => {
    if (!canOperate || isFlaskLocked(flask)) return;
    setBusyKey(`flask-${flask.id}`);
    setFeedback(null);
    try {
      await apiFetch(`/api/lfc/flasks/${flask.id}`, { method: 'DELETE' });
      await loadContext(effectiveDate, effectiveShift);
      setFeedback({
        type: 'ok',
        text: `Đã xóa Thùng #${flask.flask_no}.`,
      });
    } catch (err) {
      setFeedback({ type: 'err', text: (err as Error).message });
    } finally {
      setBusyKey(null);
    }
  };

  const handleAddCustomProductFlasks = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canOperate) return;
    const prod = products.find((p) => p.id === customProdId);
    if (!prod) {
      setFeedback({ type: 'err', text: 'Vui lòng chọn sản phẩm.' });
      return;
    }

    const p1Parsed = customPump1Text.trim()
      ? parseFlaskNosInput(customPump1Text)
      : { nos: [], error: null };
    if (p1Parsed.error) {
      setFeedback({ type: 'err', text: `Bơm 1: ${p1Parsed.error}` });
      return;
    }
    const p2Parsed = customPump2Text.trim()
      ? parseFlaskNosInput(customPump2Text)
      : { nos: [], error: null };
    if (p2Parsed.error) {
      setFeedback({ type: 'err', text: `Bơm 2: ${p2Parsed.error}` });
      return;
    }
    if (p1Parsed.nos.length === 0 && p2Parsed.nos.length === 0) {
      setFeedback({ type: 'err', text: 'Nhập số thùng cho Bơm 1 hoặc Bơm 2.' });
      return;
    }
    const overlap = p1Parsed.nos.filter((n) => p2Parsed.nos.includes(n));
    if (overlap.length > 0) {
      setFeedback({
        type: 'err',
        text: `Số thùng bị trùng giữa Bơm 1 và Bơm 2: #${overlap.join(', #')}.`,
      });
      return;
    }

    setBusyKey('custom-add');
    setFeedback(null);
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
      setFeedback({
        type: 'ok',
        text: `Đã thêm ${count} thùng ngoài kế hoạch cho ${prod.name}!`,
      });
    } catch (err) {
      setFeedback({ type: 'err', text: (err as Error).message });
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
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#FEF3F2] border border-[#FECDCA] text-[#B42318] text-xs font-bold"
        >
          <Flame className="w-3 h-3 animate-pulse" />
          Thùng {f.flask_no} · Đang rót
        </span>
      );
    }

    if (locked) {
      return (
        <span
          key={f.id}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#ECFDF3] border border-[#ABEFC6] text-[#027A48] text-xs font-semibold"
        >
          ✓ Thùng {f.flask_no}
          {pouredTime != null ? ` (${pouredTime}s)` : ''}
        </span>
      );
    }

    const otherPump = (f.pump_code || 1) === 1 ? 2 : 1;
    return (
      <span
        key={f.id}
        className="inline-flex items-center gap-1 pl-2.5 pr-1 py-1 rounded-lg bg-[#EFF4FF] border border-[#B2DDFF] text-[#1D4ED8] text-xs font-semibold"
      >
        <span>Thùng {f.flask_no}</span>
        {canOperate && (
          <>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => handleToggleFlaskPump(f)}
              title={`Chuyển sang Bơm ${otherPump}`}
              className="ml-0.5 px-1.5 py-0.5 rounded bg-white/80 hover:bg-white text-[11px] text-[#344054] border border-[#D0D5DD] inline-flex items-center gap-0.5 transition disabled:opacity-50"
            >
              <ArrowLeftRight className="w-2.5 h-2.5" />
              B{otherPump}
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => handleDeleteFlask(f)}
              title={`Xóa Thùng ${f.flask_no}`}
              className="p-0.5 rounded hover:bg-[#FEE4E2] text-[#667085] hover:text-[#B42318] transition disabled:opacity-50"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </>
        )}
      </span>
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
        className={`rounded-lg border p-2.5 flex flex-wrap items-center gap-2 ${
          isP1 ? 'bg-[#F8FAFF] border-[#DCE7FE]' : 'bg-[#FFF9F5] border-[#FDE2CE]'
        }`}
      >
        <span
          className={`shrink-0 px-2.5 py-1 rounded-md text-xs font-bold ${
            isP1 ? 'bg-[#1D4ED8] text-white' : 'bg-[#C2410C] text-white'
          }`}
        >
          BƠM {params.pumpCode}
        </span>

        <div className="flex flex-wrap items-center gap-1.5 flex-1 min-w-[160px]">
          {params.rowFlasks.length === 0 ? (
            <span className="text-xs text-[#667085] italic">Chưa gán thùng nào</span>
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
              className="h-9 flex-1 sm:w-52 bg-white border border-[#D0D5DD] rounded-lg px-2.5 text-xs font-medium text-[#101828] focus:outline-none focus:border-[#4F46E5]"
            />
            <button
              type="button"
              disabled={isSubmitting}
              onClick={params.onAssign}
              className={`h-9 px-3 rounded-lg text-xs font-semibold text-white shrink-0 inline-flex items-center gap-1 transition disabled:opacity-50 ${
                isP1 ? 'bg-[#1D4ED8] hover:bg-[#1E40AF]' : 'bg-[#C2410C] hover:bg-[#9A3412]'
              }`}
            >
              <Plus className="w-3.5 h-3.5" />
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
            <h1 className="text-[22px] leading-7 font-bold tracking-[-0.015em] text-[#101828]">
              Kế hoạch &amp; Xếp thùng LFC
            </h1>
            <p className="text-xs text-[#667085] mt-0.5">
              Nhập danh sách số thùng cho từng sản phẩm (chia sẵn Bơm 1 / Bơm 2) để chuyển ra Bãi rót.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="date"
              value={reportDate}
              onChange={(e) => {
                const d = e.target.value;
                setReportDate(d);
                setImportPlanDate(d);
                loadContext(d, shiftCode).catch(console.error);
              }}
              className="h-9 bg-white border border-[#D0D5DD] rounded-lg px-2.5 text-[13px] text-[#101828]"
            />
            <select
              value={shiftCode}
              onChange={(e) => {
                const s = e.target.value;
                setShiftCode(s);
                setImportShiftCode(s);
                loadContext(reportDate, s).catch(console.error);
              }}
              className="h-9 bg-white border border-[#D0D5DD] rounded-lg px-2.5 text-[13px] text-[#101828]"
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
      <div className="bg-white border border-[#EAECF0] rounded-xl p-3 sm:p-4 flex flex-wrap items-center justify-between gap-3 shadow-[0_1px_2px_rgba(16,24,40,0.03)]">
        <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[240px]">
          <select
            value={selectedPlanId || ''}
            onChange={(e) => setSelectedPlanId(e.target.value ? Number(e.target.value) : null)}
            className="h-9 max-w-full sm:w-80 bg-white border border-[#D0D5DD] rounded-lg px-2.5 text-xs font-medium text-[#101828]"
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
            <span className="px-2.5 py-1 rounded-full bg-[#F2F4F7] text-[#344054] font-semibold">
              Tổng ca: {pumpStats.total} thùng
            </span>
            <span className="px-2.5 py-1 rounded-full bg-[#EFF4FF] text-[#1D4ED8] font-semibold">
              Bơm 1: {pumpStats.p1}
            </span>
            <span className="px-2.5 py-1 rounded-full bg-[#FFF7ED] text-[#C2410C] font-semibold">
              Bơm 2: {pumpStats.p2}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canOperate && (
            <button
              type="button"
              onClick={() => setShowImportPanel((v) => !v)}
              className={`h-9 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 border transition ${
                showImportPanel
                  ? 'bg-[#EEF2FF] border-[#C7D2FE] text-[#4338CA]'
                  : 'bg-white border-[#D0D5DD] hover:bg-[#F9FAFB] text-[#344054]'
              }`}
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-[#4F46E5]" />
              <span>{showImportPanel ? 'Đóng Import Excel' : 'Import KH Đúc (Excel)'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => loadContext(effectiveDate, effectiveShift)}
            className="h-9 px-3 rounded-lg bg-white border border-[#D0D5DD] hover:bg-[#F9FAFB] text-xs font-medium text-[#344054] inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingData ? 'animate-spin' : ''}`} />
            Làm mới
          </button>
          {onSwitchToBm0402 && (
            <button
              type="button"
              onClick={() => onSwitchToBm0402(effectiveDate, effectiveShift)}
              className="h-9 px-3 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-2xs transition"
            >
              <span>Sang Báo cáo BM.04.02</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {feedback && (
        <div
          className={`p-3 rounded-xl border text-xs font-medium flex items-center justify-between gap-2 ${
            feedback.type === 'ok'
              ? 'bg-[#ECFDF3] border-[#ABEFC6] text-[#027A48]'
              : 'bg-[#FEF3F2] border-[#FECDCA] text-[#B42318]'
          }`}
        >
          <span className="flex items-center gap-2">
            {feedback.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span>{feedback.text}</span>
          </span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="p-0.5 rounded hover:bg-black/5"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Khung Import Excel (thu gọn khi chưa bấm) */}
      {showImportPanel && (
        <div className="bg-white rounded-xl border border-[#C7D2FE] p-4 sm:p-5 space-y-4 shadow-[0_1px_2px_rgba(16,24,40,0.03)]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-[15px] font-bold text-[#101828]">
                Nạp file Kế hoạch đúc Excel (BM.KHVT.01.11 / KH Duc.xlsx)
              </h2>
              <p className="text-xs text-[#667085] mt-0.5">
                Tự động tách dòng LFC / Alphaset, đọc khối lượng/chùm và mẻ nấu từ file Excel.
              </p>
            </div>
            <div>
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
                className="h-9 px-4 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white text-[13px] font-semibold inline-flex items-center gap-1.5 shadow-2xs transition disabled:opacity-50"
              >
                <Upload className="w-4 h-4" />
                {uploadingPreview ? 'Đang phân tích Excel...' : 'Chọn file KH Duc.xlsx'}
              </button>
            </div>
          </div>

          {preview && (
            <div className="space-y-4 pt-3 border-t border-[#EAECF0]">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end text-xs">
                <div>
                  <label className="block font-semibold text-[#344054] mb-1">Sheet ngày</label>
                  <select
                    value={preview.sheet_name}
                    onChange={(e) => {
                      if (selectedFile) runPreviewUpload(selectedFile, e.target.value);
                    }}
                    className="h-9 w-full bg-white border border-[#D0D5DD] rounded-lg px-2.5 text-xs font-mono"
                  >
                    {preview.sheet_names.map((sn) => (
                      <option key={sn} value={sn}>
                        Sheet &apos;{sn}&apos;
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-[#344054] mb-1">Ngày kế hoạch</label>
                  <input
                    type="date"
                    value={importPlanDate}
                    onChange={(e) => setImportPlanDate(e.target.value)}
                    className="h-9 w-full bg-white border border-[#D0D5DD] rounded-lg px-2.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#344054] mb-1">Ca áp dụng</label>
                  <select
                    value={importShiftCode}
                    onChange={(e) => setImportShiftCode(e.target.value)}
                    className="h-9 w-full bg-white border border-[#D0D5DD] rounded-lg px-2.5 text-xs"
                  >
                    {shifts.map((s) => (
                      <option key={s.id} value={s.code}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="lg:col-span-2">
                  <label className="block font-semibold text-[#344054] mb-1">Ghi chú</label>
                  <input
                    value={importNotes}
                    onChange={(e) => setImportNotes(e.target.value)}
                    placeholder={preview.detected_workshop || 'PX Đúc 1...'}
                    className="h-9 w-full bg-white border border-[#D0D5DD] rounded-lg px-3 text-xs"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="px-2.5 py-1 rounded-full bg-[#EEF2FF] border border-[#C7D2FE] text-[#4338CA] font-semibold">
                  LFC: {preview.lfc_rows} dòng
                </span>
                <span className="px-2.5 py-1 rounded-full bg-[#FFFAEB] border border-[#FEDF89] text-[#B54708] font-semibold">
                  Alphaset: {preview.alfaset_rows} dòng
                </span>
                {preview.unmatched_product_names.length > 0 && (
                  <span className="px-2.5 py-1 rounded-full bg-[#FEF3F2] border border-[#FECDCA] text-[#B42318] font-semibold">
                    {preview.unmatched_product_names.length} tên chưa khớp Danh mục SP
                  </span>
                )}
              </div>

              <div className="overflow-x-auto border border-[#EAECF0] rounded-xl max-h-80">
                <table className="w-full text-xs border-collapse bg-white">
                  <thead className="sticky top-0 bg-[#F9FAFB]">
                    <tr className="border-b border-[#EAECF0] text-[11.5px] font-semibold text-[#475467] text-left">
                      <th className="p-2 text-center w-10">TT</th>
                      <th className="p-2">Sản phẩm</th>
                      <th className="p-2">Khớp Danh mục SP</th>
                      <th className="p-2 text-right">Kg/chùm</th>
                      <th className="p-2">Kế hoạch</th>
                      <th className="p-2">Loại</th>
                      <th className="p-2 text-center">Mẻ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F2F4F7]">
                    {previewRows.map((row, idx) => (
                      <tr key={idx} className="hover:bg-[#F9FAFB]/70">
                        <td className="p-2 text-center font-mono text-[#667085]">{row.line_no}</td>
                        <td className="p-2 font-semibold text-[#101828]">
                          {row.product_name_clean}
                          {row.serial_range_text && (
                            <div className="text-[11px] font-mono font-normal text-[#667085]">
                              {row.serial_range_text}
                            </div>
                          )}
                        </td>
                        <td className="p-2 min-w-[200px] space-y-1">
                          {row.is_test_sample ? (
                            <span className="px-2 py-0.5 rounded bg-[#F2F4F7] text-[#475467]">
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
                                className={`h-8 w-full border rounded-lg px-2 text-xs bg-white ${
                                  row.product_id
                                    ? 'border-[#ABEFC6] text-[#027A48] font-medium'
                                    : 'border-[#FECDCA] text-[#B42318]'
                                }`}
                              >
                                <option value="">-- Chưa khớp --</option>
                                {products.map((p) => (
                                  <option key={p.id} value={p.id}>
                                    {p.code} — {p.name}
                                  </option>
                                ))}
                              </select>
                              {!row.matched_product_code && row.product_id && (
                                <label className="inline-flex items-center gap-1.5 text-[11px] text-[#475467]">
                                  <input
                                    type="checkbox"
                                    checked={saveAliasMap[row.product_name_clean] !== false}
                                    onChange={(e) =>
                                      setSaveAliasMap({
                                        ...saveAliasMap,
                                        [row.product_name_clean]: e.target.checked,
                                      })
                                    }
                                    className="accent-[#4F46E5]"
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

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setPreview(null);
                    setPreviewRows([]);
                  }}
                  className="h-9 px-4 rounded-lg bg-white border border-[#D0D5DD] text-[13px] font-medium text-[#344054]"
                >
                  Hủy xem trước
                </button>
                <button
                  type="button"
                  disabled={committingPlan}
                  onClick={handleCommitPlan}
                  className="h-9 px-4 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white text-[13px] font-semibold inline-flex items-center gap-1.5 shadow-2xs disabled:opacity-50"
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
          <div className="bg-white border border-dashed border-[#D0D5DD] rounded-xl p-8 text-center space-y-3">
            <div className="text-sm font-semibold text-[#344054]">
              Chưa có danh sách sản phẩm LFC trong Kế hoạch đúc này.
            </div>
            <p className="text-xs text-[#667085]">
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
                className={`bg-white rounded-xl border p-3.5 sm:p-4 space-y-2.5 shadow-[0_1px_2px_rgba(16,24,40,0.03)] ${
                  isComplete ? 'border-[#ABEFC6]' : 'border-[#EAECF0]'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span className="inline-flex items-center justify-center min-w-[26px] h-6 px-1.5 rounded-md bg-[#F2F4F7] border border-[#EAECF0] text-xs font-mono font-bold text-[#344054] tabular-nums shrink-0">
                      {idx + 1}
                    </span>
                    <span className="text-[15px] font-bold text-[#101828]">
                      {item.product_name_clean}
                    </span>
                    {item.product?.code && (
                      <span className="px-2 py-0.5 rounded bg-[#ECFDF3] border border-[#ABEFC6] text-[#027A48] font-mono text-[11px] font-semibold">
                        {item.product.code}
                      </span>
                    )}
                    {item.weight_per_cluster_kg != null && (
                      <span className="text-xs font-mono font-semibold text-[#475467]">
                        · {item.weight_per_cluster_kg} kg
                      </span>
                    )}
                    {item.heat_batch_no && (
                      <span className="text-xs text-[#667085]">· Mẻ {item.heat_batch_no}</span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <span
                      className={`px-2.5 py-1 rounded-full text-xs font-bold ${
                        isComplete
                          ? 'bg-[#ECFDF3] text-[#027A48] border border-[#ABEFC6]'
                          : 'bg-[#EEF2FF] text-[#4338CA] border border-[#C7D2FE]'
                      }`}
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
              className="bg-white rounded-xl border border-[#EAECF0] p-3.5 sm:p-4 space-y-2.5 shadow-[0_1px_2px_rgba(16,24,40,0.03)]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center justify-center min-w-[26px] h-6 px-1.5 rounded-md bg-[#F2F4F7] border border-[#EAECF0] text-xs font-mono font-bold text-[#344054] tabular-nums shrink-0">
                    {lfcPlanItems.length + idx + 1}
                  </span>
                  <span className="text-[15px] font-bold text-[#101828]">{grp.productName}</span>
                  <span className="px-2 py-0.5 rounded bg-[#F2F4F7] text-[#475467] text-[11px] font-semibold">
                    Ngoài kế hoạch
                  </span>
                  {grp.weightKg != null && (
                    <span className="text-xs font-mono text-[#475467]">· {grp.weightKg} kg</span>
                  )}
                </div>
                <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-[#F2F4F7] text-[#344054]">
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

        {/* Nút thêm sản phẩm ngoài kế hoạch */}
        {canOperate && (
          <div className="bg-white rounded-xl border border-[#EAECF0] p-3.5 shadow-[0_1px_2px_rgba(16,24,40,0.03)]">
            {!showCustomForm ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setShowCustomForm(true)}
                  className="h-9 px-3.5 rounded-lg bg-[#F9FAFB] hover:bg-[#F2F4F7] border border-[#D0D5DD] text-xs font-semibold text-[#344054] inline-flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5 text-[#4F46E5]" />
                  Thêm sản phẩm ngoài kế hoạch
                </button>
                {onOpenMobilePouring && (
                  <button
                    type="button"
                    onClick={() => onOpenMobilePouring(effectiveDate, effectiveShift)}
                    className="h-9 px-3.5 rounded-lg bg-[#EFF4FF] hover:bg-[#E0EAFF] border border-[#B2DDFF] text-xs font-semibold text-[#1D4ED8] inline-flex items-center gap-1.5"
                  >
                    <Smartphone className="w-3.5 h-3.5" />
                    Mở Bãi rót Mobile ({flasks.length} thùng)
                  </button>
                )}
              </div>
            ) : (
              <form onSubmit={handleAddCustomProductFlasks} className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-[#101828]">
                    Xếp thùng cho sản phẩm ngoài kế hoạch
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowCustomForm(false)}
                    className="p-1 rounded hover:bg-[#F2F4F7] text-[#667085]"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5 items-end text-xs">
                  <div className="lg:col-span-4">
                    <label className="block font-semibold text-[#344054] mb-1">Sản phẩm</label>
                    <select
                      value={customProdId}
                      onChange={(e) => setCustomProdId(Number(e.target.value))}
                      className="h-9 w-full bg-white border border-[#D0D5DD] rounded-lg px-2.5 text-xs"
                    >
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.code} — {p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="lg:col-span-3">
                    <label className="block font-semibold text-[#1D4ED8] mb-1">
                      Số thùng Bơm 1
                    </label>
                    <input
                      value={customPump1Text}
                      onChange={(e) => setCustomPump1Text(e.target.value)}
                      placeholder="VD: 21, 22 hoặc 21-24"
                      className="h-9 w-full bg-white border border-[#D0D5DD] rounded-lg px-2.5 text-xs"
                    />
                  </div>
                  <div className="lg:col-span-3">
                    <label className="block font-semibold text-[#C2410C] mb-1">
                      Số thùng Bơm 2
                    </label>
                    <input
                      value={customPump2Text}
                      onChange={(e) => setCustomPump2Text(e.target.value)}
                      placeholder="VD: 25, 26"
                      className="h-9 w-full bg-white border border-[#D0D5DD] rounded-lg px-2.5 text-xs"
                    />
                  </div>
                  <div className="lg:col-span-2 flex items-center gap-1.5">
                    <input
                      value={customHeatCode}
                      onChange={(e) => setCustomHeatCode(e.target.value)}
                      placeholder="Mẻ (tùy chọn)"
                      className="h-9 w-24 bg-white border border-[#D0D5DD] rounded-lg px-2 text-xs"
                    />
                    <button
                      type="submit"
                      disabled={busyKey === 'custom-add'}
                      className="h-9 flex-1 px-3 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white text-xs font-semibold inline-flex items-center justify-center gap-1 disabled:opacity-50"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Lưu
                    </button>
                  </div>
                </div>
              </form>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
