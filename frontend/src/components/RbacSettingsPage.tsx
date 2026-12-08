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
import {
  DriveAdminStatus,
  SystemIntegrationsPanel,
} from './SystemIntegrationsPanel';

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

export const RbacSettingsPage: React.FC<{
  onPermissionsChanged: () => void;
  currentUserId?: number;
}> = ({ onPermissionsChanged, currentUserId }) => {
  const [activeSubTab, setActiveSubTab] = useState<AdminSettingsTab>('rbac');
  const [driveConnected, setDriveConnected] = useState<boolean | null>(null);
  const [authConfig, setAuthConfig] = useState<AuthConfig | null>(null);
  const [data, setData] = useState<RbacMatrixPayload | null>(null);
  const [users, setUsers] = useState<UserOut[]>([]);
  const [workshops, setWorkshops] = useState<WorkshopUnitItem[]>([]);
  const [logs, setLogs] = useState<AuditLogItem[]>([]);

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

  const loadRbacAll = async () => {
    const [m, u, w, l] = await Promise.all([
      apiFetch<RbacMatrixPayload>('/api/rbac/matrix'),
      apiFetch<UserOut[]>('/api/rbac/users'),
      apiFetch<WorkshopUnitItem[]>('/api/catalog/workshops'),
      apiFetch<AuditLogItem[]>('/api/rbac/audit-logs?limit=25'),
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
      const freshLogs = await apiFetch<AuditLogItem[]>('/api/rbac/audit-logs?limit=25');
      setLogs(freshLogs);
      onPermissionsChanged();
    } catch (err) {
      setAccountFeedback({ type: 'err', text: (err as Error).message });
    }
  };

  const handleResetDefaults = async () => {
    try {
      const updated = await apiFetch<RbacMatrixPayload>('/api/rbac/reset-defaults', {
        method: 'POST',
      });
      setData(updated);
      await loadRbacAll();
      onPermissionsChanged();
    } catch (err) {
      setAccountFeedback({ type: 'err', text: (err as Error).message });
    }
  };

  const handleCopyText = async (
    value: string,
    setCopied: React.Dispatch<React.SetStateAction<boolean>>,
  ) => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore clipboard errors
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
      setAccountFeedback({
        type: 'ok',
        text: `Đã tạo tài khoản ${created.email} (${
          created.has_password ? 'có mật khẩu nội bộ' : 'chỉ Google SSO'
        }).`,
      });
    } catch (err) {
      setAccountFeedback({ type: 'err', text: (err as Error).message });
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
      setAccountFeedback({
        type: 'ok',
        text: `Đã cập nhật thông tin tài khoản ${updated.email}.`,
      });
    } catch (err) {
      setAccountFeedback({ type: 'err', text: (err as Error).message });
    } finally {
      setSavingEdit(false);
    }
  };

  const handleToggleUserStatus = async (u: UserOut) => {
    setAccountFeedback(null);
    try {
      const updated = await apiFetch<UserOut>(`/api/rbac/users/${u.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ is_active: !u.is_active }),
      });
      await loadRbacAll();
      setAccountFeedback({
        type: 'ok',
        text: updated.is_active
          ? `Đã mở khóa tài khoản ${updated.email}.`
          : `Đã khóa tài khoản ${updated.email}.`,
      });
    } catch (err) {
      setAccountFeedback({ type: 'err', text: (err as Error).message });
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
      setAccountFeedback({
        type: 'ok',
        text: `Đã cấp / đặt lại mật khẩu cho ${updated.email}${
          updated.must_change_password ? ' (bắt buộc đổi khi đăng nhập)' : ''
        }.`,
      });
    } catch (err) {
      setAccountFeedback({ type: 'err', text: (err as Error).message });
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
            onClick={handleResetDefaults}
            className="h-9 flex items-center gap-1.5 text-[13px] bg-white border border-[#D0D5DD] hover:bg-[#F9FAFB] text-[#344054] font-medium px-3.5 rounded-lg transition"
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
            apiFetch<AuditLogItem[]>('/api/rbac/audit-logs?limit=25')
              .then(setLogs)
              .catch(console.error);
          }}
        />
      ) : (
        <>
          <div className="bg-white rounded-xl border border-[#EAECF0] shadow-[0_1px_2px_rgba(16,24,40,0.03)] p-3.5 sm:p-5 space-y-4">

        <div className="overflow-x-auto">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="bg-slate-100/90 text-slate-700 border-b border-slate-200">
                <th className="py-2.5 px-3.5 text-left font-semibold whitespace-nowrap">Phân hệ</th>
                <th className="py-2.5 px-3.5 text-left font-semibold whitespace-nowrap">
                  Chức năng / Quyền hạn
                </th>
                {data.roles.map((r) => (
                  <th
                    key={r.code}
                    className="py-2.5 px-3 text-center font-semibold whitespace-nowrap"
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
                  <td className="py-2.5 px-3.5 font-medium text-slate-600 whitespace-nowrap">
                    {perm.module}
                  </td>
                  <td
                    className="py-2.5 px-3.5 font-medium text-slate-900 whitespace-nowrap"
                    title={perm.key}
                  >
                    {perm.label}
                  </td>
                  {data.roles.map((role) => {
                    const allowed = Boolean(data.matrix[role.code]?.[perm.key]);
                    const lockedAdminSelf =
                      role.code === 'ADMIN' && perm.key === 'system_settings.manage_rbac';
                    return (
                      <td key={role.code} className="py-2.5 px-3 text-center whitespace-nowrap">
                        <button
                          disabled={lockedAdminSelf}
                          onClick={() => handleToggleCell(role.code, perm.key, allowed)}
                          className={`inline-flex items-center justify-center gap-1 px-2.5 py-0.5 rounded-full font-semibold whitespace-nowrap transition ${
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
                className="opacity-70 hover:opacity-100"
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
                onChange={(e) => setNewWsId(e.target.value)}
                className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
              >
                <option value="">-- Không gắn cố định --</option>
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
              <div className="flex items-center gap-1.5">
                <div className="relative flex-1">
                  <input
                    type={showNewPassword ? 'text' : 'password'}
                    minLength={newPassword ? 6 : undefined}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Nhập mật khẩu hoặc bấm Sinh MK"
                    className="w-full border border-slate-300 rounded-lg pl-2.5 pr-8 py-1.5 bg-white"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword((v) => !v)}
                    aria-label={showNewPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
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
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 font-semibold inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <Sparkles className="w-3.5 h-3.5 text-[#4F46E5]" />
                  Sinh MK
                </button>
                {newPassword && (
                  <button
                    type="button"
                    onClick={() => handleCopyText(newPassword, setCopiedNewPw)}
                    title="Sao chép mật khẩu"
                    className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 font-semibold inline-flex items-center gap-1 whitespace-nowrap"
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
                className="w-full bg-[#4F46E5] hover:bg-[#4338CA] text-white font-semibold py-2 px-3 rounded-lg transition whitespace-nowrap"
              >
                + Cấp quyền Tài khoản
              </button>
            </div>
          </form>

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
                      <td className="py-2.5 px-3 font-semibold text-slate-900 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span>{u.full_name}</span>
                          {isSelf && (
                            <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-[#4F46E5] text-[10px] font-semibold">
                              Bạn
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-slate-600 whitespace-nowrap">
                        {u.email}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span className="px-2 py-0.5 rounded bg-slate-100 font-semibold text-slate-800">
                          {u.role_code}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-emerald-700 font-medium whitespace-nowrap">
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
                            onClick={() => handleToggleUserStatus(u)}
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
        </div>

        <div className="bg-white rounded-xl border border-[#EAECF0] shadow-[0_1px_2px_rgba(16,24,40,0.03)] p-3.5 sm:p-5 space-y-3">
          <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
            <History className="w-4 h-4 text-orange-600" />
            Nhật ký Kiểm toán (Audit Log)
          </h3>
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
                        <td className="py-2 px-3 font-semibold text-slate-800 whitespace-nowrap">
                          {log.action}
                        </td>
                        <td className="py-2 px-3 font-mono text-slate-700 whitespace-nowrap">
                          {log.entity_type} · {log.entity_id}
                        </td>
                        <td className="py-2 px-3 font-mono text-slate-600 whitespace-nowrap">
                          {log.actor_email}
                        </td>
                        <td
                          className="py-2 px-3 font-mono text-[11px] text-slate-600 max-w-[320px] truncate whitespace-nowrap"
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
        </div>
      </div>

      {/* Modal Sửa thông tin tài khoản */}
      {editingUser && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white rounded-xl border border-[#EAECF0] shadow-xl w-full max-w-md overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#EAECF0]">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Edit3 className="w-4 h-4 text-[#4F46E5]" />
                Chỉnh sửa Tài khoản
              </h3>
              <button
                type="button"
                onClick={() => setEditingUser(null)}
                className="w-7 h-7 inline-flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveEditUser} className="p-5 space-y-3 text-xs">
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
                  onChange={(e) => setEditWsId(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 bg-white"
                >
                  <option value="">-- Không gắn cố định --</option>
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
                  className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-700"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="px-4 py-2 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] disabled:opacity-60 text-white font-semibold"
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white rounded-xl border border-[#EAECF0] shadow-xl w-full max-w-md overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#EAECF0]">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-[#4F46E5]" />
                {resetTarget.has_password ? 'Đặt lại Mật khẩu' : 'Cấp Mật khẩu nội bộ'}
              </h3>
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                className="w-7 h-7 inline-flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleConfirmResetPassword} className="p-5 space-y-3.5 text-xs">
              <div className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                <div className="font-semibold text-slate-900">{resetTarget.full_name}</div>
                <div className="font-mono text-[11px] text-slate-500 mt-0.5">
                  {resetTarget.email}
                </div>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Mật khẩu mới (tối thiểu 6 ký tự)
                </label>
                <div className="flex items-center gap-1.5">
                  <div className="relative flex-1">
                    <input
                      required
                      minLength={6}
                      type={showResetPw ? 'text' : 'password'}
                      value={resetPassword}
                      onChange={(e) => setResetPassword(e.target.value)}
                      placeholder="Nhập mật khẩu mới hoặc bấm Sinh MK"
                      className="w-full border border-slate-300 rounded-lg pl-3 pr-8 py-2"
                    />
                    <button
                      type="button"
                      onClick={() => setShowResetPw((v) => !v)}
                      aria-label={showResetPw ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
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
                    className="px-2.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 font-semibold inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-[#4F46E5]" />
                    Sinh MK
                  </button>
                  {resetPassword && (
                    <button
                      type="button"
                      onClick={() => handleCopyText(resetPassword, setCopiedResetPw)}
                      className="px-2.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 font-semibold inline-flex items-center gap-1 whitespace-nowrap"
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
                  className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-700"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={savingReset}
                  className="px-4 py-2 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] disabled:opacity-60 text-white font-semibold"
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
    </div>
  );
};
