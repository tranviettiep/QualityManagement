import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Award,
  BarChart3,
  Bell,
  Bot,
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  Clock,
  Coins,
  Database,
  FileCheck2,
  FileEdit,
  FileWarning,
  Flame,
  FlaskConical,
  Globe,
  Hammer,
  LayoutGrid,
  LogOut,
  Menu,
  Moon,
  Plus,
  RefreshCw,
  Search,
  Shield,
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
  theme: ThemeMode;
  onToggleTheme: () => void;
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

export const Layout: React.FC<LayoutProps> = ({
  session,
  activeTab,
  onSelectTab,
  devPersonas,
  onSwitchDevAccount,
  onLogout,
  theme,
  onToggleTheme,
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
  const canEditReports = Boolean(
    perms['reports.create_edit_own_24h'] || perms['reports.unlock_override_24h'],
  );
  const ownWorkshop = session.user.workshop_unit || null;
  const allowBM0403 =
    canViewReports &&
    (canViewAllReports || ownWorkshop?.default_form_code === 'BM.KTCN.04.03');
  const allowBM0402 =
    canViewReports &&
    (canViewAllReports || ownWorkshop?.default_form_code === 'BM.KTCN.04.02');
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
          visible: canViewReports,
        },
      ],
    },
    {
      id: 'execution',
      title: 'Thực thi & Báo cáo',
      collapsible: true,
      items: [
        {
          key: 'daily_report',
          label: 'Báo cáo Ca sản xuất',
          subtitle: 'Nhập liệu BM.KTCN.04.02 (Đúc 1) & BM.KTCN.04.03 kèm khay ảnh lỗi',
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
          label: 'Phân quyền & Nhật ký',
          subtitle: 'Ma trận quyền động RBAC, quản lý người dùng & nhật ký kiểm toán',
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

  const renderSidebarContent = (isMobileDrawer: boolean) => {
    const isMini = !isMobileDrawer && collapsed;

    return (
      <div className="flex flex-col h-full bg-[#1B2335] text-slate-100 select-none">
        {/* Hàng 1: Thương hiệu VICO QMS + Nút Hamburger */}
        <div
          className={`h-14 px-3.5 bg-[#161D2C] border-b border-[#263044] flex items-center ${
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
                className="pt-3.5 first:pt-0.5 border-t border-[#28344B]/80 first:border-t-0"
              >
                {!isMini && (
                  <div className="px-1.5 pb-1.5">
                    {group.collapsible ? (
                      <button
                        type="button"
                        onClick={() => toggleGroup(group.id)}
                        className="w-full flex items-center justify-between text-[11.5px] font-bold uppercase tracking-[0.06em] text-[#5E8BFF] hover:text-[#86A8FF] transition-colors"
                      >
                        <span className="truncate text-left">{group.title}</span>
                        <span className="inline-flex items-center gap-1.5 shrink-0">
                          <span className="px-1.5 py-0.2 rounded-full bg-[#25324B] text-[#93B4FF] text-[10px] font-bold tabular-nums">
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
                      <div className="text-[11.5px] font-bold uppercase tracking-[0.06em] text-[#5E8BFF]">
                        {group.title}
                      </div>
                    )}
                  </div>
                )}

                {(!isGroupCollapsed || isMini) && (
                  <div className={isMini ? 'space-y-1' : 'mt-0.5 ml-2.5 pl-2 border-l border-[#28344B] space-y-0.5'}>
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
                            isMini ? 'justify-center px-2 py-2.5' : 'gap-2.5 px-2.5 py-1.5'
                          } rounded-lg text-[12px] transition-colors duration-150 ${
                            active
                              ? 'bg-[#253454] text-[#75A2FF] font-semibold shadow-2xs ring-1 ring-[#3B5586]/60'
                              : 'text-[#B8C4D6] hover:text-white hover:bg-white/[0.05] font-normal'
                          }`}
                        >
                          <span className={`shrink-0 ${active ? 'text-[#75A2FF]' : 'text-[#7F8EA6]'}`}>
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

        {/* Chân Sidebar: Avatar tròn Xanh lục + Họ tên + Email (Chuẩn XBuddy) */}
        <div className="border-t border-[#263044] px-3 py-3 shrink-0 bg-[#161D2C]">
          <div
            className={`flex items-center ${
              isMini ? 'justify-center' : 'justify-between'
            } gap-2`}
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
    );
  };

  return (
    <div
      className={`min-h-screen flex transition-colors duration-200 ${
        isDark ? 'bg-[#0B1120] text-slate-100' : 'bg-[#F8F9FB] text-[#101828]'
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
        className={`hidden lg:flex flex-col shrink-0 border-r border-[#263044] sticky top-0 h-screen transition-[width] duration-200 z-30 ${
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
          className={`sticky top-0 z-20 h-14 px-4 sm:px-6 border-b flex items-center justify-between gap-3 transition-colors duration-200 ${
            isDark
              ? 'bg-[#111827]/95 border-[#263248] text-slate-100'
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
                  ? 'bg-slate-800 border-slate-700 text-slate-100 hover:bg-slate-700'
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
                    ? 'text-slate-400 hover:text-white'
                    : 'text-[#667085] hover:text-[#101828]'
                }`}
              >
                VICO QMS
              </button>
              <ChevronRight
                className={`hidden sm:inline w-3.5 h-3.5 shrink-0 ${
                  isDark ? 'text-slate-600' : 'text-[#98A2B3]'
                }`}
                aria-hidden="true"
              />
              <span
                className={`hidden md:inline truncate ${
                  isDark ? 'text-slate-400' : 'text-[#667085]'
                }`}
              >
                {activeGroupTitle}
              </span>
              <ChevronRight
                className={`hidden md:inline w-3.5 h-3.5 shrink-0 ${
                  isDark ? 'text-slate-600' : 'text-[#98A2B3]'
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
                  ? 'bg-slate-800/80 border-slate-700 text-slate-400 hover:border-slate-600'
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
                    ? 'bg-slate-900 border-slate-700 text-slate-400'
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

            <button
              type="button"
              onClick={() => setQuickJumpOpen(true)}
              title="Danh sách phân hệ nhanh (Ctrl+K)"
              aria-label="Mở bảng chuyển nhanh phân hệ"
              className={`w-8 h-8 inline-flex items-center justify-center rounded-lg transition-colors ${
                isDark
                  ? 'text-slate-400 hover:text-white hover:bg-slate-800'
                  : 'text-[#667085] hover:text-[#101828] hover:bg-[#F2F4F7]'
              }`}
            >
              <LayoutGrid className="w-4 h-4" aria-hidden="true" />
            </button>

            <span
              className={`hidden sm:inline-flex items-center gap-1 px-2 py-1 rounded-md text-[12px] font-medium ${
                isDark ? 'text-slate-300' : 'text-[#475467]'
              }`}
            >
              <Globe className="w-3.5 h-3.5 text-[#667085]" aria-hidden="true" />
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
                  ? 'text-amber-300 hover:bg-slate-800'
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
                    className={`absolute right-0 mt-2 w-[350px] sm:w-[440px] rounded-xl border shadow-2xl overflow-hidden z-50 ${
                      isDark
                        ? 'bg-[#111827] border-slate-700 text-slate-100'
                        : 'bg-white border-[#EAECF0] text-[#101828]'
                    }`}
                  >
                    <div
                      className={`px-4 py-3 border-b flex items-center justify-between gap-2 ${
                        isDark ? 'border-slate-800 bg-slate-900/70' : 'border-[#EAECF0] bg-[#F9FAFB]'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <Bell className="w-4 h-4 text-[#4F46E5]" aria-hidden="true" />
                        <span className="text-xs font-bold">
                          Nhắc nhở cần xử lý ({reminders.length})
                        </span>
                      </div>
                      {onRefreshReminders && (
                        <button
                          type="button"
                          onClick={onRefreshReminders}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#4F46E5] hover:underline"
                        >
                          <RefreshCw className="w-3 h-3" aria-hidden="true" />
                          Làm mới
                        </button>
                      )}
                    </div>

                    <div className="max-h-[420px] overflow-y-auto divide-y divide-slate-100">
                      {reminders.length === 0 ? (
                        <div className="py-8 px-4 text-center space-y-1.5">
                          <CheckCircle2 className="w-6 h-6 text-emerald-500 mx-auto" />
                          <div className="text-xs font-semibold text-slate-700">
                            Không có nhắc nhở nào đang treo
                          </div>
                          <p className="text-[11px] text-slate-400">
                            Toàn bộ HDCN và các bước duyệt Hồ sơ KPH đều đang đúng tiến độ.
                          </p>
                        </div>
                      ) : (
                        reminders.map((item) => {
                          const styleByKind =
                            item.kind === 'HDCN_REISSUE'
                              ? {
                                  rowBg: 'bg-amber-50/70 hover:bg-amber-50',
                                  badge: 'bg-amber-100 text-amber-900 border-amber-300',
                                  icon: <FileWarning className="w-3.5 h-3.5 text-amber-700 shrink-0" />,
                                }
                              : item.kind === 'OVERDUE_ACTION'
                                ? {
                                    rowBg: 'bg-rose-50/60 hover:bg-rose-50',
                                    badge: 'bg-rose-100 text-rose-800 border-rose-200',
                                    icon: <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />,
                                  }
                                : item.kind === 'STEP6_LESSON'
                                  ? {
                                      rowBg: 'bg-purple-50/40 hover:bg-purple-50/80',
                                      badge: 'bg-purple-100 text-purple-800 border-purple-200',
                                      icon: <Award className="w-3.5 h-3.5 text-purple-700 shrink-0" />,
                                    }
                                  : {
                                      rowBg: 'bg-indigo-50/40 hover:bg-indigo-50/80',
                                      badge: 'bg-indigo-100 text-indigo-800 border-indigo-200',
                                      icon: <Clock className="w-3.5 h-3.5 text-[#4F46E5] shrink-0" />,
                                    };

                          return (
                            <div
                              key={item.id}
                              className={`px-4 py-3 space-y-1.5 transition-colors text-xs ${
                                isDark ? 'hover:bg-slate-800/70' : styleByKind.rowBg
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
                                  className="text-[11.5px] font-bold text-[#4F46E5] hover:text-[#4338CA] underline shrink-0"
                                >
                                  Mở xử lý →
                                </button>
                              </div>

                              <div className="font-bold text-slate-900 leading-snug">
                                {item.title}
                              </div>
                              <div className="text-[11.5px] text-slate-600 leading-relaxed line-clamp-2">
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
                    ? 'bg-slate-800/80 border-slate-700 text-slate-200'
                    : 'bg-white border-[#EAECF0] text-[#344054] hover:bg-[#F9FAFB]'
                }`}
              >
                <Building2 className="w-3.5 h-3.5 text-[#667085] shrink-0" aria-hidden="true" />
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
                      className={isDark ? 'bg-slate-900 text-white' : 'bg-white text-slate-900'}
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
                    ? 'bg-slate-800/80 border-slate-700 text-slate-200'
                    : 'bg-[#F9FAFB] border-[#EAECF0] text-[#344054]'
                }`}
              >
                <Building2 className="w-3.5 h-3.5 text-[#667085]" aria-hidden="true" />
                <span className="truncate max-w-[160px]">{userScopeLabel}</span>
              </div>
            )}

            {/* Cụm Avatar Xanh lục + Tên ngắn ở góc phải Topbar */}
            <div className="flex items-center gap-2 pl-1">
              <div
                aria-hidden="true"
                className="w-7 h-7 rounded-full bg-[#16A34A] text-white text-[11px] font-bold flex items-center justify-center shrink-0"
              >
                {userInitials || 'VC'}
              </div>
              <span
                className={`hidden lg:inline text-[13px] font-medium ${
                  isDark ? 'text-slate-100' : 'text-[#101828]'
                }`}
              >
                {userShortName}
              </span>
            </div>
          </div>
        </header>

        <main
          id="vico-main-content"
          className="flex-1 max-w-[1480px] w-full mx-auto px-4 sm:px-7 py-6 vico-theme-scope"
        >
          {children}
        </main>
      </div>

      {/* Nút Trợ lý Tri thức AI nổi góc dưới phải (Signature của XBuddy) */}
      {(perms['kaizen.view'] || perms['ai_chat.access']) && activeTab !== 'kaizen' && (
        <button
          type="button"
          onClick={() =>
            handleSelect(perms['kaizen.view'] ? 'kaizen' : 'nccn_hub')
          }
          title="Mở Kho Tri Thức & Trợ lý AI ngành đúc"
          aria-label="Mở Kho Tri Thức & Trợ lý AI ngành đúc"
          className="fixed bottom-5 right-5 z-30 w-12 h-12 rounded-full bg-[#5347F5] hover:bg-[#4338CA] text-white shadow-lg flex items-center justify-center transition-transform duration-150 hover:scale-105"
        >
          <Bot className="w-5 h-5" aria-hidden="true" />
          <span
            aria-hidden="true"
            className="w-2.5 h-2.5 rounded-full bg-[#22C55E] ring-2 ring-white absolute top-0.5 right-0.5"
          />
        </button>
      )}

      {/* Bảng Chuyển Nhanh Phân Hệ (Ctrl+K / ⌘K Command Palette) */}
      {quickJumpOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-2xs flex items-start justify-center pt-20 px-4"
          role="dialog"
          aria-modal="true"
          aria-label="Tìm kiếm và chuyển nhanh phân hệ"
          onClick={() => setQuickJumpOpen(false)}
        >
          <div
            className={`w-full max-w-lg rounded-xl border shadow-2xl overflow-hidden ${
              isDark
                ? 'bg-[#111827] border-slate-700 text-slate-100'
                : 'bg-white border-[#EAECF0] text-[#101828]'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              className={`flex items-center gap-2.5 px-4 py-3 border-b ${
                isDark ? 'border-slate-800' : 'border-[#EAECF0]'
              }`}
            >
              <Search className="w-4 h-4 text-[#98A2B3] shrink-0" aria-hidden="true" />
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
                className="text-xs px-2 py-0.5 rounded border border-[#D0D5DD] text-[#667085]"
              >
                ESC
              </button>
            </div>
            <div className="max-h-80 overflow-y-auto p-2 space-y-1">
              {filteredQuickItems.map((it) => {
                const isCurrent = it.key === activeTab;
                return (
                  <button
                    key={it.key}
                    type="button"
                    onClick={() => handleSelect(it.key)}
                    className={`w-full text-left px-3 py-2.5 rounded-lg flex items-start gap-3 transition-colors ${
                      isCurrent
                        ? 'bg-[#EEF2FF] text-[#4338CA]'
                        : isDark
                        ? 'hover:bg-slate-800 text-slate-200'
                        : 'hover:bg-[#F9FAFB] text-[#101828]'
                    }`}
                  >
                    <span className="mt-0.5 text-[#4F46E5]">{it.icon}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13px] font-semibold">{it.label}</span>
                      <span className="block text-[11.5px] text-[#667085] truncate">
                        {it.subtitle}
                      </span>
                    </span>
                    <span className="text-[10.5px] font-medium text-[#98A2B3] shrink-0">
                      {it.groupTitle}
                    </span>
                  </button>
                );
              })}
              {filteredQuickItems.length === 0 && (
                <div className="py-8 text-center text-xs text-[#667085]">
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
