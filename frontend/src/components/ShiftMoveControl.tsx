import React, { useState } from 'react';
import { CalendarClock } from 'lucide-react';
import { apiFetch } from '../api';
import { ReportShiftResult, ShiftItem } from '../types';
import { useEscapeKey } from '../hooks/useEscapeKey';

interface Props {
  reportId: number;
  reportDate: string;
  shiftCode: string;
  shiftOptions: ShiftItem[];
  onMoved: (res: ReportShiftResult) => void;
  compact?: boolean;
}

/** Nút "Đổi ca": chuyển phiếu đã lưu sang Ngày + Ca khác (dùng chung BM.04.02 / BM.04.03). */
export const ShiftMoveControl: React.FC<Props> = ({
  reportId,
  reportDate,
  shiftCode,
  shiftOptions,
  onMoved,
  compact = false,
}) => {
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(reportDate);
  const [code, setCode] = useState(shiftCode);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEscapeKey(open && !busy, () => setOpen(false));

  const toggle = () => {
    setDate(reportDate);
    setCode(shiftCode);
    setErr(null);
    setOpen((v) => !v);
  };

  const submit = async () => {
    setBusy(true);
    setErr(null);
    try {
      const res = await apiFetch<ReportShiftResult>(`/api/reports/daily/${reportId}/shift`, {
        method: 'PATCH',
        body: JSON.stringify({ report_date: date, shift_code: code }),
      });
      setOpen(false);
      onMoved(res);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={toggle}
        className={
          compact
            ? 'h-8 flex items-center gap-1.5 bg-white border border-[#D0D5DD] hover:bg-[#F9FAFB] text-[#344054] text-xs font-medium px-2.5 rounded-lg transition'
            : 'h-9 flex items-center gap-1.5 bg-white border border-[#D0D5DD] hover:bg-[#F9FAFB] text-[#344054] text-[13px] font-medium px-3.5 rounded-lg transition'
        }
      >
        <CalendarClock className={compact ? 'w-3.5 h-3.5 text-[#667085]' : 'w-4 h-4 text-[#667085]'} />
        <span>Đổi ca</span>
      </button>
      {open && (
        <>
          <div
            className="fixed inset-0 z-30 bg-slate-950/30 sm:hidden"
            onClick={() => setOpen(false)}
            aria-hidden="true"
          />
          <div
            className={`fixed inset-x-4 top-24 sm:absolute sm:inset-auto sm:right-0 ${
              compact ? 'sm:top-10' : 'sm:top-11'
            } z-40 sm:w-[300px] bg-white border border-[#EAECF0] rounded-xl shadow-lg p-3 space-y-2.5 text-xs`}
          >
          <div className="text-[13px] font-semibold text-[#101828]">Chuyển phiếu sang ngày/ca khác</div>
          <div>
            <label className="block text-[11px] font-medium text-[#475467] mb-1">Ngày báo cáo</label>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="h-8 w-full border border-[#D0D5DD] rounded-lg px-2 text-[#101828] focus:outline-none focus:border-[#4F46E5]"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-[#475467] mb-1">Ca sản xuất</label>
            <select
              value={code}
              onChange={(e) => setCode(e.target.value)}
              className="h-8 w-full border border-[#D0D5DD] rounded-lg px-2 bg-white text-[#101828] focus:outline-none focus:border-[#4F46E5]"
            >
              {shiftOptions.map((s) => (
                <option key={s.id} value={s.code}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <div className="text-[11px] text-[#667085]">
            Lưu các thay đổi khác của phiếu trước khi đổi ca.
          </div>
          {err && <div className="text-[#B42318] font-medium">{err}</div>}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="h-8 px-3 rounded-lg border border-[#D0D5DD] bg-white hover:bg-[#F9FAFB] font-medium text-[#344054]"
            >
              Hủy
            </button>
            <button
              type="button"
              disabled={busy || !date || !code || (date === reportDate && code === shiftCode)}
              onClick={submit}
              className="h-8 px-3 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white font-semibold disabled:opacity-50"
            >
              {busy ? 'Đang chuyển...' : 'Chuyển ca'}
            </button>
          </div>
          </div>
        </>
      )}
    </div>
  );
};
