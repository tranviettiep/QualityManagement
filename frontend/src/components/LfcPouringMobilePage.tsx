import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeftRight,
  Check,
  Cpu,
  Edit3,
  Eye,
  Pencil,
  RefreshCw,
  Settings,
  Square,
  WifiOff,
  X,
} from 'lucide-react';
import { ErrorHelpLink } from './guide/ErrorHelpLink';
import { apiFetch } from '../api';
import {
  AuthSession,
  EdgePublicStatus,
  LfcFlaskClusterData,
  LfcFlaskData,
  LfcOfflineBatchSyncOut,
  ResolvedShift,
  ShiftItem,
  ThingsBoardShiftSyncResult,
} from '../types';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { VacuumCurveModal } from './VacuumCurveModal';

interface Props {
  session: AuthSession;
  initialFlaskId?: number | null;
  initialDate?: string | null;
  initialShiftCode?: string | null;
  onDateShiftChange?: (reportDate: string, shiftCode: string) => void;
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
const OVERRUN_THRESHOLD_SEC = 180;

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

interface FlaskTimerDisplayProps {
  startedAtMs: number;
  overrunThresholdSec?: number;
  onOverrun?: () => void;
  className?: string;
}

const FlaskTimerDisplay: React.FC<FlaskTimerDisplayProps> = ({
  startedAtMs,
  overrunThresholdSec = OVERRUN_THRESHOLD_SEC,
  onOverrun,
  className,
}) => {
  const safeStartMs = Number.isFinite(startedAtMs) ? startedAtMs : Date.now();
  const [elapsedSec, setElapsedSec] = useState<number>(() =>
    Math.max(0, (Date.now() - safeStartMs) / 1000),
  );
  const overrunFiredRef = useRef(false);
  const onOverrunRef = useRef(onOverrun);
  onOverrunRef.current = onOverrun;

  useEffect(() => {
    overrunFiredRef.current = false;
    const tick = () => {
      const sec = Math.max(0, (Date.now() - safeStartMs) / 1000);
      setElapsedSec(sec);
      if (sec > overrunThresholdSec && !overrunFiredRef.current) {
        overrunFiredRef.current = true;
        onOverrunRef.current?.();
      }
    };
    tick();
    const timerId = window.setInterval(tick, 500);
    return () => window.clearInterval(timerId);
  }, [safeStartMs, overrunThresholdSec]);

  return <span className={className}>{fmtElapsedCompact(elapsedSec)}</span>;
};

export const LfcPouringMobilePage: React.FC<Props> = ({
  session,
  initialFlaskId,
  initialDate,
  initialShiftCode,
  onDateShiftChange,
  onClearInitialFlask,
}) => {
  const canOperate = Boolean(session.permissions['lfc_ops.operate']);

  const [reportDate, setReportDate] = useState<string>(
    () => initialDate || new Date().toISOString().slice(0, 10),
  );
  const [shiftCode, setShiftCode] = useState<string>(
    () => initialShiftCode || 'DUC1_CA_DEM',
  );
  const reportDateRef = useRef(reportDate);
  const shiftCodeRef = useRef(shiftCode);
  reportDateRef.current = reportDate;
  shiftCodeRef.current = shiftCode;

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
  const [pumpSwitchTarget, setPumpSwitchTarget] = useState<LfcFlaskData | null>(null);
  useEscapeKey(pumpSwitchTarget !== null, () => setPumpSwitchTarget(null));
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Secondary settings drawer
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [pourTempText, setPourTempText] = useState<string>('');
  const [heatCodeText, setHeatCodeText] = useState<string>('');

  // Multi-flask concurrent timers keyed by flaskId
  const [activeTimers, setActiveTimers] = useState<Record<number, ActiveTimerState>>(() =>
    readStorageJson<Record<number, ActiveTimerState>>(ACTIVE_TIMERS_KEY, {}),
  );
  const [overrunMap, setOverrunMap] = useState<Record<number, string>>({});

  const [offlineQueue, setOfflineQueue] = useState<OfflineEventItem[]>(() =>
    readStorageJson<OfflineEventItem[]>(OFFLINE_QUEUE_KEY, []),
  );
  const offlineQueueRef = useRef<OfflineEventItem[]>(offlineQueue);
  const syncingQueueRef = useRef(false);
  const startingClusterIdsRef = useRef<Set<number>>(new Set());
  const stoppingClusterIdsRef = useRef<Set<number>>(new Set());

  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [syncingQueue, setSyncingQueue] = useState(false);
  const vibratedOverrunRef = useRef<Record<string, boolean>>({});

  // Quick edit / Read-only inspection modal for poured flask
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
  // Biểu đồ 1 Hz mở chồng lên hộp sửa nhanh: Esc chỉ đóng biểu đồ trước
  useEscapeKey(editingCluster !== null && chartTarget === null, () => setEditingCluster(null));

  const syncServerPouringTimers = useCallback((list: LfcFlaskData[]) => {
    const currentQueue = offlineQueueRef.current;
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
          currentQueue.every((q) => q.cluster_id !== next[f.id].clusterId)
        ) {
          delete next[f.id];
        }
      }

      if (currentQueue.length === 0) {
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
  }, []);

