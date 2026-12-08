import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Award,
  BarChart3,
  Bell,
  Boxes,
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  Clock,
  Coins,
  Database,
  Download,
  FileCheck2,
  FileEdit,
  FileWarning,
  Flame,
  FlaskConical,
  Globe,
  Hammer,
  KeyRound,
  LayoutGrid,
  LogOut,
  Menu,
  Moon,
  Plus,
  RefreshCw,
  Search,
  Shield,
  Smartphone,
  Sun,
  X,
} from 'lucide-react';
import {
  AuthSession,
  DefectTicketItem,
  PieceworkClaimSheetItem,
  UserOut,
} from '../types';

export type NavTabKey =
  | 'daily_report'
  | 'lfc_plan_packing'
  | 'lfc_pouring_mobile'
  | 'report_book'
  | 'report_book_bm0402'
  | 'piecework_scrap'
  | 'piecework_rework'
  | 'piecework_sheets'
  | 'nccn_hub'
  | 'tech_meeting'
  | 'chairman_dashboard'
  | 'kaizen_projects'
  | 'kaizen'
  | 'rbac_settings';

export type ThemeMode = 'light' | 'dark';

export type ReminderKind =
  | 'HDCN_REISSUE'
  | 'STEP3_APPROVAL'
  | 'STEP6_LESSON'
  | 'OVERDUE_ACTION'
  | 'PIECEWORK_KSCL'
  | 'PIECEWORK_DIRECTOR'
  | 'PIECEWORK_RETURNED';

export interface AppReminderItem {
  id: string;
  kind: ReminderKind;
  badgeLabel: string;
  ticketId: number;
  ticketCode: string;
  pieceworkSheetId?: number;
  title: string;
  detail: string;
}

