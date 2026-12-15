import React, { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  Eye,
  EyeOff,
  HardDrive,
  History,
  KeyRound,
  Lock,
  LockOpen,
  RotateCcw,
  Shield,
  Sparkles,
  UserPlus,
  X,
} from 'lucide-react';
import { apiFetch } from '../api';
import {
  AuditLogItem,
  AuthConfig,
  RbacMatrixPayload,
  UserOut,
  WorkshopUnitItem,
} from '../types';
import { useEscapeKey } from '../hooks/useEscapeKey';
import {
  DriveAdminStatus,
  SystemIntegrationsPanel,
} from './SystemIntegrationsPanel';
import { ConfirmReasonModal } from './ui/ConfirmReasonModal';
import { useToast } from './ui/ToastProvider';
import { copyTextToClipboard } from '../utils/clipboard';

type AdminSettingsTab = 'rbac' | 'integrations';

function generateSecureTempPassword(length = 10): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '@#$!';
  const all = upper + lower + digits + symbols;
  const pick = (chars: string) =>
    chars[Math.floor(Math.random() * chars.length)];
  const chars = [pick(upper), pick(lower), pick(digits), pick(symbols)];
  while (chars.length < length) {
    chars.push(pick(all));
  }
  for (let i = chars.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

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

const auditLogUrl = (logins: boolean) => `/api/rbac/audit-logs?limit=25&logins=${logins}`;

export const RbacSettingsPage: React.FC<{
  onPermissionsChanged: () => void;
  currentUserId?: number;
}> = ({ onPermissionsChanged, currentUserId }) => {
  const { toast } = useToast();
  const isMobile = useIsMobile();
  const [activeSubTab, setActiveSubTab] = useState<AdminSettingsTab>('rbac');
  const [driveConnected, setDriveConnected] = useState<boolean | null>(null);
  const [authConfig, setAuthConfig] = useState<AuthConfig | null>(null);
  const [data, setData] = useState<RbacMatrixPayload | null>(null);
  const [users, setUsers] = useState<UserOut[]>([]);
  const [workshops, setWorkshops] = useState<WorkshopUnitItem[]>([]);
  const [logs, setLogs] = useState<AuditLogItem[]>([]);
  const [showLoginLogs, setShowLoginLogs] = useState(false);

  const [newEmail, setNewEmail] = useState('');
  const [newName, setNewName] = useState('');
  const [newRole, setNewRole] = useState('PHAN_XUONG');
  const [newWsId, setNewWsId] = useState<string>('');
  const [newPassword, setNewPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [newMustChangePw, setNewMustChangePw] = useState(true);
  const [copiedNewPw, setCopiedNewPw] = useState(false);

  const [accountFeedback, setAccountFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  // Edit User modal state
  const [editingUser, setEditingUser] = useState<UserOut | null>(null);
  const [editEmail, setEditEmail] = useState('');
  const [editName, setEditName] = useState('');
  const [editRole, setEditRole] = useState('PHAN_XUONG');
  const [editWsId, setEditWsId] = useState<string>('');
  const [editActive, setEditActive] = useState(true);
  const [savingEdit, setSavingEdit] = useState(false);

  // Reset Password modal state
  const [resetTarget, setResetTarget] = useState<UserOut | null>(null);
  const [resetPassword, setResetPassword] = useState('');
  const [showResetPw, setShowResetPw] = useState(false);
  const [resetMustChange, setResetMustChange] = useState(true);
  const [copiedResetPw, setCopiedResetPw] = useState(false);
  const [savingReset, setSavingReset] = useState(false);

  // Confirm modals for destructive / high-impact actions
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [resettingDefaults, setResettingDefaults] = useState(false);
  const [pendingToggleUser, setPendingToggleUser] = useState<UserOut | null>(null);
  useEscapeKey(editingUser !== null && !savingEdit, () => setEditingUser(null));
  useEscapeKey(resetTarget !== null && !savingReset, () => setResetTarget(null));
  const [togglingUserStatus, setTogglingUserStatus] = useState(false);

  const toggleLoginLogs = async (next: boolean) => {
    setShowLoginLogs(next);
    try {
      setLogs(await apiFetch<AuditLogItem[]>(auditLogUrl(next)));
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const loadRbacAll = async () => {
    const [m, u, w, l] = await Promise.all([
      apiFetch<RbacMatrixPayload>('/api/rbac/matrix'),
      apiFetch<UserOut[]>('/api/rbac/users'),
      apiFetch<WorkshopUnitItem[]>('/api/catalog/workshops'),
      apiFetch<AuditLogItem[]>(auditLogUrl(showLoginLogs)),
    ]);
    setData(m);
    setUsers(u);
    setWorkshops(w);
    setLogs(l);
  };

  useEffect(() => {
    loadRbacAll().catch(console.error);
    apiFetch<AuthConfig>('/api/auth/config')
      .then(setAuthConfig)
      .catch(() => setAuthConfig(null));
    apiFetch<DriveAdminStatus>('/api/drive/admin/status?check_live=true')
      .then((res) => setDriveConnected(res.connected))
      .catch(() => setDriveConnected(null));
  }, []);

  const handleToggleCell = async (
    roleCode: string,
    permKey: string,
    currentVal: boolean,
  ) => {
    try {
      const updated = await apiFetch<RbacMatrixPayload>('/api/rbac/matrix', {
        method: 'PUT',
        body: JSON.stringify({
          updates: [
            {
              role_code: roleCode,
              permission_key: permKey,
              is_allowed: !currentVal,
            },
          ],
        }),
      });
      setData(updated);
      const freshLogs = await apiFetch<AuditLogItem[]>(auditLogUrl(showLoginLogs));
      setLogs(freshLogs);
      onPermissionsChanged();
      toast.success(
        !currentVal
          ? `Đã bật quyền ${permKey} cho vai trò ${roleCode}.`
          : `Đã tắt quyền ${permKey} cho vai trò ${roleCode}.`,
      );
    } catch (err) {
      const msg = (err as Error).message;
      setAccountFeedback({ type: 'err', text: msg });
      toast.error(msg);
    }
  };

  const handleResetDefaults = async (_reason: string) => {
    setResettingDefaults(true);
    try {
      const updated = await apiFetch<RbacMatrixPayload>('/api/rbac/reset-defaults', {
        method: 'POST',
      });
      setData(updated);
      await loadRbacAll();
      onPermissionsChanged();
      setConfirmResetOpen(false);
      toast.success('Đã khôi phục ma trận phân quyền về cấu hình mặc định.');
    } catch (err) {
      const msg = (err as Error).message;
      setAccountFeedback({ type: 'err', text: msg });
      toast.error(msg);
    } finally {
      setResettingDefaults(false);
    }
  };

  const handleCopyText = async (
    value: string,
    setCopied: React.Dispatch<React.SetStateAction<boolean>>,
  ) => {
    if (!value) return;
    const ok = await copyTextToClipboard(value);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setAccountFeedback(null);
    try {
      const created = await apiFetch<UserOut>('/api/rbac/users', {
        method: 'POST',
        body: JSON.stringify({
          email: newEmail,
          full_name: newName,
          role_code: newRole,
          workshop_unit_id: newWsId ? Number(newWsId) : null,
          is_active: true,
          password: newPassword || null,
          must_change_password: newPassword ? newMustChangePw : false,
        }),
      });
      setNewEmail('');
      setNewName('');
      setNewPassword('');
      setShowNewPassword(false);
      setNewMustChangePw(true);
      await loadRbacAll();
      const msg = `Đã tạo tài khoản ${created.email} (${
        created.has_password ? 'có mật khẩu nội bộ' : 'chỉ Google SSO'
      }).`;
      setAccountFeedback({ type: 'ok', text: msg });
      toast.success(msg);
    } catch (err) {
      const msg = (err as Error).message;
      setAccountFeedback({ type: 'err', text: msg });
      toast.error(msg);
    }
  };

  const openEditUserModal = (u: UserOut) => {
    setAccountFeedback(null);
    setEditingUser(u);
    setEditEmail(u.email);
    setEditName(u.full_name);
    setEditRole(u.role_code);
    setEditWsId(u.workshop_unit_id ? String(u.workshop_unit_id) : '');
    setEditActive(u.is_active);
  };

  const handleSaveEditUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;
    setSavingEdit(true);
    setAccountFeedback(null);
    try {
      const updated = await apiFetch<UserOut>(`/api/rbac/users/${editingUser.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          email: editEmail,
          full_name: editName,
          role_code: editRole,
          workshop_unit_id: editWsId ? Number(editWsId) : null,
          is_active: editActive,
        }),
      });
      setEditingUser(null);
      await loadRbacAll();
      if (updated.id === currentUserId) {
        onPermissionsChanged();
      }
      const msg = `Đã cập nhật thông tin tài khoản ${updated.email}.`;
      setAccountFeedback({ type: 'ok', text: msg });
      toast.success(msg);
    } catch (err) {
      const msg = (err as Error).message;
      setAccountFeedback({ type: 'err', text: msg });
      toast.error(msg);
    } finally {
      setSavingEdit(false);
    }
  };

  const handleToggleUserStatus = async (u: UserOut, _reason: string) => {
    setAccountFeedback(null);
    setTogglingUserStatus(true);
    try {
      const updated = await apiFetch<UserOut>(`/api/rbac/users/${u.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ is_active: !u.is_active }),
      });
      await loadRbacAll();
      setPendingToggleUser(null);
      const msg = updated.is_active
        ? `Đã mở khóa tài khoản ${updated.email}.`
        : `Đã khóa tài khoản ${updated.email}.`;
      setAccountFeedback({ type: 'ok', text: msg });
      toast.success(msg);
    } catch (err) {
      const msg = (err as Error).message;
      setAccountFeedback({ type: 'err', text: msg });
      toast.error(msg);
    } finally {
      setTogglingUserStatus(false);
    }
  };

  const openResetPasswordModal = (u: UserOut) => {
    setAccountFeedback(null);
    setResetTarget(u);
    setResetPassword('');
    setShowResetPw(true);
    setResetMustChange(true);
    setCopiedResetPw(false);
  };

  const handleConfirmResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    setSavingReset(true);
    setAccountFeedback(null);
    try {
      const updated = await apiFetch<UserOut>(
        `/api/rbac/users/${resetTarget.id}/reset-password`,
        {
          method: 'POST',
          body: JSON.stringify({
            new_password: resetPassword,
            must_change_password: resetMustChange,
          }),
        },
      );
      setResetTarget(null);
      setResetPassword('');
      await loadRbacAll();
      if (updated.id === currentUserId) {
        onPermissionsChanged();
      }
      const msg = `Đã cấp / đặt lại mật khẩu cho ${updated.email}${
        updated.must_change_password ? ' (bắt buộc đổi khi đăng nhập)' : ''
      }.`;
      setAccountFeedback({ type: 'ok', text: msg });
      toast.success(msg);
    } catch (err) {
      const msg = (err as Error).message;
      setAccountFeedback({ type: 'err', text: msg });
      toast.error(msg);
    } finally {
      setSavingReset(false);
    }
  };

  if (!data) {
    return <div className="text-sm text-slate-500">Đang tải ma trận phân quyền...</div>;
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[22px] leading-7 font-bold tracking-[-0.015em] text-[#101828]">
          Quản trị Hệ thống
        </h1>
        {activeSubTab === 'rbac' && (
          <button
            type="button"
            onClick={() => setConfirmResetOpen(true)}
            className="vico-btn-secondary min-h-[44px] md:min-h-0 md:h-9 flex items-center gap-1.5 text-[13px] font-medium px-3.5 rounded-lg"
          >
            <RotateCcw className="w-3.5 h-3.5 text-[#667085]" />
            Khôi phục mặc định
          </button>
        )}
      </div>

      {/* Thanh Underline Tabs chuẩn XBuddy */}
      <div className="flex flex-wrap items-center gap-5 border-b border-[#EAECF0] text-[13px]">
        <button
          type="button"
          onClick={() => setActiveSubTab('rbac')}
          className={`pb-2.5 border-b-2 font-semibold inline-flex items-center gap-1.5 transition ${
            activeSubTab === 'rbac'
              ? 'border-[#4F46E5] text-[#4F46E5]'
              : 'border-transparent text-[#667085] hover:text-[#101828]'
          }`}
        >
          <Shield className="w-3.5 h-3.5" />
          <span>Phân quyền &amp; Tài khoản</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveSubTab('integrations')}
          className={`pb-2.5 border-b-2 font-semibold inline-flex items-center gap-1.5 transition ${
            activeSubTab === 'integrations'
              ? 'border-[#4F46E5] text-[#4F46E5]'
              : 'border-transparent text-[#667085] hover:text-[#101828]'
          }`}
        >
          <HardDrive className="w-3.5 h-3.5" />
          <span>Tích hợp Hệ thống (Drive, AI &amp; MiniPC LFC)</span>
          {driveConnected === false && (
            <span
              aria-label="Token Google Drive cần kiểm tra"
              className="w-2 h-2 rounded-full bg-[#F04438]"
            />
          )}
          {driveConnected === true && (
            <span
              aria-label="Google Drive đang kết nối"
              className="w-2 h-2 rounded-full bg-[#12B76A]"
            />
          )}
        </button>
      </div>

      {activeSubTab === 'integrations' ? (
        <SystemIntegrationsPanel
          onDriveConnectedChange={setDriveConnected}
          onConfigChanged={() => {
            apiFetch<AuditLogItem[]>(auditLogUrl(showLoginLogs))
              .then(setLogs)
              .catch(console.error);
          }}
        />
      ) : (
        <>
          <div className="bg-white rounded-xl border border-[#EAECF0] shadow-[0_1px_2px_rgba(16,24,40,0.03)] p-3.5 sm:p-5 space-y-3 sm:space-y-4">
            {isMobile ? (
              <div className="space-y-3" data-testid="rbac-mobile-cards">
                {data.permissions.map((perm) => (
                  <div
                    key={perm.key}
                    className="rounded-xl border border-slate-200 bg-slate-50/40 p-3 space-y-2.5"
                  >
                    <div className="space-y-1">
                      <span className="inline-block px-2 py-0.5 rounded-md bg-[#EEF2FF] text-[#4338CA] text-[11px] font-semibold whitespace-normal break-words">
                        {perm.module}
                      </span>
                      <div
                        className="text-xs font-semibold text-slate-900 whitespace-normal break-words leading-snug"
                        title={perm.key}
                      >
                        {perm.label}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-1.5">
                      {data.roles.map((role) => {
                        const allowed = Boolean(data.matrix[role.code]?.[perm.key]);
                        const lockedAdminSelf =
                          role.code === 'ADMIN' && perm.key === 'system_settings.manage_rbac';
                        return (
                          <button
                            key={role.code}
                            type="button"
                            disabled={lockedAdminSelf}
                            title={`${role.name} (${role.code})`}
                            onClick={() => handleToggleCell(role.code, perm.key, allowed)}
                            className={`min-h-[44px] w-full rounded-lg border px-3 py-2 flex items-center justify-between gap-2 text-left transition ${
                              allowed
                                ? 'bg-emerald-50/80 border-emerald-200 text-emerald-900 hover:bg-emerald-100'
                                : 'bg-white border-rose-200 text-rose-800 hover:bg-rose-50'
                            } ${lockedAdminSelf ? 'opacity-70 cursor-not-allowed' : ''}`}
                          >
                            <span className="min-w-0 flex-1 text-xs font-semibold whitespace-normal break-words leading-snug">
                              {role.name}{' '}
                              <span className="text-[10.5px] font-mono opacity-75">({role.code})</span>
                            </span>
                            <span
                              className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold shrink-0 ${
                                allowed
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : 'bg-rose-100 text-rose-700'
                              }`}
                            >
                              {lockedAdminSelf && <Lock className="w-3 h-3" />}
                              {allowed ? 'Bật' : 'Ẩn/Khóa'}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[11.5px] border-collapse">
                  <thead>
                    <tr className="bg-slate-100/90 text-slate-700 border-b border-slate-200">
                      <th className="py-2 px-2 text-left font-semibold whitespace-nowrap">Phân hệ</th>
                      <th className="py-2 px-2.5 text-left font-semibold min-w-[160px] xl:min-w-[200px]">
                        Chức năng / Quyền hạn
                      </th>
                      {data.roles.map((r) => (
                        <th
                          key={r.code}
                          className="py-2 px-1.5 text-center font-semibold whitespace-normal break-words leading-tight max-w-[92px]"
                          title={r.name}
                        >
                          {r.code}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.permissions.map((perm) => (
                      <tr key={perm.key} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-2 px-2 font-medium text-slate-600 whitespace-normal break-words leading-snug min-w-[85px]">
                          {perm.module}
                        </td>
                        <td
                          className="py-2 px-2.5 font-medium text-slate-900 whitespace-normal break-words leading-snug min-w-[160px] xl:min-w-[200px]"
                          title={perm.key}
                        >
                          {perm.label}
                        </td>
                        {data.roles.map((role) => {
                          const allowed = Boolean(data.matrix[role.code]?.[perm.key]);
                          const lockedAdminSelf =
                            role.code === 'ADMIN' && perm.key === 'system_settings.manage_rbac';
                          return (
                            <td key={role.code} className="py-2 px-1.5 text-center whitespace-nowrap">
                              <button
                                disabled={lockedAdminSelf}
                                onClick={() => handleToggleCell(role.code, perm.key, allowed)}
                                className={`vico-hit inline-flex items-center justify-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap transition ${
                                  allowed
                                    ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200'
                                    : 'bg-rose-50 text-rose-700 hover:bg-rose-100'
                                } ${lockedAdminSelf ? 'opacity-70 cursor-not-allowed' : ''}`}
                              >
                                {lockedAdminSelf && <Lock className="w-3 h-3" />}
                                {allowed ? 'Bật' : 'Ẩn/Khóa'}
                              </button>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
      </div>

      <div className="space-y-5">
        <div className="bg-white rounded-xl border border-[#EAECF0] shadow-[0_1px_2px_rgba(16,24,40,0.03)] p-3.5 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
                <UserPlus className="w-4 h-4 text-[#4F46E5]" />
                Quản lý Tài khoản (Mật khẩu nội bộ &amp; Google SSO)
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Mọi tài khoản đều dùng chung Ma trận phân quyền RBAC ở trên; có thể đăng nhập bằng Email + Mật khẩu hoặc Google SSO nếu email khớp.
              </p>
            </div>
            <div className="text-[11px] flex items-center gap-2">
              {authConfig?.google_sso_enabled ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 font-semibold">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Google SSO: Đang bật
                </span>
              ) : (
                <span
                  title="Thêm GOOGLE_CLIENT_ID vào tệp .env để hiển thị nút Đăng nhập bằng Google"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-100 border border-slate-200 text-slate-600 font-medium"
                >
                  Google SSO: Chưa cấu hình GOOGLE_CLIENT_ID
                </span>
              )}
            </div>
          </div>

          {accountFeedback && (
            <div
              role="status"
              className={`text-xs rounded-lg px-3.5 py-2.5 border flex items-center justify-between gap-2 ${
                accountFeedback.type === 'ok'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-[#FEF3F2] border-[#FECDCA] text-[#B42318]'
              }`}
            >
              <span className="font-medium">{accountFeedback.text}</span>
              <button
                type="button"
                onClick={() => setAccountFeedback(null)}
                aria-label="Đóng thông báo"
                className="min-w-[44px] md:min-w-0 opacity-70 hover:opacity-100"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <form
            onSubmit={handleCreateUser}
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 text-xs bg-slate-50/70 border border-slate-200 rounded-xl p-3.5"
          >
            <div className="lg:col-span-2">
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Email tài khoản *
              </label>
              <input
                required
                type="email"
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                placeholder="VD: duc2@vico.vn hoặc gmail"
                className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
              />
            </div>
            <div className="lg:col-span-2">
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Tên hiển thị *
              </label>
              <input
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="VD: Tài khoản PX Đúc 2"
                className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Vai trò *
              </label>
              <select
                value={newRole}
                onChange={(e) => setNewRole(e.target.value)}
                className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
              >
                {data.roles.map((r) => (
                  <option key={r.code} value={r.code}>
                    {r.code} — {r.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Phân xưởng
              </label>
              <select
                value={newWsId}
                required={newRole === 'PHAN_XUONG'}
                onChange={(e) => setNewWsId(e.target.value)}
                className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
              >
                <option value="">
                  {newRole === 'PHAN_XUONG' ? '-- Chọn phân xưởng (bắt buộc) --' : '-- Không gắn cố định --'}
                </option>
                {workshops.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2 lg:col-span-3">
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Mật khẩu ban đầu (tối thiểu 6 ký tự — để trống nếu chỉ dùng Google SSO)
              </label>
              <div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5">
                <div className="relative flex-1 min-w-[180px]">
                  <input
                    type={showNewPassword ? 'text' : 'password'}
                    minLength={newPassword ? 6 : undefined}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Nhập mật khẩu hoặc bấm Sinh MK"
                    className="w-full border border-slate-300 rounded-lg pl-2.5 pr-11 md:pr-8 py-2 md:py-1.5 bg-white"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword((v) => !v)}
                    aria-label={showNewPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                    className="absolute right-0.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 p-1 inline-flex items-center justify-center"
                  >
                    {showNewPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setNewPassword(generateSecureTempPassword(10));
                    setShowNewPassword(true);
                  }}
                  className="min-h-[44px] md:min-h-0 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 font-semibold inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <Sparkles className="w-3.5 h-3.5 text-[#4F46E5]" />
                  Sinh MK
                </button>
                {newPassword && (
                  <button
                    type="button"
                    onClick={() => handleCopyText(newPassword, setCopiedNewPw)}
                    title="Sao chép mật khẩu"
                    className="min-h-[44px] md:min-h-0 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 font-semibold inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    {copiedNewPw ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    {copiedNewPw ? 'Đã chép' : 'Chép'}
                  </button>
                )}
              </div>
            </div>

            <div className="sm:col-span-2 lg:col-span-2 flex items-end pb-1">
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={newMustChangePw}
                  disabled={!newPassword}
                  onChange={(e) => setNewMustChangePw(e.target.checked)}
                  className="rounded border-slate-300 text-[#4F46E5]"
                />
                <span>Bắt buộc đổi mật khẩu ở lần đăng nhập đầu tiên</span>
              </label>
            </div>

            <div className="flex items-end">
              <button
                type="submit"
                className="w-full min-h-[44px] md:min-h-0 bg-[#4F46E5] hover:bg-[#4338CA] text-white font-semibold py-2 px-3 rounded-lg transition whitespace-nowrap"
              >
                + Cấp quyền Tài khoản
              </button>
            </div>
          </form>

          {isMobile ? (
            <div className="space-y-3">
              {users.map((u) => {
                const isSelf = currentUserId === u.id;
                return (
                  <div
                    key={u.id}
                    className={`rounded-xl border border-slate-200 p-3.5 bg-white space-y-2.5 text-xs ${
                      !u.is_active ? 'bg-slate-50/70 opacity-80' : ''
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5 font-semibold text-slate-900 whitespace-normal break-words leading-snug">
                          <span>{u.full_name}</span>
                          {isSelf && (
                            <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-[#4F46E5] text-[10px] font-semibold">
                              Bạn
                            </span>
                          )}
                        </div>
                        <div className="font-mono text-[11px] text-slate-600 whitespace-normal break-all leading-snug">
                          {u.email}
                        </div>
                      </div>
                      {u.is_active ? (
                        <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-semibold text-[11px] shrink-0">
                          Hoạt động
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 font-semibold text-[11px] shrink-0">
                          Đã khóa
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className="px-2 py-0.5 rounded bg-slate-100 font-semibold text-slate-800">
                        {u.role_code}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 font-medium whitespace-normal break-words leading-snug">
                        {u.workshop_unit?.name || 'Không gắn phân xưởng'}
                      </span>
                      {u.has_password ? (
                        <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 font-semibold">
                          Có mật khẩu
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 font-medium">
                          Chỉ Google SSO
                        </span>
                      )}
                      {u.must_change_password && (
                        <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 font-semibold">
                          Chờ đổi MK
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                      <button
                        type="button"
                        onClick={() => openEditUserModal(u)}
                        className="min-h-[44px] flex-1 px-2.5 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 font-semibold inline-flex items-center justify-center gap-1"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        Sửa
                      </button>
                      <button
                        type="button"
                        onClick={() => openResetPasswordModal(u)}
                        className="min-h-[44px] flex-1 px-2.5 py-2 rounded-lg border border-indigo-200 bg-indigo-50/70 hover:bg-indigo-100 text-indigo-700 font-semibold inline-flex items-center justify-center gap-1"
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                        {u.has_password ? 'Đặt lại MK' : 'Cấp MK'}
                      </button>
                      <button
                        type="button"
                        disabled={isSelf && u.is_active}
                        title={
                          isSelf && u.is_active
                            ? 'Không thể tự khóa tài khoản đang đăng nhập'
                            : undefined
                        }
                        onClick={() => setPendingToggleUser(u)}
                        className={`min-h-[44px] flex-1 px-2.5 py-2 rounded-lg border font-semibold inline-flex items-center justify-center gap-1 disabled:opacity-45 disabled:cursor-not-allowed ${
                          u.is_active
                            ? 'border-rose-200 bg-rose-50/70 hover:bg-rose-100 text-rose-700'
                            : 'border-emerald-200 bg-emerald-50/70 hover:bg-emerald-100 text-emerald-700'
                        }`}
                      >
                        {u.is_active ? (
                          <>
                            <Lock className="w-3.5 h-3.5" />
                            Khóa
                          </>
                        ) : (
                          <>
                            <LockOpen className="w-3.5 h-3.5" />
                            Mở khóa
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="overflow-x-auto max-h-96 overflow-y-auto border border-slate-200 rounded-lg">
              <table className="w-full text-xs border-collapse text-left">
                <thead>
                  <tr className="bg-slate-100/90 text-slate-700 border-b border-slate-200 sticky top-0 z-10">
                    <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Họ tên</th>
                    <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Email</th>
                    <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Vai trò</th>
                    <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Phân xưởng</th>
                    <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Xác thực</th>
                    <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Trạng thái</th>
                    <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">
                      Thao tác
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {users.map((u) => {
                    const isSelf = currentUserId === u.id;
                    return (
                      <tr
                        key={u.id}
                        className={`hover:bg-slate-50/80 transition-colors ${
                          !u.is_active ? 'bg-slate-50/60 opacity-75' : ''
                        }`}
                      >
                        <td className="py-2.5 px-3 font-semibold text-slate-900 whitespace-normal break-words leading-snug">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span>{u.full_name}</span>
                            {isSelf && (
                              <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-[#4F46E5] text-[10px] font-semibold">
                                Bạn
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 font-mono text-slate-600 whitespace-normal break-all leading-snug">
                          {u.email}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span className="px-2 py-0.5 rounded bg-slate-100 font-semibold text-slate-800">
                            {u.role_code}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-emerald-700 font-medium whitespace-normal break-words leading-snug">
                          {u.workshop_unit?.name || '—'}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            {u.has_password ? (
                              <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 font-semibold text-[11px]">
                                Có mật khẩu
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 font-medium text-[11px]">
                                Chỉ Google SSO
                              </span>
                            )}
                            {u.must_change_password && (
                              <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 font-semibold text-[11px]">
                                Chờ đổi MK
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          {u.is_active ? (
                            <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-semibold text-[11px]">
                              Hoạt động
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 font-semibold text-[11px]">
                              Đã khóa
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditUserModal(u)}
                              className="px-2 py-1 rounded-md border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 font-medium inline-flex items-center gap-1"
                            >
                              <Edit3 className="w-3 h-3" />
                              Sửa
                            </button>
                            <button
                              type="button"
                              onClick={() => openResetPasswordModal(u)}
                              className="px-2 py-1 rounded-md border border-indigo-200 bg-indigo-50/70 hover:bg-indigo-100 text-indigo-700 font-medium inline-flex items-center gap-1"
                            >
                              <KeyRound className="w-3 h-3" />
                              {u.has_password ? 'Đặt lại MK' : 'Cấp MK'}
                            </button>
                            <button
                              type="button"
                              disabled={isSelf && u.is_active}
                              title={
                                isSelf && u.is_active
                                  ? 'Không thể tự khóa tài khoản đang đăng nhập'
                                  : undefined
                              }
                              onClick={() => setPendingToggleUser(u)}
                              className={`px-2 py-1 rounded-md border font-medium inline-flex items-center gap-1 disabled:opacity-45 disabled:cursor-not-allowed ${
                                u.is_active
                                  ? 'border-rose-200 bg-rose-50/70 hover:bg-rose-100 text-rose-700'
                                  : 'border-emerald-200 bg-emerald-50/70 hover:bg-emerald-100 text-emerald-700'
                              }`}
                            >
                              {u.is_active ? (
                                <>
                                  <Lock className="w-3 h-3" />
                                  Khóa
                                </>
                              ) : (
                                <>
                                  <LockOpen className="w-3 h-3" />
                                  Mở khóa
                                </>
                              )}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="bg-white rounded-xl border border-[#EAECF0] shadow-[0_1px_2px_rgba(16,24,40,0.03)] p-3.5 sm:p-5 space-y-3">
          <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
            <History className="w-4 h-4 text-orange-600" />
            Nhật ký Kiểm toán (Audit Log)
          </h3>
          <div className="flex flex-wrap gap-2">
            {[
              { value: false, label: 'Thay đổi dữ liệu' },
              { value: true, label: 'Đăng nhập' },
            ].map((opt) => (
              <button
                key={opt.label}
                type="button"
                aria-pressed={showLoginLogs === opt.value}
                onClick={() => void toggleLoginLogs(opt.value)}
                className={`min-h-[44px] sm:min-h-0 px-3 py-1.5 rounded-lg border text-xs font-semibold ${
                  showLoginLogs === opt.value
                    ? 'border-[#4F46E5] bg-[#EEF2FF] text-[#4338CA]'
                    : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          {isMobile ? (
            <div className="space-y-2.5 max-h-96 overflow-y-auto">
              {logs.length === 0 ? (
                <div className="py-6 text-center text-xs text-slate-400 border border-slate-200 rounded-lg">
                  Chưa có bản ghi Audit Log.
                </div>
              ) : (
                logs.map((log) => {
                  const diffStr = log.after_json ? JSON.stringify(log.after_json) : '';
                  return (
                    <div
                      key={log.id}
                      className="rounded-lg border border-slate-200 p-3 bg-slate-50/60 space-y-1 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <span className="font-semibold text-slate-800 whitespace-normal break-words leading-snug">
                          {log.action}
                        </span>
                        <span className="font-mono text-[10.5px] text-slate-500">
                          {new Date(log.created_at).toLocaleString('vi-VN')}
                        </span>
                      </div>
                      <div className="font-mono text-[11px] text-slate-700 whitespace-normal break-words leading-snug">
                        {log.entity_type} · {log.entity_id} — {log.actor_email}
                      </div>
                      {diffStr && (
                        <div className="font-mono text-[11px] text-slate-600 bg-white border border-slate-200 rounded px-2 py-1 whitespace-normal break-all leading-snug">
                          {diffStr}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          ) : (
            <div className="overflow-x-auto max-h-80 overflow-y-auto border border-slate-200 rounded-lg">
              <table className="w-full text-xs border-collapse text-left">
                <thead>
                  <tr className="bg-slate-100/90 text-slate-700 border-b border-slate-200 sticky top-0">
                    <th className="py-2 px-3 font-semibold whitespace-nowrap">Thời gian</th>
                    <th className="py-2 px-3 font-semibold whitespace-nowrap">Hành động</th>
                    <th className="py-2 px-3 font-semibold whitespace-nowrap">Đối tượng</th>
                    <th className="py-2 px-3 font-semibold whitespace-nowrap">Người thực hiện</th>
                    <th className="py-2 px-3 font-semibold whitespace-nowrap">Chi tiết thay đổi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {logs.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-slate-400">
                        Chưa có bản ghi Audit Log.
                      </td>
                    </tr>
                  ) : (
                    logs.map((log) => {
                      const diffStr = log.after_json ? JSON.stringify(log.after_json) : '';
                      return (
                        <tr key={log.id} className="hover:bg-slate-50/80 transition-colors">
                          <td className="py-2 px-3 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                            {new Date(log.created_at).toLocaleString('vi-VN')}
                          </td>
                          <td className="py-2 px-3 font-semibold text-slate-800 whitespace-normal break-words leading-snug">
                            {log.action}
                          </td>
                          <td className="py-2 px-3 font-mono text-slate-700 whitespace-normal break-words leading-snug">
                            {log.entity_type} · {log.entity_id}
                          </td>
                          <td className="py-2 px-3 font-mono text-slate-600 whitespace-normal break-all leading-snug">
                            {log.actor_email}
                          </td>
                          <td
                            className="py-2 px-3 font-mono text-[11px] text-slate-600 max-w-[340px] whitespace-normal break-all leading-snug"
                            title={diffStr || undefined}
                          >
                            {diffStr || '—'}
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
      </div>

      {/* Modal Sửa thông tin tài khoản */}
      {editingUser && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-xs p-3 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white rounded-xl border border-[#EAECF0] shadow-xl w-full max-w-md max-h-[92dvh] flex flex-col overflow-hidden">
            <div className="flex items-start justify-between gap-2 px-4 sm:px-5 py-3.5 border-b border-[#EAECF0] shrink-0">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2 min-w-0 flex-1 pt-0.5">
                <Edit3 className="w-4 h-4 text-[#4F46E5] shrink-0" />
                <span>Chỉnh sửa Tài khoản</span>
              </h3>
              <button
                type="button"
                onClick={() => setEditingUser(null)}
                title="Đóng"
                aria-label="Đóng chỉnh sửa tài khoản"
                className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 sm:w-8 sm:h-8 inline-flex items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-100 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveEditUser} className="p-4 sm:p-5 space-y-3 text-xs overflow-y-auto">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Email</label>
                <input
                  required
                  type="email"
                  value={editEmail}
                  onChange={(e) => setEditEmail(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Họ tên hiển thị</label>
                <input
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Vai trò</label>
                <select
                  value={editRole}
                  disabled={editingUser.id === currentUserId}
                  onChange={(e) => setEditRole(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 bg-white disabled:bg-slate-100"
                >
                  {data.roles.map((r) => (
                    <option key={r.code} value={r.code}>
                      {r.code} — {r.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Phân xưởng</label>
                <select
                  value={editWsId}
                  required={editRole === 'PHAN_XUONG'}
                  onChange={(e) => setEditWsId(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 bg-white"
                >
                  <option value="">
                    {editRole === 'PHAN_XUONG' ? '-- Chọn phân xưởng (bắt buộc) --' : '-- Không gắn cố định --'}
                  </option>
                  {workshops.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </select>
              </div>
              <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={editActive}
                  disabled={editingUser.id === currentUserId}
                  onChange={(e) => setEditActive(e.target.checked)}
                  className="rounded border-slate-300 text-[#4F46E5]"
                />
                <span>Tài khoản đang hoạt động (bỏ chọn để khóa)</span>
              </label>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingUser(null)}
                  className="min-h-[44px] md:min-h-0 px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-700"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="min-h-[44px] md:min-h-0 px-4 py-2 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] disabled:opacity-60 text-white font-semibold"
                >
                  {savingEdit ? 'Đang lưu...' : 'Lưu thay đổi'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Cấp / Đặt lại Mật khẩu */}
      {resetTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-xs p-3 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white rounded-xl border border-[#EAECF0] shadow-xl w-full max-w-md max-h-[92dvh] flex flex-col overflow-hidden">
            <div className="flex items-start justify-between gap-2 px-4 sm:px-5 py-3.5 border-b border-[#EAECF0] shrink-0">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2 min-w-0 flex-1 pt-0.5">
                <KeyRound className="w-4 h-4 text-[#4F46E5] shrink-0" />
                <span>{resetTarget.has_password ? 'Đặt lại Mật khẩu' : 'Cấp Mật khẩu nội bộ'}</span>
              </h3>
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                title="Đóng"
                aria-label="Đóng hộp thoại mật khẩu"
                className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 sm:w-8 sm:h-8 inline-flex items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-100 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleConfirmResetPassword} className="p-4 sm:p-5 space-y-3.5 text-xs overflow-y-auto">
              <div className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                <div className="font-semibold text-slate-900 whitespace-normal break-words leading-snug">
                  {resetTarget.full_name}
                </div>
                <div className="font-mono text-[11px] text-slate-500 mt-0.5 whitespace-normal break-all leading-snug">
                  {resetTarget.email}
                </div>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Mật khẩu mới (tối thiểu 6 ký tự)
                </label>
                <div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5">
                  <div className="relative flex-1 min-w-[180px]">
                    <input
                      required
                      minLength={6}
                      type={showResetPw ? 'text' : 'password'}
                      value={resetPassword}
                      onChange={(e) => setResetPassword(e.target.value)}
                      placeholder="Nhập mật khẩu mới hoặc bấm Sinh MK"
                      className="w-full border border-slate-300 rounded-lg pl-3 pr-11 md:pr-8 py-2"
                    />
                    <button
                      type="button"
                      onClick={() => setShowResetPw((v) => !v)}
                      aria-label={showResetPw ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                      className="absolute right-0.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 p-1 inline-flex items-center justify-center"
                    >
                      {showResetPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setResetPassword(generateSecureTempPassword(10));
                      setShowResetPw(true);
                    }}
                    className="min-h-[44px] md:min-h-0 px-2.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 font-semibold inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-[#4F46E5]" />
                    Sinh MK
                  </button>
                  {resetPassword && (
                    <button
                      type="button"
                      onClick={() => handleCopyText(resetPassword, setCopiedResetPw)}
                      className="min-h-[44px] md:min-h-0 px-2.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 font-semibold inline-flex items-center gap-1 whitespace-nowrap"
                    >
                      {copiedResetPw ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      {copiedResetPw ? 'Đã chép' : 'Chép'}
                    </button>
                  )}
                </div>
              </div>
              <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={resetMustChange}
                  onChange={(e) => setResetMustChange(e.target.checked)}
                  className="rounded border-slate-300 text-[#4F46E5]"
                />
                <span>Yêu cầu người dùng đổi mật khẩu ở lần đăng nhập tới</span>
              </label>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setResetTarget(null)}
                  className="min-h-[44px] md:min-h-0 px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-700"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={savingReset}
                  className="min-h-[44px] md:min-h-0 px-4 py-2 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] disabled:opacity-60 text-white font-semibold"
                >
                  {savingReset ? 'Đang lưu...' : 'Lưu mật khẩu mới'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
        </>
      )}

      <ConfirmReasonModal
        open={confirmResetOpen}
        variant="destructive"
        reasonRequired={true}
        minReasonLength={5}
        loading={resettingDefaults}
        title="Khôi phục ma trận phân quyền mặc định"
        description="Toàn bộ tùy chỉnh phân quyền RBAC hiện tại sẽ được đặt lại về cấu hình mặc định ban đầu của hệ thống. Vui lòng nhập lý do thực hiện."
        reasonLabel="Lý do khôi phục mặc định"
        reasonPlaceholder="VD: Đặt lại phân quyền chuẩn sau đợt kiểm tra nội bộ..."
        confirmLabel="Khôi phục mặc định"
        onCancel={() => {
          if (!resettingDefaults) setConfirmResetOpen(false);
        }}
        onConfirm={handleResetDefaults}
      />

      <ConfirmReasonModal
        open={pendingToggleUser !== null}
        variant={pendingToggleUser?.is_active ? 'destructive' : 'primary'}
        reasonRequired={true}
        minReasonLength={5}
        loading={togglingUserStatus}
        title={
          pendingToggleUser?.is_active
            ? 'Xác nhận khóa tài khoản'
            : 'Xác nhận mở khóa tài khoản'
        }
        description={
          pendingToggleUser ? (
            <>
              {pendingToggleUser.is_active
                ? 'Người dùng sẽ bị ngắt quyền truy cập hệ thống ngay lập tức: '
                : 'Khôi phục quyền đăng nhập hệ thống cho tài khoản: '}
              <strong>
                {pendingToggleUser.full_name} ({pendingToggleUser.email})
              </strong>
              .
            </>
          ) : undefined
        }
        reasonLabel={
          pendingToggleUser?.is_active ? 'Lý do khóa tài khoản' : 'Lý do mở khóa tài khoản'
        }
        reasonPlaceholder={
          pendingToggleUser?.is_active
            ? 'VD: Nhân sự nghỉ việc / tạm ngừng công tác...'
            : 'VD: Nhân sự quay lại làm việc...'
        }
        confirmLabel={pendingToggleUser?.is_active ? 'Khóa tài khoản' : 'Mở khóa tài khoản'}
        onCancel={() => {
          if (!togglingUserStatus) setPendingToggleUser(null);
        }}
        onConfirm={(reason) => {
          if (!pendingToggleUser) return;
          return handleToggleUserStatus(pendingToggleUser, reason);
        }}
      />
    </div>
  );
};
