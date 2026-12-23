import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  BarChart3,
  BookOpen,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  FileCode2,
  RefreshCw,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import { apiFetch } from '../api';
import { useToast } from './ui/ToastProvider';
import { copyTextToClipboard } from '../utils/clipboard';
import { formatDateVn } from '../utils/formatters';
import type {
  AgentEvaluationItem,
  AgentLearningSummary,
  AgentLessonItem,
  AgentMetricsData,
  AgentProposalItem,
  AgentQuickReviewResult,
  AuthSession,
  EvalOutcomeLevel,
} from '../types';
import {
  formatAgentLessonStatus,
  formatAgentName,
  formatAgentProposalStatus,
  formatAgentProposalType,
  formatEvalOutcome,
  formatVerifiedOutcome,
} from '../vnLabels';

const FAILURE_TAG_PRESETS = [
  'Đọc sai bản vẽ',
  'TechDraw',
  'Lỗi script/tool',
  'Suy luận luyện kim sai',
  'Thiếu dữ liệu xưởng',
  'Sai quy chuẩn',
];

const OUTCOME_BTNS: {
  key: EvalOutcomeLevel;
  pct: number;
  label: string;
  activeCls: string;
}[] = [
  {
    key: 'PASS_FIRST_TRY',
    pct: 100,
    label: '100% Đạt ngay',
    activeCls: 'bg-emerald-600 text-white border-emerald-600',
  },
  {
    key: 'MINOR_FIX',
    pct: 75,
    label: '75% Sửa nhẹ',
    activeCls: 'bg-sky-600 text-white border-sky-600',
  },
  {
    key: 'MAJOR_REWORK',
    pct: 40,
    label: '40% Sửa nhiều',
    activeCls: 'bg-amber-500 text-white border-amber-500',
  },
  {
    key: 'FAILED',
    pct: 0,
    label: '0% Sai',
    activeCls: 'bg-rose-600 text-white border-rose-600',
  },
];

const AGENT_OPTIONS = [
  { value: 'ALL', label: 'Tất cả Agent' },
  { value: 'vico-casting-professor', label: 'Giáo sư đúc VICO' },
  { value: 'cad-expert', label: 'CAD Expert' },
  { value: 'cam-expert', label: 'CAM Expert' },
  { value: 'foundry-engineer', label: 'Foundry Engineer' },
];

const PULL_CMD =
  'python C:\\Users\\MSI\\.gemini\\config\\scripts\\vico_agent_lessons.py pull-approved';

const PRIORITY_BADGE: Record<string, string> = {
  HIGH: 'bg-rose-50 text-rose-700 border-rose-200',
  MEDIUM: 'bg-amber-50 text-amber-700 border-amber-200',
  LOW: 'bg-slate-50 text-slate-600 border-slate-200',
};

const PROPOSAL_STATUS_BADGE: Record<string, string> = {
  PENDING: 'bg-amber-50 text-amber-700 border-amber-200',
  APPROVED: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  REJECTED: 'bg-rose-50 text-rose-700 border-rose-200',
  APPLIED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
};

const LESSON_STATUS_BADGE: Record<string, string> = {
  PENDING_REVIEW: 'bg-amber-50 text-amber-700 border-amber-200',
  APPROVED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  MERGED: 'bg-slate-100 text-slate-700 border-slate-200',
  REJECTED: 'bg-rose-50 text-rose-700 border-rose-200',
};

interface AgentLearningPanelProps {
  session: AuthSession;
  onSummaryChange?: (summary: AgentLearningSummary) => void;
}

