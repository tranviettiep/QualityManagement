import React, { useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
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
import { AlbumViewerPage } from './components/AlbumViewerPage';
import { ChairmanDashboardPage } from './components/ChairmanDashboardPage';
import { ChangePasswordModal } from './components/ChangePasswordModal';
import { GoogleSignInButton } from './components/GoogleSignInButton';
import { KaizenAndKbPage } from './components/KaizenAndKbPage';
import { KaizenProjectsPage } from './components/KaizenProjectsPage';
import { LfcPlanAndPackingPage } from './components/LfcPlanAndPackingPage';
import { LfcPouringMobilePage } from './components/LfcPouringMobilePage';
import {
  AppReminderItem,
  buildAppRemindersFromPieceworkSheets,
  buildAppRemindersFromTickets,
  Layout,
  NavTabKey,
  ThemeMode,
} from './components/Layout';
import { NccnDataHubPage } from './components/NccnDataHubPage';
import { PieceworkClaimsPage } from './components/PieceworkClaimsPage';
import { PwaInstallModal } from './components/PwaInstallModal';
import { QualityReportBookPage } from './components/QualityReportBookPage';
import { RbacSettingsPage } from './components/RbacSettingsPage';
import { TechMeetingPage } from './components/TechMeetingPage';
import {
  EditingReportTarget,
  WorkshopPortalPage,
} from './components/WorkshopPortalPage';
import { usePwaInstall } from './pwa';
import {
  AuthConfig,
  AuthSession,
  DefectTicketItem,
  PieceworkClaimSheetItem,
  UserOut,
} from './types';

const THEME_STORAGE_KEY = 'vico_qms_theme_mode';

export default function App() {
  const albumTokenFromUrl = new URLSearchParams(window.location.search).get('album');
  if (albumTokenFromUrl) {
    return <AlbumViewerPage shareToken={albumTokenFromUrl} />;
  }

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
      metaTheme.setAttribute('content', theme === 'dark' ? '#0A0A0A' : '#1B2335');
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
  const [activeTab, setActiveTab] = useState<NavTabKey>('daily_report');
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
  const [loading, setLoading] = useState(true);

  const [email, setEmail] = useState('hoanthien@vico.vn');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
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

  const pickDefaultTab = (sess: AuthSession): NavTabKey => {
    if (sess.user.role_code === 'PHAN_XUONG') return 'daily_report';
    if (sess.user.role_code === 'PHONG_KSCL') return 'piecework_scrap';
    if (sess.user.role_code === 'GIAM_DOC_KY_THUAT') return 'kaizen_projects';
    if (
      sess.user.role_code === 'BAN_GIAM_DOC' ||
      sess.user.role_code === 'ADMIN' ||
      sess.user.role_code === 'QUAN_LY_SX'
    ) {
      return 'chairman_dashboard';
    }
    if (sess.permissions['catalog.manage']) return 'nccn_hub';
    if (sess.permissions['tech_meeting.manage']) return 'tech_meeting';
    return 'report_book';
  };

  const bootstrapAuth = async () => {
    setLoading(true);
    try {
      try {
        const cfg = await apiFetch<AuthConfig>('/api/auth/config');
        setAuthConfig(cfg);
      } catch {
        setAuthConfig(null);
      }

      let personas: UserOut[] = [];
      try {
        personas = await apiFetch<UserOut[]>('/api/auth/dev-personas');
        setDevPersonas(personas);
      } catch {
        setDevPersonas([]);
      }

      const existingToken = getSavedToken();
      if (existingToken) {
        try {
          const me = await apiFetch<AuthSession>('/api/auth/me');
          setSession(me);
          setActiveTab(pickDefaultTab(me));
          setLoading(false);
          return;
        } catch {
          saveToken(null);
        }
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
        setActiveTab(pickDefaultTab(sess));
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    bootstrapAuth();
  }, []);

  const applyAuthenticatedSession = (sess: AuthSession) => {
    saveToken(sess.access_token);
    setEditingReportTarget(null);
    setJumpBm0402Context(null);
    setSession(sess);
    setActiveTab(pickDefaultTab(sess));
    if (sess.user.must_change_password) {
      setChangePasswordOpen(true);
    }
  };

  const handleSwitchDevAccount = async (targetEmail: string) => {
    const sess = await apiFetch<AuthSession>('/api/auth/dev-login', {
      method: 'POST',
      body: JSON.stringify({ email: targetEmail }),
    });
    applyAuthenticatedSession(sess);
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

  const handleLogout = () => {
    saveToken(null);
    setEditingReportTarget(null);
    setJumpBm0402Context(null);
    setJumpTicketId(null);
    setReminders([]);
    setChangePasswordOpen(false);
    setPassword('');
    setSession(null);
  };

  const refreshMe = async () => {
    if (!getSavedToken()) return;
    const me = await apiFetch<AuthSession>('/api/auth/me');
    setSession(me);
  };

  const refreshReminders = async () => {
    if (!session || !getSavedToken()) {
      setReminders([]);
      return;
    }
    try {
      const merged: AppReminderItem[] = [];
      if (session.permissions['piecework.view']) {
        try {
          const pwSheets = await apiFetch<PieceworkClaimSheetItem[]>(
            '/api/piecework/sheets',
          );
          merged.push(...buildAppRemindersFromPieceworkSheets(pwSheets, session));
        } catch {
          // ignore ifworkshop not eligible
        }
      }
      if (session.permissions['tech_meeting.view']) {
        const tks = await apiFetch<DefectTicketItem[]>(
          '/api/tech-meeting/tickets',
        );
        merged.push(...buildAppRemindersFromTickets(tks));
      }
      setReminders(merged);
    } catch {
      // ignore transient background error
    }
  };

  useEffect(() => {
    if (session?.user.must_change_password) {
      setChangePasswordOpen(true);
    }
  }, [session?.user.id, session?.user.must_change_password]);

  useEffect(() => {
    refreshReminders();
  }, [
    session?.user.id,
    Boolean(session?.permissions['tech_meeting.view']),
    Boolean(session?.permissions['piecework.view']),
  ]);

  if (loading) {
    return (
      <div
        className={`min-h-screen flex items-center justify-center px-4 ${
          theme === 'dark'
            ? 'bg-[#0A0A0A] text-[#F4F4F5]'
            : 'bg-[#F8F9FB] text-[#101828]'
        }`}
      >
        <div
          className={`flex items-center gap-3 px-5 py-3.5 rounded-xl border shadow-xs ${
            theme === 'dark'
              ? 'bg-[#18181B] border-[#2E2E33]'
              : 'bg-white border-[#EAECF0]'
          }`}
        >
          <img
            src="/vico-logo.jpg"
            alt="VICO Logo"
            className="h-7 w-auto object-contain rounded shrink-0"
          />
          <span
            className={`text-[13px] font-semibold ${
              theme === 'dark' ? 'text-[#F4F4F5]' : 'text-[#101828]'
            }`}
          >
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
          className={`min-h-screen flex flex-col justify-center px-3 sm:px-4 py-5 sm:py-8 ${
            theme === 'dark'
              ? 'bg-[#0A0A0A] text-[#F4F4F5]'
              : 'bg-[#F8F9FB] text-[#101828]'
          }`}
        >
          <div
            className={`max-w-5xl w-full mx-auto grid grid-cols-1 lg:grid-cols-12 rounded-2xl overflow-hidden border shadow-xl ${
              theme === 'dark'
                ? 'border-[#2E2E33] bg-[#18181B]'
                : 'border-[#EAECF0] bg-white'
            }`}
          >
            {/* Cột Trái: Enterprise Gateway — Trụ cột Chất lượng & Công nghệ Đúc */}
            <div
              className={`order-2 lg:order-1 lg:col-span-6 p-5 sm:p-8 lg:p-9 flex flex-col justify-between gap-6 border-t lg:border-t-0 lg:border-r ${
                theme === 'dark'
                  ? 'bg-[#141416] border-[#26262B]'
                  : 'bg-[#1B2335] border-[#263044]'
              }`}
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
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-[#8E9BB0]">
                      Công ty TNHH Thắng Lợi — Quản trị Chất lượng &amp; Công nghệ Đúc
                    </div>
                  </div>
                </div>

                <h1 className="text-xl sm:text-2xl font-bold leading-snug text-white pt-2">
                  Nền tảng Điều hành Chất lượng, Họp Công nghệ &amp; Kho Tri Thức Đúc
                </h1>
                <p className="text-xs sm:text-sm text-[#B8C4D6] leading-relaxed">
                  Chuẩn hóa chuỗi dữ liệu từ thượng nguồn nóng PX Đúc 1 đến Nhiệt luyện, Gia công cơ khí và Hoàn thiện.
                </p>
              </div>

              <div className="space-y-2.5 text-xs text-[#C2CCDC]">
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
              className={`order-1 lg:order-2 lg:col-span-6 p-5 sm:p-8 lg:p-9 flex flex-col justify-between gap-6 transition-colors duration-200 ${
                theme === 'dark'
                  ? 'bg-[#18181B] text-[#F4F4F5] vico-theme-scope'
                  : 'bg-white text-[#101828]'
              }`}
            >
              <form onSubmit={handlePasswordLoginSubmit} className="space-y-4">
                <div className="flex items-start sm:items-center justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className="text-lg font-bold text-[#101828]">
                      Đăng nhập Hệ thống
                    </h2>
                    <p className="text-xs text-[#667085] mt-0.5">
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
                        className={`h-9 px-2.5 sm:px-3 inline-flex items-center gap-1.5 rounded-lg border text-xs font-semibold transition-colors ${
                          theme === 'dark'
                            ? 'border-indigo-500/40 bg-indigo-500/15 text-indigo-300 hover:bg-indigo-500/25'
                            : 'border-[#C7D2FE] bg-[#EEF2FF] text-[#4F46E5] hover:bg-[#E0E7FF]'
                        }`}
                      >
                        <Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>Cài đặt App</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={toggleTheme}
                      aria-label="Chuyển chế độ giao diện Sáng hoặc Tối"
                      className="w-9 h-9 inline-flex items-center justify-center rounded-lg border border-[#EAECF0] bg-[#F9FAFB] text-[#475467] hover:bg-[#F2F4F7]"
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
                    className="text-xs bg-[#FEF3F2] border border-[#FECDCA] text-[#B42318] p-3 rounded-lg font-medium"
                  >
                    {loginError}
                  </div>
                )}

                <div>
                  <label
                    htmlFor="vico-login-email"
                    className="block text-xs font-semibold text-[#344054] mb-1.5"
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
                    className="w-full border border-[#D0D5DD] rounded-lg px-3.5 py-2 text-sm text-[#101828] bg-white focus:border-[#4F46E5]"
                  />
                </div>

                <div>
                  <label
                    htmlFor="vico-login-password"
                    className="block text-xs font-semibold text-[#344054] mb-1.5"
                  >
                    Mật khẩu
                  </label>
                  <div className="relative">
                    <input
                      id="vico-login-password"
                      name="password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Nhập mật khẩu (mặc định seed: Vico@2026)"
                      className="w-full border border-[#D0D5DD] rounded-lg pl-3.5 pr-10 py-2 text-sm text-[#101828] bg-white focus:border-[#4F46E5]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-[#667085] hover:text-[#101828]"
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
                  className="w-full bg-[#4F46E5] hover:bg-[#4338CA] disabled:opacity-60 text-white font-semibold py-2.5 rounded-lg text-sm transition-colors duration-150 inline-flex items-center justify-center gap-2 shadow-2xs"
                >
                  <Activity className="w-4 h-4" aria-hidden="true" />
                  <span>{loginSubmitting ? 'Đang xác thực...' : 'Đăng nhập VICO QMS'}</span>
                </button>
              </form>

              {authConfig?.google_sso_enabled && authConfig.google_client_id && (
                <div className="space-y-3">
                  <div className="relative flex items-center">
                    <div className="flex-grow border-t border-[#EAECF0]" />
                    <span className="shrink-0 mx-3 text-[11px] font-medium text-[#667085]">
                      hoặc đăng nhập nhanh
                    </span>
                    <div className="flex-grow border-t border-[#EAECF0]" />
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
                <div className="pt-4 border-t border-[#EAECF0] space-y-2.5">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#667085]">
                    <Users className="w-3.5 h-3.5 text-[#4F46E5]" aria-hidden="true" />
                    <span>Chọn nhanh tài khoản theo vai trò</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {devPersonas.map((acc) => (
                      <button
                        key={acc.email}
                        type="button"
                        onClick={() => handleSwitchDevAccount(acc.email)}
                        className="text-left p-2.5 rounded-lg border border-[#EAECF0] bg-[#F9FAFB] hover:bg-[#EEF2FF] hover:border-[#C7D2FE] transition-colors duration-150"
                      >
                        <div className="text-xs font-semibold text-[#101828] truncate">
                          {acc.full_name}
                        </div>
                        <div className="text-[11px] text-[#667085] truncate mt-0.5">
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
  }

  return (
    <>
      <Layout
        session={session}
        activeTab={activeTab}
        onSelectTab={(tab) => {
          if (tab !== 'daily_report') {
            setEditingReportTarget(null);
            setJumpBm0402Context(null);
          }
          setActiveTab(tab);
        }}
        devPersonas={devPersonas}
        onSwitchDevAccount={handleSwitchDevAccount}
        onLogout={handleLogout}
        onOpenChangePassword={() => setChangePasswordOpen(true)}
        theme={theme}
        onToggleTheme={toggleTheme}
        isStandalone={pwa.isStandalone}
        onInstallApp={handleInstallClick}
        reminders={reminders}
        onRefreshReminders={refreshReminders}
        onOpenReminderTicket={(ticketId) => {
          setJumpTicketId(ticketId);
          setActiveTab('tech_meeting');
        }}
        onOpenReminderPieceworkSheet={(sheetId) => {
          setJumpPieceworkSheetId(sheetId);
          setActiveTab('piecework_sheets');
        }}
      >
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
            const targetBook =
              editingReportTarget?.formCode === 'BM.KTCN.04.02' ||
              session.user.workshop_unit?.default_form_code === 'BM.KTCN.04.02'
                ? 'report_book_bm0402'
                : 'report_book';
            setEditingReportTarget(null);
            setActiveTab(targetBook);
          }}
          onOpenMobilePouring={(reportDate, shiftCode) => {
            setJumpLfcFlask({ flaskId: 0, reportDate, shiftCode });
            setActiveTab('lfc_pouring_mobile');
          }}
        />
      )}
      {activeTab === 'lfc_plan_packing' && (
        <LfcPlanAndPackingPage
          session={session}
          onOpenMobilePouring={(reportDate, shiftCode) => {
            setJumpLfcFlask({ flaskId: 0, reportDate, shiftCode });
            setActiveTab('lfc_pouring_mobile');
          }}
          onSwitchToBm0402={
            session.permissions['reports.create_edit_own_24h']
              ? (reportDate, shiftCode) => {
                  setEditingReportTarget(null);
                  setJumpBm0402Context({
                    workshopCode: 'PX_DUC_1',
                    reportDate,
                    shiftCode,
                  });
                  setActiveTab('daily_report');
                }
              : undefined
          }
        />
      )}
      {activeTab === 'lfc_pouring_mobile' && (
        <LfcPouringMobilePage
          session={session}
          initialFlaskId={jumpLfcFlask?.flaskId ?? null}
          initialDate={jumpLfcFlask?.reportDate ?? null}
          initialShiftCode={jumpLfcFlask?.shiftCode ?? null}
          onClearInitialFlask={() => setJumpLfcFlask(null)}
        />
      )}
      {activeTab === 'report_book' && (
        <QualityReportBookPage
          session={session}
          fixedFormTab="BM0403"
          onEditReport={(target) => {
            setEditingReportTarget(target);
            setActiveTab('daily_report');
          }}
          onCreateNewDailyReport={() => {
            setEditingReportTarget(null);
            setActiveTab('daily_report');
          }}
        />
      )}
      {activeTab === 'report_book_bm0402' && (
        <QualityReportBookPage
          session={session}
          fixedFormTab="BM0402"
          onEditReport={(target) => {
            setEditingReportTarget(target);
            setActiveTab('daily_report');
          }}
          onCreateNewDailyReport={() => {
            setEditingReportTarget(null);
            setActiveTab('daily_report');
          }}
        />
      )}
      {(activeTab === 'piecework_scrap' ||
        activeTab === 'piecework_rework' ||
        activeTab === 'piecework_sheets') && (
        <PieceworkClaimsPage
          session={session}
          fixedTab={
            activeTab === 'piecework_scrap'
              ? 'scrap_ledger'
              : activeTab === 'piecework_rework'
                ? 'rework_ledger'
                : 'claim_sheets'
          }
          onNavigateToSheet={(sheetId) => {
            setJumpPieceworkSheetId(sheetId);
            setActiveTab('piecework_sheets');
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
            setActiveTab('tech_meeting');
          }}
        />
      )}
      {activeTab === 'tech_meeting' && (
        <TechMeetingPage
          session={session}
          externalFocusTicketId={jumpTicketId}
          onClearExternalFocusTicket={() => setJumpTicketId(null)}
          onTicketsSynced={(tks) => setReminders(buildAppRemindersFromTickets(tks))}
          onJumpToProductDossier={(productId) => {
            setJumpProductId(productId);
            setActiveTab('nccn_hub');
          }}
        />
      )}
      {activeTab === 'chairman_dashboard' && (
        <ChairmanDashboardPage
          session={session}
          theme={theme}
          onNavigateTab={(tab) => setActiveTab(tab)}
          onOpenTicket={(ticketId) => {
            setJumpTicketId(ticketId);
            setActiveTab('tech_meeting');
          }}
          onJumpToProductDossier={(productId) => {
            setJumpProductId(productId);
            setActiveTab('nccn_hub');
          }}
        />
      )}
      {activeTab === 'kaizen_projects' && <KaizenProjectsPage session={session} />}
      {activeTab === 'kaizen' && <KaizenAndKbPage session={session} />}
      {activeTab === 'rbac_settings' && (
        <RbacSettingsPage
          onPermissionsChanged={refreshMe}
          currentUserId={session.user.id}
        />
      )}
      </Layout>

      <ChangePasswordModal
        open={changePasswordOpen}
        onClose={() => {
          if (!session.user.must_change_password) {
            setChangePasswordOpen(false);
          }
        }}
        user={session.user}
        forceChange={Boolean(session.user.must_change_password)}
        onSuccess={refreshMe}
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
    </>
  );
}
