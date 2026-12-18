import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  ClipboardCheck,
  Clock,
  Coins,
  Cpu,
  Factory,
  FileCheck2,
  FileWarning,
  Flame,
  Layers,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  TrendingUp,
  Wrench,
} from 'lucide-react';
import { apiFetch } from '../api';
import { useToast } from './ui/ToastProvider';
import {
  AggregationBucketItem,
  AiProviderConfigData,
  AuthSession,
  ChairmanDashboardPayload,
  KaizenReportDocumentItem,
  MeetingAgendaPayload,
  PieceworkClaimSheetItem,
} from '../types';
import { NavTabKey, ThemeMode } from './Layout';
import { formatBudgetTier } from '../vnLabels';

interface ChairmanDashboardProps {
  session: AuthSession;
  theme?: ThemeMode;
  onNavigateTab?: (tab: NavTabKey) => void;
  onOpenTicket?: (ticketId: number) => void;
  onJumpToProductDossier?: (productId: number) => void;
}

type WorkshopDailyPoint =
  ChairmanDashboardPayload['evaluation_workshops'][number]['daily_trend'][number];

const SCRAP_BENCHMARK_PCT = 2.0;
const REWORK_BENCHMARK_PCT = 10.0;
/** Một số lẻ như cũ, chỉ thêm số thứ hai khi nó khác 0 (2.01% vượt ngưỡng 2%). */
const formatRate = (value: number) => value.toFixed(2).replace(/0$/, '');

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

  const W = 340;
  const H = 148;
  const padL = 38;
  const padR = 34;
  const padT = 14;
  const padB = 24;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const maxVal = Math.max(
    15,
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
        className="w-full h-auto rounded-lg p-0.5 select-none"
        style={{ backgroundColor: 'var(--vico-bg-elevated)' }}
      >
        {[0, 0.5, 1].map((ratio) => {
          const val = Math.round(yCeil * ratio);
          const y = yOf(val);
          return (
            <g key={ratio}>
              <line x1={padL} y1={y} x2={W - padR} y2={y} stroke={gridStroke} strokeWidth={1} />
              <text
                x={padL - 6}
                y={y + 4}
                textAnchor="end"
                fill={axisText}
                fontSize="11.5"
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

        {/* Đường mục tiêu tham chiếu ngang: % Hỏng <= 2% và % Xử lý <= 10% */}
        <g aria-hidden="true">
          <line
            x1={padL}
            y1={yOf(REWORK_BENCHMARK_PCT)}
            x2={W - padR}
            y2={yOf(REWORK_BENCHMARK_PCT)}
            stroke={reworkColor}
            strokeOpacity={0.55}
            strokeWidth={1}
            strokeDasharray="3 3"
          />
          <text
            x={W - padR + 3}
            y={yOf(REWORK_BENCHMARK_PCT) + 3.5}
            textAnchor="start"
            fill={reworkColor}
            fontSize="10.5"
            fontWeight="600"
            fontFamily="var(--font-sans)"
          >
            {REWORK_BENCHMARK_PCT}%
          </text>

          <line
            x1={padL}
            y1={yOf(SCRAP_BENCHMARK_PCT)}
            x2={W - padR}
            y2={yOf(SCRAP_BENCHMARK_PCT)}
            stroke={scrapColor}
            strokeOpacity={0.55}
            strokeWidth={1}
            strokeDasharray="3 3"
          />
          <text
            x={W - padR + 3}
            y={yOf(SCRAP_BENCHMARK_PCT) + 3.5}
            textAnchor="start"
            fill={scrapColor}
            fontSize="10.5"
            fontWeight="600"
            fontFamily="var(--font-sans)"
          >
            {SCRAP_BENCHMARK_PCT}%
          </text>
        </g>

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
          y={H - 5}
          textAnchor="start"
          fill={axisText}
          fontSize="11.5"
          fontFamily="var(--font-sans)"
        >
          {series[0].date.slice(5)}
        </text>
        {series.length > 1 && (
          <text
            x={W - padR}
            y={H - 5}
            textAnchor="end"
            fill={axisText}
            fontSize="11.5"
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
        <div className="mt-2 max-h-36 overflow-auto rounded-lg border border-[#EAECF0]">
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
  onOpenTicket,
  onJumpToProductDossier,
}) => {
  const { toast } = useToast();
  const isDark = theme === 'dark';
  const canViewTechMeeting = Boolean(session.permissions['tech_meeting.view']);
  const canViewAiConfig =
    session.user.role_code === 'BAN_GIAM_DOC' ||
    Boolean(session.permissions['system_settings.manage_rbac']);
  const canViewDossier = Boolean(session.permissions['ai_chat.access']);
  const canViewPiecework = Boolean(session.permissions['piecework.view']);
  const canVerifyKscl = Boolean(session.permissions['piecework.verify_kscl']);
  const canApproveDirector = Boolean(
    session.permissions['piecework.approve_tech_director'],
  );
  const canViewKaizen = Boolean(session.permissions['kaizen.view']);
  const showApprovalQueue =
    session.user.role_code === 'GIAM_DOC_KY_THUAT' ||
    session.user.role_code === 'BAN_GIAM_DOC' ||
    session.user.role_code === 'PHONG_KSCL';

  const [days, setDays] = useState<number>(30);
  const [workshopFilter, setWorkshopFilter] = useState<string>('ALL');
  const [hotspotQuery, setHotspotQuery] = useState<string>('');
  const [onlyAlertHotspots, setOnlyAlertHotspots] = useState<boolean>(false);
  const [showAllHotspots, setShowAllHotspots] = useState<boolean>(false);
  const [showAllHdcn, setShowAllHdcn] = useState<boolean>(false);
  const [showAllNightAnomalies, setShowAllNightAnomalies] = useState<boolean>(false);
  const [isMobile, setIsMobile] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 767px)').matches
      : false,
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(max-width: 767px)');
    const sync = () => setIsMobile(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  const workshopsSectionRef = useRef<HTMLElement | null>(null);
  const hotspotsSectionRef = useRef<HTMLElement | null>(null);

  const [data, setData] = useState<ChairmanDashboardPayload | null>(null);
  const [buckets, setBuckets] = useState<AggregationBucketItem[]>([]);
  const [agenda, setAgenda] = useState<MeetingAgendaPayload | null>(null);
  const [aiConfig, setAiConfig] = useState<AiProviderConfigData | null>(null);
  const [pieceworkSheets, setPieceworkSheets] = useState<PieceworkClaimSheetItem[]>([]);
  const [kaizenReports, setKaizenReports] = useState<KaizenReportDocumentItem[]>([]);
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
      const aiCfgPromise = canViewAiConfig
        ? apiFetch<AiProviderConfigData>('/api/kb/ai-config').catch(() => null)
        : Promise.resolve(null);
      const pieceworkPromise =
        showApprovalQueue && canViewPiecework
          ? apiFetch<PieceworkClaimSheetItem[]>('/api/piecework/sheets').catch(
              () => [] as PieceworkClaimSheetItem[],
            )
          : Promise.resolve([] as PieceworkClaimSheetItem[]);
      const kaizenPromise =
        showApprovalQueue && canViewKaizen
          ? apiFetch<KaizenReportDocumentItem[]>('/api/kaizen/reports').catch(
              () => [] as KaizenReportDocumentItem[],
            )
          : Promise.resolve([] as KaizenReportDocumentItem[]);

      const [dashRes, aggRes, agdRes, aiRes, pwRes, kzRes] = await Promise.all([
        dashPromise,
        aggPromise,
        agendaPromise,
        aiCfgPromise,
        pieceworkPromise,
        kaizenPromise,
      ]);

      setData(dashRes);
      setBuckets(aggRes);
      setAgenda(agdRes);
      setAiConfig(aiRes);
      setPieceworkSheets(pwRes);
      setKaizenReports(kzRes);
    } catch (err) {
      toast.error(`Không tải được Dashboard Điều hành: ${(err as Error).message}`);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    loadDashboardData(false);
  }, [
    days,
    canViewTechMeeting,
    canViewAiConfig,
    showApprovalQueue,
    canViewPiecework,
    canViewKaizen,
  ]);

  useEffect(() => {
    setShowAllHotspots(false);
  }, [days, workshopFilter, hotspotQuery, onlyAlertHotspots]);

  const selectedWorkshop = useMemo(() => {
    if (!data || workshopFilter === 'ALL') return null;
    return (
      data.evaluation_workshops.find((w) => w.workshop_code === workshopFilter) || null
    );
  }, [data, workshopFilter]);

  const filteredWorkshops = useMemo(() => {
    if (!data) return [];
    if (workshopFilter === 'ALL') return data.evaluation_workshops;
    return data.evaluation_workshops.filter((w) => w.workshop_code === workshopFilter);
  }, [data, workshopFilter]);

  const filteredHotspots = useMemo(() => {
    const q = hotspotQuery.trim().toLowerCase();
    return buckets.filter((b) => {
      if (onlyAlertHotspots && b.alert_score === 0) return false;
      if (
        selectedWorkshop &&
        !b.workshops_seen.some(
          (name) =>
            name === selectedWorkshop.workshop_name ||
            name === selectedWorkshop.workshop_code,
        )
      ) {
        return false;
      }
      if (!q) return true;
      return (
        b.product_code.toLowerCase().includes(q) ||
        b.product_name.toLowerCase().includes(q) ||
        b.defect_name.toLowerCase().includes(q) ||
        b.steel_grade.toLowerCase().includes(q)
      );
    });
  }, [buckets, hotspotQuery, onlyAlertHotspots, selectedWorkshop]);

  const displayedHotspots = showAllHotspots
    ? filteredHotspots
    : filteredHotspots.slice(0, 8);

  const pendingPieceworkSheets = useMemo(() => {
    if (!showApprovalQueue || !canViewPiecework) return [];
    return pieceworkSheets.filter(
      (s) =>
        (s.status === 'PENDING_KSCL' && canVerifyKscl) ||
        (s.status === 'PENDING_TECH_DIRECTOR' && canApproveDirector),
    );
  }, [
    showApprovalQueue,
    canViewPiecework,
    pieceworkSheets,
    canVerifyKscl,
    canApproveDirector,
  ]);
  const pendingPieceworkKsclCount = pendingPieceworkSheets.filter(
    (s) => s.status === 'PENDING_KSCL',
  ).length;
  const pendingPieceworkDirectorCount = pendingPieceworkSheets.filter(
    (s) => s.status === 'PENDING_TECH_DIRECTOR',
  ).length;
  const pendingKphStep3Tickets = useMemo(
    () => (agenda?.open_tickets || []).filter((t) => t.status === 'DRAFT_READY'),
    [agenda],
  );
  const pendingKphStep6Tickets = useMemo(
    () =>
      (agenda?.open_tickets || []).filter(
        (t) => t.status === 'PENDING_LESSON_APPROVAL',
      ),
    [agenda],
  );
  const pendingKaizenReports = useMemo(
    () => kaizenReports.filter((r) => r.status === 'PENDING_APPROVAL'),
    [kaizenReports],
  );
  const totalApprovalQueueCount =
    pendingPieceworkSheets.length +
    pendingKphStep3Tickets.length +
    pendingKphStep6Tickets.length +
    pendingKaizenReports.length;

  if (loading && !data) {
    const skeletonTopCount =
      2 + (canViewTechMeeting ? 1 : 0) + (canViewAiConfig ? 1 : 0);
    const skeletonGridCls =
      skeletonTopCount >= 4
        ? 'grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4'
        : skeletonTopCount === 3
          ? 'grid grid-cols-1 md:grid-cols-3 gap-4'
          : 'grid grid-cols-1 sm:grid-cols-2 gap-4';

    return (
      <div className="space-y-6" aria-busy="true" aria-label="Đang tải dữ liệu Dashboard">
        <div className="h-12 w-full max-w-xs rounded-lg bg-white border border-[#EAECF0] animate-pulse" />
        <div className={skeletonGridCls}>
          {Array.from({ length: skeletonTopCount }, (_, k) => (
            <div
              key={k}
              className="h-36 rounded-xl bg-white border border-[#EAECF0] animate-pulse"
            />
          ))}
        </div>
        <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4">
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

  const topCardCount =
    (data.casting_duc1_summary ? 2 : 0) +
    (canViewTechMeeting && agenda ? 1 : 0) +
    (aiConfig ? 1 : 0);

  const topGridCls =
    topCardCount >= 4
      ? 'grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4'
      : topCardCount === 3
        ? 'grid grid-cols-1 md:grid-cols-3 gap-4'
        : topCardCount === 2
          ? 'grid grid-cols-1 sm:grid-cols-2 gap-4'
          : 'grid grid-cols-1 max-w-md gap-4';

  return (
    <div className="space-y-6">
      {/* =====================================================================
          TIÊU ĐỀ TRANG TRÊN NỀN CANVAS SẠCH + NÚT HÀNH ĐỘNG INDIGO (CHUẨN XBUDDY)
         ===================================================================== */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-[22px] leading-7 font-bold tracking-[-0.015em] text-[#101828]">
            Trung tâm điều hành chất lượng &amp; công nghệ đúc VICO
          </h1>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#EEF2FF] text-[#4338CA] text-[11.5px] font-medium">
            <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-[#4F46E5]" />
            {data.scope === 'ALL_WORKSHOPS' ? 'Toàn Nhà Máy' : 'Nội bộ Phân Xưởng'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:gap-2.5 w-full sm:w-auto">
          <div
            role="group"
            aria-label="Chọn chu kỳ phân tích toàn Dashboard"
            className="min-h-[44px] sm:h-9 sm:min-h-0 inline-flex items-center rounded-lg border p-0.5 text-[12.5px] tabular-nums"
            style={{
              backgroundColor: 'var(--vico-bg-muted)',
              borderColor: 'var(--vico-border)',
            }}
          >
            {[7, 30, 90].map((d) => {
              const active = days === d;
              return (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDays(d)}
                  aria-pressed={active}
                  className={`min-h-[44px] sm:min-h-0 sm:h-full px-2.5 rounded-md border transition-colors ${
                    active ? 'font-semibold shadow-2xs' : 'border-transparent font-medium'
                  }`}
                  style={
                    active
                      ? {
                          backgroundColor: 'var(--vico-bg-surface)',
                          borderColor: 'var(--vico-border-strong)',
                          color: 'var(--vico-primary-text)',
                        }
                      : {
                          color: 'var(--vico-text-muted)',
                        }
                  }
                >
                  {d} ngày
                </button>
              );
            })}
          </div>

          <button
            type="button"
            disabled={refreshing}
            onClick={() => loadDashboardData(true)}
            aria-label="Làm mới số liệu Dashboard"
            className="min-h-[44px] sm:min-h-0 sm:h-9 px-3.5 inline-flex items-center gap-1.5 rounded-lg border border-[#D0D5DD] bg-white hover:bg-[#F9FAFB] text-[13px] font-medium text-[#344054] transition-colors duration-150 disabled:opacity-50"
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
              className="min-h-[44px] sm:min-h-0 sm:h-9 px-4 inline-flex items-center gap-1.5 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white text-[13px] font-semibold shadow-2xs transition-colors duration-150"
            >
              <ClipboardCheck className="w-4 h-4" aria-hidden="true" />
              <span>Họp Công nghệ</span>
            </button>
          ) : (
            onNavigateTab && (
              <button
                type="button"
                onClick={() => onNavigateTab('report_book')}
                className="min-h-[44px] sm:min-h-0 sm:h-9 px-4 inline-flex items-center gap-1.5 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white text-[13px] font-semibold shadow-2xs transition-colors duration-150"
              >
                <FileCheck2 className="w-4 h-4" aria-hidden="true" />
                <span>Mở Sổ báo cáo</span>
              </button>
            )
          )}
        </div>
      </div>

      {/* =====================================================================
          HÀNG ĐỢI CHỜ DUYỆT (DÀNH CHO GĐKT / BAN GIÁM ĐỐC / PHÒNG KSCL)
         ===================================================================== */}
      {showApprovalQueue && (
        <section
          aria-label="Hàng đợi chờ duyệt"
          className="rounded-xl border p-4 space-y-3"
          style={{
            backgroundColor: 'var(--vico-bg-surface)',
            borderColor:
              totalApprovalQueueCount > 0
                ? 'var(--vico-warning)'
                : 'var(--vico-border)',
            boxShadow: 'var(--vico-shadow-sm)',
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span
                className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
                style={{
                  backgroundColor:
                    totalApprovalQueueCount > 0
                      ? 'var(--vico-warning-soft)'
                      : 'var(--vico-success-soft)',
                  color:
                    totalApprovalQueueCount > 0
                      ? 'var(--vico-warning-text)'
                      : 'var(--vico-success-text)',
                }}
              >
                <Clock className="w-4 h-4" aria-hidden="true" />
              </span>
              <div>
                <h2 className="text-[14px] font-bold text-[#101828]">
                  Hàng đợi Chờ Duyệt ({totalApprovalQueueCount} việc)
                </h2>
                <p className="text-[11.5px] text-[#667085]">
                  Bấm vào từng hạng mục để nhảy thẳng tới danh sách hoặc hồ sơ cần duyệt.
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 tabular-nums">
            {canViewPiecework && (
              <button
                type="button"
                onClick={() => onNavigateTab?.('piecework_sheets')}
                className="text-left rounded-xl border p-3.5 transition-colors hover:opacity-95 flex items-start justify-between gap-2"
                style={{
                  backgroundColor:
                    pendingPieceworkSheets.length > 0
                      ? 'var(--vico-warning-soft)'
                      : 'var(--vico-bg-elevated)',
                  borderColor:
                    pendingPieceworkSheets.length > 0
                      ? 'var(--vico-warning)'
                      : 'var(--vico-border)',
                }}
              >
                <div className="min-w-0 space-y-1">
                  <div className="text-[11.5px] font-semibold text-[#475467] flex items-center gap-1.5">
                    <Coins className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>Phiếu lương khoán</span>
                  </div>
                  <div className="text-[22px] leading-7 font-bold text-[#101828]">
                    {pendingPieceworkSheets.length}{' '}
                    <span className="text-xs font-medium text-[#667085]">phiếu</span>
                  </div>
                  <div className="text-[11px] text-[#667085] whitespace-normal break-words leading-snug">
                    {pendingPieceworkSheets.length > 0
                      ? [
                          pendingPieceworkKsclCount > 0
                            ? `${pendingPieceworkKsclCount} chờ KSCL`
                            : '',
                          pendingPieceworkDirectorCount > 0
                            ? `${pendingPieceworkDirectorCount} chờ GĐKT`
                            : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')
                      : 'Không có phiếu chờ duyệt'}
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-[#98A2B3] shrink-0 mt-0.5" />
              </button>
            )}

            {canViewTechMeeting && (
              <button
                type="button"
                onClick={() => {
                  if (pendingKphStep3Tickets.length > 0 && onOpenTicket) {
                    onOpenTicket(pendingKphStep3Tickets[0].id);
                  } else {
                    onNavigateTab?.('tech_meeting');
                  }
                }}
                className="text-left rounded-xl border p-3.5 transition-colors hover:opacity-95 flex items-start justify-between gap-2"
                style={{
                  backgroundColor:
                    pendingKphStep3Tickets.length > 0
                      ? 'var(--vico-primary-soft)'
                      : 'var(--vico-bg-elevated)',
                  borderColor:
                    pendingKphStep3Tickets.length > 0
                      ? 'var(--vico-primary)'
                      : 'var(--vico-border)',
                }}
              >
                <div className="min-w-0 space-y-1">
                  <div className="text-[11.5px] font-semibold text-[#475467] flex items-center gap-1.5">
                    <ClipboardCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>KPH chờ duyệt Bước 3</span>
                  </div>
                  <div className="text-[22px] leading-7 font-bold text-[#101828]">
                    {pendingKphStep3Tickets.length}{' '}
                    <span className="text-xs font-medium text-[#667085]">hồ sơ</span>
                  </div>
                  <div className="text-[11px] text-[#667085] whitespace-normal break-words leading-snug">
                    {pendingKphStep3Tickets.length > 0
                      ? pendingKphStep3Tickets
                          .slice(0, 2)
                          .map((t) => t.code)
                          .join(', ')
                      : 'Không có KPH chờ Bước 3'}
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-[#98A2B3] shrink-0 mt-0.5" />
              </button>
            )}

            {canViewTechMeeting && (
              <button
                type="button"
                onClick={() => {
                  if (pendingKphStep6Tickets.length > 0 && onOpenTicket) {
                    onOpenTicket(pendingKphStep6Tickets[0].id);
                  } else {
                    onNavigateTab?.('tech_meeting');
                  }
                }}
                className="text-left rounded-xl border p-3.5 transition-colors hover:opacity-95 flex items-start justify-between gap-2"
                style={{
                  backgroundColor:
                    pendingKphStep6Tickets.length > 0
                      ? 'var(--vico-info-soft)'
                      : 'var(--vico-bg-elevated)',
                  borderColor:
                    pendingKphStep6Tickets.length > 0
                      ? 'var(--vico-info)'
                      : 'var(--vico-border)',
                }}
              >
                <div className="min-w-0 space-y-1">
                  <div className="text-[11.5px] font-semibold text-[#475467] flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>KPH chờ duyệt Bước 6</span>
                  </div>
                  <div className="text-[22px] leading-7 font-bold text-[#101828]">
                    {pendingKphStep6Tickets.length}{' '}
                    <span className="text-xs font-medium text-[#667085]">bài học</span>
                  </div>
                  <div className="text-[11px] text-[#667085] whitespace-normal break-words leading-snug">
                    {pendingKphStep6Tickets.length > 0
                      ? pendingKphStep6Tickets
                          .slice(0, 2)
                          .map((t) => t.code)
                          .join(', ')
                      : 'Không có bài học chờ duyệt'}
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-[#98A2B3] shrink-0 mt-0.5" />
              </button>
            )}

            {canViewKaizen && (
              <button
                type="button"
                onClick={() => onNavigateTab?.('kaizen_projects')}
                className="text-left rounded-xl border p-3.5 transition-colors hover:opacity-95 flex items-start justify-between gap-2"
                style={{
                  backgroundColor:
                    pendingKaizenReports.length > 0
                      ? 'var(--vico-warning-soft)'
                      : 'var(--vico-bg-elevated)',
                  borderColor:
                    pendingKaizenReports.length > 0
                      ? 'var(--vico-warning)'
                      : 'var(--vico-border)',
                }}
              >
                <div className="min-w-0 space-y-1">
                  <div className="text-[11.5px] font-semibold text-[#475467] flex items-center gap-1.5">
                    <FileCheck2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>Kaizen chờ duyệt</span>
                  </div>
                  <div className="text-[22px] leading-7 font-bold text-[#101828]">
                    {pendingKaizenReports.length}{' '}
                    <span className="text-xs font-medium text-[#667085]">báo cáo</span>
                  </div>
                  <div className="text-[11px] text-[#667085] whitespace-normal break-words leading-snug">
                    {pendingKaizenReports.length > 0
                      ? 'Bấm để vào duyệt báo cáo cải tiến'
                      : 'Không có báo cáo Kaizen chờ duyệt'}
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-[#98A2B3] shrink-0 mt-0.5" />
              </button>
            )}
          </div>
        </section>
      )}

      {/* =====================================================================
          KHỐI 1: TỔNG QUAN ĐIỀU HÀNH & CẢNH BÁO (THẺ TRẮNG + HỒNG NHẠT + VÀNG KEM)
         ===================================================================== */}
      <section className="space-y-3">
        <div className={topGridCls}>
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
              className="bg-white rounded-xl border border-[#EAECF0] p-4 sm:p-5 flex flex-col shadow-[0_1px_2px_rgba(16,24,40,0.03)] hover:border-[#D0D5DD] transition-colors cursor-pointer"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-[#101828] min-w-0">
                  <TrendingUp className="w-4 h-4 text-[#16A34A] shrink-0" aria-hidden="true" />
                  <span className="whitespace-normal break-words leading-snug">{data.casting_duc1_summary.workshop_name}</span>
                </span>
                <ChevronRight className="w-4 h-4 text-[#98A2B3] shrink-0" aria-hidden="true" />
              </div>

              <div className="mt-3 mb-3 tabular-nums">
                <div className="text-[28px] leading-8 font-bold text-[#101828] tracking-tight">
                  {data.casting_duc1_summary.total_cast_pcs.toLocaleString('vi-VN')}
                </div>
                <p className="text-[12.5px] leading-5 text-[#667085] mt-1 whitespace-normal break-words">
                  SP đã rót · {data.casting_duc1_summary.report_count} ca trực BM.KTCN.04.02
                </p>
              </div>

              <div className="mt-auto pt-3 border-t border-[#EAECF0] flex flex-wrap items-center justify-between gap-2 text-[11.5px] tabular-nums">
                <span className="text-[#475467] whitespace-normal break-words leading-snug">
                  TB{' '}
                  <strong className="font-semibold text-[#101828]">
                    {Math.round(
                      data.casting_duc1_summary.total_cast_pcs /
                        Math.max(1, data.casting_duc1_summary.report_count),
                    ).toLocaleString('vi-VN')}
                  </strong>{' '}
                  SP/ca
                </span>
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium shrink-0 ${
                    specViolations === 0
                      ? 'bg-[#ECFDF3] text-[#027A48]'
                      : 'bg-[#FEF3F2] text-[#B42318]'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`w-1.5 h-1.5 rounded-full ${
                      specViolations === 0 ? 'bg-[#12B76A]' : 'bg-[#F04438]'
                    }`}
                  />
                  {specViolations === 0
                    ? 'Đạt ngưỡng công nghệ'
                    : `${specViolations} dòng cần rà soát`}
                </span>
              </div>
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
              className={`rounded-xl border p-4 sm:p-5 flex flex-col transition-colors cursor-pointer ${
                specViolations > 0 || nightAnomalies > 0
                  ? 'bg-[#FFF8F8] border-[#FECACA] hover:border-[#FDA29B]'
                  : 'bg-white border-[#EAECF0] shadow-[0_1px_2px_rgba(16,24,40,0.03)] hover:border-[#D0D5DD]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-[#101828] min-w-0">
                  <AlertTriangle
                    className={`w-4 h-4 shrink-0 ${
                      specViolations > 0 ? 'text-[#D92D20]' : 'text-[#16A34A]'
                    }`}
                    aria-hidden="true"
                  />
                  <span className="whitespace-normal break-words leading-snug">Lệch ngưỡng Áp / Nhiệt / Tốc</span>
                </span>
                <ChevronRight className="w-4 h-4 text-[#98A2B3] shrink-0" aria-hidden="true" />
              </div>

              <div className="mt-3 mb-3 tabular-nums">
                <div className="text-[28px] leading-8 font-bold text-[#101828] tracking-tight">
                  {specViolations}
                </div>
                {specViolations > 0 || nightAnomalies > 0 ? (
                  <p className="text-[12.5px] leading-5 font-medium text-[#D92D20] mt-1 whitespace-normal break-words">
                    {specViolations} dòng cảnh báo · {nightAnomalies} bất thường ca đêm
                  </p>
                ) : (
                  <p className="text-[12.5px] leading-5 text-[#667085] mt-1 whitespace-normal break-words">
                    Không có dòng rót vượt ngưỡng chuẩn
                  </p>
                )}
              </div>

              <div className="mt-auto pt-3 border-t border-[#EAECF0] flex items-center justify-end gap-2 text-[11.5px]">
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium shrink-0 ${
                    specViolations > 0 || nightAnomalies > 0
                      ? 'bg-[#FEF3F2] text-[#B42318]'
                      : 'bg-[#ECFDF3] text-[#027A48]'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`w-1.5 h-1.5 rounded-full ${
                      specViolations > 0 || nightAnomalies > 0
                        ? 'bg-[#F04438]'
                        : 'bg-[#12B76A]'
                    }`}
                  />
                  {specViolations > 0 || nightAnomalies > 0 ? 'Cần kiểm tra' : 'Ổn định'}
                </span>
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
              className={`rounded-xl border p-4 sm:p-5 flex flex-col transition-colors cursor-pointer ${
                pendingHdcnCount > 0 || openTicketsCount > 0
                  ? 'bg-[#FFFDF5] border-[#FDE68A] hover:border-[#FCD34D]'
                  : 'bg-white border-[#EAECF0] shadow-[0_1px_2px_rgba(16,24,40,0.03)] hover:border-[#D0D5DD]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-[#101828] min-w-0">
                  <ClipboardCheck className="w-4 h-4 text-[#7C3AED] shrink-0" aria-hidden="true" />
                  <span className="whitespace-normal break-words leading-snug">Họp Công nghệ</span>
                </span>
                <ChevronRight className="w-4 h-4 text-[#98A2B3] shrink-0" aria-hidden="true" />
              </div>

              <div className="mt-3 mb-3 tabular-nums">
                <div className="text-[28px] leading-8 font-bold text-[#101828] tracking-tight">
                  {openTicketsCount}
                </div>
                <p className="text-[12.5px] leading-5 text-[#475467] mt-1 whitespace-normal break-words">
                  Hồ sơ KPH đang mở ·{' '}
                  <strong className="font-semibold text-[#B54708]">
                    {pendingHdcnCount} chờ sửa HDCN
                  </strong>
                </p>
              </div>

              <div className="mt-auto pt-3 border-t border-[#EAECF0] flex items-center justify-end gap-2 text-[11.5px]">
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium shrink-0 tabular-nums ${
                    pendingHdcnCount > 0
                      ? 'bg-[#FFFAEB] text-[#B54708]'
                      : 'bg-[#ECFDF3] text-[#027A48]'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`w-1.5 h-1.5 rounded-full ${
                      pendingHdcnCount > 0 ? 'bg-[#F79009]' : 'bg-[#12B76A]'
                    }`}
                  />
                  {pendingHdcnCount > 0
                    ? `${pendingHdcnCount} chờ sửa HDCN`
                    : 'Đã đồng bộ'}
                </span>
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
              className={`rounded-xl border p-4 sm:p-5 flex flex-col transition-colors cursor-pointer ${
                aiBudgetPct >= 90
                  ? 'bg-[#FFF8F8] border-[#FECACA]'
                  : aiBudgetPct >= 66
                  ? 'bg-[#FFFDF5] border-[#FDE68A]'
                  : 'bg-white border-[#EAECF0] shadow-[0_1px_2px_rgba(16,24,40,0.03)] hover:border-[#D0D5DD]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-[#101828] min-w-0">
                  <Cpu className="w-4 h-4 text-[#4F46E5] shrink-0" aria-hidden="true" />
                  <span className="whitespace-normal break-words leading-snug">Ngân sách AI &amp; Tri thức</span>
                </span>
                <ChevronRight className="w-4 h-4 text-[#98A2B3] shrink-0" aria-hidden="true" />
              </div>

              <div className="mt-3 mb-3 tabular-nums">
                <div className="text-[28px] leading-8 font-bold text-[#101828] tracking-tight">
                  {aiConfig.monthly_cost_usd.toFixed(2)} USD
                </div>
                <p className="text-[12.5px] leading-5 text-[#667085] mt-1 whitespace-normal break-words">
                  Trần {aiConfig.monthly_budget_limit_usd.toFixed(0)} USD/tháng · Mức{' '}
                  <span className="font-semibold text-[#344054]">
                    {formatBudgetTier(aiConfig.budget_tier)}
                  </span>
                </p>
              </div>

              <div className="mt-auto pt-3 border-t border-[#EAECF0] flex items-center gap-2.5 text-[11.5px] tabular-nums">
                <div
                  role="progressbar"
                  aria-valuenow={Math.round(aiBudgetPct)}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label="Tỷ lệ sử dụng ngân sách AI hàng tháng"
                  className="flex-1 h-1.5 rounded-full bg-[#F2F4F7] overflow-hidden"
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
                <span className="font-semibold text-[#475467] shrink-0">
                  {Math.round(aiBudgetPct)}%
                </span>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* =====================================================================
          KHỐI 2: DẢI 4 THẺ TỔNG KẾT NỀN PASTEL DỊU — BẤM ĐỂ LỌC / ĐIỀU HƯỚNG NHANH
          (Chỉ đếm số đơn vị / số phiếu / số điểm nóng — KHÔNG BAO GIỜ cộng gộp % Hỏng/Xử lý)
         ===================================================================== */}
      <section className="grid grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4 tabular-nums">
        <button
          type="button"
          onClick={() => {
            setWorkshopFilter('ALL');
            workshopsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }}
          className="text-left rounded-xl bg-[#EFF4FF] border border-[#DBEAFE] px-4 py-3.5 flex items-center gap-3 hover:brightness-[0.98] transition"
        >
          <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-lg bg-white text-[#2563EB] shadow-2xs flex items-center justify-center shrink-0">
            <Factory className="w-4 h-4 sm:w-5 sm:h-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <div className="text-[18px] sm:text-[20px] leading-6 font-bold text-[#101828]">
              {data.evaluation_workshops.length}
            </div>
            <div className="text-[11.5px] sm:text-[12px] text-[#475467] mt-0.5 leading-snug">
              Phân xưởng đánh giá độc lập
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab?.('report_book')}
          className="text-left rounded-xl bg-[#ECFDF3] border border-[#D1FAE5] px-4 py-3.5 flex items-center gap-3 hover:brightness-[0.98] transition"
        >
          <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-lg bg-white text-[#16A34A] shadow-2xs flex items-center justify-center shrink-0">
            <CheckCircle2 className="w-4 h-4 sm:w-5 sm:h-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <div className="text-[18px] sm:text-[20px] leading-6 font-bold text-[#101828]">
              {totalShiftReports}
            </div>
            <div className="text-[11.5px] sm:text-[12px] text-[#475467] mt-0.5 leading-snug">
              Phiếu báo cáo ca trong {days} ngày
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setOnlyAlertHotspots(false);
            hotspotsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }}
          className="text-left rounded-xl bg-[#F9F5FF] border border-[#EDE9FE] px-4 py-3.5 flex items-center gap-3 hover:brightness-[0.98] transition"
        >
          <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-lg bg-white text-[#7C3AED] shadow-2xs flex items-center justify-center shrink-0">
            <Layers className="w-4 h-4 sm:w-5 sm:h-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <div className="text-[18px] sm:text-[20px] leading-6 font-bold text-[#101828]">
              {buckets.length}
            </div>
            <div className="text-[11.5px] sm:text-[12px] text-[#475467] mt-0.5 leading-snug">
              Cụm mã SP × khuyết tật theo dõi
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setOnlyAlertHotspots(true);
            hotspotsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }}
          className="text-left rounded-xl bg-[#FFF6ED] border border-[#FFEDD5] px-4 py-3.5 flex items-center gap-3 hover:brightness-[0.98] transition"
        >
          <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-lg bg-white text-[#EA580C] shadow-2xs flex items-center justify-center shrink-0">
            <Wrench className="w-4 h-4 sm:w-5 sm:h-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <div className="text-[18px] sm:text-[20px] leading-6 font-bold text-[#101828]">
              {nccnFlagCount}
            </div>
            <div className="text-[11.5px] sm:text-[12px] text-[#475467] mt-0.5 leading-snug">
              Điểm nóng yêu cầu NCCN hỗ trợ
            </div>
          </div>
        </button>
      </section>

      {/* =====================================================================
          KHỐI 3: LỌC PHÂN XƯỞNG & 3 THẺ HIỆU SUẤT ĐỘC LẬP TỪNG PHÂN XƯỞNG
         ===================================================================== */}
      <section ref={workshopsSectionRef} className="space-y-4 scroll-mt-16">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-[15px] font-bold text-[#101828]">
            Hiệu suất chất lượng theo từng phân xưởng đánh giá ({filteredWorkshops.length})
          </h2>

          {data.evaluation_workshops.length > 1 && (
            <div className="flex flex-wrap items-center gap-2 text-[13px]">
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
            </div>
          )}
        </div>

        <div
          className={
            filteredWorkshops.length === 1
              ? 'grid grid-cols-1 max-w-2xl gap-4'
              : 'grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-3 gap-4'
          }
        >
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

            const hasTrendDelta = ws.daily_trend.length >= 2;
            const firstPt = hasTrendDelta ? ws.daily_trend[0] : null;
            const lastPt = hasTrendDelta
              ? ws.daily_trend[ws.daily_trend.length - 1]
              : null;
            const scrapDelta =
              firstPt && lastPt
                ? Number((lastPt.scrap_rate_pct - firstPt.scrap_rate_pct).toFixed(1))
                : null;
            const reworkDelta =
              firstPt && lastPt
                ? Number((lastPt.rework_rate_pct - firstPt.rework_rate_pct).toFixed(1))
                : null;

            return (
              <article
                key={ws.workshop_id}
                className="bg-white rounded-xl border border-[#EAECF0] p-5 flex flex-col justify-between space-y-4 shadow-[0_1px_2px_rgba(16,24,40,0.03)] hover:border-[#D0D5DD] transition-colors duration-150"
              >
                <div className="space-y-4">
                  {/* Đầu thẻ Phân xưởng */}
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-[15px] font-bold text-[#101828] whitespace-normal break-words leading-snug">
                          {ws.workshop_name}
                        </h3>
                        <span className="px-2 py-0.5 rounded-md bg-[#F2F4F7] text-[11px] font-medium text-[#344054] whitespace-nowrap">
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
                  <div className="grid grid-cols-1 min-[400px]:grid-cols-3 gap-2 sm:gap-2.5 tabular-nums">
                    {/* Tỷ lệ Đạt ngay */}
                    <div className="rounded-xl border border-[#EAECF0] bg-[#F9FAFB] p-2.5 sm:p-3 space-y-1">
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
                      className={`rounded-xl border p-2.5 sm:p-3 space-y-1 ${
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
                        {formatRate(ws.scrap_rate_pct)}%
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
                      className={`rounded-xl border p-2.5 sm:p-3 space-y-1 ${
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
                        {formatRate(ws.rework_rate_pct)}%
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

                  {hasTrendDelta && scrapDelta !== null && reworkDelta !== null && (
                    <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#F9FAFB] border border-[#EAECF0] text-[11px] text-[#475467] tabular-nums">
                      <span>Diễn biến đầu kỳ → mới nhất:</span>
                      <div className="flex items-center gap-3 font-semibold">
                        <span
                          className={
                            scrapDelta > 0
                              ? 'text-[#B42318]'
                              : scrapDelta < 0
                                ? 'text-[#027A48]'
                                : 'text-[#475467]'
                          }
                        >
                          Hỏng {scrapDelta > 0 ? `+${scrapDelta}` : scrapDelta}%
                        </span>
                        <span
                          className={
                            reworkDelta > 0
                              ? 'text-[#B54708]'
                              : reworkDelta < 0
                                ? 'text-[#027A48]'
                                : 'text-[#475467]'
                          }
                        >
                          Xử lý {reworkDelta > 0 ? `+${reworkDelta}` : reworkDelta}%
                        </span>
                      </div>
                    </div>
                  )}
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
        <section
          ref={hotspotsSectionRef}
          className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start scroll-mt-16"
        >
          {/* Bảng Điểm nóng (8 cột) — Sentence-case header, liên kết Indigo, Status Pill có chấm */}
          <div className="lg:col-span-8 bg-white rounded-xl border border-[#EAECF0] shadow-[0_1px_2px_rgba(16,24,40,0.03)] overflow-hidden">
            <div className="p-4 sm:p-5 pb-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-[15px] font-bold text-[#101828]">
                  Danh sách điểm nóng sản phẩm × khuyết tật ({filteredHotspots.length})
                </h3>
                {selectedWorkshop && (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#EEF2FF] text-[#4338CA] text-[11.5px] font-semibold">
                    <span>Xưởng: {selectedWorkshop.workshop_name}</span>
                    <button
                      type="button"
                      onClick={() => setWorkshopFilter('ALL')}
                      className="vico-hit underline hover:text-[#312E81]"
                    >
                      Bỏ lọc
                    </button>
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs w-full sm:w-auto">
                {/* Bộ nút lọc nhanh Segmented Pill kiểu 17-kiem-tra-chat-luong-cong-doan */}
                <div
                  role="group"
                  aria-label="Chế độ lọc điểm nóng"
                  className="inline-flex rounded-lg border p-0.5 tabular-nums"
                  style={{
                    backgroundColor: 'var(--vico-bg-muted)',
                    borderColor: 'var(--vico-border)',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => setOnlyAlertHotspots(false)}
                    className={`min-h-[44px] sm:min-h-0 inline-flex items-center px-2.5 py-1 rounded-md text-[12px] border transition-colors ${
                      !onlyAlertHotspots
                        ? 'font-semibold shadow-2xs'
                        : 'border-transparent font-medium'
                    }`}
                    style={
                      !onlyAlertHotspots
                        ? {
                            backgroundColor: 'var(--vico-bg-surface)',
                            borderColor: 'var(--vico-border-strong)',
                            color: 'var(--vico-primary-text)',
                          }
                        : { color: 'var(--vico-text-muted)' }
                    }
                  >
                    Tất cả ({buckets.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setOnlyAlertHotspots(true)}
                    className={`min-h-[44px] sm:min-h-0 inline-flex items-center px-2.5 py-1 rounded-md text-[12px] border transition-colors ${
                      onlyAlertHotspots
                        ? 'font-semibold shadow-2xs'
                        : 'border-transparent font-medium'
                    }`}
                    style={
                      onlyAlertHotspots
                        ? {
                            backgroundColor: 'var(--vico-bg-surface)',
                            borderColor: 'var(--vico-border-strong)',
                            color: 'var(--vico-primary-text)',
                          }
                        : { color: 'var(--vico-text-muted)' }
                    }
                  >
                    Cảnh báo nóng ({alertHotspotCount})
                  </button>
                </div>

                <div className="relative w-full sm:w-56">
                  <Search
                    className="w-3.5 h-3.5 text-[#98A2B3] absolute left-2.5 top-3.5 sm:top-2.5"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={hotspotQuery}
                    onChange={(e) => setHotspotQuery(e.target.value)}
                    placeholder="Tìm mã SP, mác thép, lỗi..."
                    aria-label="Lọc danh sách điểm nóng sản phẩm và lỗi"
                    className="min-h-[44px] sm:min-h-0 sm:h-8 border border-[#D0D5DD] rounded-lg pl-8 pr-2.5 text-[12.5px] w-full focus:border-[#4F46E5]"
                  />
                </div>
              </div>
            </div>

            {isMobile ? (
              <div className="px-3.5 pb-4 space-y-3">
                {displayedHotspots.map((b) => {
                  const workshopsStr = b.workshops_seen.join(', ');
                  return (
                    <article
                      key={`${b.product_id}-${b.defect_type_id}`}
                      className="rounded-xl border border-[#EAECF0] p-3.5 space-y-2.5 text-xs"
                      style={{ backgroundColor: 'var(--vico-bg-surface)' }}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {canViewDossier && onJumpToProductDossier ? (
                              <button
                                type="button"
                                onClick={() => onJumpToProductDossier(b.product_id)}
                                className="vico-hit font-mono font-bold text-[#4F46E5] hover:underline whitespace-nowrap"
                              >
                                {b.product_code}
                              </button>
                            ) : (
                              <span className="font-mono font-bold text-[#4F46E5] whitespace-nowrap">
                                {b.product_code}
                              </span>
                            )}
                            {b.steel_grade && (
                              <span className="text-[11px] text-[#667085] whitespace-normal break-words">
                                · {b.steel_grade}
                              </span>
                            )}
                          </div>
                          <div className="font-semibold text-[#101828] whitespace-normal break-words leading-snug">
                            {b.product_name}
                          </div>
                        </div>

                        <div className="text-right shrink-0 tabular-nums">
                          <div className="text-sm font-bold text-[#101828]">
                            {b.latest_rate_pct.toFixed(1)}%
                          </div>
                          <div className="text-[11px] text-[#667085]">
                            {b.total_affected_qty} lỗi
                            {b.total_scrap_qty > 0 ? (
                              <span className="text-[#D92D20] font-semibold">
                                {' '}
                                · {b.total_scrap_qty} hủy
                              </span>
                            ) : null}
                          </div>
                        </div>
                      </div>

                      <div className="rounded-lg bg-rose-50/70 border border-rose-200/80 px-2.5 py-2 space-y-1">
                        <div className="font-semibold text-rose-800 whitespace-normal break-words leading-snug">
                          Lỗi: {b.defect_name}
                        </div>
                        <div className="text-[11.5px] text-slate-700 whitespace-normal break-words leading-snug">
                          Xưởng: <span className="font-medium">{workshopsStr}</span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {b.alerts.requested_nccn && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#FEF3F2] text-[11px] font-semibold text-[#B42318] whitespace-nowrap">
                            <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-[#F04438]" />
                            Cần NCCN
                          </span>
                        )}
                        {b.alerts.scrap_rising && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#FFFAEB] text-[11px] font-semibold text-[#B54708] whitespace-nowrap">
                            <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-[#F79009]" />
                            Có phế / tăng phế
                          </span>
                        )}
                        {!b.alerts.requested_nccn &&
                          !b.alerts.scrap_rising &&
                          !b.ticket_code && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#F2F4F7] text-[11px] font-medium text-[#344054] whitespace-nowrap">
                              <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-[#98A2B3]" />
                              Theo dõi thường
                            </span>
                          )}
                      </div>

                      {(b.ticket_code || onNavigateTab) && (
                        <div className="pt-1.5 border-t border-[#F2F4F7] flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              b.ticket_id && onOpenTicket
                                ? onOpenTicket(b.ticket_id)
                                : onNavigateTab?.('tech_meeting')
                            }
                            className={`min-h-[44px] flex-1 px-3 py-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 ${
                              b.ticket_code ? 'vico-btn-tonal' : 'vico-btn-primary'
                            }`}
                          >
                            <ClipboardCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                            <span>
                              {b.ticket_code ? `Mở KPH (${b.ticket_code})` : 'Lập KPH'}
                            </span>
                          </button>
                        </div>
                      )}
                    </article>
                  );
                })}
                {filteredHotspots.length === 0 && (
                  <div className="py-10 text-center text-[#667085] text-xs">
                    Không có điểm nóng khuyết tật nào khớp bộ lọc hiện tại.
                  </div>
                )}
              </div>
            ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse tabular-nums">
                <thead>
                  <tr className="bg-[#F9FAFB] border-y border-[#EAECF0] text-[#475467]">
                    <th className="py-2.5 px-2.5 font-semibold whitespace-nowrap">Sản phẩm</th>
                    <th className="py-2.5 px-2.5 font-semibold whitespace-nowrap">Loại lỗi</th>
                    <th className="py-2.5 px-2.5 font-semibold whitespace-nowrap">Phân xưởng</th>
                    <th className="py-2.5 px-2.5 font-semibold text-right">
                      Ảnh hưởng / phế
                    </th>
                    <th className="py-2.5 px-2.5 font-semibold text-right">
                      Tỷ lệ mới nhất
                    </th>
                    <th className="py-2.5 px-2.5 font-semibold whitespace-nowrap min-w-[140px]">
                      Trạng thái cảnh báo
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F2F4F7]">
                  {displayedHotspots.map((b) => {
                    const workshopsStr = b.workshops_seen.join(', ');
                    return (
                      <tr
                        key={`${b.product_id}-${b.defect_type_id}`}
                        className="hover:bg-slate-50/80 transition-colors duration-150"
                      >
                        <td className="py-2 px-2.5 min-w-[140px] max-w-[230px]">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {canViewDossier && onJumpToProductDossier ? (
                              <button
                                type="button"
                                onClick={() => onJumpToProductDossier(b.product_id)}
                                title="Mở Hồ sơ Kỹ thuật sản phẩm"
                                className="vico-hit font-mono font-bold text-[#4F46E5] hover:text-[#4338CA] hover:underline whitespace-nowrap"
                              >
                                {b.product_code}
                              </button>
                            ) : (
                              <span className="font-mono font-bold text-[#4F46E5] whitespace-nowrap">
                                {b.product_code}
                              </span>
                            )}
                            {b.steel_grade && (
                              <span
                                className="text-[11px] text-[#667085] whitespace-normal break-words leading-snug"
                                title={b.steel_grade}
                              >
                                · {b.steel_grade}
                              </span>
                            )}
                          </div>
                          <div
                            className="font-semibold text-[#101828] whitespace-normal break-words leading-snug mt-0.5"
                            title={b.product_name}
                          >
                            {b.product_name}
                          </div>
                        </td>

                        <td
                          className="py-2.5 px-2.5 font-semibold text-rose-800 min-w-[110px] max-w-[220px] whitespace-normal break-words leading-snug"
                          title={b.defect_name}
                        >
                          {b.defect_name}
                        </td>

                        <td
                          className="py-2.5 px-2.5 text-slate-600 min-w-[100px] max-w-[200px] whitespace-normal break-words leading-snug"
                          title={workshopsStr}
                        >
                          {workshopsStr}
                        </td>

                        <td className="py-2.5 px-3 text-right whitespace-nowrap tabular-nums">
                          <span className="font-semibold text-[#101828]">
                            {b.total_affected_qty}
                          </span>
                          {b.total_scrap_qty > 0 && (
                            <span className="ml-1 text-[11px] text-[#D92D20] font-semibold">
                              ({b.total_scrap_qty} hủy)
                            </span>
                          )}
                        </td>

                        <td className="py-2.5 px-3 text-right font-bold text-[#101828] whitespace-nowrap tabular-nums">
                          {b.latest_rate_pct.toFixed(1)}%
                        </td>

                        <td className="py-2.5 px-2.5">
                          <div className="inline-flex flex-wrap items-center gap-1.5">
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
                              <button
                                type="button"
                                onClick={() =>
                                  b.ticket_id && onOpenTicket
                                    ? onOpenTicket(b.ticket_id)
                                    : onNavigateTab?.('tech_meeting')
                                }
                                className="vico-hit inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#EEF2FF] text-[11px] font-semibold text-[#4338CA] hover:underline whitespace-nowrap"
                              >
                                <span
                                  aria-hidden="true"
                                  className="w-1.5 h-1.5 rounded-full bg-[#4F46E5]"
                                />
                                {b.ticket_code}
                              </button>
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
                      </tr>
                    );
                  })}
                  {filteredHotspots.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-[#667085] text-xs">
                        Không có điểm nóng khuyết tật nào khớp bộ lọc hiện tại.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            )}

            {filteredHotspots.length > 0 && (
              <div className="px-4 sm:px-5 py-3 border-t border-[#EAECF0] bg-[#F9FAFB] flex flex-wrap items-center justify-between gap-2 text-xs text-[#667085]">
                <span className="tabular-nums">
                  Đang hiển thị{' '}
                  <strong className="font-semibold text-[#101828]">
                    {displayedHotspots.length}
                  </strong>{' '}
                  / {filteredHotspots.length} điểm nóng
                </span>

                <div className="flex flex-wrap items-center gap-3">
                  {filteredHotspots.length > 8 && (
                    <button
                      type="button"
                      onClick={() => setShowAllHotspots((prev) => !prev)}
                      className="vico-hit font-semibold text-[#4F46E5] hover:text-[#4338CA]"
                    >
                      {showAllHotspots
                        ? 'Thu gọn về 8 dòng'
                        : `Xem tất cả (${filteredHotspots.length})`}
                    </button>
                  )}

                  {onNavigateTab && (
                    <button
                      type="button"
                      onClick={() => onNavigateTab('tech_meeting')}
                      className="font-semibold text-[#344054] hover:text-[#101828] inline-flex items-center gap-1"
                    >
                      <span>Mở tại Họp Công nghệ</span>
                      <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Cột Phải (4 cột): Nhắc ban hành lại HDCN & Bất thường Ca đêm Đúc 1 */}
          <div className="lg:col-span-4 space-y-4">
            <div className="bg-white rounded-xl border border-[#EAECF0] shadow-[0_1px_2px_rgba(16,24,40,0.03)] p-4 sm:p-5 space-y-3 text-xs">
              <div className="flex items-center justify-between gap-2">
                <h4 className="font-bold text-[14px] text-[#101828] flex items-center gap-2">
                  <FileWarning className="w-4 h-4 text-[#D97706]" aria-hidden="true" />
                  <span>Nhắc cập nhật lại HDCN ({pendingHdcnCount})</span>
                </h4>
                {onNavigateTab && (
                  <button
                    type="button"
                    onClick={() => onNavigateTab('tech_meeting')}
                    className="min-h-[44px] sm:min-h-0 inline-flex items-center px-2 -mr-2 text-[12.5px] font-semibold text-[#4F46E5] hover:text-[#4338CA] shrink-0"
                  >
                    Chi tiết
                  </button>
                )}
              </div>

              {agenda && agenda.pending_hdcn_reissues.length > 0 ? (
                <div className="space-y-2.5">
                  {(showAllHdcn
                    ? agenda.pending_hdcn_reissues
                    : agenda.pending_hdcn_reissues.slice(0, 4)
                  ).map((item) => (
                    <button
                      key={item.rec_id}
                      type="button"
                      onClick={() =>
                        onOpenTicket
                          ? onOpenTicket(item.ticket_id)
                          : onNavigateTab?.('tech_meeting')
                      }
                      className="w-full text-left rounded-xl bg-[#FFFDF5] border border-[#FDE68A] hover:border-[#F59E0B] p-3 space-y-1 transition-colors"
                    >
                      <div className="flex items-center justify-between gap-2 text-[12px] font-semibold text-[#101828]">
                        <span className="text-[#4F46E5]">
                          {item.product_code} · PA v{item.version_no}
                        </span>
                        <span className="text-[11px] font-mono text-[#B54708]">
                          {item.ticket_code}
                        </span>
                      </div>
                      <div className="text-[12px] text-[#475467] whitespace-normal break-words leading-snug">
                        {item.process_change_summary || 'Cần ban hành lại HDCN theo nghị quyết họp.'}
                      </div>
                    </button>
                  ))}

                  {agenda.pending_hdcn_reissues.length > 4 && (
                    <button
                      type="button"
                      onClick={() => setShowAllHdcn((prev) => !prev)}
                      className="w-full py-1.5 rounded-lg border border-[#EAECF0] bg-[#F9FAFB] hover:bg-[#F2F4F7] text-[12px] font-semibold text-[#4F46E5] transition-colors"
                    >
                      {showAllHdcn
                        ? 'Thu gọn danh sách HDCN'
                        : `Xem thêm (+${agenda.pending_hdcn_reissues.length - 4})`}
                    </button>
                  )}
                </div>
              ) : (
                <div className="rounded-xl bg-[#ECFDF3] border border-[#ABEFC6] p-3.5 flex items-center gap-2.5 text-[#027A48] font-medium">
                  <ShieldCheck className="w-4 h-4 text-[#16A34A] shrink-0" aria-hidden="true" />
                  <span>Tất cả phương án đổi công nghệ đều đã đồng bộ HDCN.</span>
                </div>
              )}
            </div>

            <div className="bg-white rounded-xl border border-[#EAECF0] shadow-[0_1px_2px_rgba(16,24,40,0.03)] p-4 sm:p-5 space-y-3 text-xs">
              <div className="flex items-center justify-between gap-2">
                <h4 className="font-bold text-[14px] text-[#101828] flex items-center gap-2">
                  <Flame className="w-4 h-4 text-[#E11D48]" aria-hidden="true" />
                  <span>Bất thường ca đêm Đúc 1 ({nightAnomalies})</span>
                </h4>
                {onNavigateTab && (
                  <button
                    type="button"
                    onClick={() => onNavigateTab('report_book_bm0402')}
                    className="min-h-[44px] sm:min-h-0 inline-flex items-center px-2 -mr-2 text-[12.5px] font-semibold text-[#4F46E5] hover:text-[#4338CA] shrink-0"
                  >
                    Chi tiết
                  </button>
                )}
              </div>

              {agenda && agenda.morning_duc1_anomalies.length > 0 ? (
                <div className="space-y-2.5">
                  {(showAllNightAnomalies
                    ? agenda.morning_duc1_anomalies
                    : agenda.morning_duc1_anomalies.slice(0, 4)
                  ).map((an, idx) => (
                    <button
                      key={`${an.report_id}-${idx}`}
                      type="button"
                      onClick={() => onNavigateTab?.('report_book_bm0402')}
                      className="w-full text-left rounded-xl bg-[#FFF8F8] border border-[#FECACA] hover:border-[#F87171] p-3 space-y-1 tabular-nums transition-colors"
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
                        <div className="text-[12px] text-[#667085] whitespace-normal break-words leading-snug">
                          {an.anomaly_note}
                        </div>
                      )}
                    </button>
                  ))}

                  {agenda.morning_duc1_anomalies.length > 4 && (
                    <button
                      type="button"
                      onClick={() => setShowAllNightAnomalies((prev) => !prev)}
                      className="w-full py-1.5 rounded-lg border border-[#EAECF0] bg-[#F9FAFB] hover:bg-[#F2F4F7] text-[12px] font-semibold text-[#4F46E5] transition-colors"
                    >
                      {showAllNightAnomalies
                        ? 'Thu gọn danh sách ca đêm'
                        : `Xem thêm (+${agenda.morning_duc1_anomalies.length - 4})`}
                    </button>
                  )}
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
