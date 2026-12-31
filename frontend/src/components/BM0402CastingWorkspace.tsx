import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Activity,
  AlertTriangle,
  Camera,
  CheckCircle2,
  ChevronDown,
  Download,
  Eye,
  FileSpreadsheet,
  Flame,
  Lock,
  MoreHorizontal,
  Pencil,
  Plus,
  PlusCircle,
  RefreshCw,
  Save,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import { ErrorHelpLink } from './guide/ErrorHelpLink';
import { apiFetch, apiFetchBlob, apiUploadFiles } from '../api';
import { useTableKeyboardNav } from '../hooks/useTableKeyboardNav';
import {
  AuthSession,
  BM0402ReportItem,
  LfcClusterBriefItem,
  LfcSyncBm0402Result,
  ProductItem,
  ResolvedShift,
  ShiftItem,
  ThingsBoardShiftSyncResult,
  WorkshopUnitItem,
} from '../types';
import { fmtNegVac, formatDateVn } from '../utils/formatters';
import {
  BM0402CastingPlanImportModal,
  ImportedPlanDraftRow,
} from './BM0402CastingPlanImportModal';
import { ShiftMoveControl } from './ShiftMoveControl';
import { ReportContextNotice } from './ReportContextNotice';
import { reportContextKey, useReportContextGuard } from '../hooks/useReportContextGuard';
import { useSingleFlight } from '../hooks/useSingleFlight';
import { ConfirmReasonModal } from './ui/ConfirmReasonModal';
import { useToast } from './ui/ToastProvider';
import { VacuumCurveModal } from './VacuumCurveModal';

interface Props {
  session: AuthSession;
  selectedWorkshop: WorkshopUnitItem | null;
  shiftInfo: ResolvedShift | null;
  shiftOptions: ShiftItem[];
  onShiftContextChange: (reportDate: string, shiftCode: string) => void;
  reporterName: string;
  /** Hiện tên người lập của phiếu đang mở; null = tên đã ghi nhớ trên máy */
  onReporterNameChange: (name: string | null) => void;
  shiftResolving?: boolean;
  activeProducts: ProductItem[];
  targetReportId?: number | null;
  onClearTargetReport?: () => void;
  readOnlyView?: boolean;
  onEnterEditMode?: () => void;
  headerBadgeEl?: HTMLDivElement | null;
  headerActionsEl?: HTMLDivElement | null;
  canProposeProduct?: boolean;
  showProposeForm?: boolean;
  onToggleProposeForm?: () => void;
}

interface DraftPourGroup {
  uid: string;
  group_code: string;
  vacuum_actual_min_kgcm2: string;
  vacuum_actual_max_kgcm2: string;
  vacuum_source?: string | null;
  pour_temp_c: string;
  pour_weight_kg: string;
  pour_time_s: string;
  pour_start_at: string;
}

interface DraftCastLine {
  uid: string;
  id?: number;
  product_id: number;
  pour_group_code: string;
  heat_code: string;
  cast_qty_text: string;
  vacuum_actual_min_kgcm2: string;
  vacuum_actual_max_kgcm2: string;
  vacuum_source?: string | null;
  pour_temp_actual_c: string;
  pour_weight_kg: string;
  pour_time_s: string;
  pour_start_at: string;
  anomaly_note: string;
  req_vacuum_text: string;
  req_temp_text: string;
  req_speed_text: string;
  existing_photo_count?: number;
  vacuum_batch_id?: number | null;
  vacuum_window_start_at?: string | null;
  vacuum_window_end_at?: string | null;
  flask_no?: number | null;
  pump_code?: number | null;
  lfc_flask_id?: number | null;
  lfc_line_key?: string | null;
  lfc_clusters?: LfcClusterBriefItem[];
  plan_hint?: string;
}

function renderVacuumSourceBadge(source?: string | null) {
  if (source === 'P_SAND') {
    return (
      <span
        className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold leading-none shrink-0"
        style={{
          backgroundColor: 'var(--vico-success-soft)',
          color: 'var(--vico-success-text)',
        }}
        title="Đo trực tiếp tại thùng cát (p_sand)"
      >
        Cát
      </span>
    );
  }
  if (source === 'P_SOURCE') {
    return (
      <span
        className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold leading-none shrink-0"
        style={{
          backgroundColor: 'var(--vico-warning-soft)',
          color: 'var(--vico-warning-text)',
        }}
        title="Đo tại đường ống nguồn (p_source); định mức HDCN áp dụng cho áp suất cát"
      >
        Nguồn
      </span>
    );
  }
  return null;
}

let bm0402UidSeq = 1;
const makeUid = (prefix: string) => `${prefix}_${Date.now()}_${bm0402UidSeq++}`;

function createEmptyCastLine(productId: number): DraftCastLine {
  return {
    uid: makeUid('cast_line'),
    product_id: productId,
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
  };
}

function createEmptyPourGroup(index: number): DraftPourGroup {
  return {
    uid: makeUid('pg'),
    group_code: `THUNG-${index}`,
    vacuum_actual_min_kgcm2: '',
    vacuum_actual_max_kgcm2: '',
    pour_temp_c: '',
    pour_weight_kg: '',
    pour_time_s: '',
    pour_start_at: '',
  };
}

function evalCastClusterPreview(expr: string): number | null {
  const s = expr.trim().toLowerCase();
  if (!s) return null;
  const parts = s.split(/[x*×]/).map((p) => p.replace(/[^0-9]/g, ''));
  if (parts.some((p) => !p)) return null;
  const total = parts.reduce((acc, p) => acc * Number(p), 1);
  return Number.isFinite(total) && total > 0 ? total : null;
}

function numOrNull(s: string): number | null {
  const t = s.trim().replace(',', '.');
  if (!t) return null;
  const v = Number(t);
  return Number.isFinite(v) ? v : null;
}

function hasLineData(ln: DraftCastLine): boolean {
  return Boolean(
    ln.id ||
      ln.heat_code.trim() ||
      ln.cast_qty_text.trim() ||
      ln.vacuum_actual_min_kgcm2.trim() ||
      ln.vacuum_actual_max_kgcm2.trim() ||
      ln.pour_temp_actual_c.trim() ||
      ln.pour_weight_kg.trim() ||
      ln.pour_time_s.trim() ||
      ln.pour_start_at.trim() ||
      ln.anomaly_note.trim() ||
      ln.req_vacuum_text.trim() ||
      ln.req_temp_text.trim() ||
      ln.req_speed_text.trim(),
  );
}

