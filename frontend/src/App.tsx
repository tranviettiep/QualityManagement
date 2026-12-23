import React, { Suspense, useCallback, useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  CircleHelp,
  Download,
  Eye,
  EyeOff,
  Moon,
  ShieldCheck,
  Sparkles,
  Sun,
  Users,
} from 'lucide-react';
import { apiFetch, getSavedToken, saveToken } from './api';
import { ChangePasswordModal } from './components/ChangePasswordModal';
import { ForgotPasswordModal } from './components/ForgotPasswordModal';
import { GoogleSignInButton } from './components/GoogleSignInButton';
import {
  type AppReminderItem,
  buildAppRemindersFromPieceworkSheets,
  buildAppRemindersFromTickets,
  type CanonicalNavTabKey,
  Layout,
  type NavTabKey,
  type ThemeMode,
} from './components/Layout';
import { GuideDrawer } from './components/guide/GuideDrawer';
import { PwaInstallModal } from './components/PwaInstallModal';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { GlobalActivityIndicator } from './components/ui/GlobalActivityIndicator';
import { ToastProvider, useToast } from './components/ui/ToastProvider';
import type { EditingReportTarget } from './components/WorkshopPortalPage';
import { usePwaInstall } from './pwa';
import type {
  AuthConfig,
  AuthSession,
  DefectTicketItem,
  PieceworkClaimSheetItem,
  UserOut,
} from './types';
import {
  canAccessTab,
  getWorkshopPermissions,
  type LfcSubTab,
  normalizeTabRequest,
  pickDefaultTab,
  type PieceworkSubTab,
  type ReportBookSubTab,
} from './utils/navigation';
import { type GuideTarget, onOpenGuide, openGuide, prefetchOwnGuide } from './utils/guide';
import { lazyWithReload } from './utils/lazyWithReload';

const AlbumViewerPage = lazyWithReload(() =>
  import('./components/AlbumViewerPage').then((m) => ({
    default: m.AlbumViewerPage,
  })),
);
const ChairmanDashboardPage = lazyWithReload(() =>
  import('./components/ChairmanDashboardPage').then((m) => ({
    default: m.ChairmanDashboardPage,
  })),
);
const KaizenAndKbPage = lazyWithReload(() =>
  import('./components/KaizenAndKbPage').then((m) => ({
    default: m.KaizenAndKbPage,
  })),
);
const KaizenProjectsPage = lazyWithReload(() =>
  import('./components/KaizenProjectsPage').then((m) => ({
    default: m.KaizenProjectsPage,
  })),
);
const LfcWorkspacePage = lazyWithReload(() =>
  import('./components/LfcWorkspacePage').then((m) => ({
    default: m.LfcWorkspacePage,
  })),
);
const NccnDataHubPage = lazyWithReload(() =>
  import('./components/NccnDataHubPage').then((m) => ({
    default: m.NccnDataHubPage,
  })),
);
const PieceworkClaimsPage = lazyWithReload(() =>
  import('./components/PieceworkClaimsPage').then((m) => ({
    default: m.PieceworkClaimsPage,
  })),
);
const QualityReportBookPage = lazyWithReload(() =>
  import('./components/QualityReportBookPage').then((m) => ({
    default: m.QualityReportBookPage,
  })),
);
const RbacSettingsPage = lazyWithReload(() =>
  import('./components/RbacSettingsPage').then((m) => ({
    default: m.RbacSettingsPage,
  })),
);
const TechMeetingPage = lazyWithReload(() =>
  import('./components/TechMeetingPage').then((m) => ({
    default: m.TechMeetingPage,
  })),
);
const UserGuidePage = lazyWithReload(() =>
  import('./components/guide/UserGuidePage').then((m) => ({
    default: m.UserGuidePage,
  })),
);
const WorkshopPortalPage = lazyWithReload(() =>
  import('./components/WorkshopPortalPage').then((m) => ({
    default: m.WorkshopPortalPage,
  })),
);

const THEME_STORAGE_KEY = 'vico_qms_theme_mode';

function syncUrlTab(tab: NavTabKey, replace = false): void {
  if (typeof window === 'undefined') return;
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.get('tab') === tab) return;
    url.searchParams.set('tab', tab);
    if (replace) {
      window.history.replaceState({ tab }, '', url.toString());
    } else {
      window.history.pushState({ tab }, '', url.toString());
    }
  } catch {
    // ignore history errors
  }
}

const PageLoadingFallback: React.FC = () => (
  <div
    className="rounded-xl border p-6 flex items-center justify-center gap-3 my-4"
    style={{
      backgroundColor: 'var(--vico-bg-surface)',
      borderColor: 'var(--vico-border)',
      color: 'var(--vico-text-muted)',
    }}
  >
    <span
      className="w-4 h-4 rounded-full border-2 border-current border-t-transparent animate-spin"
      aria-hidden="true"
    />
    <span className="text-xs font-semibold">Đang tải phân hệ...</span>
  </div>
);

