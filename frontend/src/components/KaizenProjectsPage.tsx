import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  CheckSquare,
  Clock,
  Edit3,
  FilePlus2,
  FileText,
  Filter,
  Kanban,
  List,
  MoreHorizontal,
  Paperclip,
  PlayCircle,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { apiFetch, apiPostFormData, apiPutFormData } from '../api';
import {
  AuthSession,
  KaizenProjectItem,
  KaizenReportDocumentItem,
  KaizenTaskItem,
  ProductGroupItem,
  ProductItem,
} from '../types';
import {
  formatKaizenReportStatus,
  formatKaizenStatus,
  formatKaizenTaskStatus,
} from '../vnLabels';
import { MarkdownDocViewer } from './MarkdownDocViewer';
import { ConfirmReasonModal } from './ui/ConfirmReasonModal';
import { useToast } from './ui/ToastProvider';

type MainTabKey = 'projects' | 'reports';
type ProjectViewMode = 'kanban' | 'list';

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

const PROJECT_COLUMNS: {
  key: 'NEW' | 'IN_PROGRESS' | 'COMPLETED';
  label: string;
  badgeCls: string;
  headerBorderCls: string;
  dotCls: string;
}[] = [
  {
    key: 'NEW',
    label: 'Tạo mới',
    badgeCls: 'bg-slate-100 text-slate-700 border-slate-200',
    headerBorderCls: 'border-t-slate-400',
    dotCls: 'bg-slate-400',
  },
  {
    key: 'IN_PROGRESS',
    label: 'Đang triển khai',
    badgeCls: 'bg-indigo-50 text-indigo-700 border-indigo-200',
    headerBorderCls: 'border-t-[#4F46E5]',
    dotCls: 'bg-[#4F46E5]',
  },
  {
    key: 'COMPLETED',
    label: 'Hoàn thành',
    badgeCls: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    headerBorderCls: 'border-t-emerald-500',
    dotCls: 'bg-emerald-500',
  },
];

function normalizeProjectStatus(st?: string | null): 'NEW' | 'IN_PROGRESS' | 'COMPLETED' {
  const upper = (st || 'NEW').toUpperCase();
  if (upper === 'COMPLETED') return 'COMPLETED';
  if (upper === 'IN_PROGRESS' || upper === 'ACTIVE' || upper === 'MONITORING' || upper === 'PAUSED') {
    return 'IN_PROGRESS';
  }
  return 'NEW';
}

