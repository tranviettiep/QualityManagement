import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Clock,
  Factory,
  FileEdit,
  PlusCircle,
  Send,
  UserCheck,
  X,
} from 'lucide-react';
import { apiFetch, REPORTER_STORAGE_PREFIX } from '../api';
import {
  AuthSession,
  ProductItem,
  ResolvedShift,
  ShiftItem,
  WorkshopUnitItem,
} from '../types';
import { BM0402CastingWorkspace } from './BM0402CastingWorkspace';
import { BM0403ReportWorkspace } from './BM0403ReportWorkspace';

export interface EditingReportTarget {
  formCode: 'BM.KTCN.04.03' | 'BM.KTCN.04.02';
  reportId: number;
  workshopCode: string;
}

interface Props {
  session: AuthSession;
  editingTarget?: EditingReportTarget | null;
  onClearEditingTarget?: () => void;
  onOpenReportBook?: () => void;
}

export const WorkshopPortalPage: React.FC<Props> = ({
  session,
  editingTarget,
  onClearEditingTarget,
  onOpenReportBook,
}) => {
  const [workshops, setWorkshops] = useState<WorkshopUnitItem[]>([]);
  const [selectedWorkshopCode, setSelectedWorkshopCode] = useState<string>(
    editingTarget?.workshopCode ||
      session.user.workshop_unit?.code ||
      'PX_HOAN_THIEN',
  );
  const [reporterName, setReporterName] = useState<string>('');
  const [shiftInfo, setShiftInfo] = useState<ResolvedShift | null>(null);
  const [allShifts, setAllShifts] = useState<ShiftItem[]>([]);
  const [activeProducts, setActiveProducts] = useState<ProductItem[]>([]);

  const [showProposeForm, setShowProposeForm] = useState(false);
  const [propName, setPropName] = useState('');
  const [propSteel, setPropSteel] = useState('');
  const [propNote, setPropNote] = useState('');
  const [proposeSuccess, setProposeSuccess] = useState<string | null>(null);

  // Cổng gắn trực tiếp badge biểu mẫu & cụm nút Lưu / Xuất Zalo lên tiêu đề trên cùng duy nhất
  const [headerBadgeEl, setHeaderBadgeEl] = useState<HTMLDivElement | null>(null);
  const [headerActionsEl, setHeaderActionsEl] = useState<HTMLDivElement | null>(null);

  const loadWorkshopsAndProducts = async () => {
    const [wsList, prodList] = await Promise.all([
      apiFetch<WorkshopUnitItem[]>('/api/catalog/workshops'),
      apiFetch<ProductItem[]>('/api/products/workshop-active'),
    ]);
    const activeReportWorkshops = wsList.filter((w) => w.has_daily_report);
    setWorkshops(activeReportWorkshops);
    setActiveProducts(prodList);

    if (session.user.workshop_unit?.code) {
      setSelectedWorkshopCode(session.user.workshop_unit.code);
    } else if (editingTarget?.workshopCode) {
      setSelectedWorkshopCode(editingTarget.workshopCode);
    } else if (
      activeReportWorkshops.length > 0 &&
      !activeReportWorkshops.some((w) => w.code === selectedWorkshopCode)
    ) {
      setSelectedWorkshopCode(activeReportWorkshops[0].code);
    }
  };

  useEffect(() => {
    loadWorkshopsAndProducts().catch(console.error);
  }, [session.user.id]);

  useEffect(() => {
    if (editingTarget?.workshopCode && !session.user.workshop_unit?.code) {
      setSelectedWorkshopCode(editingTarget.workshopCode);
    }
  }, [editingTarget?.reportId, editingTarget?.workshopCode]);

  useEffect(() => {
    if (!selectedWorkshopCode) return;
    setReporterName(
      localStorage.getItem(`${REPORTER_STORAGE_PREFIX}${selectedWorkshopCode}`) || '',
    );
    apiFetch<ResolvedShift>(
      `/api/catalog/shifts/resolve?workshop_code=${encodeURIComponent(selectedWorkshopCode)}`,
    )
      .then(setShiftInfo)
      .catch(console.error);
  }, [selectedWorkshopCode]);

  useEffect(() => {
    apiFetch<ShiftItem[]>('/api/catalog/shifts').then(setAllShifts).catch(console.error);
  }, []);

  // Người dùng tự chọn Ngày + Ca (mặc định vẫn tự xác định theo giờ hiện tại)
  const changeShiftContext = (reportDate: string, shiftCode: string) => {
    if (!selectedWorkshopCode || !reportDate || !shiftCode) return;
    const qs = new URLSearchParams({
      workshop_code: selectedWorkshopCode,
      report_date: reportDate,
      shift_code: shiftCode,
    });
    apiFetch<ResolvedShift>(`/api/catalog/shifts/resolve?${qs.toString()}`)
      .then(setShiftInfo)
      .catch(console.error);
  };

  const handleReporterChange = (val: string) => {
    setReporterName(val);
    if (selectedWorkshopCode) {
      localStorage.setItem(`${REPORTER_STORAGE_PREFIX}${selectedWorkshopCode}`, val);
    }
  };

  const handleProposeNewProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setProposeSuccess(null);
    const created = await apiFetch<ProductItem>('/api/products/propose', {
      method: 'POST',
      body: JSON.stringify({
        name: propName,
        steel_grade: propSteel || 'Chờ NCCN xác nhận',
        notes: propNote || null,
      }),
    });
    setPropName('');
    setPropSteel('');
    setPropNote('');
    setShowProposeForm(false);
    setProposeSuccess(
      `Đã gửi đề xuất "${created.name}" (${created.code}) tới bộ phận Dữ liệu NCCN phê duyệt.`,
    );
  };

  const selectedWs = workshops.find((w) => w.code === selectedWorkshopCode);
  const isFixedWorkshopAccount = Boolean(session.user.workshop_unit);

  // Ca của phân xưởng đang chọn; nếu xưởng chưa khai báo ca riêng thì dùng ca chung
  const wsShifts = allShifts.filter((s) => s.is_active && s.workshop_unit_id === selectedWs?.id);
  const shiftOptions = wsShifts.length
    ? wsShifts
    : allShifts.filter((s) => s.is_active && s.workshop_unit_id === null);

  const activeFormCode =
    editingTarget?.formCode || selectedWs?.default_form_code || 'BM.KTCN.04.03';

  return (
    <div className="space-y-5">
      {/* Banner thông báo khi mở chỉnh sửa một phiếu cụ thể từ Sổ báo cáo chất lượng */}
      {editingTarget && (
        <div className="bg-[#EEF2FF] border border-[#C7D2FE] rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[#312E81]">
          <div className="flex items-center gap-2 font-medium">
            <FileEdit className="w-4 h-4 text-[#4F46E5] shrink-0" />
            <span>
              Đang mở chỉnh sửa Phiếu báo cáo <strong>#{editingTarget.reportId}</strong> (
              <code>{editingTarget.formCode}</code>) từ Sổ báo cáo chất lượng.
            </span>
          </div>
          <div className="flex items-center gap-2">
            {onOpenReportBook && (
              <button
                type="button"
                onClick={onOpenReportBook}
                className="h-8 px-3 rounded-lg bg-white border border-[#D0D5DD] hover:bg-[#F9FAFB] font-medium text-[#344054] flex items-center gap-1.5 transition"
              >
                <BookOpen className="w-3.5 h-3.5 text-[#667085]" />
                Quay lại Sổ báo cáo
              </button>
            )}
            {onClearEditingTarget && (
              <button
                type="button"
                onClick={onClearEditingTarget}
                className="h-8 px-3 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white font-semibold transition"
              >
                + Soạn theo Ca hiện tại
              </button>
            )}
          </div>
        </div>
      )}

      {/* HÀNG 1: TIÊU ĐỀ TRANG & CỤM NÚT THAO TÁC CHUẨN XBUDDY */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-[22px] leading-7 font-bold tracking-[-0.015em] text-[#101828]">
              Báo cáo Ca sản xuất
            </h1>
            <div ref={setHeaderBadgeEl} className="flex flex-wrap items-center gap-2" />
          </div>
          <p className="text-[13px] text-[#667085] mt-1">
            Ghi nhận sản lượng đánh giá, tình trạng lỗi phát sinh và ảnh hiện trường theo ca trực phân xưởng.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onOpenReportBook && (
            <button
              type="button"
              onClick={onOpenReportBook}
              className="h-9 flex items-center gap-1.5 bg-white border border-[#D0D5DD] hover:bg-[#F9FAFB] text-[#344054] px-3.5 rounded-lg text-[13px] font-medium transition"
            >
              <BookOpen className="w-3.5 h-3.5 text-[#667085]" />
              <span>Mở Sổ báo cáo</span>
            </button>
          )}

          <div ref={setHeaderActionsEl} className="flex flex-wrap items-center gap-2" />
        </div>
      </div>

      {/* HÀNG 2: KHUNG THÔNG TIN CA TRỰC & NGƯỜI LẬP ĐỒNG NHẤT VỚI CÁC BIỂU MẪU KHÁC */}
      <div className="bg-white border border-[#EAECF0] rounded-xl p-4 shadow-[0_1px_2px_rgba(16,24,40,0.03)]">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 items-end">
          <div className="lg:col-span-3">
            <label className="block text-[12px] font-semibold text-[#344054] mb-1">
              Phân xưởng
            </label>
            {isFixedWorkshopAccount ? (
              <div className="h-9 px-3 rounded-lg border border-[#EAECF0] bg-[#F9FAFB] flex items-center gap-2 text-[13px] font-semibold text-[#101828]">
                <Factory className="w-3.5 h-3.5 text-[#667085] shrink-0" />
                <span className="truncate">{session.user.workshop_unit?.name}</span>
              </div>
            ) : (
              <select
                aria-label="Chọn phân xưởng"
                value={selectedWorkshopCode}
                onChange={(e) => {
                  onClearEditingTarget?.();
                  setSelectedWorkshopCode(e.target.value);
                }}
                className="h-9 w-full bg-white border border-[#D0D5DD] rounded-lg px-3 text-[13px] font-medium text-[#101828] focus:outline-none focus:border-[#4F46E5]"
              >
                {workshops.map((ws) => (
                  <option key={ws.id} value={ws.code}>
                    {ws.name} ({ws.default_form_code})
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="lg:col-span-4">
            <label className="block text-[12px] font-semibold text-[#344054] mb-1">
              Ca sản xuất
            </label>
            {shiftInfo ? (
              <div className="flex gap-2">
                <input
                  type="date"
                  aria-label="Ngày báo cáo"
                  value={shiftInfo.report_date}
                  onChange={(e) => {
                    onClearEditingTarget?.();
                    changeShiftContext(e.target.value, shiftInfo.shift_code);
                  }}
                  className="h-9 w-[150px] shrink-0 bg-white border border-[#D0D5DD] rounded-lg px-2.5 text-[13px] text-[#101828] focus:outline-none focus:border-[#4F46E5]"
                />
                <select
                  aria-label="Chọn ca sản xuất"
                  title={shiftInfo.display_label}
                  value={shiftInfo.shift_code}
                  onChange={(e) => {
                    onClearEditingTarget?.();
                    changeShiftContext(shiftInfo.report_date, e.target.value);
                  }}
                  className="h-9 min-w-0 flex-1 bg-white border border-[#D0D5DD] rounded-lg px-2.5 text-[13px] text-[#101828] focus:outline-none focus:border-[#4F46E5]"
                >
                  {!shiftOptions.some((s) => s.code === shiftInfo.shift_code) && (
                    <option value={shiftInfo.shift_code}>{shiftInfo.shift_name}</option>
                  )}
                  {shiftOptions.map((s) => (
                    <option key={s.id} value={s.code}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="h-9 px-3 rounded-lg border border-[#EAECF0] bg-[#F9FAFB] flex items-center gap-2 text-[13px] text-[#344054]">
                <Clock className="w-3.5 h-3.5 text-[#667085] shrink-0" />
                <span className="truncate">Đang xác định ca trực...</span>
              </div>
            )}
          </div>

          <div className={session.permissions['products.propose_new'] ? 'lg:col-span-3' : 'lg:col-span-5'}>
            <label className="block text-[12px] font-semibold text-[#344054] mb-1">
              Người lập báo cáo *
            </label>
            <div className="relative flex items-center">
              <UserCheck className="w-3.5 h-3.5 text-[#98A2B3] absolute left-3 pointer-events-none" />
              <input
                type="text"
                placeholder="Nhập họ tên người lập..."
                value={reporterName}
                onChange={(e) => handleReporterChange(e.target.value)}
                className="h-9 w-full bg-white border border-[#D0D5DD] rounded-lg pl-8 pr-3 text-[13px] text-[#101828] focus:outline-none focus:border-[#4F46E5]"
              />
            </div>
          </div>

          {session.permissions['products.propose_new'] && (
            <div className="lg:col-span-2 flex lg:justify-end">
              <button
                type="button"
                onClick={() => setShowProposeForm((v) => !v)}
                className={`h-9 w-full lg:w-auto flex items-center justify-center gap-1.5 border px-3.5 rounded-lg text-[13px] font-medium transition ${
                  showProposeForm
                    ? 'bg-[#EEF2FF] border-[#C7D2FE] text-[#4338CA]'
                    : 'bg-white border-[#D0D5DD] hover:bg-[#F9FAFB] text-[#344054]'
                }`}
              >
                <PlusCircle className="w-3.5 h-3.5 text-[#4F46E5] shrink-0" />
                <span>Đề xuất SP mới</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {proposeSuccess && (
        <div className="flex items-center justify-between gap-2 text-xs text-[#027A48] bg-[#ECFDF3] border border-[#ABEFC6] px-4 py-2.5 rounded-xl">
          <span className="flex items-center gap-2 font-medium">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-[#12B76A]" />
            {proposeSuccess}
          </span>
          <button
            type="button"
            onClick={() => setProposeSuccess(null)}
            className="underline font-semibold"
          >
            Đóng
          </button>
        </div>
      )}

      {showProposeForm && (
        <form
          onSubmit={handleProposeNewProduct}
          className="bg-white border border-[#EAECF0] rounded-xl p-4 shadow-[0_1px_2px_rgba(16,24,40,0.03)] grid grid-cols-1 md:grid-cols-12 gap-3 items-end text-xs"
        >
          <div className="md:col-span-4">
            <label className="block text-[12px] font-semibold text-[#344054] mb-1">
              Tên sản phẩm mới *
            </label>
            <input
              required
              value={propName}
              onChange={(e) => setPropName(e.target.value)}
              placeholder="VD: Ishizue 500-1200"
              className="h-9 w-full bg-white border border-[#D0D5DD] rounded-lg px-3 text-[13px] text-[#101828] focus:outline-none focus:border-[#4F46E5]"
            />
          </div>
          <div className="md:col-span-3">
            <label className="block text-[12px] font-semibold text-[#344054] mb-1">
              Mác thép (nếu rõ)
            </label>
            <input
              value={propSteel}
              onChange={(e) => setPropSteel(e.target.value)}
              placeholder="VD: SCW480"
              className="h-9 w-full bg-white border border-[#D0D5DD] rounded-lg px-3 text-[13px] text-[#101828] focus:outline-none focus:border-[#4F46E5]"
            />
          </div>
          <div className="md:col-span-3">
            <label className="block text-[12px] font-semibold text-[#344054] mb-1">
              Ghi chú gửi NCCN
            </label>
            <input
              value={propNote}
              onChange={(e) => setPropNote(e.target.value)}
              placeholder="Khách hàng / số lượng lô đầu..."
              className="h-9 w-full bg-white border border-[#D0D5DD] rounded-lg px-3 text-[13px] text-[#101828] focus:outline-none focus:border-[#4F46E5]"
            />
          </div>
          <div className="md:col-span-2 flex items-center gap-2">
            <button
              type="submit"
              className="h-9 flex-1 bg-[#4F46E5] hover:bg-[#4338CA] text-white font-semibold px-3.5 rounded-lg flex items-center justify-center gap-1.5 shadow-2xs transition"
            >
              <Send className="w-3.5 h-3.5" />
              Gửi đề xuất
            </button>
            <button
              type="button"
              onClick={() => setShowProposeForm(false)}
              className="h-9 w-9 inline-flex items-center justify-center text-[#667085] hover:text-[#101828] bg-white border border-[#D0D5DD] hover:bg-[#F9FAFB] rounded-lg"
              title="Đóng"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </form>
      )}

      {/* Biểu mẫu nhập liệu riêng biệt theo đúng Phân xưởng */}
      {activeFormCode === 'BM.KTCN.04.02' ? (
        <BM0402CastingWorkspace
          session={session}
          selectedWorkshop={selectedWs ?? null}
          shiftInfo={shiftInfo}
          shiftOptions={shiftOptions}
          onShiftContextChange={changeShiftContext}
          reporterName={reporterName}
          onReporterNameChange={handleReporterChange}
          activeProducts={activeProducts}
          targetReportId={
            editingTarget?.formCode === 'BM.KTCN.04.02' ? editingTarget.reportId : null
          }
          onClearTargetReport={onClearEditingTarget}
          headerBadgeEl={headerBadgeEl}
          headerActionsEl={headerActionsEl}
        />
      ) : (
        <BM0403ReportWorkspace
          session={session}
          selectedWorkshop={selectedWs ?? null}
          shiftInfo={shiftInfo}
          shiftOptions={shiftOptions}
          onShiftContextChange={changeShiftContext}
          reporterName={reporterName}
          onReporterNameChange={handleReporterChange}
          activeProducts={activeProducts}
          targetReportId={
            editingTarget?.formCode === 'BM.KTCN.04.03' ? editingTarget.reportId : null
          }
          onClearTargetReport={onClearEditingTarget}
          headerBadgeEl={headerBadgeEl}
          headerActionsEl={headerActionsEl}
        />
      )}
    </div>
  );
};
