import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeftRight,
  Check,
  CheckCircle2,
  Cpu,
  Edit3,
  Lock,
  Pencil,
  RefreshCw,
  Settings,
  Square,
  WifiOff,
  X,
} from 'lucide-react';
import { apiFetch } from '../api';
import {
  AuthSession,
  EdgePublicStatus,
  LfcFlaskClusterData,
  LfcFlaskData,
  ResolvedShift,
  ShiftItem,
  ThingsBoardShiftSyncResult,
} from '../types';
import { VacuumCurveModal } from './VacuumCurveModal';

interface Props {
  session: AuthSession;
  initialFlaskId?: number | null;
  initialDate?: string | null;
  initialShiftCode?: string | null;
  onClearInitialFlask?: () => void;
}

type FlaskFilterMode = 'ACTIVE' | 'ALL';

interface ActiveTimerState {
  flaskId: number;
  flaskNo: number;
  clusterId: number;
  clusterSeq: number;
  productName: string;
  weightKg: number | null;
  pumpCode: number;
  startedAtIso: string;
  startedAtMs: number;
}

interface OfflineEventItem {
  event_type: 'POUR_START' | 'POUR_STOP' | 'CLUSTER_PATCH';
  cluster_id: number;
  client_event_id: string;
  pump_code?: number;
  parallel_flasks?: number;
  heat_code?: string | null;
  pour_temp_c?: number | null;
  timestamp?: string;
  override_pour_time_s?: number | null;
  pour_time_s?: number | null;
  anomaly_note?: string | null;
}

const ACTIVE_TIMERS_KEY = 'vico_lfc_active_timers_v2';
const OFFLINE_QUEUE_KEY = 'vico_lfc_offline_queue_v1';

function readStorageJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeStorageJson(key: string, val: unknown): void {
  try {
    if (val == null) {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(key, JSON.stringify(val));
    }
  } catch {
    // ignore storage quota errors
  }
}