export const KaizenProjectsPage: React.FC<{ session: AuthSession }> = ({ session }) => {
  const { toast } = useToast();
  const isMobile = useIsMobile();
  const canManageKaizen = Boolean(session.permissions['kaizen.manage']);
  const canApproveKaizen = Boolean(session.permissions['kaizen.approve']);
  const canViewCatalog = Boolean(
    session.permissions['catalog.view'] || session.permissions['catalog.manage'],
  );
  const canVectorizeReport = Boolean(session.permissions['kb.curate']);
  // Dự án/báo cáo đã nghiệm thu: chỉ người có quyền nghiệm thu mới sửa, xóa được
  const canModifyProject = (p: KaizenProjectItem) =>
    canManageKaizen && (canApproveKaizen || normalizeProjectStatus(p.status) !== 'COMPLETED');
  const canModifyReport = (r: { status: string }) =>
    canManageKaizen && (canApproveKaizen || r.status !== 'COMPLETED');

  const [mainTab, setMainTab] = useState<MainTabKey>('projects');
  const [viewMode, setViewMode] = useState<ProjectViewMode>('kanban');
  const [loading, setLoading] = useState(false);

  // Action menu & Confirm modal state
  const [openMenuKey, setOpenMenuKey] = useState<string | null>(null);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);
  type PendingConfirmAction =
    | { kind: 'approve_project'; project: KaizenProjectItem }
    | { kind: 'delete_project'; project: KaizenProjectItem }
    | { kind: 'delete_task'; projectId: number; task: KaizenTaskItem }
    | { kind: 'approve_report'; report: KaizenReportDocumentItem }
    | { kind: 'delete_report'; report: KaizenReportDocumentItem };
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirmAction | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  // Dữ liệu nền
  const [projects, setProjects] = useState<KaizenProjectItem[]>([]);
  const [allReports, setAllReports] = useState<KaizenReportDocumentItem[]>([]);
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [productGroups, setProductGroups] = useState<ProductGroupItem[]>([]);

  // Bộ lọc Tab 1: Tổng hợp Dự án
  const [projSearchQ, setProjSearchQ] = useState('');
  const [projStatusFilter, setProjStatusFilter] = useState<string>('ALL');
  const [projOwnerFilter, setProjOwnerFilter] = useState<string>('ALL');
  const [projScopeFilter, setProjScopeFilter] = useState<string>('ALL');

  // Bộ lọc Tab 2: Quản lý Báo cáo Dự án
  const [repSearchQ, setRepSearchQ] = useState('');
  const [repProjectFilter, setRepProjectFilter] = useState<string>('ALL');
  const [repStatusFilter, setRepStatusFilter] = useState<string>('ALL');
  const [repKbFilter, setRepKbFilter] = useState<string>('ALL');

  // Modal Tạo / Sửa Dự án
  const [showProjectModal, setShowProjectModal] = useState(false);
  const [editingProjectId, setEditingProjectId] = useState<number | null>(null);
  const [formProjName, setFormProjName] = useState('');
  const [formProjOwner, setFormProjOwner] = useState(session.user.full_name || '');
  const [formProjStatus, setFormProjStatus] = useState<'NEW' | 'IN_PROGRESS' | 'COMPLETED'>('NEW');
  const [formProjContent, setFormProjContent] = useState('');
  const [formProjStartDate, setFormProjStartDate] = useState('');
  const [formProjEndDate, setFormProjEndDate] = useState('');
  const [formProjNotes, setFormProjNotes] = useState('');
  const [formProjGroupId, setFormProjGroupId] = useState('');
  const [formProjProductIds, setFormProjProductIds] = useState<number[]>([]);
  const [formProdSearch, setFormProdSearch] = useState('');
  const [savingProject, setSavingProject] = useState(false);

  // Drawer / Modal Chi tiết Dự án (Task nhỏ + Báo cáo của dự án)
  const [detailProjectId, setDetailProjectId] = useState<number | null>(null);

  // Form thêm / sửa Task nhỏ trong dự án
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskAssignee, setNewTaskAssignee] = useState('');
  const [newTaskDueDate, setNewTaskDueDate] = useState('');
  const [newTaskNote, setNewTaskNote] = useState('');
  const [savingTask, setSavingTask] = useState(false);
  const [editingTaskId, setEditingTaskId] = useState<number | null>(null);
  const [editTaskTitle, setEditTaskTitle] = useState('');
  const [editTaskAssignee, setEditTaskAssignee] = useState('');
  const [editTaskDueDate, setEditTaskDueDate] = useState('');
  const [editTaskNote, setEditTaskNote] = useState('');

  // Modal Tạo / Sửa Báo cáo Dự án (tối giản)
  const [showReportModal, setShowReportModal] = useState(false);
  const [editingReport, setEditingReport] = useState<KaizenReportDocumentItem | null>(null);
  const [repProjectId, setRepProjectId] = useState<string>('');
  const [repTitle, setRepTitle] = useState('');
  const [repContent, setRepContent] = useState('');
  const [repFile, setRepFile] = useState<File | null>(null);
  const [savingReport, setSavingReport] = useState(false);
  const [busyReportId, setBusyReportId] = useState<number | null>(null);

  // Xem nội dung báo cáo trực tiếp trên App
  const [viewingReport, setViewingReport] = useState<KaizenReportDocumentItem | null>(null);

  useEffect(() => {
    const anyOverlayOpen =
      Boolean(openMenuKey) ||
      showProjectModal ||
      showReportModal ||
      detailProjectId !== null ||
      viewingReport !== null;
    if (!anyOverlayOpen) return;
    const onDocDown = (ev: MouseEvent) => {
      if (openMenuKey && menuContainerRef.current && !menuContainerRef.current.contains(ev.target as Node)) {
        setOpenMenuKey(null);
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setOpenMenuKey(null);
        setShowProjectModal(false);
        setShowReportModal(false);
        setDetailProjectId(null);
        setViewingReport(null);
      }
    };
    if (openMenuKey) {
      document.addEventListener('mousedown', onDocDown);
    }
    window.addEventListener('keydown', onKeyDown);
    return () => {
      if (openMenuKey) {
        document.removeEventListener('mousedown', onDocDown);
      }
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [openMenuKey, showProjectModal, showReportModal, detailProjectId, viewingReport]);

  const loadData = async () => {
    setLoading(true);
    try {
      const [projsRes, repsRes, prodsRes, groupsRes] = await Promise.allSettled([
        apiFetch<KaizenProjectItem[]>('/api/kaizen/projects'),
        apiFetch<KaizenReportDocumentItem[]>('/api/kaizen/reports'),
        canViewCatalog ? apiFetch<ProductItem[]>('/api/products') : Promise.resolve<ProductItem[]>([]),
        canViewCatalog
          ? apiFetch<ProductGroupItem[]>('/api/catalog/product-groups')
          : Promise.resolve<ProductGroupItem[]>([]),
      ]);
      if (projsRes.status === 'fulfilled') setProjects(projsRes.value);
      if (repsRes.status === 'fulfilled') {
        const reps = repsRes.value;
        setAllReports(reps);
        setViewingReport((prev) => {
          if (!prev) return null;
          return reps.find((r) => r.id === prev.id) || null;
        });
      }
      if (prodsRes.status === 'fulfilled') {
        setProducts(prodsRes.value.filter((p) => p.approval_status === 'APPROVED'));
      }
      if (groupsRes.status === 'fulfilled') {
        setProductGroups(groupsRes.value);
      }
      if (projsRes.status === 'rejected') {
        toast.error((projsRes.reason as Error)?.message || 'Không thể tải danh sách dự án Kaizen.');
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData().catch(console.error);
  }, []);

  const detailProject = useMemo(
    () => (detailProjectId ? projects.find((p) => p.id === detailProjectId) || null : null),
    [projects, detailProjectId],
  );

  const ownerOptions = useMemo(() => {
    const names = new Set<string>();
    for (const p of projects) {
      if (p.owner_name && p.owner_name.trim()) {
        names.add(p.owner_name.trim());
      }
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b, 'vi'));
  }, [projects]);

  const filteredProjects = useMemo(() => {
    return projects.filter((p) => {
      const normSt = normalizeProjectStatus(p.status);
      if (projStatusFilter !== 'ALL' && normSt !== projStatusFilter) {
        return false;
      }
      if (projOwnerFilter !== 'ALL' && (p.owner_name || '').trim() !== projOwnerFilter) {
        return false;
      }
      if (projScopeFilter !== 'ALL') {
        if (projScopeFilter.startsWith('GRP:')) {
          const gid = Number(projScopeFilter.slice(4));
          if (p.product_group_id !== gid) return false;
        } else if (projScopeFilter.startsWith('PROD:')) {
          const pid = Number(projScopeFilter.slice(5));
          const pids = p.product_ids_json || [];
          if (p.product_id !== pid && !pids.includes(pid)) return false;
        }
      }
      if (projSearchQ.trim()) {
        const q = projSearchQ.trim().toLowerCase();
        const prodCodes = (p.linked_products || [])
          .map((lp) => `${lp.code} ${lp.name}`)
          .join(' ');
        const grpLabel = p.product_group
          ? `${p.product_group.code} ${p.product_group.name}`
          : '';
        const hay = `${p.code} ${p.name} ${p.owner_name || ''} ${p.problem_statement || ''} ${p.notes || ''} ${prodCodes} ${grpLabel}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [projects, projStatusFilter, projOwnerFilter, projScopeFilter, projSearchQ]);

  const filteredReports = useMemo(() => {
    return allReports.filter((r) => {
      if (repProjectFilter !== 'ALL' && String(r.kaizen_project_id) !== repProjectFilter) {
        return false;
      }
      if (repStatusFilter !== 'ALL' && r.status !== repStatusFilter) {
        return false;
      }
      if (repKbFilter === 'VECTORIZED' && !r.kb_entry_id) {
        return false;
      }
      if (repKbFilter === 'NOT_VECTORIZED' && r.kb_entry_id) {
        return false;
      }
      if (repSearchQ.trim()) {
        const q = repSearchQ.trim().toLowerCase();
        const hay = `${r.title} ${r.project_code || ''} ${r.project_name || ''} ${r.project_owner_name || ''} ${r.original_filename || ''} ${r.report_content || ''} ${r.kb_doc_code || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allReports, repProjectFilter, repStatusFilter, repKbFilter, repSearchQ]);

  const kpiCounts = useMemo(() => {
    let newCnt = 0;
    let inProgCnt = 0;
    let doneCnt = 0;
    for (const p of projects) {
      const st = normalizeProjectStatus(p.status);
      if (st === 'NEW') newCnt += 1;
      else if (st === 'IN_PROGRESS') inProgCnt += 1;
      else doneCnt += 1;
    }
    const pendingReports = allReports.filter((r) => r.status === 'PENDING_APPROVAL').length;
    const vectorizedReports = allReports.filter((r) => Boolean(r.kb_entry_id)).length;
    return { newCnt, inProgCnt, doneCnt, pendingReports, vectorizedReports };
  }, [projects, allReports]);

  const openCreateProjectModal = () => {
    setEditingProjectId(null);
    setFormProjName('');
    setFormProjOwner(session.user.full_name || '');
    setFormProjStatus('NEW');
    setFormProjContent('');
    setFormProjStartDate(new Date().toISOString().slice(0, 10));
    setFormProjEndDate('');
    setFormProjNotes('');
    setFormProjGroupId('');
    setFormProjProductIds([]);
    setFormProdSearch('');
    setShowProjectModal(true);
  };

  const openEditProjectModal = (p: KaizenProjectItem) => {
    setEditingProjectId(p.id);
    setFormProjName(p.name);
    setFormProjOwner(p.owner_name || '');
    setFormProjStatus(normalizeProjectStatus(p.status));
    setFormProjContent(p.problem_statement || '');
    setFormProjStartDate(p.start_date || '');
    setFormProjEndDate(p.end_date || '');
    setFormProjNotes(p.notes || '');
    setFormProjGroupId(p.product_group_id ? String(p.product_group_id) : '');
    setFormProjProductIds(
      p.linked_products && p.linked_products.length > 0
        ? p.linked_products.map((lp) => lp.id)
        : p.product_id
        ? [p.product_id]
        : [],
    );
    setFormProdSearch('');
    setShowProjectModal(true);
  };

  const handleSaveProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formProjName.trim() || !formProjOwner.trim()) return;
    setSavingProject(true);
    try {
      const body = {
        name: formProjName.trim(),
        owner_name: formProjOwner.trim(),
        status: formProjStatus,
        problem_statement: formProjContent.trim() || null,
        start_date: formProjStartDate || null,
        end_date: formProjEndDate || null,
        notes: formProjNotes.trim() || null,
        product_group_id: formProjGroupId ? Number(formProjGroupId) : null,
        product_ids: formProjProductIds,
      };
      const saved = editingProjectId
        ? await apiFetch<KaizenProjectItem>(`/api/kaizen/projects/${editingProjectId}`, {
            method: 'PATCH',
            body: JSON.stringify(body),
          })
        : await apiFetch<KaizenProjectItem>('/api/kaizen/projects', {
            method: 'POST',
            body: JSON.stringify(body),
          });
      setShowProjectModal(false);
      await loadData();
      toast.success(
        editingProjectId
          ? `Đã cập nhật dự án [${saved.code}] ${saved.name}!`
          : `Đã tạo dự án cải tiến mới [${saved.code}] ${saved.name}!`,
      );
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSavingProject(false);
    }
  };

  const handleQuickChangeProjectStatus = async (
    proj: KaizenProjectItem,
    nextStatus: 'NEW' | 'IN_PROGRESS' | 'COMPLETED',
  ) => {
    if (nextStatus === 'COMPLETED') {
      setPendingConfirm({ kind: 'approve_project', project: proj });
      return;
    }
    try {
      await apiFetch(`/api/kaizen/projects/${proj.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      toast.success(
        `Đã chuyển dự án [${proj.code}] sang trạng thái "${formatKaizenStatus(nextStatus)}"!`,
      );
      await loadData();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const handleDeleteProject = (proj: KaizenProjectItem) => {
    setPendingConfirm({ kind: 'delete_project', project: proj });
  };

  // --- Task nhỏ trong dự án ---
  const handleAddTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detailProject || !newTaskTitle.trim()) return;
    setSavingTask(true);
    try {
      await apiFetch<KaizenTaskItem>(`/api/kaizen/projects/${detailProject.id}/tasks`, {
        method: 'POST',
        body: JSON.stringify({
          title: newTaskTitle.trim(),
          assignee_name: newTaskAssignee.trim() || null,
          due_date: newTaskDueDate || null,
          note: newTaskNote.trim() || null,
          status: 'IN_PROGRESS',
        }),
      });
      setNewTaskTitle('');
      setNewTaskAssignee('');
      setNewTaskDueDate('');
      setNewTaskNote('');
      await loadData();
      toast.success('Đã thêm công việc mới vào dự án.');
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSavingTask(false);
    }
  };

  const handleToggleTaskStatus = async (projectId: number, task: KaizenTaskItem) => {
    if (!canManageKaizen) return;
    const nextStatus = task.status === 'COMPLETED' ? 'IN_PROGRESS' : 'COMPLETED';
    try {
      await apiFetch(`/api/kaizen/projects/${projectId}/tasks/${task.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      await loadData();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const startEditTask = (t: KaizenTaskItem) => {
    setEditingTaskId(t.id);
    setEditTaskTitle(t.title);
    setEditTaskAssignee(t.assignee_name || '');
    setEditTaskDueDate(t.due_date || '');
    setEditTaskNote(t.note || '');
  };

  const handleSaveTaskEdit = async (projectId: number, taskId: number) => {
    if (!editTaskTitle.trim()) return;
    try {
      await apiFetch(`/api/kaizen/projects/${projectId}/tasks/${taskId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          title: editTaskTitle.trim(),
          assignee_name: editTaskAssignee.trim() || null,
          due_date: editTaskDueDate || null,
          note: editTaskNote.trim() || null,
        }),
      });
      setEditingTaskId(null);
      await loadData();
      toast.success('Đã cập nhật công việc.');
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const handleDeleteTask = (projectId: number, task: KaizenTaskItem) => {
    setPendingConfirm({ kind: 'delete_task', projectId, task });
  };

  // --- Biểu mẫu Báo cáo Dự án & Duyệt / Vector hóa / Cập nhật Tri thức ---
  const openCreateReportModal = (defaultProjId?: number) => {
    setEditingReport(null);
    const fallbackId = defaultProjId || detailProject?.id || projects[0]?.id;
    setRepProjectId(fallbackId ? String(fallbackId) : '');
    setRepTitle('');
    setRepContent('');
    setRepFile(null);
    setShowReportModal(true);
  };

  const openEditReportModal = (rep: KaizenReportDocumentItem) => {
    setEditingReport(rep);
    setRepProjectId(String(rep.kaizen_project_id));
    setRepTitle(rep.title);
    setRepContent(rep.report_content || '');
    setRepFile(null);
    setShowReportModal(true);
  };

  const submitReportForm = async (updateKbAfterSave: boolean) => {
    if (!repProjectId || !repTitle.trim()) return;
    setSavingReport(true);
    try {
      const fd = new FormData();
      fd.append('kaizen_project_id', repProjectId);
      fd.append('title', repTitle.trim());
      fd.append('report_content', repContent);
      if (repFile) {
        fd.append('file', repFile, repFile.name);
      }
      if (editingReport) {
        fd.append('update_kb', String(updateKbAfterSave));
        const updated = await apiPutFormData<KaizenReportDocumentItem>(
          `/api/kaizen/reports/${editingReport.id}`,
          fd,
        );
        setShowReportModal(false);
        await loadData();
        toast.success(
          updateKbAfterSave
            ? `Đã lưu chỉnh sửa báo cáo "${updated.title}" & cập nhật lại Vector Kho Tri Thức [${updated.kb_doc_code || ''}]!`
            : `Đã lưu cập nhật báo cáo "${updated.title}"!`,
        );
      } else {
        const created = await apiPostFormData<KaizenReportDocumentItem>(
          '/api/kaizen/reports',
          fd,
        );
        setShowReportModal(false);
        await loadData();
        toast.success(
          `Đã tạo báo cáo dự án "${created.title}" (Trạng thái: Chờ duyệt)!`,
        );
      }
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSavingReport(false);
    }
  };

  const handleApproveReport = (rep: KaizenReportDocumentItem) => {
    setPendingConfirm({ kind: 'approve_report', report: rep });
  };

  const handleVectorizeOrUpdateKb = async (rep: KaizenReportDocumentItem) => {
    setBusyReportId(rep.id);
    try {
      const updated = await apiFetch<KaizenReportDocumentItem>(
        `/api/kaizen/reports/${rep.id}/vectorize`,
        { method: 'POST' },
      );
      await loadData();
      toast.success(
        rep.kb_entry_id
          ? `Đã cập nhật nội dung & tái tạo Vector 1536 chiều cho [${updated.kb_doc_code}] trong Kho Tri Thức!`
          : `Đã chuyển Vector hóa báo cáo "${updated.title}" sang Kho Tri Thức [${updated.kb_doc_code}]!`,
      );
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusyReportId(null);
    }
  };

  const handleDeleteReport = (rep: KaizenReportDocumentItem) => {
    setPendingConfirm({ kind: 'delete_report', report: rep });
  };

  const executePendingConfirm = async () => {
    if (!pendingConfirm) return;
    setConfirmBusy(true);
    try {
      if (pendingConfirm.kind === 'approve_project') {
        const { project } = pendingConfirm;
        await apiFetch(`/api/kaizen/projects/${project.id}/approve`, { method: 'POST' });
        await loadData();
        toast.success(`Đã phê duyệt nghiệm thu dự án [${project.code}] sang Hoàn thành!`);
      } else if (pendingConfirm.kind === 'delete_project') {
        const { project } = pendingConfirm;
        await apiFetch(`/api/kaizen/projects/${project.id}`, { method: 'DELETE' });
        if (detailProjectId === project.id) setDetailProjectId(null);
        await loadData();
        toast.success(`Đã xóa dự án ${project.code}.`);
      } else if (pendingConfirm.kind === 'delete_task') {
        const { projectId, task } = pendingConfirm;
        await apiFetch(`/api/kaizen/projects/${projectId}/tasks/${task.id}`, {
          method: 'DELETE',
        });
        await loadData();
        toast.success(`Đã xóa công việc "${task.title}".`);
      } else if (pendingConfirm.kind === 'approve_report') {
        const { report } = pendingConfirm;
        setBusyReportId(report.id);
        try {
          const updated = await apiFetch<KaizenReportDocumentItem>(
            `/api/kaizen/reports/${report.id}/approve`,
            { method: 'POST' },
          );
          await loadData();
          toast.success(
            `Đã phê duyệt báo cáo "${updated.title}" sang Hoàn thành — có thể chuyển Vector hóa sang Kho Tri Thức!`,
          );
        } finally {
          setBusyReportId(null);
        }
      } else if (pendingConfirm.kind === 'delete_report') {
        const { report } = pendingConfirm;
        await apiFetch(`/api/kaizen/reports/${report.id}`, { method: 'DELETE' });
        if (viewingReport?.id === report.id) setViewingReport(null);
        await loadData();
        toast.success(`Đã xóa báo cáo "${report.title}".`);
      }
      setPendingConfirm(null);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setConfirmBusy(false);
    }
  };

  const renderScopeChips = (p: KaizenProjectItem) => {
    const chips: string[] = [];
    if (p.product_group) {
      chips.push(`Nhóm ${p.product_group.code}`);
    }
    if (p.linked_products && p.linked_products.length > 0) {
      const codes = p.linked_products.slice(0, 2).map((lp) => lp.code).join(', ');
      chips.push(
        p.linked_products.length > 2
          ? `${codes} +${p.linked_products.length - 2}`
          : codes,
      );
    }
    return chips;
  };

  return (
    <div className="space-y-5" ref={menuContainerRef}>
      {/* Header & Dải 4 thẻ KPI Pastel XBuddy */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-[22px] leading-7 font-bold tracking-[-0.015em] text-[#101828]">
            Dự Án &amp; Chương Trình Cải Tiến
          </h1>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => loadData()}
              disabled={loading}
              className="vico-btn-secondary min-h-[44px] md:min-h-0 inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Làm mới
            </button>

            {canManageKaizen && mainTab === 'reports' && (
              <button
                type="button"
                onClick={() => openCreateReportModal()}
                disabled={projects.length === 0}
                className="vico-btn-primary min-h-[44px] md:min-h-0 inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold"
              >
                <FilePlus2 className="w-3.5 h-3.5" />
                <span>Báo cáo Dự án</span>
              </button>
            )}

            {canManageKaizen && mainTab === 'projects' && (
              <button
                type="button"
                onClick={openCreateProjectModal}
                className="vico-btn-primary min-h-[44px] md:min-h-0 inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Tạo Dự án mới</span>
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-xl border border-slate-200 bg-white p-3.5">
            <div className="text-[11px] font-semibold text-[#667085]">Dự án Tạo mới</div>
            <div className="text-xl font-bold text-[#101828] mt-1">{kpiCounts.newCnt}</div>
          </div>
          <div className="rounded-xl border border-indigo-200 bg-[#EEF2FF]/60 p-3.5">
            <div className="text-[11px] font-semibold text-indigo-800">Đang triển khai</div>
            <div className="text-xl font-bold text-[#4F46E5] mt-1">{kpiCounts.inProgCnt}</div>
          </div>
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3.5">
            <div className="text-[11px] font-semibold text-emerald-800">Dự án Hoàn thành</div>
            <div className="text-xl font-bold text-emerald-700 mt-1">{kpiCounts.doneCnt}</div>
          </div>
          <div className="rounded-xl border border-amber-200 bg-[#FFFAEB] p-3.5">
            <div className="text-[11px] font-semibold text-amber-900">Báo cáo &amp; Tri thức</div>
            <div className="text-xl font-bold text-amber-900 mt-1 whitespace-normal break-words leading-snug">
              {allReports.length}{' '}
              <span className="text-xs font-semibold text-amber-700">
                ({kpiCounts.pendingReports} chờ duyệt · {kpiCounts.vectorizedReports} đã Vector)
              </span>
            </div>
          </div>
        </div>

        {/* Underline Tabs: Tab 1 (Tổng hợp Dự án) & Tab 2 (Báo cáo Dự án) */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-[#EAECF0]">
          <div className="flex items-center gap-6 overflow-x-auto no-scrollbar">
            <button
              type="button"
              onClick={() => setMainTab('projects')}
              className={`shrink-0 min-h-[44px] md:min-h-0 flex items-center gap-1.5 pb-2.5 -mb-px border-b-2 text-[13.5px] whitespace-nowrap transition-colors ${
                mainTab === 'projects'
                  ? 'border-[#4F46E5] text-[#4F46E5] font-semibold'
                  : 'border-transparent text-[#667085] hover:text-[#101828] font-medium'
              }`}
            >
              <Kanban className="w-4 h-4 shrink-0" />
              Tổng hợp Dự án ({projects.length})
            </button>

            <button
              type="button"
              onClick={() => setMainTab('reports')}
              className={`shrink-0 min-h-[44px] md:min-h-0 flex items-center gap-1.5 pb-2.5 -mb-px border-b-2 text-[13.5px] whitespace-nowrap transition-colors ${
                mainTab === 'reports'
                  ? 'border-[#4F46E5] text-[#4F46E5] font-semibold'
                  : 'border-transparent text-[#667085] hover:text-[#101828] font-medium'
              }`}
            >
              <FileText className="w-4 h-4 shrink-0" />
              Quản lý Báo cáo Dự án ({allReports.length})
              {kpiCounts.pendingReports > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-amber-500 text-white text-[10px] font-semibold">
                  {kpiCounts.pendingReports} chờ duyệt
                </span>
              )}
            </button>
          </div>

          {mainTab === 'projects' && (
            <div className="inline-flex items-center rounded-lg border border-[#EAECF0] bg-white p-0.5 mb-1.5 shrink-0 self-start sm:self-auto">
              <button
                type="button"
                onClick={() => setViewMode('kanban')}
                className={`min-h-[44px] md:min-h-0 inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-semibold transition ${
                  viewMode === 'kanban'
                    ? 'bg-[#4F46E5] text-white'
                    : 'text-[#667085] hover:text-[#101828]'
                }`}
              >
                <Kanban className="w-3.5 h-3.5" />
                Kanban
              </button>
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className={`min-h-[44px] md:min-h-0 inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-semibold transition ${
                  viewMode === 'list'
                    ? 'bg-[#4F46E5] text-white'
                    : 'text-[#667085] hover:text-[#101828]'
                }`}
              >
                <List className="w-3.5 h-3.5" />
                Danh sách
              </button>
            </div>
          )}
        </div>
      </div>

      {/* =====================================================================
          TAB 1: TỔNG HỢP DỰ ÁN (KANBAN 3 CỘT HOẶC DẠNG DANH SÁCH + BỘ LỌC)
         ===================================================================== */}
      {mainTab === 'projects' && (
        <div className="space-y-4 text-xs">
          {/* Thanh Bộ Lọc Dự Án */}
          <div className="bg-white rounded-xl border border-[#EAECF0] p-3.5 grid grid-cols-1 md:grid-cols-12 gap-2.5 items-center">
            <div className="md:col-span-5 relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-[15px] md:top-2.5" />
              <input
                value={projSearchQ}
                onChange={(e) => setProjSearchQ(e.target.value)}
                placeholder="Tìm theo tên dự án, mã dự án, nội dung, ghi chú, mã SP..."
                className="w-full border border-[#D0D5DD] rounded-lg pl-8 pr-3 py-1.5 text-xs"
              />
            </div>

            <div className="md:col-span-2">
              <select
                value={projStatusFilter}
                onChange={(e) => setProjStatusFilter(e.target.value)}
                className="w-full border border-[#D0D5DD] rounded-lg px-2.5 py-1.5 bg-white text-xs"
              >
                <option value="ALL">Tất cả trạng thái</option>
                <option value="NEW">Tạo mới</option>
                <option value="IN_PROGRESS">Đang triển khai</option>
                <option value="COMPLETED">Hoàn thành</option>
              </select>
            </div>

            <div className="md:col-span-2">
              <select
                value={projOwnerFilter}
                onChange={(e) => setProjOwnerFilter(e.target.value)}
                className="w-full border border-[#D0D5DD] rounded-lg px-2.5 py-1.5 bg-white text-xs"
              >
                <option value="ALL">Tất cả phụ trách</option>
                {ownerOptions.map((ow) => (
                  <option key={ow} value={ow}>
                    {ow}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-3">
              <select
                value={projScopeFilter}
                onChange={(e) => setProjScopeFilter(e.target.value)}
                className="w-full border border-[#D0D5DD] rounded-lg px-2.5 py-1.5 bg-white text-xs"
              >
                <option value="ALL">Tất cả Nhóm SP / Sản phẩm</option>
                {productGroups.length > 0 && (
                  <optgroup label="Nhóm sản phẩm">
                    {productGroups.map((g) => (
                      <option key={`g-${g.id}`} value={`GRP:${g.id}`}>
                        Nhóm {g.code} — {g.name}
                      </option>
                    ))}
                  </optgroup>
                )}
                {products.length > 0 && (
                  <optgroup label="Sản phẩm cụ thể">
                    {products.map((p) => (
                      <option key={`p-${p.id}`} value={`PROD:${p.id}`}>
                        {p.code} — {p.name}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </div>
          </div>

          {/* Kiểu xem 1: KANBAN 3 CỘT */}
          {viewMode === 'kanban' && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-start">
              {PROJECT_COLUMNS.map((col) => {
                const colProjects = filteredProjects.filter(
                  (p) => normalizeProjectStatus(p.status) === col.key,
                );
                return (
                  <div
                    key={col.key}
                    className={`bg-[#F8F9FB] rounded-xl border border-[#EAECF0] border-t-4 ${col.headerBorderCls} p-3 space-y-3 min-h-[420px]`}
                  >
                    <div className="flex items-center justify-between px-1">
                      <div className="flex items-center gap-2">
                        <span className={`w-2 h-2 rounded-full ${col.dotCls}`} />
                        <h3 className="font-bold text-[13px] text-[#101828]">{col.label}</h3>
                      </div>
                      <span className="px-2 py-0.5 rounded-full bg-white border border-[#EAECF0] text-[11px] font-bold text-[#475467]">
                        {colProjects.length}
                      </span>
                    </div>

                    {colProjects.length === 0 ? (
                      <div className="rounded-lg border border-dashed border-slate-200 bg-white/60 py-10 text-center text-xs text-slate-400">
                        Trống
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        {colProjects.map((p) => {
                          const totalTasks = (p.tasks || []).length;
                          const doneTasks = (p.tasks || []).filter(
                            (t) => t.status === 'COMPLETED',
                          ).length;
                          const taskPct =
                            totalTasks > 0 ? Math.round((doneTasks * 100) / totalTasks) : 0;
                          const scopeChips = renderScopeChips(p);
                          const normSt = normalizeProjectStatus(p.status);

                          return (
                            <div
                              key={p.id}
                              onClick={() => setDetailProjectId(p.id)}
                              className="cursor-pointer bg-white rounded-xl border border-[#EAECF0] hover:border-[#4F46E5] p-3.5 shadow-2xs transition space-y-2.5"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <span className="font-mono text-[11px] font-bold text-[#4F46E5] bg-[#EEF2FF] px-2 py-0.5 rounded">
                                  {p.code}
                                </span>
                                {canModifyProject(p) && (
                                  <div
                                    className="relative"
                                    onClick={(e) => e.stopPropagation()}
                                  >
                                    <button
                                      type="button"
                                      aria-label={`Thao tác dự án ${p.code}`}
                                      aria-expanded={openMenuKey === `kanban-${p.id}`}
                                      onClick={() =>
                                        setOpenMenuKey((prev) =>
                                          prev === `kanban-${p.id}` ? null : `kanban-${p.id}`,
                                        )
                                      }
                                      className="min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:p-1.5 inline-flex items-center justify-center rounded-md border border-slate-200 bg-white hover:bg-slate-100 text-slate-600"
                                      title="Thao tác"
                                    >
                                      <MoreHorizontal className="w-3.5 h-3.5" />
                                    </button>
                                    {openMenuKey === `kanban-${p.id}` && (
                                      <div
                                        role="menu"
                                        className="absolute right-0 mt-1 w-40 rounded-xl border p-1 z-30 space-y-0.5"
                                        style={{
                                          backgroundColor: 'var(--vico-bg-surface)',
                                          borderColor: 'var(--vico-border)',
                                          boxShadow: 'var(--vico-shadow-md)',
                                        }}
                                      >
                                        <button
                                          type="button"
                                          role="menuitem"
                                          onClick={() => {
                                            setOpenMenuKey(null);
                                            openEditProjectModal(p);
                                          }}
                                          className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2"
                                        >
                                          <Edit3 className="w-3.5 h-3.5 text-[#4F46E5]" />
                                          <span>Sửa</span>
                                        </button>
                                        <button
                                          type="button"
                                          role="menuitem"
                                          onClick={() => {
                                            setOpenMenuKey(null);
                                            handleDeleteProject(p);
                                          }}
                                          className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center gap-2"
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                          <span>Xóa</span>
                                        </button>
                                      </div>
                                    )}
                                  </div>
                                )}
                              </div>

                              <div>
                                <div className="font-bold text-[13px] text-[#101828] whitespace-normal break-words leading-snug">
                                  {p.name}
                                </div>
                                {p.problem_statement && (
                                  <p className="text-[11.5px] text-[#667085] whitespace-normal break-words leading-snug mt-1">
                                    {p.problem_statement}
                                  </p>
                                )}
                              </div>

                              {scopeChips.length > 0 && (
                                <div className="flex flex-wrap gap-1">
                                  {scopeChips.map((ch) => (
                                    <span
                                      key={ch}
                                      className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-mono text-[10.5px]"
                                    >
                                      {ch}
                                    </span>
                                  ))}
                                </div>
                              )}

                              {/* Tiến độ Task nhỏ */}
                              <div className="space-y-1 pt-0.5">
                                <div className="flex items-center justify-between text-[11px] text-[#475467]">
                                  <span className="inline-flex items-center gap-1 font-medium">
                                    <CheckSquare className="w-3.5 h-3.5 text-[#4F46E5]" />
                                    Task: {doneTasks}/{totalTasks} hoàn thành
                                  </span>
                                  <span className="inline-flex items-center gap-1 text-slate-500">
                                    <FileText className="w-3.5 h-3.5 text-slate-400" />
                                    {p.reports.length} báo cáo
                                  </span>
                                </div>
                                {totalTasks > 0 && (
                                  <div className="w-full h-1.5 rounded-full bg-slate-100 overflow-hidden">
                                    <div
                                      className="h-full bg-[#4F46E5] rounded-full transition-all"
                                      style={{ width: `${taskPct}%` }}
                                    />
                                  </div>
                                )}
                              </div>

                              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-[11px] text-[#667085]">
                                <span className="inline-flex items-center gap-1 font-medium text-[#344054] whitespace-normal break-words leading-snug">
                                  <User className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                  <span>{p.owner_name || '—'}</span>
                                </span>
                                {(p.start_date || p.end_date) && (
                                  <span className="inline-flex items-center gap-1 font-mono text-[10.5px]">
                                    <Calendar className="w-3 h-3 text-slate-400 shrink-0" />
                                    {p.start_date || '…'} → {p.end_date || '…'}
                                  </span>
                                )}
                              </div>

                              {/* Nút chuyển nhanh trạng thái / Phê duyệt trên thẻ Kanban */}
                              <div
                                className="flex flex-wrap items-center gap-1.5 pt-1"
                                onClick={(e) => e.stopPropagation()}
                              >
                                {normSt === 'NEW' && canManageKaizen && (
                                  <button
                                    type="button"
                                    onClick={() => handleQuickChangeProjectStatus(p, 'IN_PROGRESS')}
                                    className="min-h-[44px] md:min-h-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#EEF2FF] hover:bg-indigo-100 text-[#4F46E5] font-semibold text-[11px]"
                                  >
                                    <PlayCircle className="w-3.5 h-3.5" />
                                    Bắt đầu triển khai
                                  </button>
                                )}
                                {normSt === 'IN_PROGRESS' && canApproveKaizen && (
                                  <button
                                    type="button"
                                    onClick={() => handleQuickChangeProjectStatus(p, 'COMPLETED')}
                                    className="min-h-[44px] md:min-h-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-[11px]"
                                  >
                                    <ShieldCheck className="w-3.5 h-3.5" />
                                    Phê duyệt Hoàn thành
                                  </button>
                                )}
                                {normSt === 'COMPLETED' && p.approved_by && (
                                  <span className="text-[10.5px] text-emerald-700 font-medium">
                                    ✓ Duyệt bởi: {p.approved_by}
                                  </span>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Kiểu xem 2: DẠNG DANH SÁCH (LIST TABLE / MOBILE CARD VIEW) */}
          {viewMode === 'list' && (
            isMobile ? (
              <div className="space-y-3">
                {filteredProjects.length === 0 ? (
                  <div className="bg-white rounded-xl border border-[#EAECF0] py-10 text-center text-xs text-slate-400">
                    Không có dự án nào khớp với bộ lọc hiện tại.
                  </div>
                ) : (
                  filteredProjects.map((p) => {
                    const normSt = normalizeProjectStatus(p.status);
                    const colMeta =
                      PROJECT_COLUMNS.find((c) => c.key === normSt) || PROJECT_COLUMNS[0];
                    const totalTasks = (p.tasks || []).length;
                    const doneTasks = (p.tasks || []).filter(
                      (t) => t.status === 'COMPLETED',
                    ).length;
                    const chips = renderScopeChips(p);

                    return (
                      <div
                        key={p.id}
                        className="bg-white rounded-xl border border-[#EAECF0] p-3.5 space-y-2.5 text-xs shadow-2xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono font-bold text-[#4F46E5] bg-[#EEF2FF] px-2 py-0.5 rounded">
                            {p.code}
                          </span>
                          <span
                            className={`inline-flex items-center px-2.5 py-0.5 rounded-full border text-[11px] font-semibold ${colMeta.badgeCls}`}
                          >
                            {colMeta.label}
                          </span>
                        </div>

                        <div className="font-bold text-sm text-[#101828] whitespace-normal break-words leading-snug">
                          {p.name}
                        </div>
                        {p.problem_statement && (
                          <div className="text-[11.5px] text-[#667085] whitespace-normal break-words leading-snug">
                            {p.problem_statement}
                          </div>
                        )}

                        {chips.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {chips.map((ch) => (
                              <span
                                key={ch}
                                className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-mono text-[10.5px] whitespace-normal break-words leading-snug"
                              >
                                {ch}
                              </span>
                            ))}
                          </div>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#475467] pt-1">
                          <span className="inline-flex items-center gap-1 font-medium whitespace-normal break-words leading-snug">
                            <User className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            {p.owner_name || '—'}
                          </span>
                          <span className="font-mono text-slate-600">
                            Task {doneTasks}/{totalTasks} · {p.reports.length} báo cáo
                          </span>
                        </div>

                        {(p.start_date || p.end_date) && (
                          <div className="text-[11px] font-mono text-[#667085]">
                            {p.start_date || '—'} → {p.end_date || '—'}
                          </div>
                        )}

                        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100">
                          <button
                            type="button"
                            onClick={() => setDetailProjectId(p.id)}
                            className="vico-btn-secondary min-h-[44px] flex-1 px-3 py-1.5 rounded-lg font-semibold"
                          >
                            Chi tiết
                          </button>
                          {normSt !== 'COMPLETED' && canApproveKaizen && (
                            <button
                              type="button"
                              onClick={() => handleQuickChangeProjectStatus(p, 'COMPLETED')}
                              className="min-h-[44px] inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                            >
                              <ShieldCheck className="w-3.5 h-3.5" />
                              Duyệt
                            </button>
                          )}
                          {canModifyProject(p) && (
                            <>
                              <button
                                type="button"
                                onClick={() => openEditProjectModal(p)}
                                className="min-h-[44px] inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-700 font-semibold"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                                Sửa
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteProject(p)}
                                aria-label={`Xóa ${p.code}`}
                                className="min-h-[44px] inline-flex items-center justify-center px-3 py-1.5 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 font-semibold"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            ) : (
            <div className="bg-white rounded-xl border border-[#EAECF0] overflow-hidden shadow-2xs">
              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse text-left">
                  <thead>
                    <tr className="bg-slate-100/90 text-slate-700 border-b border-slate-200">
                      <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">Mã DA</th>
                      <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">Tên dự án</th>
                      <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">Phạm vi</th>
                      <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">Phụ trách</th>
                      <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">Trạng thái</th>
                      <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">Tiến độ Task</th>
                      <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">Báo cáo</th>
                      <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">Thời gian</th>
                      <th className="py-2.5 px-3.5 font-semibold text-right whitespace-nowrap sticky right-0 z-20 bg-slate-100 dark:bg-[#1E2430] border-l border-slate-200/80 shadow-[-4px_0_8px_-4px_rgba(15,23,42,0.08)]">
                        Thao tác
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredProjects.length === 0 ? (
                      <tr>
                        <td colSpan={9} className="py-10 text-center text-slate-400">
                          Không có dự án nào khớp với bộ lọc hiện tại.
                        </td>
                      </tr>
                    ) : (
                      filteredProjects.map((p) => {
                        const normSt = normalizeProjectStatus(p.status);
                        const colMeta =
                          PROJECT_COLUMNS.find((c) => c.key === normSt) || PROJECT_COLUMNS[0];
                        const totalTasks = (p.tasks || []).length;
                        const doneTasks = (p.tasks || []).filter(
                          (t) => t.status === 'COMPLETED',
                        ).length;
                        const chips = renderScopeChips(p);
                        const scopeStr = chips.join(', ') || 'Toàn nhà máy';

                        return (
                          <tr
                            key={p.id}
                            onClick={() => setDetailProjectId(p.id)}
                            className="hover:bg-slate-50/80 cursor-pointer transition-colors"
                          >
                            <td className="py-2.5 px-3.5 font-mono font-bold text-[#4F46E5] whitespace-nowrap">
                              {p.code}
                            </td>
                            <td
                              className="py-2.5 px-3.5 font-bold text-[#101828] min-w-[200px] whitespace-normal break-words leading-snug"
                              title={
                                p.problem_statement ? `${p.name} — ${p.problem_statement}` : p.name
                              }
                            >
                              {p.name}
                            </td>
                            <td
                              className="py-2.5 px-3.5 font-mono text-[11px] text-slate-600 min-w-[140px] whitespace-normal break-words leading-snug"
                              title={scopeStr}
                            >
                              {scopeStr}
                            </td>
                            <td className="py-2.5 px-3.5 font-medium text-[#344054] whitespace-normal break-words leading-snug">
                              {p.owner_name || '—'}
                            </td>
                            <td
                              className="py-2.5 px-3.5 whitespace-nowrap"
                              title={
                                normSt === 'COMPLETED' && p.approved_by
                                  ? `Duyệt: ${p.approved_by}`
                                  : undefined
                              }
                            >
                              <span
                                className={`inline-flex items-center px-2.5 py-0.5 rounded-full border text-[11px] font-semibold ${colMeta.badgeCls}`}
                              >
                                {colMeta.label}
                              </span>
                            </td>
                            <td className="py-2.5 px-3.5 whitespace-nowrap">
                              <span className="font-mono font-semibold text-[#344054]">
                                {doneTasks}/{totalTasks}
                              </span>{' '}
                              <span className="text-slate-500">hoàn thành</span>
                            </td>
                            <td className="py-2.5 px-3.5 whitespace-nowrap">
                              <span className="font-semibold text-[#344054]">
                                {p.reports.length}
                              </span>{' '}
                              báo cáo
                            </td>
                            <td className="py-2.5 px-3.5 font-mono text-[11px] text-[#667085] whitespace-nowrap">
                              {p.start_date || '—'} → {p.end_date || '—'}
                            </td>
                            <td
                              className={`py-2.5 px-3.5 text-right whitespace-nowrap sticky right-0 bg-white dark:bg-[#161B26] border-l border-slate-200/80 shadow-[-4px_0_8px_-4px_rgba(15,23,42,0.08)] ${
                                openMenuKey === `proj-list-${p.id}` ? 'z-40' : 'z-10'
                              }`}
                              onClick={(e) => e.stopPropagation()}
                            >
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setDetailProjectId(p.id)}
                                  className="vico-btn-secondary px-2.5 py-1 rounded-md font-semibold"
                                >
                                  Chi tiết
                                </button>
                                {((normSt !== 'COMPLETED' && canApproveKaizen) || canModifyProject(p)) && (
                                  <div className="relative">
                                    <button
                                      type="button"
                                      aria-label={`Thao tác dự án ${p.code}`}
                                      aria-expanded={openMenuKey === `proj-list-${p.id}`}
                                      onClick={() =>
                                        setOpenMenuKey((prev) =>
                                          prev === `proj-list-${p.id}` ? null : `proj-list-${p.id}`,
                                        )
                                      }
                                      className="vico-btn-secondary min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 px-2 py-1 rounded-md inline-flex items-center justify-center"
                                      title="Thao tác khác"
                                    >
                                      <MoreHorizontal className="w-3.5 h-3.5" />
                                    </button>
                                    {openMenuKey === `proj-list-${p.id}` && (
                                      <div
                                        role="menu"
                                        className="absolute right-0 mt-1 w-44 rounded-xl border p-1 z-30 space-y-0.5 text-left"
                                        style={{
                                          backgroundColor: 'var(--vico-bg-surface)',
                                          borderColor: 'var(--vico-border)',
                                          boxShadow: 'var(--vico-shadow-md)',
                                        }}
                                      >
                                        {normSt !== 'COMPLETED' && canApproveKaizen && (
                                          <button
                                            type="button"
                                            role="menuitem"
                                            onClick={() => {
                                              setOpenMenuKey(null);
                                              handleQuickChangeProjectStatus(p, 'COMPLETED');
                                            }}
                                            className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 flex items-center gap-2"
                                          >
                                            <ShieldCheck className="w-3.5 h-3.5" />
                                            <span>Duyệt Hoàn thành</span>
                                          </button>
                                        )}
                                        {canModifyProject(p) && (
                                          <button
                                            type="button"
                                            role="menuitem"
                                            onClick={() => {
                                              setOpenMenuKey(null);
                                              openEditProjectModal(p);
                                            }}
                                            className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2"
                                          >
                                            <Edit3 className="w-3.5 h-3.5 text-[#4F46E5]" />
                                            <span>Sửa</span>
                                          </button>
                                        )}
                                        {canModifyProject(p) && (
                                          <button
                                            type="button"
                                            role="menuitem"
                                            onClick={() => {
                                              setOpenMenuKey(null);
                                              handleDeleteProject(p);
                                            }}
                                            className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center gap-2"
                                          >
                                            <Trash2 className="w-3.5 h-3.5" />
                                            <span>Xóa</span>
                                          </button>
                                        )}
                                      </div>
                                    )}
                                  </div>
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
            </div>
            )
          )}
        </div>
      )}

      {/* =====================================================================
          TAB 2: QUẢN LÝ BÁO CÁO DỰ ÁN DẠNG BẢNG + BỘ LỌC + VECTOR HÓA / CẬP NHẬT KB
         ===================================================================== */}
      {mainTab === 'reports' && (
        <div className="space-y-4 text-xs">
          {/* Bộ lọc Báo cáo Dự án */}
          <div className="bg-white rounded-xl border border-[#EAECF0] p-3.5 grid grid-cols-1 md:grid-cols-12 gap-2.5 items-center">
            <div className="md:col-span-4 relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-[15px] md:top-2.5" />
              <input
                value={repSearchQ}
                onChange={(e) => setRepSearchQ(e.target.value)}
                placeholder="Tìm theo tiêu đề báo cáo, nội dung, dự án, mã KB..."
                className="w-full border border-[#D0D5DD] rounded-lg pl-8 pr-3 py-1.5 text-xs"
              />
            </div>

            <div className="md:col-span-3">
              <select
                value={repProjectFilter}
                onChange={(e) => setRepProjectFilter(e.target.value)}
                className="w-full border border-[#D0D5DD] rounded-lg px-2.5 py-1.5 bg-white text-xs"
              >
                <option value="ALL">Tất cả Dự án ({projects.length})</option>
                {projects.map((p) => (
                  <option key={p.id} value={String(p.id)}>
                    [{p.code}] {p.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-2">
              <select
                value={repStatusFilter}
                onChange={(e) => setRepStatusFilter(e.target.value)}
                className="w-full border border-[#D0D5DD] rounded-lg px-2.5 py-1.5 bg-white text-xs"
              >
                <option value="ALL">Mọi trạng thái duyệt</option>
                <option value="PENDING_APPROVAL">Chờ duyệt</option>
                <option value="COMPLETED">Hoàn thành</option>
              </select>
            </div>

            <div className="md:col-span-3 flex items-center gap-2">
              <Filter className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <select
                value={repKbFilter}
                onChange={(e) => setRepKbFilter(e.target.value)}
                className="w-full border border-[#D0D5DD] rounded-lg px-2.5 py-1.5 bg-white text-xs"
              >
                <option value="ALL">Mọi trạng thái Vector Kho Tri Thức</option>
                <option value="VECTORIZED">Đã chuyển Vector Kho Tri Thức</option>
                <option value="NOT_VECTORIZED">Chưa Vector hóa</option>
              </select>
            </div>
          </div>

          {/* Bảng Quản lý Báo cáo Dự án */}
          {isMobile ? (
            <div className="space-y-3">
              {filteredReports.length === 0 ? (
                <div className="bg-white rounded-xl border border-[#EAECF0] py-10 text-center text-xs text-slate-400">
                  Chưa có báo cáo dự án nào khớp với bộ lọc hiện tại.
                </div>
              ) : (
                filteredReports.map((rep) => {
                  const isApproved = rep.status === 'COMPLETED';
                  const isBusy = busyReportId === rep.id;
                  return (
                    <div
                      key={rep.id}
                      className="bg-white rounded-xl border border-[#EAECF0] p-3.5 space-y-2.5 text-xs shadow-2xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => setDetailProjectId(rep.kaizen_project_id)}
                          className="vico-hit font-mono font-bold text-[#4F46E5] hover:underline"
                        >
                          {rep.project_code || `#${rep.kaizen_project_id}`}
                        </button>
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border text-[11px] font-semibold ${
                            isApproved
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-amber-50 text-amber-800 border-amber-200'
                          }`}
                        >
                          {isApproved ? (
                            <CheckCircle2 className="w-3 h-3" />
                          ) : (
                            <Clock className="w-3 h-3" />
                          )}
                          {formatKaizenReportStatus(rep.status)}
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={() => setViewingReport(rep)}
                        className="vico-hit font-bold text-sm text-[#101828] hover:text-[#4F46E5] text-left whitespace-normal break-words leading-snug block w-full"
                      >
                        {rep.title}
                      </button>

                      <div className="text-[#344054] whitespace-normal break-words leading-snug">
                        <span className="font-semibold text-slate-500">Dự án: </span>
                        {rep.project_name || '—'}
                      </div>

                      {rep.original_filename && (
                        <div className="inline-flex items-start gap-1.5 px-2.5 py-1 rounded bg-slate-100 text-slate-700 font-mono text-[11px] max-w-full">
                          <Paperclip className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                          <span className="whitespace-normal break-all leading-snug">
                            {rep.original_filename}
                          </span>
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        {rep.kb_entry_id ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#EEF2FF] text-[#4F46E5] border border-indigo-200 font-mono font-bold text-[10.5px]">
                            <Sparkles className="w-3 h-3" />
                            {rep.kb_doc_code || `KB#${rep.kb_entry_id}`}
                          </span>
                        ) : (
                          <span className="text-slate-400">Chưa Vector hóa</span>
                        )}
                        <span className="font-mono text-[#667085]">
                          {new Date(rep.created_at).toLocaleDateString('vi-VN')}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100">
                        <button
                          type="button"
                          onClick={() => setViewingReport(rep)}
                          className="vico-btn-secondary min-h-[44px] flex-1 px-3 py-1.5 rounded-lg font-semibold"
                        >
                          Đọc
                        </button>
                        {!isApproved && canApproveKaizen && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleApproveReport(rep)}
                            className="min-h-[44px] inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold disabled:opacity-50"
                          >
                            <ShieldCheck className="w-3.5 h-3.5" />
                            Duyệt
                          </button>
                        )}
                        {isApproved && canVectorizeReport && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleVectorizeOrUpdateKb(rep)}
                            className="min-h-[44px] inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-lg bg-[#EEF2FF] border border-indigo-200 text-[#4F46E5] font-semibold disabled:opacity-50"
                          >
                            <Sparkles className="w-3.5 h-3.5" />
                            {rep.kb_entry_id ? 'Cập nhật KB' : 'Vector hóa'}
                          </button>
                        )}
                        {canModifyReport(rep) && (
                          <>
                            <button
                              type="button"
                              onClick={() => openEditReportModal(rep)}
                              className="min-h-[44px] inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-700 font-semibold"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                              Sửa
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteReport(rep)}
                              aria-label={`Xóa báo cáo ${rep.title}`}
                              className="min-h-[44px] inline-flex items-center justify-center px-3 py-1.5 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 font-semibold"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          ) : (
          <div className="bg-white rounded-xl border border-[#EAECF0] overflow-hidden shadow-2xs">
            <div className="overflow-x-auto">
              <table className="vico-table-fit w-full text-xs border-collapse text-left">
                <thead>
                  <tr className="bg-slate-100/90 text-slate-700 border-b border-slate-200">
                    <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">
                      Tiêu đề Báo cáo
                    </th>
                    <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">Tệp đính kèm</th>
                    <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">Mã DA</th>
                    <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">Tên dự án</th>
                    <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">
                      Trạng thái duyệt
                    </th>
                    <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">
                      Kho Tri Thức (Vector)
                    </th>
                    <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">Ngày tạo</th>
                    <th className="py-2.5 px-3.5 font-semibold text-right whitespace-nowrap sticky right-0 z-20 bg-slate-100 dark:bg-[#1E2430] border-l border-slate-200/80 shadow-[-4px_0_8px_-4px_rgba(15,23,42,0.08)]">
                      Thao tác
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredReports.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-10 text-center text-slate-400">
                        Chưa có báo cáo dự án nào khớp với bộ lọc hiện tại.
                      </td>
                    </tr>
                  ) : (
                    filteredReports.map((rep) => {
                      const isApproved = rep.status === 'COMPLETED';
                      const isBusy = busyReportId === rep.id;
                      return (
                        <tr key={rep.id} className="hover:bg-slate-50/80 transition-colors">
                          <td
                            className="py-2.5 px-3.5 min-w-[200px] whitespace-normal break-words leading-snug"
                            title={
                              rep.report_content
                                ? `${rep.title} — ${rep.report_content}`
                                : rep.title
                            }
                          >
                            <button
                              type="button"
                              onClick={() => setViewingReport(rep)}
                              className="vico-hit font-bold text-[#101828] hover:text-[#4F46E5] text-left whitespace-normal break-words leading-snug block"
                            >
                              {rep.title}
                            </button>
                          </td>

                          <td
                            className="py-2.5 px-3.5 min-w-[140px] whitespace-normal break-words leading-snug"
                            title={rep.original_filename || undefined}
                          >
                            {rep.original_filename ? (
                              <span className="inline-flex items-start gap-1 px-2 py-0.5 rounded bg-slate-100 text-slate-600 font-mono text-[10.5px]">
                                <Paperclip className="w-3 h-3 shrink-0 mt-0.5" />
                                <span className="whitespace-normal break-all leading-snug">
                                  {rep.original_filename}
                                </span>
                              </span>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>

                          <td className="py-2.5 px-3.5 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => setDetailProjectId(rep.kaizen_project_id)}
                              className="vico-hit font-mono font-bold text-[#4F46E5] hover:underline"
                            >
                              {rep.project_code || `#${rep.kaizen_project_id}`}
                            </button>
                          </td>

                          <td
                            className="py-2.5 px-3.5 text-[#344054] min-w-[160px] whitespace-normal break-words leading-snug"
                            title={
                              rep.project_owner_name
                                ? `${rep.project_name || '—'} (PT: ${rep.project_owner_name})`
                                : rep.project_name || undefined
                            }
                          >
                            {rep.project_name || '—'}
                          </td>

                          <td
                            className="py-2.5 px-3.5 whitespace-nowrap"
                            title={rep.approved_by ? `Duyệt: ${rep.approved_by}` : undefined}
                          >
                            <span
                              className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border text-[11px] font-semibold ${
                                isApproved
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : 'bg-amber-50 text-amber-800 border-amber-200'
                              }`}
                            >
                              {isApproved ? (
                                <CheckCircle2 className="w-3 h-3" />
                              ) : (
                                <Clock className="w-3 h-3" />
                              )}
                              {formatKaizenReportStatus(rep.status)}
                            </span>
                          </td>

                          <td
                            className="py-2.5 px-3.5 whitespace-nowrap"
                            title={
                              rep.vectorized_at
                                ? `Vector hóa lúc: ${new Date(rep.vectorized_at).toLocaleString('vi-VN')}`
                                : undefined
                            }
                          >
                            {rep.kb_entry_id ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#EEF2FF] text-[#4F46E5] border border-indigo-200 font-mono font-bold text-[10.5px]">
                                <Sparkles className="w-3 h-3" />
                                {rep.kb_doc_code || `KB#${rep.kb_entry_id}`}
                              </span>
                            ) : (
                              <span className="text-[11px] text-slate-400">Chưa Vector hóa</span>
                            )}
                          </td>

                          <td className="py-2.5 px-3.5 font-mono text-[11px] text-[#667085] whitespace-nowrap">
                            {new Date(rep.created_at).toLocaleDateString('vi-VN')}
                          </td>

                          <td className={`py-2.5 px-3.5 text-right whitespace-nowrap sticky right-0 bg-white dark:bg-[#161B26] border-l border-slate-200/80 shadow-[-4px_0_8px_-4px_rgba(15,23,42,0.08)] ${openMenuKey === `rep-tab-${rep.id}` ? 'z-40' : 'z-10'}`}>
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => setViewingReport(rep)}
                                className="vico-btn-secondary px-2.5 py-1 rounded-md font-semibold"
                              >
                                Đọc
                              </button>

                              {((!isApproved && canApproveKaizen) ||
                                (isApproved && canVectorizeReport) ||
                                canModifyReport(rep)) && (
                                <div className="relative">
                                  <button
                                    type="button"
                                    aria-label={`Thao tác báo cáo ${rep.title}`}
                                    aria-expanded={openMenuKey === `rep-tab-${rep.id}`}
                                    onClick={() =>
                                      setOpenMenuKey((prev) =>
                                        prev === `rep-tab-${rep.id}` ? null : `rep-tab-${rep.id}`,
                                      )
                                    }
                                    className="vico-btn-secondary px-2 py-1 rounded-md inline-flex items-center"
                                    title="Thao tác"
                                  >
                                    <MoreHorizontal className="w-3.5 h-3.5" />
                                  </button>
                                  {openMenuKey === `rep-tab-${rep.id}` && (
                                    <div
                                      role="menu"
                                      className="absolute right-0 mt-1 w-48 rounded-xl border p-1 z-50 space-y-0.5 text-left"
                                      style={{
                                        backgroundColor: 'var(--vico-bg-surface)',
                                        borderColor: 'var(--vico-border)',
                                        boxShadow: 'var(--vico-shadow-md)',
                                      }}
                                    >
                                      {!isApproved && canApproveKaizen && (
                                        <button
                                          type="button"
                                          role="menuitem"
                                          disabled={isBusy}
                                          onClick={() => {
                                            setOpenMenuKey(null);
                                            handleApproveReport(rep);
                                          }}
                                          className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 flex items-center gap-2 disabled:opacity-50"
                                        >
                                          <ShieldCheck className="w-3.5 h-3.5" />
                                          <span>Duyệt Hoàn thành</span>
                                        </button>
                                      )}
                                      {isApproved && canVectorizeReport && (
                                        <button
                                          type="button"
                                          role="menuitem"
                                          disabled={isBusy}
                                          onClick={() => {
                                            setOpenMenuKey(null);
                                            handleVectorizeOrUpdateKb(rep);
                                          }}
                                          className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-semibold text-[#4F46E5] dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 flex items-center gap-2 disabled:opacity-50"
                                        >
                                          <Sparkles className="w-3.5 h-3.5" />
                                          <span>
                                            {rep.kb_entry_id
                                              ? 'Cập nhật Tri thức'
                                              : 'Vector hóa Tri thức'}
                                          </span>
                                        </button>
                                      )}
                                      {canModifyReport(rep) && (
                                        <button
                                          type="button"
                                          role="menuitem"
                                          onClick={() => {
                                            setOpenMenuKey(null);
                                            openEditReportModal(rep);
                                          }}
                                          className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2"
                                        >
                                          <Edit3 className="w-3.5 h-3.5 text-[#4F46E5]" />
                                          <span>Sửa</span>
                                        </button>
                                      )}
                                      {canModifyReport(rep) && (
                                        <button
                                          type="button"
                                          role="menuitem"
                                          onClick={() => {
                                            setOpenMenuKey(null);
                                            handleDeleteReport(rep);
                                          }}
                                          className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center gap-2"
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                          <span>Xóa</span>
                                        </button>
                                      )}
                                    </div>
                                  )}
                                </div>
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
          </div>
          )}

          {/* Trình đọc trực tiếp báo cáo đang chọn ở Tab 2 */}
          {viewingReport && (
            <div className="bg-white rounded-xl border border-[#EAECF0] p-4 space-y-3 shadow-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-bold text-[#101828]">
                  Xem Báo cáo: [{viewingReport.project_code}] {viewingReport.title}
                </div>
                <button
                  type="button"
                  onClick={() => setViewingReport(null)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                >
                  <X className="w-3.5 h-3.5" />
                  Đóng khung đọc
                </button>
              </div>
              <MarkdownDocViewer
                title={viewingReport.title}
                filename={viewingReport.original_filename}
                mimeType={viewingReport.mime_type}
                reportContent={viewingReport.report_content}
                extractedMarkdown={viewingReport.extracted_markdown}
                streamPath={
                  viewingReport.original_filename
                    ? `/api/kaizen/reports/${viewingReport.id}/content`
                    : null
                }
                driveWebLink={viewingReport.drive_web_link}
              />
            </div>
          )}
        </div>
      )}

      {/* =====================================================================
          MODAL / DRAWER CHI TIẾT DỰ ÁN: TASK NHỎ + DANH SÁCH BÁO CÁO CỦA DỰ ÁN
         ===================================================================== */}
      {detailProject && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-40 bg-slate-900/45 flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
        >
          <div className="bg-white rounded-2xl border border-[#EAECF0] shadow-2xl max-w-5xl w-full max-h-[92dvh] flex flex-col overflow-hidden">
            {/* Header chi tiết dự án */}
            <div className="px-4 sm:px-5 py-3.5 sm:py-4 bg-[#F8F9FB] border-b border-[#EAECF0] flex items-start justify-between gap-3 shrink-0">
              <div className="min-w-0 flex-1 flex flex-wrap items-start justify-between gap-2.5">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-bold text-[#4F46E5] bg-[#EEF2FF] px-2.5 py-0.5 rounded">
                      {detailProject.code}
                    </span>
                    <h2 className="text-base font-bold text-[#101828] whitespace-normal break-words leading-snug">
                      {detailProject.name}
                    </h2>
                    <span
                      className={`px-2.5 py-0.5 rounded-full border text-[11px] font-semibold ${
                        (
                          PROJECT_COLUMNS.find(
                            (c) => c.key === normalizeProjectStatus(detailProject.status),
                          ) || PROJECT_COLUMNS[0]
                        ).badgeCls
                      }`}
                    >
                      {formatKaizenStatus(normalizeProjectStatus(detailProject.status))}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-4 text-xs text-[#667085]">
                    <span>
                      Phụ trách: <strong className="text-[#101828]">{detailProject.owner_name || '—'}</strong>
                    </span>
                    <span>
                      Thời gian:{' '}
                      <strong className="font-mono text-[#344054]">
                        {detailProject.start_date || '—'} → {detailProject.end_date || '—'}
                      </strong>
                    </span>
                    {detailProject.approved_by && (
                      <span className="text-emerald-700 font-semibold">
                        ✓ Phê duyệt nghiệm thu: {detailProject.approved_by}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {canManageKaizen && normalizeProjectStatus(detailProject.status) === 'NEW' && (
                    <button
                      type="button"
                      onClick={() => handleQuickChangeProjectStatus(detailProject, 'IN_PROGRESS')}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#EEF2FF] hover:bg-indigo-100 text-[#4F46E5] text-xs font-semibold"
                    >
                      <PlayCircle className="w-3.5 h-3.5" />
                      Chuyển sang Đang triển khai
                    </button>
                  )}

                  {canApproveKaizen &&
                    normalizeProjectStatus(detailProject.status) !== 'COMPLETED' && (
                      <button
                        type="button"
                        onClick={() => handleQuickChangeProjectStatus(detailProject, 'COMPLETED')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        Phê duyệt Dự án Hoàn thành
                      </button>
                    )}

                  {canModifyProject(detailProject) && (
                    <button
                      type="button"
                      onClick={() => openEditProjectModal(detailProject)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#D0D5DD] bg-white hover:bg-slate-50 text-xs font-semibold text-[#344054]"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      Sửa thông tin
                    </button>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() => setDetailProjectId(null)}
                title="Đóng"
                aria-label="Đóng chi tiết dự án"
                className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 sm:h-8 sm:w-8 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-500 hover:text-slate-700 inline-flex items-center justify-center shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Body chi tiết dự án */}
            <div className="p-5 overflow-y-auto space-y-5 text-xs">
              {(detailProject.problem_statement || detailProject.notes) && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 bg-slate-50 rounded-xl border border-slate-200 p-3.5">
                  <div>
                    <div className="font-semibold text-slate-500 uppercase text-[10.5px] mb-1">
                      Nội dung dự án
                    </div>
                    <div className="text-[#101828] whitespace-pre-wrap">
                      {detailProject.problem_statement || '—'}
                    </div>
                  </div>
                  <div>
                    <div className="font-semibold text-slate-500 uppercase text-[10.5px] mb-1">
                      Ghi chú
                    </div>
                    <div className="text-[#344054] whitespace-pre-wrap">
                      {detailProject.notes || '—'}
                    </div>
                  </div>
                </div>
              )}

              {/* PHẦN 1: CÁC TASK NHỎ TRONG DỰ ÁN */}
              <div className="border border-[#EAECF0] rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="font-bold text-sm text-[#101828]">
                      1. Danh sách Công việc / Task nhỏ ({(detailProject.tasks || []).length})
                    </h3>
                    <p className="text-[11px] text-[#667085]">
                      Bấm vào ô trạng thái để chuyển nhanh giữa <strong>Đang triển khai</strong> và{' '}
                      <strong>Hoàn thành</strong>.
                    </p>
                  </div>
                </div>

                {canModifyProject(detailProject) && (
                  <form
                    onSubmit={handleAddTask}
                    className="grid grid-cols-1 md:grid-cols-12 gap-2 bg-[#F8F9FB] p-2.5 rounded-lg border border-slate-200"
                  >
                    <input
                      required
                      value={newTaskTitle}
                      onChange={(e) => setNewTaskTitle(e.target.value)}
                      placeholder="Tên công việc / task cần thực hiện *"
                      className="md:col-span-5 bg-white border border-[#D0D5DD] rounded-lg px-2.5 py-1.5"
                    />
                    <input
                      value={newTaskAssignee}
                      onChange={(e) => setNewTaskAssignee(e.target.value)}
                      placeholder="Người thực hiện"
                      className="md:col-span-2 bg-white border border-[#D0D5DD] rounded-lg px-2.5 py-1.5"
                    />
                    <input
                      type="date"
                      value={newTaskDueDate}
                      onChange={(e) => setNewTaskDueDate(e.target.value)}
                      className="md:col-span-2 bg-white border border-[#D0D5DD] rounded-lg px-2 py-1.5 font-mono"
                    />
                    <input
                      value={newTaskNote}
                      onChange={(e) => setNewTaskNote(e.target.value)}
                      placeholder="Ghi chú task"
                      className="md:col-span-2 bg-white border border-[#D0D5DD] rounded-lg px-2.5 py-1.5"
                    />
                    <button
                      type="submit"
                      disabled={savingTask}
                      className="md:col-span-1 bg-[#4F46E5] hover:bg-[#4338CA] disabled:opacity-50 text-white font-semibold rounded-lg px-2.5 py-1.5"
                    >
                      + Thêm
                    </button>
                  </form>
                )}

                {(detailProject.tasks || []).length === 0 ? (
                  <div className="py-5 text-center text-slate-400">
                    Chưa có task nhỏ nào trong dự án này.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg overflow-hidden">
                    {(detailProject.tasks || []).map((t) => {
                      const isDone = t.status === 'COMPLETED';
                      if (editingTaskId === t.id) {
                        return (
                          <div
                            key={t.id}
                            className="p-2.5 bg-indigo-50/40 grid grid-cols-1 md:grid-cols-12 gap-2 items-center"
                          >
                            <input
                              value={editTaskTitle}
                              onChange={(e) => setEditTaskTitle(e.target.value)}
                              className="md:col-span-5 bg-white border border-slate-300 rounded px-2.5 py-1"
                            />
                            <input
                              value={editTaskAssignee}
                              onChange={(e) => setEditTaskAssignee(e.target.value)}
                              placeholder="Người thực hiện"
                              className="md:col-span-2 bg-white border border-slate-300 rounded px-2 py-1"
                            />
                            <input
                              type="date"
                              value={editTaskDueDate}
                              onChange={(e) => setEditTaskDueDate(e.target.value)}
                              className="md:col-span-2 bg-white border border-slate-300 rounded px-2 py-1 font-mono"
                            />
                            <input
                              value={editTaskNote}
                              onChange={(e) => setEditTaskNote(e.target.value)}
                              placeholder="Ghi chú"
                              className="md:col-span-2 bg-white border border-slate-300 rounded px-2 py-1"
                            />
                            <div className="md:col-span-1 flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => handleSaveTaskEdit(detailProject.id, t.id)}
                                className="px-2 py-1 rounded bg-[#4F46E5] text-white font-semibold"
                              >
                                Lưu
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingTaskId(null)}
                                className="px-1.5 py-1 rounded bg-white border border-slate-300"
                              >
                                Hủy
                              </button>
                            </div>
                          </div>
                        );
                      }

                      return (
                        <div
                          key={t.id}
                          className="p-2.5 bg-white hover:bg-slate-50 flex flex-wrap items-center justify-between gap-2"
                        >
                          <div className="flex items-start gap-2.5 min-w-0">
                            <button
                              type="button"
                              disabled={!canModifyProject(detailProject)}
                              onClick={() => handleToggleTaskStatus(detailProject.id, t)}
                              className="min-w-[44px] min-h-[44px] -ml-3 -mt-3 md:min-w-0 md:min-h-0 md:ml-0 md:mt-0.5 shrink-0 inline-flex items-center justify-center text-[#4F46E5] disabled:opacity-60"
                              title="Chuyển trạng thái Đang triển khai / Hoàn thành"
                            >
                              {isDone ? (
                                <CheckSquare className="w-4 h-4 text-emerald-600" />
                              ) : (
                                <Square className="w-4 h-4 text-slate-400" />
                              )}
                            </button>
                            <div>
                              <div
                                className={`font-semibold ${
                                  isDone ? 'line-through text-slate-400' : 'text-[#101828]'
                                }`}
                              >
                                {t.title}
                              </div>
                              <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#667085] mt-0.5">
                                {t.assignee_name && <span>TH: {t.assignee_name}</span>}
                                {t.due_date && <span className="font-mono">Hạn: {t.due_date}</span>}
                                {t.note && <span>Ghi chú: {t.note}</span>}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={!canModifyProject(detailProject)}
                              onClick={() => handleToggleTaskStatus(detailProject.id, t)}
                              className={`vico-hit px-2.5 py-0.5 rounded-full border text-[11px] font-semibold ${
                                isDone
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : 'bg-indigo-50 text-indigo-700 border-indigo-200'
                              }`}
                            >
                              {formatKaizenTaskStatus(t.status)}
                            </button>
                            {canModifyProject(detailProject) && (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => startEditTask(t)}
                                  className="min-w-[44px] justify-center md:min-w-0 px-2 py-1 rounded border border-slate-200 hover:bg-slate-100 text-[11px] font-medium text-slate-700 inline-flex items-center gap-1"
                                  title="Sửa task"
                                >
                                  <Edit3 className="w-3 h-3" />
                                  <span>Sửa</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteTask(detailProject.id, t)}
                                  className="min-w-[44px] justify-center md:min-w-0 px-2 py-1 rounded border border-rose-200 hover:bg-rose-50 text-[11px] font-medium text-rose-600 inline-flex items-center gap-1"
                                  title="Xóa task"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  <span>Xóa</span>
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* PHẦN 2: CÁC BÁO CÁO CỦA DỰ ÁN (1 DỰ ÁN CÓ THỂ CÓ NHIỀU BÁO CÁO) */}
              <div className="border border-[#EAECF0] rounded-xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-bold text-sm text-[#101828]">
                      2. Báo cáo của Dự án ({detailProject.reports.length})
                    </h3>
                    <p className="text-[11px] text-[#667085]">
                      Báo cáo sau khi được duyệt sang <strong>Hoàn thành</strong> có thể Vector hóa sang Kho Tri Thức; khi sửa báo cáo có thể bấm <strong>Cập nhật Tri thức</strong>.
                    </p>
                  </div>

                  {canModifyProject(detailProject) && (
                    <button
                      type="button"
                      onClick={() => openCreateReportModal(detailProject.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white font-semibold"
                    >
                      <FilePlus2 className="w-3.5 h-3.5" />
                      + Tạo Báo cáo cho Dự án này
                    </button>
                  )}
                </div>

                {detailProject.reports.length === 0 ? (
                  <div className="py-5 text-center text-slate-400">
                    Dự án này chưa có báo cáo nào.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {detailProject.reports.map((rep) => {
                      const isApproved = rep.status === 'COMPLETED';
                      const isBusy = busyReportId === rep.id;
                      const isViewing = viewingReport?.id === rep.id;

                      return (
                        <div
                          key={rep.id}
                          className="border border-slate-200 rounded-xl p-3 bg-white space-y-2"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-bold text-[#101828] text-[13px]">
                                  {rep.title}
                                </span>
                                <span
                                  className={`px-2 py-0.5 rounded-full border text-[10.5px] font-semibold ${
                                    isApproved
                                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                      : 'bg-amber-50 text-amber-800 border-amber-200'
                                  }`}
                                >
                                  {formatKaizenReportStatus(rep.status)}
                                </span>
                                {rep.kb_entry_id && (
                                  <span className="px-2 py-0.5 rounded bg-[#EEF2FF] text-[#4F46E5] border border-indigo-200 font-mono font-bold text-[10.5px]">
                                    ✓ Đã Vector: {rep.kb_doc_code || `KB#${rep.kb_entry_id}`}
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-[#667085] mt-0.5">
                                Tạo ngày {new Date(rep.created_at).toLocaleDateString('vi-VN')}
                                {rep.approved_by ? ` · Duyệt bởi: ${rep.approved_by}` : ''}
                                {rep.original_filename ? ` · Đính kèm: ${rep.original_filename}` : ''}
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setViewingReport(isViewing ? null : rep)}
                                className="vico-btn-secondary px-2.5 py-1 rounded-md font-semibold"
                              >
                                {isViewing ? 'Ẩn nội dung' : 'Đọc báo cáo'}
                              </button>

                              {((!isApproved && canApproveKaizen) ||
                                (isApproved && canVectorizeReport) ||
                                canModifyReport(rep)) && (
                                <div className="relative">
                                  <button
                                    type="button"
                                    aria-label={`Thao tác báo cáo ${rep.title}`}
                                    aria-expanded={openMenuKey === `rep-det-${rep.id}`}
                                    onClick={() =>
                                      setOpenMenuKey((prev) =>
                                        prev === `rep-det-${rep.id}` ? null : `rep-det-${rep.id}`,
                                      )
                                    }
                                    className="vico-btn-secondary px-2 py-1 rounded-md inline-flex items-center"
                                    title="Thao tác"
                                  >
                                    <MoreHorizontal className="w-3.5 h-3.5" />
                                  </button>
                                  {openMenuKey === `rep-det-${rep.id}` && (
                                    <div
                                      role="menu"
                                      className="absolute right-0 mt-1 w-48 rounded-xl border p-1 z-50 space-y-0.5 text-left"
                                      style={{
                                        backgroundColor: 'var(--vico-bg-surface)',
                                        borderColor: 'var(--vico-border)',
                                        boxShadow: 'var(--vico-shadow-md)',
                                      }}
                                    >
                                      {!isApproved && canApproveKaizen && (
                                        <button
                                          type="button"
                                          role="menuitem"
                                          disabled={isBusy}
                                          onClick={() => {
                                            setOpenMenuKey(null);
                                            handleApproveReport(rep);
                                          }}
                                          className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 flex items-center gap-2 disabled:opacity-50"
                                        >
                                          <ShieldCheck className="w-3.5 h-3.5" />
                                          <span>Duyệt Hoàn thành</span>
                                        </button>
                                      )}
                                      {isApproved && canVectorizeReport && (
                                        <button
                                          type="button"
                                          role="menuitem"
                                          disabled={isBusy}
                                          onClick={() => {
                                            setOpenMenuKey(null);
                                            handleVectorizeOrUpdateKb(rep);
                                          }}
                                          className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-semibold text-[#4F46E5] dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 flex items-center gap-2 disabled:opacity-50"
                                        >
                                          <Sparkles className="w-3.5 h-3.5" />
                                          <span>
                                            {rep.kb_entry_id
                                              ? 'Cập nhật Tri thức'
                                              : 'Vector hóa Tri thức'}
                                          </span>
                                        </button>
                                      )}
                                      {canModifyReport(rep) && (
                                        <button
                                          type="button"
                                          role="menuitem"
                                          onClick={() => {
                                            setOpenMenuKey(null);
                                            openEditReportModal(rep);
                                          }}
                                          className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2"
                                        >
                                          <Edit3 className="w-3.5 h-3.5 text-[#4F46E5]" />
                                          <span>Sửa</span>
                                        </button>
                                      )}
                                      {canModifyReport(rep) && (
                                        <button
                                          type="button"
                                          role="menuitem"
                                          onClick={() => {
                                            setOpenMenuKey(null);
                                            handleDeleteReport(rep);
                                          }}
                                          className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center gap-2"
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                          <span>Xóa</span>
                                        </button>
                                      )}
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>

                          {isViewing && (
                            <div className="pt-2">
                              <MarkdownDocViewer
                                title={rep.title}
                                filename={rep.original_filename}
                                mimeType={rep.mime_type}
                                reportContent={rep.report_content}
                                extractedMarkdown={rep.extracted_markdown}
                                streamPath={
                                  rep.original_filename
                                    ? `/api/kaizen/reports/${rep.id}/content`
                                    : null
                                }
                                driveWebLink={rep.drive_web_link}
                              />
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
          MODAL TẠO / SỬA DỰ ÁN MỚI (ĐÚNG CÁC TRƯỜNG YÊU CẦU: BẮT BUỘC TÊN + PHỤ TRÁCH)
         ===================================================================== */}
      {showProjectModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSaveProject}
            className="bg-white rounded-2xl border border-[#EAECF0] shadow-2xl max-w-2xl w-full max-h-[92dvh] overflow-y-auto p-4 sm:p-5 space-y-4 text-xs"
          >
            <div className="flex items-start justify-between gap-3 border-b border-[#EAECF0] pb-3">
              <h3 className="text-base font-bold text-[#101828] min-w-0 flex-1 whitespace-normal break-words leading-snug">
                {editingProjectId ? 'Cập nhật Thông tin Dự án' : 'Tạo Dự án Cải tiến mới'}
              </h3>
              <button
                type="button"
                onClick={() => setShowProjectModal(false)}
                title="Đóng"
                aria-label="Đóng hộp thoại dự án"
                className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 sm:h-8 sm:w-8 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-500 hover:text-slate-700 inline-flex items-center justify-center shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
              <div className="md:col-span-7">
                <label className="block font-semibold text-[#344054] mb-1">
                  Tên dự án <span className="text-rose-600">*</span>
                </label>
                <input
                  required
                  value={formProjName}
                  onChange={(e) => setFormProjName(e.target.value)}
                  placeholder="VD: Cải tiến giảm rỗ khí dòng thân van CF8M..."
                  className="w-full border border-[#D0D5DD] rounded-lg px-3 py-2 text-xs"
                />
              </div>

              <div className="md:col-span-5">
                <label className="block font-semibold text-[#344054] mb-1">
                  Phụ trách dự án <span className="text-rose-600">*</span>
                </label>
                <input
                  required
                  value={formProjOwner}
                  onChange={(e) => setFormProjOwner(e.target.value)}
                  placeholder="Họ tên người phụ trách *"
                  className="w-full border border-[#D0D5DD] rounded-lg px-3 py-2 text-xs"
                />
              </div>

              <div className="md:col-span-4">
                <label className="block font-semibold text-[#344054] mb-1">
                  Trạng thái dự án
                </label>
                <select
                  value={formProjStatus}
                  onChange={(e) =>
                    setFormProjStatus(e.target.value as 'NEW' | 'IN_PROGRESS' | 'COMPLETED')
                  }
                  className="w-full border border-[#D0D5DD] rounded-lg px-2.5 py-2 bg-white text-xs"
                >
                  <option value="NEW">Tạo mới</option>
                  <option value="IN_PROGRESS">Đang triển khai</option>
                  {(canApproveKaizen || formProjStatus === 'COMPLETED') && (
                    <option value="COMPLETED">Hoàn thành (Phê duyệt)</option>
                  )}
                </select>
              </div>

              <div className="md:col-span-4">
                <label className="block font-semibold text-[#344054] mb-1">
                  Ngày bắt đầu (tùy chọn)
                </label>
                <input
                  type="date"
                  value={formProjStartDate}
                  onChange={(e) => setFormProjStartDate(e.target.value)}
                  className="w-full border border-[#D0D5DD] rounded-lg px-2.5 py-2 font-mono text-xs"
                />
              </div>

              <div className="md:col-span-4">
                <label className="block font-semibold text-[#344054] mb-1">
                  Ngày kết thúc (tùy chọn)
                </label>
                <input
                  type="date"
                  value={formProjEndDate}
                  onChange={(e) => setFormProjEndDate(e.target.value)}
                  className="w-full border border-[#D0D5DD] rounded-lg px-2.5 py-2 font-mono text-xs"
                />
              </div>

              <div className="md:col-span-12">
                <label className="block font-semibold text-[#344054] mb-1">
                  Nội dung dự án (tùy chọn)
                </label>
                <textarea
                  rows={3}
                  value={formProjContent}
                  onChange={(e) => setFormProjContent(e.target.value)}
                  placeholder="Mô tả mục tiêu, phạm vi cải tiến hoặc vấn đề cần giải quyết..."
                  className="w-full border border-[#D0D5DD] rounded-lg p-2.5 text-xs"
                />
              </div>

              <div className="md:col-span-12">
                <label className="block font-semibold text-[#344054] mb-1">
                  Ghi chú (tùy chọn)
                </label>
                <textarea
                  rows={2}
                  value={formProjNotes}
                  onChange={(e) => setFormProjNotes(e.target.value)}
                  placeholder="Ghi chú phối hợp phân xưởng, lưu ý theo dõi..."
                  className="w-full border border-[#D0D5DD] rounded-lg p-2.5 text-xs"
                />
              </div>

              {/* Liên kết tùy chọn với Nhóm SP / Sản phẩm để đồng bộ Hồ sơ Kỹ thuật SP & Vector KB */}
              <div className="md:col-span-12">
                <details className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <summary className="cursor-pointer font-semibold text-[#344054]">
                    Liên kết Sản phẩm / Nhóm Sản phẩm (tùy chọn{' '}
                    {formProjProductIds.length > 0
                      ? `— đã chọn ${formProjProductIds.length} SP`
                      : ''}
                    )
                  </summary>
                  <div className="mt-3 space-y-2.5">
                    <div>
                      <label className="block font-medium text-slate-600 mb-1">
                        Nhóm sản phẩm:
                      </label>
                      <select
                        value={formProjGroupId}
                        onChange={(e) => setFormProjGroupId(e.target.value)}
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
                      >
                        <option value="">-- Không gắn nhóm cố định --</option>
                        {productGroups.map((g) => (
                          <option key={g.id} value={String(g.id)}>
                            {g.code} — {g.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <input
                        value={formProdSearch}
                        onChange={(e) => setFormProdSearch(e.target.value)}
                        placeholder="Lọc nhanh mã hoặc tên sản phẩm..."
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white mb-1.5"
                      />
                      <div className="max-h-32 overflow-y-auto bg-white border border-slate-200 rounded-lg p-2 grid grid-cols-1 sm:grid-cols-2 gap-1">
                        {products
                          .filter((pr) => {
                            if (!formProdSearch.trim()) return true;
                            const q = formProdSearch.trim().toLowerCase();
                            return `${pr.code} ${pr.name}`.toLowerCase().includes(q);
                          })
                          .map((pr) => {
                            const checked = formProjProductIds.includes(pr.id);
                            return (
                              <label
                                key={pr.id}
                                className="flex items-center gap-1.5 px-1.5 py-1 rounded hover:bg-slate-50 cursor-pointer"
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() =>
                                    setFormProjProductIds((prev) =>
                                      checked
                                        ? prev.filter((id) => id !== pr.id)
                                        : [...prev, pr.id],
                                    )
                                  }
                                />
                                <span className="font-mono font-semibold text-indigo-900 shrink-0">
                                  {pr.code}
                                </span>
                                <span className="text-slate-600 whitespace-normal break-words leading-snug">
                                  {pr.name}
                                </span>
                              </label>
                            );
                          })}
                      </div>
                    </div>
                  </div>
                </details>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-[#EAECF0]">
              <button
                type="button"
                onClick={() => setShowProjectModal(false)}
                className="min-h-[44px] md:min-h-0 px-4 py-2 rounded-lg border border-[#D0D5DD] font-semibold text-[#344054] hover:bg-slate-50"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={savingProject}
                className="min-h-[44px] md:min-h-0 px-4 py-2 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] disabled:opacity-50 text-white font-semibold"
              >
                {savingProject
                  ? 'Đang lưu...'
                  : editingProjectId
                  ? 'Lưu cập nhật Dự án'
                  : 'Tạo Dự án'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* =====================================================================
          MODAL BIỂU MẪU BÁO CÁO DỰ ÁN TỐI GIẢN (TẠO MỚI / SỬA & CẬP NHẬT TRI THỨC)
         ===================================================================== */}
      {showReportModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              submitReportForm(false);
            }}
            className="bg-white rounded-2xl border border-[#EAECF0] shadow-2xl max-w-2xl w-full max-h-[92dvh] overflow-y-auto p-4 sm:p-5 space-y-4 text-xs"
          >
            <div className="flex items-start justify-between gap-3 border-b border-[#EAECF0] pb-3">
              <div className="min-w-0 flex-1">
                <h3 className="text-base font-bold text-[#101828]">
                  {editingReport ? 'Chỉnh sửa Báo cáo Dự án' : 'Biểu mẫu Báo cáo Dự án'}
                </h3>
                <p className="text-[11px] text-[#667085] mt-0.5">
                  Một dự án có thể có nhiều báo cáo. Sau khi Giám đốc Kỹ thuật duyệt Hoàn thành, báo cáo có thể Vector hóa và cập nhật sang Kho Tri Thức.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowReportModal(false)}
                title="Đóng"
                aria-label="Đóng hộp thoại báo cáo"
                className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 sm:h-8 sm:w-8 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-500 hover:text-slate-700 inline-flex items-center justify-center shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block font-semibold text-[#344054] mb-1">
                  Thuộc Dự án <span className="text-rose-600">*</span>
                </label>
                <select
                  required
                  value={repProjectId}
                  onChange={(e) => setRepProjectId(e.target.value)}
                  className="w-full border border-[#D0D5DD] rounded-lg px-3 py-2 bg-white text-xs"
                >
                  <option value="">-- Chọn dự án cải tiến --</option>
                  {projects.map((p) => (
                    <option key={p.id} value={String(p.id)}>
                      [{p.code}] {p.name} ({formatKaizenStatus(normalizeProjectStatus(p.status))})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-semibold text-[#344054] mb-1">
                  Tiêu đề báo cáo <span className="text-rose-600">*</span>
                </label>
                <input
                  required
                  value={repTitle}
                  onChange={(e) => setRepTitle(e.target.value)}
                  placeholder="VD: Báo cáo kết quả đúc thử đợt 1 / Báo cáo tổng kết nghiệm thu..."
                  className="w-full border border-[#D0D5DD] rounded-lg px-3 py-2 text-xs"
                />
              </div>

              <div>
                <label className="block font-semibold text-[#344054] mb-1">
                  Nội dung báo cáo
                </label>
                <textarea
                  rows={8}
                  value={repContent}
                  onChange={(e) => setRepContent(e.target.value)}
                  placeholder="Nhập nội dung báo cáo tự do (thông số thử nghiệm, kết quả đạt được, phương án thất bại cần tránh, kết luận chuẩn hóa...)"
                  className="w-full border border-[#D0D5DD] rounded-lg p-3 text-xs leading-relaxed"
                />
              </div>

              <div>
                <label className="block font-semibold text-[#344054] mb-1">
                  Tệp đính kèm (không bắt buộc — PDF, Word, Excel, Ảnh)
                </label>
                <input
                  type="file"
                  accept=".pdf,.doc,.docx,.xls,.xlsx,.xlsm,.csv,.png,.jpg,.jpeg,.webp,.txt,.md"
                  onChange={(e) => setRepFile(e.target.files?.[0] || null)}
                  className="w-full border border-[#D0D5DD] rounded-lg px-3 py-1.5 bg-slate-50 text-xs"
                />
                {editingReport?.original_filename && !repFile && (
                  <div className="text-[11px] text-slate-500 mt-1">
                    Tệp hiện tại: <strong className="font-mono">{editingReport.original_filename}</strong>{' '}
                    (để trống nếu giữ nguyên tệp cũ)
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-[#EAECF0]">
              <button
                type="button"
                onClick={() => setShowReportModal(false)}
                className="min-h-[44px] md:min-h-0 px-4 py-2 rounded-lg border border-[#D0D5DD] font-semibold text-[#344054] hover:bg-slate-50"
              >
                Hủy
              </button>

              <button
                type="submit"
                disabled={savingReport}
                className="min-h-[44px] md:min-h-0 px-4 py-2 rounded-lg border border-[#4F46E5] bg-white hover:bg-[#EEF2FF] text-[#4F46E5] font-semibold disabled:opacity-50"
              >
                {savingReport
                  ? 'Đang lưu...'
                  : editingReport
                  ? 'Lưu thay đổi'
                  : 'Lưu Báo cáo (Chờ duyệt)'}
              </button>

              {editingReport && editingReport.status === 'COMPLETED' && canVectorizeReport && (
                <button
                  type="button"
                  disabled={savingReport}
                  onClick={() => submitReportForm(true)}
                  className="min-h-[44px] md:min-h-0 inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white font-semibold disabled:opacity-50"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {editingReport.kb_entry_id
                    ? 'Lưu & Cập nhật Tri thức'
                    : 'Lưu & Vector hóa sang Kho Tri Thức'}
                </button>
              )}
            </div>
          </form>
        </div>
      )}

      <ConfirmReasonModal
        open={pendingConfirm !== null}
        variant={
          pendingConfirm?.kind === 'approve_project' || pendingConfirm?.kind === 'approve_report'
            ? 'primary'
            : 'destructive'
        }
        showReasonInput={true}
        reasonRequired={false}
        loading={confirmBusy}
        title={
          pendingConfirm?.kind === 'approve_project'
            ? 'Phê duyệt Dự án Hoàn thành'
            : pendingConfirm?.kind === 'delete_project'
              ? 'Xác nhận xóa Dự án cải tiến'
              : pendingConfirm?.kind === 'delete_task'
                ? 'Xác nhận xóa Công việc'
                : pendingConfirm?.kind === 'approve_report'
                  ? 'Phê duyệt Báo cáo Dự án Hoàn thành'
                  : 'Xác nhận xóa Báo cáo Dự án'
        }
        description={
          pendingConfirm?.kind === 'approve_project'
            ? `Xác nhận nghiệm thu dự án [${pendingConfirm.project.code}] ${pendingConfirm.project.name} sang trạng thái Hoàn thành?`
            : pendingConfirm?.kind === 'delete_project'
              ? `Xóa dự án "[${pendingConfirm.project.code}] ${pendingConfirm.project.name}" cùng toàn bộ task và báo cáo?`
              : pendingConfirm?.kind === 'delete_task'
                ? `Xóa công việc "${pendingConfirm.task.title}" khỏi dự án?`
                : pendingConfirm?.kind === 'approve_report'
                  ? `Phê duyệt báo cáo "${pendingConfirm.report.title}" sang Hoàn thành để sẵn sàng Vector hóa sang Kho Tri Thức?`
                  : pendingConfirm?.kind === 'delete_report'
                    ? `Xóa báo cáo "${pendingConfirm.report.title}"?`
                    : undefined
        }
        reasonLabel="Ghi chú / Lý do (tùy chọn)"
        confirmLabel={
          pendingConfirm?.kind === 'approve_project' || pendingConfirm?.kind === 'approve_report'
            ? 'Duyệt Hoàn thành'
            : 'Xóa'
        }
        onCancel={() => {
          if (!confirmBusy) setPendingConfirm(null);
        }}
        onConfirm={executePendingConfirm}
      />
    </div>
  );
};
