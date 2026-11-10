import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Download,
  Layers,
  Lock,
  Plus,
  Save,
  Trash2,
  Unlock,
} from 'lucide-react';
import { apiFetch, apiFetchBlob, apiUploadFiles } from '../api';
import {
  AuthSession,
  BM0402ReportItem,
  ProductItem,
  ResolvedShift,
  ShiftItem,
  WorkshopUnitItem,
} from '../types';
import { ShiftMoveControl } from './ShiftMoveControl';

interface Props {
  session: AuthSession;
  selectedWorkshop: WorkshopUnitItem | null;
  shiftInfo: ResolvedShift | null;
  shiftOptions: ShiftItem[];
  onShiftContextChange: (reportDate: string, shiftCode: string) => void;
  reporterName: string;
  onReporterNameChange: (val: string) => void;
  activeProducts: ProductItem[];
  targetReportId?: number | null;
  onClearTargetReport?: () => void;
  headerBadgeEl?: HTMLDivElement | null;
  headerActionsEl?: HTMLDivElement | null;
}

interface DraftPourGroup {
  group_code: string;
  vacuum_actual_min_kgcm2: string;
  vacuum_actual_max_kgcm2: string;
  pour_temp_c: string;
  pour_weight_kg: string;
  pour_time_s: string;
  pour_start_at: string;
}

interface DraftCastLine {
  id?: number;
  product_id: number;
  pour_group_code: string;
  heat_code: string;
  cast_qty_text: string;
  vacuum_actual_min_kgcm2: string;
  vacuum_actual_max_kgcm2: string;
  pour_temp_actual_c: string;
  pour_weight_kg: string;
  pour_time_s: string;
  pour_start_at: string;
  anomaly_note: string;
  req_vacuum_text: string;
  req_temp_text: string;
  req_speed_text: string;
  existing_photo_count?: number;
}

function evalCastClusterPreview(expr: string): number | null {
  const s = expr.trim().toLowerCase();
  if (!s) return null;
  const parts = s.split(/[x*×]/).map((p) => p.replace(/[^0-9]/g, ''));
  if (parts.some((p) => !p)) return null;
  const total = parts.reduce((acc, p) => acc * Number(p), 1);
  return Number.isFinite(total) && total > 0 ? total : null;
}

function fmtNegVac(min: number | null, max: number | null): string {
  if (min == null && max == null) return '—';
  const f = (v: number) => `-${Math.abs(v).toFixed(2).replace('.', ',')}`;
  if (min != null && max != null) return `${f(min)} ÷ ${f(max)} kg/cm²`;
  return `${f((min ?? max)!)} kg/cm²`;
}

type ReqKind = 'vac' | 'temp' | 'speed';
const REQ_FIELDS = {
  vac: ['vacuum_min_kgcm2', 'vacuum_max_kgcm2'],
  temp: ['pour_temp_min_c', 'pour_temp_max_c'],
  speed: ['pour_speed_min_kgs', 'pour_speed_max_kgs'],
} as const;
const REQ_TEXT_KEY = {
  vac: 'req_vacuum_text',
  temp: 'req_temp_text',
  speed: 'req_speed_text',
} as const;

const fmtReqNum = (v: number) => String(v).replace('.', ',');

/** Ngưỡng min/max -> chữ kiểu bản giấy: '>0,55' | '0,4' | '0,4 - 0,6' */
function fmtReq(min: number | null, max: number | null): string {
  if (min == null && max == null) return '';
  if (min != null && max == null) return `>${fmtReqNum(min)}`;
  if (min == null && max != null) return `<${fmtReqNum(max)}`;
  if (Math.abs(min! - max!) < 1e-6) return fmtReqNum(min!);
  return `${fmtReqNum(min!)} - ${fmtReqNum(max!)}`;
}

/** Giống parse_requirement_text phía backend: 'Max' / chữ không có số -> không kiểm tra */
function parseReq(text: string): [number | null, number | null] {
  const s = text.replace(/kg\s*\/\s*cm\s*[2²]?|kg\s*\/\s*s|°\s*c/gi, '').trim();
  const nums = (s.match(/\d+(?:[.,]\d+)?/g) || []).map((x) => Number(x.replace(',', '.')));
  if (!nums.length) return [null, null];
  if ('>≥'.includes(s[0])) return [nums[0], null];
  if ('<≤'.includes(s[0])) return [null, nums[0]];
  if (nums.length === 1) return [nums[0], nums[0]];
  return [Math.min(nums[0], nums[1]), Math.max(nums[0], nums[1])];
}

