import React, { useEffect, useMemo, useRef, useState } from 'react';
import { foldVietnamese } from '../utils/guideSearch';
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
  CircleHelp,
  ClipboardCheck,
  Clock,
  Coins,
  Database,
  Download,
  FileEdit,
  FileWarning,
  FlaskConical,
  KeyRound,
  LayoutGrid,
  LogOut,
  Menu,
  Moon,
  RefreshCw,
  Search,
  Shield,
  Sun,
  X,
} from 'lucide-react';
import type {
  AuthSession,
  DefectTicketItem,
  PieceworkClaimSheetItem,
  UserOut,
} from '../types';
import { formatDateVn } from '../utils/formatters';
import { guidePageUrl, openGuide } from '../utils/guide';
import {
  canAccessTab,
  type CanonicalNavTabKey,
  getMobileBottomPriority,
  type NavTabKey,
  resolveBreadcrumbTarget,
} from '../utils/navigation';

export type { CanonicalNavTabKey, NavTabKey };

export type ThemeMode = 'light' | 'dark';

export type ReminderKind =
  | 'HDCN_REISSUE'
  | 'STEP3_APPROVAL'
  | 'STEP6_LESSON'
  | 'OVERDUE_ACTION'
  | 'PIECEWORK_KSCL'
  | 'PIECEWORK_DIRECTOR'
  | 'PIECEWORK_RETURNED'
  | 'AGENT_PROPOSALS';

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

