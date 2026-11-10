import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  ClipboardCheck,
  Cpu,
  Factory,
  FileCheck2,
  FileWarning,
  Flame,
  FolderSearch,
  Layers,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  TrendingUp,
  Wrench,
} from 'lucide-react';
import { apiFetch } from '../api';
import {
  AggregationBucketItem,
  AiProviderConfigData,
  AuthSession,
  ChairmanDashboardPayload,
  MeetingAgendaPayload,
} from '../types';
import { NavTabKey, ThemeMode } from './Layout';
import { formatBudgetTier } from '../vnLabels';

interface ChairmanDashboardProps {
  session: AuthSession;
  theme?: ThemeMode;
  onNavigateTab?: (tab: NavTabKey) => void;
  onJumpToProductDossier?: (productId: number) => void;
}

type WorkshopDailyPoint =
  ChairmanDashboardPayload['evaluation_workshops'][number]['daily_trend'][number];

const SCRAP_BENCHMARK_PCT = 2.0;
const REWORK_BENCHMARK_PCT = 10.0;

/**
 * Biểu đồ SVG 2 chuỗi độc lập (% Hỏng: nét liền + chấm tròn | % Xử lý: nét đứt + chấm vuông)
 * Trình bày tối giản, thoáng sạch theo ngôn ngữ thiết kế XBuddy Enterprise OS.
 */
