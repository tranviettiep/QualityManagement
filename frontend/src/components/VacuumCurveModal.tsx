import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Clock,
  Gauge,
  X,
} from 'lucide-react';
import { apiFetch } from '../api';
import { VacuumBatchDetail, VacuumSamplePoint } from '../types';
import { useEscapeKey } from '../hooks/useEscapeKey';

interface Props {
  open: boolean;
  batchId: number | null;
  highlightStartAt?: string | null;
  highlightEndAt?: string | null;
  specMinKgcm2?: number | null;
  specMaxKgcm2?: number | null;
  titleHint?: string | null;
  onClose: () => void;
}

function fmtTimeHms(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(11, 19) || iso;
  return d.toLocaleTimeString('vi-VN', { hour12: false });
}

function fmtSignedKgcm2(val: number | null | undefined): string {
  if (val == null || !Number.isFinite(val)) return '—';
  return `${val.toFixed(3)} kg/cm²`;
}

export const VacuumCurveModal: React.FC<Props> = ({
  open,
  batchId,
  highlightStartAt,
  highlightEndAt,
  specMinKgcm2,
  specMaxKgcm2,
  titleHint,
  onClose,
}) => {
  const [detail, setDetail] = useState<VacuumBatchDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showDeltaP, setShowDeltaP] = useState(false);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  useEscapeKey(open, onClose);

  const [isDark, setIsDark] = useState<boolean>(() =>
    typeof document !== 'undefined' && document.documentElement.classList.contains('dark'),
  );
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 640 : false,
  );

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const syncTheme = () => setIsDark(document.documentElement.classList.contains('dark'));
    syncTheme();
    const obs = new MutationObserver(syncTheme);
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(max-width: 639px)');
    const syncVp = () => setIsMobileViewport(mq.matches);
    syncVp();
    mq.addEventListener('change', syncVp);
    return () => mq.removeEventListener('change', syncVp);
  }, []);

  useEffect(() => {
    if (!open || !batchId) return;
    setLoading(true);
    setError(null);
    setHoverIdx(null);
    apiFetch<VacuumBatchDetail>(`/api/vacuum/batches/${batchId}`)
      .then(setDetail)
      .catch((err) => setError((err as Error).message))
      .finally(() => setLoading(false));
  }, [open, batchId]);

  const chart = useMemo(() => {
    const samples = detail?.samples || [];
    const W = isMobileViewport ? 420 : 820;
    const H = isMobileViewport ? 240 : 310;
    const padL = isMobileViewport ? 46 : 62;
    const padR = isMobileViewport ? 14 : 20;
    const padT = isMobileViewport ? 22 : 24;
    const padB = isMobileViewport ? 30 : 34;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    if (samples.length === 0) {
      return { W, H, padL, padR, padT, padB, plotW, plotH, samples, yMin: -0.8, yMax: 0.1 };
    }

    const allVals: number[] = [];
    for (const s of samples) {
      if (s.p_sand_kgcm2 != null) allVals.push(s.p_sand_kgcm2);
      if (s.p_source_kgcm2 != null) allVals.push(s.p_source_kgcm2);
      if (showDeltaP && s.delta_p_kgcm2 != null) allVals.push(s.delta_p_kgcm2);
    }
    if (specMinKgcm2 != null) allVals.push(-Math.abs(specMinKgcm2));
    if (specMaxKgcm2 != null) allVals.push(-Math.abs(specMaxKgcm2));

    const rawMin = allVals.length ? Math.min(...allVals) : -0.8;
    const rawMax = allVals.length ? Math.max(...allVals) : 0.05;
    const yMin = Math.min(-0.7, Math.floor((rawMin - 0.05) * 10) / 10);
    const yMax = Math.max(0.05, Math.ceil((rawMax + 0.05) * 10) / 10);

    return { W, H, padL, padR, padT, padB, plotW, plotH, samples, yMin, yMax };
  }, [detail, showDeltaP, specMinKgcm2, specMaxKgcm2, isMobileViewport]);

  if (!open) return null;

  const samples = chart.samples;
  const maxSeq = samples.length > 1 ? samples[samples.length - 1].seq_sec || samples.length - 1 : 1;
  const xForIdx = (idx: number) => {
    if (samples.length <= 1) return chart.padL + chart.plotW / 2;
    const s = samples[idx];
    const ratio = maxSeq > 0 ? s.seq_sec / maxSeq : idx / (samples.length - 1);
    return chart.padL + Math.max(0, Math.min(1, ratio)) * chart.plotW;
  };
  const xForIso = (iso: string | null | undefined): number | null => {
    if (!iso || samples.length === 0) return null;
    const tTarget = new Date(iso).getTime();
    const t0 = new Date(samples[0].recorded_at).getTime();
    const t1 = new Date(samples[samples.length - 1].recorded_at).getTime();
    if (!Number.isFinite(tTarget) || !Number.isFinite(t0) || !Number.isFinite(t1) || t1 <= t0) {
      return null;
    }
    const r = Math.max(0, Math.min(1, (tTarget - t0) / (t1 - t0)));
    return chart.padL + r * chart.plotW;
  };
  const yForVal = (val: number) => {
    const span = chart.yMax - chart.yMin || 1;
    const ratio = (val - chart.yMin) / span;
    return chart.padT + (1 - ratio) * chart.plotH;
  };

  const buildPolyline = (pick: (s: VacuumSamplePoint) => number | null): string => {
    const pts: string[] = [];
    samples.forEach((s, idx) => {
      const v = pick(s);
      if (v != null && Number.isFinite(v)) {
        pts.push(`${xForIdx(idx).toFixed(1)},${yForVal(v).toFixed(1)}`);
      }
    });
    return pts.join(' ');
  };

  const updateHoverByClientX = (clientX: number, svgEl: SVGSVGElement) => {
    if (samples.length === 0) return;
    const rect = svgEl.getBoundingClientRect();
    if (rect.width <= 0) return;
    const relX = ((clientX - rect.left) / rect.width) * chart.W;
    let best = 0;
    let bestDist = Infinity;
    for (let i = 0; i < samples.length; i++) {
      const d = Math.abs(xForIdx(i) - relX);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    }
    setHoverIdx(best);
  };

  const sandPts = buildPolyline((s) => s.p_sand_kgcm2);
  const srcPts = buildPolyline((s) => s.p_source_kgcm2);
  const dpPts = showDeltaP ? buildPolyline((s) => s.delta_p_kgcm2) : '';
  const hasSandData = samples.some((s) => s.p_sand_kgcm2 != null);
  const srcValidVals = samples
    .map((s) => s.p_source_kgcm2)
    .filter((v): v is number => v != null && Number.isFinite(v));
  const fallbackSrcPeak = srcValidVals.length ? Math.min(...srcValidVals) : null;
  const fallbackSrcWorstDip = srcValidVals.length ? Math.max(...srcValidVals) : null;
  const fallbackSrcAvg = srcValidVals.length
    ? srcValidVals.reduce((a, b) => a + b, 0) / srcValidVals.length
    : null;

  const hoveredSample = hoverIdx != null && samples[hoverIdx] ? samples[hoverIdx] : null;
  const batch = detail?.batch;
  const alarms = samples.filter(
    (s) =>
      s.status_word !== 0 &&
      s.alarm_text &&
      s.alarm_text !== 'Bình thường' &&
      s.alarm_text !== 'Đang ghi',
  );

  // Xác định spec từ product trên linked_clusters nếu props không truyền
  const firstLinked = detail?.linked_clusters?.[0];
  const effSpecMin = specMinKgcm2 ?? firstLinked?.vacuum_min_req_kgcm2 ?? null;
  const effSpecMax = specMaxKgcm2 ?? firstLinked?.vacuum_max_req_kgcm2 ?? null;

  const yTicks: number[] = [];
  const step = 0.1;
  for (let v = Math.ceil(chart.yMin * 10) / 10; v <= chart.yMax + 1e-6; v += step) {
    yTicks.push(Number(v.toFixed(1)));
  }

  const xTickRatios = isMobileViewport ? [0, 0.5, 1] : [0, 0.25, 0.5, 0.75, 1];
  const gridZeroStroke = isDark ? '#484F58' : '#94A3B8';
  const gridRegularStroke = isDark ? '#262C36' : '#E2E8F0';
  const axisTextColor = 'var(--vico-text-muted)';
  const primaryColor = 'var(--vico-primary)';
  const successColor = 'var(--vico-success)';
  const warningColor = 'var(--vico-warning)';

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-2xs flex items-center justify-center p-2.5 sm:p-5"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <div
        className="w-full max-w-5xl max-h-[92dvh] flex flex-col overflow-hidden rounded-2xl border"
        style={{
          backgroundColor: 'var(--vico-bg-surface)',
          borderColor: 'var(--vico-border)',
          color: 'var(--vico-text-primary)',
          boxShadow: 'var(--vico-shadow-md)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="shrink-0 flex items-start justify-between gap-3 border-b px-3.5 sm:px-6 py-3 sm:py-4"
          style={{ borderColor: 'var(--vico-border)' }}
        >
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Activity className="w-5 h-5 shrink-0" style={{ color: 'var(--vico-primary)' }} />
              <h2
                className="text-base sm:text-lg font-bold whitespace-normal break-words leading-snug"
                style={{ color: 'var(--vico-text-primary)' }}
              >
                Biểu đồ Chân không LFC 1 Hz (kg/cm²)
              </h2>
              {batch && (
                <span
                  className="px-2.5 py-0.5 rounded-full text-xs font-mono font-semibold whitespace-normal break-words"
                  style={{
                    backgroundColor: 'var(--vico-primary-soft)',
                    color: 'var(--vico-primary-text)',
                  }}
                >
                  Thùng #{batch.flask_no} · {batch.pump_label || `Bơm ${batch.pump_code}`} · Hút // {batch.parallel_flasks}
                </span>
              )}
            </div>
            {titleHint && (
              <p
                className="text-xs mt-1 whitespace-normal break-words leading-snug"
                style={{ color: 'var(--vico-text-muted)' }}
              >
                {titleHint}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng biểu đồ chân không"
            className="min-w-[44px] min-h-[44px] rounded-xl vico-btn-secondary inline-flex items-center justify-center shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-3.5 sm:p-6 space-y-4">

        {loading ? (
          <div
            className="py-12 text-center text-sm"
            style={{ color: 'var(--vico-text-muted)' }}
          >
            Đang tải chuỗi dữ liệu 1 Hz...
          </div>
        ) : error ? (
          <div
            className="p-4 rounded-xl border text-xs font-medium"
            style={{
              backgroundColor: 'var(--vico-danger-soft)',
              borderColor: 'var(--vico-danger)',
              color: 'var(--vico-danger-text)',
            }}
          >
            {error}
          </div>
        ) : batch && detail ? (
          <>
            {/* Notice when p_sand sensor is not connected */}
            {!hasSandData && samples.length > 0 && (
              <div
                className="p-2.5 rounded-xl border text-xs flex items-start gap-2"
                style={{
                  backgroundColor: 'var(--vico-warning-soft)',
                  borderColor: 'var(--vico-warning)',
                  color: 'var(--vico-warning-text)',
                }}
              >
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  Không cắm cảm biến cát (<code>p_sand</code>) — đang hiển thị áp suất đường ống
                  nguồn (<code>p_source</code>).
                </span>
              </div>
            )}

            {/* KPI Summary Cards */}
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-2.5 text-xs">
              <div
                className="p-3 rounded-xl border"
                style={{
                  backgroundColor: 'var(--vico-bg-elevated)',
                  borderColor: 'var(--vico-border)',
                }}
              >
                <div className="text-[11px]" style={{ color: 'var(--vico-text-muted)' }}>
                  Chân không sâu nhất {!hasSandData ? '(Nguồn)' : '(Peak)'}
                </div>
                <div
                  className="text-sm font-bold font-mono mt-0.5 tabular-nums"
                  style={{ color: 'var(--vico-info-text)' }}
                >
                  {fmtSignedKgcm2(batch.p_sand_peak_kgcm2 ?? fallbackSrcPeak)}
                </div>
              </div>
              <div
                className="p-3 rounded-xl border"
                style={{
                  backgroundColor: 'var(--vico-bg-elevated)',
                  borderColor: 'var(--vico-border)',
                }}
              >
                <div className="text-[11px]" style={{ color: 'var(--vico-text-muted)' }}>
                  Tụt áp xấu nhất {!hasSandData ? '(Nguồn)' : '(Worst Dip)'}
                </div>
                <div
                  className="text-sm font-bold font-mono mt-0.5 tabular-nums"
                  style={{ color: 'var(--vico-danger-text)' }}
                >
                  {fmtSignedKgcm2(batch.p_sand_worst_dip_kgcm2 ?? fallbackSrcWorstDip)}
                </div>
              </div>
              <div
                className="p-3 rounded-xl border"
                style={{
                  backgroundColor: 'var(--vico-bg-elevated)',
                  borderColor: 'var(--vico-border)',
                }}
              >
                <div className="text-[11px]" style={{ color: 'var(--vico-text-muted)' }}>
                  Trung bình {!hasSandData ? '(Nguồn)' : 'vùng làm việc'}
                </div>
                <div
                  className="text-sm font-bold font-mono mt-0.5 tabular-nums"
                  style={{ color: 'var(--vico-text-primary)' }}
                >
                  {fmtSignedKgcm2(batch.p_sand_avg_working_kgcm2 ?? fallbackSrcAvg)}
                </div>
              </div>
              <div
                className="p-3 rounded-xl border"
                style={{
                  backgroundColor: 'var(--vico-bg-elevated)',
                  borderColor: 'var(--vico-border)',
                }}
              >
                <div className="text-[11px]" style={{ color: 'var(--vico-text-muted)' }}>
                  ΔP trung bình (Nguồn - Cát)
                </div>
                <div
                  className="text-sm font-bold font-mono mt-0.5 tabular-nums"
                  style={{ color: 'var(--vico-text-secondary)' }}
                >
                  {fmtSignedKgcm2(batch.delta_p_avg_working_kgcm2)}
                </div>
              </div>
              <div
                className="p-3 rounded-xl border col-span-2 sm:col-span-1"
                style={{
                  backgroundColor: 'var(--vico-bg-elevated)',
                  borderColor: 'var(--vico-border)',
                }}
              >
                <div
                  className="text-[11px] flex items-center gap-1"
                  style={{ color: 'var(--vico-text-muted)' }}
                >
                  <Clock className="w-3 h-3" /> Thời lượng ghi
                </div>
                <div
                  className="text-sm font-bold font-mono mt-0.5 tabular-nums"
                  style={{ color: 'var(--vico-text-primary)' }}
                >
                  {batch.duration_sec}s ({samples.length} mẫu)
                </div>
              </div>
            </div>

            {/* Chart Controls & Legend */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-3 sm:gap-4">
                <span
                  className="inline-flex items-center gap-1.5 font-semibold"
                  style={{ color: 'var(--vico-text-primary)' }}
                >
                  <span
                    className="w-4 h-0.5 inline-block"
                    style={{ backgroundColor: 'var(--vico-primary)' }}
                  />
                  P_cát (kg/cm²)
                </span>
                <span
                  className="inline-flex items-center gap-1.5 font-medium"
                  style={{ color: 'var(--vico-text-secondary)' }}
                >
                  <span
                    className="w-4 h-0.5 border-b border-dashed inline-block"
                    style={{
                      backgroundColor: 'var(--vico-success)',
                      borderColor: 'var(--vico-success)',
                    }}
                  />
                  P_nguồn (kg/cm²)
                </span>
                {effSpecMin != null && (
                  <span
                    className="inline-flex items-center gap-1.5 font-medium"
                    style={{ color: 'var(--vico-warning-text)' }}
                  >
                    <span
                      className="w-4 h-0.5 inline-block"
                      style={{ backgroundColor: 'var(--vico-warning)' }}
                    />
                    Ngưỡng HDCN (-{effSpecMin}
                    {effSpecMax != null ? ` ÷ -${effSpecMax}` : ''})
                  </span>
                )}
              </div>
              <label
                className="inline-flex items-center gap-1.5 cursor-pointer select-none font-medium"
                style={{ color: 'var(--vico-text-secondary)' }}
              >
                <input
                  type="checkbox"
                  checked={showDeltaP}
                  onChange={(e) => setShowDeltaP(e.target.checked)}
                  className="accent-[var(--vico-primary)]"
                />
                Hiện đường ΔP
              </label>
            </div>

            {/* Interactive SVG Chart (responsive viewBox, Dark Mode tokens, no 560px overflow) */}
            <div
              className="rounded-xl border p-2 relative"
              style={{
                backgroundColor: 'var(--vico-bg-surface)',
                borderColor: 'var(--vico-border)',
              }}
            >
              <svg
                viewBox={`0 0 ${chart.W} ${chart.H}`}
                className="w-full h-auto select-none block touch-pan-y"
                onMouseLeave={() => setHoverIdx(null)}
                onMouseMove={(e) => updateHoverByClientX(e.clientX, e.currentTarget)}
                onTouchStart={(e) => {
                  const touch = e.touches[0];
                  if (touch) updateHoverByClientX(touch.clientX, e.currentTarget);
                }}
                onTouchMove={(e) => {
                  const touch = e.touches[0];
                  if (touch) updateHoverByClientX(touch.clientX, e.currentTarget);
                }}
              >
                {/* Grid Y */}
                {yTicks.map((t) => {
                  const y = yForVal(t);
                  return (
                    <g key={t}>
                      <line
                        x1={chart.padL}
                        x2={chart.W - chart.padR}
                        y1={y}
                        y2={y}
                        stroke={t === 0 ? gridZeroStroke : gridRegularStroke}
                        strokeWidth={t === 0 ? 1.2 : 1}
                      />
                      <text
                        x={chart.padL - 8}
                        y={y + 4}
                        textAnchor="end"
                        fontSize={isMobileViewport ? '10' : '10.5'}
                        fill={axisTextColor}
                        fontFamily="monospace"
                      >
                        {t.toFixed(1)}
                      </text>
                    </g>
                  );
                })}

                {/* Highlight line window if provided */}
                {highlightStartAt &&
                  highlightEndAt &&
                  (() => {
                    const x1 = xForIso(highlightStartAt);
                    const x2 = xForIso(highlightEndAt);
                    if (x1 == null || x2 == null) return null;
                    const left = Math.min(x1, x2);
                    const width = Math.max(6, Math.abs(x2 - x1));
                    return (
                      <rect
                        x={left}
                        y={chart.padT}
                        width={width}
                        height={chart.plotH}
                        fill={primaryColor}
                        fillOpacity={isDark ? 0.18 : 0.12}
                      />
                    );
                  })()}

                {/* Linked Cluster Pour Windows */}
                {detail.linked_clusters.map((cl) => {
                  const x1 = xForIso(cl.pour_start_at);
                  const x2 = xForIso(cl.pour_end_at || cl.pour_start_at);
                  if (x1 == null || x2 == null) return null;
                  const left = Math.min(x1, x2);
                  const width = Math.max(8, Math.abs(x2 - x1));
                  return (
                    <g key={cl.id}>
                      <rect
                        x={left}
                        y={chart.padT}
                        width={width}
                        height={chart.plotH}
                        fill={primaryColor}
                        fillOpacity={isDark ? 0.2 : 0.12}
                        stroke={primaryColor}
                        strokeOpacity={0.45}
                      />
                      <text
                        x={left + width / 2}
                        y={chart.padT + 14}
                        textAnchor="middle"
                        fontSize="10"
                        fontWeight="700"
                        fill="var(--vico-primary-text)"
                      >
                        #{cl.cluster_seq} ({cl.pour_time_s ?? '?'}s)
                      </text>
                    </g>
                  );
                })}

                {/* HDCN Spec Threshold Lines */}
                {effSpecMin != null && (
                  <line
                    x1={chart.padL}
                    x2={chart.W - chart.padR}
                    y1={yForVal(-Math.abs(effSpecMin))}
                    y2={yForVal(-Math.abs(effSpecMin))}
                    stroke={warningColor}
                    strokeWidth={1.5}
                    strokeDasharray="5 4"
                  />
                )}
                {effSpecMax != null && (
                  <line
                    x1={chart.padL}
                    x2={chart.W - chart.padR}
                    y1={yForVal(-Math.abs(effSpecMax))}
                    y2={yForVal(-Math.abs(effSpecMax))}
                    stroke={successColor}
                    strokeWidth={1.5}
                    strokeDasharray="5 4"
                  />
                )}

                {/* Curves */}
                {srcPts && (
                  <polyline
                    fill="none"
                    stroke={successColor}
                    strokeWidth={1.8}
                    strokeDasharray="4 3"
                    points={srcPts}
                  />
                )}
                {dpPts && (
                  <polyline
                    fill="none"
                    stroke={warningColor}
                    strokeWidth={1.6}
                    points={dpPts}
                  />
                )}
                {sandPts && (
                  <polyline
                    fill="none"
                    stroke={primaryColor}
                    strokeWidth={2.4}
                    points={sandPts}
                  />
                )}

                {/* Hover Crosshair */}
                {hoverIdx != null && hoveredSample && (
                  <g>
                    <line
                      x1={xForIdx(hoverIdx)}
                      x2={xForIdx(hoverIdx)}
                      y1={chart.padT}
                      y2={chart.padT + chart.plotH}
                      stroke={axisTextColor}
                      strokeDasharray="3 3"
                    />
                    {hoveredSample.p_sand_kgcm2 != null && (
                      <circle
                        cx={xForIdx(hoverIdx)}
                        cy={yForVal(hoveredSample.p_sand_kgcm2)}
                        r={4.5}
                        fill={primaryColor}
                        stroke="var(--vico-bg-surface)"
                        strokeWidth={1.5}
                      />
                    )}
                  </g>
                )}

                {/* X Axis labels */}
                {xTickRatios.map((r, i) => {
                  if (samples.length === 0) return null;
                  const idx = Math.min(samples.length - 1, Math.round(r * (samples.length - 1)));
                  const anchor =
                    i === 0 ? 'start' : i === xTickRatios.length - 1 ? 'end' : 'middle';
                  return (
                    <text
                      key={i}
                      x={xForIdx(idx)}
                      y={chart.H - 10}
                      textAnchor={anchor}
                      fontSize={isMobileViewport ? '9.5' : '10.5'}
                      fill={axisTextColor}
                      fontFamily="monospace"
                    >
                      {fmtTimeHms(samples[idx].recorded_at)} ({samples[idx].seq_sec}s)
                    </text>
                  );
                })}
              </svg>

              {/* Hover Bar */}
              <div
                className="mt-1.5 px-2.5 py-2 rounded-lg border text-xs font-mono flex flex-wrap items-center justify-between gap-2"
                style={{
                  backgroundColor: 'var(--vico-bg-elevated)',
                  borderColor: 'var(--vico-border)',
                }}
              >
                {hoveredSample ? (
                  <>
                    <span>
                      <strong>{fmtTimeHms(hoveredSample.recorded_at)}</strong> (t={hoveredSample.seq_sec}s)
                    </span>
                    <span className="font-bold" style={{ color: 'var(--vico-primary-text)' }}>
                      P_cát: {fmtSignedKgcm2(hoveredSample.p_sand_kgcm2)}
                    </span>
                    <span style={{ color: 'var(--vico-success-text)' }}>
                      P_nguồn: {fmtSignedKgcm2(hoveredSample.p_source_kgcm2)}
                    </span>
                    <span style={{ color: 'var(--vico-text-secondary)' }}>
                      ΔP: {fmtSignedKgcm2(hoveredSample.delta_p_kgcm2)}
                    </span>
                    <span style={{ color: 'var(--vico-text-muted)' }}>
                      {hoveredSample.alarm_text}
                    </span>
                  </>
                ) : (
                  <span style={{ color: 'var(--vico-text-muted)' }}>
                    {isMobileViewport
                      ? 'Chạm hoặc vuốt trên biểu đồ để soi từng giây (1 Hz)'
                      : 'Di chuột lên biểu đồ để soi từng giây (1 Hz)'}{' '}
                    · Bắt đầu: {fmtTimeHms(batch.started_at)} → Kết thúc: {fmtTimeHms(batch.ended_at)}
                  </span>
                )}
              </div>
            </div>

            {/* Linked Clusters Breakdown */}
            {detail.linked_clusters.length > 0 && (
              <div className="space-y-2">
                <div
                  className="text-xs font-bold flex items-center gap-1.5"
                  style={{ color: 'var(--vico-text-primary)' }}
                >
                  <Gauge className="w-4 h-4" style={{ color: 'var(--vico-primary)' }} />
                  Cửa sổ các chùm đã cắt lát trong mẻ này
                </div>
                <div
                  className="overflow-x-auto border rounded-xl"
                  style={{ borderColor: 'var(--vico-border)' }}
                >
                  <table
                    className="w-full text-xs border-collapse"
                    style={{ backgroundColor: 'var(--vico-bg-surface)' }}
                  >
                    <thead>
                      <tr
                        className="border-b text-left"
                        style={{
                          backgroundColor: 'var(--vico-bg-elevated)',
                          borderColor: 'var(--vico-border)',
                          color: 'var(--vico-text-secondary)',
                        }}
                      >
                        <th className="p-2">Chùm</th>
                        <th className="p-2">Sản phẩm</th>
                        <th className="p-2">Khung giờ rót</th>
                        <th className="p-2 text-right">TG rót</th>
                        <th className="p-2 text-right">Vận tốc</th>
                        <th className="p-2 text-right">Áp min ÷ max (cửa sổ)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y font-mono" style={{ borderColor: 'var(--vico-border)' }}>
                      {detail.linked_clusters.map((cl) => (
                        <tr key={cl.id}>
                          <td className="p-2 font-bold" style={{ color: 'var(--vico-primary-text)' }}>
                            #{cl.cluster_seq}
                          </td>
                          <td
                            className="p-2 font-sans font-medium whitespace-normal break-words"
                            style={{ color: 'var(--vico-text-primary)' }}
                          >
                            {cl.product_code ? `${cl.product_code} — ` : ''}
                            {cl.product_name}
                          </td>
                          <td className="p-2 whitespace-nowrap">
                            {fmtTimeHms(cl.pour_start_at)} → {fmtTimeHms(cl.pour_end_at)}
                          </td>
                          <td className="p-2 text-right tabular-nums">{cl.pour_time_s ?? '—'}s</td>
                          <td className="p-2 text-right tabular-nums">
                            {cl.pour_speed_kgs ?? '—'} kg/s
                          </td>
                          <td
                            className="p-2 text-right font-bold tabular-nums"
                            style={{ color: 'var(--vico-text-primary)' }}
                          >
                            {cl.vacuum_actual_min_kgcm2 != null
                              ? `-${cl.vacuum_actual_min_kgcm2} ÷ -${cl.vacuum_actual_max_kgcm2 ?? cl.vacuum_actual_min_kgcm2} kg/cm²`
                              : '—'}
                            {cl.vacuum_source === 'P_SAND' && (
                              <span
                                className="ml-1.5 inline-flex items-center px-1.5 py-0.5 rounded font-sans text-[10px] font-semibold"
                                style={{
                                  backgroundColor: 'var(--vico-success-soft)',
                                  color: 'var(--vico-success-text)',
                                }}
                              >
                                Cát
                              </span>
                            )}
                            {cl.vacuum_source === 'P_SOURCE' && (
                              <span
                                className="ml-1.5 inline-flex items-center px-1.5 py-0.5 rounded font-sans text-[10px] font-semibold"
                                style={{
                                  backgroundColor: 'var(--vico-warning-soft)',
                                  color: 'var(--vico-warning-text)',
                                }}
                              >
                                Nguồn
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* PLC Alarms if any */}
            {alarms.length > 0 && (
              <div
                className="p-3 rounded-xl border text-xs flex items-start gap-2"
                style={{
                  backgroundColor: 'var(--vico-warning-soft)',
                  borderColor: 'var(--vico-warning)',
                  color: 'var(--vico-warning-text)',
                }}
              >
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <div>
                  <strong>Cảnh báo PLC ghi nhận trong mẻ:</strong>{' '}
                  {Array.from(new Set(alarms.map((a) => a.alarm_text))).join(' · ')} ({alarms.length} giây)
                </div>
              </div>
            )}
          </>
        ) : null}
        </div>

        <div
          className="shrink-0 px-3.5 sm:px-6 py-3 border-t flex flex-col-reverse sm:flex-row sm:justify-end gap-2"
          style={{
            backgroundColor: 'var(--vico-bg-elevated)',
            borderColor: 'var(--vico-border)',
          }}
        >
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] sm:min-h-[38px] w-full sm:w-auto px-4 rounded-xl vico-btn-secondary text-xs font-semibold"
          >
            Đóng
          </button>
        </div>
      </div>
    </div>
  );
};
