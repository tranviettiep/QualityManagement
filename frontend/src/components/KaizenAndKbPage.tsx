import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  BookOpen,
  Bot,
  Building2,
  CheckCircle2,
  ClipboardList,
  Clock,
  Columns3,
  Cpu,
  Eye,
  FileCheck,
  FileUp,
  Layers,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Wallet,
  X,
} from 'lucide-react';
import { apiFetch, apiPostFormData } from '../api';
import { ConfirmReasonModal } from './ui/ConfirmReasonModal';
import { AgentLearningPanel } from './AgentLearningPanel';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { useToast } from './ui/ToastProvider';
import {
  AiProviderConfigData,
  AuthSession,
  FoundryOntologyRuleItem,
  KbEvalCaseItem,
  KbEvalRunResult,
  KnowledgeEntryItem,
  PlantProfileData,
  ProductItem,
} from '../types';
import {
  formatAiOperationType,
  formatBudgetTier,
  formatKbSourceType,
  formatKbSyncStatus,
  formatProcessScope,
} from '../vnLabels';

const PROCESS_SCOPES = [
  { value: 'ALL', label: 'Tất cả công đoạn' },
  { value: 'MELTING', label: 'Nấu luyện & Biến tính' },
  { value: 'MOLDING_LFC', label: 'Tạo khuôn Mẫu xốp (LFC)' },
  { value: 'MOLDING_ALFASET', label: 'Tạo khuôn Cát nhựa (Alfaset)' },
  { value: 'HEAT_TREAT', label: 'Nhiệt luyện' },
  { value: 'QC_MACHINING', label: 'Làm sạch, Hàn sửa, GCCK & KCS' },
];

const SOURCE_TYPES = [
  { value: 'RD_EXPERIMENT', label: 'Báo cáo R&D / Cải tiến (Bậc 3 — Bắt buộc duyệt đối chiếu)' },
  { value: 'HDCN_DOC', label: 'Hướng dẫn Công nghệ hiện hành (Bậc 1 — Ưu tiên số 1)' },
  { value: 'SOP', label: 'Quy trình KSCL / Vận hành thiết bị (Bậc 2 — Ưu tiên số 2)' },
  { value: 'LESSON_CARD', label: 'Thẻ bài học kinh nghiệm thực chiến (Bậc 3–4)' },
  { value: 'REFERENCE_BOOK', label: 'Sách & Giáo trình đúc độc quyền (Bậc 5 — Tự chia chương/trang)' },
];

type SubTabKey = 'kb' | 'ontology' | 'governance' | 'agent_ops';
type KbCreateMode = 'upload' | 'lesson' | null;
type KbColKey = 'scope' | 'product' | 'vector' | 'status';
type OntologySubView = 'rules' | 'plant_profile';
type GovSubView = 'eval' | 'logs';
type GovFormMode = 'config' | 'eval_case' | null;

const KB_COL_DEFS: { key: KbColKey; label: string }[] = [
  { key: 'scope', label: 'Công đoạn' },
  { key: 'product', label: 'Mã sản phẩm' },
  { key: 'vector', label: 'Không gian Vector' },
  { key: 'status', label: 'Trạng thái duyệt' },
];