export const AgentLearningPanel: React.FC<AgentLearningPanelProps> = ({
  session,
  onSummaryChange,
}) => {
  const { toast } = useToast();
  const canCurate = Boolean(session.permissions['kb.curate']);

  const [subView, setSubView] = useState<'proposals' | 'lessons' | 'metrics'>(
    'proposals',
  );
  const [agentFilter, setAgentFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [searchText, setSearchText] = useState<string>('');
  const [metricsDays, setMetricsDays] = useState<number>(30);

  const [summary, setSummary] = useState<AgentLearningSummary | null>(null);
  const [proposals, setProposals] = useState<AgentProposalItem[]>([]);
  const [lessons, setLessons] = useState<AgentLessonItem[]>([]);
  const [metrics, setMetrics] = useState<AgentMetricsData | null>(null);
  const [evaluations, setEvaluations] = useState<AgentEvaluationItem[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [reviewing, setReviewing] = useState<boolean>(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<number | null>(null);

  // Quick 1-click evaluation form state
  const [evalAgent, setEvalAgent] = useState<string>('vico-casting-professor');
  const [evalTaskRef, setEvalTaskRef] = useState<string>('');
  const [evalSummary, setEvalSummary] = useState<string>('');
  const [evalOutcome, setEvalOutcome] =
    useState<EvalOutcomeLevel>('PASS_FIRST_TRY');
  const [evalIterations, setEvalIterations] = useState<number>(1);
  const [evalGate, setEvalGate] = useState<string>('NA');
  const [evalTags, setEvalTags] = useState<string[]>([]);
  const [evalNote, setEvalNote] = useState<string>('');
  const [submittingEval, setSubmittingEval] = useState<boolean>(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const pParams = new URLSearchParams();
      if (agentFilter !== 'ALL') pParams.set('agent_name', agentFilter);
      if (subView === 'proposals' && statusFilter !== 'ALL') {
        pParams.set('status', statusFilter);
      }

      const lParams = new URLSearchParams();
      if (agentFilter !== 'ALL') lParams.set('agent_name', agentFilter);
      if (subView === 'lessons' && statusFilter !== 'ALL') {
        lParams.set('status', statusFilter);
      }
      if (searchText.trim()) lParams.set('q', searchText.trim());

      const eParams = new URLSearchParams();
      eParams.set('days', String(metricsDays));
      if (agentFilter !== 'ALL') eParams.set('agent_name', agentFilter);

      const [sumRes, propRes, lesRes, metRes, evalRes] = await Promise.all([
        apiFetch<AgentLearningSummary>('/api/agent-lessons/summary'),
        apiFetch<AgentProposalItem[]>(
          `/api/agent-lessons/proposals?${pParams.toString()}`,
        ),
        apiFetch<AgentLessonItem[]>(`/api/agent-lessons?${lParams.toString()}`),
        apiFetch<AgentMetricsData>(
          `/api/agent-lessons/metrics?days=${metricsDays}`,
        ),
        apiFetch<AgentEvaluationItem[]>(
          `/api/agent-lessons/evaluations?${eParams.toString()}`,
        ),
      ]);
      setSummary(sumRes);
      setProposals(propRes);
      setLessons(lesRes);
      setMetrics(metRes);
      setEvaluations(evalRes);
      onSummaryChange?.(sumRes);
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : 'Không tải được dữ liệu học tập Agent.',
      );
    } finally {
      setLoading(false);
    }
  }, [
    agentFilter,
    statusFilter,
    searchText,
    subView,
    metricsDays,
    onSummaryChange,
    toast,
  ]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleQuickReview = async () => {
    setReviewing(true);
    try {
      const qs =
        agentFilter !== 'ALL'
          ? `?agent_name=${encodeURIComponent(agentFilter)}`
          : '';
      const res = await apiFetch<AgentQuickReviewResult>(
        `/api/agent-lessons/quick-review${qs}`,
        { method: 'POST' },
      );
      toast.success(
        `Đã rà soát ${res.analyzed_lessons} bài học (${res.mode.toUpperCase()}) → tạo ${res.created_count} đề xuất mới.`,
      );
      setSubView('proposals');
      await loadData();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Chạy rà soát nhanh AI thất bại.',
      );
    } finally {
      setReviewing(false);
    }
  };

  const handleDecideProposal = async (
    id: number,
    decision: 'APPROVED' | 'REJECTED',
  ) => {
    const note =
      window.prompt(
        decision === 'APPROVED'
          ? 'Ghi chú duyệt chấp thuận (tùy chọn):'
          : 'Lý do từ chối (tùy chọn):',
        '',
      ) ?? null;
    if (note === null) return;
    setBusyId(`p-${id}`);
    try {
      await apiFetch(`/api/agent-lessons/proposals/${id}/decide`, {
        method: 'POST',
        body: JSON.stringify({ status: decision, decision_note: note || null }),
      });
      toast.success(
        decision === 'APPROVED'
          ? 'Đã chấp thuận đề xuất cải tiến.'
          : 'Đã từ chối đề xuất cải tiến.',
      );
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Cập nhật thất bại.');
    } finally {
      setBusyId(null);
    }
  };

  const handleMarkApplied = async (id: number) => {
    const commit =
      window.prompt('Mã commit / ghi chú áp dụng (tùy chọn):', '') ?? null;
    if (commit === null) return;
    setBusyId(`p-${id}`);
    try {
      await apiFetch(`/api/agent-lessons/proposals/${id}/mark-applied`, {
        method: 'POST',
        body: JSON.stringify({ applied_commit: commit || null }),
      });
      toast.success('Đã đánh dấu đề xuất đã áp dụng.');
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Cập nhật thất bại.');
    } finally {
      setBusyId(null);
    }
  };

  const handleUpdateLesson = async (
    id: number,
    nextStatus: 'APPROVED' | 'REJECTED',
  ) => {
    setBusyId(`l-${id}`);
    try {
      await apiFetch(`/api/agent-lessons/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      toast.success(
        nextStatus === 'APPROVED' ? 'Đã duyệt bài học.' : 'Đã từ chối bài học.',
      );
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Cập nhật thất bại.');
    } finally {
      setBusyId(null);
    }
  };

  const handlePromoteKb = async (id: number) => {
    setBusyId(`pkb-${id}`);
    try {
      const res = await apiFetch<{ kb_entry_id: number; kb_title: string }>(
        `/api/agent-lessons/${id}/promote-kb`,
        { method: 'POST' },
      );
      toast.success(`Đã đẩy sang Kho Tri Thức (LESSON_CARD #${res.kb_entry_id}).`);
      await loadData();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Đẩy sang Kho Tri Thức thất bại.',
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleCopyCmd = async () => {
    const ok = await copyTextToClipboard(PULL_CMD);
    if (ok) toast.success('Đã sao chép lệnh pull-approved.');
    else toast.error('Không sao chép được lệnh.');
  };

  const toggleEvalTag = (tag: string) => {
    setEvalTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag],
    );
  };

  const handleSubmitEvaluation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!evalSummary.trim()) {
      toast.error('Vui lòng nhập tóm tắt ngắn công việc vừa thực hiện.');
      return;
    }
    setSubmittingEval(true);
    try {
      await apiFetch('/api/agent-lessons/evaluations', {
        method: 'POST',
        body: JSON.stringify({
          agent_name: evalAgent,
          task_ref: evalTaskRef.trim() || null,
          task_summary: evalSummary.trim(),
          outcome_level: evalOutcome,
          iterations: evalIterations,
          auto_gate_status: evalGate,
          failure_tags: evalOutcome === 'PASS_FIRST_TRY' ? [] : evalTags,
          user_note: evalNote.trim() || null,
        }),
      });
      toast.success('Đã lưu đánh giá mức độ hoàn thành Agent.');
      setEvalTaskRef('');
      setEvalSummary('');
      setEvalIterations(1);
      setEvalGate('NA');
      setEvalTags([]);
      setEvalNote('');
      await loadData();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Lưu đánh giá thất bại.',
      );
    } finally {
      setSubmittingEval(false);
    }
  };

  const handleVerifyEval = async (
    id: number,
    verified_outcome: 'VERIFIED_OK' | 'VERIFIED_PARTIAL' | 'VERIFIED_WRONG',
  ) => {
    setBusyId(`ev-${id}`);
    try {
      await apiFetch(`/api/agent-lessons/evaluations/${id}/verify`, {
        method: 'PATCH',
        body: JSON.stringify({ verified_outcome }),
      });
      toast.success('Đã cập nhật hậu kiểm thực tế.');
      await loadData();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Hậu kiểm thất bại.',
      );
    } finally {
      setBusyId(null);
    }
  };

  const visibleProposals = useMemo(() => {
    if (!searchText.trim()) return proposals;
    const kw = searchText.trim().toLowerCase();
    return proposals.filter(
      (p) =>
        p.title.toLowerCase().includes(kw) ||
        p.summary.toLowerCase().includes(kw) ||
        (p.target_file || '').toLowerCase().includes(kw),
    );
  }, [proposals, searchText]);

  return (
    <div className="space-y-4 text-xs">
      {/* 4 KPI Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-amber-200 bg-[#FFF8EB] p-3.5">
          <div className="text-[11px] font-medium text-amber-800">
            Bài học chờ duyệt
          </div>
          <div className="mt-1 text-2xl font-bold text-amber-900 tabular-nums">
            {summary?.pending_lessons ?? 0}
          </div>
          <div className="mt-0.5 text-[11px] text-amber-700/80">
            Tổng: {summary?.total_lessons ?? 0} bài học (4 agent)
          </div>
        </div>

        <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-3.5">
          <div className="text-[11px] font-medium text-indigo-800">
            Đề xuất chờ duyệt
          </div>
          <div className="mt-1 text-2xl font-bold text-indigo-900 tabular-nums">
            {summary?.pending_proposals ?? 0}
          </div>
          <div className="mt-0.5 text-[11px] text-indigo-700/80">
            Cần duyệt tay trước khi áp dụng
          </div>
        </div>

        <div className="rounded-xl border border-sky-200 bg-sky-50/70 p-3.5">
          <div className="text-[11px] font-medium text-sky-800">
            Đã duyệt · Chưa áp dụng
          </div>
          <div className="mt-1 text-2xl font-bold text-sky-900 tabular-nums">
            {summary?.approved_unapplied_proposals ?? 0}
          </div>
          <div className="mt-0.5 text-[11px] text-sky-700/80">
            Đã áp dụng: {summary?.applied_proposals ?? 0}
          </div>
        </div>

        <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5">
          <div className="text-[11px] font-medium text-emerald-800">
            Lần rà soát gần nhất
          </div>
          <div className="mt-1 text-lg font-bold text-emerald-900 tabular-nums">
            {summary?.last_run_date ? formatDateVn(summary.last_run_date) : 'Chưa chạy'}
          </div>
          <div className="mt-0.5 text-[11px] text-emerald-700/80">
            Đã đẩy LESSON_CARD: {summary?.promoted_lessons ?? 0}
          </div>
        </div>
      </div>

      {/* Action & Filter Bar */}
      <div className="rounded-xl border border-[#E5E7EB] bg-white p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setSubView('proposals');
              setStatusFilter('ALL');
              setExpandedId(null);
            }}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors inline-flex items-center gap-1.5 ${
              subView === 'proposals'
                ? 'bg-[#4F46E5] text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <Bot className="w-3.5 h-3.5" />
            Đề xuất cải tiến ({proposals.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setSubView('lessons');
              setStatusFilter('ALL');
              setExpandedId(null);
            }}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors inline-flex items-center gap-1.5 ${
              subView === 'lessons'
                ? 'bg-[#4F46E5] text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            Kho bài học 4 Agent ({lessons.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setSubView('metrics');
              setStatusFilter('ALL');
              setExpandedId(null);
            }}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors inline-flex items-center gap-1.5 ${
              subView === 'metrics'
                ? 'bg-[#4F46E5] text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <BarChart3 className="w-3.5 h-3.5" />
            Chỉ số hiệu quả ({metrics?.overall_avg_satisfaction_pct != null ? `${metrics.overall_avg_satisfaction_pct}%` : '—'})
          </button>

          <select
            value={agentFilter}
            onChange={(e) => setAgentFilter(e.target.value)}
            className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700"
          >
            {AGENT_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700"
          >
            <option value="ALL">Tất cả trạng thái</option>
            {subView === 'proposals' ? (
              <>
                <option value="PENDING">Chờ duyệt</option>
                <option value="APPROVED">Đã chấp thuận</option>
                <option value="APPLIED">Đã áp dụng</option>
                <option value="REJECTED">Đã từ chối</option>
              </>
            ) : (
              <>
                <option value="PENDING_REVIEW">Chờ duyệt</option>
                <option value="APPROVED">Đã duyệt</option>
                <option value="MERGED">Đã gộp</option>
                <option value="REJECTED">Từ chối</option>
              </>
            )}
          </select>

          <input
            type="text"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder="Tìm tiêu đề, mã bài học, file..."
            className="h-8 w-52 rounded-lg border border-slate-200 px-2.5 text-xs focus:border-[#4F46E5] focus:outline-none"
          />
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadData()}
            disabled={loading}
            className="h-8 px-3 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 font-medium"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Làm mới
          </button>
          {canCurate && (
            <button
              type="button"
              onClick={() => void handleQuickReview()}
              disabled={reviewing}
              className="h-8 px-3 rounded-lg bg-[#4F46E5] text-white hover:bg-[#4338CA] inline-flex items-center gap-1.5 font-semibold disabled:opacity-60"
            >
              <Sparkles className={`w-3.5 h-3.5 ${reviewing ? 'animate-pulse' : ''}`} />
              {reviewing ? 'Đang rà soát...' : 'Chạy rà soát nhanh AI'}
            </button>
          )}
        </div>
      </div>

      {/* Sub-view 1: Proposals */}
      {subView === 'proposals' && (
        <div className="space-y-3">
          {visibleProposals.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-slate-500">
              Chưa có đề xuất cải tiến nào phù hợp bộ lọc. Bấm{' '}
              <strong>&ldquo;Chạy rà soát nhanh AI&rdquo;</strong> hoặc chờ Agent
              Reviewer chạy lúc <strong>08:00 hàng ngày</strong>.
            </div>
          ) : (
            visibleProposals.map((p) => {
              const isExpanded = expandedId === p.id;
              return (
                <div
                  key={p.id}
                  className="rounded-xl border border-[#E5E7EB] bg-white p-4 space-y-2.5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`px-2 py-0.5 rounded-full border text-[10.5px] font-bold ${
                            PRIORITY_BADGE[p.priority] || PRIORITY_BADGE.MEDIUM
                          }`}
                        >
                          {p.priority}
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[10.5px] font-semibold">
                          {formatAgentName(p.agent_name)}
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 text-[10.5px] font-semibold">
                          {formatAgentProposalType(p.proposal_type)}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full border text-[10.5px] font-semibold ${
                            PROPOSAL_STATUS_BADGE[p.status] ||
                            PROPOSAL_STATUS_BADGE.PENDING
                          }`}
                        >
                          {formatAgentProposalStatus(p.status)}
                        </span>
                        <span className="text-[11px] text-slate-400">
                          {formatDateVn(p.run_date)} ·{' '}
                          {p.reviewer_source === 'QMS_AI_QUICK'
                            ? 'Rà soát nhanh QMS'
                            : 'Antigravity Reviewer'}
                        </span>
                      </div>
                      <h3 className="text-[13.5px] font-bold text-[#101828]">
                        #{p.id} · {p.title}
                      </h3>
                      {p.target_file && (
                        <div className="inline-flex items-center gap-1 text-[11px] text-slate-500 font-mono">
                          <FileCode2 className="w-3.5 h-3.5" />
                          {p.target_file}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setExpandedId(isExpanded ? null : p.id)}
                        className="h-7 px-2.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 inline-flex items-center gap-1 text-[11px] font-medium"
                      >
                        {isExpanded ? (
                          <>
                            Thu gọn <ChevronUp className="w-3.5 h-3.5" />
                          </>
                        ) : (
                          <>
                            Chi tiết <ChevronDown className="w-3.5 h-3.5" />
                          </>
                        )}
                      </button>

                      {canCurate && p.status === 'PENDING' && (
                        <>
                          <button
                            type="button"
                            disabled={busyId === `p-${p.id}`}
                            onClick={() => void handleDecideProposal(p.id, 'APPROVED')}
                            className="h-7 px-2.5 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 inline-flex items-center gap-1 text-[11px] font-semibold"
                          >
                            <Check className="w-3.5 h-3.5" /> Chấp thuận
                          </button>
                          <button
                            type="button"
                            disabled={busyId === `p-${p.id}`}
                            onClick={() => void handleDecideProposal(p.id, 'REJECTED')}
                            className="h-7 px-2.5 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 inline-flex items-center gap-1 text-[11px] font-semibold"
                          >
                            <X className="w-3.5 h-3.5" /> Từ chối
                          </button>
                        </>
                      )}

                      {canCurate && p.status === 'APPROVED' && (
                        <button
                          type="button"
                          disabled={busyId === `p-${p.id}`}
                          onClick={() => void handleMarkApplied(p.id)}
                          className="h-7 px-2.5 rounded-lg bg-[#4F46E5] text-white hover:bg-[#4338CA] inline-flex items-center gap-1 text-[11px] font-semibold"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" /> Đánh dấu đã áp dụng
                        </button>
                      )}
                    </div>
                  </div>

                  <p className="text-[12.5px] text-slate-700 whitespace-pre-line leading-relaxed">
                    {p.summary}
                  </p>

                  {p.status === 'APPROVED' && (
                    <div className="rounded-lg border border-indigo-200 bg-indigo-50/60 px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                      <code className="text-[11px] text-indigo-900 font-mono break-all">
                        {PULL_CMD}
                      </code>
                      <button
                        type="button"
                        onClick={() => void handleCopyCmd()}
                        className="px-2 py-1 rounded bg-white border border-indigo-200 text-indigo-700 hover:bg-indigo-100 inline-flex items-center gap-1 text-[11px] font-semibold shrink-0"
                      >
                        <Copy className="w-3 h-3" /> Copy lệnh
                      </button>
                    </div>
                  )}

                  {isExpanded && (
                    <div className="pt-2 border-t border-slate-100 space-y-2">
                      {p.rationale && (
                        <div>
                          <div className="text-[11px] font-semibold text-slate-500">
                            Lý do kỹ thuật:
                          </div>
                          <div className="text-[12px] text-slate-700 whitespace-pre-line">
                            {p.rationale}
                          </div>
                        </div>
                      )}
                      {p.proposed_diff && (
                        <div>
                          <div className="text-[11px] font-semibold text-slate-500 mb-1">
                            Đề xuất diff / thay đổi:
                          </div>
                          <pre className="rounded-lg bg-slate-900 text-slate-100 p-3 text-[11px] overflow-x-auto leading-relaxed">
                            {p.proposed_diff}
                          </pre>
                        </div>
                      )}
                      {p.related_lesson_ids && p.related_lesson_ids.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1">
                          <span className="text-[11px] text-slate-500">
                            Bài học liên quan:
                          </span>
                          {p.related_lesson_ids.map((lid) => (
                            <span
                              key={lid}
                              className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[10.5px] font-mono"
                            >
                              #{lid}
                            </span>
                          ))}
                        </div>
                      )}
                      {p.decision_note && (
                        <div className="text-[11px] text-slate-600">
                          <strong>Ghi chú duyệt:</strong> {p.decision_note}
                          {p.decided_by ? ` (${p.decided_by})` : ''}
                        </div>
                      )}
                      {p.applied_commit && (
                        <div className="text-[11px] text-emerald-700 font-mono">
                          Applied commit/note: {p.applied_commit}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* Sub-view 2: Lessons table */}
      {subView === 'lessons' && (
        <div className="rounded-xl border border-[#E5E7EB] bg-white overflow-hidden">
          {lessons.length === 0 ? (
            <div className="p-8 text-center text-slate-500">
              Chưa có bài học nào trong bộ lọc hiện tại.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead className="bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-3.5 py-2.5">Agent</th>
                    <th className="px-3.5 py-2.5">Mã</th>
                    <th className="px-3.5 py-2.5">Tiêu đề &amp; Nhóm</th>
                    <th className="px-3.5 py-2.5">Người gửi / Ngày</th>
                    <th className="px-3.5 py-2.5">Trạng thái</th>
                    <th className="px-3.5 py-2.5 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {lessons.map((l) => {
                    const isExpanded = expandedId === -l.id;
                    return (
                      <React.Fragment key={l.id}>
                        <tr className="hover:bg-slate-50/70">
                          <td className="px-3.5 py-2.5 font-semibold text-slate-700 whitespace-nowrap">
                            {formatAgentName(l.agent_name)}
                          </td>
                          <td className="px-3.5 py-2.5 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                            {l.lesson_key || `#${l.id}`}
                          </td>
                          <td className="px-3.5 py-2.5">
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedId(isExpanded ? null : -l.id)
                              }
                              className="text-left font-semibold text-[#101828] hover:text-[#4F46E5]"
                            >
                              {l.title}
                            </button>
                            <div className="text-[11px] text-slate-500">
                              Nhóm: {l.category}
                              {l.product_code ? ` · SP: ${l.product_code}` : ''}
                            </div>
                          </td>
                          <td className="px-3.5 py-2.5 text-[11px] text-slate-500 whitespace-nowrap">
                            <div>{l.submitted_by}</div>
                            <div>{formatDateVn(l.created_at.slice(0, 10))}</div>
                          </td>
                          <td className="px-3.5 py-2.5 whitespace-nowrap">
                            <span
                              className={`px-2 py-0.5 rounded-full border text-[10.5px] font-semibold ${
                                LESSON_STATUS_BADGE[l.status] ||
                                LESSON_STATUS_BADGE.PENDING_REVIEW
                              }`}
                            >
                              {formatAgentLessonStatus(l.status)}
                            </span>
                            {l.promoted_kb_entry_id && (
                              <span className="ml-1 px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[10px] font-semibold">
                                KB #{l.promoted_kb_entry_id}
                              </span>
                            )}
                          </td>
                          <td className="px-3.5 py-2.5 text-right whitespace-nowrap space-x-1">
                            {canCurate && l.status === 'PENDING_REVIEW' && (
                              <>
                                <button
                                  type="button"
                                  disabled={busyId === `l-${l.id}`}
                                  onClick={() =>
                                    void handleUpdateLesson(l.id, 'APPROVED')
                                  }
                                  className="px-2 py-1 rounded bg-emerald-600 text-white hover:bg-emerald-700 text-[11px] font-semibold"
                                >
                                  Duyệt
                                </button>
                                <button
                                  type="button"
                                  disabled={busyId === `l-${l.id}`}
                                  onClick={() =>
                                    void handleUpdateLesson(l.id, 'REJECTED')
                                  }
                                  className="px-2 py-1 rounded border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 text-[11px] font-semibold"
                                >
                                  Từ chối
                                </button>
                              </>
                            )}
                            {canCurate && !l.promoted_kb_entry_id && (
                              <button
                                type="button"
                                disabled={busyId === `pkb-${l.id}`}
                                onClick={() => void handlePromoteKb(l.id)}
                                className="px-2 py-1 rounded border border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 inline-flex items-center gap-0.5 text-[11px] font-semibold"
                                title="Đẩy sang Kho Tri Thức (LESSON_CARD)"
                              >
                                <ArrowUpRight className="w-3 h-3" /> Đẩy KB
                              </button>
                            )}
                          </td>
                        </tr>
                        {isExpanded && (
                          <tr className="bg-slate-50/80">
                            <td colSpan={6} className="px-4 py-3 space-y-1.5">
                              {l.symptom && (
                                <div>
                                  <strong>Triệu chứng:</strong> {l.symptom}
                                </div>
                              )}
                              {l.root_cause && (
                                <div>
                                  <strong>Nguyên nhân:</strong> {l.root_cause}
                                </div>
                              )}
                              {l.rule_fix && (
                                <div>
                                  <strong>Quy tắc / Giải pháp:</strong>{' '}
                                  {l.rule_fix}
                                </div>
                              )}
                              <pre className="mt-2 rounded-lg bg-slate-900 text-slate-100 p-3 text-[11px] overflow-x-auto whitespace-pre-wrap">
                                {l.raw_markdown}
                              </pre>
                              {l.source_file && (
                                <div className="text-[11px] text-slate-500 font-mono">
                                  Nguồn: {l.source_file}
                                </div>
                              )}
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Sub-view 3: Metrics & 1-Click Evaluation */}
      {subView === 'metrics' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-[12.5px] font-bold text-[#101828]">
              Điểm hài lòng &amp; tỷ lệ đạt ngay lần đầu ({metricsDays} ngày gần nhất)
            </div>
            <div className="inline-flex rounded-lg border border-slate-200 bg-white overflow-hidden">
              {[7, 30, 90].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setMetricsDays(d)}
                  className={`px-3 py-1 text-[11px] font-semibold ${
                    metricsDays === d
                      ? 'bg-[#4F46E5] text-white'
                      : 'text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {d} ngày
                </button>
              ))}
            </div>
          </div>

          {/* 4 Agent Scorecards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {(metrics?.by_agent || []).map((b) => {
              const avg = b.avg_satisfaction_pct;
              const tone =
                avg == null
                  ? 'border-slate-200 bg-white text-slate-700'
                  : avg >= 85
                    ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
                    : avg >= 70
                      ? 'border-amber-200 bg-[#FFF8EB] text-amber-900'
                      : 'border-rose-200 bg-rose-50/70 text-rose-900';
              return (
                <div key={b.agent_name} className={`rounded-xl border p-3.5 space-y-1.5 ${tone}`}>
                  <div className="text-[11.5px] font-bold">
                    {formatAgentName(b.agent_name)}
                  </div>
                  <div className="flex items-baseline gap-2">
                    <span className="text-2xl font-extrabold tabular-nums">
                      {avg != null ? `${avg}%` : '—'}
                    </span>
                    <span className="text-[11px] opacity-80">
                      {b.eval_count} lượt
                    </span>
                  </div>
                  <div className="text-[11px] opacity-85">
                    Đạt ngay lần đầu:{' '}
                    <strong>
                      {b.first_pass_rate_pct != null ? `${b.first_pass_rate_pct}%` : '—'}
                    </strong>{' '}
                    · TB vòng sửa: <strong>{b.avg_iterations ?? '—'}</strong>
                  </div>
                  {b.verified_count > 0 && (
                    <div className="text-[10.5px] opacity-80">
                      Hậu kiểm đúng: {b.verified_ok_rate_pct}% ({b.verified_count} ca)
                    </div>
                  )}
                  {b.top_failure_tags.length > 0 && (
                    <div className="flex flex-wrap gap-1 pt-1">
                      {b.top_failure_tags.map((t) => (
                        <span
                          key={t.tag}
                          className="px-1.5 py-0.5 rounded bg-white/80 border border-current/20 text-[10px] font-medium"
                        >
                          {t.tag} ({t.count})
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* 1-Click Quick Evaluation Form */}
          <form
            onSubmit={(e) => void handleSubmitEvaluation(e)}
            className="rounded-xl border border-[#E5E7EB] bg-white p-4 space-y-3"
          >
            <div className="text-[13px] font-bold text-[#101828]">
              Chấm nhanh 1 ca làm việc (3 giây)
            </div>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-2.5">
              <select
                value={evalAgent}
                onChange={(e) => setEvalAgent(e.target.value)}
                className="h-8 rounded-lg border border-slate-200 px-2.5 text-xs"
              >
                {AGENT_OPTIONS.filter((o) => o.value !== 'ALL').map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={evalTaskRef}
                onChange={(e) => setEvalTaskRef(e.target.value)}
                placeholder="Mã SP / Chi tiết (VD: AL.WW02)"
                className="h-8 rounded-lg border border-slate-200 px-2.5 text-xs"
              />
              <input
                type="text"
                value={evalSummary}
                onChange={(e) => setEvalSummary(e.target.value)}
                placeholder="Tóm tắt ngắn công việc (bắt buộc)"
                className="h-8 rounded-lg border border-slate-200 px-2.5 text-xs md:col-span-2"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {OUTCOME_BTNS.map((btn) => (
                <button
                  key={btn.key}
                  type="button"
                  onClick={() => setEvalOutcome(btn.key)}
                  className={`px-3 py-1.5 rounded-lg border text-[11.5px] font-semibold transition-colors ${
                    evalOutcome === btn.key
                      ? btn.activeCls
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {btn.label}
                </button>
              ))}
              <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 ml-auto">
                Vòng sửa:
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={evalIterations}
                  onChange={(e) =>
                    setEvalIterations(Math.max(1, Number(e.target.value) || 1))
                  }
                  className="h-7 w-14 rounded border border-slate-200 px-1.5 text-xs"
                />
              </label>
              <select
                value={evalGate}
                onChange={(e) => setEvalGate(e.target.value)}
                className="h-7 rounded border border-slate-200 px-2 text-[11px]"
              >
                <option value="NA">Gate: N/A</option>
                <option value="PASS">Gate: PASS</option>
                <option value="PASS_WITH_WARNINGS">Gate: WARN</option>
                <option value="FAIL">Gate: FAIL</option>
              </select>
            </div>

            {evalOutcome !== 'PASS_FIRST_TRY' && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-semibold text-slate-500">
                  Nhãn lỗi:
                </span>
                {FAILURE_TAG_PRESETS.map((tag) => {
                  const active = evalTags.includes(tag);
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => toggleEvalTag(tag)}
                      className={`px-2 py-0.5 rounded-full border text-[11px] ${
                        active
                          ? 'bg-rose-600 text-white border-rose-600 font-semibold'
                          : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {tag}
                    </button>
                  );
                })}
              </div>
            )}

            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={evalNote}
                onChange={(e) => setEvalNote(e.target.value)}
                placeholder="Ghi chú thêm (không ghi thông tin hợp đồng/báo giá)"
                className="h-8 flex-1 rounded-lg border border-slate-200 px-2.5 text-xs"
              />
              <button
                type="submit"
                disabled={submittingEval}
                className="h-8 px-4 rounded-lg bg-[#4F46E5] text-white hover:bg-[#4338CA] inline-flex items-center justify-center gap-1.5 font-semibold disabled:opacity-60"
              >
                <Send className="w-3.5 h-3.5" />
                {submittingEval ? 'Đang lưu...' : 'Ghi nhận đánh giá'}
              </button>
            </div>
          </form>

          {/* Before/After 14d Impact of APPLIED Proposals */}
          {(metrics?.proposal_impacts?.length ?? 0) > 0 && (
            <div className="rounded-xl border border-[#E5E7EB] bg-white overflow-hidden">
              <div className="px-4 py-2.5 border-b border-slate-100 text-[12.5px] font-bold text-[#101828]">
                Hiệu quả cải tiến Trước–Sau (14 ngày quanh thời điểm APPLIED)
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead className="bg-slate-50 text-[11px] uppercase text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="px-3.5 py-2">Đề xuất</th>
                      <th className="px-3.5 py-2">Agent</th>
                      <th className="px-3.5 py-2">Trước 14n</th>
                      <th className="px-3.5 py-2">Sau 14n</th>
                      <th className="px-3.5 py-2">Chênh lệch</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {metrics?.proposal_impacts.map((imp) => (
                      <tr key={imp.proposal_id}>
                        <td className="px-3.5 py-2 font-medium text-[#101828]">
                          #{imp.proposal_id} · {imp.title}
                        </td>
                        <td className="px-3.5 py-2 whitespace-nowrap">
                          {formatAgentName(imp.agent_name)}
                        </td>
                        <td className="px-3.5 py-2 whitespace-nowrap tabular-nums">
                          {imp.before_avg_pct != null
                            ? `${imp.before_avg_pct}% (${imp.before_count})`
                            : '—'}
                        </td>
                        <td className="px-3.5 py-2 whitespace-nowrap tabular-nums">
                          {imp.after_avg_pct != null
                            ? `${imp.after_avg_pct}% (${imp.after_count})`
                            : '—'}
                        </td>
                        <td className="px-3.5 py-2 whitespace-nowrap font-bold tabular-nums">
                          {imp.delta_pct == null ? (
                            <span className="text-slate-400">Chờ thêm mẫu</span>
                          ) : (
                            <span
                              className={
                                imp.delta_pct >= 0
                                  ? 'text-emerald-700'
                                  : 'text-rose-700'
                              }
                            >
                              {imp.delta_pct > 0 ? `+${imp.delta_pct}` : imp.delta_pct}%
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

          {/* Recent Evaluations */}
          <div className="rounded-xl border border-[#E5E7EB] bg-white overflow-hidden">
            <div className="px-4 py-2.5 border-b border-slate-100 text-[12.5px] font-bold text-[#101828]">
              Nhật ký đánh giá gần đây ({evaluations.length})
            </div>
            {evaluations.length === 0 ? (
              <div className="p-6 text-center text-slate-500">
                Chưa có lượt đánh giá nào trong {metricsDays} ngày qua.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead className="bg-slate-50 text-[11px] uppercase text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="px-3.5 py-2">Agent / Mã SP</th>
                      <th className="px-3.5 py-2">Công việc</th>
                      <th className="px-3.5 py-2">Kết quả</th>
                      <th className="px-3.5 py-2">Vòng / Gate</th>
                      <th className="px-3.5 py-2">Hậu kiểm</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {evaluations.map((ev) => (
                      <tr key={ev.id}>
                        <td className="px-3.5 py-2 whitespace-nowrap">
                          <div className="font-semibold text-slate-700">
                            {formatAgentName(ev.agent_name)}
                          </div>
                          {ev.task_ref && (
                            <div className="text-[10.5px] font-mono text-slate-500">
                              {ev.task_ref}
                            </div>
                          )}
                        </td>
                        <td className="px-3.5 py-2">
                          <div className="font-medium text-[#101828]">
                            {ev.task_summary}
                          </div>
                          {ev.failure_tags && ev.failure_tags.length > 0 && (
                            <div className="flex flex-wrap gap-1 mt-0.5">
                              {ev.failure_tags.map((t) => (
                                <span
                                  key={t}
                                  className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 text-[10px]"
                                >
                                  {t}
                                </span>
                              ))}
                            </div>
                          )}
                        </td>
                        <td className="px-3.5 py-2 whitespace-nowrap">
                          <span className="font-bold tabular-nums">
                            {ev.satisfaction_pct}%
                          </span>{' '}
                          <span className="text-[11px] text-slate-500">
                            · {formatEvalOutcome(ev.outcome_level).split('·')[1]?.trim() || ev.outcome_level}
                          </span>
                        </td>
                        <td className="px-3.5 py-2 whitespace-nowrap text-[11px] text-slate-600">
                          {ev.iterations} vòng
                          {ev.auto_gate_status && ev.auto_gate_status !== 'NA'
                            ? ` · ${ev.auto_gate_status}`
                            : ''}
                        </td>
                        <td className="px-3.5 py-2 whitespace-nowrap space-x-1">
                          {ev.verified_outcome ? (
                            <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[10.5px] font-semibold">
                              {formatVerifiedOutcome(ev.verified_outcome)}
                            </span>
                          ) : canCurate ? (
                            <>
                              <button
                                type="button"
                                disabled={busyId === `ev-${ev.id}`}
                                onClick={() =>
                                  void handleVerifyEval(ev.id, 'VERIFIED_OK')
                                }
                                className="px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10.5px] font-semibold hover:bg-emerald-100"
                              >
                                Đúng
                              </button>
                              <button
                                type="button"
                                disabled={busyId === `ev-${ev.id}`}
                                onClick={() =>
                                  void handleVerifyEval(ev.id, 'VERIFIED_PARTIAL')
                                }
                                className="px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-700 text-[10.5px] font-semibold hover:bg-amber-100"
                              >
                                1 phần
                              </button>
                              <button
                                type="button"
                                disabled={busyId === `ev-${ev.id}`}
                                onClick={() =>
                                  void handleVerifyEval(ev.id, 'VERIFIED_WRONG')
                                }
                                className="px-2 py-0.5 rounded bg-rose-50 border border-rose-200 text-rose-700 text-[10.5px] font-semibold hover:bg-rose-100"
                              >
                                Sai
                              </button>
                            </>
                          ) : (
                            <span className="text-[11px] text-slate-400">Chưa hậu kiểm</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