function hasPourGroupData(pg: DraftPourGroup): boolean {
  return Boolean(
    pg.vacuum_actual_min_kgcm2.trim() ||
      pg.vacuum_actual_max_kgcm2.trim() ||
      pg.pour_temp_c.trim() ||
      pg.pour_weight_kg.trim() ||
      pg.pour_time_s.trim() ||
      pg.pour_start_at.trim(),
  );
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

type ConfirmActionState =
  | { kind: 'unlock' }
  | { kind: 'delete_line'; lineUid: string; rowNo: number }
  | { kind: 'delete_pour_group'; pgUid: string; groupCode: string }
  | null;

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

export const BM0402CastingWorkspace: React.FC<Props> = ({
  session,
  selectedWorkshop,
  shiftInfo,
  shiftOptions,
  onShiftContextChange,
  reporterName,
  onReporterNameChange,
  shiftResolving = false,
  activeProducts,
  targetReportId,
  readOnlyView = false,
  onEnterEditMode,
  headerBadgeEl,
  headerActionsEl,
  canProposeProduct = false,
  showProposeForm = false,
  onToggleProposeForm,
}) => {
  const { toast } = useToast();
  const isMobile = useIsMobile();

  const contextKey = reportContextKey(
    targetReportId,
    selectedWorkshop?.id,
    shiftInfo?.report_date,
    shiftInfo?.shift_code,
  );
  const contextGuard = useReportContextGuard(contextKey, shiftResolving);

  const [loadedReport, setLoadedReport] = useState<BM0402ReportItem | null>(null);
  const [pourGroups, setPourGroups] = useState<DraftPourGroup[]>([]);
  const [lines, setLines] = useState<DraftCastLine[]>([]);
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [syncingLfc, setSyncingLfc] = useState(false);
  const [rematchingVac, setRematchingVac] = useState(false);
  const [planImportOpen, setPlanImportOpen] = useState(false);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [openRowMenuUid, setOpenRowMenuUid] = useState<string | null>(null);
  const [confirmState, setConfirmState] = useState<ConfirmActionState>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [chartTarget, setChartTarget] = useState<{
    batchId: number;
    startAt?: string | null;
    endAt?: string | null;
    specMin?: number | null;
    specMax?: number | null;
    title?: string;
  } | null>(null);

  const tableContainerRef = useRef<HTMLDivElement | null>(null);
  const moreMenuRef = useRef<HTMLDivElement | null>(null);

  const canUnlock = Boolean(session.permissions['reports.unlock_override_24h']);
  const canEditByRoleAndWorkshop = Boolean(
    session.permissions['reports.create_edit_own_24h'] &&
      (!session.user.workshop_unit_id ||
        (selectedWorkshop && session.user.workshop_unit_id === selectedWorkshop.id)),
  );
  const canEditLoadedReport = loadedReport
    ? Boolean(
        loadedReport.is_editable_now &&
          session.permissions['reports.create_edit_own_24h'] &&
          (!session.user.workshop_unit_id ||
            session.user.workshop_unit_id === loadedReport.workshop_unit_id),
      )
    : canEditByRoleAndWorkshop;

  const isServerLocked = Boolean(loadedReport && !loadedReport.is_editable_now);
  const isLocked = isServerLocked || Boolean(readOnlyView) || !canEditLoadedReport || !contextGuard.ready;

  useEffect(() => {
    const onDocMouseDown = (ev: MouseEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(ev.target as Node)) {
        setMoreMenuOpen(false);
      }
      const target = ev.target as HTMLElement | null;
      if (target && !target.closest('[data-bm0402-row-menu]')) {
        setOpenRowMenuUid(null);
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setMoreMenuOpen(false);
        setOpenRowMenuUid(null);
      }
    };
    document.addEventListener('mousedown', onDocMouseDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocMouseDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const applyReportToDraft = (rep: BM0402ReportItem | null) => {
    setLoadedReport(rep);
    setOpenRowMenuUid(null);
    if (!rep) {
      const defProdId = activeProducts[0]?.id || 0;
      setPourGroups([]);
      setLines(defProdId ? [createEmptyCastLine(defProdId)] : []);
      setNotes('');
      onReporterNameChange(null);
      return;
    }

    onReporterNameChange(rep.reporter_name || null);
    setNotes(rep.notes || '');
    const pgIdToCode: Record<number, string> = {};
    for (const pg of rep.pour_groups) {
      pgIdToCode[pg.id] = pg.group_code;
    }
    setPourGroups(
      rep.pour_groups.map((pg) => ({
        uid: makeUid('pg'),
        group_code: pg.group_code,
        vacuum_actual_min_kgcm2:
          pg.vacuum_actual_min_kgcm2 != null ? String(pg.vacuum_actual_min_kgcm2) : '',
        vacuum_actual_max_kgcm2:
          pg.vacuum_actual_max_kgcm2 != null ? String(pg.vacuum_actual_max_kgcm2) : '',
        vacuum_source: pg.vacuum_source ?? null,
        pour_temp_c: pg.pour_temp_c != null ? String(pg.pour_temp_c) : '',
        pour_weight_kg: pg.pour_weight_kg != null ? String(pg.pour_weight_kg) : '',
        pour_time_s: pg.pour_time_s != null ? String(pg.pour_time_s) : '',
        pour_start_at: pg.pour_start_at || '',
      })),
    );
    setLines(
      rep.lines.map((ln) => {
        const inheritFromGroup = Boolean(ln.pour_group_id && !ln.lfc_flask_id);
        return {
          uid: makeUid('cast_line'),
          id: ln.id,
          product_id: ln.product_id,
          pour_group_code: ln.pour_group_id ? pgIdToCode[ln.pour_group_id] || '' : '',
          heat_code: ln.heat_code || '',
          cast_qty_text: ln.cast_qty_text || '1x1',
          vacuum_actual_min_kgcm2:
            inheritFromGroup || ln.vacuum_actual_min_kgcm2 == null
              ? ''
              : String(ln.vacuum_actual_min_kgcm2),
          vacuum_actual_max_kgcm2:
            inheritFromGroup || ln.vacuum_actual_max_kgcm2 == null
              ? ''
              : String(ln.vacuum_actual_max_kgcm2),
          vacuum_source: inheritFromGroup ? null : ln.vacuum_source ?? null,
          pour_temp_actual_c:
            inheritFromGroup || ln.pour_temp_actual_c == null
              ? ''
              : String(ln.pour_temp_actual_c),
          pour_weight_kg:
            inheritFromGroup || ln.pour_weight_kg == null ? '' : String(ln.pour_weight_kg),
          pour_time_s:
            inheritFromGroup || ln.pour_time_s == null ? '' : String(ln.pour_time_s),
          pour_start_at: inheritFromGroup ? '' : ln.pour_start_at || '',
          anomaly_note: ln.anomaly_note || '',
          req_vacuum_text: ln.req_vacuum_text || '',
          req_temp_text: ln.req_temp_text || '',
          req_speed_text: ln.req_speed_text || '',
          existing_photo_count: ln.line_attachments?.length || 0,
          vacuum_batch_id: ln.vacuum_batch_id ?? null,
          vacuum_window_start_at: ln.vacuum_window_start_at ?? null,
          vacuum_window_end_at: ln.vacuum_window_end_at ?? null,
          flask_no: ln.flask_no ?? null,
          pump_code: ln.pump_code ?? null,
          lfc_flask_id: ln.lfc_flask_id ?? null,
          lfc_line_key: ln.lfc_line_key ?? null,
          lfc_clusters: ln.lfc_clusters || [],
        };
      }),
    );
  };

  // Kết quả của thao tác trên phiếu cũ trả về sau khi đã chuyển ngày/ca thì không nạp lên màn hình
  const applyReportIfStillCurrent = (key: string | null, rep: BM0402ReportItem) => {
    if (contextGuard.isStillCurrent(key)) applyReportToDraft(rep);
  };

  useEffect(() => {
    let cancelled = false;
    const cancel = () => {
      cancelled = true;
    };
    if (!contextGuard.isLoadedForKey) {
      // Đổi sang phiếu khác: bỏ ngay nội dung phiếu cũ để không thể lưu nhầm
      setLoadedReport(null);
      setPourGroups([]);
      setLines([]);
      setNotes('');
    }
    contextGuard.markLoading();

    if (targetReportId) {
      apiFetch<BM0402ReportItem>(`/api/reports/bm0402/${targetReportId}`)
        .then((rep) => {
          if (cancelled) return;
          applyReportToDraft(rep);
          contextGuard.markLoaded();
          onShiftContextChange(rep.report_date, rep.shift_code);
        })
        .catch((err) => {
          if (cancelled) return;
          contextGuard.markFailed((err as Error).message);
        });
      return cancel;
    }

    if (!selectedWorkshop || !shiftInfo || activeProducts.length === 0) return;
    if (selectedWorkshop.default_form_code !== 'BM.KTCN.04.02') return;
    const qs = new URLSearchParams({
      workshop_unit_id: String(selectedWorkshop.id),
      report_date: shiftInfo.report_date,
      shift_code: shiftInfo.shift_code,
    });
    apiFetch<BM0402ReportItem | null>(`/api/reports/bm0402/by-context?${qs.toString()}`)
      .then((found) => {
        if (cancelled) return;
        applyReportToDraft(found);
        contextGuard.markLoaded();
      })
      .catch((err) => {
        if (cancelled) return;
        contextGuard.markFailed((err as Error).message);
      });
    return cancel;
  }, [contextKey, activeProducts.length, contextGuard.reloadTick]);

  const computeEffectiveLinePreview = (ln: DraftCastLine) => {
    const prod = activeProducts.find((p) => p.id === ln.product_id) || null;
    const pg = pourGroups.find(
      (g) => g.group_code.trim() && g.group_code.trim() === ln.pour_group_code.trim(),
    );
    const vminRaw =
      numOrNull(ln.vacuum_actual_min_kgcm2) ?? (pg ? numOrNull(pg.vacuum_actual_min_kgcm2) : null);
    const vmaxRaw =
      numOrNull(ln.vacuum_actual_max_kgcm2) ?? (pg ? numOrNull(pg.vacuum_actual_max_kgcm2) : null);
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

    const getReqDisplay = (kind: ReqKind) => {
      const custom = ln[REQ_TEXT_KEY[kind]].trim();
      if (custom) return { text: custom, isCustom: true };
      const [kMin, kMax] = REQ_FIELDS[kind];
      const def = prod ? fmtReq(prod[kMin], prod[kMax]) : '';
      return { text: def, isCustom: false };
    };

    const vacSource =
      ln.vacuum_actual_min_kgcm2.trim() || ln.vacuum_actual_max_kgcm2.trim()
        ? ln.vacuum_source ?? null
        : pg?.vacuum_source ?? ln.vacuum_source ?? null;

    return {
      prod,
      vmin,
      vmax,
      vacSource,
      temp,
      wt,
      tm,
      spd,
      vacBad,
      tempBad,
      spdBad,
      vacReq: getReqDisplay('vac'),
      tempReq: getReqDisplay('temp'),
      speedReq: getReqDisplay('speed'),
    };
  };

  // Nút Lưu và Ctrl+S dùng chung một lần lưu: đang lưu thì lần gọi sau chờ kết quả, không lưu chồng lên
  const runSingleSave = useSingleFlight<void>();
  const handleSave = (): Promise<void> => runSingleSave(doSave);

  const doSave = async () => {
    if (!shiftInfo || !selectedWorkshop || isLocked) return;
    if (!reporterName.trim()) {
      const msg = 'Vui lòng nhập Tên Người lập báo cáo ở khung phía trên.';
      setBanner({ type: 'err', text: msg });
      toast.warning(msg);
      return;
    }
    const actionKey = contextGuard.currentKey();
    setSaving(true);
    setBanner(null);
    try {
      const pgPayload = pourGroups
        .filter((g) => g.group_code.trim())
        .map((g) => ({
          group_code: g.group_code.trim(),
          vacuum_actual_min_kgcm2: numOrNull(g.vacuum_actual_min_kgcm2),
          vacuum_actual_max_kgcm2: numOrNull(g.vacuum_actual_max_kgcm2),
          vacuum_source: g.vacuum_source ?? null,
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
        vacuum_source: l.vacuum_source ?? null,
        pour_temp_actual_c: numOrNull(l.pour_temp_actual_c),
        pour_weight_kg: numOrNull(l.pour_weight_kg),
        pour_time_s: numOrNull(l.pour_time_s),
        pour_start_at: l.pour_start_at.trim() || null,
        anomaly_note: l.anomaly_note.trim() || null,
        req_vacuum_text: l.req_vacuum_text.trim() || null,
        req_temp_text: l.req_temp_text.trim() || null,
        req_speed_text: l.req_speed_text.trim() || null,
        vacuum_batch_id: l.vacuum_batch_id ?? null,
        vacuum_window_start_at: l.vacuum_window_start_at ?? null,
        vacuum_window_end_at: l.vacuum_window_end_at ?? null,
        flask_no: l.flask_no ?? null,
        pump_code: l.pump_code ?? null,
        lfc_flask_id: l.lfc_flask_id ?? null,
        lfc_line_key: l.lfc_line_key ?? null,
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
      applyReportIfStillCurrent(actionKey, saved);
      const okMsg = `Đã lưu Báo cáo Đúc 1 ngày ${formatDateVn(saved.report_date)} (Tổng ${saved.summary_stats.total_cast_pcs} SP đúc, ${saved.summary_stats.violation_count} dòng cảnh báo)!`;
      setBanner({ type: 'ok', text: okMsg });
      toast.success(okMsg);
    } catch (err) {
      const msg = (err as Error).message;
      setBanner({ type: 'err', text: msg });
      toast.error(msg);
    } finally {
      setSaving(false);
    }
  };

  const { handleTableKeyDown } = useTableKeyboardNav({
    containerRef: tableContainerRef,
    onSave: !isLocked ? () => void handleSave() : undefined,
    enabled: !isLocked,
  });

  if (!selectedWorkshop || selectedWorkshop.default_form_code !== 'BM.KTCN.04.02') {
    return null;
  }

  const updateLineByUid = (uid: string, updater: (prev: DraftCastLine) => DraftCastLine) => {
    setLines((prev) => prev.map((item) => (item.uid === uid ? updater(item) : item)));
  };

  const updatePourGroupByUid = (uid: string, updater: (prev: DraftPourGroup) => DraftPourGroup) => {
    setPourGroups((prev) => prev.map((item) => (item.uid === uid ? updater(item) : item)));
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
      toast.success('Đã tải ảnh BM.KTCN.04.02 gửi Zalo.');
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const handleConfirmAction = async (reason: string) => {
    if (!confirmState) return;
    if (confirmState.kind === 'unlock') {
      if (!loadedReport) return;
      setConfirmBusy(true);
      try {
        const unl = await apiFetch<BM0402ReportItem>(
          `/api/reports/bm0402/${loadedReport.id}/unlock`,
          {
            method: 'POST',
            body: JSON.stringify({ hours: 24, reason }),
          },
        );
        applyReportToDraft(unl);
        const msg = 'Đã mở khóa 24h cho báo cáo Đúc 1!';
        setBanner({ type: 'ok', text: msg });
        toast.success(msg);
        setConfirmState(null);
      } catch (err) {
        toast.error((err as Error).message);
      } finally {
        setConfirmBusy(false);
      }
      return;
    }

    if (confirmState.kind === 'delete_line') {
      setLines((prev) => prev.filter((item) => item.uid !== confirmState.lineUid));
      setOpenRowMenuUid(null);
      setConfirmState(null);
      return;
    }

    if (confirmState.kind === 'delete_pour_group') {
      const code = confirmState.groupCode;
      setPourGroups((prev) => prev.filter((item) => item.uid !== confirmState.pgUid));
      setLines((prev) =>
        prev.map((l) => (l.pour_group_code === code ? { ...l, pour_group_code: '' } : l)),
      );
      setConfirmState(null);
    }
  };

  const handleRequestDeleteLine = (ln: DraftCastLine, rowNo: number) => {
    if (lines.length <= 1) return;
    if (hasLineData(ln)) {
      setConfirmState({ kind: 'delete_line', lineUid: ln.uid, rowNo });
    } else {
      setLines((prev) => prev.filter((item) => item.uid !== ln.uid));
      setOpenRowMenuUid(null);
    }
  };

  const handleRequestDeletePourGroup = (pg: DraftPourGroup) => {
    const usedByLine = lines.some((l) => l.pour_group_code.trim() === pg.group_code.trim());
    if (usedByLine || hasPourGroupData(pg)) {
      setConfirmState({
        kind: 'delete_pour_group',
        pgUid: pg.uid,
        groupCode: pg.group_code,
      });
    } else {
      setPourGroups((prev) => prev.filter((item) => item.uid !== pg.uid));
    }
  };

  const handleApplyPlanRows = (
    importedRows: ImportedPlanDraftRow[],
    mode: 'replace' | 'append',
    planMetaLabel: string,
  ) => {
    const newDraftLines: DraftCastLine[] = importedRows.map((r) => {
      const expr = r.plan_expr?.trim() || `${r.planned_clusters}x${r.pcs_per_cluster}`;
      const hintParts = [r.process_type, `KH: ${expr}`];
      if (r.serial_range_text) hintParts.push(r.serial_range_text);
      return {
        uid: makeUid('cast_line'),
        product_id: r.product_id,
        pour_group_code: '',
        heat_code: r.heat_batch_no || '',
        cast_qty_text: expr,
        vacuum_actual_min_kgcm2: '',
        vacuum_actual_max_kgcm2: '',
        pour_temp_actual_c: '',
        pour_weight_kg: r.weight_per_cluster_kg != null ? String(r.weight_per_cluster_kg) : '',
        pour_time_s: '',
        pour_start_at: '',
        anomaly_note: '',
        req_vacuum_text: '',
        req_temp_text: '',
        req_speed_text: '',
        plan_hint: hintParts.join(' · '),
      };
    });

    const isPlaceholderSingleRow =
      lines.length === 1 && !hasLineData(lines[0]);

    if (mode === 'replace' || isPlaceholderSingleRow) {
      setLines(newDraftLines);
    } else {
      setLines([...lines, ...newDraftLines]);
    }
    const msg = `Đã nạp ${newDraftLines.length} sản phẩm từ Kế hoạch đúc (${planMetaLabel}).`;
    setBanner({ type: 'ok', text: msg });
    toast.success(msg);
  };

  const handleSyncShiftLfc = async () => {
    if (!shiftInfo) return;
    const actionKey = contextGuard.currentKey();
    setSyncingLfc(true);
    setBanner(null);
    try {
      const res = await apiFetch<ThingsBoardShiftSyncResult>(
        '/api/vacuum/thingsboard/sync-shift',
        {
          method: 'POST',
          body: JSON.stringify({
            report_date: shiftInfo.report_date,
            shift_code: shiftInfo.shift_code,
          }),
        },
      );
      const fresh = await apiFetch<BM0402ReportItem>(`/api/reports/bm0402/${res.daily_report_id}`);
      applyReportIfStillCurrent(actionKey, fresh);
      const baseMsg =
        res.message ||
        `Đã tổng hợp ${res.synced_lines} dòng từ ThingsBoard & Kế hoạch đúc!`;
      const warnSuffix =
        res.warnings && res.warnings.length > 0 ? ` · Lưu ý: ${res.warnings.join(' | ')}` : '';
      const msg = `${baseMsg}${warnSuffix}`;
      setBanner({ type: 'ok', text: msg });
      if (res.warnings && res.warnings.length > 0) {
        toast.warning(msg);
      } else {
        toast.success(msg);
      }
    } catch (err) {
      const msg = (err as Error).message;
      setBanner({ type: 'err', text: msg });
      toast.error(msg);
    } finally {
      setSyncingLfc(false);
    }
  };

  const handleRematchVacuum = async () => {
    if (!loadedReport) return;
    const actionKey = contextGuard.currentKey();
    setRematchingVac(true);
    setMoreMenuOpen(false);
    setBanner(null);
    try {
      const res = await apiFetch<LfcSyncBm0402Result>(
        `/api/lfc/reports/${loadedReport.id}/rematch-vacuum`,
        { method: 'POST' },
      );
      const fresh = await apiFetch<BM0402ReportItem>(`/api/reports/bm0402/${loadedReport.id}`);
      applyReportIfStillCurrent(actionKey, fresh);
      const msg = `Đã khớp lại đường cong chân không 1 Hz từ MiniPC cho ${res.synced_lines} dòng LFC!`;
      setBanner({ type: 'ok', text: msg });
      toast.success(msg);
    } catch (err) {
      const msg = (err as Error).message;
      setBanner({ type: 'err', text: msg });
      toast.error(msg);
    } finally {
      setRematchingVac(false);
    }
  };

  const handleUploadLinePhotos = async (lineId: number, fileList: FileList | null) => {
    if (!fileList || fileList.length === 0 || !loadedReport) return;
    const actionKey = contextGuard.currentKey();
    try {
      await apiUploadFiles(`/api/reports/bm0402/lines/${lineId}/photos`, Array.from(fileList));
      const fresh = await apiFetch<BM0402ReportItem>(`/api/reports/bm0402/${loadedReport.id}`);
      applyReportIfStillCurrent(actionKey, fresh);
      const msg = `Đã đính kèm ${fileList.length} ảnh hiện trường Đúc 1!`;
      setBanner({ type: 'ok', text: msg });
      toast.success(msg);
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const totalCastPcs = lines.reduce(
    (sum, ln) => sum + (evalCastClusterPreview(ln.cast_qty_text) || 0),
    0,
  );
  const hasMoreMenuItems = Boolean(
    loadedReport || (canProposeProduct && onToggleProposeForm),
  );

  return (
    <div
      className="rounded-xl border p-3.5 sm:p-4 space-y-3.5"
      style={{
        backgroundColor: 'var(--vico-bg-surface)',
        borderColor: 'var(--vico-border)',
        color: 'var(--vico-text-primary)',
        boxShadow: 'var(--vico-shadow-sm)',
      }}
    >
      {headerBadgeEl &&
        createPortal(
          <>
            <span
              className="text-[11px] font-mono font-semibold px-2 py-0.5 rounded-md border"
              style={{
                backgroundColor: 'var(--vico-bg-muted)',
                borderColor: 'var(--vico-border)',
                color: 'var(--vico-text-secondary)',
              }}
            >
              BM.KTCN.04.02
            </span>
            {loadedReport ? (
              <span
                className="text-xs px-2.5 py-0.5 rounded-full font-medium inline-flex items-center gap-1.5"
                style={
                  isServerLocked
                    ? {
                        backgroundColor: 'var(--vico-bg-muted)',
                        color: 'var(--vico-text-muted)',
                      }
                    : readOnlyView || !canEditLoadedReport
                      ? {
                          backgroundColor: 'var(--vico-info-soft)',
                          color: 'var(--vico-info-text)',
                        }
                      : {
                          backgroundColor: 'var(--vico-success-soft)',
                          color: 'var(--vico-success-text)',
                        }
                }
              >
                {isServerLocked ? (
                  <Lock className="w-3 h-3" aria-hidden="true" />
                ) : readOnlyView || !canEditLoadedReport ? (
                  <Eye className="w-3 h-3" aria-hidden="true" />
                ) : (
                  <span
                    className="w-1.5 h-1.5 rounded-full"
                    style={{ backgroundColor: 'var(--vico-success)' }}
                  />
                )}
                {isServerLocked
                  ? 'Đã khóa sửa'
                  : readOnlyView || !canEditLoadedReport
                    ? 'Chỉ đọc'
                    : 'Đang mở sửa (<24h)'}
              </span>
            ) : (
              <span
                className="text-xs px-2.5 py-0.5 rounded-full font-medium inline-flex items-center gap-1.5"
                style={{
                  backgroundColor: 'var(--vico-warning-soft)',
                  color: 'var(--vico-warning-text)',
                }}
              >
                <span
                  className="w-1.5 h-1.5 rounded-full"
                  style={{ backgroundColor: 'var(--vico-warning)' }}
                />
                Bản nháp mới
              </span>
            )}
          </>,
          headerBadgeEl,
        )}

      {headerActionsEl &&
        createPortal(
          <>
            {loadedReport && (
              <button
                type="button"
                onClick={handleExportPng}
                title="Xuất ảnh 13 cột gửi Zalo"
                className="vico-btn-secondary min-h-[44px] md:min-h-0 md:h-9 flex items-center gap-1.5 text-[13px] font-medium px-3 rounded-lg"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Xuất ảnh Zalo</span>
              </button>
            )}

            {readOnlyView &&
            loadedReport &&
            !isServerLocked &&
            canEditLoadedReport &&
            onEnterEditMode ? (
              <button
                type="button"
                onClick={onEnterEditMode}
                className="vico-btn-primary min-h-[44px] md:min-h-0 md:h-9 flex items-center gap-1.5 text-[13px] font-semibold px-4 rounded-lg"
              >
                <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Sửa nội dung</span>
              </button>
            ) : (
              !isLocked && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleSave}
                  className="vico-btn-primary min-h-[44px] md:min-h-0 md:h-9 flex items-center gap-1.5 text-[13px] font-semibold px-4 rounded-lg"
                >
                  <Save className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>
                    {saving ? 'Đang lưu...' : loadedReport ? 'Cập nhật báo cáo' : 'Lưu báo cáo ca'}
                  </span>
                </button>
              )
            )}
          </>,
          headerActionsEl,
        )}

      <ReportContextNotice
        ready={contextGuard.ready}
        loadError={contextGuard.loadError}
        onRetry={contextGuard.reload}
      />

      {banner && (
        <div
          role={banner.type === 'err' ? 'alert' : 'status'}
          className="px-3 py-2.5 rounded-xl text-[13px] font-medium flex items-center justify-between gap-2 border"
          style={
            banner.type === 'ok'
              ? {
                  backgroundColor: 'var(--vico-success-soft)',
                  borderColor: 'var(--vico-success)',
                  color: 'var(--vico-success-text)',
                }
              : {
                  backgroundColor: 'var(--vico-danger-soft)',
                  borderColor: 'var(--vico-danger)',
                  color: 'var(--vico-danger-text)',
                }
          }
        >
          <span className="flex items-center gap-2 min-w-0">
            {banner.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
            )}
            <span className="break-words">
              {banner.text}
              {banner.type === 'err' && <ErrorHelpLink message={banner.text} />}
            </span>
          </span>
          <button
            type="button"
            tabIndex={-1}
            onClick={() => setBanner(null)}
            className="vico-hit text-xs underline font-semibold shrink-0"
          >
            Đóng
          </button>
        </div>
      )}

      {isServerLocked && loadedReport && (
        <div
          className="rounded-xl p-3 border flex flex-wrap items-center justify-between gap-2 text-[13px]"
          style={{
            backgroundColor: 'var(--vico-warning-soft)',
            borderColor: 'var(--vico-warning)',
            color: 'var(--vico-warning-text)',
          }}
        >
          <span className="flex items-center gap-1.5 font-medium">
            <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
            Báo cáo ngày {formatDateVn(loadedReport.report_date)} đã tự động khóa sau 24h kể từ lúc gửi.
          </span>
          {canUnlock && (
            <button
              type="button"
              onClick={() => setConfirmState({ kind: 'unlock' })}
              className="vico-btn-secondary h-8 flex items-center gap-1.5 text-xs px-3 rounded-lg font-semibold"
            >
              <Unlock className="w-3.5 h-3.5" aria-hidden="true" />
              Mở khóa thêm 24h
            </button>
          )}
        </div>
      )}

      {/* Thanh công cụ đầu bảng: tóm tắt + thao tác chuẩn 4-tier */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-0.5">
        <div className="flex items-center gap-2">
          <h2 className="text-[14px] font-bold" style={{ color: 'var(--vico-text-primary)' }}>
            Chi tiết mẻ đúc
          </h2>
          <span
            className="px-2 py-0.5 rounded-full border text-[11.5px] font-semibold tabular-nums"
            style={{
              backgroundColor: 'var(--vico-bg-muted)',
              borderColor: 'var(--vico-border)',
              color: 'var(--vico-text-secondary)',
            }}
          >
            {lines.length} dòng · {totalCastPcs} SP
          </span>
        </div>

        {!isLocked && (
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() =>
                setPourGroups((prev) => [...prev, createEmptyPourGroup(prev.length + 1)])
              }
              title="Thêm nhóm thùng rót chung cho các dòng sản phẩm dùng chung 1 nồi rót"
              className="vico-btn-secondary min-h-[44px] md:min-h-0 md:h-8 flex items-center gap-1.5 text-xs font-semibold px-2.5 rounded-lg"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Thêm thùng rót chung</span>
            </button>

            {shiftInfo && (
              <button
                type="button"
                onClick={() => setPlanImportOpen(true)}
                title="Import Kế hoạch đúc từ file Excel (hỗ trợ cả Alfaset & LFC)"
                className="vico-btn-secondary min-h-[44px] md:min-h-0 md:h-8 flex items-center gap-1.5 text-xs font-semibold px-2.5 rounded-lg"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Import KH đúc (Alfaset/LFC)</span>
              </button>
            )}

            {shiftInfo && (
              <button
                type="button"
                disabled={syncingLfc}
                onClick={handleSyncShiftLfc}
                title="Đồng bộ dữ liệu chân không & mẻ đúc từ ThingsBoard"
                className="vico-btn-secondary min-h-[44px] md:min-h-0 md:h-8 flex items-center gap-1.5 text-xs font-semibold px-2.5 rounded-lg"
              >
                <Flame className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{syncingLfc ? 'Đang lấy...' : 'Đồng bộ ThingsBoard'}</span>
              </button>
            )}

            {hasMoreMenuItems && (
              <div className="relative" ref={moreMenuRef}>
                <button
                  type="button"
                  onClick={() => setMoreMenuOpen((v) => !v)}
                  aria-expanded={moreMenuOpen}
                  className="vico-btn-secondary min-h-[44px] md:min-h-0 md:h-8 flex items-center gap-1 text-xs font-semibold px-2.5 rounded-lg"
                >
                  <span>Thao tác khác</span>
                  <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                </button>

                {moreMenuOpen && (
                  <div
                    role="menu"
                    className="absolute right-0 mt-1.5 w-60 max-w-[calc(100vw-2rem)] rounded-xl border p-2 z-40 space-y-1.5"
                    style={{
                      backgroundColor: 'var(--vico-bg-surface)',
                      borderColor: 'var(--vico-border)',
                      boxShadow: 'var(--vico-shadow-md)',
                    }}
                  >
                    {loadedReport && (
                      <button
                        type="button"
                        disabled={rematchingVac}
                        onClick={handleRematchVacuum}
                        className="w-full h-8 px-2.5 rounded-lg text-xs font-medium flex items-center gap-2 text-left transition hover:opacity-85"
                        style={{
                          backgroundColor: 'var(--vico-bg-elevated)',
                          color: 'var(--vico-text-primary)',
                        }}
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${rematchingVac ? 'animate-spin' : ''}`}
                          style={{ color: 'var(--vico-primary-text)' }}
                          aria-hidden="true"
                        />
                        <span>{rematchingVac ? 'Đang khớp...' : 'Khớp chân không 1 Hz'}</span>
                      </button>
                    )}

                    {loadedReport && (
                      <div className="pt-0.5">
                        <ShiftMoveControl
                          compact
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
                            const msg = `Đã chuyển phiếu sang ${res.shift_label}.`;
                            setBanner({ type: 'ok', text: msg });
                            toast.success(msg);
                            setMoreMenuOpen(false);
                          }}
                        />
                      </div>
                    )}

                    {canProposeProduct && onToggleProposeForm && (
                      <button
                        type="button"
                        onClick={() => {
                          onToggleProposeForm();
                          setMoreMenuOpen(false);
                        }}
                        className="w-full h-8 px-2.5 rounded-lg text-xs font-medium flex items-center gap-2 text-left transition hover:opacity-85"
                        style={{
                          backgroundColor: showProposeForm
                            ? 'var(--vico-primary-soft)'
                            : 'var(--vico-bg-elevated)',
                          color: showProposeForm
                            ? 'var(--vico-primary-text)'
                            : 'var(--vico-text-primary)',
                        }}
                      >
                        <PlusCircle
                          className="w-3.5 h-3.5 shrink-0"
                          style={{ color: 'var(--vico-primary-text)' }}
                          aria-hidden="true"
                        />
                        <span>Đề xuất SP mới</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Khối Thùng rót chung (hiện khi có pourGroups) */}
      {pourGroups.length > 0 && (
        <div
          className="rounded-xl border p-3 space-y-2.5"
          style={{
            backgroundColor: 'var(--vico-bg-elevated)',
            borderColor: 'var(--vico-border)',
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-bold" style={{ color: 'var(--vico-text-primary)' }}>
              Thùng rót chung ({pourGroups.length})
            </div>
            <span
              className="text-[11px] whitespace-normal break-words leading-snug"
              style={{ color: 'var(--vico-text-muted)' }}
            >
              Các dòng gắn cùng mã thùng sẽ tự động thừa hưởng thông số Áp / Nhiệt / Vận tốc rót
            </span>
          </div>

          <div className="space-y-2">
            {pourGroups.map((pg) => {
              const wt = numOrNull(pg.pour_weight_kg);
              const tm = numOrNull(pg.pour_time_s);
              const pgSpeed = wt && tm && tm > 0 ? (wt / tm).toFixed(1) : null;

              return (
                <div
                  key={pg.uid}
                  className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-9 gap-2 items-end rounded-lg border p-2.5"
                  style={{
                    backgroundColor: 'var(--vico-bg-surface)',
                    borderColor: 'var(--vico-border)',
                  }}
                >
                  <div>
                    <label
                      className="block text-[10.5px] font-semibold mb-1"
                      style={{ color: 'var(--vico-text-secondary)' }}
                    >
                      Mã thùng chung
                    </label>
                    <input
                      disabled={isLocked}
                      value={pg.group_code}
                      onChange={(e) => {
                        const oldCode = pg.group_code;
                        const nextCode = e.target.value;
                        updatePourGroupByUid(pg.uid, (prev) => ({
                          ...prev,
                          group_code: nextCode,
                        }));
                        setLines((prev) =>
                          prev.map((l) =>
                            l.pour_group_code === oldCode
                              ? { ...l, pour_group_code: nextCode }
                              : l,
                          ),
                        );
                      }}
                      className="min-h-[44px] md:min-h-0 md:h-8 w-full rounded-md border px-2 font-mono text-xs font-bold"
                      style={{
                        backgroundColor: 'var(--vico-bg-surface)',
                        borderColor: 'var(--vico-border-strong)',
                        color: 'var(--vico-text-primary)',
                      }}
                    />
                  </div>

                  <div>
                    <label
                      className="block text-[10.5px] font-semibold mb-1"
                      style={{ color: 'var(--vico-text-secondary)' }}
                    >
                      Áp Min
                    </label>
                    <input
                      disabled={isLocked}
                      placeholder="0.50"
                      value={pg.vacuum_actual_min_kgcm2}
                      onChange={(e) =>
                        updatePourGroupByUid(pg.uid, (prev) => ({
                          ...prev,
                          vacuum_actual_min_kgcm2: e.target.value,
                          vacuum_source: 'MANUAL',
                        }))
                      }
                      className="min-h-[44px] md:min-h-0 md:h-8 w-full rounded-md border px-2 font-mono text-xs tabular-nums"
                      style={{
                        backgroundColor: 'var(--vico-bg-surface)',
                        borderColor: 'var(--vico-border-strong)',
                        color: 'var(--vico-text-primary)',
                      }}
                    />
                  </div>

                  <div>
                    <label
                      className="block text-[10.5px] font-semibold mb-1"
                      style={{ color: 'var(--vico-text-secondary)' }}
                    >
                      Áp Max
                    </label>
                    <input
                      disabled={isLocked}
                      placeholder="0.58"
                      value={pg.vacuum_actual_max_kgcm2}
                      onChange={(e) =>
                        updatePourGroupByUid(pg.uid, (prev) => ({
                          ...prev,
                          vacuum_actual_max_kgcm2: e.target.value,
                          vacuum_source: 'MANUAL',
                        }))
                      }
                      className="min-h-[44px] md:min-h-0 md:h-8 w-full rounded-md border px-2 font-mono text-xs tabular-nums"
                      style={{
                        backgroundColor: 'var(--vico-bg-surface)',
                        borderColor: 'var(--vico-border-strong)',
                        color: 'var(--vico-text-primary)',
                      }}
                    />
                  </div>

                  <div>
                    <label
                      className="block text-[10.5px] font-semibold mb-1"
                      style={{ color: 'var(--vico-text-secondary)' }}
                    >
                      Nhiệt (°C)
                    </label>
                    <input
                      disabled={isLocked}
                      placeholder="1590"
                      value={pg.pour_temp_c}
                      onChange={(e) =>
                        updatePourGroupByUid(pg.uid, (prev) => ({
                          ...prev,
                          pour_temp_c: e.target.value,
                        }))
                      }
                      className="min-h-[44px] md:min-h-0 md:h-8 w-full rounded-md border px-2 font-mono text-xs tabular-nums"
                      style={{
                        backgroundColor: 'var(--vico-bg-surface)',
                        borderColor: 'var(--vico-border-strong)',
                        color: 'var(--vico-text-primary)',
                      }}
                    />
                  </div>

                  <div>
                    <label
                      className="block text-[10.5px] font-semibold mb-1"
                      style={{ color: 'var(--vico-text-secondary)' }}
                    >
                      KL (kg)
                    </label>
                    <input
                      disabled={isLocked}
                      placeholder="480"
                      value={pg.pour_weight_kg}
                      onChange={(e) =>
                        updatePourGroupByUid(pg.uid, (prev) => ({
                          ...prev,
                          pour_weight_kg: e.target.value,
                        }))
                      }
                      className="min-h-[44px] md:min-h-0 md:h-8 w-full rounded-md border px-2 font-mono text-xs tabular-nums"
                      style={{
                        backgroundColor: 'var(--vico-bg-surface)',
                        borderColor: 'var(--vico-border-strong)',
                        color: 'var(--vico-text-primary)',
                      }}
                    />
                  </div>

                  <div>
                    <label
                      className="block text-[10.5px] font-semibold mb-1"
                      style={{ color: 'var(--vico-text-secondary)' }}
                    >
                      TG (s)
                    </label>
                    <input
                      disabled={isLocked}
                      placeholder="16"
                      value={pg.pour_time_s}
                      onChange={(e) =>
                        updatePourGroupByUid(pg.uid, (prev) => ({
                          ...prev,
                          pour_time_s: e.target.value,
                        }))
                      }
                      className="min-h-[44px] md:min-h-0 md:h-8 w-full rounded-md border px-2 font-mono text-xs tabular-nums"
                      style={{
                        backgroundColor: 'var(--vico-bg-surface)',
                        borderColor: 'var(--vico-border-strong)',
                        color: 'var(--vico-text-primary)',
                      }}
                    />
                  </div>

                  <div>
                    <label
                      className="block text-[10.5px] font-semibold mb-1"
                      style={{ color: 'var(--vico-text-secondary)' }}
                    >
                      Giờ rót
                    </label>
                    <input
                      disabled={isLocked}
                      placeholder="HH:MM:SS"
                      value={pg.pour_start_at}
                      onChange={(e) =>
                        updatePourGroupByUid(pg.uid, (prev) => ({
                          ...prev,
                          pour_start_at: e.target.value,
                        }))
                      }
                      className="min-h-[44px] md:min-h-0 md:h-8 w-full rounded-md border px-2 font-mono text-xs tabular-nums"
                      style={{
                        backgroundColor: 'var(--vico-bg-surface)',
                        borderColor: 'var(--vico-border-strong)',
                        color: 'var(--vico-text-primary)',
                      }}
                    />
                  </div>

                  <div className="flex flex-col justify-center min-h-[44px] md:min-h-0 md:h-8">
                    <span
                      className="text-[10px] font-semibold"
                      style={{ color: 'var(--vico-text-muted)' }}
                    >
                      Vận tốc
                    </span>
                    <span
                      className="font-mono text-xs font-bold tabular-nums"
                      style={{ color: 'var(--vico-primary-text)' }}
                    >
                      {pgSpeed ? `${pgSpeed} kg/s` : '— kg/s'}
                    </span>
                  </div>

                  <div className="flex justify-end">
                    {!isLocked && (
                      <button
                        type="button"
                        tabIndex={-1}
                        onClick={() => handleRequestDeletePourGroup(pg)}
                        title="Xóa thùng rót chung"
                        aria-label={`Xóa thùng ${pg.group_code}`}
                        className="min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:h-8 md:w-8 inline-flex items-center justify-center rounded-md border transition hover:opacity-80"
                        style={{
                          backgroundColor: 'var(--vico-bg-surface)',
                          borderColor: 'var(--vico-border)',
                          color: 'var(--vico-danger-text)',
                        }}
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Bảng 2 tầng siêu gọn (~56px/dòng, 0px cuộn ngang 1366x768) + Tab/Numpad + Arrow nav */}
      {!isMobile ? (
      <div
        ref={tableContainerRef}
        onKeyDown={handleTableKeyDown}
        className="overflow-x-auto border rounded-xl"
        style={{ borderColor: 'var(--vico-border)' }}
      >
        <table className="w-full min-w-[700px] table-fixed text-xs border-collapse">
          <thead>
            <tr
              className="border-b text-[11.5px] font-semibold"
              style={{
                backgroundColor: 'var(--vico-bg-elevated)',
                borderColor: 'var(--vico-border)',
                color: 'var(--vico-text-secondary)',
              }}
            >
              <th className="py-2 px-1.5 text-center w-[32px]">TT</th>
              <th className="py-2 px-2 text-left w-[24%]">Sản phẩm · Mã mẻ · Thùng</th>
              <th className="py-2 px-1.5 text-center w-[78px]">SL đúc</th>
              <th className="py-2 px-2 text-left w-[15%]">Áp suất (kg/cm²)</th>
              <th className="py-2 px-2 text-left w-[10%]">Nhiệt (°C)</th>
              <th className="py-2 px-2 text-left w-[22%]">Vận tốc · Giờ/Bơm</th>
              <th className="py-2 px-2 text-left w-[15%]">Ghi chú</th>
              <th className="py-2 px-1.5 text-center w-[68px]">Thao tác</th>
            </tr>
          </thead>
          <tbody className="divide-y" style={{ borderColor: 'var(--vico-border)' }}>
            {lines.map((ln, idx) => {
              const eff = computeEffectiveLinePreview(ln);
              const totalPcs = evalCastClusterPreview(ln.cast_qty_text);
              const usingGroup = Boolean(ln.pour_group_code.trim() && !ln.lfc_flask_id);
              const vacListId = `bm0402-req-vac-${ln.uid}`;
              const tempListId = `bm0402-req-temp-${ln.uid}`;
              const speedListId = `bm0402-req-speed-${ln.uid}`;

              const dangerInputBoxStyle: React.CSSProperties = {
                backgroundColor: 'var(--vico-danger-bg, var(--vico-danger-soft))',
                border: '2px solid var(--vico-danger-solid, var(--vico-danger))',
                color: 'var(--vico-text-primary)',
              };
              const normalInputBoxStyle: React.CSSProperties = {
                backgroundColor: 'var(--vico-bg-surface)',
                border: '1px solid var(--vico-border-strong)',
                color: 'var(--vico-text-primary)',
              };

              return (
                <tr
                  key={ln.uid}
                  className="align-top transition-colors"
                  style={{
                    backgroundColor: 'var(--vico-bg-surface)',
                    borderColor: 'var(--vico-border)',
                  }}
                >
                  {/* TT */}
                  <td
                    className="py-1.5 px-1.5 text-center font-semibold tabular-nums pt-2.5"
                    style={{ color: 'var(--vico-text-muted)' }}
                  >
                    {idx + 1}
                  </td>

                  {/* Cột 2: Sản phẩm (select.nth(0)), Mã mẻ, Thùng rót chung (select.nth(1)) */}
                  <td className="py-1.5 px-2 space-y-1">
                    <div data-nav-row={idx} data-nav-col="product">
                      <select
                        aria-label={`Sản phẩm dòng ${idx + 1}`}
                        disabled={isLocked}
                        value={ln.product_id}
                        onChange={(e) =>
                          updateLineByUid(ln.uid, (prev) => ({
                            ...prev,
                            product_id: Number(e.target.value),
                            req_vacuum_text: '',
                            req_temp_text: '',
                            req_speed_text: '',
                          }))
                        }
                        className="h-[30px] w-full rounded-md border px-1.5 text-xs font-semibold leading-snug focus:outline-none"
                        style={normalInputBoxStyle}
                      >
                        {activeProducts.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.code} — {p.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="flex items-center gap-1">
                      <div className="flex-1 min-w-0" data-nav-row={idx} data-nav-col="heat_code">
                        <input
                          disabled={isLocked}
                          placeholder="Mã mẻ (VD: ME-1024-A)"
                          value={ln.heat_code}
                          onChange={(e) =>
                            updateLineByUid(ln.uid, (prev) => ({
                              ...prev,
                              heat_code: e.target.value,
                            }))
                          }
                          className="h-[24px] w-full rounded border px-1.5 font-mono text-[11px] focus:outline-none"
                          style={normalInputBoxStyle}
                        />
                      </div>
                      <div className="w-[92px] shrink-0" data-nav-row={idx} data-nav-col="pour_group">
                        <select
                          aria-label="Thùng rót chung"
                          disabled={isLocked}
                          value={ln.pour_group_code}
                          onChange={(e) =>
                            updateLineByUid(ln.uid, (prev) => ({
                              ...prev,
                              pour_group_code: e.target.value,
                            }))
                          }
                          className="h-[24px] w-full rounded border px-1 font-mono text-[11px] focus:outline-none"
                          style={normalInputBoxStyle}
                        >
                          <option value="">Riêng lẻ</option>
                          {pourGroups
                            .filter((pg) => pg.group_code.trim())
                            .map((pg) => (
                              <option key={pg.uid} value={pg.group_code}>
                                {pg.group_code}
                              </option>
                            ))}
                        </select>
                      </div>
                    </div>

                    {(eff.prod || ln.plan_hint) && (
                      <div
                        className="flex flex-wrap items-center gap-1.5 text-[10.5px] whitespace-normal break-words leading-snug"
                        style={{ color: 'var(--vico-text-muted)' }}
                      >
                        {eff.prod && (
                          <span className="whitespace-normal break-words leading-snug">
                            {eff.prod.customer?.code || '—'} · {eff.prod.steel_grade}
                          </span>
                        )}
                        {ln.plan_hint && (
                          <span
                            className="px-1 py-0 rounded font-mono text-[10px] font-semibold shrink-0"
                            style={{
                              backgroundColor: 'var(--vico-primary-soft)',
                              color: 'var(--vico-primary-text)',
                            }}
                          >
                            {ln.plan_hint}
                          </span>
                        )}
                      </div>
                    )}
                  </td>

                  {/* Cột 3: SL đúc */}
                  <td className="py-1.5 px-1.5 space-y-1">
                    <div data-nav-row={idx} data-nav-col="cast_qty">
                      <input
                        disabled={isLocked}
                        value={ln.cast_qty_text}
                        placeholder="VD: 22x4"
                        onChange={(e) =>
                          updateLineByUid(ln.uid, (prev) => ({
                            ...prev,
                            cast_qty_text: e.target.value,
                          }))
                        }
                        className="h-[30px] w-full rounded-md border px-1 font-mono text-xs font-semibold text-center tabular-nums focus:outline-none"
                        style={normalInputBoxStyle}
                      />
                    </div>
                    <div
                      className="text-center text-[11px] font-semibold tabular-nums leading-tight"
                      style={{ color: 'var(--vico-text-secondary)' }}
                    >
                      = {totalPcs ?? '?'} SP
                    </div>
                  </td>

                  {/* Cột 4: Áp suất */}
                  <td className="py-1.5 px-2 space-y-1">
                    {!usingGroup ? (
                      <div className="flex gap-1">
                        <div className="w-1/2" data-nav-row={idx} data-nav-col="vac_min">
                          <input
                            disabled={isLocked}
                            placeholder="Min"
                            value={ln.vacuum_actual_min_kgcm2}
                            onChange={(e) =>
                              updateLineByUid(ln.uid, (prev) => ({
                                ...prev,
                                vacuum_actual_min_kgcm2: e.target.value,
                                vacuum_source: 'MANUAL',
                              }))
                            }
                            className="h-[30px] w-full rounded-md px-1.5 font-mono text-xs tabular-nums focus:outline-none"
                            style={eff.vacBad ? dangerInputBoxStyle : normalInputBoxStyle}
                          />
                        </div>
                        <div className="w-1/2" data-nav-row={idx} data-nav-col="vac_max">
                          <input
                            disabled={isLocked}
                            placeholder="Max"
                            value={ln.vacuum_actual_max_kgcm2}
                            onChange={(e) =>
                              updateLineByUid(ln.uid, (prev) => ({
                                ...prev,
                                vacuum_actual_max_kgcm2: e.target.value,
                                vacuum_source: 'MANUAL',
                              }))
                            }
                            className="h-[30px] w-full rounded-md px-1.5 font-mono text-xs tabular-nums focus:outline-none"
                            style={eff.vacBad ? dangerInputBoxStyle : normalInputBoxStyle}
                          />
                        </div>
                      </div>
                    ) : (
                      <div
                        className="min-h-[30px] py-1 px-2 rounded-md border flex items-center text-[11px] font-medium whitespace-normal break-words leading-snug"
                        style={
                          eff.vacBad
                            ? dangerInputBoxStyle
                            : {
                                backgroundColor: 'var(--vico-bg-elevated)',
                                borderColor: 'var(--vico-border)',
                                color: 'var(--vico-text-secondary)',
                              }
                        }
                      >
                        Theo {ln.pour_group_code}
                      </div>
                    )}
                    <div
                      className="text-[10.5px] font-mono leading-snug flex items-start gap-1 whitespace-normal break-words tabular-nums"
                      style={{
                        color: eff.vacBad
                          ? 'var(--vico-danger-text)'
                          : 'var(--vico-text-muted)',
                      }}
                      title={`YC: ${eff.vacReq.text || '—'} · TT: ${fmtNegVac(eff.vmin, eff.vmax, { withUnit: true })}`}
                    >
                      {eff.vacBad && (
                        <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5" aria-hidden="true" />
                      )}
                      <span className="whitespace-normal break-words leading-snug inline-flex flex-wrap items-center gap-1">
                        <span>
                          YC:{eff.vacReq.text || '—'} · TT:{fmtNegVac(eff.vmin, eff.vmax)}
                        </span>
                        {renderVacuumSourceBadge(eff.vacSource)}
                      </span>
                    </div>
                  </td>

                  {/* Cột 5: Nhiệt độ */}
                  <td className="py-1.5 px-2 space-y-1">
                    {!usingGroup ? (
                      <div
                        data-nav-row={idx}
                        data-nav-col="pour_temp"
                        className="flex items-center h-[30px] rounded-md overflow-hidden"
                        style={eff.tempBad ? dangerInputBoxStyle : normalInputBoxStyle}
                      >
                        <input
                          disabled={isLocked}
                          placeholder="Nhiệt"
                          value={ln.pour_temp_actual_c}
                          onChange={(e) =>
                            updateLineByUid(ln.uid, (prev) => ({
                              ...prev,
                              pour_temp_actual_c: e.target.value,
                            }))
                          }
                          className="h-full w-full min-w-0 bg-transparent px-1.5 font-mono text-xs tabular-nums focus:outline-none"
                          style={{ color: 'var(--vico-text-primary)' }}
                        />
                        <span
                          className="pr-1 text-[10px] shrink-0"
                          style={{ color: 'var(--vico-text-muted)' }}
                        >
                          °C
                        </span>
                      </div>
                    ) : (
                      <div
                        className="h-[30px] px-2 rounded-md border flex items-center font-mono text-[11px] tabular-nums"
                        style={
                          eff.tempBad
                            ? dangerInputBoxStyle
                            : {
                                backgroundColor: 'var(--vico-bg-elevated)',
                                borderColor: 'var(--vico-border)',
                                color: 'var(--vico-text-secondary)',
                              }
                        }
                      >
                        {eff.temp ?? '—'} °C
                      </div>
                    )}
                    <div
                      className="text-[10.5px] font-mono leading-snug flex items-start gap-1 whitespace-normal break-words tabular-nums"
                      style={{
                        color: eff.tempBad
                          ? 'var(--vico-danger-text)'
                          : 'var(--vico-text-muted)',
                      }}
                      title={`YC: ${eff.tempReq.text || '—'} · TT: ${eff.temp ?? '—'}°C`}
                    >
                      {eff.tempBad && (
                        <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5" aria-hidden="true" />
                      )}
                      <span className="whitespace-normal break-words leading-snug">
                        YC:{eff.tempReq.text || '—'} · TT:{eff.temp ?? '—'}
                      </span>
                    </div>
                  </td>

                  {/* Cột 6: Vận tốc · Giờ/Bơm */}
                  <td className="py-1.5 px-2 space-y-1">
                    {!usingGroup ? (
                      <div className="space-y-1">
                        <div className="flex gap-1">
                          <div
                            data-nav-row={idx}
                            data-nav-col="pour_weight"
                            className="flex items-center h-[30px] w-1/2 rounded-md overflow-hidden"
                            style={eff.spdBad ? dangerInputBoxStyle : normalInputBoxStyle}
                          >
                            <input
                              disabled={isLocked}
                              placeholder="KL"
                              title="Khối lượng nước thép (kg)"
                              value={ln.pour_weight_kg}
                              onChange={(e) =>
                                updateLineByUid(ln.uid, (prev) => ({
                                  ...prev,
                                  pour_weight_kg: e.target.value,
                                }))
                              }
                              className="h-full w-full min-w-0 bg-transparent px-1 font-mono text-xs tabular-nums focus:outline-none"
                              style={{ color: 'var(--vico-text-primary)' }}
                            />
                            <span
                              className="pr-1 text-[10px] shrink-0"
                              style={{ color: 'var(--vico-text-muted)' }}
                            >
                              kg
                            </span>
                          </div>
                          <div
                            data-nav-row={idx}
                            data-nav-col="pour_time"
                            className="flex items-center h-[30px] w-1/2 rounded-md overflow-hidden"
                            style={eff.spdBad ? dangerInputBoxStyle : normalInputBoxStyle}
                          >
                            <input
                              disabled={isLocked}
                              placeholder="TG"
                              title="Thời gian rót (giây)"
                              value={ln.pour_time_s}
                              onChange={(e) =>
                                updateLineByUid(ln.uid, (prev) => ({
                                  ...prev,
                                  pour_time_s: e.target.value,
                                }))
                              }
                              className="h-full w-full min-w-0 bg-transparent px-1 font-mono text-xs tabular-nums focus:outline-none"
                              style={{ color: 'var(--vico-text-primary)' }}
                            />
                            <span
                              className="pr-1 text-[10px] shrink-0"
                              style={{ color: 'var(--vico-text-muted)' }}
                            >
                              s
                            </span>
                          </div>
                        </div>

                        <div className="flex gap-1">
                          <div className="flex-1 min-w-0" data-nav-row={idx} data-nav-col="pour_start">
                            <input
                              disabled={isLocked}
                              placeholder="HH:MM:SS"
                              title="Nhập Giờ rót (VD: 22:15:10) để đồng bộ ThingsBoard"
                              value={ln.pour_start_at}
                              onChange={(e) =>
                                updateLineByUid(ln.uid, (prev) => ({
                                  ...prev,
                                  pour_start_at: e.target.value,
                                }))
                              }
                              className="h-[24px] w-full rounded border px-1.5 font-mono text-[11px] tabular-nums focus:outline-none"
                              style={normalInputBoxStyle}
                            />
                          </div>
                          <div className="w-[66px] shrink-0" data-nav-row={idx} data-nav-col="pump">
                            <select
                              aria-label="Bơm hút chân không"
                              disabled={isLocked}
                              value={ln.pump_code ?? ''}
                              onChange={(e) =>
                                updateLineByUid(ln.uid, (prev) => ({
                                  ...prev,
                                  pump_code: e.target.value ? Number(e.target.value) : null,
                                }))
                              }
                              title="Chọn Bơm 1 hoặc Bơm 2 để đồng bộ áp suất ThingsBoard"
                              className="h-[24px] w-full rounded border px-1 font-mono text-[11px]"
                              style={normalInputBoxStyle}
                            >
                              <option value="">— Bơm —</option>
                              <option value="1">Bơm 1</option>
                              <option value="2">Bơm 2</option>
                            </select>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div
                        className="h-[30px] px-2 rounded-md border flex items-center font-mono text-[11px] tabular-nums"
                        style={
                          eff.spdBad
                            ? dangerInputBoxStyle
                            : {
                                backgroundColor: 'var(--vico-bg-elevated)',
                                borderColor: 'var(--vico-border)',
                                color: 'var(--vico-text-secondary)',
                              }
                        }
                      >
                        {eff.spd ?? '—'} kg/s {eff.tm ? `(${eff.tm}s)` : ''}
                      </div>
                    )}

                    <div
                      className="text-[10.5px] font-mono leading-snug flex items-start gap-1 whitespace-normal break-words tabular-nums"
                      style={{
                        color: eff.spdBad
                          ? 'var(--vico-danger-text)'
                          : 'var(--vico-text-muted)',
                      }}
                      title={`YC: ${eff.speedReq.text || '—'} · TT: ${eff.spd ?? '—'} kg/s`}
                    >
                      {eff.spdBad && (
                        <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5" aria-hidden="true" />
                      )}
                      <span className="whitespace-normal break-words leading-snug">
                        YC:{eff.speedReq.text || '—'} · TT:{eff.spd ?? '—'} kg/s
                      </span>
                    </div>
                  </td>

                  {/* Cột 7: Ghi chú */}
                  <td className="py-1.5 px-2 space-y-1">
                    <div data-nav-row={idx} data-nav-col="anomaly_note">
                      <input
                        type="text"
                        disabled={isLocked}
                        placeholder="Sụt áp, bục cát..."
                        value={ln.anomaly_note}
                        onChange={(e) =>
                          updateLineByUid(ln.uid, (prev) => ({
                            ...prev,
                            anomaly_note: e.target.value,
                          }))
                        }
                        className="h-[30px] w-full rounded-md border px-2 text-xs focus:outline-none"
                        style={normalInputBoxStyle}
                      />
                    </div>
                    {ln.flask_no && (
                      <div
                        className="text-[10.5px] font-mono whitespace-normal break-words leading-snug"
                        style={{ color: 'var(--vico-primary-text)' }}
                      >
                        Thùng #{ln.flask_no}
                        {ln.pump_code ? ` · Bơm ${ln.pump_code}` : ''}
                      </div>
                    )}
                  </td>

                  {/* Cột 8: Thao tác phụ (tabIndex={-1}) + Menu ⋯ chỉnh YC riêng & Xóa */}
                  <td className="py-1.5 px-1.5 text-center pt-2 relative" data-bm0402-row-menu>
                    <div className="inline-flex items-center justify-center gap-1">
                      {ln.vacuum_batch_id && (
                        <button
                          type="button"
                          tabIndex={-1}
                          title="Xem biểu đồ chân không 1 Hz"
                          aria-label="Biểu đồ 1 Hz"
                          onClick={() =>
                            setChartTarget({
                              batchId: ln.vacuum_batch_id!,
                              startAt: ln.vacuum_window_start_at,
                              endAt: ln.vacuum_window_end_at,
                              specMin: eff.prod?.vacuum_min_kgcm2 ?? null,
                              specMax: eff.prod?.vacuum_max_kgcm2 ?? null,
                              title: `${eff.prod?.code || ''} — ${eff.prod?.name || ''} (Thùng #${ln.flask_no ?? '?'})`,
                            })
                          }
                          className="h-7 w-7 rounded-md border inline-flex items-center justify-center transition hover:opacity-80"
                          style={{
                            backgroundColor: 'var(--vico-primary-soft)',
                            borderColor: 'var(--vico-border)',
                            color: 'var(--vico-primary-text)',
                          }}
                        >
                          <Activity className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      )}

                      {ln.id && !isLocked && (
                        <label
                          title={`Đính ảnh (${ln.existing_photo_count || 0})`}
                          className="h-7 px-1.5 rounded-md border inline-flex items-center gap-0.5 text-[10.5px] font-semibold cursor-pointer tabular-nums transition hover:opacity-80"
                          style={{
                            backgroundColor: 'var(--vico-bg-surface)',
                            borderColor: 'var(--vico-border)',
                            color: 'var(--vico-text-secondary)',
                          }}
                        >
                          <Camera
                            className="w-3 h-3"
                            style={{ color: 'var(--vico-primary-text)' }}
                            aria-hidden="true"
                          />
                          <span>{ln.existing_photo_count || 0}</span>
                          <input
                            type="file"
                            tabIndex={-1}
                            multiple
                            accept="image/*"
                            className="hidden"
                            onChange={(e) => handleUploadLinePhotos(ln.id!, e.target.files)}
                          />
                        </label>
                      )}

                      <button
                        type="button"
                        tabIndex={-1}
                        aria-label={`Tùy chọn dòng ${idx + 1}`}
                        onClick={() =>
                          setOpenRowMenuUid((cur) => (cur === ln.uid ? null : ln.uid))
                        }
                        className="h-7 w-7 rounded-md border inline-flex items-center justify-center transition hover:opacity-80"
                        style={{
                          backgroundColor: 'var(--vico-bg-surface)',
                          borderColor: 'var(--vico-border)',
                          color: 'var(--vico-text-secondary)',
                        }}
                      >
                        <MoreHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>

                    {openRowMenuUid === ln.uid && (
                      <div
                        role="dialog"
                        aria-label={`Chỉnh YC & thao tác dòng ${idx + 1}`}
                        className="absolute right-2 top-10 w-64 rounded-xl border p-3 z-40 text-left space-y-2.5"
                        style={{
                          backgroundColor: 'var(--vico-bg-surface)',
                          borderColor: 'var(--vico-border)',
                          color: 'var(--vico-text-primary)',
                          boxShadow: 'var(--vico-shadow-md)',
                        }}
                      >
                        <div className="text-[11px] font-bold flex items-start justify-between gap-2">
                          <span className="min-w-0">Yêu cầu công nghệ dòng #{idx + 1}</span>
                          <button
                            type="button"
                            tabIndex={-1}
                            onClick={() => setOpenRowMenuUid(null)}
                            title="Đóng"
                            aria-label="Đóng"
                            className="p-1 rounded-md hover:bg-slate-100 inline-flex items-center justify-center shrink-0"
                            style={{ color: 'var(--vico-text-muted)' }}
                          >
                            <X className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </div>

                        <div className="space-y-1.5 text-xs">
                          <div>
                            <label
                              className="block text-[10.5px] font-semibold mb-0.5"
                              style={{ color: 'var(--vico-text-secondary)' }}
                            >
                              YC Chân không (kg/cm²)
                            </label>
                            <input
                              disabled={isLocked}
                              list={vacListId}
                              value={ln.req_vacuum_text}
                              placeholder={
                                eff.prod
                                  ? fmtReq(eff.prod.vacuum_min_kgcm2, eff.prod.vacuum_max_kgcm2) ||
                                    'VD: >0,55'
                                  : 'VD: >0,55'
                              }
                              onChange={(e) =>
                                updateLineByUid(ln.uid, (prev) => ({
                                  ...prev,
                                  req_vacuum_text: e.target.value,
                                }))
                              }
                              className="h-7 w-full rounded-md border px-2 font-mono text-[11px]"
                              style={normalInputBoxStyle}
                            />
                            <datalist id={vacListId}>
                              {reqSuggestions('vac', eff.prod, activeProducts).map((o) => (
                                <option key={o.value} value={o.value} label={o.label} />
                              ))}
                            </datalist>
                          </div>

                          <div>
                            <label
                              className="block text-[10.5px] font-semibold mb-0.5"
                              style={{ color: 'var(--vico-text-secondary)' }}
                            >
                              YC Nhiệt độ rót (°C)
                            </label>
                            <input
                              disabled={isLocked}
                              list={tempListId}
                              value={ln.req_temp_text}
                              placeholder={
                                eff.prod
                                  ? fmtReq(eff.prod.pour_temp_min_c, eff.prod.pour_temp_max_c) ||
                                    'VD: 1580 - 1610'
                                  : 'VD: 1580 - 1610'
                              }
                              onChange={(e) =>
                                updateLineByUid(ln.uid, (prev) => ({
                                  ...prev,
                                  req_temp_text: e.target.value,
                                }))
                              }
                              className="h-7 w-full rounded-md border px-2 font-mono text-[11px]"
                              style={normalInputBoxStyle}
                            />
                            <datalist id={tempListId}>
                              {reqSuggestions('temp', eff.prod, activeProducts).map((o) => (
                                <option key={o.value} value={o.value} label={o.label} />
                              ))}
                            </datalist>
                          </div>

                          <div>
                            <label
                              className="block text-[10.5px] font-semibold mb-0.5"
                              style={{ color: 'var(--vico-text-secondary)' }}
                            >
                              YC Vận tốc rót (kg/s)
                            </label>
                            <input
                              disabled={isLocked}
                              list={speedListId}
                              value={ln.req_speed_text}
                              placeholder={
                                eff.prod
                                  ? fmtReq(eff.prod.pour_speed_min_kgs, eff.prod.pour_speed_max_kgs) ||
                                    'VD: Max'
                                  : 'VD: Max'
                              }
                              onChange={(e) =>
                                updateLineByUid(ln.uid, (prev) => ({
                                  ...prev,
                                  req_speed_text: e.target.value,
                                }))
                              }
                              className="h-7 w-full rounded-md border px-2 font-mono text-[11px]"
                              style={normalInputBoxStyle}
                            />
                            <datalist id={speedListId}>
                              {reqSuggestions('speed', eff.prod, activeProducts).map((o) => (
                                <option key={o.value} value={o.value} label={o.label} />
                              ))}
                            </datalist>
                          </div>
                        </div>

                        {!isLocked && lines.length > 1 && (
                          <div
                            className="pt-2 border-t flex justify-end"
                            style={{ borderColor: 'var(--vico-border)' }}
                          >
                            <button
                              type="button"
                              tabIndex={-1}
                              onClick={() => handleRequestDeleteLine(ln, idx + 1)}
                              className="vico-btn-destructive h-7 px-2.5 rounded-md text-[11px] font-semibold inline-flex items-center gap-1"
                            >
                              <Trash2 className="w-3 h-3" aria-hidden="true" />
                              Xóa dòng #{idx + 1}
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      ) : (
        <div className="space-y-3">
          {lines.map((ln, idx) => {
            const eff = computeEffectiveLinePreview(ln);
            const totalPcs = evalCastClusterPreview(ln.cast_qty_text);
            const usingGroup = Boolean(ln.pour_group_code.trim() && !ln.lfc_flask_id);
            const vacListId = `bm0402-mob-req-vac-${ln.uid}`;
            const tempListId = `bm0402-mob-req-temp-${ln.uid}`;
            const speedListId = `bm0402-mob-req-speed-${ln.uid}`;

            const dangerInputBoxStyle: React.CSSProperties = {
              backgroundColor: 'var(--vico-danger-bg, var(--vico-danger-soft))',
              border: '2px solid var(--vico-danger-solid, var(--vico-danger))',
              color: 'var(--vico-text-primary)',
            };
            const normalInputBoxStyle: React.CSSProperties = {
              backgroundColor: 'var(--vico-bg-surface)',
              border: '1px solid var(--vico-border-strong)',
              color: 'var(--vico-text-primary)',
            };

            return (
              <div
                key={ln.uid}
                className="rounded-xl border p-3 space-y-3 text-xs"
                style={{
                  backgroundColor: 'var(--vico-bg-surface)',
                  borderColor: 'var(--vico-border)',
                  boxShadow: 'var(--vico-shadow-sm)',
                }}
              >
                {/* Header card: #TT + Product select + Action buttons */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="text-xs font-bold tabular-nums"
                      style={{ color: 'var(--vico-primary-text)' }}
                    >
                      Dòng #{idx + 1}
                    </span>

                    <div className="flex flex-wrap items-center gap-1.5" data-bm0402-row-menu>
                      {ln.vacuum_batch_id && (
                        <button
                          type="button"
                          onClick={() =>
                            setChartTarget({
                              batchId: ln.vacuum_batch_id!,
                              startAt: ln.vacuum_window_start_at,
                              endAt: ln.vacuum_window_end_at,
                              specMin: eff.prod?.vacuum_min_kgcm2 ?? null,
                              specMax: eff.prod?.vacuum_max_kgcm2 ?? null,
                              title: `${eff.prod?.code || ''} — ${eff.prod?.name || ''} (Thùng #${ln.flask_no ?? '?'})`,
                            })
                          }
                          aria-label="Biểu đồ 1 Hz"
                          className="min-h-[44px] px-2.5 rounded-lg border inline-flex items-center gap-1 text-xs font-semibold"
                          style={{
                            backgroundColor: 'var(--vico-primary-soft)',
                            borderColor: 'var(--vico-border)',
                            color: 'var(--vico-primary-text)',
                          }}
                        >
                          <Activity className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Biểu đồ 1 Hz</span>
                        </button>
                      )}

                      {ln.id && !isLocked && (
                        <label
                          className="min-h-[44px] px-2.5 rounded-lg border inline-flex items-center gap-1 text-xs font-semibold cursor-pointer tabular-nums"
                          style={{
                            backgroundColor: 'var(--vico-bg-surface)',
                            borderColor: 'var(--vico-border)',
                            color: 'var(--vico-text-secondary)',
                          }}
                        >
                          <Camera
                            className="w-3.5 h-3.5"
                            style={{ color: 'var(--vico-primary-text)' }}
                            aria-hidden="true"
                          />
                          <span>{ln.existing_photo_count || 0}</span>
                          <input
                            type="file"
                            multiple
                            accept="image/*"
                            className="hidden"
                            onChange={(e) => handleUploadLinePhotos(ln.id!, e.target.files)}
                          />
                        </label>
                      )}

                      <button
                        type="button"
                        aria-label={`Tùy chọn dòng ${idx + 1}`}
                        onClick={() =>
                          setOpenRowMenuUid((cur) => (cur === ln.uid ? null : ln.uid))
                        }
                        className="min-h-[44px] min-w-[44px] rounded-lg border inline-flex items-center justify-center"
                        style={{
                          backgroundColor: 'var(--vico-bg-surface)',
                          borderColor: 'var(--vico-border)',
                          color: 'var(--vico-text-secondary)',
                        }}
                      >
                        <MoreHorizontal className="w-4 h-4" aria-hidden="true" />
                      </button>

                      {!isLocked && lines.length > 1 && (
                        <button
                          type="button"
                          aria-label={`Xóa dòng #${idx + 1}`}
                          onClick={() => handleRequestDeleteLine(ln, idx + 1)}
                          className="vico-btn-destructive min-h-[44px] px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Xóa</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {openRowMenuUid === ln.uid && (
                    <div
                      role="dialog"
                      aria-label={`Chỉnh YC & thao tác dòng ${idx + 1}`}
                      className="rounded-xl border p-3 space-y-2.5 text-left"
                      style={{
                        backgroundColor: 'var(--vico-bg-elevated)',
                        borderColor: 'var(--vico-border)',
                        color: 'var(--vico-text-primary)',
                      }}
                    >
                      <div className="text-xs font-bold flex items-start justify-between gap-2">
                        <span className="min-w-0">Yêu cầu công nghệ dòng #{idx + 1}</span>
                        <button
                          type="button"
                          onClick={() => setOpenRowMenuUid(null)}
                          title="Đóng"
                          aria-label="Đóng"
                          className="min-w-[36px] min-h-[36px] rounded-lg hover:bg-slate-100 inline-flex items-center justify-center shrink-0"
                          style={{ color: 'var(--vico-text-muted)' }}
                        >
                          <X className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                      <div className="space-y-2">
                        <div>
                          <label
                            className="block text-[11px] font-semibold mb-1"
                            style={{ color: 'var(--vico-text-secondary)' }}
                          >
                            YC Chân không (kg/cm²)
                          </label>
                          <input
                            disabled={isLocked}
                            list={vacListId}
                            value={ln.req_vacuum_text}
                            placeholder={
                              eff.prod
                                ? fmtReq(eff.prod.vacuum_min_kgcm2, eff.prod.vacuum_max_kgcm2) ||
                                  'VD: >0,55'
                                : 'VD: >0,55'
                            }
                            onChange={(e) =>
                              updateLineByUid(ln.uid, (prev) => ({
                                ...prev,
                                req_vacuum_text: e.target.value,
                              }))
                            }
                            className="min-h-[44px] w-full rounded-md border px-2.5 font-mono text-xs"
                            style={normalInputBoxStyle}
                          />
                          <datalist id={vacListId}>
                            {reqSuggestions('vac', eff.prod, activeProducts).map((o) => (
                              <option key={o.value} value={o.value} label={o.label} />
                            ))}
                          </datalist>
                        </div>
                        <div>
                          <label
                            className="block text-[11px] font-semibold mb-1"
                            style={{ color: 'var(--vico-text-secondary)' }}
                          >
                            YC Nhiệt độ rót (°C)
                          </label>
                          <input
                            disabled={isLocked}
                            list={tempListId}
                            value={ln.req_temp_text}
                            placeholder={
                              eff.prod
                                ? fmtReq(eff.prod.pour_temp_min_c, eff.prod.pour_temp_max_c) ||
                                  'VD: 1580 - 1610'
                                : 'VD: 1580 - 1610'
                            }
                            onChange={(e) =>
                              updateLineByUid(ln.uid, (prev) => ({
                                ...prev,
                                req_temp_text: e.target.value,
                              }))
                            }
                            className="min-h-[44px] w-full rounded-md border px-2.5 font-mono text-xs"
                            style={normalInputBoxStyle}
                          />
                          <datalist id={tempListId}>
                            {reqSuggestions('temp', eff.prod, activeProducts).map((o) => (
                              <option key={o.value} value={o.value} label={o.label} />
                            ))}
                          </datalist>
                        </div>
                        <div>
                          <label
                            className="block text-[11px] font-semibold mb-1"
                            style={{ color: 'var(--vico-text-secondary)' }}
                          >
                            YC Vận tốc rót (kg/s)
                          </label>
                          <input
                            disabled={isLocked}
                            list={speedListId}
                            value={ln.req_speed_text}
                            placeholder={
                              eff.prod
                                ? fmtReq(eff.prod.pour_speed_min_kgs, eff.prod.pour_speed_max_kgs) ||
                                  'VD: Max'
                                : 'VD: Max'
                            }
                            onChange={(e) =>
                              updateLineByUid(ln.uid, (prev) => ({
                                ...prev,
                                req_speed_text: e.target.value,
                              }))
                            }
                            className="min-h-[44px] w-full rounded-md border px-2.5 font-mono text-xs"
                            style={normalInputBoxStyle}
                          />
                          <datalist id={speedListId}>
                            {reqSuggestions('speed', eff.prod, activeProducts).map((o) => (
                              <option key={o.value} value={o.value} label={o.label} />
                            ))}
                          </datalist>
                        </div>
                      </div>
                    </div>
                  )}

                  <select
                    aria-label={`Sản phẩm dòng ${idx + 1}`}
                    disabled={isLocked}
                    value={ln.product_id}
                    onChange={(e) =>
                      updateLineByUid(ln.uid, (prev) => ({
                        ...prev,
                        product_id: Number(e.target.value),
                        req_vacuum_text: '',
                        req_temp_text: '',
                        req_speed_text: '',
                      }))
                    }
                    className="min-h-[44px] w-full rounded-lg border px-2.5 text-xs font-semibold leading-snug focus:outline-none"
                    style={normalInputBoxStyle}
                  >
                    {activeProducts.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.code} — {p.name}
                      </option>
                    ))}
                  </select>

                  {(eff.prod || ln.plan_hint) && (
                    <div
                      className="flex flex-wrap items-center gap-1.5 text-[11px] whitespace-normal break-words leading-snug"
                      style={{ color: 'var(--vico-text-muted)' }}
                    >
                      {eff.prod && (
                        <span className="whitespace-normal break-words leading-snug">
                          {eff.prod.customer?.code || '—'} · {eff.prod.steel_grade}
                        </span>
                      )}
                      {ln.plan_hint && (
                        <span
                          className="px-1.5 py-0.5 rounded font-mono text-[10.5px] font-semibold"
                          style={{
                            backgroundColor: 'var(--vico-primary-soft)',
                            color: 'var(--vico-primary-text)',
                          }}
                        >
                          {ln.plan_hint}
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {/* Lưới 2 cột cho thông số nhập liệu công nhân Đúc 1 */}
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label
                      className="block text-[11px] font-semibold mb-1"
                      style={{ color: 'var(--vico-text-secondary)' }}
                    >
                      Mã mẻ
                    </label>
                    <input
                      disabled={isLocked}
                      placeholder="Mã mẻ (VD: ME-1024-A)"
                      value={ln.heat_code}
                      onChange={(e) =>
                        updateLineByUid(ln.uid, (prev) => ({
                          ...prev,
                          heat_code: e.target.value,
                        }))
                      }
                      className="min-h-[44px] w-full rounded-lg border px-2 font-mono text-xs focus:outline-none"
                      style={normalInputBoxStyle}
                    />
                  </div>

                  <div>
                    <label
                      className="block text-[11px] font-semibold mb-1"
                      style={{ color: 'var(--vico-text-secondary)' }}
                    >
                      Thùng rót chung
                    </label>
                    <select
                      aria-label="Thùng rót chung"
                      disabled={isLocked}
                      value={ln.pour_group_code}
                      onChange={(e) =>
                        updateLineByUid(ln.uid, (prev) => ({
                          ...prev,
                          pour_group_code: e.target.value,
                        }))
                      }
                      className="min-h-[44px] w-full rounded-lg border px-2 font-mono text-xs focus:outline-none"
                      style={normalInputBoxStyle}
                    >
                      <option value="">Riêng lẻ</option>
                      {pourGroups
                        .filter((pg) => pg.group_code.trim())
                        .map((pg) => (
                          <option key={pg.uid} value={pg.group_code}>
                            {pg.group_code}
                          </option>
                        ))}
                    </select>
                  </div>

                  <div>
                    <label
                      className="block text-[11px] font-semibold mb-1"
                      style={{ color: 'var(--vico-text-secondary)' }}
                    >
                      SL đúc (= {totalPcs ?? '?'} SP)
                    </label>
                    <input
                      disabled={isLocked}
                      value={ln.cast_qty_text}
                      placeholder="VD: 22x4"
                      onChange={(e) =>
                        updateLineByUid(ln.uid, (prev) => ({
                          ...prev,
                          cast_qty_text: e.target.value,
                        }))
                      }
                      className="min-h-[44px] w-full rounded-lg border px-2 font-mono text-xs font-semibold text-center tabular-nums focus:outline-none"
                      style={normalInputBoxStyle}
                    />
                  </div>

                  <div>
                    <label
                      className="block text-[11px] font-semibold mb-1"
                      style={{ color: 'var(--vico-text-secondary)' }}
                    >
                      Nhiệt rót (°C)
                    </label>
                    {!usingGroup ? (
                      <div
                        className="flex items-center min-h-[44px] rounded-lg overflow-hidden"
                        style={eff.tempBad ? dangerInputBoxStyle : normalInputBoxStyle}
                      >
                        <input
                          disabled={isLocked}
                          placeholder="Nhiệt"
                          value={ln.pour_temp_actual_c}
                          onChange={(e) =>
                            updateLineByUid(ln.uid, (prev) => ({
                              ...prev,
                              pour_temp_actual_c: e.target.value,
                            }))
                          }
                          className="h-full w-full min-w-0 bg-transparent px-2 font-mono text-xs tabular-nums focus:outline-none"
                          style={{ color: 'var(--vico-text-primary)' }}
                        />
                        <span
                          className="pr-2 text-[11px] shrink-0"
                          style={{ color: 'var(--vico-text-muted)' }}
                        >
                          °C
                        </span>
                      </div>
                    ) : (
                      <div
                        className="min-h-[44px] px-2.5 rounded-lg border flex items-center font-mono text-xs tabular-nums whitespace-normal break-words"
                        style={
                          eff.tempBad
                            ? dangerInputBoxStyle
                            : {
                                backgroundColor: 'var(--vico-bg-elevated)',
                                borderColor: 'var(--vico-border)',
                                color: 'var(--vico-text-secondary)',
                              }
                        }
                      >
                        {eff.temp ?? '—'} °C
                      </div>
                    )}
                    <div
                      className="mt-1 text-[10.5px] font-mono whitespace-normal break-words leading-snug tabular-nums"
                      style={{
                        color: eff.tempBad ? 'var(--vico-danger-text)' : 'var(--vico-text-muted)',
                      }}
                    >
                      YC: {eff.tempReq.text || '—'} · TT: {eff.temp ?? '—'}
                    </div>
                  </div>

                  <div className="col-span-2">
                    <label
                      className="block text-[11px] font-semibold mb-1"
                      style={{ color: 'var(--vico-text-secondary)' }}
                    >
                      Áp suất chân không (kg/cm²)
                    </label>
                    {!usingGroup ? (
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          disabled={isLocked}
                          placeholder="Áp Min"
                          value={ln.vacuum_actual_min_kgcm2}
                          onChange={(e) =>
                            updateLineByUid(ln.uid, (prev) => ({
                              ...prev,
                              vacuum_actual_min_kgcm2: e.target.value,
                              vacuum_source: 'MANUAL',
                            }))
                          }
                          className="min-h-[44px] w-full rounded-lg px-2 font-mono text-xs tabular-nums focus:outline-none"
                          style={eff.vacBad ? dangerInputBoxStyle : normalInputBoxStyle}
                        />
                        <input
                          disabled={isLocked}
                          placeholder="Áp Max"
                          value={ln.vacuum_actual_max_kgcm2}
                          onChange={(e) =>
                            updateLineByUid(ln.uid, (prev) => ({
                              ...prev,
                              vacuum_actual_max_kgcm2: e.target.value,
                              vacuum_source: 'MANUAL',
                            }))
                          }
                          className="min-h-[44px] w-full rounded-lg px-2 font-mono text-xs tabular-nums focus:outline-none"
                          style={eff.vacBad ? dangerInputBoxStyle : normalInputBoxStyle}
                        />
                      </div>
                    ) : (
                      <div
                        className="min-h-[44px] px-2.5 py-2 rounded-lg border flex items-center text-xs font-medium whitespace-normal break-words leading-snug"
                        style={
                          eff.vacBad
                            ? dangerInputBoxStyle
                            : {
                                backgroundColor: 'var(--vico-bg-elevated)',
                                borderColor: 'var(--vico-border)',
                                color: 'var(--vico-text-secondary)',
                              }
                        }
                      >
                        Theo {ln.pour_group_code}
                      </div>
                    )}
                    <div
                      className="mt-1 text-[10.5px] font-mono flex items-start gap-1 whitespace-normal break-words leading-snug tabular-nums"
                      style={{
                        color: eff.vacBad ? 'var(--vico-danger-text)' : 'var(--vico-text-muted)',
                      }}
                    >
                      {eff.vacBad && (
                        <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5" aria-hidden="true" />
                      )}
                      <span className="inline-flex flex-wrap items-center gap-1">
                        <span>
                          YC: {eff.vacReq.text || '—'} · TT: {fmtNegVac(eff.vmin, eff.vmax)}
                        </span>
                        {renderVacuumSourceBadge(eff.vacSource)}
                      </span>
                    </div>
                  </div>

                  <div className="col-span-2">
                    <label
                      className="block text-[11px] font-semibold mb-1"
                      style={{ color: 'var(--vico-text-secondary)' }}
                    >
                      Khối lượng / Thời gian / Vận tốc rót
                    </label>
                    {!usingGroup ? (
                      <div className="grid grid-cols-2 gap-2">
                        <div
                          className="flex items-center min-h-[44px] rounded-lg overflow-hidden"
                          style={eff.spdBad ? dangerInputBoxStyle : normalInputBoxStyle}
                        >
                          <input
                            disabled={isLocked}
                            placeholder="KL"
                            value={ln.pour_weight_kg}
                            onChange={(e) =>
                              updateLineByUid(ln.uid, (prev) => ({
                                ...prev,
                                pour_weight_kg: e.target.value,
                              }))
                            }
                            className="h-full w-full min-w-0 bg-transparent px-2 font-mono text-xs tabular-nums focus:outline-none"
                            style={{ color: 'var(--vico-text-primary)' }}
                          />
                          <span
                            className="pr-2 text-[11px] shrink-0"
                            style={{ color: 'var(--vico-text-muted)' }}
                          >
                            kg
                          </span>
                        </div>
                        <div
                          className="flex items-center min-h-[44px] rounded-lg overflow-hidden"
                          style={eff.spdBad ? dangerInputBoxStyle : normalInputBoxStyle}
                        >
                          <input
                            disabled={isLocked}
                            placeholder="TG"
                            value={ln.pour_time_s}
                            onChange={(e) =>
                              updateLineByUid(ln.uid, (prev) => ({
                                ...prev,
                                pour_time_s: e.target.value,
                              }))
                            }
                            className="h-full w-full min-w-0 bg-transparent px-2 font-mono text-xs tabular-nums focus:outline-none"
                            style={{ color: 'var(--vico-text-primary)' }}
                          />
                          <span
                            className="pr-2 text-[11px] shrink-0"
                            style={{ color: 'var(--vico-text-muted)' }}
                          >
                            s
                          </span>
                        </div>
                        <input
                          disabled={isLocked}
                          placeholder="Giờ rót (HH:MM:SS)"
                          value={ln.pour_start_at}
                          onChange={(e) =>
                            updateLineByUid(ln.uid, (prev) => ({
                              ...prev,
                              pour_start_at: e.target.value,
                            }))
                          }
                          className="min-h-[44px] w-full rounded-lg border px-2 font-mono text-xs tabular-nums focus:outline-none"
                          style={normalInputBoxStyle}
                        />
                        <select
                          aria-label="Bơm hút chân không"
                          disabled={isLocked}
                          value={ln.pump_code ?? ''}
                          onChange={(e) =>
                            updateLineByUid(ln.uid, (prev) => ({
                              ...prev,
                              pump_code: e.target.value ? Number(e.target.value) : null,
                            }))
                          }
                          className="min-h-[44px] w-full rounded-lg border px-2 font-mono text-xs"
                          style={normalInputBoxStyle}
                        >
                          <option value="">— Bơm —</option>
                          <option value="1">Bơm 1</option>
                          <option value="2">Bơm 2</option>
                        </select>
                      </div>
                    ) : (
                      <div
                        className="min-h-[44px] px-2.5 py-2 rounded-lg border flex items-center font-mono text-xs tabular-nums whitespace-normal break-words"
                        style={
                          eff.spdBad
                            ? dangerInputBoxStyle
                            : {
                                backgroundColor: 'var(--vico-bg-elevated)',
                                borderColor: 'var(--vico-border)',
                                color: 'var(--vico-text-secondary)',
                              }
                        }
                      >
                        {eff.spd ?? '—'} kg/s {eff.tm ? `(${eff.tm}s)` : ''}
                      </div>
                    )}
                    <div
                      className="mt-1 text-[10.5px] font-mono flex items-start gap-1 whitespace-normal break-words leading-snug tabular-nums"
                      style={{
                        color: eff.spdBad ? 'var(--vico-danger-text)' : 'var(--vico-text-muted)',
                      }}
                    >
                      {eff.spdBad && (
                        <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5" aria-hidden="true" />
                      )}
                      <span>
                        YC: {eff.speedReq.text || '—'} · TT: {eff.spd ?? '—'} kg/s
                      </span>
                    </div>
                  </div>

                  <div className="col-span-2">
                    <label
                      className="block text-[11px] font-semibold mb-1"
                      style={{ color: 'var(--vico-text-secondary)' }}
                    >
                      Ghi chú bất thường
                    </label>
                    <input
                      type="text"
                      disabled={isLocked}
                      placeholder="Sụt áp, bục cát..."
                      value={ln.anomaly_note}
                      onChange={(e) =>
                        updateLineByUid(ln.uid, (prev) => ({
                          ...prev,
                          anomaly_note: e.target.value,
                        }))
                      }
                      className="min-h-[44px] w-full rounded-lg border px-2.5 text-xs focus:outline-none"
                      style={normalInputBoxStyle}
                    />
                    {ln.flask_no && (
                      <div
                        className="mt-1 text-[11px] font-mono whitespace-normal break-words leading-snug"
                        style={{ color: 'var(--vico-primary-text)' }}
                      >
                        Thùng #{ln.flask_no}
                        {ln.pump_code ? ` · Bơm ${ln.pump_code}` : ''}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {!isLocked && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() =>
              setLines((prev) => [...prev, createEmptyCastLine(activeProducts[0]?.id || 0)])
            }
            className="vico-btn-secondary min-h-[44px] md:min-h-0 md:h-9 w-full sm:w-auto flex items-center justify-center gap-1.5 text-[13px] font-medium px-3.5 rounded-lg"
          >
            <Plus className="w-4 h-4" style={{ color: 'var(--vico-primary-text)' }} aria-hidden="true" />
            Thêm dòng sản phẩm đúc
          </button>

          <div
            className="flex items-center min-h-[44px] md:min-h-0 md:h-9 w-full sm:flex-1 sm:min-w-[260px] rounded-lg border overflow-hidden"
            style={{
              backgroundColor: 'var(--vico-bg-surface)',
              borderColor: 'var(--vico-border-strong)',
            }}
          >
            <span
              className="h-full px-3 border-r flex items-center text-[12px] font-semibold shrink-0"
              style={{
                backgroundColor: 'var(--vico-bg-elevated)',
                borderColor: 'var(--vico-border)',
                color: 'var(--vico-text-secondary)',
              }}
            >
              Ghi chú ca
            </span>
            <input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Lò nấu, cát tuần hoàn, thiết bị hút chân không..."
              className="h-full w-full min-w-0 bg-transparent px-3 text-[13px] focus:outline-none"
              style={{ color: 'var(--vico-text-primary)' }}
            />
          </div>
        </div>
      )}

      <VacuumCurveModal
        open={Boolean(chartTarget)}
        batchId={chartTarget?.batchId ?? null}
        highlightStartAt={chartTarget?.startAt}
        highlightEndAt={chartTarget?.endAt}
        specMinKgcm2={chartTarget?.specMin}
        specMaxKgcm2={chartTarget?.specMax}
        titleHint={chartTarget?.title}
        onClose={() => setChartTarget(null)}
      />

      <BM0402CastingPlanImportModal
        open={planImportOpen}
        reportDate={shiftInfo?.report_date || new Date().toISOString().slice(0, 10)}
        shiftCode={shiftInfo?.shift_code || 'DUC1_CA_DEM'}
        activeProducts={activeProducts}
        hasExistingNonEmptyLines={lines.some((l) => hasLineData(l))}
        onClose={() => setPlanImportOpen(false)}
        onApplyPlanRows={handleApplyPlanRows}
      />

      <ConfirmReasonModal
        open={confirmState !== null}
        title={
          confirmState?.kind === 'unlock'
            ? 'Mở khóa chỉnh sửa báo cáo 24h'
            : confirmState?.kind === 'delete_pour_group'
              ? `Xác nhận xóa thùng rót chung ${confirmState.groupCode}`
              : `Xác nhận xóa dòng mẻ đúc #${confirmState?.kind === 'delete_line' ? confirmState.rowNo : ''}`
        }
        description={
          confirmState?.kind === 'unlock'
            ? 'Cho phép phân xưởng chỉnh sửa lại báo cáo đã quá hạn 24h. Lý do sẽ được ghi vào Audit Log.'
            : confirmState?.kind === 'delete_pour_group'
              ? 'Thùng rót chung đang có dữ liệu hoặc đang được gán cho các dòng sản phẩm. Xóa sẽ bỏ liên kết thùng trên các dòng đó.'
              : 'Dòng này đã có dữ liệu mẻ đúc. Bạn có chắc muốn xóa khỏi báo cáo?'
        }
        variant={confirmState?.kind === 'unlock' ? 'warning' : 'destructive'}
        reasonRequired={confirmState?.kind === 'unlock'}
        showReasonInput={confirmState?.kind === 'unlock'}
        minReasonLength={5}
        reasonLabel="Lý do mở khóa"
        reasonPlaceholder="Nhập lý do chi tiết (tối thiểu 5 ký tự)..."
        confirmLabel={confirmState?.kind === 'unlock' ? 'Mở khóa 24h' : 'Xóa'}
        loading={confirmBusy}
        onConfirm={handleConfirmAction}
        onCancel={() => {
          if (!confirmBusy) setConfirmState(null);
        }}
      />
    </div>
  );
};