function formatReminderDateVn(iso: string | null | undefined): string {
  if (!iso) return '—';
  const parts = iso.slice(0, 10).split('-');
  if (parts.length !== 3) return iso;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

export function buildAppRemindersFromTickets(
  tickets: DefectTicketItem[],
): AppReminderItem[] {
  const items: AppReminderItem[] = [];
  const todayIso = new Date().toISOString().slice(0, 10);

  for (const t of tickets) {
    if (t.status === 'CLOSED_EFFECTIVE' || t.status === 'CLOSED') continue;

    // 1. Nhắc Phòng NCCN ban hành lại HDCN đang treo (Hình số 2)
    for (const rec of t.recommendations) {
      if (rec.needs_hdcn_reissue && !rec.hdcn_reissued_at) {
        items.push({
          id: `hdcn-${rec.id}`,
          kind: 'HDCN_REISSUE',
          badgeLabel: 'Nhắc cập nhật HDCN',
          ticketId: t.id,
          ticketCode: t.code,
          title: `${t.code} (${t.product.code} — ${t.product.name}, Phương án v${rec.version_no})`,
          detail:
            rec.process_change_summary ||
            'Nhắc Phòng NCCN ban hành lại Hướng dẫn Công nghệ (HDCN) đang treo.',
        });
      }
    }

    // 2. Hồ sơ KPH chờ phê duyệt Nguyên nhân & Biện pháp khắc phục (Bước 3)
    if (t.status === 'DRAFT_READY') {
      items.push({
        id: `step3-${t.id}`,
        kind: 'STEP3_APPROVAL',
        badgeLabel: 'Chờ duyệt Bước 3',
        ticketId: t.id,
        ticketCode: t.code,
        title: `${t.code} (${t.product.code} — ${t.product.name})`,
        detail: `Lỗi ${t.symptom_defect_type.name} — Đã lập Bản dự thảo NCCN, chờ phê duyệt Nguyên nhân & BPKP.`,
      });
    }

    // 3. Hồ sơ KPH chờ phê duyệt Bài học Kinh nghiệm vào Kho Tri Thức (Bước 6)
    if (t.status === 'PENDING_LESSON_APPROVAL') {
      items.push({
        id: `step6-${t.id}`,
        kind: 'STEP6_LESSON',
        badgeLabel: 'Chờ duyệt Bước 6',
        ticketId: t.id,
        ticketCode: t.code,
        title: `${t.code} (${t.product.code} — ${t.product.name})`,
        detail:
          t.lesson_kb_entry?.title ||
          'Đã lập Báo cáo PDF & Bài học kinh nghiệm, chờ trình duyệt nạp Kho Tri Thức.',
      });
    }

    // 4. HĐKP quá hạn hoàn thành (Bước 4)
    const latestRec = t.recommendations[t.recommendations.length - 1];
    if (
      (t.status === 'MONITORING' || t.status === 'IN_PROGRESS') &&
      latestRec &&
      latestRec.effectiveness_status === 'MONITORING' &&
      latestRec.due_date &&
      latestRec.due_date < todayIso
    ) {
      items.push({
        id: `overdue-${latestRec.id}`,
        kind: 'OVERDUE_ACTION',
        badgeLabel: 'Quá hạn HĐKP',
        ticketId: t.id,
        ticketCode: t.code,
        title: `${t.code} (${t.product.code} — ${t.product.name}, Phương án v${latestRec.version_no})`,
        detail: `Hạn ${formatReminderDateVn(latestRec.due_date)}${
          latestRec.action_owner ? ` · Phụ trách: ${latestRec.action_owner}` : ''
        } — Đã quá hạn nhưng chưa cập nhật kết quả đánh giá.`,
      });
    }
  }

  return items;
}

export function buildAppRemindersFromPieceworkSheets(
  sheets: PieceworkClaimSheetItem[],
  session: AuthSession,
): AppReminderItem[] {
  const items: AppReminderItem[] = [];
  const perms = session.permissions;

  for (const s of sheets) {
    if (s.status === 'PENDING_KSCL' && perms['piecework.verify_kscl']) {
      items.push({
        id: `pw-kscl-${s.id}`,
        kind: 'PIECEWORK_KSCL',
        badgeLabel: 'Chờ KSCL thẩm tra lương',
        ticketId: 0,
        ticketCode: s.code,
        pieceworkSheetId: s.id,
        title: `${s.code} — ${s.title}`,
        detail: `Hủy: ${s.summary.scrap_piece_count} phôi (${s.summary.scrap_total_amount_vnd.toLocaleString('en-US')} đ) · Xử lý: ${s.summary.rework_total_qty} cái (${s.summary.rework_total_hours}h)`,
      });
    } else if (
      s.status === 'PENDING_TECH_DIRECTOR' &&
      perms['piecework.approve_tech_director']
    ) {
      items.push({
        id: `pw-gdkt-${s.id}`,
        kind: 'PIECEWORK_DIRECTOR',
        badgeLabel: 'Chờ GĐKT duyệt lương khoán',
        ticketId: 0,
        ticketCode: s.code,
        pieceworkSheetId: s.id,
        title: `${s.code} — ${s.title}`,
        detail: `Đã qua KSCL thẩm tra (${s.kscl_verified_by || 'KSCL'}) — Chờ GĐKT phê duyệt bổ sung lương khoán.`,
      });
    } else if (
      s.status === 'RETURNED' &&
      perms['piecework.create_edit_own'] &&
      (session.user.role_code !== 'PHAN_XUONG' ||
        session.user.workshop_unit_id === s.workshop_unit_id)
    ) {
      items.push({
        id: `pw-ret-${s.id}`,
        kind: 'PIECEWORK_RETURNED',
        badgeLabel: 'Phiếu lương trả lại',
        ticketId: 0,
        ticketCode: s.code,
        pieceworkSheetId: s.id,
        title: `${s.code} — ${s.title}`,
        detail: s.approval_note || 'Cần chỉnh sửa & gửi trình lại.',
      });
    }
  }

  return items;
}

interface LayoutProps {
  session: AuthSession;
  activeTab: NavTabKey;
  onSelectTab: (tab: NavTabKey) => void;
  devPersonas: UserOut[];
  onSwitchDevAccount: (email: string) => void;
  onLogout: () => void;
  onOpenChangePassword?: () => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
  isStandalone?: boolean;
  onInstallApp?: () => void;
  reminders?: AppReminderItem[];
  onOpenReminderTicket?: (ticketId: number) => void;
  onOpenReminderPieceworkSheet?: (sheetId: number) => void;
  onRefreshReminders?: () => void;
  children: React.ReactNode;
}

interface NavItemDef {
  key: NavTabKey;
  label: string;
  subtitle: string;
  icon: React.ReactNode;
  visible: boolean;
}

interface NavGroupDef {
  id: string;
  title: string;
  collapsible?: boolean;
  items: NavItemDef[];
}

const SIDEBAR_COLLAPSED_KEY = 'vico_qms_sidebar_collapsed';

const ROLE_LABELS: Record<string, string> = {
  ADMIN: 'Quản trị Hệ thống',
  BAN_GIAM_DOC: 'Chủ tịch & Ban Giám đốc',
  GIAM_DOC_KY_THUAT: 'Giám đốc Kỹ thuật',
  QT_DU_LIEU_NCCN: 'Chuyên trách Dữ liệu NCCN',
  KY_SU_NCCN: 'Kỹ sư Công nghệ (NCCN)',
  QUAN_LY_SX: 'Quản lý Sản xuất',
  NCCN: 'Phòng Nghiên cứu Công nghệ',
  KCS: 'Kiểm soát Chất lượng (KCS)',
  PHONG_KSCL: 'Phòng Kiểm soát Chất lượng (KSCL)',
  PHAN_XUONG: 'Cán bộ Phân xưởng',
};

const MOBILE_BOTTOM_PRIORITY: NavTabKey[] = [
  'chairman_dashboard',
  'lfc_pouring_mobile',
  'lfc_plan_packing',
  'daily_report',
  'report_book',
  'report_book_bm0402',
  'tech_meeting',
  'piecework_scrap',
  'piecework_sheets',
  'nccn_hub',
  'kaizen_projects',
  'kaizen',
  'rbac_settings',
];

const MOBILE_BOTTOM_LABELS: Record<NavTabKey, string> = {
  chairman_dashboard: 'Dashboard',
  daily_report: 'Báo cáo Ca',
  lfc_plan_packing: 'Xếp thùng',
  lfc_pouring_mobile: 'Bãi rót',
  report_book: 'Sổ CL',
  report_book_bm0402: 'Sổ Đúc',
  tech_meeting: 'KPH & HĐKP',
  piecework_scrap: 'Hàng hủy',
  piecework_rework: 'Hàng lỗi',
  piecework_sheets: 'Phiếu lương',
  nccn_hub: 'Danh mục',
  kaizen_projects: 'Dự án',
  kaizen: 'Tri thức',
  rbac_settings: 'Quản trị',
};

export const Layout: React.FC<LayoutProps> = ({
  session,
  activeTab,
  onSelectTab,
  devPersonas,
  onSwitchDevAccount,
  onLogout,
  onOpenChangePassword,
  theme,
  onToggleTheme,
  isStandalone = false,
  onInstallApp,
  reminders = [],
  onOpenReminderTicket,
  onOpenReminderPieceworkSheet,
  onRefreshReminders,
  children,
}) => {
  const perms = session.permissions;
  const isDark = theme === 'dark';

  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [quickJumpOpen, setQuickJumpOpen] = useState(false);
  const [quickQuery, setQuickQuery] = useState('');
  const [bellOpen, setBellOpen] = useState(false);
  const bellRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onDocClick = (ev: MouseEvent) => {
      if (bellRef.current && !bellRef.current.contains(ev.target as Node)) {
        setBellOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setQuickJumpOpen((prev) => !prev);
      } else if (e.key === 'Escape') {
        setQuickJumpOpen(false);
        setBellOpen(false);
        setMobileOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SIDEBAR_COLLAPSED_KEY, next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const toggleGroup = (id: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const canViewReports = Boolean(perms['reports.view_own'] || perms['reports.view_all']);
  const canViewAllReports = Boolean(perms['reports.view_all']);
  const canEditReports = Boolean(perms['reports.create_edit_own_24h']);
  const ownWorkshop = session.user.workshop_unit || null;
  const allowBM0403 =
    canViewReports &&
    (canViewAllReports || ownWorkshop?.default_form_code === 'BM.KTCN.04.03');
  const allowBM0402 =
    canViewReports &&
    (canViewAllReports || ownWorkshop?.default_form_code === 'BM.KTCN.04.02');
  const allowLfcOps =
    Boolean(perms['lfc_ops.view'] ?? true) &&
    (canViewAllReports || ownWorkshop?.code === 'PX_DUC_1' || ownWorkshop?.default_form_code === 'BM.KTCN.04.02');
  const allowPiecework =
    Boolean(perms['piecework.view']) &&
    (session.user.role_code !== 'PHAN_XUONG' ||
      ['PX_HOAN_THIEN', 'PX_GCCK', 'PX_NHIET_LUYEN_1'].includes(
        ownWorkshop?.code || '',
      ));

  const navGroups: NavGroupDef[] = [
    {
      id: 'overview',
      title: 'Chất lượng & Công nghệ',
      collapsible: true,
      items: [
        {
          key: 'chairman_dashboard',
          label: 'Dashboard Điều hành',
          subtitle: 'Giám sát độc lập từng phân xưởng — Tách bạch % Hỏng & % Xử lý',
          icon: <BarChart3 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
          visible: Boolean(perms['dashboard.view_all_workshops']),
        },
      ],
    },
    {
      id: 'execution',
      title: 'Thực thi & Báo cáo',
      collapsible: true,
      items: [
        {
          key: 'lfc_plan_packing',
          label: 'Kế hoạch & Xếp thùng LFC',
          subtitle:
            'Import Kế hoạch đúc Excel & xếp số thùng theo khu Bơm 1 / Bơm 2 để chuyển ra Bãi rót',
          icon: <Boxes className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
          visible: allowLfcOps,
        },
        {
          key: 'lfc_pouring_mobile',
          label: 'Bãi rót LFC (Mobile)',
          subtitle:
            'Bãi rót 1 chạm theo số thùng (chia khu Bơm 1 / Bơm 2), đổi bơm trước khi rót & tự đổ BM.04.02',
          icon: <Smartphone className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
          visible: allowLfcOps,
        },
        {
          key: 'daily_report',
          label: 'Báo cáo Ca sản xuất',
          subtitle: 'Lập báo cáo công nghệ đúc BM.KTCN.04.02 & đánh giá chất lượng BM.KTCN.04.03',
          icon: <FileEdit className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
          visible: canEditReports || activeTab === 'daily_report',
        },
        {
          key: 'report_book',
          label: 'Tổng hợp đánh giá chất lượng',
          subtitle:
            'Tra cứu, lọc, xem chi tiết, mở khóa 24h & in biểu mẫu đánh giá chất lượng BM.KTCN.04.03',
          icon: <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
          visible: allowBM0403,
        },
        {
          key: 'report_book_bm0402',
          label: 'Tổng hợp báo cáo công nghệ đúc',
          subtitle:
            'Tra cứu, lọc, xem chi tiết, mở khóa 24h & in báo cáo công nghệ đúc BM.KTCN.04.02',
          icon: <Flame className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
          visible: allowBM0402,
        },
        {
          key: 'piecework_scrap',
          label: 'Sổ hàng hủy bù công đoạn',
          subtitle:
            'Kê khai phôi hủy dở dang sau đúc, KCS xác nhận hiện trường & tính lương bù công đoạn',
          icon: <Coins className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
          visible: allowPiecework,
        },
        {
          key: 'piecework_rework',
          label: 'Sổ hàng lỗi và xử lý phát sinh',
          subtitle:
            'Kê khai sản phẩm lỗi phải xử lý thêm (hàn, mài, nắn...) & chốt giờ công phát sinh',
          icon: <Hammer className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
          visible: allowPiecework,
        },
        {
          key: 'piecework_sheets',
          label: 'Phiếu tổng hợp trình duyệt',
          subtitle:
            'Tổng hợp bảng kê hàng hủy & hàng lỗi xử lý trình Phòng KSCL thẩm tra và GĐKT phê duyệt',
          icon: <FileCheck2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
          visible: allowPiecework,
        },
      ],
    },
    {
      id: 'tech_quality',
      title: 'Công nghệ & Tri thức',
      collapsible: true,
      items: [
        {
          key: 'tech_meeting',
          label: 'KPH và HĐKP',
          subtitle: 'Bảng tổng hợp lỗi, khiếu nại khách hàng & Hồ sơ KPH 6 bước khép kín',
          icon: <ClipboardCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
          visible: Boolean(perms['tech_meeting.view']),
        },
        {
          key: 'kaizen_projects',
          label: 'Dự Án & Chương Trình Cải Tiến',
          subtitle: 'Kanban & Danh sách dự án, task công việc, phê duyệt & báo cáo dự án',
          icon: <LayoutGrid className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
          visible: Boolean(perms['kaizen.view']),
        },
        {
          key: 'kaizen',
          label: 'Kho Tri Thức Công Nghệ',
          subtitle: 'Kho tri thức phân cấp nguồn, Ontology đúc & kiểm soát ngân sách AI',
          icon: <FlaskConical className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
          visible: Boolean(perms['kaizen.view'] || perms['catalog.view']),
        },
      ],
    },
    {
      id: 'master_system',
      title: 'Danh mục & Hệ thống',
      collapsible: true,
      items: [
        {
          key: 'nccn_hub',
          label: 'Danh mục Chuẩn NCCN',
          subtitle: 'Danh mục sản phẩm, Hồ sơ kỹ thuật SP, vật liệu & mác thép/gang, khách hàng, xưởng & loại lỗi',
          icon: <Database className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
          visible: Boolean(perms['catalog.view'] || perms['catalog.manage'] || perms['ai_chat.access']),
        },
        {
          key: 'rbac_settings',
          label: 'Quản trị Hệ thống',
          subtitle: 'Phân quyền RBAC, Google Drive Token, Model AI & Kết nối MiniPC LFC',
          icon: <Shield className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
          visible: Boolean(perms['system_settings.manage_rbac']),
        },
      ],
    },
  ];

  const visibleGroups = navGroups
    .map((g) => ({
      ...g,
      items: g.items.filter((i) => i.visible),
    }))
    .filter((g) => g.items.length > 0);

  const flatVisibleItems = visibleGroups.flatMap((g) =>
    g.items.map((item) => ({ ...item, groupTitle: g.title })),
  );

  let activeGroupTitle = 'Chất lượng';
  let activeItem: NavItemDef | undefined;
  for (const g of visibleGroups) {
    const found = g.items.find((i) => i.key === activeTab);
    if (found) {
      activeGroupTitle = g.title;
      activeItem = found;
      break;
    }
  }

  const handleSelect = (key: NavTabKey) => {
    onSelectTab(key);
    setMobileOpen(false);
    setQuickJumpOpen(false);
    setQuickQuery('');
  };

  const userScopeLabel = session.user.workshop_unit
    ? session.user.workshop_unit.name
    : ROLE_LABELS[session.user.role_code] || session.user.role_code;

  const nameParts = session.user.full_name.split(' ').filter(Boolean);
  const userInitials = nameParts
    .slice(-2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');
  const userShortName = nameParts[nameParts.length - 1] || session.user.full_name;

  const filteredQuickItems = flatVisibleItems.filter((it) => {
    const q = quickQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      it.label.toLowerCase().includes(q) ||
      it.subtitle.toLowerCase().includes(q) ||
      it.groupTitle.toLowerCase().includes(q)
    );
  });

  const bottomPrimaryItems: NavItemDef[] = [];
  for (const key of MOBILE_BOTTOM_PRIORITY) {
    if (bottomPrimaryItems.length >= 4) break;
    const found = flatVisibleItems.find((item) => item.key === key);
    if (found) bottomPrimaryItems.push(found);
  }
  const activeInBottomPrimary = bottomPrimaryItems.some(
    (item) => item.key === activeTab,
  );

  const renderSidebarContent = (isMobileDrawer: boolean) => {
    const isMini = !isMobileDrawer && collapsed;

    return (
      <div
        className={`flex flex-col h-full text-slate-100 select-none ${
          isDark ? 'bg-[#141416]' : 'bg-[#1B2335]'
        }`}
      >
        {/* Hàng 1: Thương hiệu VICO QMS + Nút Hamburger */}
        <div
          className={`h-14 px-3.5 border-b flex items-center ${
            isDark
              ? 'bg-[#111113] border-[#26262B]'
              : 'bg-[#161D2C] border-[#263044]'
          } ${
            isMini ? 'justify-center' : 'justify-between'
          } gap-2 shrink-0`}
        >
          {!isMini && (
            <div className="flex items-center gap-2.5 min-w-0">
              <img
                src="/vico-logo.jpg"
                alt="VICO Logo"
                className="h-8 w-auto object-contain rounded-md bg-white px-1 py-0.5 shrink-0 shadow-2xs"
              />
              <div className="min-w-0">
                <div className="font-bold tracking-tight text-[15px] leading-tight text-white truncate">
                  VICO QMS
                </div>
                <p className="text-[9px] font-semibold uppercase tracking-[0.08em] text-[#8E9BB0] truncate mt-0.5">
                  ENTERPRISE QMS BY AI
                </p>
              </div>
            </div>
          )}

          {isMobileDrawer ? (
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              className="w-8 h-8 inline-flex items-center justify-center rounded-lg text-[#94A3B8] hover:text-white hover:bg-white/5 transition-colors duration-150"
              aria-label="Đóng thanh điều hướng"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              onClick={toggleCollapsed}
              title={isMini ? 'Mở rộng thanh điều hướng' : 'Thu gọn thanh điều hướng'}
              aria-label={isMini ? 'Mở rộng thanh điều hướng' : 'Thu gọn thanh điều hướng'}
              aria-expanded={!collapsed}
              className="w-8 h-8 inline-flex items-center justify-center rounded-lg text-[#94A3B8] hover:text-white hover:bg-white/5 transition-colors duration-150"
            >
              <Menu className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </div>

        {/* Danh sách Phân hệ có Nhóm Đóng/Mở & Phân cấp rõ ràng */}
        <nav
          aria-label="Điều hướng phân hệ VICO QMS"
          className="flex-1 overflow-y-auto px-3 py-3.5 space-y-4"
        >
          {visibleGroups.map((group) => {
            const hasActiveChild = group.items.some((i) => i.key === activeTab);
            const isGroupCollapsed =
              Boolean(group.collapsible && collapsedGroups[group.id]) && !hasActiveChild;

            return (
              <div
                key={group.id}
                className={`pt-3.5 first:pt-0.5 border-t first:border-t-0 ${
                  isDark ? 'border-[#26262B]' : 'border-[#28344B]/80'
                }`}
              >
                {!isMini && (
                  <div className="px-1.5 pb-1.5">
                    {group.collapsible ? (
                      <button
                        type="button"
                        onClick={() => toggleGroup(group.id)}
                        className={`w-full flex items-center justify-between text-[11.5px] font-bold uppercase tracking-[0.06em] transition-colors ${
                          isDark
                            ? 'text-[#A1A1AA] hover:text-[#F4F4F5]'
                            : 'text-[#5E8BFF] hover:text-[#86A8FF]'
                        }`}
                      >
                        <span className="truncate text-left">{group.title}</span>
                        <span className="inline-flex items-center gap-1.5 shrink-0">
                          <span
                            className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold tabular-nums ${
                              isDark
                                ? 'bg-[#27272C] text-[#D4D4D8]'
                                : 'bg-[#25324B] text-[#93B4FF]'
                            }`}
                          >
                            {group.items.length}
                          </span>
                          {isGroupCollapsed ? (
                            <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                          )}
                        </span>
                      </button>
                    ) : (
                      <div
                        className={`text-[11.5px] font-bold uppercase tracking-[0.06em] ${
                          isDark ? 'text-[#A1A1AA]' : 'text-[#5E8BFF]'
                        }`}
                      >
                        {group.title}
                      </div>
                    )}
                  </div>
                )}

                {(!isGroupCollapsed || isMini) && (
                  <div
                    className={
                      isMini
                        ? 'space-y-1'
                        : `mt-0.5 ml-2.5 pl-2 border-l space-y-0.5 ${
                            isDark ? 'border-[#26262B]' : 'border-[#28344B]'
                          }`
                    }
                  >
                    {group.items.map((item) => {
                      const active = activeTab === item.key;
                      return (
                        <button
                          key={item.key}
                          type="button"
                          title={isMini ? item.label : undefined}
                          aria-label={isMini ? item.label : undefined}
                          aria-current={active ? 'page' : undefined}
                          onClick={() => handleSelect(item.key)}
                          className={`w-full flex items-center ${
                            isMini
                              ? 'justify-center px-2 py-2.5 text-[12px]'
                              : isMobileDrawer
                                ? 'gap-3 px-3 py-2.5 text-[13px]'
                                : 'gap-2.5 px-2.5 py-1.5 text-[12px]'
                          } rounded-lg transition-colors duration-150 ${
                            active
                              ? isDark
                                ? 'bg-[#27272C] text-white font-semibold shadow-2xs ring-1 ring-[#3F3F46]'
                                : 'bg-[#253454] text-[#75A2FF] font-semibold shadow-2xs ring-1 ring-[#3B5586]/60'
                              : isDark
                                ? 'text-[#A1A1AA] hover:text-white hover:bg-[#1C1C1F] font-normal'
                                : 'text-[#B8C4D6] hover:text-white hover:bg-white/[0.05] font-normal'
                          }`}
                        >
                          <span
                            className={`shrink-0 ${
                              active
                                ? isDark
                                  ? 'text-[#818CF8]'
                                  : 'text-[#75A2FF]'
                                : isDark
                                  ? 'text-[#A1A1AA]'
                                  : 'text-[#7F8EA6]'
                            }`}
                          >
                            {item.icon}
                          </span>
                          {!isMini && <span className="truncate text-left">{item.label}</span>}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </nav>

        {/* Tiện ích bổ sung trong Drawer Mobile: Chuyển đơn vị & Cài đặt App */}
        {isMobileDrawer && (
          <div
            className={`px-3 pb-3 space-y-2 border-t pt-3 shrink-0 ${
              isDark ? 'border-[#26262B]' : 'border-[#28344B]/80'
            }`}
          >
            <div className="sm:hidden">
              <div className="text-[10.5px] font-bold uppercase tracking-[0.06em] text-[#A1A1AA] mb-1.5 px-1">
                Đơn vị / Vai trò thao tác
              </div>
              {devPersonas.length > 0 ? (
                <div
                  className={`flex items-center gap-2 px-2.5 h-10 rounded-lg border ${
                    isDark
                      ? 'border-[#2E2E33] bg-[#18181B] text-[#F4F4F5]'
                      : 'border-[#2C3A54] bg-[#161D2C] text-slate-100'
                  }`}
                >
                  <Building2 className="w-4 h-4 text-[#818CF8] shrink-0" aria-hidden="true" />
                  <select
                    aria-label="Chuyển nhanh vai trò tài khoản trên di động"
                    value={session.user.email}
                    onChange={(e) => {
                      setMobileOpen(false);
                      onSwitchDevAccount(e.target.value);
                    }}
                    className="w-full min-w-0 bg-transparent text-[13px] font-medium text-white focus:outline-none"
                  >
                    {devPersonas.map((acc) => (
                      <option
                        key={acc.email}
                        value={acc.email}
                        className={isDark ? 'bg-[#18181B] text-[#F4F4F5]' : 'bg-[#161D2C] text-white'}
                      >
                        {acc.workshop_unit
                          ? `${acc.workshop_unit.name} (${acc.full_name})`
                          : `[${acc.role_code}] ${acc.full_name}`}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div
                  className={`flex items-center gap-2 px-2.5 h-10 rounded-lg border text-[13px] ${
                    isDark
                      ? 'border-[#2E2E33] bg-[#18181B] text-[#F4F4F5]'
                      : 'border-[#2C3A54] bg-[#161D2C] text-slate-200'
                  }`}
                >
                  <Building2 className="w-4 h-4 text-[#818CF8] shrink-0" aria-hidden="true" />
                  <span className="truncate">{userScopeLabel}</span>
                </div>
              )}
            </div>

            {!isStandalone && onInstallApp && (
              <button
                type="button"
                onClick={() => {
                  setMobileOpen(false);
                  onInstallApp();
                }}
                className="w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white text-[13px] font-semibold shadow-xs transition-colors"
              >
                <Download className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Cài đặt ứng dụng VICO QMS</span>
              </button>
            )}
          </div>
        )}

        {/* Chân Sidebar: Avatar tròn Xanh lục + Họ tên + Email (Chuẩn XBuddy) */}
        <div
          className={`border-t px-3 py-3 shrink-0 ${
            isDark
              ? 'bg-[#111113] border-[#26262B]'
              : 'bg-[#161D2C] border-[#263044]'
          } ${
            isMobileDrawer ? 'pb-[max(0.75rem,env(safe-area-inset-bottom))]' : ''
          }`}
        >
          <div
            className={`flex items-center ${
              isMini ? 'flex-col justify-center gap-1.5' : 'justify-between gap-2'
            }`}
          >
            {!isMini && (
              <div className="flex items-center gap-2.5 min-w-0">
                <div
                  aria-hidden="true"
                  className="w-8 h-8 rounded-full bg-[#16A34A] flex items-center justify-center text-[11px] font-bold text-white shrink-0"
                >
                  {userInitials || 'VC'}
                </div>
                <div className="min-w-0">
                  <div className="text-[12.5px] font-semibold text-white truncate leading-tight">
                    {session.user.full_name}
                  </div>
                  <div className="text-[11px] text-[#8E9BB0] truncate leading-tight mt-0.5">
                    {session.user.email}
                  </div>
                </div>
              </div>
            )}

            <div className={`flex items-center ${isMini ? 'flex-col gap-1' : 'gap-1'} shrink-0`}>
              {onOpenChangePassword && (
                <button
                  type="button"
                  onClick={onOpenChangePassword}
                  title="Đổi mật khẩu"
                  aria-label="Đổi mật khẩu"
                  className="w-8 h-8 inline-flex items-center justify-center rounded-lg text-[#8E9BB0] hover:bg-white/10 hover:text-white transition-colors duration-150 shrink-0"
                >
                  <KeyRound className="w-4 h-4" aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                onClick={onLogout}
                title="Đăng xuất hệ thống"
                aria-label="Đăng xuất hệ thống"
                className="w-8 h-8 inline-flex items-center justify-center rounded-lg text-[#8E9BB0] hover:bg-rose-600 hover:text-white transition-colors duration-150 shrink-0"
              >
                <LogOut className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div
      className={`min-h-screen flex transition-colors duration-200 ${
        isDark ? 'bg-[#0A0A0A] text-[#F4F4F5]' : 'bg-[#F8F9FB] text-[#101828]'
      }`}
    >
      {/* Liên kết Bỏ qua điều hướng cho người dùng bàn phím */}
      <a
        href="#vico-main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:bg-[#4F46E5] focus:text-white focus:px-4 focus:py-2 focus:rounded-lg focus:text-xs focus:font-semibold"
      >
        Chuyển thẳng tới nội dung chính
      </a>

      {/* Sidebar cố định bên trái trên Desktop */}
      <aside
        className={`hidden lg:flex flex-col shrink-0 border-r sticky top-0 h-screen transition-[width] duration-200 z-30 ${
          isDark ? 'border-[#26262B]' : 'border-[#263044]'
        } ${
          collapsed ? 'w-[64px]' : 'w-[248px]'
        }`}
      >
        {renderSidebarContent(false)}
      </aside>

      {/* Drawer trên Mobile & Tablet */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex" role="dialog" aria-modal="true">
          <div
            className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative w-[264px] max-w-[85vw] h-full shadow-2xl z-10">
            {renderSidebarContent(true)}
          </aside>
        </div>
      )}

      {/* Khung Nội dung chính + Thanh Top Header Trắng Sạch Chuẩn XBuddy */}
      <div className="flex-1 flex flex-col min-w-0">
        <header
          className={`sticky top-0 z-20 min-h-[calc(3.5rem+env(safe-area-inset-top))] pt-[env(safe-area-inset-top)] px-3 sm:px-6 border-b flex items-center justify-between gap-2 sm:gap-3 transition-colors duration-200 ${
            isDark
              ? 'bg-[#141416] border-[#26262B] text-[#F4F4F5]'
              : 'bg-white border-[#EAECF0] text-[#101828]'
          }`}
        >
          {/* Trái: Breadcrumb phân cấp mảnh gọn */}
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className={`lg:hidden w-9 h-9 inline-flex items-center justify-center rounded-lg border transition-colors ${
                isDark
                  ? 'bg-[#1C1C1F] border-[#2E2E33] text-[#F4F4F5] hover:bg-[#27272C]'
                  : 'bg-[#F9FAFB] border-[#EAECF0] text-[#344054] hover:bg-slate-100'
              }`}
              aria-label="Mở thanh điều hướng"
            >
              <Menu className="w-4 h-4" aria-hidden="true" />
            </button>

            <nav
              aria-label="Đường dẫn vị trí"
              className="flex items-center gap-1.5 text-[13px] min-w-0 truncate"
            >
              <button
                type="button"
                onClick={() =>
                  handleSelect(
                    canViewReports ? 'chairman_dashboard' : flatVisibleItems[0]?.key || 'daily_report',
                  )
                }
                className={`hidden sm:inline transition-colors ${
                  isDark
                    ? 'text-[#A1A1AA] hover:text-white'
                    : 'text-[#667085] hover:text-[#101828]'
                }`}
              >
                VICO QMS
              </button>
              <ChevronRight
                className={`hidden sm:inline w-3.5 h-3.5 shrink-0 ${
                  isDark ? 'text-[#52525B]' : 'text-[#98A2B3]'
                }`}
                aria-hidden="true"
              />
              <span
                className={`hidden md:inline truncate ${
                  isDark ? 'text-[#A1A1AA]' : 'text-[#667085]'
                }`}
              >
                {activeGroupTitle}
              </span>
              <ChevronRight
                className={`hidden md:inline w-3.5 h-3.5 shrink-0 ${
                  isDark ? 'text-[#52525B]' : 'text-[#98A2B3]'
                }`}
                aria-hidden="true"
              />
              <span
                className={`font-semibold truncate ${
                  isDark ? 'text-white' : 'text-[#101828]'
                }`}
              >
                {activeItem?.label || 'Hệ thống Quản lý Chất lượng'}
              </span>
            </nav>
          </div>

          {/* Giữa: Ô Tìm kiếm nhanh toàn cục (Ctrl+K / ⌘K) */}
          <div className="hidden md:flex flex-1 max-w-sm mx-4 justify-center">
            <button
              type="button"
              onClick={() => setQuickJumpOpen(true)}
              className={`w-full h-9 px-3 rounded-lg border flex items-center justify-between text-[13px] transition-colors ${
                isDark
                  ? 'bg-[#1C1C1F] border-[#2E2E33] text-[#A1A1AA] hover:border-[#3F3F46]'
                  : 'bg-[#F9FAFB] border-[#E4E7EC] text-[#667085] hover:bg-[#F2F4F7]'
              }`}
            >
              <span className="flex items-center gap-2 truncate">
                <Search className="w-3.5 h-3.5 text-[#98A2B3] shrink-0" aria-hidden="true" />
                <span className="truncate">Tìm kiếm... (Ctrl+K)</span>
              </span>
              <kbd
                className={`px-1.5 py-0.5 rounded border text-[10px] font-mono ${
                  isDark
                    ? 'bg-[#141416] border-[#2E2E33] text-[#A1A1AA]'
                    : 'bg-white border-[#D0D5DD] text-[#667085]'
                }`}
              >
                ⌘K
              </kbd>
            </button>
          </div>

          {/* Phải: Cụm Tiện ích Topbar Chuẩn XBuddy */}
          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            {canEditReports && activeTab !== 'daily_report' && (
              <button
                type="button"
                onClick={() => handleSelect('daily_report')}
                className="hidden xl:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12.5px] font-semibold bg-[#4F46E5] hover:bg-[#4338CA] text-white shadow-2xs transition-colors duration-150"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Báo cáo ca mới</span>
              </button>
            )}

            {!isStandalone && onInstallApp && (
              <button
                type="button"
                onClick={onInstallApp}
                title="Cài đặt ứng dụng VICO QMS lên thiết bị"
                aria-label="Cài đặt ứng dụng VICO QMS"
                className={`h-8 px-2 sm:px-3 rounded-lg border text-[12px] font-semibold inline-flex items-center gap-1.5 transition-colors duration-150 ${
                  isDark
                    ? 'border-[#2E2E33] bg-[#1C1C1F] text-[#818CF8] hover:bg-[#27272C]'
                    : 'border-[#C7D2FE] bg-[#EEF2FF] text-[#4F46E5] hover:bg-[#E0E7FF]'
                }`}
              >
                <Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span className="sm:hidden">App</span>
                <span className="hidden sm:inline">Cài đặt App</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setQuickJumpOpen(true)}
              title="Danh sách phân hệ nhanh (Ctrl+K)"
              aria-label="Mở bảng chuyển nhanh phân hệ"
              className={`w-8 h-8 inline-flex items-center justify-center rounded-lg transition-colors ${
                isDark
                  ? 'text-[#A1A1AA] hover:text-white hover:bg-[#27272C]'
                  : 'text-[#667085] hover:text-[#101828] hover:bg-[#F2F4F7]'
              }`}
            >
              <LayoutGrid className="w-4 h-4" aria-hidden="true" />
            </button>

            <span
              className={`hidden sm:inline-flex items-center gap-1 px-2 py-1 rounded-md text-[12px] font-medium ${
                isDark ? 'text-[#D4D4D8]' : 'text-[#475467]'
              }`}
            >
              <Globe
                className={`w-3.5 h-3.5 ${isDark ? 'text-[#A1A1AA]' : 'text-[#667085]'}`}
                aria-hidden="true"
              />
              <span>VI</span>
            </span>

            <button
              type="button"
              onClick={onToggleTheme}
              aria-pressed={isDark}
              aria-label={
                isDark ? 'Chuyển sang giao diện Sáng' : 'Chuyển sang giao diện Tối'
              }
              title={isDark ? 'Chuyển sang giao diện Sáng' : 'Chuyển sang giao diện Tối'}
              className={`w-8 h-8 inline-flex items-center justify-center rounded-lg transition-colors duration-150 ${
                isDark
                  ? 'text-amber-300 hover:bg-[#27272C]'
                  : 'text-[#667085] hover:text-[#101828] hover:bg-[#F2F4F7]'
              }`}
            >
              {isDark ? (
                <Sun className="w-4 h-4" aria-hidden="true" />
              ) : (
                <Moon className="w-4 h-4" aria-hidden="true" />
              )}
            </button>

            {/* Chuông thông báo nhắc nhở KPH, HDCN & Duyệt Lương khoán */}
            {Boolean(perms['tech_meeting.view'] || perms['piecework.view']) && (
              <div className="relative" ref={bellRef}>
                <button
                  type="button"
                  onClick={() => {
                    const next = !bellOpen;
                    setBellOpen(next);
                    if (next && onRefreshReminders) {
                      onRefreshReminders();
                    }
                  }}
                  title="Thông báo nhắc nhở KPH & HDCN cần xử lý"
                  aria-label={`Thông báo nhắc nhở (${reminders.length})`}
                  aria-expanded={bellOpen}
                  className="relative w-9 h-9 rounded-full bg-[#2C4A70] hover:bg-[#213856] text-white inline-flex items-center justify-center shadow-2xs transition-colors duration-150"
                >
                  <Bell className="w-4 h-4 fill-white text-white" aria-hidden="true" />
                  {reminders.length > 0 && (
                    <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#EF4444] text-white text-[10px] font-extrabold leading-none flex items-center justify-center ring-2 ring-white tabular-nums">
                      {reminders.length > 99 ? '99+' : reminders.length}
                    </span>
                  )}
                </button>

                {bellOpen && (
                  <div
                    className={`fixed inset-x-3 top-16 sm:absolute sm:inset-auto sm:right-0 sm:top-auto sm:mt-2 sm:w-[420px] rounded-xl border shadow-2xl overflow-hidden z-50 ${
                      isDark
                        ? 'bg-[#18181B] border-[#2E2E33] text-[#F4F4F5]'
                        : 'bg-white border-[#EAECF0] text-[#101828]'
                    }`}
                  >
                    <div
                      className={`px-4 py-3 border-b flex items-center justify-between gap-2 ${
                        isDark ? 'border-[#26262B] bg-[#141416]' : 'border-[#EAECF0] bg-[#F9FAFB]'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <Bell
                          className={`w-4 h-4 ${isDark ? 'text-[#818CF8]' : 'text-[#4F46E5]'}`}
                          aria-hidden="true"
                        />
                        <span className="text-xs font-bold">
                          Nhắc nhở cần xử lý ({reminders.length})
                        </span>
                      </div>
                      {onRefreshReminders && (
                        <button
                          type="button"
                          onClick={onRefreshReminders}
                          className={`inline-flex items-center gap-1 text-[11px] font-semibold hover:underline ${
                            isDark ? 'text-[#818CF8]' : 'text-[#4F46E5]'
                          }`}
                        >
                          <RefreshCw className="w-3 h-3" aria-hidden="true" />
                          Làm mới
                        </button>
                      )}
                    </div>

                    <div
                      className={`max-h-[72dvh] sm:max-h-[420px] overflow-y-auto divide-y ${
                        isDark ? 'divide-[#26262B]' : 'divide-slate-100'
                      }`}
                    >
                      {reminders.length === 0 ? (
                        <div className="py-8 px-4 text-center space-y-1.5">
                          <CheckCircle2 className="w-6 h-6 text-emerald-500 mx-auto" />
                          <div
                            className={`text-xs font-semibold ${
                              isDark ? 'text-[#F4F4F5]' : 'text-slate-700'
                            }`}
                          >
                            Không có nhắc nhở nào đang treo
                          </div>
                          <p className={`text-[11px] ${isDark ? 'text-[#A1A1AA]' : 'text-slate-400'}`}>
                            Toàn bộ HDCN và các bước duyệt Hồ sơ KPH đều đang đúng tiến độ.
                          </p>
                        </div>
                      ) : (
                        reminders.map((item) => {
                          const styleByKind =
                            item.kind === 'HDCN_REISSUE'
                              ? {
                                  rowBg: 'bg-amber-50/70 hover:bg-amber-50',
                                  badge: isDark
                                    ? 'bg-amber-950/60 text-amber-200 border-amber-700/60'
                                    : 'bg-amber-100 text-amber-900 border-amber-300',
                                  icon: (
                                    <FileWarning
                                      className={`w-3.5 h-3.5 shrink-0 ${
                                        isDark ? 'text-amber-300' : 'text-amber-700'
                                      }`}
                                    />
                                  ),
                                }
                              : item.kind === 'OVERDUE_ACTION'
                                ? {
                                    rowBg: 'bg-rose-50/60 hover:bg-rose-50',
                                    badge: isDark
                                      ? 'bg-rose-950/60 text-rose-200 border-rose-700/60'
                                      : 'bg-rose-100 text-rose-800 border-rose-200',
                                    icon: (
                                      <AlertTriangle
                                        className={`w-3.5 h-3.5 shrink-0 ${
                                          isDark ? 'text-rose-300' : 'text-rose-600'
                                        }`}
                                      />
                                    ),
                                  }
                                : item.kind === 'STEP6_LESSON'
                                  ? {
                                      rowBg: 'bg-purple-50/40 hover:bg-purple-50/80',
                                      badge: isDark
                                        ? 'bg-purple-950/60 text-purple-200 border-purple-700/60'
                                        : 'bg-purple-100 text-purple-800 border-purple-200',
                                      icon: (
                                        <Award
                                          className={`w-3.5 h-3.5 shrink-0 ${
                                            isDark ? 'text-purple-300' : 'text-purple-700'
                                          }`}
                                        />
                                      ),
                                    }
                                  : {
                                      rowBg: 'bg-indigo-50/40 hover:bg-indigo-50/80',
                                      badge: isDark
                                        ? 'bg-indigo-950/60 text-indigo-200 border-indigo-700/60'
                                        : 'bg-indigo-100 text-indigo-800 border-indigo-200',
                                      icon: (
                                        <Clock
                                          className={`w-3.5 h-3.5 shrink-0 ${
                                            isDark ? 'text-indigo-300' : 'text-[#4F46E5]'
                                          }`}
                                        />
                                      ),
                                    };

                          return (
                            <div
                              key={item.id}
                              className={`px-4 py-3 space-y-1.5 transition-colors text-xs ${
                                isDark ? 'hover:bg-[#27272C]' : styleByKind.rowBg
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10.5px] font-bold ${styleByKind.badge}`}
                                >
                                  {styleByKind.icon}
                                  {item.badgeLabel}
                                </span>

                                <button
                                  type="button"
                                  onClick={() => {
                                    setBellOpen(false);
                                    if (
                                      item.pieceworkSheetId &&
                                      onOpenReminderPieceworkSheet
                                    ) {
                                      onOpenReminderPieceworkSheet(
                                        item.pieceworkSheetId,
                                      );
                                    } else if (onOpenReminderTicket) {
                                      onOpenReminderTicket(item.ticketId);
                                    }
                                  }}
                                  className={`text-[11.5px] font-bold underline shrink-0 ${
                                    isDark
                                      ? 'text-[#818CF8] hover:text-[#A5B4FC]'
                                      : 'text-[#4F46E5] hover:text-[#4338CA]'
                                  }`}
                                >
                                  Mở xử lý →
                                </button>
                              </div>

                              <div
                                className={`font-bold leading-snug ${
                                  isDark ? 'text-[#F4F4F5]' : 'text-slate-900'
                                }`}
                              >
                                {item.title}
                              </div>
                              <div
                                className={`text-[11.5px] leading-relaxed line-clamp-2 ${
                                  isDark ? 'text-[#D4D4D8]' : 'text-slate-600'
                                }`}
                              >
                                {item.detail}
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Dropdown Đơn vị / Chuyển nhanh vai trò kiểu "Demo Company... v" của XBuddy */}
            {devPersonas.length > 0 ? (
              <div
                className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 h-8 rounded-lg border text-[12.5px] font-medium ${
                  isDark
                    ? 'bg-[#1C1C1F] border-[#2E2E33] text-[#F4F4F5]'
                    : 'bg-white border-[#EAECF0] text-[#344054] hover:bg-[#F9FAFB]'
                }`}
              >
                <Building2
                  className={`w-3.5 h-3.5 shrink-0 ${isDark ? 'text-[#A1A1AA]' : 'text-[#667085]'}`}
                  aria-hidden="true"
                />
                <select
                  aria-label="Chuyển nhanh vai trò tài khoản"
                  value={session.user.email}
                  onChange={(e) => onSwitchDevAccount(e.target.value)}
                  className="bg-transparent text-[12.5px] font-medium max-w-[170px] truncate focus:outline-none"
                >
                  {devPersonas.map((acc) => (
                    <option
                      key={acc.email}
                      value={acc.email}
                      className={isDark ? 'bg-[#18181B] text-[#F4F4F5]' : 'bg-white text-slate-900'}
                    >
                      {acc.workshop_unit
                        ? `${acc.workshop_unit.name} (${acc.full_name})`
                        : `[${acc.role_code}] ${acc.full_name}`}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div
                className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 h-8 rounded-lg border text-[12.5px] font-medium ${
                  isDark
                    ? 'bg-[#1C1C1F] border-[#2E2E33] text-[#F4F4F5]'
                    : 'bg-[#F9FAFB] border-[#EAECF0] text-[#344054]'
                }`}
              >
                <Building2
                  className={`w-3.5 h-3.5 ${isDark ? 'text-[#A1A1AA]' : 'text-[#667085]'}`}
                  aria-hidden="true"
                />
                <span className="truncate max-w-[160px]">{userScopeLabel}</span>
              </div>
            )}

            {/* Cụm Avatar Xanh lục + Tên ngắn + Đổi mật khẩu ở góc phải Topbar */}
            <div className="flex items-center gap-2 pl-1">
              <div
                aria-hidden="true"
                className="w-7 h-7 rounded-full bg-[#16A34A] text-white text-[11px] font-bold flex items-center justify-center shrink-0"
              >
                {userInitials || 'VC'}
              </div>
              <span
                className={`hidden lg:inline text-[13px] font-medium ${
                  isDark ? 'text-[#F4F4F5]' : 'text-[#101828]'
                }`}
              >
                {userShortName}
              </span>
              {onOpenChangePassword && (
                <button
                  type="button"
                  onClick={onOpenChangePassword}
                  title="Đổi mật khẩu tài khoản"
                  aria-label="Đổi mật khẩu tài khoản"
                  className={`w-8 h-8 inline-flex items-center justify-center rounded-lg border transition-colors ${
                    isDark
                      ? 'bg-[#1C1C1F] border-[#2E2E33] text-[#A1A1AA] hover:text-white'
                      : 'bg-white border-[#EAECF0] text-[#475467] hover:bg-[#F9FAFB]'
                  }`}
                >
                  <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        </header>

        <main
          id="vico-main-content"
          className="flex-1 max-w-[1480px] w-full mx-auto px-3.5 sm:px-6 lg:px-7 pt-4 sm:pt-6 pb-24 md:pb-6 vico-theme-scope"
        >
          {children}
        </main>
      </div>

      {/* Thanh Điều Hướng Đáy Mobile (Android & iPhone) */}
      <nav
        aria-label="Điều hướng nhanh di động"
        className={`md:hidden fixed bottom-0 inset-x-0 z-30 border-t pb-[env(safe-area-inset-bottom)] backdrop-blur-md transition-colors ${
          isDark
            ? 'bg-[#141416]/95 border-[#26262B] text-[#A1A1AA]'
            : 'bg-white/95 border-[#EAECF0] text-[#475467]'
        }`}
      >
        <div
          className="grid"
          style={{
            gridTemplateColumns: `repeat(${bottomPrimaryItems.length + 1}, minmax(0, 1fr))`,
          }}
        >
          {bottomPrimaryItems.map((item) => {
            const active = activeTab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => handleSelect(item.key)}
                aria-current={active ? 'page' : undefined}
                className={`min-h-[54px] px-1 py-1.5 flex flex-col items-center justify-center gap-0.5 transition-colors ${
                  active
                    ? isDark
                      ? 'text-[#818CF8] font-semibold'
                      : 'text-[#4F46E5] font-semibold'
                    : isDark
                      ? 'text-[#A1A1AA] hover:text-[#F4F4F5]'
                      : 'text-[#667085] hover:text-[#101828]'
                }`}
              >
                <span className="shrink-0">{item.icon}</span>
                <span className="text-[10px] leading-tight truncate max-w-full px-0.5">
                  {MOBILE_BOTTOM_LABELS[item.key] || item.label}
                </span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            aria-label="Mở đầy đủ menu phân hệ"
            className={`min-h-[54px] px-1 py-1.5 flex flex-col items-center justify-center gap-0.5 transition-colors ${
              !activeInBottomPrimary
                ? isDark
                  ? 'text-[#818CF8] font-semibold'
                  : 'text-[#4F46E5] font-semibold'
                : isDark
                  ? 'text-[#A1A1AA] hover:text-[#F4F4F5]'
                  : 'text-[#667085] hover:text-[#101828]'
            }`}
          >
            <Menu className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="text-[10px] leading-tight">Menu</span>
          </button>
        </div>
      </nav>

      {/* Bảng Chuyển Nhanh Phân Hệ (Ctrl+K / ⌘K Command Palette) */}
      {quickJumpOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-2xs flex items-start justify-center pt-12 sm:pt-20 px-3 sm:px-4"
          role="dialog"
          aria-modal="true"
          aria-label="Tìm kiếm và chuyển nhanh phân hệ"
          onClick={() => setQuickJumpOpen(false)}
        >
          <div
            className={`w-full max-w-lg rounded-xl border shadow-2xl overflow-hidden ${
              isDark
                ? 'bg-[#18181B] border-[#2E2E33] text-[#F4F4F5]'
                : 'bg-white border-[#EAECF0] text-[#101828]'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              className={`flex items-center gap-2.5 px-4 py-3 border-b ${
                isDark ? 'border-[#26262B]' : 'border-[#EAECF0]'
              }`}
            >
              <Search className="w-4 h-4 text-[#A1A1AA] shrink-0" aria-hidden="true" />
              <input
                type="search"
                autoFocus
                value={quickQuery}
                onChange={(e) => setQuickQuery(e.target.value)}
                placeholder="Nhập tên phân hệ, nghiệp vụ hoặc biểu mẫu..."
                className="w-full bg-transparent text-sm focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setQuickJumpOpen(false)}
                className={`text-xs px-2 py-0.5 rounded border ${
                  isDark
                    ? 'border-[#2E2E33] text-[#A1A1AA]'
                    : 'border-[#D0D5DD] text-[#667085]'
                }`}
              >
                ESC
              </button>
            </div>
            <div className="max-h-[60dvh] sm:max-h-80 overflow-y-auto p-2 space-y-1">
              {filteredQuickItems.map((it) => {
                const isCurrent = it.key === activeTab;
                return (
                  <button
                    key={it.key}
                    type="button"
                    onClick={() => handleSelect(it.key)}
                    className={`w-full text-left px-3 py-2.5 rounded-lg flex items-start gap-3 transition-colors ${
                      isCurrent
                        ? isDark
                          ? 'bg-[#27272C] text-[#818CF8]'
                          : 'bg-[#EEF2FF] text-[#4338CA]'
                        : isDark
                          ? 'hover:bg-[#27272C] text-[#F4F4F5]'
                          : 'hover:bg-[#F9FAFB] text-[#101828]'
                    }`}
                  >
                    <span className={`mt-0.5 ${isDark ? 'text-[#818CF8]' : 'text-[#4F46E5]'}`}>
                      {it.icon}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13px] font-semibold">{it.label}</span>
                      <span
                        className={`block text-[11.5px] truncate ${
                          isDark ? 'text-[#A1A1AA]' : 'text-[#667085]'
                        }`}
                      >
                        {it.subtitle}
                      </span>
                    </span>
                    <span className="text-[10.5px] font-medium text-[#A1A1AA] shrink-0">
                      {it.groupTitle}
                    </span>
                  </button>
                );
              })}
              {!isStandalone &&
                onInstallApp &&
                (!quickQuery.trim() ||
                  'cài đặt ứng dụng app pwa mobile'.includes(
                    quickQuery.trim().toLowerCase(),
                  )) && (
                  <button
                    type="button"
                    onClick={() => {
                      setQuickJumpOpen(false);
                      setQuickQuery('');
                      onInstallApp();
                    }}
                    className={`w-full text-left px-3 py-2.5 rounded-lg flex items-start gap-3 transition-colors border-t mt-1 pt-2.5 ${
                      isDark
                        ? 'border-[#26262B] hover:bg-[#27272C] text-[#818CF8]'
                        : 'border-[#EAECF0] hover:bg-[#EEF2FF] text-[#4F46E5]'
                    }`}
                  >
                    <span className="mt-0.5">
                      <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13px] font-semibold">
                        Cài đặt ứng dụng VICO QMS
                      </span>
                      <span
                        className={`block text-[11.5px] truncate ${
                          isDark ? 'text-[#A1A1AA]' : 'text-[#667085]'
                        }`}
                      >
                        Thêm VICO QMS lên máy tính, Android, iPhone hoặc iPad
                      </span>
                    </span>
                    <span className="text-[10.5px] font-medium text-[#A1A1AA] shrink-0">
                      Tiện ích
                    </span>
                  </button>
                )}
              {filteredQuickItems.length === 0 && (
                <div className="py-8 text-center text-xs text-[#A1A1AA]">
                  Không tìm thấy phân hệ phù hợp với từ khóa.
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
