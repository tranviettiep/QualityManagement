import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Link2,
  Package,
  Upload,
  X,
} from 'lucide-react';
import { apiFetch, apiFetchBlob, apiPostFormData } from '../api';
import { useToast } from './ui/ToastProvider';
import {
  DefectTypeItem,
  ExcelPreviewPayload,
  ProductItem,
  WorkshopUnitItem,
} from '../types';

interface Props {
  workshops: WorkshopUnitItem[];
  products: ProductItem[];
  defectTypes: DefectTypeItem[];
  canManage?: boolean;
  onCommitted: () => void;
}

export const ExcelHistoricalImporterPanel: React.FC<Props> = ({
  workshops,
  products,
  defectTypes,
  canManage = true,
  onCommitted,
}) => {
  const { toast } = useToast();
  const reportWorkshops = useMemo(
    () => workshops.filter((w) => w.has_daily_report),
    [workshops],
  );
  const [selectedWsId, setSelectedWsId] = useState<number>(reportWorkshops[0]?.id || 0);
  const [preview, setPreview] = useState<ExcelPreviewPayload | null>(null);
  const [aliasMap, setAliasMap] = useState<Record<string, number>>({});
  const [defectMap, setDefectMap] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);
  const [resultMsg, setResultMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!selectedWsId && reportWorkshops.length > 0) {
      setSelectedWsId(reportWorkshops[0].id);
    }
  }, [reportWorkshops, selectedWsId]);

  const totalSavedProdAliases = useMemo(
    () => products.reduce((sum, p) => sum + (p.aliases?.length || 0), 0),
    [products],
  );
  const totalSavedDefAliases = useMemo(
    () => defectTypes.reduce((sum, d) => sum + (d.legacy_names?.length || 0), 0),
    [defectTypes],
  );

  const handleDownloadSample = async (formCode: string) => {
    try {
      const blob = await apiFetchBlob(
        `/api/reports/excel-import/sample.xlsx?form_code=${encodeURIComponent(formCode)}`,
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Mau_Bao_Cao_Thang_VICO_${formCode.replace(/\./g, '_')}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast.error((err as Error).message || 'Không thể tải file mẫu.');
    }
  };

  const handleUploadPreview = async (file: File | null) => {
    if (!file || !selectedWsId) return;
    setBusy(true);
    setResultMsg(null);
    try {
      const fd = new FormData();
      fd.append('workshop_unit_id', String(selectedWsId));
      fd.append('file', file, file.name);
      const res = await apiPostFormData<ExcelPreviewPayload>(
        '/api/reports/excel-import/preview',
        fd,
      );
      setPreview(res);

      const initAlias: Record<string, number> = {};
      for (const name of res.unmatched_product_names) {
        initAlias[name] = products[0]?.id || 0;
      }
      setAliasMap(initAlias);

      const initDef: Record<string, number> = {};
      for (const dname of res.unmatched_defect_names) {
        initDef[dname] = defectTypes[0]?.id || 0;
      }
      setDefectMap(initDef);
    } catch (err) {
      toast.error((err as Error).message || 'Không thể phân tích file Excel.');
    } finally {
      setBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleCommitImport = async () => {
    if (!preview) return;
    setBusy(true);
    try {
      const res = await apiFetch<{
        imported_reports: number;
        imported_lines: number;
        knowledge_summaries_created: number;
      }>('/api/reports/excel-import/commit', {
        method: 'POST',
        body: JSON.stringify({
          workshop_unit_id: preview.workshop_id,
          preview_rows: preview.preview_rows,
          alias_bindings: Object.entries(aliasMap).map(([legacy_product_name, product_id]) => ({
            legacy_product_name,
            product_id,
          })),
          defect_bindings: Object.entries(defectMap).map(
            ([legacy_defect_name, defect_type_id]) => ({
              legacy_defect_name,
              defect_type_id,
            }),
          ),
        }),
      });
      const msg = `Đã nạp thành công ${res.imported_reports} ngày báo cáo (${res.imported_lines} dòng) và lưu bảng ghép Alias!`;
      setResultMsg(msg);
      toast.success(msg);
      setPreview(null);
      onCommitted();
    } catch (err) {
      toast.error((err as Error).message || 'Không thể nạp dữ liệu Excel.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4 text-xs">
      {/* DẢI 5 THẺ DASHBOARD TỔNG HỢP */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3">
        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
          <div className="text-[11px] font-bold text-slate-600 flex items-center gap-1">
            <Building2 className="w-3.5 h-3.5 text-[#4F46E5]" /> Phân xưởng bật báo cáo
          </div>
          <div className="text-2xl font-extrabold text-slate-900 mt-1 tabular-nums">
            {reportWorkshops.length}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            Trên tổng {workshops.length} phân xưởng
          </div>
        </div>

        <div className="bg-blue-50/70 rounded-xl border border-blue-200 p-4 shadow-xs">
          <div className="text-[11px] font-bold text-blue-900 flex items-center gap-1">
            <Package className="w-3.5 h-3.5" /> Mã SP chuẩn sẵn sàng
          </div>
          <div className="text-2xl font-extrabold text-blue-700 mt-1 tabular-nums">
            {products.length}
          </div>
          <div className="text-[11px] text-blue-800/80 mt-0.5">
            Khớp tự động hoặc ghép Alias
          </div>
        </div>

        <div className="bg-indigo-50/70 rounded-xl border border-indigo-200 p-4 shadow-xs">
          <div className="text-[11px] font-bold text-indigo-900 flex items-center gap-1">
            <Link2 className="w-3.5 h-3.5" /> Alias SP đã lưu nhớ
          </div>
          <div className="text-2xl font-extrabold text-indigo-700 mt-1 tabular-nums">
            {totalSavedProdAliases}
          </div>
          <div className="text-[11px] text-indigo-800/80 mt-0.5">
            Tháng sau tự động khớp 100%
          </div>
        </div>

        <div className="bg-amber-50/70 rounded-xl border border-amber-200 p-4 shadow-xs">
          <div className="text-[11px] font-bold text-amber-900 flex items-center gap-1">
            <AlertTriangle className="w-3.5 h-3.5" /> Loại lỗi chuẩn
          </div>
          <div className="text-2xl font-extrabold text-amber-700 mt-1 tabular-nums">
            {defectTypes.length}
          </div>
          <div className="text-[11px] text-amber-900/80 mt-0.5">
            {totalSavedDefAliases} tên lỗi lịch sử đã ghép
          </div>
        </div>

        <div className="bg-emerald-50/70 rounded-xl border border-emerald-200 p-4 shadow-xs col-span-2 lg:col-span-1">
          <div className="text-[11px] font-bold text-emerald-800 flex items-center gap-1">
            <FileSpreadsheet className="w-3.5 h-3.5" /> Dòng dữ liệu chờ nạp
          </div>
          <div className="text-2xl font-extrabold text-emerald-700 mt-1 tabular-nums">
            {preview ? preview.total_rows : 0}
          </div>
          <div className="text-[11px] text-emerald-800/80 mt-0.5 whitespace-normal break-words leading-snug">
            {preview ? `${preview.workshop_name} (${preview.form_code})` : 'Chưa tải file Excel tháng'}
          </div>
        </div>
      </div>

      {resultMsg && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 px-4 py-3 rounded-xl flex items-center justify-between gap-2 font-medium">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            {resultMsg}
          </span>
          <button
            type="button"
            onClick={() => setResultMsg(null)}
            className="text-xs font-semibold text-emerald-800 hover:underline min-h-[44px] md:min-h-0 px-2 shrink-0"
          >
            Đóng
          </button>
        </div>
      )}

      {/* KHUNG ĐIỀU KHIỂN LỌC PHÂN XƯỞNG + TẢI FILE MẪU + XEM TRƯỚC ALIAS */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-3.5 sm:p-4 border-b border-slate-200 flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-wrap items-end gap-2.5 w-full sm:w-auto">
            <div className="w-full sm:w-auto">
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Phân xưởng của file Excel tháng
              </label>
              <select
                value={selectedWsId}
                onChange={(e) => setSelectedWsId(Number(e.target.value))}
                className="border border-slate-300 rounded-lg px-2.5 py-2 md:py-1.5 text-xs font-medium bg-white text-slate-900 w-full sm:w-auto sm:min-w-[240px]"
              >
                {reportWorkshops.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} ({w.default_form_code})
                  </option>
                ))}
              </select>
            </div>

            {preview && (
              <button
                type="button"
                onClick={() => setPreview(null)}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#4F46E5] hover:underline py-1.5 min-h-[44px] md:min-h-0"
              >
                <X className="w-3.5 h-3.5" /> Hủy bản xem trước
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            <button
              type="button"
              onClick={() => handleDownloadSample('BM.KTCN.04.03')}
              className="vico-btn-secondary inline-flex items-center justify-center gap-1.5 px-3 py-1.5 min-h-[44px] md:min-h-0 w-full sm:w-auto rounded-lg font-semibold"
            >
              <Download className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>File mẫu .xlsx (04.03)</span>
            </button>
            <button
              type="button"
              onClick={() => handleDownloadSample('BM.KTCN.04.02')}
              className="vico-btn-secondary inline-flex items-center justify-center gap-1.5 px-3 py-1.5 min-h-[44px] md:min-h-0 w-full sm:w-auto rounded-lg font-semibold"
            >
              <Download className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>File mẫu .xlsx (04.02 Đúc 1)</span>
            </button>

            {canManage && (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".xlsx"
                  className="hidden"
                  onChange={(e) => handleUploadPreview(e.target.files?.[0] || null)}
                />
                <button
                  type="button"
                  disabled={busy || !selectedWsId}
                  onClick={() => fileInputRef.current?.click()}
                  className="vico-btn-primary text-xs font-semibold px-3.5 py-1.5 min-h-[44px] md:min-h-0 w-full sm:w-auto rounded-lg inline-flex items-center justify-center gap-1.5"
                >
                  <Upload className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {busy
                      ? 'Đang phân tích các sheet ngày...'
                      : 'Tải lên & Xem trước bảng ghép Alias'}
                  </span>
                </button>
              </>
            )}
          </div>
        </div>

        {!preview ? (
          <div className="py-12 px-6 text-center space-y-2">
            <FileSpreadsheet className="w-8 h-8 text-slate-300 mx-auto" />
            <div className="text-sm font-semibold text-slate-800">
              Bộ nạp Báo cáo Tháng lịch sử (Nhiều Sheet Ngày) &amp; Ghép Tên Gọi Cũ (Alias)
            </div>
            <p className="text-xs text-slate-500 max-w-2xl mx-auto leading-relaxed">
              Chọn phân xưởng phía trên và nhấn <strong>Tải lên &amp; Xem trước bảng ghép Alias</strong> để đọc tự động cấu trúc 1 file/tháng nhiều sheet ngày. Tên sản phẩm hoặc tên lỗi viết lệch chỉ cần ghép Alias một lần duy nhất, các tháng sau hệ thống tự khớp 100%.
            </p>
          </div>
        ) : (
          <div className="p-3.5 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-lg px-3.5 sm:px-4 py-3">
              <div className="font-bold text-slate-900 whitespace-normal break-words leading-snug">
                Kết quả quét file cho <span className="text-[#4F46E5]">{preview.workshop_name}</span>: tìm thấy{' '}
                <span className="tabular-nums">{preview.total_rows}</span> dòng dữ liệu hợp lệ ({preview.form_code}).
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={handleCommitImport}
                className="vico-btn-primary font-semibold px-4 py-2 min-h-[44px] md:min-h-0 w-full sm:w-auto rounded-lg inline-flex items-center justify-center gap-1.5"
              >
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>Xác nhận Nạp CSDL Lịch sử</span>
              </button>
            </div>

            {preview.unmatched_product_names.length > 0 && (
              <div className="bg-amber-50/80 border border-amber-300 rounded-xl p-3.5 sm:p-4 space-y-2.5">
                <div className="font-bold text-amber-950 flex items-center gap-1.5 whitespace-normal break-words leading-snug">
                  <Link2 className="w-4 h-4 text-amber-700 shrink-0" />
                  <span>
                    Phát hiện {preview.unmatched_product_names.length} tên sản phẩm viết lệch — Ghép vào Mã chuẩn (tự lưu Alias):
                  </span>
                </div>
                <div className="space-y-2">
                  {preview.unmatched_product_names.map((rawName) => (
                    <div
                      key={rawName}
                      className="grid grid-cols-1 md:grid-cols-2 gap-2 items-center bg-white/80 p-2 rounded-lg border border-amber-200/80"
                    >
                      <span className="font-mono font-bold text-amber-900 whitespace-normal break-words leading-snug">
                        “{rawName}” →
                      </span>
                      <select
                        value={aliasMap[rawName] || ''}
                        onChange={(e) =>
                          setAliasMap({ ...aliasMap, [rawName]: Number(e.target.value) })
                        }
                        className="w-full min-w-0 bg-white border border-amber-300 rounded-lg px-2.5 py-2 md:py-1.5 font-semibold text-slate-900"
                      >
                        {products.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.code} — {p.name} ({p.steel_grade})
                          </option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {preview.unmatched_defect_names.length > 0 && (
              <div className="bg-blue-50/80 border border-blue-200 rounded-xl p-3.5 sm:p-4 space-y-2.5">
                <div className="font-bold text-blue-950 flex items-center gap-1.5 whitespace-normal break-words leading-snug">
                  <Link2 className="w-4 h-4 text-blue-700 shrink-0" />
                  <span>
                    Ghép {preview.unmatched_defect_names.length} tên lỗi lịch sử vào Danh mục Loại lỗi chuẩn:
                  </span>
                </div>
                <div className="space-y-2">
                  {preview.unmatched_defect_names.map((rawDef) => (
                    <div
                      key={rawDef}
                      className="grid grid-cols-1 md:grid-cols-2 gap-2 items-center bg-white/80 p-2 rounded-lg border border-blue-200/80"
                    >
                      <span className="font-mono font-bold text-blue-900 whitespace-normal break-words leading-snug">
                        “{rawDef}” →
                      </span>
                      <select
                        value={defectMap[rawDef] || ''}
                        onChange={(e) =>
                          setDefectMap({ ...defectMap, [rawDef]: Number(e.target.value) })
                        }
                        className="w-full min-w-0 bg-white border border-blue-300 rounded-lg px-2.5 py-2 md:py-1.5 font-semibold text-slate-900"
                      >
                        {defectTypes.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.code} — {d.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {preview.unmatched_product_names.length === 0 &&
              preview.unmatched_defect_names.length === 0 && (
                <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-xl p-4 flex items-center gap-2 font-semibold">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  Toàn bộ tên sản phẩm và tên loại lỗi trong file Excel đã khớp 100% với Danh mục chuẩn!
                </div>
              )}
          </div>
        )}
      </div>
    </div>
  );
};