function newEventId(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `evt_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function fmtElapsedCompact(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function isFlaskLockedForPumpSwitch(
  f: LfcFlaskData,
  activeTimers: Record<number, ActiveTimerState>,
): boolean {
  return (
    Boolean(activeTimers[f.id]) ||
    ['POURING', 'POURED', 'SYNCED_BM0402'].includes(f.status) ||
    f.clusters.some((c) => c.status === 'POURING' || c.status === 'POURED')
  );
}

export const LfcPouringMobilePage: React.FC<Props> = ({
  session,
  initialFlaskId,
  initialDate,
  initialShiftCode,
  onClearInitialFlask,
}) => {
  const canOperate = Boolean(
    session.permissions['lfc_ops.operate'] || session.permissions['reports.create_edit_own_24h'],
  );

  const [reportDate, setReportDate] = useState<string>(
    () => initialDate || new Date().toISOString().slice(0, 10),
  );
  const [shiftCode, setShiftCode] = useState<string>(
    () => initialShiftCode || 'DUC1_CA_DEM',
  );
  const [shifts, setShifts] = useState<ShiftItem[]>([]);
  const [edgeStatus, setEdgeStatus] = useState<EdgePublicStatus | null>(null);

  const [flasks, setFlasks] = useState<LfcFlaskData[]>([]);
  const [filterMode, setFilterMode] = useState<FlaskFilterMode>('ACTIVE');
  const [highlightFlaskId, setHighlightFlaskId] = useState<number | null>(
    initialFlaskId && initialFlaskId > 0 ? initialFlaskId : null,
  );
  const [loading, setLoading] = useState(false);
  const [syncingTbReport, setSyncingTbReport] = useState(false);
  const [switchingPumpFlaskId, setSwitchingPumpFlaskId] = useState<number | null>(null);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Modes & secondary settings drawer
  const [switchPumpMode, setSwitchPumpMode] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [pourTempText, setPourTempText] = useState<string>('');
  const [heatCodeText, setHeatCodeText] = useState<string>('');

  // Multi-flask concurrent timers keyed by flaskId
  const [activeTimers, setActiveTimers] = useState<Record<number, ActiveTimerState>>(() =>
    readStorageJson<Record<number, ActiveTimerState>>(ACTIVE_TIMERS_KEY, {}),
  );
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [offlineQueue, setOfflineQueue] = useState<OfflineEventItem[]>(() =>
    readStorageJson<OfflineEventItem[]>(OFFLINE_QUEUE_KEY, []),
  );
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [syncingQueue, setSyncingQueue] = useState(false);
  const vibratedOverrunRef = useRef<Record<string, boolean>>({});

  // Quick edit modal for poured flask
  const [editingCluster, setEditingCluster] = useState<{
    flaskNo: number;
    cluster: LfcFlaskClusterData;
  } | null>(null);
  const [editTimeText, setEditTimeText] = useState('');
  const [editTempText, setEditTempText] = useState('');
  const [editHeatText, setEditHeatText] = useState('');
  const [editNoteText, setEditNoteText] = useState('');

  // 1-Hz curve modal
  const [chartTarget, setChartTarget] = useState<{
    batchId: number;
    startAt?: string | null;
    endAt?: string | null;
    specMin?: number | null;
    specMax?: number | null;
    title?: string;
  } | null>(null);

  const syncServerPouringTimers = (list: LfcFlaskData[]) => {
    setActiveTimers((prev) => {
      const next: Record<number, ActiveTimerState> = { ...prev };
      const listIds = new Set(list.map((f) => f.id));

      for (const f of list) {
        const pouringCl = f.clusters.find((c) => c.status === 'POURING');
        if (pouringCl) {
          const existing = next[f.id];
          if (!existing || existing.clusterId !== pouringCl.id) {
            const startMs = pouringCl.pour_start_at
              ? new Date(pouringCl.pour_start_at).getTime()
              : Date.now();
            next[f.id] = {
              flaskId: f.id,
              flaskNo: f.flask_no,
              clusterId: pouringCl.id,
              clusterSeq: pouringCl.cluster_seq,
              productName: pouringCl.product_name_snapshot,
              weightKg: pouringCl.weight_per_cluster_kg,
              pumpCode: pouringCl.pump_code || f.pump_code || 1,
              startedAtIso: pouringCl.pour_start_at || new Date(startMs).toISOString(),
              startedAtMs: Number.isFinite(startMs) ? startMs : Date.now(),
            };
          }
        } else if (
          next[f.id] &&
          offlineQueue.every((q) => q.cluster_id !== next[f.id].clusterId)
        ) {
          delete next[f.id];
        }
      }

      if (offlineQueue.length === 0) {
        for (const k of Object.keys(next)) {
          const fid = Number(k);
          if (!listIds.has(fid) && Date.now() - next[fid].startedAtMs > 30_000) {
            delete next[fid];
          }
        }
      }

      writeStorageJson(ACTIVE_TIMERS_KEY, next);
      return next;
    });
  };

  const loadFlasks = async (d: string, s: string) => {
    setLoading(true);
    try {
      const list = await apiFetch<LfcFlaskData[]>(
        `/api/lfc/flasks?report_date=${encodeURIComponent(d)}&shift_code=${encodeURIComponent(s)}&limit=150`,
      );
      setFlasks(list);
      syncServerPouringTimers(list);
    } catch (err) {
      setBanner({ type: 'err', text: (err as Error).message });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const boot = async () => {
      const [shiftList, resolved, edge] = await Promise.all([
        apiFetch<ShiftItem[]>('/api/catalog/shifts'),
        initialDate
          ? Promise.resolve(null)
          : apiFetch<ResolvedShift>('/api/catalog/shifts/resolve?workshop_code=PX_DUC_1').catch(
              () => null,
            ),
        apiFetch<EdgePublicStatus>('/api/vacuum/edge-status').catch(() => null),
      ]);
      const duc1Shifts = shiftList.filter((s) => s.is_active && s.code.startsWith('DUC1'));
      setShifts(duc1Shifts.length ? duc1Shifts : shiftList.filter((s) => s.is_active));
      if (edge) setEdgeStatus(edge);

      const d = initialDate || resolved?.report_date || reportDate;
      const s = initialShiftCode || resolved?.shift_code || shiftCode;
      setReportDate(d);
      setShiftCode(s);
      await loadFlasks(d, s);
      if (initialFlaskId != null) {
        if (initialFlaskId > 0) setHighlightFlaskId(initialFlaskId);
        onClearInitialFlask?.();
      }
    };
    boot().catch((err) => setBanner({ type: 'err', text: (err as Error).message }));
  }, []);

  useEffect(() => {
    if (initialDate || initialShiftCode || initialFlaskId != null) {
      const d = initialDate || reportDate;
      const s = initialShiftCode || shiftCode;
      if (initialDate) setReportDate(initialDate);
      if (initialShiftCode) setShiftCode(initialShiftCode);
      if (initialFlaskId && initialFlaskId > 0) setHighlightFlaskId(initialFlaskId);
      loadFlasks(d, s).catch(console.error);
      onClearInitialFlask?.();
    }
  }, [initialFlaskId, initialDate, initialShiftCode]);

  const activeTimersList = useMemo(() => Object.values(activeTimers), [activeTimers]);

  // 200ms ticker when any flask is actively pouring
  useEffect(() => {
    if (activeTimersList.length === 0) return;
    const timer = window.setInterval(() => {
      const now = Date.now();
      setNowMs(now);
      for (const t of activeTimersList) {
        const elapsed = (now - t.startedAtMs) / 1000;
        const key = `${t.clusterId}:${t.startedAtIso}`;
        if (elapsed > 180 && !vibratedOverrunRef.current[key]) {
          vibratedOverrunRef.current[key] = true;
          try {
            navigator.vibrate?.([300, 150, 300]);
          } catch {
            // ignore
          }
        }
      }
    }, 200);
    return () => window.clearInterval(timer);
  }, [activeTimersList.length]);

  const flushOfflineQueue = async (queueToFlush?: OfflineEventItem[]) => {
    const q = queueToFlush ?? offlineQueue;
    if (q.length === 0 || syncingQueue) return;
    setSyncingQueue(true);
    try {
      const res = await apiFetch<{
        processed: number;
        skipped_duplicates: number;
        errors: string[];
      }>('/api/lfc/events/batch-sync', {
        method: 'POST',
        body: JSON.stringify({ events: q }),
      });
      setOfflineQueue([]);
      writeStorageJson(OFFLINE_QUEUE_KEY, []);
      await loadFlasks(reportDate, shiftCode);
      if (res.errors.length > 0) {
        setBanner({
          type: 'err',
          text: `Đồng bộ xong (${res.processed}), lỗi: ${res.errors.join('; ')}`,
        });
      } else {
        setBanner({
          type: 'ok',
          text: `Đã đồng bộ ${res.processed} thao tác từ hàng đợi Offline lên máy chủ!`,
        });
      }
    } catch {
      // keep queue in localStorage
    } finally {
      setSyncingQueue(false);
    }
  };

  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true);
      flushOfflineQueue().catch(console.error);
    };
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [offlineQueue]);

  const enqueueOffline = (ev: OfflineEventItem) => {
    const next = [...offlineQueue, ev];
    setOfflineQueue(next);
    writeStorageJson(OFFLINE_QUEUE_KEY, next);
  };

  const replaceFlaskInState = (updated: LfcFlaskData) => {
    setFlasks((prev) => prev.map((f) => (f.id === updated.id ? updated : f)));
  };

  const parsedTemp = (): number | null => {
    const t = pourTempText.trim().replace(',', '.');
    if (!t) return null;
    const n = Number(t);
    return Number.isFinite(n) ? n : null;
  };

  const setTimerForFlask = (flaskId: number, state: ActiveTimerState | null) => {
    setActiveTimers((prev) => {
      const next = { ...prev };
      if (state) {
        next[flaskId] = state;
      } else {
        delete next[flaskId];
      }
      writeStorageJson(ACTIVE_TIMERS_KEY, next);
      return next;
    });
  };

  const handleStartFlask = async (flask: LfcFlaskData, cluster: LfcFlaskClusterData) => {
    if (!canOperate) return;
    const assignedPump = flask.pump_code || 1;
    // Automatically count active pouring flasks on the same pump
    const samePumpActiveCount = activeTimersList.filter(
      (t) => t.pumpCode === assignedPump && t.flaskId !== flask.id,
    ).length;
    const computedParallel = Math.max(1, samePumpActiveCount + 1);

    const startIso = new Date().toISOString();
    const startMs = Date.now();
    const evtId = newEventId();

    const newTimer: ActiveTimerState = {
      flaskId: flask.id,
      flaskNo: flask.flask_no,
      clusterId: cluster.id,
      clusterSeq: cluster.cluster_seq,
      productName: cluster.product_name_snapshot,
      weightKg: cluster.weight_per_cluster_kg,
      pumpCode: assignedPump,
      startedAtIso: startIso,
      startedAtMs: startMs,
    };
    setTimerForFlask(flask.id, newTimer);
    setNowMs(startMs);
    setBanner(null);

    try {
      const updated = await apiFetch<LfcFlaskData>(
        `/api/lfc/clusters/${cluster.id}/pour-start`,
        {
          method: 'POST',
          body: JSON.stringify({
            pump_code: assignedPump,
            parallel_flasks: computedParallel,
            heat_code: heatCodeText.trim() || null,
            pour_temp_c: parsedTemp(),
            started_at: startIso,
            client_event_id: evtId,
          }),
        },
      );
      replaceFlaskInState(updated);
    } catch {
      enqueueOffline({
        event_type: 'POUR_START',
        cluster_id: cluster.id,
        client_event_id: evtId,
        pump_code: assignedPump,
        parallel_flasks: computedParallel,
        heat_code: heatCodeText.trim() || null,
        pour_temp_c: parsedTemp(),
        timestamp: startIso,
      });
      setBanner({
        type: 'err',
        text: `Mất kết nối — Đồng hồ vẫn chạy Offline cho Thùng #${flask.flask_no}.`,
      });
    }
  };

  const handleStopFlaskTimer = async (timerToStop: ActiveTimerState) => {
    if (!canOperate) return;
    const stopIso = new Date().toISOString();
    const evtId = newEventId();
    setTimerForFlask(timerToStop.flaskId, null);
    setBanner(null);

    try {
      const updated = await apiFetch<LfcFlaskData>(
        `/api/lfc/clusters/${timerToStop.clusterId}/pour-stop`,
        {
          method: 'POST',
          body: JSON.stringify({
            ended_at: stopIso,
            pour_temp_c: parsedTemp(),
            heat_code: heatCodeText.trim() || null,
            client_event_id: evtId,
          }),
        },
      );
      replaceFlaskInState(updated);
      const cl = updated.clusters.find((c) => c.id === timerToStop.clusterId);
      setBanner({
        type: 'ok',
        text: `Đã tắt Thùng #${timerToStop.flaskNo} (Bơm ${timerToStop.pumpCode}): ${cl?.pour_time_s ?? '?'}s!`,
      });
    } catch {
      enqueueOffline({
        event_type: 'POUR_STOP',
        cluster_id: timerToStop.clusterId,
        client_event_id: evtId,
        pour_temp_c: parsedTemp(),
        heat_code: heatCodeText.trim() || null,
        timestamp: stopIso,
      });
      setBanner({
        type: 'err',
        text: `Mất kết nối — Đã lưu giờ TẮT Thùng #${timerToStop.flaskNo} vào hàng đợi Offline.`,
      });
    }
  };

  const handleSwitchFlaskPump = async (flask: LfcFlaskData) => {
    if (!canOperate || isFlaskLockedForPumpSwitch(flask, activeTimers)) return;
    const nextPump = (flask.pump_code || 1) === 1 ? 2 : 1;
    setSwitchingPumpFlaskId(flask.id);
    setBanner(null);
    try {
      const updated = await apiFetch<LfcFlaskData>(`/api/lfc/flasks/${flask.id}`, {
        method: 'PUT',
        body: JSON.stringify({ pump_code: nextPump }),
      });
      replaceFlaskInState(updated);
      setBanner({
        type: 'ok',
        text: `Đã chuyển Thùng #${flask.flask_no} sang Bơm ${nextPump}.`,
      });
    } catch (err) {
      setBanner({ type: 'err', text: (err as Error).message });
    } finally {
      setSwitchingPumpFlaskId(null);
    }
  };

  const handleFlaskTileTap = (flask: LfcFlaskData) => {
    if (!canOperate) return;

    if (switchPumpMode) {
      handleSwitchFlaskPump(flask).catch(console.error);
      return;
    }

    const activeTimer = activeTimers[flask.id];
    const pouringCl = flask.clusters.find((c) => c.status === 'POURING');
    if (activeTimer) {
      handleStopFlaskTimer(activeTimer).catch(console.error);
      return;
    }
    if (pouringCl) {
      const startMs = pouringCl.pour_start_at
        ? new Date(pouringCl.pour_start_at).getTime()
        : Date.now();
      handleStopFlaskTimer({
        flaskId: flask.id,
        flaskNo: flask.flask_no,
        clusterId: pouringCl.id,
        clusterSeq: pouringCl.cluster_seq,
        productName: pouringCl.product_name_snapshot,
        weightKg: pouringCl.weight_per_cluster_kg,
        pumpCode: pouringCl.pump_code || flask.pump_code || 1,
        startedAtIso: pouringCl.pour_start_at || new Date(startMs).toISOString(),
        startedAtMs: Number.isFinite(startMs) ? startMs : Date.now(),
      }).catch(console.error);
      return;
    }

    const waitingCl = flask.clusters.find((c) => c.status === 'WAITING');
    if (waitingCl) {
      handleStartFlask(flask, waitingCl).catch(console.error);
      return;
    }

    const pouredCl = flask.clusters.find((c) => c.status === 'POURED');
    if (pouredCl) {
      setEditingCluster({ flaskNo: flask.flask_no, cluster: pouredCl });
      setEditTimeText(pouredCl.pour_time_s != null ? String(pouredCl.pour_time_s) : '');
      setEditTempText(pouredCl.pour_temp_c != null ? String(pouredCl.pour_temp_c) : '');
      setEditHeatText(pouredCl.heat_code || '');
      setEditNoteText(pouredCl.anomaly_note || '');
    }
  };

  const handleSaveClusterEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCluster) return;
    const tm = editTimeText.trim() ? Number(editTimeText.replace(',', '.')) : null;
    const tp = editTempText.trim() ? Number(editTempText.replace(',', '.')) : null;
    try {
      const updated = await apiFetch<LfcFlaskData>(
        `/api/lfc/clusters/${editingCluster.cluster.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            pour_time_s: tm && tm > 0 ? tm : null,
            pour_temp_c: tp,
            heat_code: editHeatText.trim() || null,
            anomaly_note: editNoteText.trim() || null,
          }),
        },
      );
      replaceFlaskInState(updated);
      setEditingCluster(null);
      setBanner({
        type: 'ok',
        text: `Đã cập nhật Thùng #${editingCluster.flaskNo} và đồng bộ lại BM.KTCN.04.02!`,
      });
    } catch (err) {
      setBanner({ type: 'err', text: (err as Error).message });
    }
  };

  const handleOneClickShiftSync = async () => {
    setSyncingTbReport(true);
    setBanner(null);
    try {
      const res = await apiFetch<ThingsBoardShiftSyncResult>(
        '/api/vacuum/thingsboard/sync-shift',
        {
          method: 'POST',
          body: JSON.stringify({ report_date: reportDate, shift_code: shiftCode }),
        },
      );
      await loadFlasks(reportDate, shiftCode);
      setBanner({
        type: 'ok',
        text: res.message || `Đã tạo/cập nhật Báo cáo Đúc 1 #${res.daily_report_id}!`,
      });
    } catch (err) {
      setBanner({ type: 'err', text: (err as Error).message });
    } finally {
      setSyncingTbReport(false);
    }
  };

  const sortFlasksForMobile = (list: LfcFlaskData[]): LfcFlaskData[] => {
    const rank = (f: LfcFlaskData): number => {
      if (activeTimers[f.id] || f.status === 'POURING' || f.clusters.some((c) => c.status === 'POURING')) {
        return 0;
      }
      if (f.clusters.some((c) => c.status === 'WAITING')) {
        return 1;
      }
      return 2;
    };
    return [...list].sort((a, b) => {
      const ra = rank(a);
      const rb = rank(b);
      if (ra !== rb) return ra - rb;
      return a.flask_no - b.flask_no;
    });
  };

  const visibleFlasks = useMemo(() => {
    if (filterMode === 'ALL') return flasks;
    return flasks.filter(
      (f) =>
        Boolean(activeTimers[f.id]) ||
        ['PACKING', 'READY_TO_POUR', 'POURING'].includes(f.status) ||
        f.clusters.some((c) => c.status === 'WAITING' || c.status === 'POURING'),
    );
  }, [flasks, filterMode, activeTimers]);

  const pump1Flasks = useMemo(
    () => sortFlasksForMobile(visibleFlasks.filter((f) => (f.pump_code || 1) === 1)),
    [visibleFlasks, activeTimers],
  );
  const pump2Flasks = useMemo(
    () => sortFlasksForMobile(visibleFlasks.filter((f) => f.pump_code === 2)),
    [visibleFlasks, activeTimers],
  );

  const overrunTimers = activeTimersList.filter(
    (t) => (nowMs - t.startedAtMs) / 1000 > 180,
  );
  const currentShiftLabel =
    shifts.find((s) => s.code === shiftCode)?.name || shiftCode;

  const renderPumpZone = (zonePump: 1 | 2, list: LfcFlaskData[]) => {
    const isP1 = zonePump === 1;
    const runningCount = list.filter(
      (f) => Boolean(activeTimers[f.id]) || f.clusters.some((c) => c.status === 'POURING'),
    ).length;
    const waitingCount = list.filter((f) =>
      f.clusters.some((c) => c.status === 'WAITING'),
    ).length;

    return (
      <section
        className={`rounded-2xl border-2 p-3 sm:p-4 space-y-3 ${
          isP1
            ? 'bg-[#F8FAFF] border-[#C7D7FE]'
            : 'bg-[#FFF9F5] border-[#FDE2CE]'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span
              className={`px-3 py-1 rounded-lg text-xs font-extrabold tracking-wide text-white ${
                isP1 ? 'bg-[#1D4ED8]' : 'bg-[#C2410C]'
              }`}
            >
              BƠM {zonePump}
            </span>
            <span className="text-xs font-semibold text-[#475467]">
              {runningCount > 0 ? `${runningCount} đang rót · ` : ''}
              {waitingCount} chờ rót
            </span>
          </div>
          {!switchPumpMode && (
            <span className="text-[11px] font-medium text-[#667085]">
              Chạm vào thùng để Bật / Tắt
            </span>
          )}
        </div>

        {list.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#D0D5DD] bg-white/70 p-4 text-center text-xs text-[#667085]">
            Chưa có thùng nào ở khu Bơm {zonePump}.
          </div>
        ) : (
          <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-2.5">
            {list.map((f) => {
              const tmr = activeTimers[f.id];
              const pouringCl = f.clusters.find((c) => c.status === 'POURING');
              const waitingCl = f.clusters.find((c) => c.status === 'WAITING');
              const pouredCl = f.clusters.find((c) => c.status === 'POURED');

              const isRunning = Boolean(tmr) || Boolean(pouringCl);
              const isWaiting = !isRunning && Boolean(waitingCl);
              const isPoured = !isRunning && !isWaiting && Boolean(pouredCl);
              const locked = isFlaskLockedForPumpSwitch(f, activeTimers);
              const isSwitching = switchingPumpFlaskId === f.id;
              const isHighlighted = highlightFlaskId === f.id;

              const prodName = f.clusters[0]?.product_name_snapshot || 'Chưa gán SP';
              const elapsedSec = tmr
                ? Math.max(0, (nowMs - tmr.startedAtMs) / 1000)
                : pouringCl?.pour_start_at
                  ? Math.max(0, (nowMs - new Date(pouringCl.pour_start_at).getTime()) / 1000)
                  : 0;
              const otherPump = isP1 ? 2 : 1;

              return (
                <button
                  key={f.id}
                  type="button"
                  disabled={!canOperate || (switchPumpMode && locked) || isSwitching}
                  onClick={() => handleFlaskTileTap(f)}
                  className={`min-h-[108px] rounded-2xl border-2 p-2.5 flex flex-col items-center justify-between text-center transition active:scale-[0.97] select-none relative ${
                    switchPumpMode
                      ? locked
                        ? 'bg-[#F2F4F7] border-[#EAECF0] text-[#98A2B3] opacity-55 cursor-not-allowed'
                        : 'bg-[#FFFAEB] border-dashed border-[#F79009] text-[#B54708] hover:bg-[#FEF0C7] shadow-sm'
                      : isRunning
                        ? 'bg-[#D92D20] border-[#B42318] text-white shadow-md'
                        : isWaiting
                          ? 'bg-white border-[#4F46E5] hover:bg-[#EEF2FF] text-[#101828] shadow-2xs'
                          : 'bg-[#ECFDF3] border-[#ABEFC6] text-[#027A48]'
                  } ${isHighlighted ? 'ring-4 ring-[#F79009] ring-offset-1' : ''}`}
                >
                  <div className="w-full flex items-center justify-between text-[10px] font-bold uppercase tracking-wide opacity-90">
                    <span>THÙNG</span>
                    {switchPumpMode ? (
                      locked ? (
                        <Lock className="w-3 h-3" />
                      ) : (
                        <span className="text-[10px] font-extrabold">⇄ B{otherPump}</span>
                      )
                    ) : isRunning ? (
                      <span className="inline-flex items-center gap-0.5 text-[10px]">
                        ● RÓT
                      </span>
                    ) : isPoured ? (
                      <Check className="w-3.5 h-3.5" />
                    ) : (
                      <span>CHỜ</span>
                    )}
                  </div>

                  <div className="text-3xl sm:text-4xl font-black font-mono leading-none my-0.5">
                    {f.flask_no}
                  </div>

                  <div className="w-full space-y-0.5">
                    {switchPumpMode ? (
                      <div className="text-[10.5px] font-bold truncate">
                        {locked
                          ? isRunning
                            ? 'Đang rót (khóa)'
                            : 'Đã rót (khóa)'
                          : `Chuyển → Bơm ${otherPump}`}
                      </div>
                    ) : isRunning ? (
                      <>
                        <div className="text-xs font-mono font-black bg-black/25 rounded-md px-1 py-0.5">
                          {fmtElapsedCompact(elapsedSec)}
                        </div>
                        <div className="text-[9.5px] font-bold uppercase opacity-90">
                          Chạm để tắt
                        </div>
                      </>
                    ) : isPoured ? (
                      <div className="text-[11px] font-bold truncate">
                        Xong · {pouredCl?.pour_time_s ?? '—'}s
                      </div>
                    ) : (
                      <div className="text-[10.5px] font-semibold truncate opacity-85">
                        {prodName}
                      </div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>
    );
  };

  return (
    <div className="space-y-3 max-w-5xl mx-auto">
      {/* Thanh tiêu đề 1 dòng siêu gọn */}
      <div className="bg-white rounded-2xl border border-[#EAECF0] p-3 flex flex-wrap items-center justify-between gap-2 shadow-[0_1px_2px_rgba(16,24,40,0.03)]">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-lg font-extrabold text-[#101828]">Bãi rót LFC</h1>
            {!isOnline && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-[#FEF3F2] text-[#B42318]">
                <WifiOff className="w-3 h-3" /> Offline
              </span>
            )}
            {offlineQueue.length > 0 && (
              <button
                type="button"
                onClick={() => flushOfflineQueue()}
                disabled={syncingQueue}
                className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-[#FFFAEB] text-[#B54708] border border-[#FEDF89]"
              >
                {syncingQueue ? 'Đang gửi...' : `${offlineQueue.length} chờ đồng bộ`}
              </button>
            )}
          </div>
          <div className="text-xs text-[#667085] truncate">
            {currentShiftLabel} · {reportDate}
            {edgeStatus?.tb_enabled ? ' · TB Online' : ''}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {canOperate && (
            <button
              type="button"
              onClick={() => setSwitchPumpMode((v) => !v)}
              className={`h-10 px-3.5 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 border transition ${
                switchPumpMode
                  ? 'bg-[#F79009] border-[#DC6803] text-white shadow-sm'
                  : 'bg-white border-[#D0D5DD] hover:bg-[#F9FAFB] text-[#344054]'
              }`}
            >
              {switchPumpMode ? (
                <>
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Xong đổi bơm</span>
                </>
              ) : (
                <>
                  <ArrowLeftRight className="w-4 h-4 text-[#F79009]" />
                  <span>Đổi bơm</span>
                </>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={() => setSettingsOpen((v) => !v)}
            title="Cài đặt ca, lọc thùng, nhiệt độ, mẻ nấu"
            className={`h-10 w-10 rounded-xl border inline-flex items-center justify-center transition ${
              settingsOpen
                ? 'bg-[#EEF2FF] border-[#C7D2FE] text-[#4338CA]'
                : 'bg-white border-[#D0D5DD] hover:bg-[#F9FAFB] text-[#344054]'
            }`}
          >
            <Settings className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Ngăn kéo cài đặt phụ */}
      {settingsOpen && (
        <div className="bg-white rounded-2xl border border-[#C7D2FE] p-3.5 space-y-3 shadow-sm">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
            <div>
              <label className="block font-semibold text-[#344054] mb-1">Ngày báo cáo</label>
              <input
                type="date"
                value={reportDate}
                onChange={(e) => {
                  const d = e.target.value;
                  setReportDate(d);
                  loadFlasks(d, shiftCode).catch(console.error);
                }}
                className="h-9 w-full bg-white border border-[#D0D5DD] rounded-lg px-2.5"
              />
            </div>
            <div>
              <label className="block font-semibold text-[#344054] mb-1">Ca sản xuất</label>
              <select
                value={shiftCode}
                onChange={(e) => {
                  const s = e.target.value;
                  setShiftCode(s);
                  loadFlasks(reportDate, s).catch(console.error);
                }}
                className="h-9 w-full bg-white border border-[#D0D5DD] rounded-lg px-2.5"
              >
                {shifts.map((s) => (
                  <option key={s.id} value={s.code}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold text-[#344054] mb-1">
                Nhiệt độ rót mặc định (°C)
              </label>
              <input
                type="text"
                inputMode="decimal"
                value={pourTempText}
                onChange={(e) => setPourTempText(e.target.value)}
                placeholder="VD: 1580"
                className="h-9 w-full bg-white border border-[#D0D5DD] rounded-lg px-2.5 font-mono"
              />
            </div>
            <div>
              <label className="block font-semibold text-[#344054] mb-1">
                Mã mẻ nấu mặc định
              </label>
              <input
                type="text"
                value={heatCodeText}
                onChange={(e) => setHeatCodeText(e.target.value)}
                placeholder="VD: ME-01"
                className="h-9 w-full bg-white border border-[#D0D5DD] rounded-lg px-2.5 font-mono"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#EAECF0]">
            <div className="inline-flex rounded-lg bg-[#F2F4F7] p-1 gap-1 text-xs">
              <button
                type="button"
                onClick={() => setFilterMode('ACTIVE')}
                className={`h-8 px-3 rounded-md font-semibold transition ${
                  filterMode === 'ACTIVE'
                    ? 'bg-white text-[#4F46E5] shadow-2xs'
                    : 'text-[#475467]'
                }`}
              >
                Đang &amp; Chờ rót
              </button>
              <button
                type="button"
                onClick={() => setFilterMode('ALL')}
                className={`h-8 px-3 rounded-md font-semibold transition ${
                  filterMode === 'ALL'
                    ? 'bg-white text-[#4F46E5] shadow-2xs'
                    : 'text-[#475467]'
                }`}
              >
                Tất cả ({flasks.length})
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => loadFlasks(reportDate, shiftCode)}
                className="h-9 px-3 rounded-lg bg-white border border-[#D0D5DD] text-xs font-semibold text-[#344054] inline-flex items-center gap-1.5"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                Làm mới
              </button>
              {canOperate && (
                <button
                  type="button"
                  disabled={syncingTbReport}
                  onClick={handleOneClickShiftSync}
                  className="h-9 px-3 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Cpu className={`w-3.5 h-3.5 ${syncingTbReport ? 'animate-spin' : ''}`} />
                  {syncingTbReport ? 'Đang lấy TB...' : 'Lấy TB → BC Ca'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Banner nhắc chế độ đổi bơm */}
      {switchPumpMode && (
        <div className="rounded-xl bg-[#FFFAEB] border-2 border-[#F79009] p-3 text-xs font-bold text-[#B54708] flex items-center justify-between gap-2">
          <span>
            CHẾ ĐỘ ĐỔI BƠM: Chạm vào thùng CHỜ RÓT để chuyển giữa Bơm 1 ↔ Bơm 2. Thùng đang rót hoặc đã rót bị khóa.
          </span>
          <button
            type="button"
            onClick={() => setSwitchPumpMode(false)}
            className="shrink-0 px-2.5 py-1 rounded-lg bg-[#F79009] text-white"
          >
            Xong
          </button>
        </div>
      )}

      {/* Thông báo thao tác */}
      {banner && (
        <div
          className={`p-3 rounded-xl border text-xs font-semibold flex items-center justify-between gap-2 ${
            banner.type === 'ok'
              ? 'bg-[#ECFDF3] border-[#ABEFC6] text-[#027A48]'
              : 'bg-[#FEF3F2] border-[#FECDCA] text-[#B42318]'
          }`}
        >
          <span>{banner.text}</span>
          <button type="button" onClick={() => setBanner(null)} className="p-0.5">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Cảnh báo quá thời gian */}
      {overrunTimers.length > 0 && (
        <div className="rounded-xl border-2 border-[#F04438] bg-[#FEF3F2] p-3 flex items-center gap-2 text-xs font-bold text-[#B42318] animate-pulse">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>
            CẢNH BÁO: {overrunTimers.map((t) => `Thùng #${t.flaskNo}`).join(', ')} đã rót quá 3 phút — bấm TẮT nếu đã rót xong!
          </span>
        </div>
      )}

      {/* Thanh ghim các thùng ĐANG RÓT (1 chạm tắt ngay) */}
      {activeTimersList.length > 0 && (
        <div className="rounded-2xl bg-[#7F1D1D] text-white p-3 space-y-2 shadow-md">
          <div className="text-[11px] font-bold uppercase tracking-wide text-[#FECACA]">
            Đang rót ({activeTimersList.length} thùng)
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {activeTimersList.map((tmr) => {
              const sec = Math.max(0, (nowMs - tmr.startedAtMs) / 1000);
              return (
                <div
                  key={tmr.flaskId}
                  className="rounded-xl bg-black/25 px-3 py-2 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-extrabold truncate">
                      Thùng #{tmr.flaskNo} · Bơm {tmr.pumpCode}
                    </div>
                    <div className="text-[11px] text-[#FECACA] truncate">{tmr.productName}</div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-mono text-lg font-black">
                      {fmtElapsedCompact(sec)}
                    </span>
                    <button
                      type="button"
                      disabled={!canOperate}
                      onClick={() => handleStopFlaskTimer(tmr)}
                      className="h-9 px-3 rounded-lg bg-[#F04438] hover:bg-[#D92D20] text-white text-xs font-extrabold inline-flex items-center gap-1"
                    >
                      <Square className="w-3.5 h-3.5 fill-current" />
                      TẮT
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 2 KHU RÓT CHÍNH: BƠM 1 & BƠM 2 */}
      {renderPumpZone(1, pump1Flasks)}
      {renderPumpZone(2, pump2Flasks)}

      {/* Modal sửa nhanh / xem đường cong 1 Hz khi chạm thùng đã rót */}
      {editingCluster && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
          onClick={() => setEditingCluster(null)}
        >
          <form
            onSubmit={handleSaveClusterEdit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white rounded-2xl border border-[#EAECF0] p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[#EAECF0] pb-2.5">
              <h3 className="text-base font-bold text-[#101828] flex items-center gap-1.5">
                <Edit3 className="w-4 h-4 text-[#4F46E5]" />
                Thùng #{editingCluster.flaskNo} — {editingCluster.cluster.product_name_snapshot}
              </h3>
              <button
                type="button"
                onClick={() => setEditingCluster(null)}
                className="h-8 w-8 rounded-lg border border-[#EAECF0] inline-flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {editingCluster.cluster.vacuum_batch_id && (
              <div className="p-2.5 rounded-xl bg-[#EEF2FF] border border-[#C7D2FE] flex items-center justify-between text-xs">
                <span className="font-mono font-semibold text-[#1E1B4B]">
                  {editingCluster.cluster.vacuum_actual_min_kgcm2 != null
                    ? `Áp suất: -${editingCluster.cluster.vacuum_actual_min_kgcm2} ÷ -${editingCluster.cluster.vacuum_actual_max_kgcm2 ?? editingCluster.cluster.vacuum_actual_min_kgcm2} kg/cm²`
                    : 'Đã gắn mẻ chân không 1 Hz'}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setChartTarget({
                      batchId: editingCluster.cluster.vacuum_batch_id!,
                      startAt: editingCluster.cluster.pour_start_at,
                      endAt: editingCluster.cluster.pour_end_at,
                      specMin: editingCluster.cluster.product?.vacuum_min_kgcm2 ?? null,
                      specMax: editingCluster.cluster.product?.vacuum_max_kgcm2 ?? null,
                      title: `Thùng #${editingCluster.flaskNo}`,
                    });
                  }}
                  className="h-8 px-2.5 rounded-lg bg-white border border-[#C7D2FE] text-[#4338CA] font-bold inline-flex items-center gap-1"
                >
                  <Activity className="w-3.5 h-3.5" /> Biểu đồ 1 Hz
                </button>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-semibold text-[#344054] mb-1">
                  Thời gian rót (giây)
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={editTimeText}
                  onChange={(e) => setEditTimeText(e.target.value)}
                  className="h-11 w-full border border-[#D0D5DD] rounded-xl px-3 font-mono text-base font-bold"
                />
              </div>
              <div>
                <label className="block font-semibold text-[#344054] mb-1">
                  Nhiệt độ rót (°C)
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={editTempText}
                  onChange={(e) => setEditTempText(e.target.value)}
                  className="h-11 w-full border border-[#D0D5DD] rounded-xl px-3 font-mono text-base font-bold"
                />
              </div>
            </div>

            <div className="text-xs">
              <label className="block font-semibold text-[#344054] mb-1">Mã mẻ nấu</label>
              <input
                value={editHeatText}
                onChange={(e) => setEditHeatText(e.target.value)}
                className="h-10 w-full border border-[#D0D5DD] rounded-xl px-3 font-mono"
              />
            </div>

            <div className="text-xs">
              <label className="block font-semibold text-[#344054] mb-1">Ghi chú bất thường</label>
              <textarea
                rows={2}
                value={editNoteText}
                onChange={(e) => setEditNoteText(e.target.value)}
                className="w-full border border-[#D0D5DD] rounded-xl px-3 py-2"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingCluster(null)}
                className="h-10 px-4 rounded-xl border border-[#D0D5DD] text-xs font-semibold"
              >
                Đóng
              </button>
              <button
                type="submit"
                className="h-10 px-5 rounded-xl bg-[#4F46E5] text-white text-xs font-bold inline-flex items-center gap-1"
              >
                <Pencil className="w-3.5 h-3.5" />
                Lưu
              </button>
            </div>
          </form>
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
    </div>
  );
};
