import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  Download,
  FileSpreadsheet,
  Upload,
  X,
} from 'lucide-react';
import { apiFetch, apiPostFormData } from '../api';
import { downloadCastingPlanTemplate } from '../utils/download';
import {
  CastingPlanData,
  CastingPlanPreview,
  CastingPlanPreviewItem,
  ProductItem,
} from '../types';
import { useEscapeKey } from '../hooks/useEscapeKey';

export interface ImportedPlanDraftRow {
  product_id: number;
  product_name_clean: string;
  serial_range_text: string | null;
  process_type: string;
  plan_expr: string | null;
  planned_clusters: number;
  pcs_per_cluster: number;
  weight_per_cluster_kg: number | null;
  heat_batch_no: string | null;
}

interface Props {
  open: boolean;
  reportDate: string;
  shiftCode: string;
  activeProducts: ProductItem[];
  hasExistingNonEmptyLines: boolean;
  onClose: () => void;
  onApplyPlanRows: (
    rows: ImportedPlanDraftRow[],
    mode: 'replace' | 'append',
    planMetaLabel: string,
  ) => void;
}

type ModalTab = 'upload' | 'existing';
type ProcessFilter = 'ALL' | 'LFC' | 'ALFASET';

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

export const BM0402CastingPlanImportModal: React.FC<Props> = ({
  open,
  reportDate,
  shiftCode,
  activeProducts,
  hasExistingNonEmptyLines,
  onClose,
  onApplyPlanRows,
}) => {
  const isMobile = useIsMobile();
  const [tab, setTab] = useState<ModalTab>('upload');
  const [processFilter, setProcessFilter] = useState<ProcessFilter>('ALL');
  const [applyMode, setApplyMode] = useState<'replace' | 'append'>(
    hasExistingNonEmptyLines ? 'append' : 'replace',
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Upload tab state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [preview, setPreview] = useState<CastingPlanPreview | null>(null);
  const [previewRows, setPreviewRows] = useState<CastingPlanPreviewItem[]>([]);
  const [uploadChecked, setUploadChecked] = useState<Record<number, boolean>>({});
  const [saveAliasMap, setSaveAliasMap] = useState<Record<string, boolean>>({});

  // Existing plans tab state
  const [plans, setPlans] = useState<CastingPlanData[]>([]);
  const [loadingPlans, setLoadingPlans] = useState(false);
  const [selectedPlanId, setSelectedPlanId] = useState<number | null>(null);
  const [existingProductOverride, setExistingProductOverride] = useState<
    Record<number, number | null>
  >({});
  const [existingChecked, setExistingChecked] = useState<Record<number, boolean>>({});
  useEscapeKey(open && !uploading && !committing, onClose);

  useEffect(() => {
    if (!open) return;
    setApplyMode(hasExistingNonEmptyLines ? 'append' : 'replace');
    setErrorMsg(null);
    setLoadingPlans(true);
    apiFetch<CastingPlanData[]>('/api/lfc/plans?limit=30')
      .then((list) => {
        setPlans(list);
        const match =
          list.find((p) => p.plan_date === reportDate && p.shift_code === shiftCode) ||
          list.find((p) => p.plan_date === reportDate) ||
          list[0] ||
          null;
        if (match) {
          setSelectedPlanId(match.id);
          initExistingSelection(match);
        }
      })
      .catch((err) => setErrorMsg((err as Error).message))
      .finally(() => setLoadingPlans(false));
  }, [open, reportDate, shiftCode]);

  const initExistingSelection = (plan: CastingPlanData) => {
    const chk: Record<number, boolean> = {};
    const ovr: Record<number, number | null> = {};
    for (const it of plan.items) {
      ovr[it.id] = it.product_id;
      chk[it.id] = Boolean(it.product_id && !it.is_test_sample);
    }
    setExistingChecked(chk);
    setExistingProductOverride(ovr);
  };

  const runPreviewUpload = async (file: File, sheetName?: string) => {
    setUploading(true);
    setErrorMsg(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      if (sheetName) fd.append('sheet_name', sheetName);
      const res = await apiPostFormData<CastingPlanPreview>('/api/lfc/plans/preview', fd);
      setPreview(res);
      setPreviewRows(res.rows);

      const chk: Record<number, boolean> = {};
      res.rows.forEach((r, idx) => {
        chk[idx] = Boolean(r.product_id && !r.is_test_sample);
      });
      setUploadChecked(chk);

      const aliasDef: Record<string, boolean> = {};
      for (const nm of res.unmatched_product_names) aliasDef[nm] = true;
      setSaveAliasMap(aliasDef);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setUploading(false);
    }
  };

  const handleDownloadTemplate = async () => {
    setErrorMsg(null);
    try {
      await downloadCastingPlanTemplate();
    } catch (err) {
      setErrorMsg((err as Error).message || 'Không thể tải file mẫu Kế hoạch đúc.');
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    setSelectedFile(f);
    runPreviewUpload(f).catch(console.error);
    e.target.value = '';
  };

  const selectedPlan = useMemo(
    () => plans.find((p) => p.id === selectedPlanId) || null,
    [plans, selectedPlanId],
  );

  const visibleUploadRows = useMemo(
    () =>
      previewRows
        .map((r, idx) => ({ row: r, idx }))
        .filter(({ row }) => processFilter === 'ALL' || row.process_type === processFilter),
    [previewRows, processFilter],
  );

  const visibleExistingItems = useMemo(
    () =>
      (selectedPlan?.items || []).filter(
        (it) => processFilter === 'ALL' || it.process_type === processFilter,
      ),
    [selectedPlan, processFilter],
  );

  const handleToggleAllVisible = (checked: boolean) => {
    if (tab === 'upload') {
      const next = { ...uploadChecked };
      for (const { row, idx } of visibleUploadRows) {
        if (checked && row.is_test_sample) continue;
        next[idx] = checked;
      }
      setUploadChecked(next);
    } else {
      const next = { ...existingChecked };
      for (const it of visibleExistingItems) {
        if (checked && it.is_test_sample) continue;
        next[it.id] = checked;
      }
      setExistingChecked(next);
    }
  };

  const handleConfirmUpload = async () => {
    if (!preview || previewRows.length === 0) return;
    const chosen = visibleUploadRows.filter(({ idx }) => Boolean(uploadChecked[idx]));
    if (chosen.length === 0) {
      setErrorMsg('Hãy tích chọn ít nhất 1 sản phẩm để nạp vào Báo cáo Đúc.');
      return;
    }
    const missingProd = chosen.filter(({ row }) => !row.product_id);
    if (missingProd.length > 0) {
      setErrorMsg(
        `Có ${missingProd.length} dòng được tích chọn chưa khớp Sản phẩm chuẩn (${missingProd
          .slice(0, 2)
          .map((x) => x.row.product_name_clean)
          .join(', ')}...). Hãy chọn SP trong cột "Khớp Danh mục SP" hoặc bỏ tích.`,
      );
      return;
    }

    setCommitting(true);
    setErrorMsg(null);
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

      const planDateToSave = preview.detected_date || reportDate;
      await apiFetch<CastingPlanData>('/api/lfc/plans/commit', {
        method: 'POST',
        body: JSON.stringify({
          plan_date: planDateToSave,
          shift_code: shiftCode,
          source_filename: selectedFile?.name || null,
          sheet_name: preview.sheet_name,
          notes: `Nạp trực tiếp từ BM.KTCN.04.02 (${preview.detected_workshop || 'PX Đúc 1'})`,
          rows: previewRows,
          alias_bindings: Array.from(aliasMap.entries()).map(
            ([clean_product_name, product_id]) => ({
              clean_product_name,
              product_id,
            }),
          ),
        }),
      });

      const outRows: ImportedPlanDraftRow[] = chosen.map(({ row }) => ({
        product_id: row.product_id!,
        product_name_clean: row.product_name_clean,
        serial_range_text: row.serial_range_text,
        process_type: row.process_type,
        plan_expr: row.plan_expr,
        planned_clusters: row.planned_clusters,
        pcs_per_cluster: row.pcs_per_cluster,
        weight_per_cluster_kg: row.weight_per_cluster_kg,
        heat_batch_no: row.heat_batch_no,
      }));
      onApplyPlanRows(
        outRows,
        applyMode,
        `${selectedFile?.name || 'Excel'} (Sheet '${preview.sheet_name}')`,
      );
      onClose();
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setCommitting(false);
    }
  };

  const handleConfirmExisting = () => {
    if (!selectedPlan) return;
    const chosen = visibleExistingItems.filter((it) => Boolean(existingChecked[it.id]));
    if (chosen.length === 0) {
      setErrorMsg('Hãy tích chọn ít nhất 1 sản phẩm để nạp vào Báo cáo Đúc.');
      return;
    }
    const missingProd = chosen.filter((it) => !(existingProductOverride[it.id] ?? it.product_id));
    if (missingProd.length > 0) {
      setErrorMsg(
        `Có ${missingProd.length} dòng chưa gắn Sản phẩm chuẩn (${missingProd
          .slice(0, 2)
          .map((x) => x.product_name_clean)
          .join(', ')}...). Hãy chọn SP hoặc bỏ tích.`,
      );
      return;
    }

    const outRows: ImportedPlanDraftRow[] = chosen.map((it) => ({
      product_id: (existingProductOverride[it.id] ?? it.product_id)!,
      product_name_clean: it.product_name_clean,
      serial_range_text: it.serial_range_text,
      process_type: it.process_type,
      plan_expr: it.plan_expr,
      planned_clusters: it.planned_clusters,
      pcs_per_cluster: it.pcs_per_cluster,
      weight_per_cluster_kg: it.weight_per_cluster_kg,
      heat_batch_no: it.heat_batch_no,
    }));
    onApplyPlanRows(
      outRows,
      applyMode,
      `KH ${selectedPlan.plan_date}${selectedPlan.sheet_name ? ` (Sheet '${selectedPlan.sheet_name}')` : ''}`,
    );
    onClose();
  };

  if (!open) return null;

  const selectedUploadCount = visibleUploadRows.filter(({ idx }) => Boolean(uploadChecked[idx])).length;
  const selectedExistingCount = visibleExistingItems.filter((it) => Boolean(existingChecked[it.id])).length;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-2 sm:p-5"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-5xl max-h-[92dvh] bg-white rounded-2xl border border-[#EAECF0] shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-4 sm:px-5 py-3 sm:py-3.5 border-b border-[#EAECF0] flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <h2 className="text-sm sm:text-base font-bold text-[#101828] flex items-start sm:items-center gap-2 whitespace-normal break-words leading-snug">
              <FileSpreadsheet className="w-4 h-4 text-[#4F46E5] shrink-0 mt-0.5 sm:mt-0" />
              <span>Import Kế hoạch đúc vào Báo cáo Đúc 1 (BM.KTCN.04.02)</span>
            </h2>
            <p className="text-xs text-[#667085] mt-0.5 whitespace-normal break-words leading-snug">
              Nạp danh sách sản phẩm cần đúc để điền trực tiếp thông số hoặc lấy dữ liệu chân không từ ThingsBoard.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            title="Đóng"
            aria-label="Đóng hộp thoại import kế hoạch"
            className="min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 sm:h-8 sm:w-8 shrink-0 rounded-lg border border-[#EAECF0] hover:bg-[#F9FAFB] inline-flex items-center justify-center text-[#475467]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Underline Tabs */}
        <div className="px-4 sm:px-5 py-2 sm:py-0 border-b border-[#EAECF0] flex flex-wrap items-center justify-between gap-2 bg-[#F9FAFB]">
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            <button
              type="button"
              onClick={() => {
                setTab('upload');
                setErrorMsg(null);
              }}
              className={`py-2 sm:py-2.5 text-xs sm:text-[13px] font-semibold border-b-2 inline-flex items-center gap-1.5 transition ${
                tab === 'upload'
                  ? 'border-[#4F46E5] text-[#4F46E5]'
                  : 'border-transparent text-[#667085] hover:text-[#101828]'
              }`}
            >
              <Upload className="w-3.5 h-3.5 shrink-0" />
              <span>Tải file Excel Kế hoạch (BM.KHVT.01.11)</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setTab('existing');
                setErrorMsg(null);
              }}
              className={`py-2 sm:py-2.5 text-xs sm:text-[13px] font-semibold border-b-2 inline-flex items-center gap-1.5 transition ${
                tab === 'existing'
                  ? 'border-[#4F46E5] text-[#4F46E5]'
                  : 'border-transparent text-[#667085] hover:text-[#101828]'
              }`}
            >
              <ClipboardList className="w-3.5 h-3.5 shrink-0" />
              <span>Chọn Kế hoạch đã nạp ({plans.length})</span>
            </button>
          </div>

          <div className="inline-flex flex-wrap rounded-lg bg-white border border-[#EAECF0] p-0.5 gap-0.5 text-[11px] font-semibold">
            {(
              [
                ['ALL', 'Tất cả'],
                ['LFC', 'Chỉ LFC'],
                ['ALFASET', 'Chỉ Alphaset'],
              ] as [ProcessFilter, string][]
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => setProcessFilter(k)}
                className={`px-2.5 py-1.5 sm:py-1 rounded-md transition ${
                  processFilter === k
                    ? 'bg-[#4F46E5] text-white'
                    : 'text-[#475467] hover:bg-[#F9FAFB]'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-3.5 sm:p-5 space-y-4">
          {errorMsg && (
            <div className="p-3 rounded-xl border border-[#FECDCA] bg-[#FEF3F2] text-xs font-medium text-[#B42318] flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {tab === 'upload' && (
            <div className="space-y-4">
              <div className="rounded-xl border border-dashed border-[#C7D2FE] bg-[#EEF2FF]/40 p-3 sm:p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs space-y-0.5 min-w-0">
                  <div className="font-bold text-[#101828] whitespace-normal break-words">
                    Chọn file Excel Kế hoạch đúc (VD: KH Duc.xlsx)
                  </div>
                  <div className="text-[#475467] whitespace-normal break-words leading-snug">
                    {preview
                      ? `Đã đọc: ${selectedFile?.name || 'Excel'} · Sheet '${preview.sheet_name}' · ${preview.lfc_rows} LFC + ${preview.alfaset_rows} Alphaset`
                      : 'Hệ thống tự bung ô gộp theo mẻ nấu và giữ sẵn Kl/chùm, SL kế hoạch.'}
                  </div>
                </div>
                <div className="w-full sm:w-auto flex flex-wrap items-center gap-2">
                  {preview && (
                    <select
                      value={preview.sheet_name}
                      onChange={(e) => {
                        if (selectedFile) runPreviewUpload(selectedFile, e.target.value);
                      }}
                      className="min-h-[44px] sm:min-h-0 sm:h-9 w-full sm:w-auto bg-white border border-[#D0D5DD] rounded-lg px-2.5 text-xs font-mono"
                    >
                      {preview.sheet_names.map((sn) => (
                        <option key={sn} value={sn}>
                          Sheet &apos;{sn}&apos;
                        </option>
                      ))}
                    </select>
                  )}
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".xlsx,.xlsm"
                    className="hidden"
                    onChange={handleFileChange}
                  />
                  <button
                    type="button"
                    onClick={handleDownloadTemplate}
                    title="Tải file Excel mẫu Kế hoạch đúc BM.KHVT.01.11 để điền rồi nạp lên"
                    className="min-h-[44px] sm:min-h-0 sm:h-9 w-full sm:w-auto justify-center px-3 rounded-lg border border-[#D0D5DD] bg-white hover:bg-[#F9FAFB] text-[#344054] text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5 text-emerald-600" />
                    Tải file mẫu
                  </button>
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => fileInputRef.current?.click()}
                    className="min-h-[44px] sm:min-h-0 sm:h-9 w-full sm:w-auto justify-center px-4 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    {uploading ? 'Đang đọc Excel...' : preview ? 'Chọn file khác' : 'Chọn file Excel'}
                  </button>
                </div>
              </div>

              {preview && isMobile && (
                <div className="space-y-2.5">
                  <label className="flex items-center gap-2 px-3 py-2 rounded-lg border border-[#EAECF0] bg-[#F9FAFB] text-xs font-semibold text-[#344054]">
                    <input
                      type="checkbox"
                      checked={
                        visibleUploadRows.length > 0 &&
                        visibleUploadRows.every(
                          ({ row, idx }) => row.is_test_sample || uploadChecked[idx],
                        )
                      }
                      onChange={(e) => handleToggleAllVisible(e.target.checked)}
                      className="w-4 h-4 accent-[#4F46E5]"
                    />
                    <span>Chọn tất cả ({visibleUploadRows.length} dòng)</span>
                  </label>
                  {visibleUploadRows.map(({ row, idx }) => (
                    <div
                      key={idx}
                      className="rounded-xl border border-[#EAECF0] bg-white p-3 space-y-2.5 text-xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <label className="flex items-start gap-2.5 min-w-0 flex-1 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(uploadChecked[idx])}
                            onChange={(e) =>
                              setUploadChecked({ ...uploadChecked, [idx]: e.target.checked })
                            }
                            className="w-4 h-4 mt-0.5 shrink-0 accent-[#4F46E5]"
                          />
                          <div className="min-w-0">
                            <div className="font-semibold text-[#101828] whitespace-normal break-words leading-snug">
                              {row.product_name_clean}
                            </div>
                            {row.serial_range_text && (
                              <div className="text-[11px] font-mono text-[#667085] whitespace-normal break-words">
                                {row.serial_range_text}
                              </div>
                            )}
                          </div>
                        </label>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-semibold shrink-0 ${
                            row.process_type === 'LFC'
                              ? 'bg-[#EEF2FF] text-[#4338CA]'
                              : 'bg-[#FFFAEB] text-[#B54708]'
                          }`}
                        >
                          {row.process_type}
                        </span>
                      </div>

                      <div className="grid grid-cols-3 gap-2 rounded-lg bg-[#F9FAFB] p-2 text-[11px]">
                        <div>
                          <div className="text-[#667085]">SL KH</div>
                          <div className="font-mono font-semibold text-[#101828]">
                            {row.plan_expr || `${row.planned_clusters}x${row.pcs_per_cluster}`}
                          </div>
                        </div>
                        <div>
                          <div className="text-[#667085]">Kg/chùm</div>
                          <div className="font-mono font-semibold text-[#101828]">
                            {row.weight_per_cluster_kg ?? '—'}
                          </div>
                        </div>
                        <div>
                          <div className="text-[#667085]">Mẻ nấu</div>
                          <div className="font-mono font-semibold text-[#101828]">
                            {row.heat_batch_no || '—'}
                          </div>
                        </div>
                      </div>

                      <div>
                        <div className="text-[11px] font-semibold text-[#475467] mb-1">
                          Khớp Danh mục SP
                        </div>
                        {row.is_test_sample ? (
                          <span className="inline-block px-2 py-1 rounded bg-[#F2F4F7] text-[#475467]">
                            Mẫu thử
                          </span>
                        ) : (
                          <div className="space-y-1.5">
                            <select
                              value={row.product_id || ''}
                              onChange={(e) => {
                                const pid = e.target.value ? Number(e.target.value) : null;
                                const p = activeProducts.find((x) => x.id === pid) || null;
                                const next = [...previewRows];
                                next[idx] = {
                                  ...row,
                                  product_id: pid,
                                  matched_product_code: p?.code || null,
                                  matched_product_name: p?.name || null,
                                };
                                setPreviewRows(next);
                                if (pid) {
                                  setUploadChecked({ ...uploadChecked, [idx]: true });
                                }
                              }}
                              className={`min-h-[44px] w-full border rounded-lg px-2 text-xs bg-white ${
                                row.product_id
                                  ? 'border-[#ABEFC6] text-[#027A48] font-medium'
                                  : 'border-[#FECDCA] text-[#B42318]'
                              }`}
                            >
                              <option value="">-- Chưa khớp (chọn SP nếu nạp) --</option>
                              {activeProducts.map((p) => (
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
                                  className="w-4 h-4 accent-[#4F46E5]"
                                />
                                <span>Lưu Alias tự động</span>
                              </label>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {preview && !isMobile && (
                <div className="overflow-x-auto border border-[#EAECF0] rounded-xl">
                  <table className="w-full text-xs border-collapse bg-white">
                    <thead>
                      <tr className="bg-[#F9FAFB] border-b border-[#EAECF0] text-[11.5px] font-semibold text-[#475467] text-left">
                        <th className="p-2.5 w-10 text-center">
                          <input
                            type="checkbox"
                            checked={
                              visibleUploadRows.length > 0 &&
                              visibleUploadRows.every(
                                ({ row, idx }) => row.is_test_sample || uploadChecked[idx],
                              )
                            }
                            onChange={(e) => handleToggleAllVisible(e.target.checked)}
                            className="accent-[#4F46E5]"
                          />
                        </th>
                        <th className="p-2.5">Sản phẩm trong KH</th>
                        <th className="p-2.5">Khớp Danh mục SP</th>
                        <th className="p-2.5">Công nghệ</th>
                        <th className="p-2.5">SL Kế hoạch</th>
                        <th className="p-2.5 text-right">Kg/chùm</th>
                        <th className="p-2.5 text-center">Mẻ nấu</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F2F4F7]">
                      {visibleUploadRows.map(({ row, idx }) => (
                        <tr key={idx} className="hover:bg-[#F9FAFB]/70 align-top">
                          <td className="p-2.5 text-center">
                            <input
                              type="checkbox"
                              checked={Boolean(uploadChecked[idx])}
                              onChange={(e) =>
                                setUploadChecked({ ...uploadChecked, [idx]: e.target.checked })
                              }
                              className="accent-[#4F46E5]"
                            />
                          </td>
                          <td className="p-2.5 min-w-[170px]">
                            <div className="font-semibold text-[#101828]">
                              {row.product_name_clean}
                            </div>
                            {row.serial_range_text && (
                              <div className="text-[11px] font-mono text-[#667085]">
                                {row.serial_range_text}
                              </div>
                            )}
                          </td>
                          <td className="p-2.5 min-w-[210px] space-y-1">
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
                                    const p = activeProducts.find((x) => x.id === pid) || null;
                                    const next = [...previewRows];
                                    next[idx] = {
                                      ...row,
                                      product_id: pid,
                                      matched_product_code: p?.code || null,
                                      matched_product_name: p?.name || null,
                                    };
                                    setPreviewRows(next);
                                    if (pid) {
                                      setUploadChecked({ ...uploadChecked, [idx]: true });
                                    }
                                  }}
                                  className={`h-8 w-full border rounded-lg px-2 text-xs bg-white ${
                                    row.product_id
                                      ? 'border-[#ABEFC6] text-[#027A48] font-medium'
                                      : 'border-[#FECDCA] text-[#B42318]'
                                  }`}
                                >
                                  <option value="">-- Chưa khớp (chọn SP nếu nạp) --</option>
                                  {activeProducts.map((p) => (
                                    <option key={p.id} value={p.id}>
                                      {p.code} — {p.name}
                                    </option>
                                  ))}
                                </select>
                                {!row.matched_product_code && row.product_id && (
                                  <label className="inline-flex items-center gap-1 text-[11px] text-[#475467]">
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
                                    <span>Lưu Alias tự động</span>
                                  </label>
                                )}
                              </>
                            )}
                          </td>
                          <td className="p-2.5">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                                row.process_type === 'LFC'
                                  ? 'bg-[#EEF2FF] text-[#4338CA]'
                                  : 'bg-[#FFFAEB] text-[#B54708]'
                              }`}
                            >
                              {row.process_type}
                            </span>
                          </td>
                          <td className="p-2.5 font-mono font-semibold text-[#101828]">
                            {row.plan_expr || `${row.planned_clusters}x${row.pcs_per_cluster}`}
                          </td>
                          <td className="p-2.5 text-right font-mono">
                            {row.weight_per_cluster_kg ?? '—'}
                          </td>
                          <td className="p-2.5 text-center font-mono">
                            {row.heat_batch_no || '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {tab === 'existing' && (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3 text-xs">
                <span className="font-semibold text-[#344054] shrink-0">Chọn Kế hoạch đã lưu:</span>
                <select
                  value={selectedPlanId || ''}
                  onChange={(e) => {
                    const pid = Number(e.target.value);
                    setSelectedPlanId(pid || null);
                    const found = plans.find((p) => p.id === pid);
                    if (found) initExistingSelection(found);
                  }}
                  className="min-h-[44px] sm:min-h-0 sm:h-9 w-full sm:flex-1 sm:min-w-[260px] bg-white border border-[#D0D5DD] rounded-lg px-3 text-xs font-medium"
                >
                  {plans.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.plan_date} · {p.shift_code} · {p.source_filename || 'Nạp thủ công'} (
                      {p.items.length} dòng)
                    </option>
                  ))}
                </select>
              </div>

              {loadingPlans ? (
                <div className="p-6 text-center text-xs text-[#667085]">Đang tải danh sách kế hoạch...</div>
              ) : !selectedPlan ? (
                <div className="p-6 text-center text-xs text-[#667085] border border-dashed border-[#D0D5DD] rounded-xl">
                  Chưa có kế hoạch đúc nào trong hệ thống. Hãy chuyển sang tab tải file Excel bên trái.
                </div>
              ) : isMobile ? (
                <div className="space-y-2.5">
                  <label className="flex items-center gap-2 px-3 py-2 rounded-lg border border-[#EAECF0] bg-[#F9FAFB] text-xs font-semibold text-[#344054]">
                    <input
                      type="checkbox"
                      checked={
                        visibleExistingItems.length > 0 &&
                        visibleExistingItems.every(
                          (it) => it.is_test_sample || existingChecked[it.id],
                        )
                      }
                      onChange={(e) => handleToggleAllVisible(e.target.checked)}
                      className="w-4 h-4 accent-[#4F46E5]"
                    />
                    <span>Chọn tất cả ({visibleExistingItems.length} dòng)</span>
                  </label>
                  {visibleExistingItems.map((it) => {
                    const effPid = existingProductOverride[it.id] ?? it.product_id;
                    return (
                      <div
                        key={it.id}
                        className="rounded-xl border border-[#EAECF0] bg-white p-3 space-y-2.5 text-xs"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <label className="flex items-start gap-2.5 min-w-0 flex-1 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={Boolean(existingChecked[it.id])}
                              onChange={(e) =>
                                setExistingChecked({ ...existingChecked, [it.id]: e.target.checked })
                              }
                              className="w-4 h-4 mt-0.5 shrink-0 accent-[#4F46E5]"
                            />
                            <div className="min-w-0">
                              <div className="font-semibold text-[#101828] whitespace-normal break-words leading-snug">
                                {it.product_name_clean}
                              </div>
                              {it.serial_range_text && (
                                <div className="text-[11px] font-mono text-[#667085] whitespace-normal break-words">
                                  {it.serial_range_text}
                                </div>
                              )}
                            </div>
                          </label>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[11px] font-semibold shrink-0 ${
                              it.process_type === 'LFC'
                                ? 'bg-[#EEF2FF] text-[#4338CA]'
                                : 'bg-[#FFFAEB] text-[#B54708]'
                            }`}
                          >
                            {it.process_type}
                          </span>
                        </div>

                        <div className="grid grid-cols-3 gap-2 rounded-lg bg-[#F9FAFB] p-2 text-[11px]">
                          <div>
                            <div className="text-[#667085]">SL KH</div>
                            <div className="font-mono font-semibold text-[#101828]">
                              {it.plan_expr || `${it.planned_clusters}x${it.pcs_per_cluster}`}
                            </div>
                          </div>
                          <div>
                            <div className="text-[#667085]">Kg/chùm</div>
                            <div className="font-mono font-semibold text-[#101828]">
                              {it.weight_per_cluster_kg ?? '—'}
                            </div>
                          </div>
                          <div>
                            <div className="text-[#667085]">Mẻ nấu</div>
                            <div className="font-mono font-semibold text-[#101828]">
                              {it.heat_batch_no || '—'}
                            </div>
                          </div>
                        </div>

                        <div>
                          <div className="text-[11px] font-semibold text-[#475467] mb-1">
                            Sản phẩm trên BM.04.02
                          </div>
                          <select
                            value={effPid || ''}
                            onChange={(e) => {
                              const val = e.target.value ? Number(e.target.value) : null;
                              setExistingProductOverride({
                                ...existingProductOverride,
                                [it.id]: val,
                              });
                              if (val) {
                                setExistingChecked({ ...existingChecked, [it.id]: true });
                              }
                            }}
                            className={`min-h-[44px] w-full border rounded-lg px-2 text-xs bg-white ${
                              effPid
                                ? 'border-[#ABEFC6] text-[#027A48] font-medium'
                                : 'border-[#FECDCA] text-[#B42318]'
                            }`}
                          >
                            <option value="">-- Chưa khớp (chọn SP nếu nạp) --</option>
                            {activeProducts.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.code} — {p.name}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="overflow-x-auto border border-[#EAECF0] rounded-xl">
                  <table className="w-full text-xs border-collapse bg-white">
                    <thead>
                      <tr className="bg-[#F9FAFB] border-b border-[#EAECF0] text-[11.5px] font-semibold text-[#475467] text-left">
                        <th className="p-2.5 w-10 text-center">
                          <input
                            type="checkbox"
                            checked={
                              visibleExistingItems.length > 0 &&
                              visibleExistingItems.every(
                                (it) => it.is_test_sample || existingChecked[it.id],
                              )
                            }
                            onChange={(e) => handleToggleAllVisible(e.target.checked)}
                            className="accent-[#4F46E5]"
                          />
                        </th>
                        <th className="p-2.5">Sản phẩm trong KH</th>
                        <th className="p-2.5">Sản phẩm trên BM.04.02</th>
                        <th className="p-2.5">Công nghệ</th>
                        <th className="p-2.5">SL Kế hoạch</th>
                        <th className="p-2.5 text-right">Kg/chùm</th>
                        <th className="p-2.5 text-center">Mẻ nấu</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F2F4F7]">
                      {visibleExistingItems.map((it) => {
                        const effPid = existingProductOverride[it.id] ?? it.product_id;
                        return (
                          <tr key={it.id} className="hover:bg-[#F9FAFB]/70 align-top">
                            <td className="p-2.5 text-center">
                              <input
                                type="checkbox"
                                checked={Boolean(existingChecked[it.id])}
                                onChange={(e) =>
                                  setExistingChecked({ ...existingChecked, [it.id]: e.target.checked })
                                }
                                className="accent-[#4F46E5]"
                              />
                            </td>
                            <td className="p-2.5">
                              <div className="font-semibold text-[#101828]">
                                {it.product_name_clean}
                              </div>
                              {it.serial_range_text && (
                                <div className="text-[11px] font-mono text-[#667085]">
                                  {it.serial_range_text}
                                </div>
                              )}
                            </td>
                            <td className="p-2.5 min-w-[210px]">
                              <select
                                value={effPid || ''}
                                onChange={(e) => {
                                  const val = e.target.value ? Number(e.target.value) : null;
                                  setExistingProductOverride({
                                    ...existingProductOverride,
                                    [it.id]: val,
                                  });
                                  if (val) {
                                    setExistingChecked({ ...existingChecked, [it.id]: true });
                                  }
                                }}
                                className={`h-8 w-full border rounded-lg px-2 text-xs bg-white ${
                                  effPid
                                    ? 'border-[#ABEFC6] text-[#027A48] font-medium'
                                    : 'border-[#FECDCA] text-[#B42318]'
                                }`}
                              >
                                <option value="">-- Chưa khớp (chọn SP nếu nạp) --</option>
                                {activeProducts.map((p) => (
                                  <option key={p.id} value={p.id}>
                                    {p.code} — {p.name}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="p-2.5">
                              <span
                                className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                                  it.process_type === 'LFC'
                                    ? 'bg-[#EEF2FF] text-[#4338CA]'
                                    : 'bg-[#FFFAEB] text-[#B54708]'
                                }`}
                              >
                                {it.process_type}
                              </span>
                            </td>
                            <td className="p-2.5 font-mono font-semibold">
                              {it.plan_expr || `${it.planned_clusters}x${it.pcs_per_cluster}`}
                            </td>
                            <td className="p-2.5 text-right font-mono">
                              {it.weight_per_cluster_kg ?? '—'}
                            </td>
                            <td className="p-2.5 text-center font-mono">
                              {it.heat_batch_no || '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-5 py-3 sm:py-3.5 border-t border-[#EAECF0] bg-[#F9FAFB] flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 text-xs text-[#344054]">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="radio"
                name="bm0402_plan_mode"
                checked={applyMode === 'replace'}
                onChange={() => setApplyMode('replace')}
                className="accent-[#4F46E5]"
              />
              <span>Thay thế bảng nháp hiện tại</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="radio"
                name="bm0402_plan_mode"
                checked={applyMode === 'append'}
                onChange={() => setApplyMode('append')}
                className="accent-[#4F46E5]"
              />
              <span>Thêm nối tiếp vào bảng</span>
            </label>
          </div>

          <div className="w-full sm:w-auto flex flex-col-reverse sm:flex-row items-stretch sm:items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] sm:min-h-0 sm:h-9 px-4 rounded-lg bg-white border border-[#D0D5DD] text-xs font-semibold text-[#344054] inline-flex items-center justify-center"
            >
              Đóng
            </button>
            {tab === 'upload' ? (
              <button
                type="button"
                disabled={committing || !preview || selectedUploadCount === 0}
                onClick={handleConfirmUpload}
                className="min-h-[44px] sm:min-h-0 sm:h-9 px-4 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                <CheckCircle2 className="w-4 h-4" />
                {committing
                  ? 'Đang lưu...'
                  : `Lưu & Nạp ${selectedUploadCount} SP vào Báo cáo`}
              </button>
            ) : (
              <button
                type="button"
                disabled={!selectedPlan || selectedExistingCount === 0}
                onClick={handleConfirmExisting}
                className="min-h-[44px] sm:min-h-0 sm:h-9 px-4 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                <CheckCircle2 className="w-4 h-4" />
                Nạp {selectedExistingCount} SP vào Báo cáo
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