  const loadFlasks = useCallback(
    async (d: string, s: string) => {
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
    },
    [syncServerPouringTimers],
  );

  const enqueueOffline = useCallback((ev: OfflineEventItem) => {
    if (!offlineQueueRef.current.some((x) => x.client_event_id === ev.client_event_id)) {
      const nextSync = [...offlineQueueRef.current, ev];
      offlineQueueRef.current = nextSync;
      writeStorageJson(OFFLINE_QUEUE_KEY, nextSync);
    }
    setOfflineQueue((prev) => {
      if (prev.some((x) => x.client_event_id === ev.client_event_id)) {
        return prev;
      }
      const next = [...prev, ev];
      offlineQueueRef.current = next;
      writeStorageJson(OFFLINE_QUEUE_KEY, next);
      return next;
    });
  }, []);

  const flushOfflineQueue = useCallback(
    async (queueToFlush?: OfflineEventItem[]) => {
      const snapshot = queueToFlush ?? offlineQueueRef.current;
      if (snapshot.length === 0 || syncingQueueRef.current) return;
      syncingQueueRef.current = true;
      setSyncingQueue(true);
      try {
        const res = await apiFetch<LfcOfflineBatchSyncOut>('/api/lfc/events/batch-sync', {
          method: 'POST',
          body: JSON.stringify({ events: snapshot }),
        });
        const failedSet = new Set(res.failed_event_ids ?? []);
        const sentIds = new Set(snapshot.map((ev) => ev.client_event_id));
        const keepRemaining = (items: OfflineEventItem[]) =>
          items.filter(
            (ev) => !sentIds.has(ev.client_event_id) || failedSet.has(ev.client_event_id),
          );

        const nextRef = keepRemaining(offlineQueueRef.current);
        offlineQueueRef.current = nextRef;
        writeStorageJson(OFFLINE_QUEUE_KEY, nextRef);

        setOfflineQueue((prev) => {
          const nextState = keepRemaining(prev);
          offlineQueueRef.current = nextState;
          writeStorageJson(OFFLINE_QUEUE_KEY, nextState);
          return nextState;
        });

        await loadFlasks(reportDateRef.current, shiftCodeRef.current);
        if (res.errors.length > 0 || failedSet.size > 0) {
          setBanner({
            type: 'err',
            text: `Đồng bộ xong (${res.processed}), còn ${failedSet.size} lỗi: ${res.errors.join('; ')}`,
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
        syncingQueueRef.current = false;
        setSyncingQueue(false);
      }
    },
    [loadFlasks],
  );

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

      const d = initialDate || resolved?.report_date || reportDateRef.current;
      const s = initialShiftCode || resolved?.shift_code || shiftCodeRef.current;
      reportDateRef.current = d;
      shiftCodeRef.current = s;
      setReportDate(d);
      setShiftCode(s);
      onDateShiftChange?.(d, s);

      const onlineNow = typeof navigator === 'undefined' || navigator.onLine;
      if (onlineNow && offlineQueueRef.current.length > 0) {
        await flushOfflineQueue();
      } else {
        await loadFlasks(d, s);
      }

      if (initialFlaskId != null) {
        if (initialFlaskId > 0) setHighlightFlaskId(initialFlaskId);
        onClearInitialFlask?.();
      }
    };
    boot().catch((err) => setBanner({ type: 'err', text: (err as Error).message }));
  }, []);

