import React, { useEffect, useState } from 'react';
import { History, Lock, RotateCcw, UserPlus } from 'lucide-react';
import { apiFetch } from '../api';
import {
  AuditLogItem,
  RbacMatrixPayload,
  UserOut,
  WorkshopUnitItem,
} from '../types';

export const RbacSettingsPage: React.FC<{ onPermissionsChanged: () => void }> = ({
  onPermissionsChanged,
}) => {
  const [data, setData] = useState<RbacMatrixPayload | null>(null);
  const [users, setUsers] = useState<UserOut[]>([]);
  const [workshops, setWorkshops] = useState<WorkshopUnitItem[]>([]);
  const [logs, setLogs] = useState<AuditLogItem[]>([]);

  const [newEmail, setNewEmail] = useState('');
  const [newName, setNewName] = useState('');
  const [newRole, setNewRole] = useState('PHAN_XUONG');
  const [newWsId, setNewWsId] = useState<string>('');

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
      alert((err as Error).message);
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
      alert((err as Error).message);
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/rbac/users', {
        method: 'POST',
        body: JSON.stringify({
          email: newEmail,
          full_name: newName,
          role_code: newRole,
          workshop_unit_id: newWsId ? Number(newWsId) : null,
          is_active: true,
        }),
      });
      setNewEmail('');
      setNewName('');
      await loadRbacAll();
    } catch (err) {
      alert((err as Error).message);
    }
  };

  if (!data) {
    return <div className="text-sm text-slate-500">Đang tải ma trận phân quyền...</div>;
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[22px] leading-7 font-bold tracking-[-0.015em] text-[#101828]">
            Ma trận Phân quyền Hệ thống
          </h1>
          <p className="text-[13px] text-[#667085] mt-1">
            Bật/tắt quyền có hiệu lực tức thì và tự động ghi nhận vào nhật ký kiểm toán.
          </p>
        </div>
        <button
          onClick={handleResetDefaults}
          className="h-9 flex items-center gap-1.5 text-[13px] bg-white border border-[#D0D5DD] hover:bg-[#F9FAFB] text-[#344054] font-medium px-3.5 rounded-lg transition"
        >
          <RotateCcw className="w-3.5 h-3.5 text-[#667085]" />
          Khôi phục mặc định
        </button>
      </div>

      <div className="bg-white rounded-xl border border-[#EAECF0] shadow-[0_1px_2px_rgba(16,24,40,0.03)] p-5 space-y-4">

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

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-4">
          <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
            <UserPlus className="w-4 h-4 text-blue-600" />
            Quản lý Tài khoản (Email Google / Nội bộ)
          </h3>

          <form onSubmit={handleCreateUser} className="grid grid-cols-2 gap-2 text-xs">
            <input
              required
              type="email"
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
              placeholder="Email (VD: duc2@vico.vn)"
              className="border border-slate-300 rounded px-2.5 py-1.5"
            />
            <input
              required
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Tên hiển thị"
              className="border border-slate-300 rounded px-2.5 py-1.5"
            />
            <select
              value={newRole}
              onChange={(e) => setNewRole(e.target.value)}
              className="border border-slate-300 rounded px-2.5 py-1.5 bg-white"
            >
              {data.roles.map((r) => (
                <option key={r.code} value={r.code}>
                  {r.code} — {r.name}
                </option>
              ))}
            </select>
            <select
              value={newWsId}
              onChange={(e) => setNewWsId(e.target.value)}
              className="border border-slate-300 rounded px-2.5 py-1.5 bg-white"
            >
              <option value="">-- Không gắn cố định xưởng --</option>
              {workshops.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
            <button
              type="submit"
              className="col-span-2 bg-slate-900 hover:bg-slate-800 text-white font-semibold py-1.5 rounded"
            >
              + Cấp quyền Tài khoản
            </button>
          </form>

          <div className="overflow-x-auto max-h-64 overflow-y-auto border border-slate-200 rounded-lg">
            <table className="w-full text-xs border-collapse text-left">
              <thead>
                <tr className="bg-slate-100/90 text-slate-700 border-b border-slate-200 sticky top-0">
                  <th className="py-2 px-3 font-semibold whitespace-nowrap">Họ tên</th>
                  <th className="py-2 px-3 font-semibold whitespace-nowrap">Email</th>
                  <th className="py-2 px-3 font-semibold whitespace-nowrap">Vai trò</th>
                  <th className="py-2 px-3 font-semibold whitespace-nowrap">Phân xưởng</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {users.map((u) => (
                  <tr key={u.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-2 px-3 font-semibold text-slate-900 whitespace-nowrap">
                      {u.full_name}
                    </td>
                    <td className="py-2 px-3 font-mono text-slate-500 whitespace-nowrap">
                      {u.email}
                    </td>
                    <td className="py-2 px-3 whitespace-nowrap">
                      <span className="px-2 py-0.5 rounded bg-slate-100 font-semibold text-slate-800">
                        {u.role_code}
                      </span>
                    </td>
                    <td className="py-2 px-3 text-emerald-700 font-medium whitespace-nowrap">
                      {u.workshop_unit?.name || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-3">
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
                          className="py-2 px-3 font-mono text-[11px] text-slate-600 max-w-[200px] truncate whitespace-nowrap"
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
    </div>
  );
};