export function buildAppRemindersFromTickets(
  tickets: DefectTicketItem[],
): AppReminderItem[] {
  const items: AppReminderItem[] = [];
  const todayIso = new Date().toISOString().slice(0, 10);

  for (const t of tickets) {
    if (t.status === 'CLOSED_EFFECTIVE' || t.status === 'CLOSED') continue;

    // 1. Nhắc Phòng NCCN ban hành lại HDCN đang treo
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
      latestRec.effectiveness_status === 'PENDING' &&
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
        detail: `Hạn ${formatDateVn(latestRec.due_date)}${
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
  activeTab: CanonicalNavTabKey;
  defaultTab?: CanonicalNavTabKey;
  onSelectTab: (tab: CanonicalNavTabKey) => void;
  devPersonas: UserOut[];
  onSwitchDevAccount: (email: string) => void;
  onLogout: () => void;
  onOpenChangePassword?: () => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
  sidebarForcedMini?: boolean;
  isStandalone?: boolean;
  onInstallApp?: () => void;
  reminders?: AppReminderItem[];
  onOpenReminderTicket?: (ticketId: number) => void;
  onOpenReminderPieceworkSheet?: (sheetId: number) => void;
  onOpenReminderAgentOps?: () => void;
  onRefreshReminders?: () => void;
  children: React.ReactNode;
}

interface NavItemDef {
  key: CanonicalNavTabKey;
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

const MOBILE_BOTTOM_LABELS: Record<CanonicalNavTabKey, string> = {
  chairman_dashboard: 'Dashboard',
  tech_meeting: 'KPH & HĐKP',
  kaizen: 'Tri thức',
  lfc_plan_packing: 'Bãi rót LFC',
  daily_report: 'Báo cáo Ca',
  report_book: 'Sổ CL',
  piecework_scrap: 'Khoán/Lỗi',
  kaizen_projects: 'Dự án',
  nccn_hub: 'Danh mục',
  rbac_settings: 'Quản trị',
};

export const Layout: React.FC<LayoutProps> = ({
  session,
  activeTab,
  defaultTab,
  onSelectTab,
  devPersonas,
  onSwitchDevAccount,
  onLogout,
  onOpenChangePassword,
  theme,
  onToggleTheme,
  sidebarForcedMini = false,
  isStandalone = false,
  onInstallApp,
  reminders = [],
  onOpenReminderTicket,
  onOpenReminderPieceworkSheet,
  onOpenReminderAgentOps,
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
  const [avatarMenuOpen, setAvatarMenuOpen] = useState(false);

  const bellRef = useRef<HTMLDivElement | null>(null);
  const avatarMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onDocClick = (ev: MouseEvent) => {
      const target = ev.target as Node;
      if (bellRef.current && !bellRef.current.contains(target)) {
        setBellOpen(false);
      }
      if (avatarMenuRef.current && !avatarMenuRef.current.contains(target)) {
        setAvatarMenuOpen(false);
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
        setAvatarMenuOpen(false);
        setMobileOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const toggleCollapsed = () => {
    if (sidebarForcedMini) return;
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

  const allowDailyOverride = activeTab === 'daily_report';

  // 10 mục cấp 1 tinh gọn trong 3 nhóm theo bản thiết kế Vòng 2
  const navGroups: NavGroupDef[] = useMemo(
    () => [
      {
        id: 'overview_knowledge',
        title: 'Điều hành & Tri thức',
        collapsible: true,
        items: [
          {
            key: 'chairman_dashboard',
            label: 'Dashboard Điều hành',
            subtitle:
              'Giám sát độc lập từng phân xưởng — Tách bạch % Hỏng & % Xử lý',
            icon: <BarChart3 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
            visible: canAccessTab('chairman_dashboard', session),
          },
          {
            key: 'tech_meeting',
            label: 'Họp CN & Hồ sơ KPH',
            subtitle:
              'Bảng tổng hợp lỗi, khiếu nại khách hàng & Hồ sơ KPH 6 bước khép kín',
            icon: (
              <ClipboardCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            ),
            visible: canAccessTab('tech_meeting', session),
          },
          {
            key: 'kaizen',
            label: 'Kho Tri thức & AI',
            subtitle:
              'Kho tri thức phân cấp nguồn, Ontology đúc & kiểm soát ngân sách AI',
            icon: (
              <FlaskConical className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            ),
            visible: canAccessTab('kaizen', session),
          },
        ],
      },
      {
        id: 'production_reports',
        title: 'Sản xuất & Báo cáo',
        collapsible: true,
        items: [
          {
            key: 'lfc_plan_packing',
            label: 'Vận hành Bãi rót LFC',
            subtitle:
              'Kế hoạch đúc, xếp số thùng & Bãi rót 1 chạm (Bơm 1 / Bơm 2) tự đổ BM.04.02',
            icon: <Boxes className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
            visible: canAccessTab('lfc_plan_packing', session),
          },
          {
            key: 'daily_report',
            label: 'Báo cáo Ca sản xuất',
            subtitle:
              'Lập báo cáo công nghệ đúc BM.KTCN.04.02 & đánh giá chất lượng BM.KTCN.04.03',
            icon: <FileEdit className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
            visible: canAccessTab('daily_report', session, {
              allowDailyReportOverride: allowDailyOverride,
            }),
          },
          {
            key: 'report_book',
            label: 'Sổ Báo cáo Chất lượng',
            subtitle:
              'Tra cứu, lọc, xem chi tiết, mở khóa 24h & in sổ BM.KTCN.04.03 / BM.KTCN.04.02',
            icon: (
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            ),
            visible: canAccessTab('report_book', session),
          },
          {
            key: 'piecework_scrap',
            label: 'Khoán & Hàng hủy/Lỗi',
            subtitle:
              'Sổ hàng hủy bù công đoạn, hàng lỗi xử lý phát sinh & Phiếu tổng hợp trình duyệt',
            icon: <Coins className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
            visible: canAccessTab('piecework_scrap', session),
          },
        ],
      },
      {
        id: 'improvement_system',
        title: 'Cải tiến & Hệ thống',
        collapsible: true,
        items: [
          {
            key: 'kaizen_projects',
            label: 'Dự án Cải tiến',
            subtitle:
              'Kanban & Danh sách dự án, task công việc, phê duyệt & báo cáo dự án',
            icon: <LayoutGrid className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
            visible: canAccessTab('kaizen_projects', session),
          },
          {
            key: 'nccn_hub',
            label: 'Danh mục Chuẩn NCCN',
            subtitle:
              'Danh mục sản phẩm, Hồ sơ kỹ thuật SP, vật liệu, khách hàng, xưởng & loại lỗi',
            icon: <Database className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
            visible: canAccessTab('nccn_hub', session),
          },
          {
            key: 'rbac_settings',
            label: 'Quản trị Hệ thống',
            subtitle:
              'Phân quyền RBAC, Google Drive Token, Model AI & Kết nối MiniPC LFC',
            icon: <Shield className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
            visible: canAccessTab('rbac_settings', session),
          },
        ],
      },
    ],
    [session, allowDailyOverride],
  );

  const visibleGroups = useMemo(
    () =>
      navGroups
        .map((g) => ({
          ...g,
          items: g.items.filter((i) => i.visible),
        }))
        .filter((g) => g.items.length > 0),
    [navGroups],
  );

  const flatVisibleItems = useMemo(
    () =>
      visibleGroups.flatMap((g) =>
        g.items.map((item) => ({ ...item, groupTitle: g.title })),
      ),
    [visibleGroups],
  );

  let activeGroupTitle = 'Điều hành & Tri thức';
  let activeItem: NavItemDef | undefined;
  for (const g of visibleGroups) {
    const found = g.items.find((i) => i.key === activeTab);
    if (found) {
      activeGroupTitle = g.title;
      activeItem = found;
      break;
    }
  }

  const handleSelect = (key: CanonicalNavTabKey) => {
    onSelectTab(key);
    setMobileOpen(false);
    setQuickJumpOpen(false);
    setQuickQuery('');
  };

  const userScopeLabel = session.user.workshop_unit
    ? session.user.workshop_unit.name
    : ROLE_LABELS[session.user.role_code] || session.user.role_code;

  const ROLE_SHORT_LABELS: Record<string, string> = {
    ADMIN: 'Admin',
    PHONG_KSCL: 'KSCL',
    QT_DU_LIEU_NCCN: 'Dữ liệu NCCN',
    KY_SU_NCCN: 'Kỹ sư NCCN',
    GIAM_DOC_KY_THUAT: 'GĐ Kỹ thuật',
    BAN_GIAM_DOC: 'Ban Giám đốc',
  };

  const cleanFullName = session.user.full_name.replace(/\([^)]*\)/g, ' ').trim();
  const nameParts = cleanFullName
    .split(/\s+/)
    .map((p) => p.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''))
    .filter(Boolean);
  const fallbackParts = session.user.full_name.split(/\s+/).filter(Boolean);
  const effectiveParts = nameParts.length > 0 ? nameParts : fallbackParts;
  const userShortName =
    session.user.workshop_unit?.name ||
    ROLE_SHORT_LABELS[session.user.role_code] ||
    cleanFullName ||
    session.user.full_name;
  const userInitials = session.user.workshop_unit?.code
    ? session.user.workshop_unit.code.replace(/^PX_/, '').slice(0, 2)
    : effectiveParts
        .slice(-2)
        .map((p) => p[0]?.toUpperCase() || '')
        .join('') || 'VC';

  const foldedQuickQuery = foldVietnamese(quickQuery.trim());
  const filteredQuickItems = flatVisibleItems.filter((it) => {
    if (!foldedQuickQuery) return true;
    return (
      foldVietnamese(it.label).includes(foldedQuickQuery) ||
      foldVietnamese(it.subtitle).includes(foldedQuickQuery) ||
      foldVietnamese(it.groupTitle).includes(foldedQuickQuery)
    );
  });
  const showQuickGuide =
    !foldedQuickQuery ||
    foldVietnamese('hướng dẫn sử dụng hdsd trợ giúp').includes(foldedQuickQuery);
  const showQuickInstall =
    !isStandalone &&
    Boolean(onInstallApp) &&
    (!foldedQuickQuery ||
      foldVietnamese('cài đặt ứng dụng app pwa mobile').includes(foldedQuickQuery));

  const bottomPriorityKeys = useMemo(
    () => getMobileBottomPriority(session),
    [session],
  );
  const bottomPrimaryItems = useMemo(
    () =>
      bottomPriorityKeys
        .map((k) => flatVisibleItems.find((item) => item.key === k))
        .filter((item): item is (typeof flatVisibleItems)[number] => Boolean(item))
        .slice(0, 4),
    [bottomPriorityKeys, flatVisibleItems],
  );
  const activeInBottomPrimary = bottomPrimaryItems.some(
    (item) => item.key === activeTab,
  );

  const desktopMini = collapsed || sidebarForcedMini;
  const breadcrumbTarget = resolveBreadcrumbTarget(
    session,
    defaultTab || flatVisibleItems[0]?.key,
  );

  const renderSidebarContent = (isMobileDrawer: boolean) => {
    const isMini = !isMobileDrawer && desktopMini;

    return (
      <div
        className="flex flex-col h-full text-slate-100 select-none"
        style={{ backgroundColor: 'var(--vico-sidebar-bg)' }}
      >
        {/* Thương hiệu VICO QMS + Nút Thu gọn */}
        <div
          className={`min-h-14 py-2 px-3.5 border-b flex items-center ${
            isMini ? 'justify-center' : 'justify-between'
          } gap-2 shrink-0`}
          style={{
            backgroundColor: 'var(--vico-sidebar-darker)',
            borderColor: 'var(--vico-sidebar-border)',
          }}
        >
          {!isMini && (
            <div className="flex items-center gap-2.5 min-w-0">
              <img
                src="/vico-logo.jpg"
                alt="VICO Logo"
                className="h-8 w-auto object-contain rounded-md bg-white px-1 py-0.5 shrink-0 shadow-2xs"
              />
              <div className="min-w-0">
                <div className="font-bold tracking-tight text-[15px] leading-tight text-white whitespace-normal break-words">
                  VICO QMS
                </div>
                <p className="text-[9.5px] font-semibold tracking-[0.04em] text-[#94A3B8] leading-tight whitespace-normal mt-0.5">
                  Enterprise QMS by AI
                </p>
              </div>
            </div>
          )}

          {isMobileDrawer ? (
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              className="min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-8 md:h-8 inline-flex items-center justify-center rounded-lg text-[#94A3B8] hover:text-white hover:bg-white/5 transition-colors duration-150"
              aria-label="Đóng thanh điều hướng"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              onClick={toggleCollapsed}
              disabled={sidebarForcedMini}
              title={
                sidebarForcedMini
                  ? 'Thanh điều hướng thu gọn tự động khi xem Hồ sơ kỹ thuật'
                  : isMini
                    ? 'Mở rộng thanh điều hướng'
                    : 'Thu gọn thanh điều hướng'
              }
              aria-label={
                isMini ? 'Mở rộng thanh điều hướng' : 'Thu gọn thanh điều hướng'
              }
              aria-expanded={!isMini}
              className="w-8 h-8 inline-flex items-center justify-center rounded-lg text-[#94A3B8] hover:text-white hover:bg-white/5 transition-colors duration-150 disabled:opacity-40"
            >
              <Menu className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </div>

        {/* 10 phân hệ cấp 1 chia 3 nhóm (không dùng uppercase cho tiêu đề tiếng Việt) */}
        <nav
          aria-label="Điều hướng phân hệ VICO QMS"
          className="flex-1 overflow-y-auto px-2.5 py-3.5 space-y-4"
        >
          {visibleGroups.map((group) => {
            const hasActiveChild = group.items.some((i) => i.key === activeTab);
            const isGroupCollapsed =
              Boolean(group.collapsible && collapsedGroups[group.id]) &&
              !hasActiveChild;

            return (
              <div
                key={group.id}
                className="pt-3 first:pt-0.5 border-t first:border-t-0"
                style={{ borderColor: 'var(--vico-sidebar-border)' }}
              >
                {!isMini && (
                  <div className="px-1.5 pb-1.5">
                    {group.collapsible ? (
                      <button
                        type="button"
                        onClick={() => toggleGroup(group.id)}
                        className={`w-full flex items-center justify-between text-[12px] font-semibold tracking-normal transition-colors ${
                          isDark
                            ? 'text-[#94A3B8] hover:text-[#F1F5F9]'
                            : 'text-[#93B4FF] hover:text-white'
                        }`}
                      >
                        <span className="text-left whitespace-normal break-words leading-snug">{group.title}</span>
                        <span className="inline-flex items-center gap-1.5 shrink-0">
                          <span
                            className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold tabular-nums ${
                              isDark
                                ? 'bg-[#21262D] text-[#CBD5E1]'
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
                        className={`text-[12px] font-semibold ${
                          isDark ? 'text-[#94A3B8]' : 'text-[#93B4FF]'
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
                        : 'mt-0.5 ml-2 pl-2 border-l space-y-0.5'
                    }
                    style={
                      !isMini
                        ? { borderColor: 'var(--vico-sidebar-border)' }
                        : undefined
                    }
                  >
                    {group.items.map((item) => {
                      const active = activeTab === item.key;
                      return (
                        <button
                          key={item.key}
                          type="button"
                          data-nav-key={item.key}
                          title={isMini ? item.label : undefined}
                          aria-label={isMini ? item.label : undefined}
                          aria-current={active ? 'page' : undefined}
                          onClick={() => handleSelect(item.key)}
                          className={`w-full flex items-center ${
                            isMini
                              ? 'justify-center px-2 py-2.5 text-[12px]'
                              : isMobileDrawer
                                ? 'gap-3 px-3 min-h-[44px] py-2 text-[13px]'
                                : 'gap-2.5 px-2.5 py-1.5 text-[12.5px]'
                          } rounded-lg transition-colors duration-150 ${
                            active
                              ? isDark
                                ? 'bg-[#21262D] text-white font-semibold shadow-2xs ring-1 ring-[#30363D]'
                                : 'bg-[#253454] text-[#93B4FF] font-semibold shadow-2xs ring-1 ring-[#3B5586]/60'
                              : isDark
                                ? 'text-[#94A3B8] hover:text-white hover:bg-[#1C2128] font-normal'
                                : 'text-[#CBD5E1] hover:text-white hover:bg-white/[0.06] font-normal'
                          }`}
                        >
                          <span
                            className={`shrink-0 ${
                              active
                                ? isDark
                                  ? 'text-[#818CF8]'
                                  : 'text-[#93B4FF]'
                                : isDark
                                  ? 'text-[#94A3B8]'
                                  : 'text-[#94A3B8]'
                            }`}
                          >
                            {item.icon}
                          </span>
                          {!isMini && (
                            <span className="text-left whitespace-normal break-words leading-snug">{item.label}</span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </nav>

        {/* Tiện ích bổ sung trong Drawer Mobile */}
        {isMobileDrawer && (
          <div
            className="px-3 pb-3 space-y-2 border-t pt-3 shrink-0"
            style={{ borderColor: 'var(--vico-sidebar-border)' }}
          >
            {devPersonas.length > 0 && (
              <div>
                <div className="text-[11px] font-semibold text-[#94A3B8] mb-1.5 px-1">
                  Đơn vị / Vai trò thao tác
                </div>
                <div
                  className="flex items-center gap-2 px-2.5 min-h-[44px] rounded-lg border"
                  style={{
                    backgroundColor: 'var(--vico-sidebar-darker)',
                    borderColor: 'var(--vico-sidebar-border)',
                  }}
                >
                  <Building2
                    className="w-4 h-4 text-[#818CF8] shrink-0"
                    aria-hidden="true"
                  />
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
                        className="bg-[#161B22] text-[#F1F5F9]"
                      >
                        {acc.workshop_unit
                          ? `${acc.workshop_unit.name} (${acc.full_name})`
                          : `[${acc.role_code}] ${acc.full_name}`}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            {!isStandalone && onInstallApp && (
              <button
                type="button"
                onClick={() => {
                  setMobileOpen(false);
                  onInstallApp();
                }}
                className="vico-btn-primary w-full min-h-[44px] flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-[13px] font-semibold"
              >
                <Download className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Cài đặt ứng dụng VICO QMS</span>
              </button>
            )}
          </div>
        )}

        {/* Chân Sidebar: Avatar + Họ tên + Đăng xuất */}
        <div
          className={`border-t px-3 py-3 shrink-0 ${
            isMobileDrawer ? 'pb-[max(0.75rem,env(safe-area-inset-bottom))]' : ''
          }`}
          style={{
            backgroundColor: 'var(--vico-sidebar-darker)',
            borderColor: 'var(--vico-sidebar-border)',
          }}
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
                  <div className="text-[12.5px] font-semibold text-white whitespace-normal break-words leading-snug">
                    {session.user.full_name}
                  </div>
                  <div className="text-[11px] text-[#94A3B8] whitespace-normal break-words leading-snug mt-0.5">
                    {userScopeLabel}
                  </div>
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={onLogout}
              title="Đăng xuất hệ thống"
              aria-label="Đăng xuất hệ thống"
              className="min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-8 md:h-8 inline-flex items-center justify-center rounded-lg text-[#94A3B8] hover:bg-rose-600 hover:text-white transition-colors duration-150 shrink-0"
            >
              <LogOut className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div
      className="min-h-screen flex transition-colors duration-200"
      style={{
        backgroundColor: 'var(--vico-bg-canvas)',
        color: 'var(--vico-text-primary)',
      }}
    >
      {/* Liên kết Bỏ qua điều hướng cho người dùng bàn phím */}
      <a
        href="#vico-main-content"
        className="vico-no-print sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 vico-btn-primary focus:px-4 focus:py-2 focus:rounded-lg focus:text-xs focus:font-semibold"
      >
        Chuyển thẳng tới nội dung chính
      </a>

      {/* Sidebar cố định bên trái trên Desktop (244px / 64px mini) */}
      <aside
        className={`hidden lg:flex flex-col shrink-0 border-r sticky top-0 h-screen transition-[width] duration-200 z-30 print:hidden ${
          desktopMini ? 'w-[64px]' : 'w-[244px]'
        }`}
        style={{ borderColor: 'var(--vico-sidebar-border)' }}
      >
        {renderSidebarContent(false)}
      </aside>

      {/* Drawer trên Mobile & Tablet */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 lg:hidden flex print:hidden"
          role="dialog"
          aria-modal="true"
        >
          <div
            className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative w-[264px] max-w-[85vw] h-full shadow-2xl z-10 print:hidden">
            {renderSidebarContent(true)}
          </aside>
        </div>
      )}

      {/* Khung Nội dung chính + Topbar sạch (0 Primary CTA) */}
      <div className="flex-1 flex flex-col min-w-0">
        <header
          className="sticky top-0 z-20 min-h-[calc(3.5rem+env(safe-area-inset-top))] pt-[env(safe-area-inset-top)] py-1.5 px-3 sm:px-6 border-b flex items-center justify-between gap-2 sm:gap-3 transition-colors duration-200 print:hidden"
          style={{
            backgroundColor: 'var(--vico-bg-surface)',
            borderColor: 'var(--vico-border)',
            color: 'var(--vico-text-primary)',
          }}
        >
          {/* Trái: Hamburger Mobile + Breadcrumb */}
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-lg border transition-colors shrink-0"
              style={{
                backgroundColor: 'var(--vico-bg-elevated)',
                borderColor: 'var(--vico-border)',
                color: 'var(--vico-text-primary)',
              }}
              aria-label="Mở thanh điều hướng"
            >
              <Menu className="w-4 h-4" aria-hidden="true" />
            </button>

            <nav
              aria-label="Đường dẫn vị trí"
              className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[13px] min-w-0"
            >
              <button
                type="button"
                onClick={() => handleSelect(breadcrumbTarget)}
                className="hidden sm:inline shrink-0 whitespace-nowrap transition-colors hover:underline"
                style={{ color: 'var(--vico-text-muted)' }}
              >
                VICO QMS
              </button>
              <ChevronRight
                className="hidden sm:inline w-3.5 h-3.5 shrink-0"
                style={{ color: 'var(--vico-text-muted)' }}
                aria-hidden="true"
              />
              <span
                className="hidden md:inline whitespace-normal break-words leading-tight"
                style={{ color: 'var(--vico-text-muted)' }}
              >
                {activeGroupTitle}
              </span>
              <ChevronRight
                className="hidden md:inline w-3.5 h-3.5 shrink-0"
                style={{ color: 'var(--vico-text-muted)' }}
                aria-hidden="true"
              />
              <span
                className="font-semibold whitespace-normal break-words leading-tight"
                style={{ color: 'var(--vico-text-primary)' }}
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
              className="w-full min-h-[36px] py-1 px-3 rounded-lg border flex items-center justify-between gap-2 text-[13px] transition-colors"
              style={{
                backgroundColor: 'var(--vico-bg-elevated)',
                borderColor: 'var(--vico-border)',
                color: 'var(--vico-text-muted)',
              }}
            >
              <span className="flex items-center gap-2 min-w-0">
                <Search className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span className="whitespace-normal text-left leading-tight">Tìm kiếm phân hệ... (Ctrl+K)</span>
              </span>
              <kbd
                className="px-1.5 py-0.5 rounded border text-[10px] font-mono shrink-0"
                style={{
                  backgroundColor: 'var(--vico-bg-surface)',
                  borderColor: 'var(--vico-border-strong)',
                  color: 'var(--vico-text-muted)',
                }}
              >
                ⌘K
              </kbd>
            </button>
          </div>

          {/* Phải: Bell + Theme Toggle + Avatar Dropdown (0 Primary CTA) */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={onToggleTheme}
              aria-pressed={isDark}
              aria-label={
                isDark ? 'Chuyển sang giao diện Sáng' : 'Chuyển sang giao diện Tối'
              }
              title={
                isDark ? 'Chuyển sang giao diện Sáng' : 'Chuyển sang giao diện Tối'
              }
              className="min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-9 md:h-9 inline-flex items-center justify-center rounded-lg border transition-colors duration-150"
              style={{
                backgroundColor: 'var(--vico-bg-elevated)',
                borderColor: 'var(--vico-border)',
                color: isDark ? 'var(--vico-warning)' : 'var(--vico-text-muted)',
              }}
            >
              {isDark ? (
                <Sun className="w-4 h-4" aria-hidden="true" />
              ) : (
                <Moon className="w-4 h-4" aria-hidden="true" />
              )}
            </button>

            <button
              type="button"
              onClick={() => openGuide()}
              title="Hướng dẫn cho màn hình này"
              aria-label="Hướng dẫn cho màn hình này"
              className="min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-9 md:h-9 inline-flex items-center justify-center rounded-lg border transition-colors duration-150"
              style={{
                backgroundColor: 'var(--vico-bg-elevated)',
                borderColor: 'var(--vico-border)',
                color: 'var(--vico-text-primary)',
              }}
            >
              <CircleHelp className="w-4 h-4" aria-hidden="true" />
            </button>

            {/* Chuông thông báo nhắc nhở KPH, HDCN & Duyệt Lương khoán */}
            {Boolean(perms['tech_meeting.view'] || perms['piecework.view']) && (
              <div className="relative" ref={bellRef}>
                <button
                  type="button"
                  onClick={() => {
                    const next = !bellOpen;
                    setBellOpen(next);
                    setAvatarMenuOpen(false);
                    if (next && onRefreshReminders) {
                      onRefreshReminders();
                    }
                  }}
                  title="Thông báo nhắc nhở KPH & HDCN cần xử lý"
                  aria-label={`Thông báo nhắc nhở (${reminders.length})`}
                  aria-expanded={bellOpen}
                  className="relative min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-9 md:h-9 rounded-lg border inline-flex items-center justify-center transition-colors duration-150"
                  style={{
                    backgroundColor: 'var(--vico-bg-elevated)',
                    borderColor: 'var(--vico-border)',
                    color: 'var(--vico-text-primary)',
                  }}
                >
                  <Bell className="w-4 h-4" aria-hidden="true" />
                  {reminders.length > 0 && (
                    <span
                      className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#DC2626] text-white text-[10px] font-extrabold leading-none flex items-center justify-center ring-2 tabular-nums"
                      style={{ ['--tw-ring-color' as string]: 'var(--vico-bg-surface)' }}
                    >
                      {reminders.length > 99 ? '99+' : reminders.length}
                    </span>
                  )}
                </button>

                {bellOpen && (
                  <div
                    className="fixed right-3 top-16 sm:absolute sm:right-0 sm:top-auto sm:mt-2 w-[min(22rem,calc(100vw-1.5rem))] sm:w-[420px] rounded-xl border overflow-hidden z-50"
                    style={{
                      backgroundColor: 'var(--vico-bg-surface)',
                      borderColor: 'var(--vico-border)',
                      color: 'var(--vico-text-primary)',
                      boxShadow: 'var(--vico-shadow-md)',
                    }}
                  >
                    <div
                      className="px-4 py-3 border-b flex items-center justify-between gap-2"
                      style={{
                        backgroundColor: 'var(--vico-bg-elevated)',
                        borderColor: 'var(--vico-border)',
                      }}
                    >
                      <div className="flex items-center gap-2">
                        <Bell
                          className="w-4 h-4"
                          style={{ color: 'var(--vico-primary)' }}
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
                          className="inline-flex items-center gap-1 text-[11px] font-semibold hover:underline"
                          style={{ color: 'var(--vico-primary-text)' }}
                        >
                          <RefreshCw className="w-3 h-3" aria-hidden="true" />
                          Làm mới
                        </button>
                      )}
                    </div>

                    <div
                      className="max-h-[72dvh] sm:max-h-[420px] overflow-y-auto divide-y"
                      style={{ borderColor: 'var(--vico-border)' }}
                    >
                      {reminders.length === 0 ? (
                        <div className="py-8 px-4 text-center space-y-1.5">
                          <CheckCircle2
                            className="w-6 h-6 mx-auto"
                            style={{ color: 'var(--vico-success)' }}
                          />
                          <div className="text-xs font-semibold">
                            Không có nhắc nhở nào đang treo
                          </div>
                          <p
                            className="text-[11px]"
                            style={{ color: 'var(--vico-text-muted)' }}
                          >
                            Toàn bộ HDCN và các bước duyệt Hồ sơ KPH đều đang đúng tiến độ.
                          </p>
                        </div>
                      ) : (
                        reminders.map((item) => {
                          const badgeStyle =
                            item.kind === 'HDCN_REISSUE'
                              ? {
                                  bg: 'var(--vico-warning-soft)',
                                  color: 'var(--vico-warning-text)',
                                  border: 'var(--vico-warning)',
                                  icon: (
                                    <FileWarning className="w-3.5 h-3.5 shrink-0" />
                                  ),
                                }
                              : item.kind === 'OVERDUE_ACTION'
                                ? {
                                    bg: 'var(--vico-danger-soft)',
                                    color: 'var(--vico-danger-text)',
                                    border: 'var(--vico-danger)',
                                    icon: (
                                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                                    ),
                                  }
                                : item.kind === 'STEP6_LESSON'
                                  ? {
                                      bg: 'var(--vico-info-soft)',
                                      color: 'var(--vico-info-text)',
                                      border: 'var(--vico-info)',
                                      icon: <Award className="w-3.5 h-3.5 shrink-0" />,
                                    }
                                  : {
                                      bg: 'var(--vico-primary-soft)',
                                      color: 'var(--vico-primary-text)',
                                      border: 'var(--vico-primary)',
                                      icon: <Clock className="w-3.5 h-3.5 shrink-0" />,
                                    };

                          return (
                            <div
                              key={item.id}
                              className="px-4 py-3 space-y-1.5 transition-colors text-xs"
                              style={{ borderColor: 'var(--vico-border)' }}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10.5px] font-bold"
                                  style={{
                                    backgroundColor: badgeStyle.bg,
                                    color: badgeStyle.color,
                                    borderColor: badgeStyle.border,
                                  }}
                                >
                                  {badgeStyle.icon}
                                  {item.badgeLabel}
                                </span>

                                <button
                                  type="button"
                                  onClick={() => {
                                    setBellOpen(false);
                                    if (
                                      item.kind === 'AGENT_PROPOSALS' &&
                                      onOpenReminderAgentOps
                                    ) {
                                      onOpenReminderAgentOps();
                                    } else if (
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
                                  className="vico-hit text-[11.5px] font-bold underline shrink-0"
                                  style={{ color: 'var(--vico-primary-text)' }}
                                >
                                  Mở xử lý →
                                </button>
                              </div>

                              <div
                                className="font-bold leading-snug"
                                style={{ color: 'var(--vico-text-primary)' }}
                              >
                                {item.title}
                              </div>
                              <div
                                className="text-[11.5px] leading-relaxed whitespace-normal break-words"
                                style={{ color: 'var(--vico-text-secondary)' }}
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

            {/* Avatar Dropdown: Đổi mật khẩu, Đổi tài khoản Dev, Đăng xuất */}
            <div className="relative" ref={avatarMenuRef}>
              <button
                type="button"
                onClick={() => {
                  setAvatarMenuOpen((prev) => !prev);
                  setBellOpen(false);
                }}
                aria-expanded={avatarMenuOpen}
                aria-label="Mở menu tài khoản"
                className="min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:h-9 px-1.5 sm:px-2 rounded-lg border inline-flex items-center gap-2 transition-colors"
                style={{
                  backgroundColor: 'var(--vico-bg-elevated)',
                  borderColor: 'var(--vico-border)',
                  color: 'var(--vico-text-primary)',
                }}
              >
                <span
                  aria-hidden="true"
                  className="w-7 h-7 rounded-full bg-[#16A34A] text-white text-[11px] font-bold flex items-center justify-center shrink-0"
                >
                  {userInitials || 'VC'}
                </span>
                <span className="hidden lg:inline text-[13px] font-medium whitespace-normal leading-tight text-left max-w-[160px]">
                  {userShortName}
                </span>
                <ChevronDown
                  className="hidden sm:inline w-3.5 h-3.5 shrink-0"
                  style={{ color: 'var(--vico-text-muted)' }}
                  aria-hidden="true"
                />
              </button>

              {avatarMenuOpen && (
                <div
                  role="menu"
                  aria-label="Menu tài khoản người dùng"
                  className="fixed right-3 top-16 sm:absolute sm:right-0 sm:top-auto sm:mt-2 w-[min(20rem,calc(100vw-1.5rem))] sm:w-80 rounded-xl border overflow-hidden z-50"
                  style={{
                    backgroundColor: 'var(--vico-bg-surface)',
                    borderColor: 'var(--vico-border)',
                    color: 'var(--vico-text-primary)',
                    boxShadow: 'var(--vico-shadow-md)',
                  }}
                >
                  <div
                    className="px-4 py-3 border-b space-y-0.5"
                    style={{
                      backgroundColor: 'var(--vico-bg-elevated)',
                      borderColor: 'var(--vico-border)',
                    }}
                  >
                    <div className="text-xs font-bold whitespace-normal break-words leading-snug">
                      {session.user.full_name}
                    </div>
                    <div
                      className="text-[11px] whitespace-normal break-words leading-snug"
                      style={{ color: 'var(--vico-text-muted)' }}
                    >
                      {session.user.email}
                    </div>
                    <div className="pt-1">
                      <span
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-semibold"
                        style={{
                          backgroundColor: 'var(--vico-primary-soft)',
                          color: 'var(--vico-primary-text)',
                        }}
                      >
                        <Building2 className="w-3 h-3" aria-hidden="true" />
                        {userScopeLabel}
                      </span>
                    </div>
                  </div>

                  {devPersonas.length > 0 && (
                    <div
                      className="px-4 py-3 border-b space-y-1.5"
                      style={{ borderColor: 'var(--vico-border)' }}
                    >
                      <label
                        htmlFor="vico-dev-persona-select"
                        className="block text-[11px] font-semibold"
                        style={{ color: 'var(--vico-text-muted)' }}
                      >
                        Đổi tài khoản Dev
                      </label>
                      <select
                        id="vico-dev-persona-select"
                        aria-label="Chuyển nhanh vai trò tài khoản"
                        value={session.user.email}
                        onChange={(e) => {
                          setAvatarMenuOpen(false);
                          onSwitchDevAccount(e.target.value);
                        }}
                        className="w-full h-9 px-2.5 rounded-lg border text-xs font-medium focus:outline-none"
                        style={{
                          backgroundColor: 'var(--vico-bg-surface)',
                          borderColor: 'var(--vico-border-strong)',
                          color: 'var(--vico-text-primary)',
                        }}
                      >
                        {devPersonas.map((acc) => (
                          <option key={acc.email} value={acc.email}>
                            {acc.workshop_unit
                              ? `${acc.workshop_unit.name} (${acc.full_name})`
                              : `[${acc.role_code}] ${acc.full_name}`}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  <div className="p-1.5 space-y-0.5">
                    {onOpenChangePassword && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setAvatarMenuOpen(false);
                          onOpenChangePassword();
                        }}
                        className="w-full min-h-[40px] px-3 py-2 rounded-lg text-xs font-medium flex items-center gap-2.5 transition-colors hover:bg-[var(--vico-bg-muted)]"
                      >
                        <KeyRound
                          className="w-3.5 h-3.5 shrink-0"
                          style={{ color: 'var(--vico-text-muted)' }}
                          aria-hidden="true"
                        />
                        <span>Đổi mật khẩu</span>
                      </button>
                    )}

                    <a
                      href={guidePageUrl()}
                      target="_blank"
                      rel="noopener"
                      role="menuitem"
                      onClick={() => setAvatarMenuOpen(false)}
                      className="w-full min-h-[44px] md:min-h-[40px] px-3 py-2 rounded-lg text-xs font-medium flex items-center gap-2.5 transition-colors hover:bg-[var(--vico-bg-muted)]"
                    >
                      <CircleHelp
                        className="w-3.5 h-3.5 shrink-0"
                        style={{ color: 'var(--vico-text-muted)' }}
                        aria-hidden="true"
                      />
                      <span>Hướng dẫn sử dụng</span>
                    </a>

                    {!isStandalone && onInstallApp && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setAvatarMenuOpen(false);
                          onInstallApp?.();
                        }}
                        className="w-full min-h-[40px] px-3 py-2 rounded-lg text-xs font-medium flex items-center gap-2.5 transition-colors hover:bg-[var(--vico-bg-muted)]"
                      >
                        <Download
                          className="w-3.5 h-3.5 shrink-0"
                          style={{ color: 'var(--vico-primary)' }}
                          aria-hidden="true"
                        />
                        <span>Cài đặt ứng dụng VICO QMS</span>
                      </button>
                    )}

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setAvatarMenuOpen(false);
                        onLogout();
                      }}
                      className="w-full min-h-[40px] px-3 py-2 rounded-lg text-xs font-semibold flex items-center gap-2.5 transition-colors hover:bg-[var(--vico-danger-soft)]"
                      style={{ color: 'var(--vico-danger)' }}
                    >
                      <LogOut className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>Đăng xuất</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        <main
          id="vico-main-content"
          className="flex-1 w-full px-3.5 sm:px-5 lg:px-6 pt-4 sm:pt-6 pb-24 md:pb-6"
        >
          {children}
        </main>
      </div>

      {/* Thanh Điều Hướng Đáy Mobile (< 768px): tối đa 4 nút ưu tiên theo vai trò (h-14), nút min-h-[44px] */}
      <nav
        aria-label="Điều hướng nhanh di động"
        className="md:hidden fixed bottom-0 inset-x-0 z-30 border-t pb-[env(safe-area-inset-bottom)] backdrop-blur-md transition-colors print:hidden"
        style={{
          backgroundColor: 'var(--vico-bg-surface)',
          borderColor: 'var(--vico-border)',
          color: 'var(--vico-text-muted)',
        }}
      >
        <div
          className="grid min-h-[56px] items-stretch"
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
                data-nav-key={item.key}
                onClick={() => handleSelect(item.key)}
                aria-current={active ? 'page' : undefined}
                className="min-h-[44px] h-full px-1 py-1.5 flex flex-col items-center justify-center gap-0.5 transition-colors"
                style={{
                  color: active
                    ? 'var(--vico-primary-text)'
                    : 'var(--vico-text-muted)',
                  fontWeight: active ? 600 : 500,
                }}
              >
                <span className="shrink-0">{item.icon}</span>
                <span className="text-[10px] leading-tight whitespace-normal break-words text-center max-w-full px-0.5">
                  {MOBILE_BOTTOM_LABELS[item.key] || item.label}
                </span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            aria-label="Mở đầy đủ menu phân hệ"
            className="min-h-[44px] h-full px-1 py-1.5 flex flex-col items-center justify-center gap-0.5 transition-colors"
            style={{
              color: !activeInBottomPrimary
                ? 'var(--vico-primary-text)'
                : 'var(--vico-text-muted)',
              fontWeight: !activeInBottomPrimary ? 600 : 500,
            }}
          >
            <Menu className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="text-[10px] leading-tight text-center">Menu</span>
          </button>
        </div>
      </nav>

      {/* Bảng Chuyển Nhanh Phân Hệ (Ctrl+K / ⌘K Command Palette) */}
      {quickJumpOpen && (
        <div
          className="vico-no-print fixed inset-0 z-50 bg-black/70 backdrop-blur-2xs flex items-start justify-center pt-12 sm:pt-20 px-3 sm:px-4"
          role="dialog"
          aria-modal="true"
          aria-label="Tìm kiếm và chuyển nhanh phân hệ"
          onClick={() => setQuickJumpOpen(false)}
        >
          <div
            className="w-full max-w-lg max-h-[85dvh] flex flex-col rounded-xl border overflow-hidden"
            style={{
              backgroundColor: 'var(--vico-bg-surface)',
              borderColor: 'var(--vico-border)',
              color: 'var(--vico-text-primary)',
              boxShadow: 'var(--vico-shadow-md)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              className="shrink-0 flex items-center gap-2.5 px-4 py-3 border-b"
              style={{ borderColor: 'var(--vico-border)' }}
            >
              <Search
                className="w-4 h-4 shrink-0"
                style={{ color: 'var(--vico-text-muted)' }}
                aria-hidden="true"
              />
              <input
                type="search"
                autoFocus
                value={quickQuery}
                onChange={(e) => setQuickQuery(e.target.value)}
                placeholder="Nhập tên phân hệ, nghiệp vụ hoặc biểu mẫu..."
                className="w-full min-w-0 bg-transparent text-sm focus:outline-none"
                style={{ color: 'var(--vico-text-primary)' }}
              />
              <button
                type="button"
                onClick={() => setQuickJumpOpen(false)}
                title="Đóng (ESC)"
                aria-label="Đóng tìm kiếm nhanh"
                className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 sm:h-8 sm:w-8 rounded-lg border inline-flex items-center justify-center shrink-0 transition hover:opacity-80"
                style={{
                  borderColor: 'var(--vico-border-strong)',
                  color: 'var(--vico-text-muted)',
                }}
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto p-2 space-y-1">
              {filteredQuickItems.map((it) => {
                const isCurrent = it.key === activeTab;
                return (
                  <button
                    key={it.key}
                    type="button"
                    onClick={() => handleSelect(it.key)}
                    className="w-full text-left px-3 py-2.5 rounded-lg flex items-start gap-3 transition-colors"
                    style={{
                      backgroundColor: isCurrent
                        ? 'var(--vico-primary-soft)'
                        : 'transparent',
                      color: isCurrent
                        ? 'var(--vico-primary-text)'
                        : 'var(--vico-text-primary)',
                    }}
                  >
                    <span
                      className="mt-0.5"
                      style={{ color: 'var(--vico-primary)' }}
                    >
                      {it.icon}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13px] font-semibold whitespace-normal break-words leading-snug">
                        {it.label}
                      </span>
                      <span
                        className="block text-[11.5px] whitespace-normal break-words leading-snug"
                        style={{ color: 'var(--vico-text-muted)' }}
                      >
                        {it.subtitle}
                      </span>
                    </span>
                    <span
                      className="text-[10.5px] font-medium shrink-0"
                      style={{ color: 'var(--vico-text-muted)' }}
                    >
                      {it.groupTitle}
                    </span>
                  </button>
                );
              })}
              {showQuickGuide && (
                <a
                  href={guidePageUrl()}
                  target="_blank"
                  rel="noopener"
                  onClick={() => {
                    setQuickJumpOpen(false);
                    setQuickQuery('');
                  }}
                  className="w-full text-left px-3 py-2.5 rounded-lg flex items-start gap-3 transition-colors border-t"
                  style={{ borderColor: 'var(--vico-border)', color: 'var(--vico-primary-text)' }}
                >
                  <span className="mt-0.5">
                    <CircleHelp className="w-3.5 h-3.5" aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13px] font-semibold leading-snug">
                      Hướng dẫn sử dụng
                    </span>
                    <span
                      className="block text-[11.5px] leading-snug"
                      style={{ color: 'var(--vico-text-muted)' }}
                    >
                      Tìm bài hướng dẫn, in A4, tải bản Word
                    </span>
                  </span>
                </a>
              )}
              {showQuickInstall && (
                  <button
                    type="button"
                    onClick={() => {
                      setQuickJumpOpen(false);
                      setQuickQuery('');
                      onInstallApp?.();
                    }}
                    className="w-full text-left px-3 py-2.5 rounded-lg flex items-start gap-3 transition-colors border-t mt-1 pt-2.5"
                    style={{
                      borderColor: 'var(--vico-border)',
                      color: 'var(--vico-primary-text)',
                    }}
                  >
                    <span className="mt-0.5">
                      <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13px] font-semibold whitespace-normal break-words leading-snug">
                        Cài đặt ứng dụng VICO QMS
                      </span>
                      <span
                        className="block text-[11.5px] whitespace-normal break-words leading-snug"
                        style={{ color: 'var(--vico-text-muted)' }}
                      >
                        Thêm VICO QMS lên máy tính, Android, iPhone hoặc iPad
                      </span>
                    </span>
                    <span
                      className="text-[10.5px] font-medium shrink-0"
                      style={{ color: 'var(--vico-text-muted)' }}
                    >
                      Tiện ích
                    </span>
                  </button>
                )}
              {filteredQuickItems.length === 0 && !showQuickGuide && !showQuickInstall && (
                <div
                  className="py-8 text-center text-xs"
                  style={{ color: 'var(--vico-text-muted)' }}
                >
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