const AppShell: React.FC = () => {
  const { toast } = useToast();

  const [theme, setTheme] = useState<ThemeMode>(() => {
    try {
      const saved = localStorage.getItem(THEME_STORAGE_KEY);
      if (saved === 'dark' || saved === 'light') return saved;
    } catch {
      // ignore storage errors
    }
    return 'light';
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', theme === 'dark' ? '#0D1117' : '#1B2335');
    }
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  const toggleTheme = () => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  };

  const [session, setSession] = useState<AuthSession | null>(null);
  const [authConfig, setAuthConfig] = useState<AuthConfig | null>(null);
  const [devPersonas, setDevPersonas] = useState<UserOut[]>([]);
  const [activeTab, setActiveTab] = useState<CanonicalNavTabKey>('daily_report');
  const [lfcSubTab, setLfcSubTab] = useState<LfcSubTab | undefined>(undefined);
  const [reportBookSubTab, setReportBookSubTab] = useState<
    ReportBookSubTab | undefined
  >(undefined);
  const [pieceworkSubTab, setPieceworkSubTab] = useState<
    PieceworkSubTab | undefined
  >(undefined);
  const [sidebarForcedMini, setSidebarForcedMini] = useState(false);

  const [editingReportTarget, setEditingReportTarget] =
    useState<EditingReportTarget | null>(null);
  const [jumpProductId, setJumpProductId] = useState<number | null>(null);
  const [jumpTicketId, setJumpTicketId] = useState<number | null>(null);
  const [jumpPieceworkSheetId, setJumpPieceworkSheetId] = useState<
    number | null
  >(null);
  const [jumpLfcFlask, setJumpLfcFlask] = useState<{
    flaskId: number;
    reportDate: string;
    shiftCode: string;
  } | null>(null);
  const [jumpBm0402Context, setJumpBm0402Context] = useState<{
    workshopCode: string;
    reportDate: string;
    shiftCode: string;
  } | null>(null);
  const [reminders, setReminders] = useState<AppReminderItem[]>([]);
  const [kbInitialSubTab, setKbInitialSubTab] = useState<
    'kb' | 'ontology' | 'governance' | 'agent_ops' | undefined
  >(undefined);
  const [loading, setLoading] = useState(true);
  const [guideTarget, setGuideTarget] = useState<GuideTarget | null>(null);
  // Trung tâm hướng dẫn là một trang riêng (?tab=user_guide), không thuộc 10 phân hệ
  const [guidePageMode] = useState(
    () => new URLSearchParams(window.location.search).get('tab') === 'user_guide',
  );

  useEffect(() => onOpenGuide(setGuideTarget), []);
  const closeGuide = useCallback(() => setGuideTarget(null), []);

  // Xưởng hay rớt Wi-Fi: tải sẵn bài hướng dẫn lúc còn mạng, sau khi màn hình chính đã nạp xong
  const isWorkshopAccount = Boolean(session?.user.workshop_unit);
  const sessionUserId = session?.user.id;
  useEffect(() => {
    if (!isWorkshopAccount || guidePageMode) return;
    const timer = window.setTimeout(prefetchOwnGuide, 8000);
    return () => window.clearTimeout(timer);
  }, [isWorkshopAccount, sessionUserId, guidePageMode]);

  const [email, setEmail] = useState('hoanthien@vico.vn');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [forgotPasswordOpen, setForgotPasswordOpen] = useState(false);
  const [loginSubmitting, setLoginSubmitting] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [changePasswordOpen, setChangePasswordOpen] = useState(false);

  const pwa = usePwaInstall();
  const [installModalOpen, setInstallModalOpen] = useState(false);

  const handleInstallClick = async () => {
    if (pwa.canPromptNative) {
      const result = await pwa.triggerInstall();
      if (result === 'prompted') return;
    }
    setInstallModalOpen(true);
  };

  const applyNormalizedTarget = useCallback(
    (
      rawTab: NavTabKey | string | null | undefined,
      sess: AuthSession,
      options?: {
        replaceUrl?: boolean;
        skipUrlSync?: boolean;
        allowDailyReportOverride?: boolean;
      },
    ) => {
      const normalized = normalizeTabRequest(rawTab);
      let nextTab: CanonicalNavTabKey = normalized
        ? normalized.tab
        : pickDefaultTab(sess);

      if (
        !canAccessTab(nextTab, sess, {
          allowDailyReportOverride: options?.allowDailyReportOverride,
        })
      ) {
        nextTab = pickDefaultTab(sess);
      }

      if (normalized?.tab === nextTab) {
        if (rawTab === 'lfc_pouring_mobile') {
          setLfcSubTab('pouring');
        } else if (nextTab === 'lfc_plan_packing') {
          setLfcSubTab(undefined);
        }
        if (normalized.reportBookSubTab) {
          setReportBookSubTab(normalized.reportBookSubTab);
        } else if (nextTab === 'report_book') {
          setReportBookSubTab(undefined);
        }
        if (normalized.pieceworkSubTab) {
          setPieceworkSubTab(normalized.pieceworkSubTab);
        } else if (nextTab === 'piecework_scrap') {
          setPieceworkSubTab(undefined);
        }
      }

      if (nextTab !== 'daily_report' && !options?.allowDailyReportOverride) {
        setEditingReportTarget(null);
        setJumpBm0402Context(null);
      }
      if (nextTab !== 'nccn_hub') {
        setSidebarForcedMini(false);
      }

      const urlSyncKey: NavTabKey =
        normalized?.tab === nextTab &&
        (rawTab === 'lfc_pouring_mobile' ||
          rawTab === 'report_book_bm0402' ||
          rawTab === 'piecework_rework' ||
          rawTab === 'piecework_sheets')
          ? rawTab
          : nextTab;

      setActiveTab(nextTab);
      if (!options?.skipUrlSync) {
        syncUrlTab(urlSyncKey, options?.replaceUrl ?? false);
      }
    },
    [],
  );

  const navigateToTab = useCallback(
    (
      rawTab: NavTabKey,
      options?: { replaceUrl?: boolean; allowDailyReportOverride?: boolean },
    ) => {
      if (!session) return;
      applyNormalizedTarget(rawTab, session, options);
    },
    [session, applyNormalizedTarget],
  );

  const bootstrapAuth = useCallback(async () => {
    setLoading(true);
    try {
      const existingToken = getSavedToken();
      const [cfgRes, personasRes, meRes] = await Promise.allSettled([
        apiFetch<AuthConfig>('/api/auth/config'),
        apiFetch<UserOut[]>('/api/auth/dev-personas'),
        existingToken
          ? apiFetch<AuthSession>('/api/auth/me')
          : Promise.resolve<AuthSession | null>(null),
      ]);

      setAuthConfig(cfgRes.status === 'fulfilled' ? cfgRes.value : null);
      const personas =
        personasRes.status === 'fulfilled' ? personasRes.value : [];
      setDevPersonas(personas);

      const urlTab =
        typeof window !== 'undefined'
          ? new URLSearchParams(window.location.search).get('tab')
          : null;

      if (existingToken && meRes.status === 'fulfilled' && meRes.value) {
        const me = meRes.value;
        setSession(me);
        applyNormalizedTarget(urlTab, me, {
          replaceUrl: true,
          skipUrlSync: guidePageMode,
        });
        return;
      }

      if (existingToken) {
        saveToken(null);
      }

      if (personas.length > 0) {
        const defaultAcc =
          personas.find((a) => a.email === 'hoanthien@vico.vn') || personas[0];
        const sess = await apiFetch<AuthSession>('/api/auth/dev-login', {
          method: 'POST',
          body: JSON.stringify({ email: defaultAcc.email }),
        });
        saveToken(sess.access_token);
        setSession(sess);
        applyNormalizedTarget(urlTab, sess, {
          replaceUrl: true,
          skipUrlSync: guidePageMode,
        });
      }
    } finally {
      setLoading(false);
    }
  }, [applyNormalizedTarget, guidePageMode]);

  useEffect(() => {
    bootstrapAuth();
  }, [bootstrapAuth]);

  const applyAuthenticatedSession = useCallback(
    (sess: AuthSession) => {
      saveToken(sess.access_token);
      setEditingReportTarget(null);
      setJumpBm0402Context(null);
      setSidebarForcedMini(false);
      setSession(sess);
      const defaultTab = pickDefaultTab(sess);
      setActiveTab(defaultTab);
      if (!guidePageMode) syncUrlTab(defaultTab, true);
      if (sess.user.must_change_password) {
        setChangePasswordOpen(true);
      }
    },
    [guidePageMode],
  );

  const handleSwitchDevAccount = async (targetEmail: string) => {
    try {
      const sess = await apiFetch<AuthSession>('/api/auth/dev-login', {
        method: 'POST',
        body: JSON.stringify({ email: targetEmail }),
      });
      applyAuthenticatedSession(sess);
    } catch (err) {
      toast.error((err as Error).message || 'Không thể chuyển tài khoản Dev.');
    }
  };

  const handlePasswordLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    setLoginSubmitting(true);
    try {
      const sess = await apiFetch<AuthSession>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      setPassword('');
      applyAuthenticatedSession(sess);
    } catch (err) {
      setLoginError((err as Error).message);
    } finally {
      setLoginSubmitting(false);
    }
  };

  const handleGoogleCredential = async (idToken: string) => {
    setLoginError(null);
    setLoginSubmitting(true);
    try {
      const sess = await apiFetch<AuthSession>('/api/auth/google-login', {
        method: 'POST',
        body: JSON.stringify({ id_token: idToken }),
      });
      applyAuthenticatedSession(sess);
    } catch (err) {
      setLoginError((err as Error).message);
    } finally {
      setLoginSubmitting(false);
    }
  };

  const handleLogout = useCallback(() => {
    saveToken(null);
    setEditingReportTarget(null);
    setJumpBm0402Context(null);
    setJumpTicketId(null);
    setSidebarForcedMini(false);
    setReminders([]);
    setChangePasswordOpen(false);
    setPassword('');
    setGuideTarget(null);
    setSession(null);
  }, []);

  // Lắng nghe sự kiện HTTP 401 từ api.ts để đăng xuất sạch
  useEffect(() => {
    const onAuthExpired = () => {
      if (getSavedToken() || session) {
        handleLogout();
        toast.warning('Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại.');
      }
    };
    window.addEventListener('vico:auth-expired', onAuthExpired);
    return () => window.removeEventListener('vico:auth-expired', onAuthExpired);
  }, [session, handleLogout, toast]);

  // Đồng bộ Browser Back / Forward (?tab=...)
  useEffect(() => {
    if (!session) return;
    const onPopState = () => {
      const urlTab = new URLSearchParams(window.location.search).get('tab');
      applyNormalizedTarget(urlTab, session, { skipUrlSync: true });
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [session, applyNormalizedTarget]);

  const refreshMe = async () => {
    if (!getSavedToken()) return;
    const me = await apiFetch<AuthSession>('/api/auth/me');
    setSession(me);
    if (
      !canAccessTab(activeTab, me, {
        allowDailyReportOverride: Boolean(editingReportTarget),
      })
    ) {
      const fallback = pickDefaultTab(me);
      setActiveTab(fallback);
      if (!guidePageMode) syncUrlTab(fallback, true);
    }
  };

  const refreshReminders = useCallback(async () => {
    if (!session || !getSavedToken()) {
      setReminders([]);
      return;
    }
    // Xưởng không thuộc nhóm lương khoán (VD PX Đúc 1): backend trả 403 -> không gọi để khỏi báo lỗi đỏ trong Console
    const canPw =
      Boolean(session.permissions['piecework.view']) &&
      getWorkshopPermissions(session).allowPiecework;
    const canTm = Boolean(session.permissions['tech_meeting.view']);
    const canAgentCurate = Boolean(
      session.permissions['kb.curate'] && session.permissions['ai_chat.access'],
    );
    if (!canPw && !canTm && !canAgentCurate) {
      setReminders([]);
      return;
    }
    try {
      const [pwRes, tmRes, agentRes] = await Promise.allSettled([
        canPw
          ? apiFetch<PieceworkClaimSheetItem[]>('/api/piecework/sheets')
          : Promise.resolve<PieceworkClaimSheetItem[]>([]),
        canTm
          ? apiFetch<DefectTicketItem[]>('/api/tech-meeting/tickets')
          : Promise.resolve<DefectTicketItem[]>([]),
        canAgentCurate
          ? apiFetch<{ pending_proposals: number; approved_unapplied_proposals: number }>(
              '/api/agent-lessons/summary',
            )
          : Promise.resolve(null),
      ]);

      const merged: AppReminderItem[] = [];
      if (canPw && pwRes.status === 'fulfilled') {
        merged.push(
          ...buildAppRemindersFromPieceworkSheets(pwRes.value, session),
        );
      }
      if (canTm && tmRes.status === 'fulfilled') {
        merged.push(...buildAppRemindersFromTickets(tmRes.value));
      }
      if (
        canAgentCurate &&
        agentRes.status === 'fulfilled' &&
        agentRes.value &&
        agentRes.value.pending_proposals > 0
      ) {
        merged.push({
          id: 'agent-proposals-pending',
          kind: 'AGENT_PROPOSALS',
          badgeLabel: 'Cải tiến AI',
          ticketId: 0,
          ticketCode: 'AGENT-OPS',
          title: `${agentRes.value.pending_proposals} đề xuất cải tiến Agent đang chờ duyệt`,
          detail: 'Mở Kho Tri Thức & AI → Học tập & Cải tiến Agent để xem diff và quyết định.',
        });
      }
      setReminders(merged);
    } catch {
      // ignore transient background error
    }
  }, [session]);

  useEffect(() => {
    if (session?.user.must_change_password) {
      setChangePasswordOpen(true);
    }
  }, [session?.user.id, session?.user.must_change_password]);

  useEffect(() => {
    refreshReminders();
  }, [refreshReminders]);

  if (loading) {
    return (
      <div
        className="min-h-screen flex items-center justify-center px-4"
        style={{
          backgroundColor: 'var(--vico-bg-canvas)',
          color: 'var(--vico-text-primary)',
        }}
      >
        <div
          className="flex items-center gap-3 px-5 py-3.5 rounded-xl border"
          style={{
            backgroundColor: 'var(--vico-bg-surface)',
            borderColor: 'var(--vico-border)',
            boxShadow: 'var(--vico-shadow-sm)',
          }}
        >
          <img
            src="/vico-logo.jpg"
            alt="VICO Logo"
            className="h-7 w-auto object-contain rounded shrink-0"
          />
          <span className="text-[13px] font-semibold">
            Đang khởi động trung tâm điều hành VICO QMS...
          </span>
        </div>
      </div>
    );
  }

  if (!session) {
    return (
      <>
        <div
          className="min-h-screen flex flex-col justify-center px-3 sm:px-4 py-5 sm:py-8"
          style={{
            backgroundColor: 'var(--vico-bg-canvas)',
            color: 'var(--vico-text-primary)',
          }}
        >
          <div
            className="max-w-5xl w-full mx-auto grid grid-cols-1 lg:grid-cols-12 rounded-2xl overflow-hidden border shadow-xl"
            style={{
              backgroundColor: 'var(--vico-bg-surface)',
              borderColor: 'var(--vico-border)',
            }}
          >
            {/* Cột Trái: Enterprise Gateway */}
            <div
              className="order-2 lg:order-1 lg:col-span-6 p-5 sm:p-8 lg:p-9 flex flex-col justify-between gap-6 border-t lg:border-t-0 lg:border-r"
              style={{
                backgroundColor: 'var(--vico-sidebar-bg)',
                borderColor: 'var(--vico-sidebar-border)',
              }}
            >
              <div className="space-y-4">
                <div className="inline-flex items-center gap-2.5">
                  <img
                    src="/vico-logo.jpg"
                    alt="VICO Logo"
                    className="h-9 w-auto object-contain rounded-md bg-white px-1.5 py-0.5 shrink-0 shadow-xs"
                  />
                  <div>
                    <div className="font-bold text-base tracking-tight text-white">
                      VICO QMS
                    </div>
                    <div className="text-[10.5px] font-semibold tracking-wide text-[#94A3B8]">
                      Công ty TNHH Thắng Lợi — Quản trị Chất lượng &amp; Công nghệ Đúc
                    </div>
                  </div>
                </div>

                <h1 className="text-xl sm:text-2xl font-bold leading-snug text-white pt-2">
                  Nền tảng Điều hành Chất lượng, Họp Công nghệ &amp; Kho Tri Thức Đúc
                </h1>
                <p className="text-xs sm:text-sm text-[#CBD5E1] leading-relaxed">
                  Chuẩn hóa chuỗi dữ liệu từ thượng nguồn nóng PX Đúc 1 đến Nhiệt luyện, Gia công cơ khí và Hoàn thiện.
                </p>
              </div>

              <div className="space-y-2.5 text-xs text-[#CBD5E1]">
                <div className="flex items-start gap-2.5 p-3 rounded-xl bg-white/[0.04] border border-white/10">
                  <BarChart3
                    className="w-4 h-4 text-[#818CF8] shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <span>
                    Giám sát độc lập từng phân xưởng, tách bạch <strong>% Hỏng</strong> và{' '}
                    <strong>% Xử lý</strong>.
                  </span>
                </div>
                <div className="flex items-start gap-2.5 p-3 rounded-xl bg-white/[0.04] border border-white/10">
                  <Sparkles
                    className="w-4 h-4 text-[#A78BFA] shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <span>
                    Kho Tri Thức v2 phân cấp nguồn, Ontology ngành đúc &amp; bảo vệ trần chi phí AI.
                  </span>
                </div>
                <div className="flex items-start gap-2.5 p-3 rounded-xl bg-white/[0.04] border border-white/10">
                  <ShieldCheck
                    className="w-4 h-4 text-[#34D399] shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <span>
                    Phân quyền động RBAC theo đơn vị &amp; khóa cứng bảo mật thư mục Hợp đồng.
                  </span>
                </div>
              </div>
            </div>

            {/* Cột Phải: Biểu mẫu Đăng nhập & Chọn nhanh Vai trò */}
            <div
              className="order-1 lg:order-2 lg:col-span-6 p-5 sm:p-8 lg:p-9 flex flex-col justify-between gap-6 transition-colors duration-200"
              style={{
                backgroundColor: 'var(--vico-bg-surface)',
                color: 'var(--vico-text-primary)',
              }}
            >
              <form onSubmit={handlePasswordLoginSubmit} className="space-y-4">
                <div className="flex flex-wrap items-start sm:items-center justify-between gap-2">
                  <div className="min-w-0">
                    <h2
                      className="text-lg font-bold"
                      style={{ color: 'var(--vico-text-primary)' }}
                    >
                      Đăng nhập Hệ thống
                    </h2>
                    <p
                      className="text-xs mt-0.5"
                      style={{ color: 'var(--vico-text-muted)' }}
                    >
                      Đăng nhập bằng Email &amp; Mật khẩu nội bộ
                      {authConfig?.google_sso_enabled ? ' hoặc Google SSO' : ''}
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {!pwa.isStandalone && (
                      <button
                        type="button"
                        onClick={handleInstallClick}
                        title="Cài đặt VICO QMS lên máy tính hoặc điện thoại"
                        className="vico-btn-tonal h-9 px-2.5 sm:px-3 inline-flex items-center gap-1.5 rounded-lg text-xs font-semibold"
                      >
                        <Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>Cài đặt App</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={toggleTheme}
                      aria-label="Chuyển chế độ giao diện Sáng hoặc Tối"
                      className="vico-btn-secondary w-11 h-11 md:w-9 md:h-9 inline-flex items-center justify-center rounded-lg"
                    >
                      {theme === 'dark' ? (
                        <Sun className="w-4 h-4 text-amber-400" aria-hidden="true" />
                      ) : (
                        <Moon className="w-4 h-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>

                {loginError && (
                  <div
                    role="alert"
                    className="text-xs border p-3 rounded-lg font-medium"
                    style={{
                      backgroundColor: 'var(--vico-danger-soft)',
                      borderColor: 'var(--vico-danger)',
                      color: 'var(--vico-danger-text)',
                    }}
                  >
                    {loginError}
                  </div>
                )}

                <div>
                  <label
                    htmlFor="vico-login-email"
                    className="block text-xs font-semibold mb-1.5"
                    style={{ color: 'var(--vico-text-secondary)' }}
                  >
                    Email tài khoản công vụ
                  </label>
                  <input
                    id="vico-login-email"
                    name="email"
                    type="email"
                    autoComplete="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full border rounded-lg px-3.5 py-2 text-sm focus:outline-none"
                    style={{
                      backgroundColor: 'var(--vico-bg-elevated)',
                      borderColor: 'var(--vico-border-strong)',
                      color: 'var(--vico-text-primary)',
                    }}
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <label
                      htmlFor="vico-login-password"
                      className="block text-xs font-semibold"
                      style={{ color: 'var(--vico-text-secondary)' }}
                    >
                      Mật khẩu
                    </label>
                    <button
                      type="button"
                      onClick={() => setForgotPasswordOpen(true)}
                      className="text-xs font-semibold hover:underline"
                      style={{ color: 'var(--vico-primary-text)' }}
                    >
                      Quên mật khẩu?
                    </button>
                  </div>
                  <div className="relative">
                    <input
                      id="vico-login-password"
                      name="password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Nhập mật khẩu"
                      className="w-full border rounded-lg pl-3.5 pr-11 py-2 text-sm focus:outline-none"
                      style={{
                        backgroundColor: 'var(--vico-bg-elevated)',
                        borderColor: 'var(--vico-border-strong)',
                        color: 'var(--vico-text-primary)',
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                      className="absolute right-0 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] inline-flex items-center justify-center transition-opacity hover:opacity-80"
                      style={{ color: 'var(--vico-text-muted)' }}
                    >
                      {showPassword ? (
                        <EyeOff className="w-4 h-4" aria-hidden="true" />
                      ) : (
                        <Eye className="w-4 h-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loginSubmitting}
                  className="vico-btn-primary w-full font-semibold py-2.5 rounded-lg text-sm inline-flex items-center justify-center gap-2"
                >
                  <Activity className="w-4 h-4" aria-hidden="true" />
                  <span>
                    {loginSubmitting ? 'Đang xác thực...' : 'Đăng nhập VICO QMS'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => openGuide()}
                  className="w-full min-h-[44px] inline-flex items-center justify-center gap-1.5 text-xs font-semibold hover:underline"
                  style={{ color: 'var(--vico-primary-text)' }}
                >
                  <CircleHelp className="w-3.5 h-3.5" aria-hidden="true" />
                  Hướng dẫn đăng nhập và cài app
                </button>
              </form>

              {authConfig?.google_sso_enabled && authConfig.google_client_id && (
                <div className="space-y-3">
                  <div className="relative flex items-center">
                    <div
                      className="flex-grow border-t"
                      style={{ borderColor: 'var(--vico-border)' }}
                    />
                    <span
                      className="shrink-0 mx-3 text-[11px] font-medium"
                      style={{ color: 'var(--vico-text-muted)' }}
                    >
                      hoặc đăng nhập nhanh
                    </span>
                    <div
                      className="flex-grow border-t"
                      style={{ borderColor: 'var(--vico-border)' }}
                    />
                  </div>
                  <GoogleSignInButton
                    clientId={authConfig.google_client_id}
                    onCredential={handleGoogleCredential}
                    theme={theme}
                    disabled={loginSubmitting}
                  />
                </div>
              )}

              {devPersonas.length > 0 && (
                <div
                  className="pt-4 border-t space-y-2.5"
                  style={{ borderColor: 'var(--vico-border)' }}
                >
                  <div
                    className="flex items-center gap-1.5 text-xs font-semibold"
                    style={{ color: 'var(--vico-text-muted)' }}
                  >
                    <Users
                      className="w-3.5 h-3.5"
                      style={{ color: 'var(--vico-primary)' }}
                      aria-hidden="true"
                    />
                    <span>Chọn nhanh tài khoản theo vai trò</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {devPersonas.map((acc) => (
                      <button
                        key={acc.email}
                        type="button"
                        onClick={() => handleSwitchDevAccount(acc.email)}
                        className="text-left p-2.5 rounded-lg border transition-colors duration-150 hover:bg-[var(--vico-primary-soft)]"
                        style={{
                          backgroundColor: 'var(--vico-bg-elevated)',
                          borderColor: 'var(--vico-border)',
                        }}
                      >
                        <div
                          className="text-xs font-semibold whitespace-normal break-words leading-snug"
                          style={{ color: 'var(--vico-text-primary)' }}
                        >
                          {acc.full_name}
                        </div>
                        <div
                          className="text-[11px] whitespace-normal break-words leading-snug mt-0.5"
                          style={{ color: 'var(--vico-text-muted)' }}
                        >
                          {acc.role_code} · {acc.email}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        <ForgotPasswordModal
          open={forgotPasswordOpen}
          initialEmail={email}
          onClose={() => setForgotPasswordOpen(false)}
          onResetSuccess={(resetEmail) => {
            setEmail(resetEmail);
            setPassword('');
            setLoginError(null);
            toast.success(
              'Đặt lại mật khẩu thành công. Vui lòng đăng nhập bằng mật khẩu mới.',
            );
          }}
        />
        <PwaInstallModal
          open={installModalOpen}
          onClose={() => setInstallModalOpen(false)}
          isDark={theme === 'dark'}
          initialPlatform={pwa.platform}
          canPromptNative={pwa.canPromptNative}
          isSecureContext={pwa.isSecureContext}
          onTriggerNative={async () => {
            await pwa.triggerInstall();
          }}
        />
        {guideTarget && <GuideDrawer target={guideTarget} screen={null} onClose={closeGuide} />}
      </>
    );
  }

  const changePasswordModal = (
    <ChangePasswordModal
      open={changePasswordOpen}
      onClose={() => {
        if (!session.user.must_change_password) {
          setChangePasswordOpen(false);
        }
      }}
      user={session.user}
      forceChange={Boolean(session.user.must_change_password)}
      onSuccess={async () => {
        const wasForced = Boolean(session.user.must_change_password);
        await refreshMe();
        if (wasForced) {
          setChangePasswordOpen(false);
          toast.success('Đã cập nhật mật khẩu thành công.');
        }
      }}
    />
  );

  // Máy chủ từ chối mọi dữ liệu cho tới khi đổi xong mật khẩu nên chưa mở giao diện chính
  if (session.user.must_change_password) {
    return <div className="min-h-screen bg-slate-100">{changePasswordModal}</div>;
  }

  if (guidePageMode) {
    return (
      <>
        <Suspense fallback={<PageLoadingFallback />}>
          <UserGuidePage
            key={session.user.id}
            isDark={theme === 'dark'}
            onToggleTheme={toggleTheme}
          />
        </Suspense>
        {changePasswordModal}
      </>
    );
  }

  return (
    <>
      <Layout
        session={session}
        activeTab={activeTab}
        defaultTab={pickDefaultTab(session)}
        onSelectTab={(tab) => navigateToTab(tab)}
        devPersonas={devPersonas}
        onSwitchDevAccount={handleSwitchDevAccount}
        onLogout={handleLogout}
        onOpenChangePassword={() => setChangePasswordOpen(true)}
        theme={theme}
        onToggleTheme={toggleTheme}
        sidebarForcedMini={sidebarForcedMini}
        isStandalone={pwa.isStandalone}
        onInstallApp={handleInstallClick}
        reminders={reminders}
        onRefreshReminders={refreshReminders}
        onOpenReminderTicket={(ticketId) => {
          setJumpTicketId(ticketId);
          navigateToTab('tech_meeting');
        }}
        onOpenReminderPieceworkSheet={(sheetId) => {
          setJumpPieceworkSheetId(sheetId);
          navigateToTab('piecework_sheets');
        }}
        onOpenReminderAgentOps={() => {
          setKbInitialSubTab('agent_ops');
          navigateToTab('kaizen');
        }}
      >
        <ErrorBoundary resetKey={activeTab}>
          <Suspense fallback={<PageLoadingFallback />}>
            <div className="vico-legacy-dark">
              {activeTab === 'daily_report' && (
                <WorkshopPortalPage
                  session={session}
                  editingTarget={editingReportTarget}
                  onClearEditingTarget={() => setEditingReportTarget(null)}
                  initialContext={jumpBm0402Context}
                  onClearInitialContext={() => setJumpBm0402Context(null)}
                  onSwitchToEditMode={() =>
                    setEditingReportTarget((prev) =>
                      prev ? { ...prev, mode: 'edit' } : prev,
                    )
                  }
                  onOpenReportBook={() => {
                    const targetBook: NavTabKey =
                      editingReportTarget?.formCode === 'BM.KTCN.04.02' ||
                      session.user.workshop_unit?.default_form_code ===
                        'BM.KTCN.04.02'
                        ? 'report_book_bm0402'
                        : 'report_book';
                    setEditingReportTarget(null);
                    navigateToTab(targetBook);
                  }}
                  onOpenMobilePouring={(reportDate, shiftCode) => {
                    setJumpLfcFlask({ flaskId: 0, reportDate, shiftCode });
                    navigateToTab('lfc_pouring_mobile');
                  }}
                />
              )}

              {activeTab === 'lfc_plan_packing' && (
                <LfcWorkspacePage
                  session={session}
                  initialSubTab={lfcSubTab}
                  initialFlaskId={jumpLfcFlask?.flaskId ?? null}
                  initialDate={jumpLfcFlask?.reportDate ?? null}
                  initialShiftCode={jumpLfcFlask?.shiftCode ?? null}
                  onClearInitialFlask={() => setJumpLfcFlask(null)}
                  onSwitchToBm0402={
                    session.permissions['reports.create_edit_own_24h']
                      ? (reportDate, shiftCode) => {
                          setEditingReportTarget(null);
                          setJumpBm0402Context({
                            workshopCode: 'PX_DUC_1',
                            reportDate,
                            shiftCode,
                          });
                          navigateToTab('daily_report');
                        }
                      : undefined
                  }
                />
              )}

              {activeTab === 'report_book' && (
                <QualityReportBookPage
                  session={session}
                  initialFormTab={reportBookSubTab}
                  onEditReport={(target) => {
                    setEditingReportTarget(target);
                    navigateToTab('daily_report', {
                      allowDailyReportOverride: true,
                    });
                  }}
                  onCreateNewDailyReport={() => {
                    setEditingReportTarget(null);
                    navigateToTab('daily_report');
                  }}
                />
              )}

              {activeTab === 'piecework_scrap' && (
                <PieceworkClaimsPage
                  session={session}
                  initialTab={pieceworkSubTab}
                  onNavigateToSheet={(sheetId) => {
                    setJumpPieceworkSheetId(sheetId);
                    setPieceworkSubTab('claim_sheets');
                  }}
                  externalFocusSheetId={jumpPieceworkSheetId}
                  onClearExternalFocusSheet={() => setJumpPieceworkSheetId(null)}
                  onSheetsChanged={refreshReminders}
                />
              )}

              {activeTab === 'nccn_hub' && (
                <NccnDataHubPage
                  session={session}
                  externalDossierProductId={jumpProductId}
                  onClearExternalDossierProduct={() => setJumpProductId(null)}
                  onOpenKphTicket={(ticketId) => {
                    setJumpTicketId(ticketId);
                    navigateToTab('tech_meeting');
                  }}
                  onToggleCompactSidebar={setSidebarForcedMini}
                />
              )}

              {activeTab === 'tech_meeting' && (
                <TechMeetingPage
                  session={session}
                  externalFocusTicketId={jumpTicketId}
                  onClearExternalFocusTicket={() => setJumpTicketId(null)}
                  onTicketsSynced={(tks) =>
                    setReminders((prev) => [
                      ...buildAppRemindersFromTickets(tks),
                      ...prev.filter((r) => r.kind === 'AGENT_PROPOSALS'),
                    ])
                  }
                  onJumpToProductDossier={(productId) => {
                    setJumpProductId(productId);
                    navigateToTab('nccn_hub');
                  }}
                />
              )}

              {activeTab === 'chairman_dashboard' &&
                Boolean(session.permissions['dashboard.view_all_workshops']) && (
                  <ChairmanDashboardPage
                    session={session}
                    theme={theme}
                    onNavigateTab={(tab) => navigateToTab(tab)}
                    onOpenTicket={(ticketId) => {
                      setJumpTicketId(ticketId);
                      navigateToTab('tech_meeting');
                    }}
                    onJumpToProductDossier={(productId) => {
                      setJumpProductId(productId);
                      navigateToTab('nccn_hub');
                    }}
                  />
                )}

              {activeTab === 'kaizen_projects' && (
                <KaizenProjectsPage session={session} />
              )}

              {activeTab === 'kaizen' && (
                <KaizenAndKbPage
                  session={session}
                  initialSubTab={kbInitialSubTab}
                  onAgentDataChanged={refreshReminders}
                />
              )}

              {activeTab === 'rbac_settings' && (
                <RbacSettingsPage
                  onPermissionsChanged={refreshMe}
                  currentUserId={session.user.id}
                />
              )}
            </div>
          </Suspense>
        </ErrorBoundary>
      </Layout>

      {changePasswordModal}

      {guideTarget && (
        <GuideDrawer target={guideTarget} screen={activeTab} onClose={closeGuide} />
      )}

      <PwaInstallModal
        open={installModalOpen}
        onClose={() => setInstallModalOpen(false)}
        isDark={theme === 'dark'}
        initialPlatform={pwa.platform}
        canPromptNative={pwa.canPromptNative}
        isSecureContext={pwa.isSecureContext}
        onTriggerNative={async () => {
          await pwa.triggerInstall();
        }}
      />
    </>
  );
};

export default function App() {
  const albumTokenFromUrl =
    typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search).get('album')
      : null;

  if (albumTokenFromUrl) {
    return (
      <Suspense fallback={<PageLoadingFallback />}>
        <AlbumViewerPage shareToken={albumTokenFromUrl} />
      </Suspense>
    );
  }

  return (
    <ToastProvider>
      <GlobalActivityIndicator />
      <AppShell />
    </ToastProvider>
  );
}