  const didMountInitialSyncRef = useRef(false);
  useEffect(() => {
    if (!didMountInitialSyncRef.current) {
      didMountInitialSyncRef.current = true;
      return;
    }
    if (initialDate || initialShiftCode || initialFlaskId != null) {
      const d = initialDate || reportDateRef.current;
      const s = initialShiftCode || shiftCodeRef.current;
      if (initialDate) {
        reportDateRef.current = initialDate;
        setReportDate(initialDate);
      }
      if (initialShiftCode) {
        shiftCodeRef.current = initialShiftCode;
        setShiftCode(initialShiftCode);
      }
      if (initialFlaskId && initialFlaskId > 0) setHighlightFlaskId(initialFlaskId);
      loadFlasks(d, s).catch(console.error);
      onClearInitialFlask?.();
    }
  }, [initialFlaskId, initialDate, initialShiftCode]);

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
  }, []);

  const activeTimersList = useMemo(() => Object.values(activeTimers), [activeTimers]);

  // Clean overrunMap entries for timers that are no longer active
  useEffect(() => {
    setOverrunMap((prev) => {
      const next: Record<number, string> = {};
      let changed = false;
      for (const [k, iso] of Object.entries(prev)) {
        const fid = Number(k);
        const active = activeTimers[fid];
        if (active && active.startedAtIso === iso) {
          next[fid] = iso;
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [activeTimers]);

  const handleTimerOverrun = useCallback(
    (flaskId: number, clusterId: number, startedAtIso: string) => {
      const key = `${clusterId}:${startedAtIso}`;
      if (!vibratedOverrunRef.current[key]) {
        vibratedOverrunRef.current[key] = true;
        try {
          navigator.vibrate?.([300, 150, 300]);
        } catch {
          // ignore
        }
      }
      setOverrunMap((prev) =>
        prev[flaskId] === startedAtIso ? prev : { ...prev, [flaskId]: startedAtIso },
      );
    },
    [],
  );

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
    if (!canOperate || startingClusterIdsRef.current.has(cluster.id)) return;
    startingClusterIdsRef.current.add(cluster.id);
    const assignedPump = flask.pump_code || 1;
    const samePumpActiveCount = activeTimersList.filter(
      (t) => t.pumpCode === assignedPump && t.flaskId !== flask.id,
    ).length;
    const computedParallel = Math.min(200, Math.max(1, samePumpActiveCount + 1));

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
    } catch (err) {
      const offlineLike =
        (typeof navigator !== 'undefined' && !navigator.onLine) ||
        err instanceof TypeError ||
        /Failed to fetch|NetworkError|Load failed|HTTP 5\d\d/i.test(
          (err as Error)?.message || '',
        );
      if (offlineLike) {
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
      } else {
        setTimerForFlask(flask.id, null);
        setBanner({
          type: 'err',
          text: `Không thể bắt đầu rót Thùng #${flask.flask_no}: ${(err as Error).message}`,
        });
      }
    } finally {
      startingClusterIdsRef.current.delete(cluster.id);
    }
  };

  const handleStopFlaskTimer = async (timerToStop: ActiveTimerState) => {
    if (!canOperate || stoppingClusterIdsRef.current.has(timerToStop.clusterId)) return;
    stoppingClusterIdsRef.current.add(timerToStop.clusterId);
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
        text: `Mất kết nối — Đã lưu giờ Tắt Thùng #${timerToStop.flaskNo} vào hàng đợi Offline.`,
      });
    } finally {
      stoppingClusterIdsRef.current.delete(timerToStop.clusterId);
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
      setPumpSwitchTarget(null);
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

  const openClusterModal = (flaskNo: number, pouredCl: LfcFlaskClusterData) => {
    setEditingCluster({ flaskNo, cluster: pouredCl });
    setEditTimeText(pouredCl.pour_time_s != null ? String(pouredCl.pour_time_s) : '');
    setEditTempText(pouredCl.pour_temp_c != null ? String(pouredCl.pour_temp_c) : '');
    setEditHeatText(pouredCl.heat_code || '');
    setEditNoteText(pouredCl.anomaly_note || '');
  };

  const handleFlaskTileTap = (flask: LfcFlaskData) => {
    const activeTimer = activeTimers[flask.id];
    const pouringCl = flask.clusters.find((c) => c.status === 'POURING');
    if (activeTimer) {
      if (!canOperate) return;
      handleStopFlaskTimer(activeTimer).catch(console.error);
      return;
    }
    if (pouringCl) {
      if (!canOperate) return;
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
      if (!canOperate) return;
      handleStartFlask(flask, waitingCl).catch(console.error);
      return;
    }

    // Bug 4 fix: Read-only users can still open poured flask modal to inspect & view 1Hz chart
    const pouredCl = flask.clusters.find((c) => c.status === 'POURED');
    if (pouredCl) {
      openClusterModal(flask.flask_no, pouredCl);
    }
  };

  const handleSaveClusterEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canOperate || !editingCluster) return;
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
    if (!canOperate) return;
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

  const sortFlasksForMobile = useCallback(
    (list: LfcFlaskData[]): LfcFlaskData[] => {
      const rank = (f: LfcFlaskData): number => {
        if (
          activeTimers[f.id] ||
          f.status === 'POURING' ||
          f.clusters.some((c) => c.status === 'POURING')
        ) {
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
    },
    [activeTimers],
  );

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
    [visibleFlasks, sortFlasksForMobile],
  );
  const pump2Flasks = useMemo(
    () => sortFlasksForMobile(visibleFlasks.filter((f) => f.pump_code === 2)),
    [visibleFlasks, sortFlasksForMobile],
  );

  const overrunTimers = useMemo(
    () => activeTimersList.filter((t) => overrunMap[t.flaskId] === t.startedAtIso),
    [activeTimersList, overrunMap],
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
        className="rounded-2xl border-2 p-3 sm:p-4 space-y-3"
        style={{
          backgroundColor: isP1 ? 'var(--vico-info-soft)' : 'var(--vico-warning-soft)',
          borderColor: isP1 ? 'var(--vico-info)' : 'var(--vico-warning)',
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span
              className="px-3 py-1 rounded-lg text-xs font-extrabold tracking-wide text-white"
              style={{
                backgroundColor: isP1 ? '#1D4ED8' : '#C2410C',
              }}
            >
              BƠM {zonePump}
            </span>
            <span
              className="text-xs font-semibold"
              style={{ color: 'var(--vico-text-secondary)' }}
            >
              {runningCount > 0 ? `${runningCount} đang rót · ` : ''}
              {waitingCount} chờ rót
            </span>
          </div>
          <span
            className="text-[11px] font-medium"
            style={{ color: 'var(--vico-text-muted)' }}
          >
            {canOperate ? 'Chạm vào thùng để Bật / Tắt' : 'Chạm thùng đã rót để xem biểu đồ 1 Hz'}
          </span>
        </div>

        {list.length === 0 ? (
          <div
            className="rounded-xl border border-dashed p-4 text-center text-xs"
            style={{
              backgroundColor: 'var(--vico-bg-surface)',
              borderColor: 'var(--vico-border-strong)',
              color: 'var(--vico-text-muted)',
            }}
          >
            Chưa có thùng nào ở khu Bơm {zonePump}.
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2.5 sm:gap-3">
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
              const runningStartMs = tmr
                ? tmr.startedAtMs
                : pouringCl?.pour_start_at
                  ? new Date(pouringCl.pour_start_at).getTime()
                  : Date.now();
              const runningClusterId = tmr?.clusterId ?? pouringCl?.id ?? f.id;
              const runningStartedIso =
                tmr?.startedAtIso ?? pouringCl?.pour_start_at ?? new Date(runningStartMs).toISOString();
              const otherPump = isP1 ? 2 : 1;

              // Waiting card with direct 1-tap pour AND separate glove-friendly pump switch button
              if (isWaiting) {
                return (
                  <div
                    key={f.id}
                    className={`rounded-2xl border-2 overflow-hidden flex flex-col transition select-none ${
                      isHighlighted ? 'ring-4 ring-offset-1' : ''
                    }`}
                    style={{
                      backgroundColor: 'var(--vico-bg-surface)',
                      borderColor: 'var(--vico-primary)',
                      color: 'var(--vico-text-primary)',
                      boxShadow: 'var(--vico-shadow-sm)',
                    }}
                  >
                    <button
                      type="button"
                      disabled={!canOperate || isSwitching}
                      onClick={() => handleFlaskTileTap(f)}
                      className="flex-1 min-h-[104px] p-2.5 flex flex-col items-center justify-between text-center transition active:scale-[0.98] disabled:opacity-60"
                    >
                      <div
                        className="w-full flex items-center justify-between text-[11px] font-bold"
                        style={{ color: 'var(--vico-text-muted)' }}
                      >
                        <span>Thùng</span>
                        <span style={{ color: 'var(--vico-primary-text)' }}>Chờ rót</span>
                      </div>

                      <div className="text-3xl sm:text-4xl font-black font-mono leading-none my-0.5 tabular-nums">
                        {f.flask_no}
                      </div>

                      <div
                        className="w-full text-[11px] font-semibold whitespace-normal break-words leading-snug"
                        style={{ color: 'var(--vico-text-secondary)' }}
                      >
                        {prodName}
                      </div>
                    </button>

                    {canOperate && !locked && (
                      <button
                        type="button"
                        disabled={isSwitching}
                        onClick={() => setPumpSwitchTarget(f)}
                        className="min-h-[44px] w-full px-2 border-t text-xs font-bold inline-flex items-center justify-center gap-1 transition active:opacity-80 disabled:opacity-50"
                        style={{
                          backgroundColor: 'var(--vico-bg-elevated)',
                          borderColor: 'var(--vico-border)',
                          color: 'var(--vico-text-secondary)',
                        }}
                      >
                        <ArrowLeftRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>Đổi Bơm {otherPump}</span>
                      </button>
                    )}
                  </div>
                );
              }

              const tileDisabled = isPoured ? isSwitching : !canOperate || isSwitching;

              return (
                <button
                  key={f.id}
                  type="button"
                  disabled={tileDisabled}
                  onClick={() => handleFlaskTileTap(f)}
                  className={`min-h-[116px] rounded-2xl border-2 p-2.5 flex flex-col items-center justify-between text-center transition active:scale-[0.97] select-none relative ${
                    isHighlighted ? 'ring-4 ring-offset-1' : ''
                  }`}
                  style={
                    isRunning
                      ? {
                          backgroundColor: '#DC2626',
                          borderColor: '#991B1B',
                          color: '#FFFFFF',
                          boxShadow: 'var(--vico-shadow-md)',
                        }
                      : isPoured
                        ? {
                            backgroundColor: 'var(--vico-success-soft)',
                            borderColor: 'var(--vico-success)',
                            color: 'var(--vico-success-text)',
                          }
                        : {
                            backgroundColor: 'var(--vico-bg-muted)',
                            borderColor: 'var(--vico-border)',
                            color: 'var(--vico-text-muted)',
                          }
                  }
                >
                  <div className="w-full flex items-center justify-between text-[11px] font-bold opacity-90">
                    <span>Thùng</span>
                    {isRunning ? (
                      <span className="inline-flex items-center gap-1 text-[11px]">● Đang rót</span>
                    ) : isPoured ? (
                      <Check className="w-3.5 h-3.5" aria-hidden="true" />
                    ) : (
                      <span>Chờ</span>
                    )}
                  </div>

                  <div className="text-3xl sm:text-4xl font-black font-mono leading-none my-0.5 tabular-nums">
                    {f.flask_no}
                  </div>

                  <div className="w-full space-y-0.5">
                    {isRunning ? (
                      <>
                        <div className="text-sm font-mono font-black bg-black/25 rounded-md px-1.5 py-0.5 tabular-nums">
                          <FlaskTimerDisplay
                            startedAtMs={runningStartMs}
                            onOverrun={() =>
                              handleTimerOverrun(f.id, runningClusterId, runningStartedIso)
                            }
                          />
                        </div>
                        <div className="text-[11px] font-bold opacity-95">
                          {canOperate ? 'Chạm để tắt' : 'Đang rót'}
                        </div>
                      </>
                    ) : isPoured ? (
                      <div className="space-y-0.5">
                        <div className="text-[11px] font-bold whitespace-normal break-words leading-snug">
                          Xong · {pouredCl?.pour_time_s ?? '—'}s
                        </div>
                        <div className="text-[10.5px] font-medium whitespace-normal break-words leading-snug opacity-90">
                          {prodName}
                        </div>
                      </div>
                    ) : (
                      <div className="text-[11px] font-semibold whitespace-normal break-words leading-snug opacity-85">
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
    <div className="space-y-3 w-full">
      {/* Thanh tiêu đề siêu gọn */}
      <div
        className="rounded-2xl border p-3 flex flex-wrap items-center justify-between gap-2"
        style={{
          backgroundColor: 'var(--vico-bg-surface)',
          borderColor: 'var(--vico-border)',
          boxShadow: 'var(--vico-shadow-sm)',
        }}
      >
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1
              className="text-lg font-extrabold"
              style={{ color: 'var(--vico-text-primary)' }}
            >
              Bãi rót LFC
            </h1>
            {!isOnline && (
              <span
                className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold border"
                style={{
                  backgroundColor: 'var(--vico-danger-soft)',
                  borderColor: 'var(--vico-danger)',
                  color: 'var(--vico-danger-text)',
                }}
              >
                <WifiOff className="w-3 h-3" aria-hidden="true" /> Offline
              </span>
            )}
            {offlineQueue.length > 0 && (
              <div className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => flushOfflineQueue()}
                  disabled={syncingQueue}
                  className="min-h-[36px] px-2.5 py-1 rounded-full text-[11px] font-bold border"
                  style={{
                    backgroundColor: 'var(--vico-warning-soft)',
                    borderColor: 'var(--vico-warning)',
                    color: 'var(--vico-warning-text)',
                  }}
                >
                  {syncingQueue ? 'Đang gửi...' : `${offlineQueue.length} chờ đồng bộ`}
                </button>
                <button
                  type="button"
                  title="Xóa hàng đợi đồng bộ bị kẹt"
                  onClick={() => {
                    offlineQueueRef.current = [];
                    writeStorageJson(OFFLINE_QUEUE_KEY, []);
                    setOfflineQueue([]);
                    setBanner(null);
                  }}
                  className="min-h-[36px] px-2 py-1 rounded-full text-[11px] font-semibold border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
                >
                  Xóa hàng đợi lỗi
                </button>
              </div>
            )}
          </div>
          <div
            className="text-xs whitespace-normal break-words leading-snug"
            style={{ color: 'var(--vico-text-muted)' }}
          >
            {currentShiftLabel} · {reportDate}
            {edgeStatus?.tb_enabled ? ' · TB Online' : ''}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setSettingsOpen((v) => !v)}
            aria-expanded={settingsOpen}
            title="Cài đặt ca, lọc thùng, nhiệt độ, mẻ nấu"
            className={`min-h-[44px] min-w-[44px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition ${
              settingsOpen ? 'vico-btn-tonal' : 'vico-btn-secondary'
            }`}
          >
            <Settings className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Cài đặt</span>
          </button>
        </div>
      </div>

      {/* Ngăn kéo cài đặt phụ */}
      {settingsOpen && (
        <div
          className="rounded-2xl border p-3.5 space-y-3"
          style={{
            backgroundColor: 'var(--vico-bg-surface)',
            borderColor: 'var(--vico-primary)',
            boxShadow: 'var(--vico-shadow-sm)',
          }}
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
            <div>
              <label
                className="block font-semibold mb-1"
                style={{ color: 'var(--vico-text-secondary)' }}
              >
                Ngày báo cáo
              </label>
              <input
                type="date"
                value={reportDate}
                onChange={(e) => {
                  const d = e.target.value;
                  reportDateRef.current = d;
                  setReportDate(d);
                  onDateShiftChange?.(d, shiftCode);
                  loadFlasks(d, shiftCode).catch(console.error);
                }}
                className="h-11 w-full border rounded-lg px-2.5"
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
                Ca sản xuất
              </label>
              <select
                value={shiftCode}
                onChange={(e) => {
                  const s = e.target.value;
                  shiftCodeRef.current = s;
                  setShiftCode(s);
                  onDateShiftChange?.(reportDate, s);
                  loadFlasks(reportDate, s).catch(console.error);
                }}
                className="h-11 w-full border rounded-lg px-2.5"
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
            <div>
              <label
                className="block font-semibold mb-1"
                style={{ color: 'var(--vico-text-secondary)' }}
              >
                Nhiệt độ rót mặc định (°C)
              </label>
              <input
                type="text"
                inputMode="decimal"
                value={pourTempText}
                onChange={(e) => setPourTempText(e.target.value)}
                placeholder="VD: 1580"
                className="h-11 w-full border rounded-lg px-2.5 font-mono"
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
                Mã mẻ nấu mặc định
              </label>
              <input
                type="text"
                value={heatCodeText}
                onChange={(e) => setHeatCodeText(e.target.value)}
                placeholder="VD: ME-01"
                className="h-11 w-full border rounded-lg px-2.5 font-mono"
                style={{
                  backgroundColor: 'var(--vico-bg-canvas)',
                  borderColor: 'var(--vico-border-strong)',
                  color: 'var(--vico-text-primary)',
                }}
              />
            </div>
          </div>

          <div
            className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t"
            style={{ borderColor: 'var(--vico-border)' }}
          >
            <div
              className="inline-flex rounded-xl p-1 gap-1 text-xs"
              style={{ backgroundColor: 'var(--vico-bg-muted)' }}
            >
              <button
                type="button"
                onClick={() => setFilterMode('ACTIVE')}
                className="min-h-[44px] px-3 rounded-lg font-semibold transition"
                style={
                  filterMode === 'ACTIVE'
                    ? {
                        backgroundColor: 'var(--vico-bg-surface)',
                        color: 'var(--vico-primary-text)',
                        boxShadow: 'var(--vico-shadow-sm)',
                      }
                    : { color: 'var(--vico-text-muted)' }
                }
              >
                Đang &amp; Chờ rót
              </button>
              <button
                type="button"
                onClick={() => setFilterMode('ALL')}
                className="min-h-[44px] px-3 rounded-lg font-semibold transition"
                style={
                  filterMode === 'ALL'
                    ? {
                        backgroundColor: 'var(--vico-bg-surface)',
                        color: 'var(--vico-primary-text)',
                        boxShadow: 'var(--vico-shadow-sm)',
                      }
                    : { color: 'var(--vico-text-muted)' }
                }
              >
                Tất cả ({flasks.length})
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => loadFlasks(reportDate, shiftCode)}
                className="min-h-[44px] px-3.5 rounded-xl vico-btn-secondary text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                Làm mới
              </button>
              {canOperate && (
                <button
                  type="button"
                  disabled={syncingTbReport}
                  onClick={handleOneClickShiftSync}
                  className="min-h-[44px] px-3.5 rounded-xl vico-btn-primary text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Cpu className={`w-3.5 h-3.5 ${syncingTbReport ? 'animate-spin' : ''}`} />
                  {syncingTbReport ? 'Đang lấy TB...' : 'Lấy TB → BC Ca'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Thông báo thao tác */}
      {banner && (
        <div
          className="p-3 rounded-xl border text-xs font-semibold flex items-center justify-between gap-2"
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
          <span>
            {banner.text}
            {banner.type === 'err' && <ErrorHelpLink message={banner.text} />}
          </span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            aria-label="Đóng thông báo"
            className="min-w-[44px] min-h-[44px] -mr-1.5 rounded-lg inline-flex items-center justify-center shrink-0 hover:bg-black/5 dark:hover:bg-white/10 transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Cảnh báo quá thời gian */}
      {overrunTimers.length > 0 && (
        <div
          className="rounded-xl border-2 p-3 flex items-center gap-2 text-xs font-bold animate-pulse"
          style={{
            backgroundColor: 'var(--vico-danger-soft)',
            borderColor: 'var(--vico-danger)',
            color: 'var(--vico-danger-text)',
          }}
        >
          <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>
            Cảnh báo: {overrunTimers.map((t) => `Thùng #${t.flaskNo}`).join(', ')} đã rót quá 3 phút — bấm Tắt nếu đã rót xong!
          </span>
        </div>
      )}

      {/* Thanh ghim các thùng đang rót (1 chạm tắt ngay - nút TẮT >= 48px cho tay đeo găng) */}
      {activeTimersList.length > 0 && (
        <div
          className="rounded-2xl text-white p-3 space-y-2 shadow-md"
          style={{ backgroundColor: '#7F1D1D' }}
        >
          <div className="text-xs font-bold text-[#FECACA]">
            Đang rót ({activeTimersList.length} thùng)
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {activeTimersList.map((tmr) => (
              <div
                key={tmr.flaskId}
                className="rounded-xl bg-black/25 px-3 py-2 flex items-center justify-between gap-2"
              >
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-extrabold whitespace-normal break-words leading-snug">
                    Thùng #{tmr.flaskNo} · Bơm {tmr.pumpCode}
                  </div>
                  <div className="text-[11px] text-[#FECACA] whitespace-normal break-words leading-snug">
                    {tmr.productName}
                  </div>
                </div>
                <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
                  <FlaskTimerDisplay
                    startedAtMs={tmr.startedAtMs}
                    className="font-mono text-base sm:text-lg font-black tabular-nums"
                  />
                  <button
                    type="button"
                    disabled={!canOperate}
                    onClick={() => handleStopFlaskTimer(tmr)}
                    className="h-12 min-w-[78px] sm:min-w-[88px] px-3 sm:px-4 rounded-xl bg-[#F04438] hover:bg-[#D92D20] text-white text-sm font-extrabold inline-flex items-center justify-center gap-1.5 shadow-sm transition active:scale-[0.97] disabled:opacity-50"
                  >
                    <Square className="w-4 h-4 fill-current shrink-0" aria-hidden="true" />
                    <span>TẮT</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 2 KHU RÓT CHÍNH: BƠM 1 & BƠM 2 */}
      {renderPumpZone(1, pump1Flasks)}
      {renderPumpZone(2, pump2Flasks)}

      {/* Modal/Popover chuyển bơm cho thùng chờ rót */}
      {pumpSwitchTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-2xs flex items-center justify-center p-3 sm:p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setPumpSwitchTarget(null)}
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
              <h3 className="text-base font-bold flex items-center gap-2 whitespace-normal break-words leading-snug min-w-0 flex-1">
                <ArrowLeftRight className="w-4 h-4 shrink-0" style={{ color: 'var(--vico-primary)' }} />
                <span>Đổi bơm Thùng #{pumpSwitchTarget.flask_no}</span>
              </h3>
              <button
                type="button"
                onClick={() => setPumpSwitchTarget(null)}
                title="Đóng"
                aria-label="Đóng hộp thoại"
                className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 sm:w-8 sm:h-8 rounded-lg border inline-flex items-center justify-center shrink-0 vico-btn-secondary"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div
              className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-5 py-4 space-y-1 text-xs"
              style={{ color: 'var(--vico-text-secondary)' }}
            >
              <div className="whitespace-normal break-words">
                Sản phẩm:{' '}
                <strong style={{ color: 'var(--vico-text-primary)' }}>
                  {pumpSwitchTarget.clusters[0]?.product_name_snapshot || 'Chưa gán SP'}
                </strong>
              </div>
              <div>
                Hiện tại đang gán ở:{' '}
                <strong style={{ color: 'var(--vico-text-primary)' }}>
                  Bơm {pumpSwitchTarget.pump_code || 1}
                </strong>
              </div>
            </div>

            <div
              className="shrink-0 px-4 sm:px-5 py-3 border-t flex flex-col gap-2"
              style={{ borderColor: 'var(--vico-border)' }}
            >
              <button
                type="button"
                disabled={switchingPumpFlaskId === pumpSwitchTarget.id}
                onClick={() => handleSwitchFlaskPump(pumpSwitchTarget)}
                className="min-h-[48px] w-full px-4 rounded-xl vico-btn-primary text-sm font-bold inline-flex items-center justify-center gap-2"
              >
                <ArrowLeftRight className="w-4 h-4" />
                <span>
                  {switchingPumpFlaskId === pumpSwitchTarget.id
                    ? 'Đang chuyển...'
                    : `Chuyển sang Bơm ${(pumpSwitchTarget.pump_code || 1) === 1 ? 2 : 1}`}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setPumpSwitchTarget(null)}
                className="min-h-[44px] w-full px-4 rounded-xl vico-btn-secondary text-xs font-semibold"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal sửa nhanh / xem (Read-Only) đường cong 1 Hz khi chạm thùng đã rót */}
      {editingCluster && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-2xs flex items-center justify-center p-3 sm:p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setEditingCluster(null)}
        >
          <form
            onSubmit={handleSaveClusterEdit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md max-h-[92dvh] flex flex-col rounded-2xl border shadow-2xl overflow-hidden"
            style={{
              backgroundColor: 'var(--vico-bg-surface)',
              borderColor: 'var(--vico-border)',
              color: 'var(--vico-text-primary)',
            }}
          >
            <div
              className="shrink-0 flex items-start justify-between gap-2 border-b px-4 sm:px-5 py-3.5"
              style={{ borderColor: 'var(--vico-border)' }}
            >
              <div className="min-w-0 flex flex-wrap items-center gap-2 pt-1">
                {canOperate ? (
                  <Edit3 className="w-4 h-4 shrink-0" style={{ color: 'var(--vico-primary)' }} />
                ) : (
                  <Eye className="w-4 h-4 shrink-0" style={{ color: 'var(--vico-primary)' }} />
                )}
                <h3 className="text-base font-bold whitespace-normal break-words leading-snug">
                  Thùng #{editingCluster.flaskNo} — {editingCluster.cluster.product_name_snapshot}
                </h3>
                {!canOperate && (
                  <span
                    className="shrink-0 px-2 py-0.5 rounded-full text-[11px] font-semibold"
                    style={{
                      backgroundColor: 'var(--vico-bg-muted)',
                      color: 'var(--vico-text-muted)',
                    }}
                  >
                    Chỉ xem
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setEditingCluster(null)}
                aria-label="Đóng hộp thoại"
                className="min-w-[44px] min-h-[44px] rounded-xl inline-flex items-center justify-center shrink-0 vico-btn-secondary"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-3.5">

            {editingCluster.cluster.vacuum_batch_id && (
              <div
                className="p-2.5 rounded-xl border flex flex-wrap items-center justify-between gap-2 text-xs"
                style={{
                  backgroundColor: 'var(--vico-primary-soft)',
                  borderColor: 'var(--vico-primary)',
                  color: 'var(--vico-primary-text)',
                }}
              >
                <span className="font-mono font-semibold inline-flex flex-wrap items-center gap-1.5">
                  <span>
                    {editingCluster.cluster.vacuum_actual_min_kgcm2 != null
                      ? `Áp suất: -${editingCluster.cluster.vacuum_actual_min_kgcm2} ÷ -${editingCluster.cluster.vacuum_actual_max_kgcm2 ?? editingCluster.cluster.vacuum_actual_min_kgcm2} kg/cm²`
                      : 'Đã gắn mẻ chân không 1 Hz'}
                  </span>
                  {editingCluster.cluster.vacuum_source === 'P_SAND' && (
                    <span
                      className="inline-flex items-center px-1.5 py-0.5 rounded font-sans text-[10px] font-semibold"
                      style={{
                        backgroundColor: 'var(--vico-success-soft)',
                        color: 'var(--vico-success-text)',
                      }}
                    >
                      Cát
                    </span>
                  )}
                  {editingCluster.cluster.vacuum_source === 'P_SOURCE' && (
                    <span
                      className="inline-flex items-center px-1.5 py-0.5 rounded font-sans text-[10px] font-semibold"
                      style={{
                        backgroundColor: 'var(--vico-warning-soft)',
                        color: 'var(--vico-warning-text)',
                      }}
                    >
                      Nguồn
                    </span>
                  )}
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
                  className="min-h-[44px] px-3 rounded-lg vico-btn-secondary text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <Activity className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Biểu đồ 1 Hz</span>
                </button>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label
                  className="block font-semibold mb-1"
                  style={{ color: 'var(--vico-text-secondary)' }}
                >
                  Thời gian rót (giây)
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  disabled={!canOperate}
                  value={editTimeText}
                  onChange={(e) => setEditTimeText(e.target.value)}
                  className="h-11 w-full border rounded-xl px-3 font-mono text-base font-bold disabled:opacity-70"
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
                  Nhiệt độ rót (°C)
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  disabled={!canOperate}
                  value={editTempText}
                  onChange={(e) => setEditTempText(e.target.value)}
                  className="h-11 w-full border rounded-xl px-3 font-mono text-base font-bold disabled:opacity-70"
                  style={{
                    backgroundColor: 'var(--vico-bg-canvas)',
                    borderColor: 'var(--vico-border-strong)',
                    color: 'var(--vico-text-primary)',
                  }}
                />
              </div>
            </div>

            <div className="text-xs">
              <label
                className="block font-semibold mb-1"
                style={{ color: 'var(--vico-text-secondary)' }}
              >
                Mã mẻ nấu
              </label>
              <input
                disabled={!canOperate}
                value={editHeatText}
                onChange={(e) => setEditHeatText(e.target.value)}
                className="h-11 w-full border rounded-xl px-3 font-mono disabled:opacity-70"
                style={{
                  backgroundColor: 'var(--vico-bg-canvas)',
                  borderColor: 'var(--vico-border-strong)',
                  color: 'var(--vico-text-primary)',
                }}
              />
            </div>

            <div className="text-xs">
              <label
                className="block font-semibold mb-1"
                style={{ color: 'var(--vico-text-secondary)' }}
              >
                Ghi chú bất thường
              </label>
              <textarea
                rows={2}
                disabled={!canOperate}
                value={editNoteText}
                onChange={(e) => setEditNoteText(e.target.value)}
                className="w-full border rounded-xl px-3 py-2 disabled:opacity-70"
                style={{
                  backgroundColor: 'var(--vico-bg-canvas)',
                  borderColor: 'var(--vico-border-strong)',
                  color: 'var(--vico-text-primary)',
                }}
              />
            </div>

            </div>

            <div
              className="shrink-0 px-4 sm:px-5 py-3 border-t flex flex-col-reverse sm:flex-row sm:justify-end gap-2"
              style={{
                backgroundColor: 'var(--vico-bg-elevated)',
                borderColor: 'var(--vico-border)',
              }}
            >
              <button
                type="button"
                onClick={() => setEditingCluster(null)}
                className="min-h-[44px] w-full sm:w-auto px-4 rounded-xl vico-btn-secondary text-xs font-semibold"
              >
                Đóng
              </button>
              {canOperate && (
                <button
                  type="submit"
                  className="min-h-[44px] w-full sm:w-auto px-5 rounded-xl vico-btn-primary text-xs font-bold inline-flex items-center justify-center gap-1.5"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  Lưu
                </button>
              )}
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