/** Gợi ý YC: Danh mục SP -> các phiên bản HDCN của SP -> các mức hay dùng (+ 'Max' cho vận tốc) */
function reqSuggestions(
  kind: ReqKind,
  prod: ProductItem | null,
  all: ProductItem[],
): { value: string; label: string }[] {
  const [kMin, kMax] = REQ_FIELDS[kind];
  const out = new Map<string, string>();
  if (prod) {
    const d = fmtReq(prod[kMin], prod[kMax]);
    if (d) out.set(d, 'Theo danh mục SP');
    for (const tv of [...(prod.tech_versions || [])].sort((a, b) => b.version_no - a.version_no)) {
      const t = fmtReq(tv[kMin], tv[kMax]);
      if (t && !out.has(t)) out.set(t, `HDCN v${tv.version_no}`);
    }
  }
  const freq = new Map<string, number>();
  for (const p of all) {
    const t = fmtReq(p[kMin], p[kMax]);
    if (t) freq.set(t, (freq.get(t) || 0) + 1);
  }
  [...freq.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .forEach(([t]) => {
      if (!out.has(t)) out.set(t, 'Mức hay dùng');
    });
  if (kind === 'speed' && !out.has('Max')) out.set('Max', 'Rót tối đa (không kiểm tra)');
  return [...out].map(([value, label]) => ({ value, label }));
}

export const BM0402CastingWorkspace: React.FC<Props> = ({
  session,
  selectedWorkshop,
  shiftInfo,
  shiftOptions,
  onShiftContextChange,
  reporterName,
  onReporterNameChange,
  activeProducts,
  targetReportId,
  headerBadgeEl,
  headerActionsEl,
}) => {
  const [loadedReport, setLoadedReport] = useState<BM0402ReportItem | null>(null);
  const [pourGroups, setPourGroups] = useState<DraftPourGroup[]>([]);
  const [lines, setLines] = useState<DraftCastLine[]>([]);
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const canUnlock = Boolean(session.permissions['reports.unlock_override_24h']);

  const applyReportToDraft = (rep: BM0402ReportItem | null) => {
    setLoadedReport(rep);
    if (!rep) {
      const defProdId = activeProducts[0]?.id || 0;
      setPourGroups([]);
      setLines(
        defProdId
          ? [
              {
                product_id: defProdId,
                pour_group_code: '',
                heat_code: '',
                cast_qty_text: '',
                vacuum_actual_min_kgcm2: '',
                vacuum_actual_max_kgcm2: '',
                pour_temp_actual_c: '',
                pour_weight_kg: '',
                pour_time_s: '',
                pour_start_at: '',
                anomaly_note: '',
                req_vacuum_text: '',
                req_temp_text: '',
                req_speed_text: '',
              },
            ]
          : [],
      );
      setNotes('');
      return;
    }

    onReporterNameChange(rep.reporter_name);
    setNotes(rep.notes || '');
    const pgIdToCode: Record<number, string> = {};
    for (const pg of rep.pour_groups) {
      pgIdToCode[pg.id] = pg.group_code;
    }
    setPourGroups(
      rep.pour_groups.map((pg) => ({
        group_code: pg.group_code,
        vacuum_actual_min_kgcm2:
          pg.vacuum_actual_min_kgcm2 != null ? String(pg.vacuum_actual_min_kgcm2) : '',
        vacuum_actual_max_kgcm2:
          pg.vacuum_actual_max_kgcm2 != null ? String(pg.vacuum_actual_max_kgcm2) : '',
        pour_temp_c: pg.pour_temp_c != null ? String(pg.pour_temp_c) : '',
        pour_weight_kg: pg.pour_weight_kg != null ? String(pg.pour_weight_kg) : '',
        pour_time_s: pg.pour_time_s != null ? String(pg.pour_time_s) : '',
        pour_start_at: pg.pour_start_at || '',
      })),
    );
    setLines(
      rep.lines.map((ln) => ({
        id: ln.id,
        product_id: ln.product_id,
        pour_group_code: ln.pour_group_id ? pgIdToCode[ln.pour_group_id] || '' : '',
        heat_code: ln.heat_code || '',
        cast_qty_text: ln.cast_qty_text || '1x1',
        vacuum_actual_min_kgcm2:
          ln.pour_group_id || ln.vacuum_actual_min_kgcm2 == null
            ? ''
            : String(ln.vacuum_actual_min_kgcm2),
        vacuum_actual_max_kgcm2:
          ln.pour_group_id || ln.vacuum_actual_max_kgcm2 == null
            ? ''
            : String(ln.vacuum_actual_max_kgcm2),
        pour_temp_actual_c:
          ln.pour_group_id || ln.pour_temp_actual_c == null
            ? ''
            : String(ln.pour_temp_actual_c),
        pour_weight_kg:
          ln.pour_group_id || ln.pour_weight_kg == null ? '' : String(ln.pour_weight_kg),
        pour_time_s:
          ln.pour_group_id || ln.pour_time_s == null ? '' : String(ln.pour_time_s),
        pour_start_at: ln.pour_group_id ? '' : ln.pour_start_at || '',
        anomaly_note: ln.anomaly_note || '',
        req_vacuum_text: ln.req_vacuum_text || '',
        req_temp_text: ln.req_temp_text || '',
        req_speed_text: ln.req_speed_text || '',
        existing_photo_count: ln.line_attachments?.length || 0,
      })),
    );
  };

  useEffect(() => {
    if (targetReportId) {
      apiFetch<BM0402ReportItem>(`/api/reports/bm0402/${targetReportId}`)
        .then((rep) => {
          applyReportToDraft(rep);
          onShiftContextChange(rep.report_date, rep.shift_code);
        })
        .catch((err) => setBanner({ type: 'err', text: (err as Error).message }));
      return;
    }

    if (!selectedWorkshop || !shiftInfo || activeProducts.length === 0) return;
    if (selectedWorkshop.default_form_code !== 'BM.KTCN.04.02') return;
    const qs = new URLSearchParams({
      workshop_unit_id: String(selectedWorkshop.id),
      report_date: shiftInfo.report_date,
      shift_code: shiftInfo.shift_code,
    });
    apiFetch<BM0402ReportItem | null>(`/api/reports/bm0402/by-context?${qs.toString()}`)
      .then((found) => applyReportToDraft(found))
      .catch(console.error);
  }, [
    targetReportId,
    selectedWorkshop?.id,
    shiftInfo?.report_date,
    shiftInfo?.shift_code,
    activeProducts.length,
  ]);

  if (!selectedWorkshop || selectedWorkshop.default_form_code !== 'BM.KTCN.04.02') {
    return null;
  }

  const isLocked = Boolean(loadedReport && !loadedReport.is_editable_now);

  const numOrNull = (s: string): number | null => {
    const t = s.trim().replace(',', '.');
    if (!t) return null;
    const v = Number(t);
    return Number.isFinite(v) ? v : null;
  };

  const computeEffectiveLinePreview = (ln: DraftCastLine) => {
    const prod = activeProducts.find((p) => p.id === ln.product_id) || null;
    const pg = pourGroups.find(
      (g) => g.group_code.trim() && g.group_code.trim() === ln.pour_group_code.trim(),
    );
    const vminRaw = numOrNull(ln.vacuum_actual_min_kgcm2) ?? (pg ? numOrNull(pg.vacuum_actual_min_kgcm2) : null);
    const vmaxRaw = numOrNull(ln.vacuum_actual_max_kgcm2) ?? (pg ? numOrNull(pg.vacuum_actual_max_kgcm2) : null);
    const vmin = vminRaw != null ? Math.abs(vminRaw) : null;
    const vmax = vmaxRaw != null ? Math.abs(vmaxRaw) : vmin;
    const temp = numOrNull(ln.pour_temp_actual_c) ?? (pg ? numOrNull(pg.pour_temp_c) : null);
    const wt = numOrNull(ln.pour_weight_kg) ?? (pg ? numOrNull(pg.pour_weight_kg) : null);
    const tm = numOrNull(ln.pour_time_s) ?? (pg ? numOrNull(pg.pour_time_s) : null);
    const spd = wt && tm && tm > 0 ? Number((wt / tm).toFixed(1)) : null;

    // YC riêng của dòng (nếu có) ưu tiên hơn Danh mục SP
    const effReq = (kind: ReqKind): [number | null, number | null] => {
      const txt = ln[REQ_TEXT_KEY[kind]].trim();
      if (txt) return parseReq(txt);
      const [kMin, kMax] = REQ_FIELDS[kind];
      return prod ? [prod[kMin], prod[kMax]] : [null, null];
    };
    const [rvMin, rvMax] = effReq('vac');
    const [rtMin, rtMax] = effReq('temp');
    const [rsMin, rsMax] = effReq('speed');

    const vacBad = Boolean(
      (rvMin != null && vmin != null && vmin < rvMin - 1e-6) ||
        (rvMax != null && vmax != null && vmax > rvMax + 1e-6),
    );
    const tempBad = Boolean(
      temp != null &&
        ((rtMin != null && temp < rtMin - 1e-6) || (rtMax != null && temp > rtMax + 1e-6)),
    );
    const spdBad = Boolean(
      spd != null &&
        ((rsMin != null && spd < rsMin - 1e-6) || (rsMax != null && spd > rsMax + 1e-6)),
    );

    return { prod, vmin, vmax, temp, wt, tm, spd, vacBad, tempBad, spdBad };
  };

  const handleSave = async () => {
    if (!shiftInfo) return;
    if (!reporterName.trim()) {
      setBanner({ type: 'err', text: 'Vui lòng nhập Tên Người lập báo cáo ở khung phía trên.' });
      return;
    }
    setSaving(true);
    setBanner(null);
    try {
      const pgPayload = pourGroups
        .filter((g) => g.group_code.trim())
        .map((g) => ({
          group_code: g.group_code.trim(),
          vacuum_actual_min_kgcm2: numOrNull(g.vacuum_actual_min_kgcm2),
          vacuum_actual_max_kgcm2: numOrNull(g.vacuum_actual_max_kgcm2),
          pour_temp_c: numOrNull(g.pour_temp_c),
          pour_weight_kg: numOrNull(g.pour_weight_kg),
          pour_time_s: numOrNull(g.pour_time_s),
          pour_start_at: g.pour_start_at.trim() || null,
        }));

      const linesPayload = lines.map((l) => ({
        id: l.id,
        product_id: l.product_id,
        pour_group_code: l.pour_group_code.trim() || null,
        heat_code: l.heat_code.trim() || null,
        cast_qty_text: l.cast_qty_text.trim() || '1x1',
        vacuum_actual_min_kgcm2: numOrNull(l.vacuum_actual_min_kgcm2),
        vacuum_actual_max_kgcm2: numOrNull(l.vacuum_actual_max_kgcm2),
        pour_temp_actual_c: numOrNull(l.pour_temp_actual_c),
        pour_weight_kg: numOrNull(l.pour_weight_kg),
        pour_time_s: numOrNull(l.pour_time_s),
        pour_start_at: l.pour_start_at.trim() || null,
        anomaly_note: l.anomaly_note.trim() || null,
        req_vacuum_text: l.req_vacuum_text.trim() || null,
        req_temp_text: l.req_temp_text.trim() || null,
        req_speed_text: l.req_speed_text.trim() || null,
      }));

      let saved: BM0402ReportItem;
      if (loadedReport) {
        saved = await apiFetch<BM0402ReportItem>(`/api/reports/bm0402/${loadedReport.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            reporter_name: reporterName.trim(),
            notes: notes.trim() || null,
            pour_groups: pgPayload,
            lines: linesPayload,
          }),
        });
      } else {
        saved = await apiFetch<BM0402ReportItem>('/api/reports/bm0402', {
          method: 'POST',
          body: JSON.stringify({
            workshop_unit_id: selectedWorkshop.id,
            report_date: shiftInfo.report_date,
            shift_code: shiftInfo.shift_code,
            shift_label: shiftInfo.display_label,
            reporter_name: reporterName.trim(),
            notes: notes.trim() || null,
            pour_groups: pgPayload,
            lines: linesPayload,
          }),
        });
      }
      applyReportToDraft(saved);
      setBanner({
        type: 'ok',
        text: `Đã lưu Báo cáo Đúc 1 ngày ${saved.report_date} (Tổng ${saved.summary_stats.total_cast_pcs} SP đúc, ${saved.summary_stats.violation_line_count} dòng cảnh báo đỏ)!`,
      });
    } catch (err) {
      setBanner({ type: 'err', text: (err as Error).message });
    } finally {
      setSaving(false);
    }
  };

  const handleExportPng = async () => {
    if (!loadedReport) return;
    try {
      const blob = await apiFetchBlob(`/api/reports/bm0402/${loadedReport.id}/export-image.png`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `BM_KTCN_04_02_PX_DUC_1_${loadedReport.report_date}.png`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      alert((err as Error).message);
    }
  };

  const handleUnlock = async () => {
    if (!loadedReport) return;
    try {
      const unl = await apiFetch<BM0402ReportItem>(
        `/api/reports/bm0402/${loadedReport.id}/unlock`,
        {
          method: 'POST',
          body: JSON.stringify({ hours: 24, reason: 'Mở khóa từ giao diện NCCN/Admin' }),
        },
      );
      applyReportToDraft(unl);
      setBanner({ type: 'ok', text: 'Đã mở khóa 24h cho báo cáo Đúc 1!' });
    } catch (err) {
      alert((err as Error).message);
    }
  };

  const handleUploadLinePhotos = async (lineId: number, fileList: FileList | null) => {
    if (!fileList || fileList.length === 0 || !loadedReport) return;
    try {
      await apiUploadFiles(`/api/reports/bm0402/lines/${lineId}/photos`, Array.from(fileList));
      const fresh = await apiFetch<BM0402ReportItem>(`/api/reports/bm0402/${loadedReport.id}`);
      applyReportToDraft(fresh);
      setBanner({ type: 'ok', text: `Đã đính kèm ${fileList.length} ảnh hiện trường Đúc 1!` });
    } catch (err) {
      alert((err as Error).message);
    }
  };

  const renderReqInput = (idx: number, ln: DraftCastLine, kind: ReqKind, prod: ProductItem | null) => {
    const key = REQ_TEXT_KEY[kind];
    const [kMin, kMax] = REQ_FIELDS[kind];
    const def = prod ? fmtReq(prod[kMin], prod[kMax]) : '';
    const listId = `bm0402-req-${kind}-${idx}`;
    const custom = Boolean(ln[key].trim());
    return (
      <div className="flex items-center gap-1.5">
        <span className="text-[11px] text-[#667085] shrink-0">YC:</span>
        <input
          list={listId}
          disabled={isLocked}
          value={ln[key]}
          placeholder={def || 'Chọn / nhập'}
          title={custom ? 'YC riêng của dòng này' : 'Đang theo danh mục SP — chọn hoặc gõ để thay đổi'}
          onChange={(e) => {
            const next = [...lines];
            next[idx] = { ...ln, [key]: e.target.value };
            setLines(next);
          }}
          className={`h-7 w-full min-w-0 bg-white border rounded-lg px-2 font-mono text-[11px] text-[#101828] placeholder:text-[#98A2B3] focus:outline-none focus:border-[#4F46E5] ${
            custom ? 'border-[#A5B4FC] bg-[#EEF2FF]' : 'border-[#D0D5DD]'
          }`}
        />
        <datalist id={listId}>
          {reqSuggestions(kind, prod, activeProducts).map((o) => (
            <option key={o.value} value={o.value} label={o.label} />
          ))}
        </datalist>
      </div>
    );
  };

  return (
    <div className="bg-white rounded-xl border border-[#EAECF0] shadow-[0_1px_2px_rgba(16,24,40,0.03)] p-4 sm:p-5 space-y-5">
      {headerBadgeEl &&
        createPortal(
          <>
            <span className="text-[11px] font-mono font-medium px-2 py-0.5 rounded-md bg-[#F2F4F7] text-[#344054] border border-[#EAECF0]">
              BM.KTCN.04.02
            </span>
            {loadedReport ? (
              <span
                className={`text-xs px-2.5 py-0.5 rounded-full font-medium inline-flex items-center gap-1.5 ${
                  !isLocked
                    ? 'bg-[#ECFDF3] text-[#027A48]'
                    : 'bg-[#F2F4F7] text-[#475467]'
                }`}
              >
                {!isLocked ? (
                  <span className="w-1.5 h-1.5 rounded-full bg-[#12B76A]" />
                ) : (
                  <Lock className="w-3 h-3 text-[#667085]" />
                )}
                {!isLocked ? 'Đang mở sửa (<24h)' : 'Đã khóa sửa'}
              </span>
            ) : (
              <span className="text-xs px-2.5 py-0.5 rounded-full bg-[#FFFAEB] text-[#B54708] font-medium inline-flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-[#F79009]" />
                Bản nháp mới
              </span>
            )}
          </>,
          headerBadgeEl,
        )}

      {headerActionsEl &&
        createPortal(
          <>
            {loadedReport && !isLocked && (
              <ShiftMoveControl
                reportId={loadedReport.id}
                reportDate={loadedReport.report_date}
                shiftCode={loadedReport.shift_code}
                shiftOptions={shiftOptions}
                onMoved={(res) => {
                  setLoadedReport({
                    ...loadedReport,
                    report_date: res.report_date,
                    shift_code: res.shift_code,
                    shift_label: res.shift_label,
                  });
                  onShiftContextChange(res.report_date, res.shift_code);
                  setBanner({ type: 'ok', text: `Đã chuyển phiếu sang ${res.shift_label}.` });
                }}
              />
            )}

            {loadedReport && (
              <button
                type="button"
                onClick={handleExportPng}
                className="h-9 flex items-center gap-1.5 bg-white border border-[#D0D5DD] hover:bg-[#F9FAFB] text-[#344054] text-[13px] font-medium px-3.5 rounded-lg transition"
              >
                <Download className="w-4 h-4 text-[#667085]" />
                <span>Xuất ảnh 13 cột gửi Zalo</span>
              </button>
            )}

            {!isLocked && (
              <button
                type="button"
                disabled={saving}
                onClick={handleSave}
                className="h-9 flex items-center gap-1.5 bg-[#4F46E5] hover:bg-[#4338CA] text-white text-[13px] font-semibold px-4 rounded-lg shadow-2xs transition disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                <span>
                  {saving ? 'Đang lưu...' : loadedReport ? 'Cập nhật BM.04.02' : 'Lưu báo cáo ca'}
                </span>
              </button>
            )}
          </>,
          headerActionsEl,
        )}

      {banner && (
        <div
          className={`p-3 rounded-xl text-[13px] font-medium flex items-center gap-2 border ${
            banner.type === 'ok'
              ? 'bg-[#ECFDF3] border-[#ABEFC6] text-[#027A48]'
              : 'bg-[#FEF3F2] border-[#FECDCA] text-[#B42318]'
          }`}
        >
          {banner.type === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 text-[#12B76A] shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-[#F04438] shrink-0" />
          )}
          <span>{banner.text}</span>
        </div>
      )}

      {isLocked && loadedReport && (
        <div className="bg-[#FFFAEB] border border-[#FEDF89] rounded-xl p-3 flex flex-wrap items-center justify-between gap-2 text-[13px] text-[#B54708]">
          <span className="flex items-center gap-1.5 font-medium">
            <Lock className="w-4 h-4 text-[#F79009]" />
            Báo cáo ngày {loadedReport.report_date} đã tự động khóa sau 24h kể từ lúc gửi.
          </span>
          {canUnlock && (
            <button
              type="button"
              onClick={handleUnlock}
              className="h-8 flex items-center gap-1.5 bg-white border border-[#D0D5DD] hover:bg-[#F9FAFB] text-[#344054] text-xs px-3 rounded-lg font-semibold transition"
            >
              <Unlock className="w-3.5 h-3.5 text-[#4F46E5]" />
              Mở khóa thêm 24h
            </button>
          )}
        </div>
      )}

      {/* Khối 1: Nhóm Rót Chung Thùng */}
      <div className="bg-[#F9FAFB] border border-[#EAECF0] rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-[13px] font-semibold text-[#101828] flex items-center gap-1.5">
            <Layers className="w-4 h-4 text-[#4F46E5]" />
            Nhóm thùng rót chung (tự áp dụng thông số cho các mã rót chung thùng)
          </div>
          {!isLocked && (
            <button
              type="button"
              onClick={() =>
                setPourGroups([
                  ...pourGroups,
                  {
                    group_code: `THUNG-${pourGroups.length + 1}`,
                    vacuum_actual_min_kgcm2: '',
                    vacuum_actual_max_kgcm2: '',
                    pour_temp_c: '',
                    pour_weight_kg: '',
                    pour_time_s: '',
                    pour_start_at: '',
                  },
                ])
              }
              className="h-8 px-3 rounded-lg bg-white border border-[#D0D5DD] hover:bg-[#F9FAFB] text-xs font-medium text-[#344054] flex items-center gap-1 transition"
            >
              <Plus className="w-3.5 h-3.5 text-[#4F46E5]" /> Thêm thùng rót chung
            </button>
          )}
        </div>

        {pourGroups.length > 0 && (
          <div className="grid grid-cols-1 gap-2">
            {pourGroups.map((pg, idx) => {
              const wt = numOrNull(pg.pour_weight_kg);
              const tm = numOrNull(pg.pour_time_s);
              const spd = wt && tm && tm > 0 ? (wt / tm).toFixed(1) : '—';
              return (
                <div
                  key={idx}
                  className="grid grid-cols-2 md:grid-cols-8 gap-2.5 bg-white p-3 rounded-lg border border-[#EAECF0] items-end text-xs"
                >
                  <div>
                    <label className="block text-[11px] font-medium text-[#475467] mb-1">Mã thùng chung</label>
                    <input
                      disabled={isLocked}
                      value={pg.group_code}
                      onChange={(e) => {
                        const next = [...pourGroups];
                        next[idx] = { ...pg, group_code: e.target.value };
                        setPourGroups(next);
                      }}
                      className="h-8 w-full bg-white border border-[#D0D5DD] rounded-lg px-2.5 font-mono font-semibold text-[#101828] focus:outline-none focus:border-[#4F46E5]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-[#475467] mb-1">Áp min (kg/cm²)</label>
                    <input
                      disabled={isLocked}
                      value={pg.vacuum_actual_min_kgcm2}
                      placeholder="0.48"
                      onChange={(e) => {
                        const next = [...pourGroups];
                        next[idx] = { ...pg, vacuum_actual_min_kgcm2: e.target.value };
                        setPourGroups(next);
                      }}
                      className="h-8 w-full bg-white border border-[#D0D5DD] rounded-lg px-2.5 font-mono text-[#101828] focus:outline-none focus:border-[#4F46E5]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-[#475467] mb-1">Áp max (kg/cm²)</label>
                    <input
                      disabled={isLocked}
                      value={pg.vacuum_actual_max_kgcm2}
                      placeholder="0.60"
                      onChange={(e) => {
                        const next = [...pourGroups];
                        next[idx] = { ...pg, vacuum_actual_max_kgcm2: e.target.value };
                        setPourGroups(next);
                      }}
                      className="h-8 w-full bg-white border border-[#D0D5DD] rounded-lg px-2.5 font-mono text-[#101828] focus:outline-none focus:border-[#4F46E5]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-[#475467] mb-1">Nhiệt rót (°C)</label>
                    <input
                      disabled={isLocked}
                      value={pg.pour_temp_c}
                      onChange={(e) => {
                        const next = [...pourGroups];
                        next[idx] = { ...pg, pour_temp_c: e.target.value };
                        setPourGroups(next);
                      }}
                      className="h-8 w-full bg-white border border-[#D0D5DD] rounded-lg px-2.5 font-mono text-[#101828] focus:outline-none focus:border-[#4F46E5]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-[#475467] mb-1">KL nước thép (kg)</label>
                    <input
                      disabled={isLocked}
                      value={pg.pour_weight_kg}
                      onChange={(e) => {
                        const next = [...pourGroups];
                        next[idx] = { ...pg, pour_weight_kg: e.target.value };
                        setPourGroups(next);
                      }}
                      className="h-8 w-full bg-white border border-[#D0D5DD] rounded-lg px-2.5 font-mono text-[#101828] focus:outline-none focus:border-[#4F46E5]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-[#475467] mb-1">TG rót (giây)</label>
                    <input
                      disabled={isLocked}
                      value={pg.pour_time_s}
                      onChange={(e) => {
                        const next = [...pourGroups];
                        next[idx] = { ...pg, pour_time_s: e.target.value };
                        setPourGroups(next);
                      }}
                      className="h-8 w-full bg-white border border-[#D0D5DD] rounded-lg px-2.5 font-mono text-[#101828] focus:outline-none focus:border-[#4F46E5]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-[#475467] mb-1">Vận tốc tự tính</label>
                    <div className="h-8 px-2.5 bg-[#F9FAFB] border border-[#EAECF0] rounded-lg flex items-center font-mono font-semibold text-[#344054]">
                      {spd} kg/s
                    </div>
                  </div>
                  <div className="flex justify-end">
                    {!isLocked && (
                      <button
                        type="button"
                        onClick={() => setPourGroups(pourGroups.filter((_, i) => i !== idx))}
                        className="h-8 w-8 inline-flex items-center justify-center text-[#667085] hover:text-[#B42318] hover:bg-[#FEF3F2] rounded-lg transition"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Khối 2: Bảng nhập chuẩn BM.KTCN.04.02 đồng bộ XBuddy UI */}
      <div className="overflow-x-auto border border-[#EAECF0] rounded-xl">
        <table className="w-full text-xs border-collapse bg-white">
          <thead>
            <tr className="bg-[#F9FAFB] border-b border-[#EAECF0] text-[12px] font-semibold text-[#475467]">
              <th className="p-2.5 font-semibold text-center w-10">TT</th>
              <th className="p-2.5 font-semibold text-left">Sản phẩm &amp; Mác thép</th>
              <th className="p-2.5 font-semibold text-left">Thùng chung</th>
              <th className="p-2.5 font-semibold text-center">SL đúc (Chùm → Cái)</th>
              <th className="p-2.5 font-semibold text-left">Áp suất (YC vs Thực tế)</th>
              <th className="p-2.5 font-semibold text-left">Nhiệt độ rót (°C)</th>
              <th className="p-2.5 font-semibold text-left">Vận tốc rót (kg/s)</th>
              <th className="p-2.5 font-semibold text-left">Ghi chú hiện tượng &amp; Ảnh</th>
              <th className="p-2.5 font-semibold text-center w-10">Xóa</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#F2F4F7] bg-white">
            {lines.map((ln, idx) => {
              const eff = computeEffectiveLinePreview(ln);
              const totalPcs = evalCastClusterPreview(ln.cast_qty_text);
              const usingGroup = Boolean(ln.pour_group_code.trim());
              return (
                <tr key={idx} className="bg-white hover:bg-[#F9FAFB]/60 align-top transition-colors">
                  <td className="p-2.5 text-center font-semibold text-[#667085] tabular-nums">
                    {idx + 1}
                  </td>
                  <td className="p-2.5 min-w-[210px] space-y-1.5">
                    <select
                      disabled={isLocked}
                      value={ln.product_id}
                      onChange={(e) => {
                        const next = [...lines];
                        next[idx] = {
                          ...ln,
                          product_id: Number(e.target.value),
                          req_vacuum_text: '',
                          req_temp_text: '',
                          req_speed_text: '',
                        };
                        setLines(next);
                      }}
                      className="h-8 w-full border border-[#D0D5DD] rounded-lg px-2 font-semibold bg-white text-[#101828] focus:outline-none focus:border-[#4F46E5]"
                    >
                      {activeProducts.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.code} — {p.name}
                        </option>
                      ))}
                    </select>
                    {eff.prod && (
                      <div className="text-[11px] text-[#667085]">
                        KH: <strong className="text-[#344054] font-medium">{eff.prod.customer?.code}</strong> · Mác:{' '}
                        <strong className="text-[#344054] font-medium">{eff.prod.steel_grade}</strong>
                      </div>
                    )}
                    <input
                      disabled={isLocked}
                      value={ln.heat_code}
                      placeholder="Mã mẻ (VD: ME-1024-A)"
                      onChange={(e) => {
                        const next = [...lines];
                        next[idx] = { ...ln, heat_code: e.target.value };
                        setLines(next);
                      }}
                      className="h-8 w-full bg-white border border-[#D0D5DD] rounded-lg px-2 font-mono text-[11px] text-[#101828] placeholder:text-[#98A2B3] focus:outline-none focus:border-[#4F46E5]"
                    />
                  </td>

                  <td className="p-2.5 min-w-[125px]">
                    <select
                      disabled={isLocked}
                      value={ln.pour_group_code}
                      onChange={(e) => {
                        const next = [...lines];
                        next[idx] = { ...ln, pour_group_code: e.target.value };
                        setLines(next);
                      }}
                      className="h-8 w-full border border-[#D0D5DD] rounded-lg px-2 bg-white font-mono text-[11px] text-[#101828] focus:outline-none focus:border-[#4F46E5]"
                    >
                      <option value="">-- Rót riêng --</option>
                      {pourGroups.map((pg, i) => (
                        <option key={i} value={pg.group_code}>
                          {pg.group_code}
                        </option>
                      ))}
                    </select>
                  </td>

                  <td className="p-2.5 min-w-[120px] space-y-1">
                    <input
                      disabled={isLocked}
                      value={ln.cast_qty_text}
                      placeholder="VD: 22x4"
                      onChange={(e) => {
                        const next = [...lines];
                        next[idx] = { ...ln, cast_qty_text: e.target.value };
                        setLines(next);
                      }}
                      className="h-8 w-full bg-white border border-[#D0D5DD] rounded-lg px-2 font-mono font-semibold text-center text-[#101828] placeholder:text-[#98A2B3] focus:outline-none focus:border-[#4F46E5]"
                    />
                    <div className="text-center text-[11px] font-medium text-[#475467] tabular-nums">
                      = {totalPcs ?? '?'} SP
                    </div>
                  </td>

                  <td className="p-2.5 min-w-[175px] space-y-1.5">
                    {renderReqInput(idx, ln, 'vac', eff.prod)}
                    {!usingGroup ? (
                      <div className="flex gap-1.5">
                        <input
                          disabled={isLocked}
                          placeholder="Min"
                          value={ln.vacuum_actual_min_kgcm2}
                          onChange={(e) => {
                            const next = [...lines];
                            next[idx] = { ...ln, vacuum_actual_min_kgcm2: e.target.value };
                            setLines(next);
                          }}
                          className="h-8 w-1/2 bg-white border border-[#D0D5DD] rounded-lg px-2 font-mono text-[#101828] placeholder:text-[#98A2B3] focus:outline-none focus:border-[#4F46E5]"
                        />
                        <input
                          disabled={isLocked}
                          placeholder="Max"
                          value={ln.vacuum_actual_max_kgcm2}
                          onChange={(e) => {
                            const next = [...lines];
                            next[idx] = { ...ln, vacuum_actual_max_kgcm2: e.target.value };
                            setLines(next);
                          }}
                          className="h-8 w-1/2 bg-white border border-[#D0D5DD] rounded-lg px-2 font-mono text-[#101828] placeholder:text-[#98A2B3] focus:outline-none focus:border-[#4F46E5]"
                        />
                      </div>
                    ) : (
                      <div className="text-[11px] text-[#475467]">Theo thùng {ln.pour_group_code}</div>
                    )}
                    <div
                      className={`font-mono text-[11px] ${
                        eff.vacBad ? 'font-bold text-[#B42318]' : 'font-medium text-[#344054]'
                      }`}
                    >
                      TT: {fmtNegVac(eff.vmin, eff.vmax)} {eff.vacBad && '(Vượt ngưỡng)'}
                    </div>
                  </td>

                  <td className="p-2.5 min-w-[140px] space-y-1.5">
                    {renderReqInput(idx, ln, 'temp', eff.prod)}
                    {!usingGroup && (
                      <input
                        disabled={isLocked}
                        placeholder="°C"
                        value={ln.pour_temp_actual_c}
                        onChange={(e) => {
                          const next = [...lines];
                          next[idx] = { ...ln, pour_temp_actual_c: e.target.value };
                          setLines(next);
                        }}
                        className="h-8 w-full bg-white border border-[#D0D5DD] rounded-lg px-2 font-mono text-[#101828] placeholder:text-[#98A2B3] focus:outline-none focus:border-[#4F46E5]"
                      />
                    )}
                    <div
                      className={`font-mono text-[11px] ${
                        eff.tempBad ? 'font-bold text-[#B42318]' : 'font-medium text-[#344054]'
                      }`}
                    >
                      TT: {eff.temp ?? '—'} °C {eff.tempBad && '(Vượt ngưỡng)'}
                    </div>
                  </td>

                  <td className="p-2.5 min-w-[160px] space-y-1.5">
                    {renderReqInput(idx, ln, 'speed', eff.prod)}
                    {!usingGroup && (
                      <div className="flex gap-1.5">
                        <input
                          disabled={isLocked}
                          placeholder="kg"
                          value={ln.pour_weight_kg}
                          onChange={(e) => {
                            const next = [...lines];
                            next[idx] = { ...ln, pour_weight_kg: e.target.value };
                            setLines(next);
                          }}
                          className="h-8 w-1/2 bg-white border border-[#D0D5DD] rounded-lg px-2 font-mono text-[#101828] placeholder:text-[#98A2B3] focus:outline-none focus:border-[#4F46E5]"
                        />
                        <input
                          disabled={isLocked}
                          placeholder="giây"
                          value={ln.pour_time_s}
                          onChange={(e) => {
                            const next = [...lines];
                            next[idx] = { ...ln, pour_time_s: e.target.value };
                            setLines(next);
                          }}
                          className="h-8 w-1/2 bg-white border border-[#D0D5DD] rounded-lg px-2 font-mono text-[#101828] placeholder:text-[#98A2B3] focus:outline-none focus:border-[#4F46E5]"
                        />
                      </div>
                    )}
                    <div
                      className={`font-mono text-[11px] ${
                        eff.spdBad ? 'font-bold text-[#B42318]' : 'font-medium text-[#344054]'
                      }`}
                    >
                      TT: {eff.spd ?? '—'} kg/s {eff.tm ? `(${eff.tm}s)` : ''} {eff.spdBad && '(Vượt ngưỡng)'}
                    </div>
                  </td>

                  <td className="p-2.5 min-w-[220px] space-y-1.5">
                    <textarea
                      disabled={isLocked}
                      rows={2}
                      placeholder="Ghi chú sụt áp, bục cát, cháy lên đậu..."
                      value={ln.anomaly_note}
                      onChange={(e) => {
                        const next = [...lines];
                        next[idx] = { ...ln, anomaly_note: e.target.value };
                        setLines(next);
                      }}
                      className="w-full bg-white border border-[#D0D5DD] rounded-lg px-2.5 py-1.5 text-xs text-[#101828] placeholder:text-[#98A2B3] focus:outline-none focus:border-[#4F46E5]"
                    />
                    {ln.id && !isLocked && (
                      <label className="h-7 px-2.5 rounded-lg border border-[#D0D5DD] hover:bg-[#F9FAFB] bg-white inline-flex items-center gap-1 text-[11px] font-medium text-[#344054] cursor-pointer transition">
                        <Camera className="w-3.5 h-3.5 text-[#4F46E5]" />
                        Đính ảnh ({ln.existing_photo_count || 0})
                        <input
                          type="file"
                          multiple
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => handleUploadLinePhotos(ln.id!, e.target.files)}
                        />
                      </label>
                    )}
                  </td>

                  <td className="p-2.5 text-center">
                    {!isLocked && lines.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setLines(lines.filter((_, i) => i !== idx))}
                        className="h-8 w-8 inline-flex items-center justify-center text-[#667085] hover:text-[#B42318] hover:bg-[#FEF3F2] rounded-lg transition"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {!isLocked && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() =>
              setLines([
                ...lines,
                {
                  product_id: activeProducts[0]?.id || 0,
                  pour_group_code: pourGroups[0]?.group_code || '',
                  heat_code: '',
                  cast_qty_text: '',
                  vacuum_actual_min_kgcm2: '',
                  vacuum_actual_max_kgcm2: '',
                  pour_temp_actual_c: '',
                  pour_weight_kg: '',
                  pour_time_s: '',
                  pour_start_at: '',
                  anomaly_note: '',
                  req_vacuum_text: '',
                  req_temp_text: '',
                  req_speed_text: '',
                },
              ])
            }
            className="h-9 flex items-center gap-1.5 text-[13px] font-medium bg-white border border-[#D0D5DD] hover:bg-[#F9FAFB] text-[#344054] px-3.5 rounded-lg transition"
          >
            <Plus className="w-4 h-4 text-[#4F46E5]" /> Thêm dòng sản phẩm đúc
          </button>

          <input
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Ghi chú chung ca đúc (lò nấu, cát tuần hoàn, thiết bị hút chân không)..."
            className="h-9 flex-1 min-w-[260px] bg-white border border-[#D0D5DD] rounded-lg px-3 text-[13px] text-[#101828] placeholder:text-[#98A2B3] focus:outline-none focus:border-[#4F46E5]"
          />
        </div>
      )}
    </div>
  );
};