const WorkshopTrendChart: React.FC<{
  workshopName: string;
  series: WorkshopDailyPoint[];
  isDark: boolean;
}> = ({ workshopName, series, isDark }) => {
  const [activeIndex, setActiveIndex] = useState<number | null>(
    series.length > 0 ? series.length - 1 : null,
  );

  useEffect(() => {
    setActiveIndex(series.length > 0 ? series.length - 1 : null);
  }, [series.length]);

  if (series.length === 0) {
    return (
      <div className="h-32 rounded-lg border border-dashed border-[#EAECF0] flex items-center justify-center text-xs text-[#667085]">
        Chưa có số liệu đánh giá trong khoảng thời gian đã chọn.
      </div>
    );
  }

  const W = 420;
  const H = 136;
  const padL = 32;
  const padR = 12;
  const padT = 12;
  const padB = 22;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const maxVal = Math.max(
    10,
    ...series.map((p) => Math.max(p.scrap_rate_pct, p.rework_rate_pct)),
  );
  const yCeil = Math.ceil(maxVal / 5) * 5;

  const xOf = (idx: number) =>
    series.length === 1 ? padL + plotW / 2 : padL + (idx / (series.length - 1)) * plotW;
  const yOf = (val: number) =>
    padT + (1 - Math.min(Math.max(val, 0), yCeil) / yCeil) * plotH;

  const scrapLine = series
    .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${xOf(i).toFixed(1)} ${yOf(pt.scrap_rate_pct).toFixed(1)}`)
    .join(' ');

  const scrapArea =
    series.length > 1
      ? `${scrapLine} L ${xOf(series.length - 1).toFixed(1)} ${(padT + plotH).toFixed(1)} L ${xOf(0).toFixed(1)} ${(padT + plotH).toFixed(1)} Z`
      : '';

  const reworkLine = series
    .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${xOf(i).toFixed(1)} ${yOf(pt.rework_rate_pct).toFixed(1)}`)
    .join(' ');

  const activePoint =
    activeIndex !== null && series[activeIndex]
      ? series[activeIndex]
      : series[series.length - 1];

  const gridStroke = isDark ? '#1e293b' : '#f2f4f7';
  const axisText = isDark ? '#94a3b8' : '#667085';
  const scrapColor = isDark ? '#f87171' : '#e11d48';
  const reworkColor = isDark ? '#fbbf24' : '#f59e0b';

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#F9FAFB] border border-[#EAECF0] text-[11.5px] tabular-nums">
        <span className="font-medium text-[#344054]">
          {activePoint.date} · ĐG <strong className="text-[#101828]">{activePoint.evaluated_qty}</strong> SP
        </span>
        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1.5 font-medium text-[#B42318]">
            <span aria-hidden="true" className="w-2 h-2 rounded-full bg-[#E11D48] inline-block" />
            Hỏng {activePoint.scrap_rate_pct}% ({activePoint.scrap_qty})
          </span>
          <span className="inline-flex items-center gap-1.5 font-medium text-[#B54708]">
            <span aria-hidden="true" className="w-2 h-2 rounded-xs bg-[#F59E0B] inline-block" />
            Xử lý {activePoint.rework_rate_pct}% ({activePoint.rework_qty})
          </span>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`Biểu đồ diễn biến % Hỏng và % Xử lý theo ngày tại ${workshopName}`}
        className="w-full h-auto rounded-lg bg-white p-0.5 select-none"
      >
        {[0, 0.5, 1].map((ratio) => {
          const val = Math.round(yCeil * ratio);
          const y = yOf(val);
          return (
            <g key={ratio}>
              <line x1={padL} y1={y} x2={W - padR} y2={y} stroke={gridStroke} strokeWidth={1} />
              <text
                x={padL - 6}
                y={y + 3.5}
                textAnchor="end"
                fill={axisText}
                fontSize="9.5"
                fontFamily="var(--font-sans)"
              >
                {val}%
              </text>
            </g>
          );
        })}

        {scrapArea && (
          <path d={scrapArea} fill={scrapColor} fillOpacity={isDark ? 0.12 : 0.06} />
        )}

        <path
          d={reworkLine}
          fill="none"
          stroke={reworkColor}
          strokeWidth={1.8}
          strokeDasharray="4 3"
        />

        <path d={scrapLine} fill="none" stroke={scrapColor} strokeWidth={2} />

        <text
          x={padL}
          y={H - 4}
          textAnchor="start"
          fill={axisText}
          fontSize="9.5"
          fontFamily="var(--font-sans)"
        >
          {series[0].date.slice(5)}
        </text>
        {series.length > 1 && (
          <text
            x={W - padR}
            y={H - 4}
            textAnchor="end"
            fill={axisText}
            fontSize="9.5"
            fontFamily="var(--font-sans)"
          >
            {series[series.length - 1].date.slice(5)}
          </text>
        )}

        {series.map((pt, idx) => {
          const cx = xOf(idx);
          const cyScrap = yOf(pt.scrap_rate_pct);
          const cyRework = yOf(pt.rework_rate_pct);
          const isSelected = activeIndex === idx;

          return (
            <g
              key={pt.date + idx}
              tabIndex={0}
              role="button"
              aria-label={`Ngày ${pt.date}: đánh giá ${pt.evaluated_qty} sản phẩm, hỏng ${pt.scrap_rate_pct}%, xử lý ${pt.rework_rate_pct}%`}
              onMouseEnter={() => setActiveIndex(idx)}
              onFocus={() => setActiveIndex(idx)}
              onClick={() => setActiveIndex(idx)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setActiveIndex(idx);
                }
              }}
              className="cursor-pointer"
            >
              {isSelected && (
                <line
                  x1={cx}
                  y1={padT}
                  x2={cx}
                  y2={padT + plotH}
                  stroke={isDark ? '#475569' : '#D0D5DD'}
                  strokeDasharray="2 2"
                  strokeWidth={1}
                />
              )}
              <rect
                x={cx - 2.8}
                y={cyRework - 2.8}
                width={5.6}
                height={5.6}
                rx={1}
                fill={reworkColor}
                stroke={isDark ? '#111827' : '#ffffff'}
                strokeWidth={1.2}
              />
              <circle
                cx={cx}
                cy={cyScrap}
                r={isSelected ? 4.2 : 3}
                fill={scrapColor}
                stroke={isDark ? '#111827' : '#ffffff'}
                strokeWidth={1.3}
              />
              <circle cx={cx} cy={(cyScrap + cyRework) / 2} r={12} fill="transparent" />
            </g>
          );
        })}
      </svg>

      <details className="text-[11.5px] text-[#667085]">
        <summary className="font-medium hover:text-[#101828] select-none">
          Xem bảng số liệu theo ngày ({series.length} kỳ báo cáo)
        </summary>
        <div className="mt-2 max-h-36 overflow-y-auto rounded-lg border border-[#EAECF0]">
          <table className="w-full text-left border-collapse tabular-nums">
            <thead>
              <tr className="bg-[#F9FAFB] border-b border-[#EAECF0] text-[#475467] text-[11px] font-semibold">
                <th className="py-1.5 px-2.5 whitespace-nowrap">Ngày</th>
                <th className="py-1.5 px-2.5 text-right whitespace-nowrap">SL đánh giá</th>
                <th className="py-1.5 px-2.5 text-right whitespace-nowrap">% Hỏng</th>
                <th className="py-1.5 px-2.5 text-right whitespace-nowrap">% Xử lý</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F2F4F7] text-[11.5px]">
              {series.map((pt, i) => (
                <tr key={i} className="hover:bg-[#F9FAFB]">
                  <td className="py-1.5 px-2.5 text-[#344054] whitespace-nowrap">{pt.date}</td>
                  <td className="py-1.5 px-2.5 text-right font-medium text-[#101828] whitespace-nowrap">
                    {pt.evaluated_qty}
                  </td>
                  <td className="py-1.5 px-2.5 text-right text-[#B42318] font-semibold whitespace-nowrap">
                    {pt.scrap_rate_pct}%
                  </td>
                  <td className="py-1.5 px-2.5 text-right text-[#B54708] font-semibold whitespace-nowrap">
                    {pt.rework_rate_pct}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
};

export const ChairmanDashboardPage: React.FC<ChairmanDashboardProps> = ({
  session,
  theme = 'light',
  onNavigateTab,
  onJumpToProductDossier,
}) => {
  const isDark = theme === 'dark';
  const canViewTechMeeting = Boolean(session.permissions['tech_meeting.view']);
  const canViewCatalog = Boolean(session.permissions['catalog.view']);
  const canViewDossier = Boolean(session.permissions['ai_chat.access']);

  const [days, setDays] = useState<number>(30);
  const [workshopFilter, setWorkshopFilter] = useState<string>('ALL');
  const [hotspotQuery, setHotspotQuery] = useState<string>('');
  const [onlyAlertHotspots, setOnlyAlertHotspots] = useState<boolean>(false);

  const [data, setData] = useState<ChairmanDashboardPayload | null>(null);
  const [buckets, setBuckets] = useState<AggregationBucketItem[]>([]);
  const [agenda, setAgenda] = useState<MeetingAgendaPayload | null>(null);
  const [aiConfig, setAiConfig] = useState<AiProviderConfigData | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);

  const loadDashboardData = async (isManualRefresh = false) => {
    if (isManualRefresh) {
      setRefreshing(true);
    } else if (!data) {
      setLoading(true);
    }

    try {
      const dashPromise = apiFetch<ChairmanDashboardPayload>(
        `/api/tech-meeting/chairman-dashboard?days=${days}`,
      );
      const aggPromise = canViewTechMeeting
        ? apiFetch<AggregationBucketItem[]>(`/api/tech-meeting/aggregation?days=${days}`).catch(
            () => [] as AggregationBucketItem[],
          )
        : Promise.resolve([] as AggregationBucketItem[]);
      const agendaPromise = canViewTechMeeting
        ? apiFetch<MeetingAgendaPayload>('/api/tech-meeting/agenda').catch(() => null)
        : Promise.resolve(null);
      const aiCfgPromise = canViewCatalog
        ? apiFetch<AiProviderConfigData>('/api/kb/ai-config').catch(() => null)
        : Promise.resolve(null);

      const [dashRes, aggRes, agdRes, aiRes] = await Promise.all([
        dashPromise,
        aggPromise,
        agendaPromise,
        aiCfgPromise,
      ]);

      setData(dashRes);
      setBuckets(aggRes);
      setAgenda(agdRes);
      setAiConfig(aiRes);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    loadDashboardData(false);
  }, [days, canViewTechMeeting, canViewCatalog]);

  const filteredWorkshops = useMemo(() => {
    if (!data) return [];
    if (workshopFilter === 'ALL') return data.evaluation_workshops;
    return data.evaluation_workshops.filter((w) => w.workshop_code === workshopFilter);
  }, [data, workshopFilter]);

  const filteredHotspots = useMemo(() => {
    const q = hotspotQuery.trim().toLowerCase();
    return buckets.filter((b) => {
      if (onlyAlertHotspots && b.alert_score === 0) return false;
      if (!q) return true;
      return (
        b.product_code.toLowerCase().includes(q) ||
        b.product_name.toLowerCase().includes(q) ||
        b.defect_name.toLowerCase().includes(q) ||
        b.steel_grade.toLowerCase().includes(q)
      );
    });
  }, [buckets, hotspotQuery, onlyAlertHotspots]);

  if (loading && !data) {
    return (
      <div className="space-y-6" aria-busy="true" aria-label="Đang tải dữ liệu Dashboard">
        <div className="h-12 w-80 rounded-lg bg-white border border-[#EAECF0] animate-pulse" />
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((k) => (
            <div
              key={k}
              className="h-32 rounded-xl bg-white border border-[#EAECF0] animate-pulse"
            />
          ))}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((k) => (
            <div
              key={k}
              className="h-20 rounded-xl bg-white border border-[#EAECF0] animate-pulse"
            />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {[1, 2, 3].map((k) => (
            <div
              key={k}
              className="h-96 rounded-xl bg-white border border-[#EAECF0] animate-pulse"
            />
          ))}
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="bg-white rounded-xl border border-[#EAECF0] p-6 text-sm text-[#667085]">
        Không thể tải dữ liệu Dashboard. Vui lòng thử làm mới lại trang.
      </div>
    );
  }

  const aiBudgetPct = aiConfig
    ? Math.min(
        100,
        (aiConfig.monthly_cost_usd / Math.max(1, aiConfig.monthly_budget_limit_usd)) * 100,
      )
    : 0;

  const totalShiftReports =
    (data.casting_duc1_summary?.report_count || 0) +
    data.evaluation_workshops.reduce((acc, w) => acc + w.report_count, 0);

  const specViolations = data.casting_duc1_summary?.spec_violation_lines || 0;
  const nightAnomalies = agenda?.morning_duc1_anomalies.length || 0;
  const pendingHdcnCount = agenda?.pending_hdcn_reissues.length || 0;
  const openTicketsCount = agenda?.open_tickets.length || 0;
  const nccnFlagCount = buckets.filter((b) => b.alerts.requested_nccn).length;
  const alertHotspotCount = buckets.filter((b) => b.alert_score > 0).length;

  return (
    <div className="space-y-6">
      {/* =====================================================================
          TIÊU ĐỀ TRANG TRÊN NỀN CANVAS SẠCH + NÚT HÀNH ĐỘNG INDIGO (CHUẨN XBUDDY)
         ===================================================================== */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-[22px] leading-7 font-bold tracking-[-0.015em] text-[#101828]">
            Trung tâm điều hành chất lượng &amp; công nghệ đúc VICO
          </h1>
          <p className="text-[13px] text-[#667085] mt-1">
            {data.scope === 'ALL_WORKSHOPS'
              ? 'Giám sát Toàn Nhà Máy · '
              : 'Giám sát Nội bộ Phân Xưởng · '}
            Theo dõi độc lập từng phân xưởng, tách bạch tuyệt đối{' '}
            <strong className="font-semibold text-[#B42318]">% Hỏng (phế hủy)</strong> và{' '}
            <strong className="font-semibold text-[#B54708]">% Xử lý (sửa lại)</strong>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={refreshing}
            onClick={() => loadDashboardData(true)}
            aria-label="Làm mới số liệu Dashboard"
            className="h-9 px-3.5 inline-flex items-center gap-1.5 rounded-lg border border-[#D0D5DD] bg-white hover:bg-[#F9FAFB] text-[13px] font-medium text-[#344054] transition-colors duration-150 disabled:opacity-50"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 text-[#667085] ${refreshing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Làm mới</span>
          </button>

          {canViewTechMeeting && onNavigateTab ? (
            <button
              type="button"
              onClick={() => onNavigateTab('tech_meeting')}
              className="h-9 px-4 inline-flex items-center gap-1.5 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white text-[13px] font-semibold shadow-2xs transition-colors duration-150"
            >
              <ClipboardCheck className="w-4 h-4" aria-hidden="true" />
              <span>Họp Công nghệ</span>
            </button>
          ) : (
            onNavigateTab && (
              <button
                type="button"
                onClick={() => onNavigateTab('report_book')}
                className="h-9 px-4 inline-flex items-center gap-1.5 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white text-[13px] font-semibold shadow-2xs transition-colors duration-150"
              >
                <FileCheck2 className="w-4 h-4" aria-hidden="true" />
                <span>Mở Sổ báo cáo</span>
              </button>
            )
          )}
        </div>
      </div>

      {/* =====================================================================
          KHỐI 1: TỔNG QUAN ĐIỀU HÀNH & CẢNH BÁO (THẺ TRẮNG + HỒNG NHẠT + VÀNG KEM)
         ===================================================================== */}
      <section className="space-y-3">
        <div className="text-[11.5px] font-semibold uppercase tracking-[0.06em] text-[#667085]">
          Tổng quan điều hành &amp; cảnh báo ({days} ngày)
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {/* Thẻ 1: Thượng nguồn Nóng PX Đúc 1 (BM.KTCN.04.02) */}
          {data.casting_duc1_summary && (
            <div
              onClick={() => onNavigateTab?.('report_book_bm0402')}
              role={onNavigateTab ? 'button' : undefined}
              tabIndex={onNavigateTab ? 0 : undefined}
              onKeyDown={(e) => {
                if (onNavigateTab && (e.key === 'Enter' || e.key === ' ')) {
                  e.preventDefault();
                  onNavigateTab('report_book_bm0402');
                }
              }}
              className="bg-white rounded-xl border border-[#EAECF0] p-4 sm:p-5 flex flex-col justify-between gap-2 shadow-[0_1px_2px_rgba(16,24,40,0.03)] hover:border-[#D0D5DD] transition-colors"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-[#101828]">
                  <TrendingUp className="w-4 h-4 text-[#16A34A] shrink-0" aria-hidden="true" />
                  <span>{data.casting_duc1_summary.workshop_name}</span>
                </span>
                <ChevronRight className="w-4 h-4 text-[#98A2B3] shrink-0" aria-hidden="true" />
              </div>

              <div className="pt-1 tabular-nums">
                <div className="text-[26px] leading-8 font-bold text-[#101828] tracking-tight">
                  {data.casting_duc1_summary.total_cast_pcs.toLocaleString('vi-VN')}
                </div>
                <p className="text-[12.5px] text-[#667085] mt-1">
                  SP đã rót · {data.casting_duc1_summary.report_count} ca trực BM.KTCN.04.02
                </p>
              </div>

              {/* Sparkline xanh lục mảnh gọn kiểu thẻ "Sản lượng (7 ngày)" của XBuddy */}
              <svg
                viewBox="0 0 120 22"
                aria-hidden="true"
                className="w-28 h-5 mt-1 overflow-visible"
              >
                <path
                  d="M 2 18 L 62 18 L 76 4 L 92 18 L 116 14"
                  fill="none"
                  stroke="#16A34A"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </div>
          )}

          {/* Thẻ 2: Lệch ngưỡng Áp / Nhiệt / Tốc (Nền Hồng nhạt #FFF8F8 khi có dòng vượt ngưỡng) */}
          {data.casting_duc1_summary && (
            <div
              onClick={() =>
                onNavigateTab?.(canViewTechMeeting ? 'tech_meeting' : 'report_book')
              }
              role={onNavigateTab ? 'button' : undefined}
              tabIndex={onNavigateTab ? 0 : undefined}
              onKeyDown={(e) => {
                if (onNavigateTab && (e.key === 'Enter' || e.key === ' ')) {
                  e.preventDefault();
                  onNavigateTab(canViewTechMeeting ? 'tech_meeting' : 'report_book');
                }
              }}
              className={`rounded-xl border p-4 sm:p-5 flex flex-col justify-between gap-2 transition-colors ${
                specViolations > 0 || nightAnomalies > 0
                  ? 'bg-[#FFF8F8] border-[#FECACA] hover:border-[#FDA29B]'
                  : 'bg-white border-[#EAECF0] shadow-[0_1px_2px_rgba(16,24,40,0.03)] hover:border-[#D0D5DD]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-[#101828]">
                  <AlertTriangle
                    className={`w-4 h-4 shrink-0 ${
                      specViolations > 0 ? 'text-[#D92D20]' : 'text-[#16A34A]'
                    }`}
                    aria-hidden="true"
                  />
                  <span>Lệch ngưỡng Áp / Nhiệt / Tốc</span>
                </span>
                <ChevronRight className="w-4 h-4 text-[#98A2B3] shrink-0" aria-hidden="true" />
              </div>

              <div className="pt-1 tabular-nums">
                <div className="text-[26px] leading-8 font-bold text-[#101828] tracking-tight">
                  {specViolations}
                </div>
                {specViolations > 0 || nightAnomalies > 0 ? (
                  <p className="text-[12.5px] font-medium text-[#D92D20] mt-1">
                    {specViolations} dòng cảnh báo · {nightAnomalies} bất thường ca đêm
                  </p>
                ) : (
                  <p className="text-[12.5px] text-[#667085] mt-1">
                    Không có dòng rót vượt ngưỡng chuẩn
                  </p>
                )}
                <p className="text-[11.5px] text-[#667085] mt-0.5">
                  Giám sát chân không, nhiệt rót &amp; thời gian rót
                </p>
              </div>
            </div>
          )}

          {/* Thẻ 3: Tâm điểm Họp Công nghệ 15h–17h & HDCN (Nền Vàng kem #FFFDF5 khi có việc chờ) */}
          {canViewTechMeeting && agenda && (
            <div
              onClick={() => onNavigateTab?.('tech_meeting')}
              role={onNavigateTab ? 'button' : undefined}
              tabIndex={onNavigateTab ? 0 : undefined}
              onKeyDown={(e) => {
                if (onNavigateTab && (e.key === 'Enter' || e.key === ' ')) {
                  e.preventDefault();
                  onNavigateTab('tech_meeting');
                }
              }}
              className={`rounded-xl border p-4 sm:p-5 flex flex-col justify-between gap-2 transition-colors ${
                pendingHdcnCount > 0 || openTicketsCount > 0
                  ? 'bg-[#FFFDF5] border-[#FDE68A] hover:border-[#FCD34D]'
                  : 'bg-white border-[#EAECF0] shadow-[0_1px_2px_rgba(16,24,40,0.03)] hover:border-[#D0D5DD]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-[#101828]">
                  <ClipboardCheck className="w-4 h-4 text-[#7C3AED] shrink-0" aria-hidden="true" />
                  <span>Họp Công nghệ</span>
                </span>
                <ChevronRight className="w-4 h-4 text-[#98A2B3] shrink-0" aria-hidden="true" />
              </div>

              <div className="pt-1 tabular-nums">
                <div className="text-[26px] leading-8 font-bold text-[#101828] tracking-tight">
                  {openTicketsCount}
                </div>
                <p className="text-[12.5px] text-[#475467] mt-1">
                  Hồ sơ KPH đang mở ·{' '}
                  <strong className="font-semibold text-[#B54708]">
                    {pendingHdcnCount} chờ sửa HDCN
                  </strong>
                </p>
                <p className="text-[11.5px] text-[#667085] mt-0.5">
                  Phê duyệt phương án xử lý v1, v2 &amp; đồng bộ HDCN
                </p>
              </div>
            </div>
          )}

          {/* Thẻ 4: Ngân sách AI & Kho Tri Thức (<= 300 USD) */}
          {aiConfig && (
            <div
              onClick={() => onNavigateTab?.('kaizen')}
              role={onNavigateTab ? 'button' : undefined}
              tabIndex={onNavigateTab ? 0 : undefined}
              onKeyDown={(e) => {
                if (onNavigateTab && (e.key === 'Enter' || e.key === ' ')) {
                  e.preventDefault();
                  onNavigateTab('kaizen');
                }
              }}
              className={`rounded-xl border p-4 sm:p-5 flex flex-col justify-between gap-2 transition-colors ${
                aiBudgetPct >= 90
                  ? 'bg-[#FFF8F8] border-[#FECACA]'
                  : aiBudgetPct >= 66
                  ? 'bg-[#FFFDF5] border-[#FDE68A]'
                  : 'bg-white border-[#EAECF0] shadow-[0_1px_2px_rgba(16,24,40,0.03)] hover:border-[#D0D5DD]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-[#101828]">
                  <Cpu className="w-4 h-4 text-[#4F46E5] shrink-0" aria-hidden="true" />
                  <span>Ngân sách AI &amp; Tri thức</span>
                </span>
                <ChevronRight className="w-4 h-4 text-[#98A2B3] shrink-0" aria-hidden="true" />
              </div>

              <div className="pt-1 space-y-2 tabular-nums">
                <div>
                  <div className="text-[24px] leading-8 font-bold text-[#101828] tracking-tight">
                    {aiConfig.monthly_cost_usd.toFixed(2)} USD
                  </div>
                  <p className="text-[12px] text-[#667085] mt-0.5">
                    Trần {aiConfig.monthly_budget_limit_usd.toFixed(0)} USD/tháng · Mức{' '}
                    <span className="font-semibold text-[#344054]">
                      {formatBudgetTier(aiConfig.budget_tier)}
                    </span>
                  </p>
                </div>

                <div
                  role="progressbar"
                  aria-valuenow={Math.round(aiBudgetPct)}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label="Tỷ lệ sử dụng ngân sách AI hàng tháng"
                  className="w-full h-1.5 rounded-full bg-[#F2F4F7] overflow-hidden"
                >
                  <div
                    className={`h-full rounded-full transition-all ${
                      aiBudgetPct >= 90
                        ? 'bg-[#E11D48]'
                        : aiBudgetPct >= 66
                        ? 'bg-[#F59E0B]'
                        : 'bg-[#4F46E5]'
                    }`}
                    style={{ width: `${Math.max(aiBudgetPct, 3)}%` }}
                  />
                </div>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* =====================================================================
          KHỐI 2: DẢI 4 THẺ TỔNG KẾT NỀN PASTEL DỊU (CHUẨN 01-TONG-QUAN-SAN-XUAT)
          (Chỉ đếm số đơn vị / số phiếu / số điểm nóng — KHÔNG BAO GIỜ cộng gộp % Hỏng/Xử lý)
         ===================================================================== */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 tabular-nums">
        <div className="rounded-xl bg-[#EFF4FF] p-4 flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-lg bg-white text-[#2563EB] shadow-2xs flex items-center justify-center shrink-0">
            <Factory className="w-5 h-5" aria-hidden="true" />
          </div>
          <div>
            <div className="text-[20px] leading-6 font-bold text-[#101828]">
              {data.evaluation_workshops.length}
            </div>
            <div className="text-[12px] text-[#475467] mt-0.5">
              Phân xưởng đánh giá độc lập
            </div>
          </div>
        </div>

        <div className="rounded-xl bg-[#ECFDF3] p-4 flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-lg bg-white text-[#16A34A] shadow-2xs flex items-center justify-center shrink-0">
            <CheckCircle2 className="w-5 h-5" aria-hidden="true" />
          </div>
          <div>
            <div className="text-[20px] leading-6 font-bold text-[#101828]">
              {totalShiftReports}
            </div>
            <div className="text-[12px] text-[#475467] mt-0.5">
              Phiếu báo cáo ca trong {days} ngày
            </div>
          </div>
        </div>

        <div className="rounded-xl bg-[#F9F5FF] p-4 flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-lg bg-white text-[#7C3AED] shadow-2xs flex items-center justify-center shrink-0">
            <Layers className="w-5 h-5" aria-hidden="true" />
          </div>
          <div>
            <div className="text-[20px] leading-6 font-bold text-[#101828]">
              {buckets.length}
            </div>
            <div className="text-[12px] text-[#475467] mt-0.5">
              Cụm mã SP × khuyết tật theo dõi
            </div>
          </div>
        </div>

        <div className="rounded-xl bg-[#FFF6ED] p-4 flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-lg bg-white text-[#EA580C] shadow-2xs flex items-center justify-center shrink-0">
            <Wrench className="w-5 h-5" aria-hidden="true" />
          </div>
          <div>
            <div className="text-[20px] leading-6 font-bold text-[#101828]">
              {nccnFlagCount}
            </div>
            <div className="text-[12px] text-[#475467] mt-0.5">
              Điểm nóng yêu cầu NCCN hỗ trợ
            </div>
          </div>
        </div>
      </section>

      {/* =====================================================================
          KHỐI 3: THANH BỘ LỌC KỲ & 3 THẺ HIỆU SUẤT ĐỘC LẬP TỪNG PHÂN XƯỞNG
         ===================================================================== */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[15px] font-bold text-[#101828]">
              Hiệu suất chất lượng theo từng phân xưởng đánh giá ({filteredWorkshops.length})
            </h2>
            <p className="text-[12.5px] text-[#667085] mt-0.5">
              Nét liền (●): % Hỏng (chuẩn &le; {SCRAP_BENCHMARK_PCT}%) · Nét đứt (■): % Xử lý (chuẩn &le;{' '}
              {REWORK_BENCHMARK_PCT}%) — Không cộng gộp giữa các công đoạn
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 text-[13px]">
            {data.evaluation_workshops.length > 1 && (
              <select
                aria-label="Lọc theo phân xưởng đánh giá"
                value={workshopFilter}
                onChange={(e) => setWorkshopFilter(e.target.value)}
                className="h-9 bg-white border border-[#D0D5DD] rounded-lg px-3 text-[13px] font-medium text-[#101828] focus:border-[#4F46E5]"
              >
                <option value="ALL">
                  Tất cả phân xưởng ({data.evaluation_workshops.length})
                </option>
                {data.evaluation_workshops.map((w) => (
                  <option key={w.workshop_code} value={w.workshop_code}>
                    {w.workshop_name}
                  </option>
                ))}
              </select>
            )}

            <select
              aria-label="Chọn chu kỳ phân tích"
              value={days}
              onChange={(e) => setDays(Number(e.target.value))}
              className="h-9 bg-white border border-[#D0D5DD] rounded-lg px-3 text-[13px] font-medium text-[#101828] tabular-nums focus:border-[#4F46E5]"
            >
              <option value={7}>Chu kỳ: 7 ngày qua</option>
              <option value={30}>Chu kỳ: 30 ngày qua</option>
              <option value={90}>Chu kỳ: 90 ngày qua</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {filteredWorkshops.map((ws) => {
            const firstPassQty = Math.max(
              0,
              ws.total_evaluated_qty - ws.total_scrap_qty - ws.total_rework_qty,
            );
            const firstPassPct =
              ws.total_evaluated_qty > 0
                ? ((firstPassQty * 100) / ws.total_evaluated_qty).toFixed(1)
                : '0.0';

            const scrapOverTarget = ws.scrap_rate_pct > SCRAP_BENCHMARK_PCT;
            const reworkOverTarget = ws.rework_rate_pct > REWORK_BENCHMARK_PCT;
            const isHealthy = !scrapOverTarget && !reworkOverTarget;

            return (
              <article
                key={ws.workshop_id}
                className="bg-white rounded-xl border border-[#EAECF0] p-5 flex flex-col justify-between space-y-4 shadow-[0_1px_2px_rgba(16,24,40,0.03)] hover:border-[#D0D5DD] transition-colors duration-150"
              >
                <div className="space-y-4">
                  {/* Đầu thẻ Phân xưởng */}
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-[15px] font-bold text-[#101828]">
                          {ws.workshop_name}
                        </h3>
                        <span className="px-2 py-0.5 rounded-md bg-[#F2F4F7] text-[11px] font-medium text-[#344054]">
                          {ws.workshop_code}
                        </span>
                      </div>
                      <p className="text-[12px] text-[#667085] mt-0.5 tabular-nums">
                        {ws.total_evaluated_qty.toLocaleString('vi-VN')} SP đánh giá · {ws.report_count}{' '}
                        báo cáo ca
                      </p>
                    </div>

                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11.5px] font-medium shrink-0 ${
                        isHealthy
                          ? 'bg-[#ECFDF3] text-[#027A48]'
                          : scrapOverTarget
                          ? 'bg-[#FEF3F2] text-[#B42318]'
                          : 'bg-[#FFFAEB] text-[#B54708]'
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className={`w-1.5 h-1.5 rounded-full ${
                          isHealthy
                            ? 'bg-[#12B76A]'
                            : scrapOverTarget
                            ? 'bg-[#F04438]'
                            : 'bg-[#F79009]'
                        }`}
                      />
                      <span>
                        {isHealthy
                          ? 'Đạt mục tiêu'
                          : scrapOverTarget
                          ? 'Cảnh báo phế'
                          : 'Chú ý sửa lại'}
                      </span>
                    </span>
                  </div>

                  {/* 3 Ô KPI Độc lập kiểu XBuddy Report Cards (Đạt ngay | % Hỏng | % Xử lý) */}
                  <div className="grid grid-cols-3 gap-2.5 tabular-nums">
                    {/* Tỷ lệ Đạt ngay */}
                    <div className="rounded-xl border border-[#EAECF0] bg-[#F9FAFB] p-3 space-y-1">
                      <div className="text-[11.5px] font-medium text-[#475467]">
                        Tỷ lệ đạt ngay
                      </div>
                      <div className="text-[21px] leading-7 font-bold text-[#101828]">
                        {firstPassPct}%
                      </div>
                      <div className="text-[11px] text-[#667085]">
                        {firstPassQty} / {ws.total_evaluated_qty} SP
                      </div>
                    </div>

                    {/* % Hỏng (Phế hủy) */}
                    <div
                      className={`rounded-xl border p-3 space-y-1 ${
                        scrapOverTarget
                          ? 'bg-[#FFF8F8] border-[#FECACA]'
                          : 'bg-white border-[#EAECF0]'
                      }`}
                    >
                      <div className="flex items-center gap-1 text-[11.5px] font-medium text-[#B42318]">
                        <AlertOctagon className="w-3 h-3 shrink-0" aria-hidden="true" />
                        <span>% Hỏng</span>
                      </div>
                      <div className="text-[21px] leading-7 font-bold text-[#D92D20]">
                        {ws.scrap_rate_pct.toFixed(1)}%
                      </div>
                      <div className="w-full h-1 rounded-full bg-[#F2F4F7] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[#E11D48]"
                          style={{
                            width: `${Math.min((ws.scrap_rate_pct / 10) * 100, 100)}%`,
                          }}
                        />
                      </div>
                      <div className="text-[11px] text-[#667085]">{ws.total_scrap_qty} SP hủy</div>
                    </div>

                    {/* % Xử lý (Sửa lại) */}
                    <div
                      className={`rounded-xl border p-3 space-y-1 ${
                        reworkOverTarget
                          ? 'bg-[#FFFDF5] border-[#FDE68A]'
                          : 'bg-white border-[#EAECF0]'
                      }`}
                    >
                      <div className="flex items-center gap-1 text-[11.5px] font-medium text-[#B54708]">
                        <Wrench className="w-3 h-3 shrink-0" aria-hidden="true" />
                        <span>% Xử lý</span>
                      </div>
                      <div className="text-[21px] leading-7 font-bold text-[#D97706]">
                        {ws.rework_rate_pct.toFixed(1)}%
                      </div>
                      <div className="w-full h-1 rounded-full bg-[#F2F4F7] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[#F59E0B]"
                          style={{
                            width: `${Math.min((ws.rework_rate_pct / 40) * 100, 100)}%`,
                          }}
                        />
                      </div>
                      <div className="text-[11px] text-[#667085]">{ws.total_rework_qty} SP sửa</div>
                    </div>
                  </div>
                </div>

                {/* Biểu đồ xu hướng ngày của riêng phân xưởng */}
                <div className="pt-3 border-t border-[#F2F4F7]">
                  <WorkshopTrendChart
                    workshopName={ws.workshop_name}
                    series={ws.daily_trend}
                    isDark={isDark}
                  />
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {/* =====================================================================
          KHỐI 4: BẢNG ĐIỂM NÓNG SẢN PHẨM × KHUYẾT TẬT & THẺ NHẮC VIỆC 15H–17H
         ===================================================================== */}
      {canViewTechMeeting && (
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Bảng Điểm nóng (8 cột) — Sentence-case header, liên kết Indigo, Status Pill có chấm */}
          <div className="lg:col-span-8 bg-white rounded-xl border border-[#EAECF0] shadow-[0_1px_2px_rgba(16,24,40,0.03)] overflow-hidden">
            <div className="p-5 pb-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-[15px] font-bold text-[#101828]">
                  Danh sách điểm nóng sản phẩm × khuyết tật ({filteredHotspots.length})
                </h3>
                <p className="text-[12.5px] text-[#667085] mt-0.5">
                  Tự động xếp hạng ưu tiên theo mức tăng phế, yêu cầu NCCN hỗ trợ &amp; tỷ lệ lỗi mới nhất
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                {/* Bộ nút lọc nhanh Segmented Pill kiểu 17-kiem-tra-chat-luong-cong-doan */}
                <div
                  role="group"
                  aria-label="Chế độ lọc điểm nóng"
                  className="inline-flex bg-[#F9FAFB] border border-[#EAECF0] rounded-lg p-0.5"
                >
                  <button
                    type="button"
                    onClick={() => setOnlyAlertHotspots(false)}
                    className={`px-2.5 py-1 rounded-md text-[12px] font-medium transition-colors ${
                      !onlyAlertHotspots
                        ? 'bg-[#4F46E5] text-white shadow-2xs'
                        : 'text-[#475467] hover:text-[#101828]'
                    }`}
                  >
                    Tất cả ({buckets.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setOnlyAlertHotspots(true)}
                    className={`px-2.5 py-1 rounded-md text-[12px] font-medium transition-colors ${
                      onlyAlertHotspots
                        ? 'bg-[#4F46E5] text-white shadow-2xs'
                        : 'text-[#475467] hover:text-[#101828]'
                    }`}
                  >
                    Cảnh báo nóng ({alertHotspotCount})
                  </button>
                </div>

                <div className="relative">
                  <Search
                    className="w-3.5 h-3.5 text-[#98A2B3] absolute left-2.5 top-2.5"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={hotspotQuery}
                    onChange={(e) => setHotspotQuery(e.target.value)}
                    placeholder="Tìm mã SP, mác thép, lỗi..."
                    aria-label="Lọc danh sách điểm nóng sản phẩm và lỗi"
                    className="h-8 border border-[#D0D5DD] rounded-lg pl-8 pr-2.5 text-[12.5px] w-48 focus:border-[#4F46E5]"
                  />
                </div>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse tabular-nums">
                <thead>
                  <tr className="bg-slate-100/90 border-y border-slate-200 text-slate-700">
                    <th className="py-2.5 px-3 font-bold whitespace-nowrap">Mã SP</th>
                    <th className="py-2.5 px-3 font-bold whitespace-nowrap">Tên sản phẩm</th>
                    <th className="py-2.5 px-3 font-bold whitespace-nowrap">Mác thép</th>
                    <th className="py-2.5 px-3 font-bold whitespace-nowrap">Loại lỗi</th>
                    <th className="py-2.5 px-3 font-bold whitespace-nowrap">Phân xưởng</th>
                    <th className="py-2.5 px-3 font-bold text-right whitespace-nowrap">
                      Ảnh hưởng / phế
                    </th>
                    <th className="py-2.5 px-3 font-bold text-right whitespace-nowrap">
                      Tỷ lệ mới nhất
                    </th>
                    <th className="py-2.5 px-3 font-bold whitespace-nowrap">
                      Trạng thái cảnh báo
                    </th>
                    <th className="py-2.5 px-3 font-bold text-right whitespace-nowrap sticky right-0 bg-slate-100">
                      Hồ sơ
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredHotspots.slice(0, 8).map((b) => {
                    const workshopsStr = b.workshops_seen.join(', ');
                    return (
                      <tr
                        key={`${b.product_id}-${b.defect_type_id}`}
                        className="hover:bg-slate-50/80 transition-colors duration-150"
                      >
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          {canViewDossier && onJumpToProductDossier ? (
                            <button
                              type="button"
                              onClick={() => onJumpToProductDossier(b.product_id)}
                              className="font-mono font-bold text-[#4F46E5] hover:text-[#4338CA] hover:underline"
                            >
                              {b.product_code}
                            </button>
                          ) : (
                            <span className="font-mono font-bold text-[#4F46E5]">
                              {b.product_code}
                            </span>
                          )}
                        </td>

                        <td
                          className="py-2.5 px-3 font-semibold text-[#101828] max-w-[180px] truncate whitespace-nowrap"
                          title={b.product_name}
                        >
                          {b.product_name}
                        </td>

                        <td
                          className="py-2.5 px-3 text-slate-600 max-w-[150px] truncate whitespace-nowrap"
                          title={b.steel_grade}
                        >
                          {b.steel_grade || '—'}
                        </td>

                        <td
                          className="py-2.5 px-3 font-semibold text-rose-800 max-w-[190px] truncate whitespace-nowrap"
                          title={b.defect_name}
                        >
                          {b.defect_name}
                        </td>

                        <td
                          className="py-2.5 px-3 text-slate-600 max-w-[180px] truncate whitespace-nowrap"
                          title={workshopsStr}
                        >
                          {workshopsStr}
                        </td>

                        <td className="py-2.5 px-3 text-right whitespace-nowrap">
                          <span className="font-semibold text-[#101828]">
                            {b.total_affected_qty}
                          </span>
                          {b.total_scrap_qty > 0 && (
                            <span className="ml-1 text-[11px] text-[#D92D20] font-semibold">
                              ({b.total_scrap_qty} hủy)
                            </span>
                          )}
                        </td>

                        <td className="py-2.5 px-3 text-right font-bold text-[#101828] whitespace-nowrap">
                          {b.latest_rate_pct.toFixed(1)}%
                        </td>

                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5 whitespace-nowrap">
                            {b.alerts.requested_nccn && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#FEF3F2] text-[11px] font-semibold text-[#B42318] whitespace-nowrap">
                                <span
                                  aria-hidden="true"
                                  className="w-1.5 h-1.5 rounded-full bg-[#F04438]"
                                />
                                Cần NCCN
                              </span>
                            )}
                            {b.alerts.scrap_rising && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#FFFAEB] text-[11px] font-semibold text-[#B54708] whitespace-nowrap">
                                <span
                                  aria-hidden="true"
                                  className="w-1.5 h-1.5 rounded-full bg-[#F79009]"
                                />
                                Có phế / tăng phế
                              </span>
                            )}
                            {b.ticket_code && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#EEF2FF] text-[11px] font-semibold text-[#4338CA] whitespace-nowrap">
                                <span
                                  aria-hidden="true"
                                  className="w-1.5 h-1.5 rounded-full bg-[#4F46E5]"
                                />
                                {b.ticket_code}
                              </span>
                            )}
                            {!b.alerts.requested_nccn &&
                              !b.alerts.scrap_rising &&
                              !b.ticket_code && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#F2F4F7] text-[11px] font-medium text-[#344054] whitespace-nowrap">
                                  <span
                                    aria-hidden="true"
                                    className="w-1.5 h-1.5 rounded-full bg-[#98A2B3]"
                                  />
                                  Theo dõi thường
                                </span>
                              )}
                          </div>
                        </td>

                        <td className="py-2 px-3 text-right whitespace-nowrap sticky right-0 bg-white/95">
                          {canViewDossier && onJumpToProductDossier ? (
                            <button
                              type="button"
                              onClick={() => onJumpToProductDossier(b.product_id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[#EAECF0] bg-white hover:bg-[#EEF2FF] hover:border-[#C7D2FE] text-xs font-semibold text-[#4F46E5] transition-colors duration-150"
                            >
                              <FolderSearch className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Hồ sơ SP</span>
                            </button>
                          ) : (
                            <span className="text-[#98A2B3]">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {filteredHotspots.length === 0 && (
                    <tr>
                      <td colSpan={9} className="py-10 text-center text-[#667085] text-xs">
                        Không có điểm nóng khuyết tật nào khớp bộ lọc hiện tại.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Cột Phải (4 cột): Nhắc ban hành lại HDCN & Bất thường Ca đêm Đúc 1 */}
          <div className="lg:col-span-4 space-y-4">
            <div className="bg-white rounded-xl border border-[#EAECF0] shadow-[0_1px_2px_rgba(16,24,40,0.03)] p-5 space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <h4 className="font-bold text-[14px] text-[#101828] flex items-center gap-2">
                  <FileWarning className="w-4 h-4 text-[#D97706]" aria-hidden="true" />
                  <span>Nhắc cập nhật lại HDCN ({pendingHdcnCount})</span>
                </h4>
                {onNavigateTab && (
                  <button
                    type="button"
                    onClick={() => onNavigateTab('tech_meeting')}
                    className="text-[12.5px] font-semibold text-[#4F46E5] hover:text-[#4338CA]"
                  >
                    Chi tiết
                  </button>
                )}
              </div>

              {agenda && agenda.pending_hdcn_reissues.length > 0 ? (
                <div className="space-y-2.5">
                  {agenda.pending_hdcn_reissues.slice(0, 4).map((item) => (
                    <div
                      key={item.rec_id}
                      className="rounded-xl bg-[#FFFDF5] border border-[#FDE68A] p-3 space-y-1"
                    >
                      <div className="flex items-center justify-between text-[12px] font-semibold text-[#101828]">
                        <span className="text-[#4F46E5]">
                          {item.product_code} · PA v{item.version_no}
                        </span>
                        <span className="text-[11px] font-mono text-[#B54708]">
                          {item.ticket_code}
                        </span>
                      </div>
                      <div className="text-[12px] text-[#475467] line-clamp-2">
                        {item.process_change_summary || 'Cần ban hành lại HDCN theo nghị quyết họp.'}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="rounded-xl bg-[#ECFDF3] border border-[#ABEFC6] p-3.5 flex items-center gap-2.5 text-[#027A48] font-medium">
                  <ShieldCheck className="w-4 h-4 text-[#16A34A] shrink-0" aria-hidden="true" />
                  <span>Tất cả phương án đổi công nghệ đều đã đồng bộ HDCN.</span>
                </div>
              )}
            </div>

            <div className="bg-white rounded-xl border border-[#EAECF0] shadow-[0_1px_2px_rgba(16,24,40,0.03)] p-5 space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <h4 className="font-bold text-[14px] text-[#101828] flex items-center gap-2">
                  <Flame className="w-4 h-4 text-[#E11D48]" aria-hidden="true" />
                  <span>Bất thường ca đêm Đúc 1 ({nightAnomalies})</span>
                </h4>
              </div>

              {agenda && agenda.morning_duc1_anomalies.length > 0 ? (
                <div className="space-y-2.5">
                  {agenda.morning_duc1_anomalies.slice(0, 4).map((an, idx) => (
                    <div
                      key={`${an.report_id}-${idx}`}
                      className="rounded-xl bg-[#FFF8F8] border border-[#FECACA] p-3 space-y-1 tabular-nums"
                    >
                      <div className="flex items-center justify-between text-[12px] font-semibold">
                        <span className="text-[#B42318]">{an.product_code}</span>
                        <span className="text-[#667085]">{an.report_date}</span>
                      </div>
                      <div className="text-[11.5px] font-medium text-[#344054]">
                        CK: {an.vacuum_actual_min_kgcm2 ?? '—'}÷{an.vacuum_actual_max_kgcm2 ?? '—'} ·
                        Nhiệt: {an.pour_temp_actual_c ?? '—'}°C
                      </div>
                      {an.anomaly_note && (
                        <div className="text-[12px] text-[#667085] line-clamp-2">
                          {an.anomaly_note}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-[#667085] py-3 text-[12.5px]">
                  Không ghi nhận dòng vượt ngưỡng mới từ ca đêm PX Đúc 1.
                </p>
              )}
            </div>
          </div>
        </section>
      )}

      {data.scope === 'OWN_WORKSHOP_ONLY' && (
        <div className="bg-[#EEF2FF] border border-[#C7D2FE] rounded-xl p-3.5 text-[12.5px] text-[#312E81] flex items-center gap-2.5">
          <ShieldAlert className="w-4 h-4 text-[#4F46E5] shrink-0" aria-hidden="true" />
          <span>
            Tài khoản Phân xưởng chỉ hiển thị số liệu thống kê độc lập của chính đơn vị mình theo ma trận phân quyền RBAC.
          </span>
        </div>
      )}
    </div>
  );
};
