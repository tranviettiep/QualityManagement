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
    const W = 820;
    const H = 310;
    const padL = 62;
    const padR = 20;
    const padT = 24;
    const padB = 34;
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
  }, [detail, showDeltaP, specMinKgcm2, specMaxKgcm2]);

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

  const sandPts = buildPolyline((s) => s.p_sand_kgcm2);
  const srcPts = buildPolyline((s) => s.p_source_kgcm2);
  const dpPts = showDeltaP ? buildPolyline((s) => s.delta_p_kgcm2) : '';

  const hoveredSample = hoverIdx != null && samples[hoverIdx] ? samples[hoverIdx] : null;
  const batch = detail?.batch;
  const alarms = samples.filter((s) => s.status_word !== 0 && s.alarm_text && s.alarm_text !== 'Bình thường' && s.alarm_text !== 'Đang ghi');

  // Xác định spec từ product trên linked_clusters nếu props không truyền
  const firstLinked = detail?.linked_clusters?.[0];
  const effSpecMin = specMinKgcm2 ?? firstLinked?.vacuum_min_req_kgcm2 ?? null;
  const effSpecMax = specMaxKgcm2 ?? firstLinked?.vacuum_max_req_kgcm2 ?? null;

  const yTicks: number[] = [];
  const step = 0.1;
  for (let v = Math.ceil(chart.yMin * 10) / 10; v <= chart.yMax + 1e-6; v += step) {
    yTicks.push(Number(v.toFixed(1)));
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-2xs flex items-center justify-center p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <div
        className="w-full max-w-5xl max-h-[92vh] overflow-y-auto bg-white rounded-2xl border border-[#EAECF0] shadow-2xl p-4 sm:p-6 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-[#EAECF0] pb-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Activity className="w-5 h-5 text-[#4F46E5]" />
              <h2 className="text-base sm:text-lg font-bold text-[#101828]">
                Biểu đồ Chân không LFC 1 Hz (kg/cm²)
              </h2>
              {batch && (
                <span className="px-2.5 py-0.5 rounded-full text-xs font-mono font-semibold bg-[#EEF2FF] text-[#4338CA]">
                  Thùng #{batch.flask_no} · {batch.pump_label || `Bơm ${batch.pump_code}`} · Hút // {batch.parallel_flasks}
                </span>
              )}
            </div>
            {titleHint && (
              <p className="text-xs text-[#667085] mt-1">{titleHint}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="h-8 w-8 rounded-lg border border-[#EAECF0] hover:bg-[#F9FAFB] inline-flex items-center justify-center text-[#667085]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {loading ? (
          <div className="py-12 text-center text-sm text-[#667085]">
            Đang tải chuỗi dữ liệu 1 Hz từ MiniPC...
          </div>
        ) : error ? (
          <div className="p-4 rounded-xl bg-[#FEF3F2] border border-[#FECDCA] text-xs font-medium text-[#B42318]">
            {error}
          </div>
        ) : batch && detail ? (
          <>
            {/* KPI Summary Cards */}
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-2.5 text-xs">
              <div className="p-3 rounded-xl bg-[#F9FAFB] border border-[#EAECF0]">
                <div className="text-[11px] text-[#667085]">Chân không sâu nhất (Peak)</div>
                <div className="text-sm font-bold font-mono text-[#1D4ED8] mt-0.5">
                  {fmtSignedKgcm2(batch.p_sand_peak_kgcm2)}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-[#F9FAFB] border border-[#EAECF0]">
                <div className="text-[11px] text-[#667085]">Tụt áp xấu nhất (Worst Dip)</div>
                <div className="text-sm font-bold font-mono text-[#B42318] mt-0.5">
                  {fmtSignedKgcm2(batch.p_sand_worst_dip_kgcm2)}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-[#F9FAFB] border border-[#EAECF0]">
                <div className="text-[11px] text-[#667085]">Trung bình vùng làm việc</div>
                <div className="text-sm font-bold font-mono text-[#101828] mt-0.5">
                  {fmtSignedKgcm2(batch.p_sand_avg_working_kgcm2)}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-[#F9FAFB] border border-[#EAECF0]">
                <div className="text-[11px] text-[#667085]">ΔP trung bình (Nguồn - Cát)</div>
                <div className="text-sm font-bold font-mono text-[#475467] mt-0.5">
                  {fmtSignedKgcm2(batch.delta_p_avg_working_kgcm2)}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-[#F9FAFB] border border-[#EAECF0] col-span-2 sm:col-span-1">
                <div className="text-[11px] text-[#667085] flex items-center gap-1">
                  <Clock className="w-3 h-3" /> Thời lượng ghi
                </div>
                <div className="text-sm font-bold font-mono text-[#101828] mt-0.5">
                  {batch.duration_sec}s ({samples.length} mẫu)
                </div>
              </div>
            </div>

            {/* Chart Controls & Legend */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-4">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[#101828]">
                  <span className="w-4 h-0.5 bg-[#4F46E5] inline-block" /> P_cát (kg/cm²)
                </span>
                <span className="inline-flex items-center gap-1.5 font-medium text-[#475467]">
                  <span className="w-4 h-0.5 bg-[#027A48] border-b border-dashed inline-block" /> P_nguồn (kg/cm²)
                </span>
                {effSpecMin != null && (
                  <span className="inline-flex items-center gap-1.5 font-medium text-[#B54708]">
                    <span className="w-4 h-0.5 bg-[#F79009] inline-block" /> Ngưỡng HDCN (-{effSpecMin}
                    {effSpecMax != null ? ` ÷ -${effSpecMax}` : ''})
                  </span>
                )}
              </div>
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none font-medium text-[#344054]">
                <input
                  type="checkbox"
                  checked={showDeltaP}
                  onChange={(e) => setShowDeltaP(e.target.checked)}
                  className="accent-[#4F46E5]"
                />
                Hiện đường ΔP
              </label>
            </div>

            {/* Interactive SVG Chart */}
            <div className="rounded-xl border border-[#EAECF0] bg-white p-2 relative overflow-x-auto">
              <svg
                viewBox={`0 0 ${chart.W} ${chart.H}`}
                className="w-full min-w-[560px] h-auto select-none"
                onMouseLeave={() => setHoverIdx(null)}
                onMouseMove={(e) => {
                  if (samples.length === 0) return;
                  const rect = e.currentTarget.getBoundingClientRect();
                  const relX = ((e.clientX - rect.left) / rect.width) * chart.W;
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
                        stroke={t === 0 ? '#98A2B3' : '#F2F4F7'}
                        strokeWidth={t === 0 ? 1.2 : 1}
                      />
                      <text
                        x={chart.padL - 8}
                        y={y + 4}
                        textAnchor="end"
                        fontSize="10.5"
                        fill="#667085"
                        fontFamily="monospace"
                      >
                        {t.toFixed(1)}
                      </text>
                    </g>
                  );
                })}

                {/* Highlight line window if provided */}
                {highlightStartAt && highlightEndAt && (() => {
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
                      fill="#EEF2FF"
                      opacity={0.7}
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
                        fill="#4F46E5"
                        opacity={0.12}
                        stroke="#4F46E5"
                        strokeOpacity={0.35}
                      />
                      <text
                        x={left + width / 2}
                        y={chart.padT + 14}
                        textAnchor="middle"
                        fontSize="10"
                        fontWeight="700"
                        fill="#4338CA"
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
                    stroke="#F79009"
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
                    stroke="#12B76A"
                    strokeWidth={1.5}
                    strokeDasharray="5 4"
                  />
                )}

                {/* Curves */}
                {srcPts && (
                  <polyline
                    fill="none"
                    stroke="#027A48"
                    strokeWidth={1.8}
                    strokeDasharray="4 3"
                    points={srcPts}
                  />
                )}
                {dpPts && (
                  <polyline
                    fill="none"
                    stroke="#F59E0B"
                    strokeWidth={1.6}
                    points={dpPts}
                  />
                )}
                {sandPts && (
                  <polyline
                    fill="none"
                    stroke="#4F46E5"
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
                      stroke="#667085"
                      strokeDasharray="3 3"
                    />
                    {hoveredSample.p_sand_kgcm2 != null && (
                      <circle
                        cx={xForIdx(hoverIdx)}
                        cy={yForVal(hoveredSample.p_sand_kgcm2)}
                        r={4.5}
                        fill="#4F46E5"
                        stroke="#FFFFFF"
                        strokeWidth={1.5}
                      />
                    )}
                  </g>
                )}

                {/* X Axis labels */}
                {[0, 0.25, 0.5, 0.75, 1].map((r, i) => {
                  if (samples.length === 0) return null;
                  const idx = Math.min(samples.length - 1, Math.round(r * (samples.length - 1)));
                  return (
                    <text
                      key={i}
                      x={xForIdx(idx)}
                      y={chart.H - 10}
                      textAnchor="middle"
                      fontSize="10.5"
                      fill="#667085"
                      fontFamily="monospace"
                    >
                      {fmtTimeHms(samples[idx].recorded_at)} ({samples[idx].seq_sec}s)
                    </text>
                  );
                })}
              </svg>

              {/* Hover Bar */}
              <div className="mt-1 px-2 py-1.5 rounded-lg bg-[#F9FAFB] border border-[#EAECF0] text-xs font-mono flex flex-wrap items-center justify-between gap-2">
                {hoveredSample ? (
                  <>
                    <span>
                      <strong>{fmtTimeHms(hoveredSample.recorded_at)}</strong> (t={hoveredSample.seq_sec}s)
                    </span>
                    <span className="text-[#4F46E5] font-bold">
                      P_cát: {fmtSignedKgcm2(hoveredSample.p_sand_kgcm2)}
                    </span>
                    <span className="text-[#027A48]">
                      P_nguồn: {fmtSignedKgcm2(hoveredSample.p_source_kgcm2)}
                    </span>
                    <span className="text-[#475467]">
                      ΔP: {fmtSignedKgcm2(hoveredSample.delta_p_kgcm2)}
                    </span>
                    <span className="text-[#667085]">{hoveredSample.alarm_text}</span>
                  </>
                ) : (
                  <span className="text-[#667085]">
                    Di chuột lên biểu đồ để soi từng giây (1 Hz) · Bắt đầu: {fmtTimeHms(batch.started_at)} → Kết thúc: {fmtTimeHms(batch.ended_at)}
                  </span>
                )}
              </div>
            </div>

            {/* Linked Clusters Breakdown */}
            {detail.linked_clusters.length > 0 && (
              <div className="space-y-2">
                <div className="text-xs font-bold text-[#101828] flex items-center gap-1.5">
                  <Gauge className="w-4 h-4 text-[#4F46E5]" />
                  Cửa sổ các chùm đã cắt lát trong mẻ này
                </div>
                <div className="overflow-x-auto border border-[#EAECF0] rounded-xl">
                  <table className="w-full text-xs border-collapse bg-white">
                    <thead>
                      <tr className="bg-[#F9FAFB] border-b border-[#EAECF0] text-[#475467] text-left">
                        <th className="p-2">Chùm</th>
                        <th className="p-2">Sản phẩm</th>
                        <th className="p-2">Khung giờ rót</th>
                        <th className="p-2 text-right">TG rót</th>
                        <th className="p-2 text-right">Vận tốc</th>
                        <th className="p-2 text-right">Áp min ÷ max (cửa sổ)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F2F4F7] font-mono">
                      {detail.linked_clusters.map((cl) => (
                        <tr key={cl.id}>
                          <td className="p-2 font-bold text-[#4F46E5]">#{cl.cluster_seq}</td>
                          <td className="p-2 font-sans font-medium text-[#101828]">
                            {cl.product_code ? `${cl.product_code} — ` : ''}
                            {cl.product_name}
                          </td>
                          <td className="p-2">
                            {fmtTimeHms(cl.pour_start_at)} → {fmtTimeHms(cl.pour_end_at)}
                          </td>
                          <td className="p-2 text-right">{cl.pour_time_s ?? '—'}s</td>
                          <td className="p-2 text-right">{cl.pour_speed_kgs ?? '—'} kg/s</td>
                          <td className="p-2 text-right font-bold text-[#101828]">
                            {cl.vacuum_actual_min_kgcm2 != null
                              ? `-${cl.vacuum_actual_min_kgcm2} ÷ -${cl.vacuum_actual_max_kgcm2 ?? cl.vacuum_actual_min_kgcm2} kg/cm²`
                              : '—'}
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
              <div className="p-3 rounded-xl bg-[#FFFAEB] border border-[#FEDF89] text-xs text-[#B54708] flex items-start gap-2">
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
    </div>
  );
};