function useIsMobile(): boolean {
  const [isMobile, setIsMobile] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.matchMedia ? window.matchMedia('(max-width: 767px)').matches : window.innerWidth < 768;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(max-width: 767px)');
    const sync = () => setIsMobile(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  return isMobile;
}

export const KaizenAndKbPage: React.FC<{
  session: AuthSession;
  initialSubTab?: SubTabKey;
  onAgentDataChanged?: () => void;
}> = ({ session, initialSubTab, onAgentDataChanged }) => {
  const { toast } = useToast();
  const isMobile = useIsMobile();
  const canManageKb = Boolean(session.permissions['kb.curate']);
  const canViewCatalog = Boolean(session.permissions['catalog.view']);
  const canViewAgentOps = Boolean(session.permissions['ai_chat.access']);
  const canViewAiGovernance =
    session.user.role_code === 'BAN_GIAM_DOC' ||
    Boolean(session.permissions['system_settings.manage_rbac']);
  const canManageAiConfig = Boolean(
    session.permissions['system_settings.manage_rbac'],
  );

  const [subTab, setSubTab] = useState<SubTabKey>(initialSubTab || 'kb');
  const [agentPendingCount, setAgentPendingCount] = useState<number>(0);

  useEffect(() => {
    if (initialSubTab) setSubTab(initialSubTab);
  }, [initialSubTab]);
  const [refreshing, setRefreshing] = useState(false);

  // Confirm modal states (reindex & mark obsolete)
  const [confirmReindexOpen, setConfirmReindexOpen] = useState(false);
  const [pendingObsoleteId, setPendingObsoleteId] = useState<number | null>(null);
  const [markingObsolete, setMarkingObsolete] = useState(false);

  // Dữ liệu nền
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [kbEntries, setKbEntries] = useState<KnowledgeEntryItem[]>([]);

  // Tab 1: Kho Tri Thức & Tư Vấn AI
  const [kbCreateMode, setKbCreateMode] = useState<KbCreateMode>(null);
  const [showKbColMenu, setShowKbColMenu] = useState(false);
  const [visibleKbCols, setVisibleKbCols] = useState<Record<KbColKey, boolean>>({
    scope: true,
    product: true,
    vector: true,
    status: true,
  });
  const [viewingEntry, setViewingEntry] = useState<KnowledgeEntryItem | null>(null);

  const [searchQ, setSearchQ] = useState('');
  const [filterScope, setFilterScope] = useState('ALL');
  const [filterSource, setFilterSource] = useState('ALL');
  const [filterStatus, setFilterStatus] = useState('ALL');
  const [askProductId, setAskProductId] = useState<string>('');
  const [searchHits, setSearchHits] = useState<KnowledgeEntryItem[] | null>(null);

  // Cổng nạp File Đa định dạng
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadSourceType, setUploadSourceType] = useState('RD_EXPERIMENT');
  const [uploadScope, setUploadScope] = useState('ALL');
  const [uploadProductId, setUploadProductId] = useState('');
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadDocCode, setUploadDocCode] = useState('');
  const [uploadRestricted, setUploadRestricted] = useState(false);
  const [uploading, setUploading] = useState(false);

  // Nhập nhanh Thẻ Kinh nghiệm cá nhân / Lesson Card
  const [lessonTitle, setLessonTitle] = useState('');
  const [lessonScope, setLessonScope] = useState('ALL');
  const [lessonProductId, setLessonProductId] = useState('');
  const [lessonSymptom, setLessonSymptom] = useState('');
  const [lessonCause, setLessonCause] = useState('');
  const [lessonFix, setLessonFix] = useState('');
  const [lessonFailed, setLessonFailed] = useState('');

  // Sửa nhanh OCR thường & Duyệt Đối Chiếu Song Song Báo cáo R&D
  const [editingEntry, setEditingEntry] = useState<KnowledgeEntryItem | null>(null);
  useEscapeKey(viewingEntry !== null, () => setViewingEntry(null));
  useEscapeKey(editingEntry !== null, () => setEditingEntry(null));
  const [editRawText, setEditRawText] = useState('');
  const [reviewEntry, setReviewEntry] = useState<KnowledgeEntryItem | null>(null);
  const [revRawText, setRevRawText] = useState('');
  const [revGoal, setRevGoal] = useState('');
  const [revScopeText, setRevScopeText] = useState('');
  const [revFailedTrials, setRevFailedTrials] = useState('');
  const [revSolution, setRevSolution] = useState('');
  const [revBoundary, setRevBoundary] = useState('');
  const [confirmFailedCheck, setConfirmFailedCheck] = useState(false);
  const [confirmSolutionCheck, setConfirmSolutionCheck] = useState(false);

  // Tab 2: Tầng 1 Hồ sơ Nền Nhà máy & Từ điển Ontology
  const [ontologySubView, setOntologySubView] = useState<OntologySubView>('rules');
  const [showCreateOntForm, setShowCreateOntForm] = useState(false);
  const [ontFilterScope, setOntFilterScope] = useState('ALL');
  const [ontFilterClass, setOntFilterClass] = useState('');
  const [ontSearch, setOntSearch] = useState('');

  const [plantProfile, setPlantProfile] = useState<PlantProfileData | null>(null);
  const [profScale, setProfScale] = useState('');
  const [profEquip, setProfEquip] = useState('');
  const [profQcInst, setProfQcInst] = useState('');
  const [profQcGates, setProfQcGates] = useState('');
  const [ontologyRules, setOntologyRules] = useState<FoundryOntologyRuleItem[]>([]);
  const [ontCode, setOntCode] = useState('');
  const [ontName, setOntName] = useState('');
  const [ontClass, setOntClass] = useState('');
  const [ontScope, setOntScope] = useState('ALL');
  const [ontSynonyms, setOntSynonyms] = useState('');
  const [ontParams, setOntParams] = useState('');
  const [ontChecks, setOntChecks] = useState('');

  // Tab 3: Ngân sách AI <= 300 USD & Bộ câu hỏi kiểm chuẩn (Golden Test Set)
  const [govSubView, setGovSubView] = useState<GovSubView>('eval');
  const [govFormMode, setGovFormMode] = useState<GovFormMode>(null);
  const [govSearch, setGovSearch] = useState('');
  const [govSourceFilter, setGovSourceFilter] = useState('ALL');

  const [aiConfig, setAiConfig] = useState<AiProviderConfigData | null>(null);
  const [cfgOpenaiKey, setCfgOpenaiKey] = useState('');
  const [cfgGeminiKey, setCfgGeminiKey] = useState('');
  const [cfgOcrModel, setCfgOcrModel] = useState('gemini-2.5-flash');
  const [cfgEmbedModel, setCfgEmbedModel] = useState('gemini-embedding-001');
  const [cfgBudgetCap, setCfgBudgetCap] = useState('300');
  const [cfgWarnUsd, setCfgWarnUsd] = useState('200');
  const [cfgFlashUsd, setCfgFlashUsd] = useState('270');
  const [reindexing, setReindexing] = useState(false);

  const [evalCases, setEvalCases] = useState<KbEvalCaseItem[]>([]);
  const [evalResult, setEvalResult] = useState<KbEvalRunResult | null>(null);
  const [runningEval, setRunningEval] = useState(false);
  const [newEvalQ, setNewEvalQ] = useState('');
  const [newEvalSource, setNewEvalSource] = useState('');
  const [newEvalKeywords, setNewEvalKeywords] = useState('');

  const loadAll = async () => {
    setRefreshing(true);
    try {
      const [prodsRes, kbsRes, profRes, rulesRes, aiCfgRes, evCasesRes] =
        await Promise.allSettled([
          canViewCatalog || canManageKb
            ? apiFetch<ProductItem[]>('/api/products')
            : Promise.resolve([] as ProductItem[]),
          apiFetch<KnowledgeEntryItem[]>('/api/kb/entries'),
          apiFetch<PlantProfileData>('/api/kb/plant-profile'),
          apiFetch<FoundryOntologyRuleItem[]>('/api/kb/ontology'),
          canViewAiGovernance
            ? apiFetch<AiProviderConfigData>('/api/kb/ai-config')
            : Promise.resolve(null),
          canManageKb
            ? apiFetch<KbEvalCaseItem[]>('/api/kb/eval-cases')
            : Promise.resolve([] as KbEvalCaseItem[]),
        ]);

      if (prodsRes.status === 'fulfilled') {
        const approvedProds = prodsRes.value.filter((p) => p.approval_status === 'APPROVED');
        setProducts(approvedProds);
      }
      if (kbsRes.status === 'fulfilled') {
        setKbEntries(kbsRes.value);
      }
      if (profRes.status === 'fulfilled') {
        const prof = profRes.value;
        setPlantProfile(prof);
        setProfScale(prof.plant_scale_markdown);
        setProfEquip(prof.equipment_limits_markdown);
        setProfQcInst(prof.qc_instruments_markdown);
        setProfQcGates(prof.qc_gates_and_weld_rules_markdown);
      }
      if (rulesRes.status === 'fulfilled') {
        setOntologyRules(rulesRes.value);
      }
      if (aiCfgRes.status === 'fulfilled') {
        const aiCfg = aiCfgRes.value;
        setAiConfig(aiCfg);
        if (aiCfg) {
          setCfgOcrModel(aiCfg.ocr_model);
          setCfgEmbedModel(aiCfg.embedding_model);
          setCfgBudgetCap(String(aiCfg.monthly_budget_limit_usd));
          setCfgWarnUsd(String(aiCfg.warn_threshold_usd));
          setCfgFlashUsd(String(aiCfg.flash_only_threshold_usd));
        }
      }
      if (evCasesRes.status === 'fulfilled') {
        setEvalCases(evCasesRes.value);
      }
    } finally {
      setRefreshing(false);
    }
  };

  useEffect(() => {
    loadAll().catch(console.error);
  }, []);

  const productById = useMemo(
    () => new Map(products.map((p) => [p.id, p])),
    [products],
  );

  const openRndSideBySideReview = (entry: KnowledgeEntryItem) => {
    const st = (entry.structured_json || {}) as Record<string, unknown>;
    setReviewEntry(entry);
    setRevRawText(entry.raw_text || '');
    setRevGoal(String(st.problem_and_goal || entry.title || ''));
    setRevScopeText(String(st.scope || ''));
    setRevFailedTrials(String(st.failed_trials || ''));
    setRevSolution(String(st.verified_solution || ''));
    setRevBoundary(String(st.boundary_conditions || ''));
    setConfirmFailedCheck(Boolean(st.verified_failed_trials));
    setConfirmSolutionCheck(Boolean(st.verified_solution_confirm));
  };

  const handleSyncDrive = async () => {
    setRefreshing(true);
    try {
      const res = await apiFetch<{
        synced_files: number;
        needs_review_count: number;
        skipped_folders?: { product_code: string; reason: string }[];
        skipped_files_count?: number;
      }>(
        '/api/kb/sync-drive',
        { method: 'POST' },
      );
      await loadAll();
      toast.success(
        `Đã quét gốc folder Sản phẩm & các thư mục HDCN / Báo cáo chất lượng trên Drive: đồng bộ & vector hóa ${res.synced_files} tài liệu, ${res.needs_review_count} chờ rà soát (khóa bảo mật Hợp đồng & Ảnh lỗi)!`,
      );
      const skippedFolders = res.skipped_folders ?? [];
      const skippedFiles = res.skipped_files_count ?? 0;
      if (skippedFolders.length > 0 || skippedFiles > 0) {
        const codes = skippedFolders.slice(0, 5).map((s) => s.product_code).join(', ');
        const more = skippedFolders.length > 5 ? ` và ${skippedFolders.length - 5} mã khác` : '';
        const parts = [
          skippedFolders.length > 0
            ? `${skippedFolders.length} thư mục sản phẩm (${codes}${more})`
            : '',
          skippedFiles > 0 ? `${skippedFiles} tệp` : '',
        ].filter(Boolean);
        toast.warning(
          `Đã bỏ qua ${parts.join(' và ')} vì không truy cập được trên Drive. Hãy kiểm tra liên kết hoặc quyền chia sẻ.`,
        );
      }
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setRefreshing(false);
    }
  };

  const handleHybridSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQ.trim()) {
      setSearchHits(null);
      return;
    }
    try {
      const qs = new URLSearchParams({ q: searchQ.trim(), top_k: '8' });
      if (filterScope !== 'ALL') qs.set('process_scope', filterScope);
      if (askProductId) qs.set('product_id', askProductId);
      const hits = await apiFetch<KnowledgeEntryItem[]>(`/api/kb/search?${qs.toString()}`);
      setSearchHits(hits);
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const handleUploadDocument = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uploadFile) return;
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', uploadFile, uploadFile.name);
      fd.append('source_type', uploadSourceType);
      fd.append('process_scope', uploadScope);
      if (uploadTitle.trim()) fd.append('title', uploadTitle.trim());
      if (uploadDocCode.trim()) fd.append('doc_code', uploadDocCode.trim());
      if (uploadProductId) fd.append('product_id', uploadProductId);
      fd.append('is_restricted', String(uploadRestricted));

      const res = await apiPostFormData<{
        entry: KnowledgeEntryItem;
        chunks_created: number;
        sync_status: string;
      }>('/api/kb/upload-document', fd);

      setUploadFile(null);
      setUploadTitle('');
      setUploadDocCode('');
      setKbCreateMode(null);
      await loadAll();

      if (res.entry.source_type === 'RD_EXPERIMENT') {
        openRndSideBySideReview(res.entry);
        toast.info(
          `Đã bóc tách báo cáo R&D "${res.entry.title}" ở trạng thái Chờ duyệt. Vui lòng đối chiếu song song 2 mục Thử sai & Giải pháp chốt để duyệt Sẵn sàng!`,
        );
      } else if (res.chunks_created > 0) {
        toast.success(
          `Đã nạp sách/tài liệu dài "${res.entry.title}" và chia thành ${res.chunks_created} phân đoạn giữ nguyên bảng biểu!`,
        );
      } else {
        toast.success(
          `Đã nạp tài liệu "${res.entry.title}" (${formatKbSyncStatus(res.sync_status)}) vào Kho Tri Thức!`,
        );
      }
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setUploading(false);
    }
  };

  const handleSaveRndReview = async (approveReady: boolean) => {
    if (!reviewEntry) return;
    try {
      const prevStruct = (reviewEntry.structured_json || {}) as Record<string, unknown>;
      await apiFetch(`/api/kb/entries/${reviewEntry.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          raw_text: revRawText,
          structured_json: {
            ...prevStruct,
            problem_and_goal: revGoal.trim(),
            scope: revScopeText.trim(),
            failed_trials: revFailedTrials.trim(),
            verified_solution: revSolution.trim(),
            boundary_conditions: revBoundary.trim(),
          },
          verified_failed_trials: confirmFailedCheck,
          verified_solution_confirm: confirmSolutionCheck,
          sync_status: approveReady ? 'READY' : 'NEEDS_REVIEW',
        }),
      });
      setReviewEntry(null);
      await loadAll();
      toast.success(
        approveReady
          ? 'Đã duyệt đối chiếu song song Báo cáo R&D → chuyển trạng thái Sẵn sàng cho phép tra cứu AI!'
          : 'Đã lưu bản nháp đối chiếu Báo cáo R&D (vẫn giữ trạng thái Chờ duyệt).',
      );
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const handleSaveOcrEdit = async () => {
    if (!editingEntry) return;
    try {
      await apiFetch(`/api/kb/entries/${editingEntry.id}`, {
        method: 'PUT',
        body: JSON.stringify({ raw_text: editRawText }),
      });
      setEditingEntry(null);
      await loadAll();
      toast.success('Đã lưu chỉnh sửa nội dung & cập nhật lại vector 1536 chiều!');
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const handleMarkObsolete = (id: number) => {
    setPendingObsoleteId(id);
  };

  const executeMarkObsolete = async () => {
    if (pendingObsoleteId === null) return;
    setMarkingObsolete(true);
    try {
      await apiFetch(`/api/kb/entries/${pendingObsoleteId}`, {
        method: 'PUT',
        body: JSON.stringify({ sync_status: 'OBSOLETE' }),
      });
      setPendingObsoleteId(null);
      await loadAll();
      toast.success(
        'Đã chuyển sang trạng thái Hết hiệu lực — tài liệu cũ tự động ẩn khỏi kết quả tra cứu AI!',
      );
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setMarkingObsolete(false);
    }
  };

  const handleCreateLessonCard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lessonTitle.trim() || !lessonCause.trim()) return;
    try {
      await apiFetch('/api/kb/entries', {
        method: 'POST',
        body: JSON.stringify({
          source_type: 'LESSON_CARD',
          process_scope: lessonScope,
          product_id: lessonProductId ? Number(lessonProductId) : null,
          title: lessonTitle.trim(),
          raw_text: `${lessonSymptom}\n${lessonCause}\n${lessonFix}`,
          structured_json: {
            origin: 'TACIT_EXPERIENCE',
            symptom: lessonSymptom.trim(),
            root_cause: lessonCause.trim(),
            successful_fix: lessonFix.trim(),
            failed_fixes: lessonFailed.trim() || null,
          },
        }),
      });
      setLessonTitle('');
      setLessonSymptom('');
      setLessonCause('');
      setLessonFix('');
      setLessonFailed('');
      setKbCreateMode(null);
      await loadAll();
      toast.success('Đã lưu Thẻ Kinh Nghiệm Thực Chiến vào Kho Tri Thức (Tầng ưu tiên 4)!');
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const handleSavePlantProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/kb/plant-profile', {
        method: 'PUT',
        body: JSON.stringify({
          plant_scale_markdown: profScale,
          equipment_limits_markdown: profEquip,
          qc_instruments_markdown: profQcInst,
          qc_gates_and_weld_rules_markdown: profQcGates,
        }),
      });
      await loadAll();
      toast.success(
        'Đã cập nhật Hồ sơ Nền Nhà máy VICO (Tầng 1 — đính kèm tự động vào mọi phiên tư vấn AI)!',
      );
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const handleCreateOntologyRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ontCode.trim() || !ontName.trim()) return;
    try {
      await apiFetch('/api/kb/ontology', {
        method: 'POST',
        body: JSON.stringify({
          concept_code: ontCode.trim().toUpperCase(),
          canonical_name: ontName.trim(),
          metallurgical_class: ontClass.trim() || 'GENERAL_FOUNDRY',
          process_scope: ontScope,
          shop_synonyms: ontSynonyms
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
          linked_process_params: ontParams
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
          recommended_checks_markdown: ontChecks.trim(),
        }),
      });
      setOntCode('');
      setOntName('');
      setOntClass('');
      setOntSynonyms('');
      setOntParams('');
      setOntChecks('');
      setShowCreateOntForm(false);
      await loadAll();
      toast.success('Đã lưu Luật Từ Điển & Ma Trận Ontology Ngành Đúc!');
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const handleSaveAiConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const body: Record<string, unknown> = {
        ocr_model: cfgOcrModel,
        embedding_model: cfgEmbedModel,
        monthly_budget_limit_usd: Number(cfgBudgetCap) || 300,
        warn_threshold_usd: Number(cfgWarnUsd) || 200,
        flash_only_threshold_usd: Number(cfgFlashUsd) || 270,
      };
      if (cfgOpenaiKey.trim()) body.openai_api_key = cfgOpenaiKey.trim();
      if (cfgGeminiKey.trim()) body.gemini_api_key = cfgGeminiKey.trim();

      await apiFetch('/api/kb/ai-config', {
        method: 'PUT',
        body: JSON.stringify(body),
      });
      setCfgOpenaiKey('');
      setCfgGeminiKey('');
      setGovFormMode(null);
      await loadAll();
      toast.success(
        'Đã lưu cấu hình AI & Trần ngân sách hàng tháng! Bấm "Tạo lại Vector đồng bộ" nếu bạn vừa đổi model nhúng.',
      );
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const handleReindexVectors = () => {
    setConfirmReindexOpen(true);
  };

  const executeReindexVectors = async () => {
    setReindexing(true);
    try {
      const res = await apiFetch<{
        reindexed_count: number;
        active_embedding_model: string;
      }>('/api/kb/reindex', { method: 'POST' });
      setConfirmReindexOpen(false);
      await loadAll();
      toast.success(
        `Đã tái tạo đồng bộ ${res.reindexed_count} vector sang không gian "${res.active_embedding_model}" (chống trộn lẫn vector cũ/mới)!`,
      );
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setReindexing(false);
    }
  };

  const handleRunGoldenEval = async () => {
    setRunningEval(true);
    setGovSubView('eval');
    try {
      const res = await apiFetch<KbEvalRunResult>('/api/kb/eval-run', { method: 'POST' });
      setEvalResult(res);
      toast.success(
        `Hoàn tất kiểm chuẩn Hit@5: đạt ${res.passed_cases}/${res.total_cases} câu hỏi.`,
      );
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setRunningEval(false);
    }
  };

  const handleCreateEvalCase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newEvalQ.trim()) return;
    try {
      await apiFetch('/api/kb/eval-cases', {
        method: 'POST',
        body: JSON.stringify({
          question: newEvalQ.trim(),
          expected_source_type: newEvalSource || null,
          expected_keywords: newEvalKeywords
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
        }),
      });
      setNewEvalQ('');
      setNewEvalSource('');
      setNewEvalKeywords('');
      setGovFormMode(null);
      await loadAll();
      toast.success('Đã thêm câu hỏi vào Bộ Kiểm Chuẩn Kho Tri Thức (Golden Test Set)!');
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  // ================= COMPUTED STATS & FILTERS =================
  const needsReviewCount = useMemo(
    () => kbEntries.filter((k) => k.sync_status === 'NEEDS_REVIEW').length,
    [kbEntries],
  );
  const readyKbCount = useMemo(
    () => kbEntries.filter((k) => k.sync_status === 'READY').length,
    [kbEntries],
  );
  const hdcnSopCount = useMemo(
    () => kbEntries.filter((k) => k.source_type === 'HDCN_DOC' || k.source_type === 'SOP').length,
    [kbEntries],
  );
  const rdLessonCount = useMemo(
    () =>
      kbEntries.filter((k) => k.source_type === 'RD_EXPERIMENT' || k.source_type === 'LESSON_CARD')
        .length,
    [kbEntries],
  );

  const hasKbFilter =
    filterScope !== 'ALL' ||
    filterSource !== 'ALL' ||
    filterStatus !== 'ALL' ||
    Boolean(askProductId) ||
    Boolean(searchQ.trim()) ||
    searchHits !== null;

  const displayedKb = useMemo(() => {
    const base = searchHits ?? kbEntries;
    const localQ = !searchHits ? searchQ.trim().toLowerCase() : '';
    return base.filter((item) => {
      if (filterSource !== 'ALL' && item.source_type !== filterSource) return false;
      if (filterStatus !== 'ALL' && item.sync_status !== filterStatus) return false;
      if (!searchHits) {
        if (
          filterScope !== 'ALL' &&
          item.process_scope !== filterScope &&
          item.process_scope !== 'ALL'
        ) {
          return false;
        }
        if (askProductId && String(item.product_id || '') !== askProductId) {
          return false;
        }
        if (localQ) {
          const hay = [item.title, item.doc_code || '', item.raw_text].join(' ').toLowerCase();
          if (!hay.includes(localQ)) return false;
        }
      }
      return true;
    });
  }, [searchHits, kbEntries, filterSource, filterStatus, filterScope, askProductId, searchQ]);

  const ontClassOptions = useMemo(
    () => Array.from(new Set(ontologyRules.map((r) => r.metallurgical_class).filter(Boolean))).sort(),
    [ontologyRules],
  );
  const totalSynonymsCount = useMemo(
    () => ontologyRules.reduce((s, r) => s + (r.shop_synonyms_json?.length || 0), 0),
    [ontologyRules],
  );
  const uniqueOntologyParamsCount = useMemo(() => {
    const s = new Set<string>();
    for (const r of ontologyRules) {
      for (const p of r.linked_process_params_json || []) s.add(p);
    }
    return s.size;
  }, [ontologyRules]);
  const ontologyScopesCount = useMemo(
    () => new Set(ontologyRules.map((r) => r.process_scope)).size,
    [ontologyRules],
  );

  const filteredOntologyRules = useMemo(() => {
    const q = ontSearch.trim().toLowerCase();
    return ontologyRules.filter((r) => {
      if (ontFilterScope !== 'ALL' && r.process_scope !== ontFilterScope && r.process_scope !== 'ALL') {
        return false;
      }
      if (ontFilterClass && r.metallurgical_class !== ontFilterClass) return false;
      if (!q) return true;
      return [
        r.concept_code,
        r.canonical_name,
        r.metallurgical_class,
        ...r.shop_synonyms_json,
        ...r.linked_process_params_json,
        r.recommended_checks_markdown,
      ]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [ontologyRules, ontFilterScope, ontFilterClass, ontSearch]);

  const evalDetailById = useMemo(
    () => new Map((evalResult?.details || []).map((d) => [d.case_id, d])),
    [evalResult],
  );

  const filteredEvalCases = useMemo(() => {
    const q = govSearch.trim().toLowerCase();
    return evalCases.filter((c) => {
      if (govSourceFilter !== 'ALL' && (c.expected_source_type || '') !== govSourceFilter) {
        return false;
      }
      if (!q) return true;
      return [c.question, ...(c.expected_keywords_json || []), c.expected_source_type || '']
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [evalCases, govSourceFilter, govSearch]);

  const filteredUsageLogs = useMemo(() => {
    if (!aiConfig) return [];
    const q = govSearch.trim().toLowerCase();
    if (!q) return aiConfig.recent_usage_logs;
    return aiConfig.recent_usage_logs.filter((lg) =>
      [lg.model_name, lg.operation_type, lg.provider, lg.actor_email || '']
        .join(' ')
        .toLowerCase()
        .includes(q),
    );
  }, [aiConfig, govSearch]);

  const budgetPct = aiConfig
    ? Math.min(100, (aiConfig.monthly_cost_usd / Math.max(1, aiConfig.monthly_budget_limit_usd)) * 100)
    : 0;

  return (
    <div className="space-y-4">
      {/* HEADER & UNDERLINE TABS ĐỒNG BỘ KPH VÀ HĐKP */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-[22px] leading-7 font-bold tracking-[-0.015em] text-[#101828]">
            Kho Tri Thức Công Nghệ
          </h1>

          <span className="inline-flex items-center gap-1.5 text-xs px-3 py-1 rounded-full bg-[#EEF2FF] text-[#4338CA] font-medium">
            <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-[#4F46E5]" />
            {canManageKb ? 'Chế độ Quản trị & Biên tập Tri thức' : 'Chế độ Tra cứu Kho Tri Thức'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-x-6 gap-y-1 border-b border-[#EAECF0]">
          <button
            type="button"
            onClick={() => {
              setSubTab('kb');
              setReviewEntry(null);
            }}
            className={`flex items-center gap-1.5 pb-2.5 -mb-px border-b-2 text-[13.5px] whitespace-nowrap transition-colors ${
              subTab === 'kb'
                ? 'border-[#4F46E5] text-[#4F46E5] font-semibold'
                : 'border-transparent text-[#667085] hover:text-[#101828] font-medium'
            }`}
          >
            <BookOpen className="w-4 h-4" />
            Kho Tri Thức ({kbEntries.length})
            {needsReviewCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-full bg-amber-500 text-white text-[10px] font-semibold tabular-nums">
                {needsReviewCount} chờ duyệt
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              setSubTab('ontology');
              setOntologySubView('rules');
            }}
            className={`flex items-center gap-1.5 pb-2.5 -mb-px border-b-2 text-[13.5px] whitespace-nowrap transition-colors ${
              subTab === 'ontology'
                ? 'border-[#4F46E5] text-[#4F46E5] font-semibold'
                : 'border-transparent text-[#667085] hover:text-[#101828] font-medium'
            }`}
          >
            <Layers className="w-4 h-4" />
            Hồ Sơ Nền Nhà Máy &amp; Ontology ({ontologyRules.length})
          </button>

          {canViewAiGovernance && (
            <button
              type="button"
              onClick={() => setSubTab('governance')}
              className={`flex items-center gap-1.5 pb-2.5 -mb-px border-b-2 text-[13.5px] whitespace-nowrap transition-colors ${
                subTab === 'governance'
                  ? 'border-[#4F46E5] text-[#4F46E5] font-semibold'
                  : 'border-transparent text-[#667085] hover:text-[#101828] font-medium'
              }`}
            >
              <ShieldCheck className="w-4 h-4" />
              Ngân Sách AI (
              {aiConfig
                ? `${aiConfig.monthly_cost_usd.toFixed(2)}/${aiConfig.monthly_budget_limit_usd} USD`
                : '≤ 300 USD'}
              ) &amp; Kiểm Chuẩn
            </button>
          )}

          {canViewAgentOps && (
            <button
              type="button"
              onClick={() => setSubTab('agent_ops')}
              className={`flex items-center gap-1.5 pb-2.5 -mb-px border-b-2 text-[13.5px] whitespace-nowrap transition-colors ${
                subTab === 'agent_ops'
                  ? 'border-[#4F46E5] text-[#4F46E5] font-semibold'
                  : 'border-transparent text-[#667085] hover:text-[#101828] font-medium'
              }`}
            >
              <Bot className="w-4 h-4" />
              Học tập &amp; Cải tiến Agent
              {agentPendingCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-indigo-600 text-white text-[10px] font-semibold tabular-nums">
                  {agentPendingCount} đề xuất
                </span>
              )}
            </button>
          )}
        </div>
      </div>

      {subTab === 'agent_ops' && canViewAgentOps && (
        <AgentLearningPanel
          session={session}
          onSummaryChange={(s) => {
            setAgentPendingCount(s.pending_proposals);
            onAgentDataChanged?.();
          }}
        />
      )}

      {/* =====================================================================
          TAB 1: KHO TRI THỨC ĐA ĐỊNH DẠNG, PHÂN CẤP NGUỒN & DUYỆT SONG SONG R&D
         ===================================================================== */}
      {subTab === 'kb' && (
        <div className="space-y-4 text-xs">
          {reviewEntry ? (
            /* SUB-PAGE: DUYỆT ĐỐI CHIẾU SONG SONG BÁO CÁO R&D (SIDE-BY-SIDE) */
            <div className="space-y-4">
              <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setReviewEntry(null)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-700"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    Quay lại Kho Tri Thức
                  </button>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-300 font-bold text-[10px]">
                        DUYỆT ĐỐI CHIẾU SONG SONG R&amp;D
                      </span>
                      <span className="text-slate-500">
                        {formatProcessScope(reviewEntry.process_scope)}
                      </span>
                    </div>
                    <h2 className="text-sm font-bold text-slate-900 mt-0.5">
                      {reviewEntry.title}
                    </h2>
                  </div>
                </div>
              </div>

              <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 grid grid-cols-1 lg:grid-cols-2 gap-5">
                <div className="space-y-1.5">
                  <label className="block font-bold text-slate-800">
                    1. Văn bản gốc trích xuất từ báo cáo (đối chiếu &amp; sửa lỗi chính tả nếu cần):
                  </label>
                  <textarea
                    rows={20}
                    value={revRawText}
                    onChange={(e) => setRevRawText(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-300 rounded-lg p-3 font-mono text-[11px] leading-relaxed"
                  />
                </div>

                <div className="space-y-3">
                  <div className="font-bold text-slate-900">
                    2. Bản Tóm Tắt Cấu Trúc 5 Mục (Tách bạch Thử sai ≠ Giải pháp chốt):
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Bài toán &amp; Mục tiêu cải tiến:
                    </label>
                    <input
                      value={revGoal}
                      onChange={(e) => setRevGoal(e.target.value)}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Phạm vi áp dụng (Mã SP / Mác thép / Công đoạn):
                    </label>
                    <input
                      value={revScopeText}
                      onChange={(e) => setRevScopeText(e.target.value)}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-rose-800 mb-1">
                      Các phương án ĐÃ THỬ NHƯNG THẤT BẠI (kèm thông số gây hỏng):
                    </label>
                    <textarea
                      rows={3}
                      value={revFailedTrials}
                      onChange={(e) => setRevFailedTrials(e.target.value)}
                      className="w-full bg-rose-50/40 border border-rose-300 rounded-lg p-2.5"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-emerald-800 mb-1">
                      Phương án THÀNH CÔNG ĐÃ NGHIỆM THU (bộ thông số chốt):
                    </label>
                    <textarea
                      rows={3}
                      value={revSolution}
                      onChange={(e) => setRevSolution(e.target.value)}
                      className="w-full bg-emerald-50/40 border border-emerald-300 rounded-lg p-2.5"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Điều kiện biên &amp; Lưu ý khi áp dụng:
                    </label>
                    <input
                      value={revBoundary}
                      onChange={(e) => setRevBoundary(e.target.value)}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5"
                    />
                  </div>

                  <div className="bg-amber-50/80 border border-amber-300 rounded-lg p-3 space-y-2">
                    <label className="flex items-start gap-2 cursor-pointer font-semibold text-rose-900">
                      <input
                        type="checkbox"
                        checked={confirmFailedCheck}
                        onChange={(e) => setConfirmFailedCheck(e.target.checked)}
                        className="mt-0.5"
                      />
                      <span>
                        Tôi đã đối chiếu bản gốc và xác nhận mục &ldquo;Phương án thử sai&rdquo; không bị nhầm thành giải pháp đúng.
                      </span>
                    </label>
                    <label className="flex items-start gap-2 cursor-pointer font-semibold text-emerald-900">
                      <input
                        type="checkbox"
                        checked={confirmSolutionCheck}
                        onChange={(e) => setConfirmSolutionCheck(e.target.checked)}
                        className="mt-0.5"
                      />
                      <span>
                        Tôi đã đối chiếu bản gốc và xác nhận bộ thông số &ldquo;Phương án chốt thành công&rdquo; là chính xác.
                      </span>
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => setReviewEntry(null)}
                      className="px-3.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-700"
                    >
                      Hủy
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSaveRndReview(false)}
                      className="px-3.5 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 font-semibold text-indigo-800"
                    >
                      Lưu nháp (Giữ chờ duyệt)
                    </button>
                    <button
                      type="button"
                      disabled={!confirmFailedCheck || !confirmSolutionCheck}
                      onClick={() => handleSaveRndReview(true)}
                      className="bg-[#4F46E5] hover:bg-[#4338CA] disabled:opacity-40 text-white font-semibold px-4 py-1.5 rounded-lg"
                    >
                      Xác nhận &amp; Duyệt sử dụng
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            /* MAIN VIEW: DASHBOARD 5 THẺ + FORM COLLAPSIBLE + FILTER/AI BAR + TABLE */
            <>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
                  <div className="text-[11px] font-bold text-slate-600 flex items-center gap-1">
                    <BookOpen className="w-3.5 h-3.5 text-[#4F46E5]" /> Tổng mục Tri thức
                  </div>
                  <div className="text-2xl font-extrabold text-slate-900 mt-1 tabular-nums">
                    {kbEntries.length}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    Phân cấp 5 bậc ưu tiên nguồn
                  </div>
                </div>

                <div className="bg-blue-50/70 rounded-xl border border-blue-200 p-4 shadow-xs">
                  <div className="text-[11px] font-bold text-blue-900 flex items-center gap-1">
                    <FileCheck className="w-3.5 h-3.5" /> HDCN &amp; SOP (Bậc 1–2)
                  </div>
                  <div className="text-2xl font-extrabold text-blue-700 mt-1 tabular-nums">
                    {hdcnSopCount}
                  </div>
                  <div className="text-[11px] text-blue-800/80 mt-0.5">
                    Chuẩn công nghệ &amp; KSCL hiện hành
                  </div>
                </div>

                <div className="bg-indigo-50/70 rounded-xl border border-indigo-200 p-4 shadow-xs">
                  <div className="text-[11px] font-bold text-indigo-900 flex items-center gap-1">
                    <Sparkles className="w-3.5 h-3.5" /> R&amp;D &amp; Bài học (Bậc 3–4)
                  </div>
                  <div className="text-2xl font-extrabold text-indigo-700 mt-1 tabular-nums">
                    {rdLessonCount}
                  </div>
                  <div className="text-[11px] text-indigo-800/80 mt-0.5">
                    Kinh nghiệm thực chiến &amp; cải tiến
                  </div>
                </div>

                <div className="bg-amber-50/70 rounded-xl border border-amber-200 p-4 shadow-xs">
                  <div className="text-[11px] font-bold text-amber-900 flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5" /> Chờ rà soát / Duyệt R&amp;D
                  </div>
                  <div className="text-2xl font-extrabold text-amber-700 mt-1 tabular-nums">
                    {needsReviewCount}
                  </div>
                  <div className="text-[11px] text-amber-900/80 mt-0.5">
                    Cần đối chiếu trước khi tra cứu
                  </div>
                </div>

                <div className="bg-emerald-50/70 rounded-xl border border-emerald-200 p-4 shadow-xs col-span-2 sm:col-span-2 lg:col-span-1">
                  <div className="text-[11px] font-bold text-emerald-800 flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5" /> Sẵn sàng tra cứu AI
                  </div>
                  <div className="text-2xl font-extrabold text-emerald-700 mt-1 tabular-nums">
                    {readyKbCount}
                  </div>
                  <div className="text-[11px] text-emerald-800/80 mt-0.5">
                    Khóa bảo mật thư mục Hợp đồng
                  </div>
                </div>
              </div>

              {/* COLLAPSIBLE FORM 1: NẠP TÀI LIỆU ĐA ĐỊNH DẠNG */}
              {canManageKb && kbCreateMode === 'upload' && (
                <form
                  onSubmit={handleUploadDocument}
                  className="bg-white rounded-xl border-2 border-[#4F46E5] shadow-md p-3.5 sm:p-5 space-y-3.5"
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="font-bold text-sm text-slate-900 flex items-center gap-1.5">
                        <FileUp className="w-4 h-4 text-[#4F46E5]" />
                        Cổng Nạp Tài Liệu Đa Định Dạng (.pdf, .docx, .xlsx, .pptx, ảnh scan, ghi âm)
                      </h3>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Đọc toàn bộ trang PDF, bảng Word/Excel, slide PowerPoint, OCR ảnh/ghi âm qua Gemini Flash. Tự động từ chối tệp Hợp đồng / Báo giá.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setKbCreateMode(null)}
                      className="text-slate-400 hover:text-slate-700 p-1"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <input
                    type="file"
                    required
                    accept=".pdf,.docx,.xlsx,.xlsm,.pptx,.md,.txt,.csv,.json,.png,.jpg,.jpeg,.webp,.mp3,.m4a,.wav"
                    onChange={(e) => setUploadFile(e.target.files?.[0] || null)}
                    className="w-full border border-dashed border-slate-300 rounded-lg p-2.5 bg-slate-50"
                  />

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Loại nguồn tri thức *
                      </label>
                      <select
                        value={uploadSourceType}
                        onChange={(e) => setUploadSourceType(e.target.value)}
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
                      >
                        {SOURCE_TYPES.map((st) => (
                          <option key={st.value} value={st.value}>
                            {st.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Công đoạn áp dụng
                      </label>
                      <select
                        value={uploadScope}
                        onChange={(e) => setUploadScope(e.target.value)}
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
                      >
                        {PROCESS_SCOPES.map((sc) => (
                          <option key={sc.value} value={sc.value}>
                            {sc.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Sản phẩm áp dụng
                      </label>
                      <select
                        value={uploadProductId}
                        onChange={(e) => setUploadProductId(e.target.value)}
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
                      >
                        <option value="">-- Tài liệu dùng chung toàn xưởng --</option>
                        {products.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.code} — {p.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Tiêu đề hiển thị
                      </label>
                      <input
                        value={uploadTitle}
                        onChange={(e) => setUploadTitle(e.target.value)}
                        placeholder="Để trống = lấy tên file"
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5"
                      />
                    </div>

                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Mã hiệu tài liệu
                      </label>
                      <input
                        value={uploadDocCode}
                        onChange={(e) => setUploadDocCode(e.target.value)}
                        placeholder="VD: SOP-KSCL-02, RD-2026-05"
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 font-mono"
                      />
                    </div>

                    <div className="flex items-end pb-1.5">
                      <label className="flex items-center gap-2 cursor-pointer text-slate-700 font-medium">
                        <input
                          type="checkbox"
                          checked={uploadRestricted}
                          onChange={(e) => setUploadRestricted(e.target.checked)}
                        />
                        Tài liệu độc quyền hạn chế quyền xem (NCCN/BGĐ)
                      </label>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setKbCreateMode(null)}
                      className="min-h-[44px] md:min-h-0 px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 font-semibold hover:bg-slate-50"
                    >
                      Hủy
                    </button>
                    <button
                      type="submit"
                      disabled={uploading || !uploadFile}
                      className="min-h-[44px] md:min-h-0 bg-[#4F46E5] hover:bg-[#4338CA] disabled:opacity-50 text-white font-semibold px-4 py-1.5 rounded-lg"
                    >
                      {uploading ? 'Đang bóc tách & băm vector...' : 'Tải lên & Nạp Kho Tri Thức'}
                    </button>
                  </div>
                </form>
              )}

              {/* COLLAPSIBLE FORM 2: GHI NHẬN THẺ KINH NGHIỆM THỰC CHIẾN */}
              {canManageKb && kbCreateMode === 'lesson' && (
                <form
                  onSubmit={handleCreateLessonCard}
                  className="bg-white rounded-xl border-2 border-[#4F46E5] shadow-md p-5 space-y-3.5"
                >
                  <div className="flex items-center justify-between">
                    <h3 className="font-bold text-sm text-slate-900 flex items-center gap-1.5">
                      <Plus className="w-4 h-4 text-[#4F46E5]" />
                      Ghi Nhận Thẻ Kinh Nghiệm Thực Chiến (Lesson Card)
                    </h3>
                    <button
                      type="button"
                      onClick={() => setKbCreateMode(null)}
                      className="text-slate-400 hover:text-slate-700 p-1"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                    <div className="md:col-span-2">
                      <label className="block font-semibold text-slate-700 mb-1">
                        Tiêu đề bài học *
                      </label>
                      <input
                        required
                        value={lessonTitle}
                        onChange={(e) => setLessonTitle(e.target.value)}
                        placeholder="VD: Chống sập khuôn Ishizue ở 1597°C"
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Công đoạn</label>
                      <select
                        value={lessonScope}
                        onChange={(e) => setLessonScope(e.target.value)}
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
                      >
                        {PROCESS_SCOPES.map((s) => (
                          <option key={s.value} value={s.value}>
                            {s.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Mã sản phẩm</label>
                      <select
                        value={lessonProductId}
                        onChange={(e) => setLessonProductId(e.target.value)}
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
                      >
                        <option value="">Dùng chung toàn xưởng</option>
                        {products.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.code} — {p.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Triệu chứng &amp; hình thái vết lỗi quan sát tại xưởng *
                      </label>
                      <input
                        required
                        value={lessonSymptom}
                        onChange={(e) => setLessonSymptom(e.target.value)}
                        placeholder="Mô tả triệu chứng thực tế..."
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Nguyên nhân gốc / Cơ chế vật lý - luyện kim *
                      </label>
                      <input
                        required
                        value={lessonCause}
                        onChange={(e) => setLessonCause(e.target.value)}
                        placeholder="Cơ chế gây lỗi..."
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Biện pháp xử lý thành công *
                      </label>
                      <input
                        required
                        value={lessonFix}
                        onChange={(e) => setLessonFix(e.target.value)}
                        placeholder="Thông số / thao tác xử lý hiệu quả..."
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Cách đã thử nhưng KHÔNG hiệu quả (nếu có)
                      </label>
                      <input
                        value={lessonFailed}
                        onChange={(e) => setLessonFailed(e.target.value)}
                        placeholder="Ghi chú tránh lặp lại thử sai..."
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setKbCreateMode(null)}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 font-semibold hover:bg-slate-50"
                    >
                      Hủy
                    </button>
                    <button
                      type="submit"
                      className="bg-[#4F46E5] hover:bg-[#4338CA] text-white font-semibold px-4 py-1.5 rounded-lg"
                    >
                      Lưu Thẻ Bài Học
                    </button>
                  </div>
                </form>
              )}

              {/* KHUNG BỘ LỌC + TRA CỨU LAI (VECTOR + TỪ KHÓA) + TOOLBAR + BẢNG TRI THỨC */}
              <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-visible">
                <div className="p-4 border-b border-slate-200 space-y-3">
                  <div className="flex flex-wrap items-end justify-between gap-3">
                    <div className="flex flex-wrap items-end gap-2.5">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          Công đoạn
                        </label>
                        <select
                          value={filterScope}
                          onChange={(e) => setFilterScope(e.target.value)}
                          className="border border-slate-300 rounded-lg px-2.5 py-1.5 font-medium bg-white text-slate-900"
                        >
                          {PROCESS_SCOPES.map((s) => (
                            <option key={s.value} value={s.value}>
                              {s.label}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          Loại nguồn (Bậc 1–5)
                        </label>
                        <select
                          value={filterSource}
                          onChange={(e) => setFilterSource(e.target.value)}
                          className="border border-slate-300 rounded-lg px-2.5 py-1.5 font-medium bg-white text-slate-900"
                        >
                          <option value="ALL">Mọi loại nguồn</option>
                          <option value="HDCN_DOC">HDCN hiện hành (Bậc 1)</option>
                          <option value="SOP">Quy trình KSCL / SOP (Bậc 2)</option>
                          <option value="RD_EXPERIMENT">Báo cáo R&amp;D / Cải tiến (Bậc 3)</option>
                          <option value="LESSON_CARD">Thẻ bài học kinh nghiệm (Bậc 3–4)</option>
                          <option value="REFERENCE_BOOK">Sách &amp; Giáo trình đúc (Bậc 5)</option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          Trạng thái duyệt
                        </label>
                        <select
                          value={filterStatus}
                          onChange={(e) => setFilterStatus(e.target.value)}
                          className="border border-slate-300 rounded-lg px-2.5 py-1.5 font-medium bg-white text-slate-900"
                        >
                          <option value="ALL">Tất cả trạng thái</option>
                          <option value="READY">Sẵn sàng ({readyKbCount})</option>
                          <option value="NEEDS_REVIEW">Chờ duyệt ({needsReviewCount})</option>
                          <option value="OBSOLETE">Hết hiệu lực</option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          Mã sản phẩm
                        </label>
                        <select
                          value={askProductId}
                          onChange={(e) => setAskProductId(e.target.value)}
                          className="border border-slate-300 rounded-lg px-2.5 py-2 md:py-1.5 font-medium bg-white text-slate-900 w-full sm:w-auto sm:max-w-[180px]"
                        >
                          <option value="">Tất cả sản phẩm</option>
                          {products.map((p) => (
                            <option key={p.id} value={String(p.id)}>
                              {p.code} ({p.steel_grade})
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={refreshing}
                        onClick={() => loadAll().catch(console.error)}
                        className="min-h-[44px] md:min-h-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-700"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                        Làm mới
                      </button>

                      {canManageKb && (
                        <button
                          type="button"
                          disabled={refreshing}
                          onClick={handleSyncDrive}
                          className="min-h-[44px] md:min-h-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-700"
                        >
                          <RefreshCw className="w-3.5 h-3.5 text-[#4F46E5]" />
                          Đồng bộ Drive
                        </button>
                      )}

                      <div className="relative">
                        <button
                          type="button"
                          onClick={() => setShowKbColMenu((prev) => !prev)}
                          className="min-h-[44px] md:min-h-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-700"
                        >
                          <Columns3 className="w-3.5 h-3.5 text-[#4F46E5]" />
                          Trường dữ liệu
                        </button>
                        {showKbColMenu && (
                          <div className="absolute left-0 md:left-auto md:right-0 mt-1.5 w-44 md:w-48 bg-white rounded-xl border border-slate-200 shadow-xl p-2.5 z-30 space-y-1">
                            <div className="font-bold text-slate-800 px-1.5 pb-1 border-b border-slate-100">
                              Hiển thị cột
                            </div>
                            {KB_COL_DEFS.map((col) => (
                              <label
                                key={col.key}
                                className="flex items-center gap-2 px-1.5 py-1 rounded hover:bg-slate-50 cursor-pointer text-slate-700 font-medium"
                              >
                                <input
                                  type="checkbox"
                                  checked={visibleKbCols[col.key]}
                                  onChange={() =>
                                    setVisibleKbCols((prev) => ({
                                      ...prev,
                                      [col.key]: !prev[col.key],
                                    }))
                                  }
                                />
                                {col.label}
                              </label>
                            ))}
                          </div>
                        )}
                      </div>

                      {canManageKb && (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              setKbCreateMode((prev) => (prev === 'lesson' ? null : 'lesson'))
                            }
                            className="min-h-[44px] md:min-h-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#C7D2FE] bg-[#EEF2FF] hover:bg-indigo-100 text-[#4338CA] font-semibold transition"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            Ghi thẻ bài học
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setKbCreateMode((prev) => (prev === 'upload' ? null : 'upload'))
                            }
                            className="min-h-[44px] md:min-h-0 bg-[#4F46E5] hover:bg-[#4338CA] text-white font-semibold px-3.5 py-1.5 rounded-lg inline-flex items-center gap-1.5 shadow-2xs transition"
                          >
                            <FileUp className="w-3.5 h-3.5" />
                            Nạp tài liệu
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {/* DÒNG TÌM KIẾM LAI (VECTOR + TỪ KHÓA + ONTOLOGY) */}
                  <form
                    onSubmit={handleHybridSearch}
                    className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100"
                  >
                    <div className="relative flex-1 min-w-0 sm:min-w-[260px]">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-[15px] md:top-2" />
                      <input
                        value={searchQ}
                        onChange={(e) => setSearchQ(e.target.value)}
                        placeholder="Nhập từ khóa tra cứu tài liệu (VD: tụt áp đáy thùng, rỗ khí dưới da SCW480, cháy cát góc R)..."
                        className="w-full border border-slate-300 rounded-lg pl-8 pr-3 py-2 md:py-1.5 bg-slate-50/60 focus:bg-white"
                      />
                    </div>

                    <button
                      type="submit"
                      className="min-h-[44px] md:min-h-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-800"
                    >
                      <Search className="w-3.5 h-3.5 text-[#4F46E5]" />
                      Tìm lai (Vector)
                    </button>

                    {hasKbFilter && (
                      <button
                        type="button"
                        onClick={() => {
                          setFilterScope('ALL');
                          setFilterSource('ALL');
                          setFilterStatus('ALL');
                          setAskProductId('');
                          setSearchQ('');
                          setSearchHits(null);
                        }}
                        className="min-h-[44px] md:min-h-0 font-semibold text-[#4F46E5] hover:underline px-2"
                      >
                        Xóa lọc
                      </button>
                    )}
                  </form>
                </div>

                {/* BẢNG DANH SÁCH TRI THỨC CHUẨN ENTERPRISE */}
                {isMobile ? (
                  <div className="p-3 space-y-3">
                    {displayedKb.length === 0 ? (
                      <div className="py-10 text-center text-slate-400">
                        Không có mục tri thức nào khớp bộ lọc hiện tại.
                      </div>
                    ) : (
                      displayedKb.map((item) => {
                        const linkedProd = item.product_id
                          ? productById.get(item.product_id)
                          : null;
                        const prodCode = item.product_code || linkedProd?.code;
                        return (
                          <div
                            key={item.id}
                            className="rounded-xl border border-slate-200 p-3.5 bg-white space-y-2.5 text-xs shadow-2xs"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-mono font-bold text-[#4F46E5]">
                                {item.doc_code || `#${item.id}`}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                                  item.sync_status === 'OBSOLETE'
                                    ? 'bg-rose-100 text-rose-800'
                                    : item.sync_status === 'NEEDS_REVIEW'
                                      ? 'bg-amber-100 text-amber-900'
                                      : 'bg-emerald-100 text-emerald-800'
                                }`}
                              >
                                {formatKbSyncStatus(item.sync_status)}
                              </span>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-semibold text-[11px]">
                                {item.authority_rank_label || formatKbSourceType(item.source_type)}
                              </span>
                              {item.is_restricted && (
                                <span className="px-1.5 py-0.5 rounded bg-purple-50 text-purple-800 font-semibold text-[10px]">
                                  Nội bộ
                                </span>
                              )}
                              <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-800 font-medium text-[11px]">
                                {formatProcessScope(item.process_scope)}
                              </span>
                              <span className="font-mono font-semibold text-slate-700 text-[11px]">
                                {prodCode || 'Dùng chung'}
                              </span>
                            </div>

                            <button
                              type="button"
                              onClick={() => setViewingEntry(item)}
                              className="vico-hit font-bold text-sm text-slate-900 hover:text-[#4F46E5] text-left whitespace-normal break-words leading-snug block w-full"
                            >
                              {item.title}
                              {item.page_label && (
                                <span className="ml-1.5 px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] align-middle">
                                  {item.page_label}
                                </span>
                              )}
                              {item.score != null && (
                                <span className="ml-1.5 font-mono text-[11px] font-semibold text-emerald-700">
                                  ({item.score.toFixed(2)})
                                </span>
                              )}
                            </button>

                            <div className="text-slate-600 whitespace-normal break-words leading-snug bg-slate-50 border border-slate-200 rounded-lg p-2.5">
                              {item.raw_text}
                            </div>

                            {item.embedding_model && (
                              <div className="font-mono text-[11px] text-slate-500 whitespace-normal break-words leading-snug">
                                Vector: {item.embedding_model}
                              </div>
                            )}

                            <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100">
                              <button
                                type="button"
                                onClick={() => setViewingEntry(item)}
                                className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-1 font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 px-3 py-1.5 rounded-lg transition"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                Xem
                              </button>
                              {canManageKb && (
                                <>
                                  {item.source_type === 'RD_EXPERIMENT' ? (
                                    <button
                                      type="button"
                                      onClick={() => openRndSideBySideReview(item)}
                                      className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-1 font-semibold text-amber-900 bg-amber-100 hover:bg-amber-200 px-3 py-1.5 rounded-lg transition"
                                    >
                                      <Pencil className="w-3.5 h-3.5" />
                                      Duyệt R&amp;D
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingEntry(item);
                                        setEditRawText(item.raw_text);
                                      }}
                                      className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-1 font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 px-3 py-1.5 rounded-lg transition"
                                    >
                                      <Pencil className="w-3.5 h-3.5" />
                                      Sửa
                                    </button>
                                  )}
                                  {item.sync_status !== 'OBSOLETE' && (
                                    <button
                                      type="button"
                                      onClick={() => handleMarkObsolete(item.id)}
                                      className="min-h-[44px] font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 px-3 py-1.5 rounded-lg transition"
                                    >
                                      Ngừng HL
                                    </button>
                                  )}
                                </>
                              )}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="bg-slate-100/90 text-slate-700 border-b border-slate-200 text-left">
                        <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">Mã TL</th>
                        <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">Bậc nguồn</th>
                        <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">
                          Tiêu đề tri thức
                        </th>
                        <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">Trích đoạn</th>
                        {visibleKbCols.scope && (
                          <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">
                            Công đoạn
                          </th>
                        )}
                        {visibleKbCols.product && (
                          <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">
                            Sản phẩm
                          </th>
                        )}
                        {visibleKbCols.vector && (
                          <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">Vector</th>
                        )}
                        {visibleKbCols.status && (
                          <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">
                            Trạng thái
                          </th>
                        )}
                        <th className="py-2.5 px-3.5 font-semibold text-right whitespace-nowrap sticky right-0 z-20 bg-slate-100 dark:bg-[#1E2430] border-l border-slate-200/80 shadow-[-4px_0_8px_-4px_rgba(15,23,42,0.08)]">
                          Thao tác
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {displayedKb.length === 0 ? (
                        <tr>
                          <td colSpan={9} className="py-10 text-center text-slate-400">
                            Không có mục tri thức nào khớp bộ lọc hiện tại.
                          </td>
                        </tr>
                      ) : (
                        displayedKb.map((item) => {
                          const linkedProd = item.product_id
                            ? productById.get(item.product_id)
                            : null;
                          const prodCode = item.product_code || linkedProd?.code;
                          return (
                            <tr
                              key={item.id}
                              className="hover:bg-slate-50/80 transition-colors"
                            >
                              <td className="py-2.5 px-3.5 font-mono font-bold text-[#4F46E5] whitespace-nowrap">
                                {item.doc_code || `#${item.id}`}
                              </td>

                              <td className="py-2.5 px-3.5 whitespace-nowrap">
                                <span className="inline-flex items-center gap-1">
                                  <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-semibold text-[11px]">
                                    {item.authority_rank_label || formatKbSourceType(item.source_type)}
                                  </span>
                                  {item.is_restricted && (
                                    <span className="px-1.5 py-0.5 rounded bg-purple-50 text-purple-800 font-semibold text-[10px]">
                                      Nội bộ
                                    </span>
                                  )}
                                </span>
                              </td>

                              <td
                                className="py-2.5 px-3.5 min-w-[200px] whitespace-normal break-words leading-snug"
                                title={item.title}
                              >
                                <div className="inline-flex flex-wrap items-center gap-1.5 max-w-full">
                                  <button
                                    type="button"
                                    onClick={() => setViewingEntry(item)}
                                    className="vico-hit font-bold text-slate-900 hover:text-[#4F46E5] text-left whitespace-normal break-words leading-snug"
                                  >
                                    {item.title}
                                  </button>
                                  {item.page_label && (
                                    <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] shrink-0">
                                      {item.page_label}
                                    </span>
                                  )}
                                  {item.score != null && (
                                    <span className="font-mono text-[11px] font-semibold text-emerald-700 shrink-0">
                                      ({item.score.toFixed(2)})
                                    </span>
                                  )}
                                </div>
                              </td>

                              <td
                                className="py-2.5 px-3.5 text-slate-500 min-w-[200px] max-w-[360px] whitespace-normal break-words leading-snug"
                                title={item.raw_text}
                              >
                                {item.raw_text}
                              </td>

                              {visibleKbCols.scope && (
                                <td className="py-2.5 px-3.5 whitespace-nowrap">
                                  <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-800 font-medium text-[11px]">
                                    {formatProcessScope(item.process_scope)}
                                  </span>
                                </td>
                              )}

                              {visibleKbCols.product && (
                                <td className="py-2.5 px-3.5 whitespace-normal break-words leading-snug font-mono font-semibold text-slate-700">
                                  {prodCode || 'Dùng chung'}
                                </td>
                              )}

                              {visibleKbCols.vector && (
                                <td className="py-2.5 px-3.5 whitespace-normal break-words leading-snug font-mono text-[11px] text-slate-500">
                                  {item.embedding_model || '—'}
                                </td>
                              )}

                              {visibleKbCols.status && (
                                <td className="py-2.5 px-3.5 whitespace-nowrap">
                                  <span
                                    className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                                      item.sync_status === 'OBSOLETE'
                                        ? 'bg-rose-100 text-rose-800'
                                        : item.sync_status === 'NEEDS_REVIEW'
                                          ? 'bg-amber-100 text-amber-900'
                                          : 'bg-emerald-100 text-emerald-800'
                                    }`}
                                  >
                                    {formatKbSyncStatus(item.sync_status)}
                                  </span>
                                </td>
                              )}

                              <td className="py-2.5 px-3.5 text-right whitespace-nowrap sticky right-0 z-10 bg-white dark:bg-[#161B26] border-l border-slate-200/80 shadow-[-4px_0_8px_-4px_rgba(15,23,42,0.08)]">
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setViewingEntry(item)}
                                    className="inline-flex items-center gap-1 font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 px-2 py-1 rounded-md transition"
                                  >
                                    <Eye className="w-3 h-3" />
                                    Xem
                                  </button>

                                  {canManageKb && (
                                    <>
                                      {item.source_type === 'RD_EXPERIMENT' ? (
                                        <button
                                          type="button"
                                          onClick={() => openRndSideBySideReview(item)}
                                          className="inline-flex items-center gap-1 font-semibold text-amber-900 bg-amber-100 hover:bg-amber-200 px-2.5 py-1 rounded-md transition"
                                        >
                                          <Pencil className="w-3 h-3" />
                                          Duyệt R&amp;D
                                        </button>
                                      ) : (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setEditingEntry(item);
                                            setEditRawText(item.raw_text);
                                          }}
                                          className="inline-flex items-center gap-1 font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 px-2.5 py-1 rounded-md transition"
                                        >
                                          <Pencil className="w-3 h-3" />
                                          Sửa
                                        </button>
                                      )}

                                      {item.sync_status !== 'OBSOLETE' && (
                                        <button
                                          type="button"
                                          onClick={() => handleMarkObsolete(item.id)}
                                          className="font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 px-2 py-1 rounded-md transition"
                                        >
                                          Ngừng HL
                                        </button>
                                      )}
                                    </>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
                )}
              </div>
            </>
          )}

          {/* MODAL XEM CHI TIẾT MỤC TRI THỨC */}
          {viewingEntry && (
            <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-3 sm:p-4">
              <div className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-3xl max-h-[92dvh] flex flex-col overflow-hidden text-xs">
                <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex items-start justify-between gap-2 bg-slate-50 shrink-0">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                      <span className="font-semibold text-[#4F46E5]">
                        {formatKbSourceType(viewingEntry.source_type)}
                      </span>
                      <span>·</span>
                      <span>{formatProcessScope(viewingEntry.process_scope)}</span>
                      <span>·</span>
                      <span>{formatKbSyncStatus(viewingEntry.sync_status)}</span>
                    </div>
                    <h4 className="font-bold text-slate-900 text-sm mt-0.5 whitespace-normal break-words leading-snug">
                      {viewingEntry.title}
                    </h4>
                  </div>
                  <button
                    type="button"
                    onClick={() => setViewingEntry(null)}
                    title="Đóng"
                    aria-label="Đóng hộp thoại"
                    className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 sm:h-8 sm:w-8 text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 rounded-lg inline-flex items-center justify-center shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div className="p-4 sm:p-5 overflow-y-auto flex-1">
                  <pre className="whitespace-pre-wrap break-words font-sans text-slate-800 leading-relaxed bg-slate-50 border border-slate-200 rounded-lg p-3.5 sm:p-4">
                    {viewingEntry.raw_text}
                  </pre>
                </div>
                <div className="px-4 sm:px-5 py-3 border-t border-slate-200 flex flex-wrap items-center justify-end gap-2 bg-slate-50 shrink-0">
                  {canManageKb && (
                    <button
                      type="button"
                      onClick={() => {
                        const target = viewingEntry;
                        setViewingEntry(null);
                        if (target.source_type === 'RD_EXPERIMENT') {
                          openRndSideBySideReview(target);
                        } else {
                          setEditingEntry(target);
                          setEditRawText(target.raw_text);
                        }
                      }}
                      className="min-h-[44px] md:min-h-0 px-3.5 py-1.5 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white font-semibold"
                    >
                      Chỉnh sửa / Duyệt
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setViewingEntry(null)}
                    className="min-h-[44px] md:min-h-0 px-3.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-700"
                  >
                    Đóng
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* MODAL SỬA NHANH NỘI DUNG OCR CHO TÀI LIỆU THƯỜNG */}
          {editingEntry && (
            <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-3 sm:p-4">
              <div className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-2xl max-h-[92dvh] flex flex-col overflow-hidden text-xs">
                <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex items-start justify-between gap-2 bg-slate-50 shrink-0">
                  <h4 className="font-bold text-slate-900 text-sm whitespace-normal break-words leading-snug">
                    Sửa nội dung trích xuất: {editingEntry.title}
                  </h4>
                  <button
                    type="button"
                    onClick={() => setEditingEntry(null)}
                    title="Đóng"
                    aria-label="Đóng hộp thoại"
                    className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 sm:h-8 sm:w-8 text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 rounded-lg inline-flex items-center justify-center shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div className="p-4 sm:p-5 space-y-3 overflow-y-auto">
                  <textarea
                    rows={12}
                    value={editRawText}
                    onChange={(e) => setEditRawText(e.target.value)}
                    className="w-full bg-white border border-slate-300 rounded-lg p-3 font-mono text-xs leading-relaxed"
                  />
                  <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => setEditingEntry(null)}
                      className="min-h-[44px] md:min-h-0 px-3.5 py-1.5 rounded-lg border border-slate-300 text-slate-700 font-semibold hover:bg-slate-50"
                    >
                      Hủy
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveOcrEdit}
                      className="min-h-[44px] md:min-h-0 px-4 py-1.5 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white font-semibold"
                    >
                      Lưu &amp; Duyệt sử dụng
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* =====================================================================
          TAB 2: HỒ SƠ NỀN NHÀ MÁY (TẦNG 1) & TỪ ĐIỂN ONTOLOGY NGÀNH ĐÚC
         ===================================================================== */}
      {subTab === 'ontology' && (
        <div className="space-y-4 text-xs">
          {ontologySubView === 'plant_profile' ? (
            /* SUB-PAGE: TẦNG 1 HỒ SƠ NỀN NĂNG LỰC THIẾT BỊ & KSCL NHÀ MÁY VICO */
            <div className="space-y-4">
              <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setOntologySubView('rules')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-700"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    Quay lại Từ điển Ontology
                  </button>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded bg-indigo-100 text-[#4338CA] font-bold text-[10px]">
                        TẦNG 1 — NGỮ CẢNH NỀN LUÔN ĐÍNH KÈM TỰ ĐỘNG
                      </span>
                      {plantProfile?.updated_by && (
                        <span className="text-[11px] text-slate-500">
                          Cập nhật bởi: {plantProfile.updated_by}
                        </span>
                      )}
                    </div>
                    <h2 className="text-sm font-bold text-slate-900 mt-0.5">
                      Hồ Sơ Nền Năng Lực Thiết Bị &amp; KSCL Nhà Máy VICO
                    </h2>
                  </div>
                </div>
              </div>

              <form
                onSubmit={handleSavePlantProfile}
                className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-4"
              >
                <p className="text-slate-500">
                  Tự động đính kèm vào mọi phiên tư vấn Web App và <code>qms_dossier.py</code> để AI không bao giờ khuyến nghị vượt giới hạn máy móc thực tế của VICO.
                </p>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label className="font-bold text-slate-800 block">
                      1. Quy mô sản xuất, Dòng sản phẩm &amp; Độ trễ 5 ngày:
                    </label>
                    <textarea
                      rows={8}
                      readOnly={!canManageKb}
                      value={profScale}
                      onChange={(e) => setProfScale(e.target.value)}
                      className="w-full border border-slate-300 rounded-lg p-3 font-mono text-[11px] leading-relaxed bg-slate-50/50 focus:bg-white"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="font-bold text-slate-800 block">
                      2. Giới hạn Vật lý Thiết bị (Lò nấu, Bơm chân không, Lò nhiệt luyện):
                    </label>
                    <textarea
                      rows={8}
                      readOnly={!canManageKb}
                      value={profEquip}
                      onChange={(e) => setProfEquip(e.target.value)}
                      className="w-full border border-slate-300 rounded-lg p-3 font-mono text-[11px] leading-relaxed bg-slate-50/50 focus:bg-white"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="font-bold text-slate-800 block">
                      3. Thiết bị Đo lường KCS &amp; Phòng Thí nghiệm hiện có:
                    </label>
                    <textarea
                      rows={7}
                      readOnly={!canManageKb}
                      value={profQcInst}
                      onChange={(e) => setProfQcInst(e.target.value)}
                      className="w-full border border-slate-300 rounded-lg p-3 font-mono text-[11px] leading-relaxed bg-slate-50/50 focus:bg-white"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="font-bold text-slate-800 block">
                      4. Các chốt KSCL &amp; Quy định Cấm/Cho phép Hàn sửa:
                    </label>
                    <textarea
                      rows={7}
                      readOnly={!canManageKb}
                      value={profQcGates}
                      onChange={(e) => setProfQcGates(e.target.value)}
                      className="w-full border border-slate-300 rounded-lg p-3 font-mono text-[11px] leading-relaxed bg-slate-50/50 focus:bg-white"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setOntologySubView('rules')}
                    className="px-3.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-700"
                  >
                    Đóng
                  </button>
                  {canManageKb && (
                    <button
                      type="submit"
                      className="bg-[#4F46E5] hover:bg-[#4338CA] text-white font-semibold px-4 py-1.5 rounded-lg"
                    >
                      Lưu Hồ Sơ Nền Nhà Máy (Tầng 1)
                    </button>
                  )}
                </div>
              </form>
            </div>
          ) : (
            /* MAIN VIEW: 5 THẺ DASHBOARD + FORM COLLAPSIBLE + BỘ LỌC + BẢNG ONTOLOGY */
            <>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
                  <div className="text-[11px] font-bold text-slate-600 flex items-center gap-1">
                    <Layers className="w-3.5 h-3.5 text-[#4F46E5]" /> Tổng luật Ontology
                  </div>
                  <div className="text-2xl font-extrabold text-slate-900 mt-1 tabular-nums">
                    {ontologyRules.length}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    Ma trận khuyết tật ↔ thông số đúc
                  </div>
                </div>

                <div className="bg-amber-50/70 rounded-xl border border-amber-200 p-4 shadow-xs">
                  <div className="text-[11px] font-bold text-amber-900 flex items-center gap-1">
                    <BookOpen className="w-3.5 h-3.5" /> Từ lóng / Đồng nghĩa xưởng
                  </div>
                  <div className="text-2xl font-extrabold text-amber-700 mt-1 tabular-nums">
                    {totalSynonymsCount}
                  </div>
                  <div className="text-[11px] text-amber-900/80 mt-0.5">
                    Tự dịch tiếng lóng sang chuẩn kỹ thuật
                  </div>
                </div>

                <div className="bg-blue-50/70 rounded-xl border border-blue-200 p-4 shadow-xs">
                  <div className="text-[11px] font-bold text-blue-900 flex items-center gap-1">
                    <SlidersHorizontal className="w-3.5 h-3.5" /> Thông số liên đới
                  </div>
                  <div className="text-2xl font-extrabold text-blue-700 mt-1 tabular-nums">
                    {uniqueOntologyParamsCount}
                  </div>
                  <div className="text-[11px] text-blue-800/80 mt-0.5">
                    Gợi ý kiểm tra chéo thông số vận hành
                  </div>
                </div>

                <div className="bg-indigo-50/70 rounded-xl border border-indigo-200 p-4 shadow-xs">
                  <div className="text-[11px] font-bold text-indigo-900 flex items-center gap-1">
                    <Building2 className="w-3.5 h-3.5" /> Công đoạn bao phủ
                  </div>
                  <div className="text-2xl font-extrabold text-indigo-700 mt-1 tabular-nums">
                    {ontologyScopesCount}
                  </div>
                  <div className="text-[11px] text-indigo-800/80 mt-0.5">
                    Trên {ontClassOptions.length} nhóm bản chất luyện kim
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setOntologySubView('plant_profile')}
                  className="text-left bg-emerald-50/70 hover:bg-emerald-100/70 rounded-xl border border-emerald-200 p-4 shadow-xs col-span-2 lg:col-span-1 transition"
                >
                  <div className="text-[11px] font-bold text-emerald-800 flex items-center gap-1">
                    <ShieldCheck className="w-3.5 h-3.5" /> Hồ sơ Nền Nhà máy (Tầng 1)
                  </div>
                  <div className="text-2xl font-extrabold text-emerald-700 mt-1 tabular-nums">
                    4 phân mục
                  </div>
                  <div className="text-[11px] text-emerald-800/80 mt-0.5 whitespace-normal break-words leading-snug">
                    Nhấn để mở &amp; cập nhật năng lực thiết bị →
                  </div>
                </button>
              </div>

              {canManageKb && showCreateOntForm && (
                <form
                  onSubmit={handleCreateOntologyRule}
                  className="bg-white rounded-xl border-2 border-[#4F46E5] shadow-md p-5 space-y-3.5"
                >
                  <div className="flex items-center justify-between">
                    <h3 className="font-bold text-sm text-slate-900 flex items-center gap-1.5">
                      <Plus className="w-4 h-4 text-[#4F46E5]" />
                      Thêm / Cập nhật Luật Từ Điển &amp; Quan hệ Nhân quả Ngành Đúc
                    </h3>
                    <button
                      type="button"
                      onClick={() => setShowCreateOntForm(false)}
                      className="text-slate-400 hover:text-slate-700 p-1"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Mã chuẩn (Concept Code) *
                      </label>
                      <input
                        required
                        value={ontCode}
                        onChange={(e) => setOntCode(e.target.value)}
                        placeholder="VD: LFC_CARBON_DEFECT"
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Tên kỹ thuật chuẩn *
                      </label>
                      <input
                        required
                        value={ontName}
                        onChange={(e) => setOntName(e.target.value)}
                        placeholder="Tên kỹ thuật chuẩn..."
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Nhóm bản chất luyện kim
                      </label>
                      <input
                        value={ontClass}
                        onChange={(e) => setOntClass(e.target.value)}
                        placeholder="VD: LUSTROUS_CARBON"
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Công đoạn</label>
                      <select
                        value={ontScope}
                        onChange={(e) => setOntScope(e.target.value)}
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
                      >
                        {PROCESS_SCOPES.map((s) => (
                          <option key={s.value} value={s.value}>
                            {s.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Các từ lóng xưởng cách nhau dấu phẩy *
                      </label>
                      <input
                        required
                        value={ontSynonyms}
                        onChange={(e) => setOntSynonyms(e.target.value)}
                        placeholder="VD: nhăn da voi, muội đen xốp"
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Thông số cần kiểm tra cách dấu phẩy *
                      </label>
                      <input
                        required
                        value={ontParams}
                        onChange={(e) => setOntParams(e.target.value)}
                        placeholder="VD: foam_density_kgm3, pour_temp_c"
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 font-mono"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Hướng dẫn kiểm tra thực địa nhanh tại xưởng
                    </label>
                    <input
                      value={ontChecks}
                      onChange={(e) => setOntChecks(e.target.value)}
                      placeholder="Gợi ý bước kiểm tra nhanh trên dây chuyền..."
                      className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5"
                    />
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setShowCreateOntForm(false)}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 font-semibold hover:bg-slate-50"
                    >
                      Hủy
                    </button>
                    <button
                      type="submit"
                      className="bg-[#4F46E5] hover:bg-[#4338CA] text-white font-semibold px-4 py-1.5 rounded-lg"
                    >
                      Lưu vào Ma Trận Ontology
                    </button>
                  </div>
                </form>
              )}

              {/* BỘ LỌC + TOOLBAR + BẢNG TỪ ĐIỂN ONTOLOGY */}
              <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
                <div className="p-4 border-b border-slate-200 flex flex-wrap items-end justify-between gap-3">
                  <div className="flex flex-wrap items-end gap-2.5">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Công đoạn
                      </label>
                      <select
                        value={ontFilterScope}
                        onChange={(e) => setOntFilterScope(e.target.value)}
                        className="border border-slate-300 rounded-lg px-2.5 py-1.5 font-medium bg-white text-slate-900"
                      >
                        {PROCESS_SCOPES.map((s) => (
                          <option key={s.value} value={s.value}>
                            {s.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Nhóm bản chất luyện kim
                      </label>
                      <select
                        value={ontFilterClass}
                        onChange={(e) => setOntFilterClass(e.target.value)}
                        className="border border-slate-300 rounded-lg px-2.5 py-1.5 font-medium bg-white text-slate-900"
                      >
                        <option value="">Tất cả nhóm bản chất</option>
                        {ontClassOptions.map((cls) => (
                          <option key={cls} value={cls}>
                            {cls}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="w-full sm:w-auto">
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Tìm kiếm nhanh
                      </label>
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-[15px] md:top-2" />
                        <input
                          value={ontSearch}
                          onChange={(e) => setOntSearch(e.target.value)}
                          placeholder="Mã chuẩn, từ lóng xưởng, thông số..."
                          className="border border-slate-300 rounded-lg pl-8 pr-2.5 py-2 md:py-1.5 bg-white w-full sm:w-60"
                        />
                      </div>
                    </div>

                    {(ontFilterScope !== 'ALL' ||
                      Boolean(ontFilterClass) ||
                      Boolean(ontSearch.trim())) && (
                      <button
                        type="button"
                        onClick={() => {
                          setOntFilterScope('ALL');
                          setOntFilterClass('');
                          setOntSearch('');
                        }}
                        className="min-h-[44px] md:min-h-0 font-semibold text-[#4F46E5] hover:underline py-1.5 px-1"
                      >
                        Xóa lọc
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={refreshing}
                      onClick={() => loadAll().catch(console.error)}
                      className="min-h-[44px] md:min-h-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-700"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                      Làm mới
                    </button>

                    <button
                      type="button"
                      onClick={() => setOntologySubView('plant_profile')}
                      className="min-h-[44px] md:min-h-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#C7D2FE] bg-[#EEF2FF] hover:bg-indigo-100 text-[#4338CA] font-semibold transition"
                    >
                      <Building2 className="w-3.5 h-3.5" />
                      Hồ sơ Nền Nhà máy (Tầng 1)
                    </button>

                    {canManageKb && (
                      <button
                        type="button"
                        onClick={() => setShowCreateOntForm((prev) => !prev)}
                        className="min-h-[44px] md:min-h-0 bg-[#4F46E5] hover:bg-[#4338CA] text-white font-semibold px-3.5 py-1.5 rounded-lg inline-flex items-center gap-1.5 shadow-2xs transition"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Thêm luật Ontology
                      </button>
                    )}
                  </div>
                </div>

                {isMobile ? (
                  <div className="p-3 space-y-3">
                    {filteredOntologyRules.length === 0 ? (
                      <div className="py-10 text-center text-slate-400">
                        Không có luật Ontology nào khớp bộ lọc.
                      </div>
                    ) : (
                      filteredOntologyRules.map((r) => {
                        const synStr = r.shop_synonyms_json.join(', ');
                        const paramStr = r.linked_process_params_json.join(', ');
                        return (
                          <div
                            key={r.id}
                            className="rounded-xl border border-slate-200 p-3.5 bg-white space-y-2 text-xs shadow-2xs"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-mono font-bold text-[#4F46E5]">
                                {r.concept_code}
                              </span>
                              <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-800 font-medium text-[11px]">
                                {formatProcessScope(r.process_scope)}
                              </span>
                            </div>
                            <div className="font-bold text-sm text-slate-900 whitespace-normal break-words leading-snug">
                              {r.canonical_name}
                            </div>
                            <div className="font-mono text-[11px] text-slate-600 whitespace-normal break-words leading-snug">
                              Nhóm bản chất: {r.metallurgical_class}
                            </div>
                            <div className="text-amber-900 font-medium whitespace-normal break-words leading-snug">
                              <span className="text-slate-500 font-normal">Từ lóng xưởng: </span>
                              {synStr || '—'}
                            </div>
                            <div className="font-mono text-[11px] text-indigo-800 whitespace-normal break-words leading-snug">
                              <span className="font-sans text-slate-500">Thông số liên đới: </span>
                              {paramStr || '—'}
                            </div>
                            <div className="text-slate-600 whitespace-normal break-words leading-snug bg-slate-50 border border-slate-200 rounded-lg p-2.5">
                              <span className="font-semibold text-slate-500">Kiểm tra thực địa: </span>
                              {r.recommended_checks_markdown || '—'}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="bg-slate-100/90 text-slate-700 border-b border-slate-200 text-left">
                        <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">
                          Mã thuật ngữ
                        </th>
                        <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">Tên chuẩn</th>
                        <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">Công đoạn</th>
                        <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">
                          Nhóm bản chất
                        </th>
                        <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">
                          Từ lóng xưởng / Đồng nghĩa
                        </th>
                        <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">
                          Thông số vận hành liên đới
                        </th>
                        <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">
                          Hướng dẫn kiểm tra thực địa
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredOntologyRules.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="py-10 text-center text-slate-400">
                            Không có luật Ontology nào khớp bộ lọc.
                          </td>
                        </tr>
                      ) : (
                        filteredOntologyRules.map((r) => {
                          const synStr = r.shop_synonyms_json.join(', ');
                          const paramStr = r.linked_process_params_json.join(', ');
                          return (
                            <tr key={r.id} className="hover:bg-slate-50/80 transition-colors">
                              <td className="py-2.5 px-3.5 font-mono font-bold text-[#4F46E5] whitespace-nowrap">
                                {r.concept_code}
                              </td>
                              <td
                                className="py-2.5 px-3.5 font-semibold text-slate-900 min-w-[160px] whitespace-normal break-words leading-snug"
                                title={r.canonical_name}
                              >
                                {r.canonical_name}
                              </td>
                              <td className="py-2.5 px-3.5 whitespace-nowrap">
                                <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-800 font-medium text-[11px]">
                                  {formatProcessScope(r.process_scope)}
                                </span>
                              </td>
                              <td className="py-2.5 px-3.5 font-mono text-[11px] text-slate-700 whitespace-normal break-words leading-snug">
                                {r.metallurgical_class}
                              </td>
                              <td
                                className="py-2.5 px-3.5 text-amber-900 font-medium min-w-[160px] whitespace-normal break-words leading-snug"
                                title={synStr || undefined}
                              >
                                {synStr || '—'}
                              </td>
                              <td
                                className="py-2.5 px-3.5 font-mono text-[11px] text-indigo-800 min-w-[160px] whitespace-normal break-words leading-snug"
                                title={paramStr || undefined}
                              >
                                {paramStr || '—'}
                              </td>
                              <td
                                className="py-2.5 px-3.5 text-slate-600 min-w-[200px] whitespace-normal break-words leading-snug"
                                title={r.recommended_checks_markdown || undefined}
                              >
                                {r.recommended_checks_markdown || '—'}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* =====================================================================
          TAB 3: NGÂN SÁCH AI (<= 300 USD/THÁNG), ĐỒNG BỘ VECTOR & GOLDEN TEST SET
         ===================================================================== */}
      {subTab === 'governance' && aiConfig && (
        <div className="space-y-4 text-xs">
          {/* DẢI 5 THẺ DASHBOARD NGÂN SÁCH AI & KIỂM CHUẨN */}
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3">
            <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
              <div className="text-[11px] font-bold text-slate-600 flex items-center gap-1">
                <Wallet className="w-3.5 h-3.5 text-[#4F46E5]" /> Chi phí kỳ {aiConfig.current_billing_month}
              </div>
              <div className="text-2xl font-extrabold text-slate-900 mt-1 tabular-nums">
                {aiConfig.monthly_cost_usd.toFixed(4)}{' '}
                <span className="text-xs font-semibold text-slate-500">
                  / {aiConfig.monthly_budget_limit_usd.toFixed(0)} USD
                </span>
              </div>
              <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden mt-2">
                <div
                  className={`h-full ${
                    budgetPct >= 90
                      ? 'bg-rose-600'
                      : budgetPct >= 66
                        ? 'bg-amber-500'
                        : 'bg-[#4F46E5]'
                  }`}
                  style={{ width: `${Math.max(budgetPct, 2)}%` }}
                />
              </div>
            </div>

            <div
              className={`rounded-xl border p-4 shadow-xs ${
                aiConfig.budget_tier === 'BLOCKED_CAP'
                  ? 'bg-rose-50/70 border-rose-200'
                  : aiConfig.budget_tier === 'WARNING' || aiConfig.budget_tier === 'FLASH_ONLY'
                    ? 'bg-amber-50/70 border-amber-200'
                    : 'bg-emerald-50/70 border-emerald-200'
              }`}
            >
              <div className="text-[11px] font-bold text-slate-800 flex items-center gap-1">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" /> Chế độ Cost Guard
              </div>
              <div className="text-lg font-extrabold text-slate-900 mt-1.5 whitespace-normal break-words leading-snug">
                {formatBudgetTier(aiConfig.budget_tier)}
              </div>
              <div className="text-[11px] text-slate-600 mt-0.5 tabular-nums">
                Cảnh báo {aiConfig.warn_threshold_usd} USD · Ép Flash {aiConfig.flash_only_threshold_usd} USD
              </div>
            </div>

            <div className="bg-indigo-50/70 rounded-xl border border-indigo-200 p-4 shadow-xs">
              <div className="text-[11px] font-bold text-indigo-900 flex items-center gap-1">
                <Cpu className="w-3.5 h-3.5" /> Không gian Vector
              </div>
              <div className="text-sm font-mono font-extrabold text-indigo-700 mt-2 whitespace-normal break-words leading-snug">
                {aiConfig.active_embedding_model_tag}
              </div>
              <div className="text-[11px] text-indigo-800/80 mt-1">
                Chống trộn lẫn vector cục bộ &amp; API
              </div>
            </div>

            <div className="bg-amber-50/70 rounded-xl border border-amber-200 p-4 shadow-xs">
              <div className="text-[11px] font-bold text-amber-900 flex items-center gap-1">
                <ClipboardList className="w-3.5 h-3.5" /> Kiểm chuẩn Golden Set
              </div>
              <div className="text-2xl font-extrabold text-amber-700 mt-1 tabular-nums">
                {evalResult ? `${evalResult.hit_at_5_pct}%` : `${evalCases.length} câu`}
              </div>
              <div className="text-[11px] text-amber-900/80 mt-0.5">
                {evalResult
                  ? `Đạt ${evalResult.passed_cases}/${evalResult.total_cases} câu (Hit@5)`
                  : 'Nhấn Chạy Kiểm Chuẩn để đo Hit@5'}
              </div>
            </div>

            <div className="bg-blue-50/70 rounded-xl border border-blue-200 p-4 shadow-xs col-span-2 lg:col-span-1">
              <div className="text-[11px] font-bold text-blue-900 flex items-center gap-1">
                <Activity className="w-3.5 h-3.5" /> Nhật ký tác vụ AI
              </div>
              <div className="text-2xl font-extrabold text-blue-700 mt-1 tabular-nums">
                {aiConfig.recent_usage_logs.length}
              </div>
              <div className="text-[11px] text-blue-800/80 mt-0.5">
                Phiên khấu trừ token gần nhất
              </div>
            </div>
          </div>

          {/* COLLAPSIBLE FORM 1: CẤU HÌNH API & HẠN MỨC NGÂN SÁCH */}
          {govFormMode === 'config' && (
            <form
              onSubmit={handleSaveAiConfig}
              className="bg-white rounded-xl border-2 border-[#4F46E5] shadow-md p-3.5 sm:p-5 space-y-3.5"
            >
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="font-bold text-sm text-slate-900 flex items-center gap-1.5">
                    <Settings className="w-4 h-4 text-[#4F46E5]" />
                    Cấu Hình Cổng API Trả Phí (Google Gemini / OpenAI) &amp; Ngưỡng Ngân Sách
                  </h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Khi chưa gắn API Key hoặc chạm trần cứng, hệ thống tự động chạy chế độ dự phòng nội bộ 0 USD không gián đoạn sản xuất.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setGovFormMode(null)}
                  className="text-slate-400 hover:text-slate-700 p-1"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Google Gemini API Key ({aiConfig.gemini_key_masked || 'Chưa cấu hình'})
                  </label>
                  <input
                    type="password"
                    disabled={!canManageAiConfig}
                    value={cfgGeminiKey}
                    onChange={(e) => setCfgGeminiKey(e.target.value)}
                    placeholder="Để trống nếu giữ nguyên key..."
                    className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    OpenAI API Key ({aiConfig.openai_key_masked || 'Chưa cấu hình'})
                  </label>
                  <input
                    type="password"
                    disabled={!canManageAiConfig}
                    value={cfgOpenaiKey}
                    onChange={(e) => setCfgOpenaiKey(e.target.value)}
                    placeholder="Để trống nếu giữ nguyên key..."
                    className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Ngưỡng Cảnh báo / Ép Flash / Trần cứng (USD)
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                    <input
                      type="number"
                      disabled={!canManageAiConfig}
                      value={cfgWarnUsd}
                      onChange={(e) => setCfgWarnUsd(e.target.value)}
                      className="border border-slate-300 rounded-lg px-2 py-1.5 font-mono"
                    />
                    <input
                      type="number"
                      disabled={!canManageAiConfig}
                      value={cfgFlashUsd}
                      onChange={(e) => setCfgFlashUsd(e.target.value)}
                      className="border border-slate-300 rounded-lg px-2 py-1.5 font-mono"
                    />
                    <input
                      type="number"
                      disabled={!canManageAiConfig}
                      value={cfgBudgetCap}
                      onChange={(e) => setCfgBudgetCap(e.target.value)}
                      className="border border-slate-300 rounded-lg px-2 py-1.5 font-mono font-bold"
                    />
                  </div>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Model OCR Ảnh / Ghi âm
                  </label>
                  <input
                    disabled={!canManageAiConfig}
                    value={cfgOcrModel}
                    onChange={(e) => setCfgOcrModel(e.target.value)}
                    className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Model Vector Embedding (1536 chiều)
                  </label>
                  <input
                    disabled={!canManageAiConfig}
                    value={cfgEmbedModel}
                    onChange={(e) => setCfgEmbedModel(e.target.value)}
                    className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 font-mono"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setGovFormMode(null)}
                  className="min-h-[44px] md:min-h-0 px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 font-semibold hover:bg-slate-50"
                >
                  Đóng
                </button>
                {canManageAiConfig && (
                  <button
                    type="submit"
                    className="min-h-[44px] md:min-h-0 bg-[#4F46E5] hover:bg-[#4338CA] text-white font-semibold px-4 py-1.5 rounded-lg"
                  >
                    Lưu Cấu Hình AI &amp; Hạn Mức Ngân Sách
                  </button>
                )}
              </div>
            </form>
          )}

          {/* COLLAPSIBLE FORM 2: THÊM CÂU HỎI KIỂM CHUẨN GOLDEN TEST SET */}
          {canManageKb && govFormMode === 'eval_case' && (
            <form
              onSubmit={handleCreateEvalCase}
              className="bg-white rounded-xl border-2 border-[#4F46E5] shadow-md p-5 space-y-3.5"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-sm text-slate-900 flex items-center gap-1.5">
                  <Plus className="w-4 h-4 text-[#4F46E5]" />
                  Thêm Câu Hỏi Kiểm Chuẩn Kho Tri Thức (Golden Test Set — Hit@5)
                </h3>
                <button
                  type="button"
                  onClick={() => setGovFormMode(null)}
                  className="text-slate-400 hover:text-slate-700 p-1"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                <div className="md:col-span-6">
                  <label className="block font-semibold text-slate-700 mb-1">
                    Câu hỏi kiểm chuẩn thực tế *
                  </label>
                  <input
                    required
                    value={newEvalQ}
                    onChange={(e) => setNewEvalQ(e.target.value)}
                    placeholder="VD: Nhiệt độ rót tối ưu của Ishizue 457-1150 là bao nhiêu?"
                    className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5"
                  />
                </div>
                <div className="md:col-span-3">
                  <label className="block font-semibold text-slate-700 mb-1">
                    Loại nguồn kỳ vọng
                  </label>
                  <select
                    value={newEvalSource}
                    onChange={(e) => setNewEvalSource(e.target.value)}
                    className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
                  >
                    <option value="">-- Mọi loại nguồn --</option>
                    <option value="HDCN_DOC">HDCN hiện hành (Bậc 1)</option>
                    <option value="SOP">Quy trình KSCL / SOP (Bậc 2)</option>
                    <option value="RD_EXPERIMENT">Báo cáo R&amp;D / Cải tiến (Bậc 3)</option>
                    <option value="LESSON_CARD">Thẻ bài học kinh nghiệm (Bậc 3–4)</option>
                  </select>
                </div>
                <div className="md:col-span-3">
                  <label className="block font-semibold text-slate-700 mb-1">
                    Từ khóa bắt buộc trúng (cách dấu phẩy) *
                  </label>
                  <input
                    required
                    value={newEvalKeywords}
                    onChange={(e) => setNewEvalKeywords(e.target.value)}
                    placeholder="VD: 1580, 1600, chân không"
                    className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setGovFormMode(null)}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 font-semibold hover:bg-slate-50"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="bg-[#4F46E5] hover:bg-[#4338CA] text-white font-semibold px-4 py-1.5 rounded-lg"
                >
                  Lưu câu hỏi kiểm chuẩn
                </button>
              </div>
            </form>
          )}

          {/* BỘ LỌC + TOOLBAR + BẢNG GOLDEN SET / NHẬT KÝ TOKEN */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex flex-wrap items-end justify-between gap-3">
              <div className="flex flex-wrap items-end gap-2.5">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Bảng dữ liệu hiển thị
                  </label>
                  <select
                    value={govSubView}
                    onChange={(e) => setGovSubView(e.target.value as GovSubView)}
                    className="border border-slate-300 rounded-lg px-2.5 py-1.5 font-medium bg-white text-slate-900"
                  >
                    <option value="eval">Bộ câu hỏi Kiểm chuẩn Golden Set ({evalCases.length})</option>
                    <option value="logs">
                      Nhật ký Khấu trừ Token AI ({aiConfig.recent_usage_logs.length})
                    </option>
                  </select>
                </div>

                {govSubView === 'eval' && (
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Nguồn kỳ vọng
                    </label>
                    <select
                      value={govSourceFilter}
                      onChange={(e) => setGovSourceFilter(e.target.value)}
                      className="border border-slate-300 rounded-lg px-2.5 py-1.5 font-medium bg-white text-slate-900"
                    >
                      <option value="ALL">Mọi loại nguồn</option>
                      <option value="HDCN_DOC">HDCN hiện hành (Bậc 1)</option>
                      <option value="SOP">Quy trình KSCL / SOP (Bậc 2)</option>
                      <option value="RD_EXPERIMENT">Báo cáo R&amp;D / Cải tiến (Bậc 3)</option>
                      <option value="LESSON_CARD">Thẻ bài học kinh nghiệm (Bậc 3–4)</option>
                    </select>
                  </div>
                )}

                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Tìm kiếm nhanh
                  </label>
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-[15px] md:top-2" />
                    <input
                      value={govSearch}
                      onChange={(e) => setGovSearch(e.target.value)}
                      placeholder={
                        govSubView === 'eval'
                          ? 'Câu hỏi hoặc từ khóa kỳ vọng...'
                          : 'Model, tác vụ, người gọi...'
                      }
                      className="border border-slate-300 rounded-lg pl-8 pr-2.5 py-1.5 bg-white w-56"
                    />
                  </div>
                </div>

                {(govSourceFilter !== 'ALL' || Boolean(govSearch.trim())) && (
                  <button
                    type="button"
                    onClick={() => {
                      setGovSourceFilter('ALL');
                      setGovSearch('');
                    }}
                    className="font-semibold text-[#4F46E5] hover:underline py-1.5"
                  >
                    Xóa lọc
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={refreshing}
                  onClick={() => loadAll().catch(console.error)}
                  className="min-h-[44px] md:min-h-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-700"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                  Làm mới
                </button>

                {canManageKb && (
                  <button
                    type="button"
                    disabled={reindexing}
                    onClick={handleReindexVectors}
                    className="min-h-[44px] md:min-h-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 font-semibold text-slate-700"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 text-[#4F46E5] ${reindexing ? 'animate-spin' : ''}`}
                    />
                    {reindexing ? 'Đang tái tạo Vector...' : 'Tạo lại Vector đồng bộ'}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() =>
                    setGovFormMode((prev) => (prev === 'config' ? null : 'config'))
                  }
                  className="min-h-[44px] md:min-h-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-700"
                >
                  <Settings className="w-3.5 h-3.5 text-[#4F46E5]" />
                  Cấu hình API &amp; Ngân sách
                </button>

                {canManageKb && (
                  <button
                    type="button"
                    disabled={runningEval}
                    onClick={handleRunGoldenEval}
                    className="min-h-[44px] md:min-h-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 disabled:opacity-50 font-semibold text-emerald-800"
                  >
                    <Play className="w-3.5 h-3.5" />
                    {runningEval ? 'Đang chấm Hit@5...' : 'Chạy Kiểm Chuẩn (Hit@5)'}
                  </button>
                )}

                {canManageKb && (
                  <button
                    type="button"
                    onClick={() =>
                      setGovFormMode((prev) => (prev === 'eval_case' ? null : 'eval_case'))
                    }
                    className="min-h-[44px] md:min-h-0 bg-[#4F46E5] hover:bg-[#4338CA] text-white font-semibold px-3.5 py-1.5 rounded-lg inline-flex items-center gap-1.5 shadow-2xs transition"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Thêm câu hỏi
                  </button>
                )}
              </div>
            </div>

            {govSubView === 'eval' ? (
              isMobile ? (
                <div className="p-3 space-y-2.5">
                  {filteredEvalCases.length === 0 ? (
                    <div className="py-10 text-center text-slate-400">
                      Chưa có câu hỏi kiểm chuẩn nào khớp bộ lọc.
                    </div>
                  ) : (
                    filteredEvalCases.map((c) => {
                      const detail = evalDetailById.get(c.id);
                      const kwStr = (c.expected_keywords_json || []).join(', ');
                      const hitSummary = detail
                        ? detail.matched_title ||
                          `Chưa khớp (Top: ${detail.top_hit_titles.join(' | ')})`
                        : '—';
                      return (
                        <div
                          key={c.id}
                          className="rounded-xl border border-slate-200 p-3.5 bg-white space-y-2 text-xs shadow-2xs"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono font-bold text-[#4F46E5]">#{c.id}</span>
                            {detail ? (
                              <span
                                className={`px-2 py-0.5 rounded-full font-bold text-[10.5px] ${
                                  detail.passed
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : 'bg-rose-100 text-rose-800'
                                }`}
                              >
                                {detail.passed ? 'ĐẠT' : 'TRƯỢT'}
                              </span>
                            ) : (
                              <span className="text-slate-400">Chưa chạy</span>
                            )}
                          </div>
                          <div className="font-semibold text-slate-900 whitespace-normal break-words leading-snug">
                            {c.question}
                          </div>
                          <div className="text-[11px] text-slate-600 whitespace-normal break-words leading-snug">
                            Nguồn:{' '}
                            {c.expected_source_type
                              ? formatKbSourceType(c.expected_source_type)
                              : 'Mọi loại nguồn'}
                          </div>
                          <div className="font-mono text-[11px] text-slate-700 whitespace-normal break-words leading-snug">
                            Từ khóa: {kwStr || '—'}
                          </div>
                          <div className="text-slate-600 whitespace-normal break-words leading-snug bg-slate-50 border border-slate-200 rounded-lg p-2">
                            Top 5: {hitSummary}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-100/90 text-slate-700 border-b border-slate-200 text-left">
                      <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">Mã</th>
                      <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">
                        Câu hỏi kiểm chuẩn thực tế
                      </th>
                      <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">
                        Nguồn kỳ vọng
                      </th>
                      <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">
                        Từ khóa bắt buộc trúng
                      </th>
                      <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">
                        Kết quả Hit@5
                      </th>
                      <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">
                        Tài liệu tìm trúng Top 5
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredEvalCases.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-10 text-center text-slate-400">
                          Chưa có câu hỏi kiểm chuẩn nào khớp bộ lọc.
                        </td>
                      </tr>
                    ) : (
                      filteredEvalCases.map((c) => {
                        const detail = evalDetailById.get(c.id);
                        const kwStr = (c.expected_keywords_json || []).join(', ');
                        const hitSummary = detail
                          ? detail.matched_title ||
                            `Chưa khớp (Top: ${detail.top_hit_titles.join(' | ')})`
                          : '—';
                        return (
                          <tr key={c.id} className="hover:bg-slate-50/80 transition-colors">
                            <td className="py-2.5 px-3.5 font-mono font-bold text-[#4F46E5] whitespace-nowrap">
                              #{c.id}
                            </td>
                            <td
                              className="py-2.5 px-3.5 font-semibold text-slate-900 min-w-[200px] whitespace-normal break-words leading-snug"
                              title={c.question}
                            >
                              {c.question}
                            </td>
                            <td className="py-2.5 px-3.5 text-slate-600 whitespace-normal break-words leading-snug">
                              {c.expected_source_type
                                ? formatKbSourceType(c.expected_source_type)
                                : 'Mọi loại nguồn'}
                            </td>
                            <td
                              className="py-2.5 px-3.5 font-mono text-[11px] text-slate-700 min-w-[160px] whitespace-normal break-words leading-snug"
                              title={kwStr || undefined}
                            >
                              {kwStr || '—'}
                            </td>
                            <td className="py-2.5 px-3.5 whitespace-nowrap">
                              {detail ? (
                                <span
                                  className={`px-2 py-0.5 rounded-full font-bold text-[10.5px] ${
                                    detail.passed
                                      ? 'bg-emerald-100 text-emerald-800'
                                      : 'bg-rose-100 text-rose-800'
                                  }`}
                                >
                                  {detail.passed ? 'ĐẠT' : 'TRƯỢT'}
                                </span>
                              ) : (
                                <span className="text-slate-400">Chưa chạy</span>
                              )}
                            </td>
                            <td
                              className="py-2.5 px-3.5 text-slate-600 min-w-[200px] whitespace-normal break-words leading-snug"
                              title={hitSummary !== '—' ? hitSummary : undefined}
                            >
                              {hitSummary}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
              )
            ) : isMobile ? (
              <div className="p-3 space-y-2.5">
                {filteredUsageLogs.length === 0 ? (
                  <div className="py-10 text-center text-slate-400">
                    Chưa có nhật ký khấu trừ ngân sách AI nào.
                  </div>
                ) : (
                  filteredUsageLogs.map((lg) => (
                    <div
                      key={lg.id}
                      className="rounded-xl border border-slate-200 p-3 bg-white space-y-1.5 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-slate-800">
                          {formatAiOperationType(lg.operation_type)}
                        </span>
                        <span className="font-mono text-[11px] text-slate-500">
                          {new Date(lg.created_at).toLocaleString('vi-VN')}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
                        <span className="text-[#4F46E5] font-semibold whitespace-normal break-words">
                          {lg.model_name}
                        </span>
                        <span className="font-bold text-slate-900 tabular-nums">
                          {lg.cost_usd.toFixed(5)} USD
                        </span>
                      </div>
                      <div className="font-mono text-[11px] text-slate-500 tabular-nums">
                        Tokens (In/Out): {lg.input_tokens} / {lg.output_tokens}
                      </div>
                    </div>
                  ))
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-100/90 text-slate-700 border-b border-slate-200 text-left">
                      <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">Thời gian</th>
                      <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">Tác vụ AI</th>
                      <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">Model</th>
                      <th className="py-2.5 px-3.5 font-semibold text-right whitespace-nowrap">
                        Input / Output Tokens
                      </th>
                      <th className="py-2.5 px-3.5 font-semibold text-right whitespace-nowrap">
                        Chi phí (USD)
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono text-[11px]">
                    {filteredUsageLogs.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-10 text-center font-sans text-slate-400">
                          Chưa có nhật ký khấu trừ ngân sách AI nào.
                        </td>
                      </tr>
                    ) : (
                      filteredUsageLogs.map((lg) => (
                        <tr key={lg.id} className="hover:bg-slate-50/80 transition-colors">
                          <td className="py-2.5 px-3.5 whitespace-nowrap">
                            {new Date(lg.created_at).toLocaleString('vi-VN')}
                          </td>
                          <td className="py-2.5 px-3.5 font-sans font-medium text-slate-800 whitespace-normal break-words leading-snug">
                            {formatAiOperationType(lg.operation_type)}
                          </td>
                          <td className="py-2.5 px-3.5 text-[#4F46E5] font-semibold whitespace-normal break-words leading-snug">
                            {lg.model_name}
                          </td>
                          <td className="py-2.5 px-3.5 text-right tabular-nums whitespace-nowrap">
                            {lg.input_tokens} / {lg.output_tokens}
                          </td>
                          <td className="py-2.5 px-3.5 text-right font-bold text-slate-900 tabular-nums whitespace-nowrap">
                            {lg.cost_usd.toFixed(5)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      <ConfirmReasonModal
        open={confirmReindexOpen}
        variant="warning"
        showReasonInput={true}
        reasonRequired={false}
        loading={reindexing}
        title="Xác nhận Tạo lại Vector đồng bộ"
        description="Toàn bộ tài liệu trong Kho Tri Thức sẽ được tái tạo Vector theo model nhúng hiện hành để tránh trộn lẫn không gian vector cũ và mới."
        reasonLabel="Ghi chú thực hiện (tùy chọn)"
        confirmLabel="Tạo lại Vector đồng bộ"
        onCancel={() => {
          if (!reindexing) setConfirmReindexOpen(false);
        }}
        onConfirm={executeReindexVectors}
      />

      <ConfirmReasonModal
        open={pendingObsoleteId !== null}
        variant="destructive"
        showReasonInput={true}
        reasonRequired={false}
        loading={markingObsolete}
        title="Xác nhận ngừng hiệu lực tài liệu"
        description="Tài liệu này sẽ chuyển sang trạng thái Hết hiệu lực và tự động ẩn khỏi kết quả tra cứu AI."
        reasonLabel="Lý do ngừng hiệu lực (tùy chọn)"
        confirmLabel="Ngừng hiệu lực"
        onCancel={() => {
          if (!markingObsolete) setPendingObsoleteId(null);
        }}
        onConfirm={executeMarkObsolete}
      />
    </div>
  );
};
