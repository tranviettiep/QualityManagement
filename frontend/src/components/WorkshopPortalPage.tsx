import React, { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Clock,
  Eye,
  Factory,
  FileEdit,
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
import { useToast } from './ui/ToastProvider';
import { BM0403ReportWorkspace } from './BM0403ReportWorkspace';
import { fixedReportWorkshop } from '../utils/workshopScope';

export interface EditingReportTarget {
  formCode: 'BM.KTCN.04.03' | 'BM.KTCN.04.02';
  reportId: number;
  workshopCode: string;
  mode?: 'view' | 'edit';
}

interface Props {
  session: AuthSession;
  editingTarget?: EditingReportTarget | null;
  onClearEditingTarget?: () => void;
  onSwitchToEditMode?: () => void;
  onOpenReportBook?: () => void;
  onOpenMobilePouring?: (reportDate: string, shiftCode: string) => void;
  initialContext?: {
    workshopCode?: string;
    reportDate?: string;
    shiftCode?: string;
  } | null;
  onClearInitialContext?: () => void;
}

export const WorkshopPortalPage: React.FC<Props> = ({
  session,
  editingTarget,
  onClearEditingTarget,
  onSwitchToEditMode,
  onOpenReportBook,
  onOpenMobilePouring: _onOpenMobilePouring,
  initialContext,
  onClearInitialContext,
}) => {
  const [workshops, setWorkshops] = useState<WorkshopUnitItem[]>([]);
  // Chỉ tài khoản xưởng có lập báo cáo ngày mới bị khóa cố định vào xưởng mình (KCS thì không)
  const fixedWorkshop = fixedReportWorkshop(session.user);
  const [selectedWorkshopCode, setSelectedWorkshopCode] = useState<string>(
    editingTarget?.workshopCode ||
      fixedWorkshop?.code ||
      initialContext?.workshopCode ||
      'PX_HOAN_THIEN',
  );
  const { toast } = useToast();
  const [reporterName, setReporterName] = useState<string>('');
  const [shiftInfo, setShiftInfo] = useState<ResolvedShift | null>(null);
  const [shiftResolving, setShiftResolving] = useState(false);
  const shiftResolveSeqRef = useRef(0);
  // Người dùng tự đổi ngày/ca lúc đang sửa phiếu chỉ định -> không nạp đè lại ca mặc định
  const skipDefaultShiftRef = useRef(false);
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

  // Chỉ nhận kết quả của lần chọn ngày/ca mới nhất; trong lúc chờ thì khóa lưu phiếu
  const resolveShift = (qs: URLSearchParams, onResolved?: () => void) => {
    const seq = ++shiftResolveSeqRef.current;
    setShiftResolving(true);
    apiFetch<ResolvedShift>(`/api/catalog/shifts/resolve?${qs.toString()}`)
      .then((res) => {
        if (seq !== shiftResolveSeqRef.current) return;
        setShiftInfo(res);
        onResolved?.();
      })
      .catch((err) => {
        if (seq !== shiftResolveSeqRef.current) return;
        toast.error(`Không đổi được ngày/ca: ${(err as Error).message}`);
      })
      .finally(() => {
        if (seq === shiftResolveSeqRef.current) setShiftResolving(false);
      });
  };

  // Hiện tên người lập của phiếu đang mở (null = tên đã ghi nhớ trên máy), không ghi đè tên đã nhớ
  const showReporterName = (name: string | null) => {
    setReporterName(
      name ?? localStorage.getItem(`${REPORTER_STORAGE_PREFIX}${selectedWorkshopCode}`) ?? '',
    );
  };

  const loadWorkshopsAndProducts = async () => {
    const [wsList, prodList] = await Promise.all([
      apiFetch<WorkshopUnitItem[]>('/api/catalog/workshops'),
      apiFetch<ProductItem[]>('/api/products/workshop-active'),
    ]);
    const activeReportWorkshops = wsList.filter((w) => w.has_daily_report);
    setWorkshops(activeReportWorkshops);
    setActiveProducts(prodList);

    if (fixedWorkshop?.code) {
      setSelectedWorkshopCode(fixedWorkshop.code);
    } else if (editingTarget?.workshopCode) {
      setSelectedWorkshopCode(editingTarget.workshopCode);
    } else if (initialContext?.workshopCode) {
      setSelectedWorkshopCode(initialContext.workshopCode);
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
    if (editingTarget?.workshopCode && !fixedWorkshop?.code) {
      setSelectedWorkshopCode(editingTarget.workshopCode);
    }
  }, [editingTarget?.reportId, editingTarget?.workshopCode]);

  useEffect(() => {
    if (!selectedWorkshopCode || editingTarget) return;
    showReporterName(null);
    if (skipDefaultShiftRef.current) {
      skipDefaultShiftRef.current = false;
      return;
    }
    const qs = new URLSearchParams({ workshop_code: selectedWorkshopCode });
    const useInitialCtx =
      Boolean(initialContext?.reportDate && initialContext?.shiftCode) &&
      (!initialContext?.workshopCode ||
        initialContext.workshopCode === selectedWorkshopCode);
    if (useInitialCtx && initialContext?.reportDate && initialContext?.shiftCode) {
      qs.set('report_date', initialContext.reportDate);
      qs.set('shift_code', initialContext.shiftCode);
    }
    resolveShift(qs, () => {
      if (useInitialCtx) {
        onClearInitialContext?.();
      }
    });
  }, [selectedWorkshopCode, Boolean(editingTarget)]);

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
    resolveShift(qs);
  };

  const handleUserShiftChange = (reportDate: string, shiftCode: string) => {
    if (!reportDate || !shiftCode) return;
    if (editingTarget && onClearEditingTarget) {
      skipDefaultShiftRef.current = true;
      onClearEditingTarget();
    }
    changeShiftContext(reportDate, shiftCode);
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
  const isFixedWorkshopAccount = Boolean(fixedWorkshop);

  // Ca của phân xưởng đang chọn; nếu xưởng chưa khai báo ca riêng thì dùng ca chung
  const wsShifts = allShifts.filter((s) => s.is_active && s.workshop_unit_id === selectedWs?.id);
  const shiftOptions = wsShifts.length
    ? wsShifts
    : allShifts.filter((s) => s.is_active && s.workshop_unit_id === null);

  const activeFormCode =
    editingTarget?.formCode || selectedWs?.default_form_code || 'BM.KTCN.04.03';
  const isViewOnly = editingTarget?.mode === 'view';

  return (
    <div className="space-y-4">
      {/* Banner thông báo khi mở xem/chỉnh sửa một phiếu cụ thể từ Sổ báo cáo chất lượng */}
      {editingTarget && (
        <div className="bg-[#EEF2FF] border border-[#C7D2FE] rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[#312E81]">
          <div className="flex items-center gap-2 font-medium">
            {isViewOnly ? (
              <Eye className="w-4 h-4 text-[#4F46E5] shrink-0" />
            ) : (
              <FileEdit className="w-4 h-4 text-[#4F46E5] shrink-0" />
            )}
            <span>
              {isViewOnly ? (
                <>
                  Đang xem Phiếu báo cáo <strong>#{editingTarget.reportId}</strong> (chế độ chỉ đọc) từ Sổ báo cáo chất lượng.
                </>
              ) : (
                <>
                  Đang mở chỉnh sửa Phiếu báo cáo <strong>#{editingTarget.reportId}</strong> (
                  <code>{editingTarget.formCode}</code>) từ Sổ báo cáo chất lượng.
                </>
              )}
            </span>
          </div>
          <div className="flex items-center gap-2">
            {onOpenReportBook && (
              <button
                type="button"
                onClick={onOpenReportBook}
                className="min-h-[44px] sm:min-h-0 sm:h-8 px-3 rounded-lg bg-white border border-[#D0D5DD] hover:bg-[#F9FAFB] font-medium text-[#344054] flex items-center gap-1.5 transition"
              >
                <BookOpen className="w-3.5 h-3.5 text-[#667085]" />
                Quay lại Sổ báo cáo
              </button>
            )}
            {onClearEditingTarget && (
              <button
                type="button"
                onClick={onClearEditingTarget}
                className="min-h-[44px] sm:min-h-0 sm:h-8 px-3 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white font-semibold transition"
              >
                + Soạn theo Ca hiện tại
              </button>
            )}
          </div>
        </div>
      )}

      {/* HÀNG 1: TIÊU ĐỀ TRANG & CỤM NÚT THAO TÁC CHUẨN XBUDDY */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <h1 className="text-[20px] sm:text-[22px] leading-7 font-bold tracking-[-0.015em] text-[#101828] whitespace-normal break-words">
            Báo cáo Ca sản xuất
          </h1>
          {fixedWorkshop?.name && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[12px] font-semibold bg-[#F2F4F7] text-[#344054] border border-[#EAECF0] whitespace-normal break-words">
              <Factory className="w-3.5 h-3.5 text-[#667085] shrink-0" />
              {fixedWorkshop.name}
            </span>
          )}
          <div ref={setHeaderBadgeEl} className="flex flex-wrap items-center gap-2" />
        </div>

        <div className="w-full sm:w-auto flex flex-wrap items-center gap-2">
          {onOpenReportBook && (
            <button
              type="button"
              onClick={onOpenReportBook}
              className="min-h-[44px] sm:min-h-0 sm:h-9 flex items-center gap-1.5 bg-white border border-[#D0D5DD] hover:bg-[#F9FAFB] text-[#344054] px-3 rounded-lg text-[13px] font-medium transition"
            >
              <BookOpen className="w-3.5 h-3.5 text-[#667085]" />
              <span>Sổ báo cáo</span>
            </button>
          )}

          <div ref={setHeaderActionsEl} className="flex flex-wrap items-center gap-2" />
        </div>
      </div>

      {/* HÀNG 2: KHUNG THÔNG TIN CA TRỰC & NGƯỜI LẬP ĐỒNG NHẤT VỚI CÁC BIỂU MẪU KHÁC */}
      <div className="bg-white border border-[#EAECF0] rounded-xl p-3.5 shadow-[0_1px_2px_rgba(16,24,40,0.03)]">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 items-end">
          {!isFixedWorkshopAccount && (
            <div className="lg:col-span-4">
              <label className="block text-[12px] font-semibold text-[#344054] mb-1">
                Phân xưởng
              </label>
              <select
                aria-label="Chọn phân xưởng"
                disabled={isViewOnly}
                value={selectedWorkshopCode}
                onChange={(e) => {
                  onClearEditingTarget?.();
                  setSelectedWorkshopCode(e.target.value);
                }}
                className="min-h-[44px] sm:min-h-0 sm:h-9 w-full bg-white border border-[#D0D5DD] rounded-lg px-3 text-[13px] font-medium text-[#101828] focus:outline-none focus:border-[#4F46E5] disabled:bg-[#F9FAFB] disabled:text-[#475467] disabled:cursor-default"
              >
                {workshops.map((ws) => (
                  <option key={ws.id} value={ws.code}>
                    {ws.name} ({ws.default_form_code})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className={isFixedWorkshopAccount ? 'lg:col-span-6' : 'lg:col-span-4'}>
            <label className="block text-[12px] font-semibold text-[#344054] mb-1">
              Ca sản xuất
            </label>
            {shiftInfo ? (
              <div className="flex flex-wrap min-[420px]:flex-nowrap gap-2">
                <input
                  type="date"
                  aria-label="Ngày báo cáo"
                  disabled={isViewOnly}
                  value={shiftInfo.report_date}
                  onChange={(e) => {
                    handleUserShiftChange(e.target.value, shiftInfo.shift_code);
                  }}
                  className="min-h-[44px] sm:min-h-0 sm:h-9 w-full min-[420px]:w-[148px] sm:w-[150px] shrink-0 bg-white border border-[#D0D5DD] rounded-lg px-2.5 text-[13px] text-[#101828] focus:outline-none focus:border-[#4F46E5] disabled:bg-[#F9FAFB] disabled:text-[#475467] disabled:cursor-default"
                />
                <select
                  aria-label="Chọn ca sản xuất"
                  title={shiftInfo.display_label}
                  disabled={isViewOnly}
                  value={shiftInfo.shift_code}
                  onChange={(e) => {
                    handleUserShiftChange(shiftInfo.report_date, e.target.value);
                  }}
                  className="min-h-[44px] sm:min-h-0 sm:h-9 w-full min-[420px]:w-auto min-[420px]:flex-1 min-w-0 bg-white border border-[#D0D5DD] rounded-lg px-2.5 text-[13px] text-[#101828] focus:outline-none focus:border-[#4F46E5] disabled:bg-[#F9FAFB] disabled:text-[#475467] disabled:cursor-default"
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
              <div className="min-h-[44px] sm:min-h-0 sm:h-9 px-3 py-2 sm:py-0 rounded-lg border border-[#EAECF0] bg-[#F9FAFB] flex items-center gap-2 text-[13px] text-[#344054]">
                <Clock className="w-3.5 h-3.5 text-[#667085] shrink-0" />
                <span className="whitespace-normal break-words leading-snug">Đang xác định ca trực...</span>
              </div>
            )}
          </div>

          <div className={isFixedWorkshopAccount ? 'lg:col-span-6' : 'lg:col-span-4'}>
            <label className="block text-[12px] font-semibold text-[#344054] mb-1">
              Người lập báo cáo *
            </label>
            <div className="relative flex items-center">
              <UserCheck className="w-3.5 h-3.5 text-[#98A2B3] absolute left-3 pointer-events-none" />
              <input
                type="text"
                disabled={isViewOnly}
                placeholder="Nhập họ tên người lập..."
                value={reporterName}
                onChange={(e) => handleReporterChange(e.target.value)}
                className="min-h-[44px] sm:min-h-0 sm:h-9 w-full bg-white border border-[#D0D5DD] rounded-lg pl-8 pr-3 text-[13px] text-[#101828] focus:outline-none focus:border-[#4F46E5] disabled:bg-[#F9FAFB] disabled:text-[#475467] disabled:cursor-default"
              />
            </div>
          </div>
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
            className="vico-hit underline font-semibold"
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
              className="min-h-[44px] sm:min-h-0 sm:h-9 w-full bg-white border border-[#D0D5DD] rounded-lg px-3 text-[13px] text-[#101828] focus:outline-none focus:border-[#4F46E5]"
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
              className="min-h-[44px] sm:min-h-0 sm:h-9 w-full bg-white border border-[#D0D5DD] rounded-lg px-3 text-[13px] text-[#101828] focus:outline-none focus:border-[#4F46E5]"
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
              className="min-h-[44px] sm:min-h-0 sm:h-9 w-full bg-white border border-[#D0D5DD] rounded-lg px-3 text-[13px] text-[#101828] focus:outline-none focus:border-[#4F46E5]"
            />
          </div>
          <div className="md:col-span-2 flex items-center gap-2">
            <button
              type="submit"
              className="min-h-[44px] sm:min-h-0 sm:h-9 flex-1 bg-[#4F46E5] hover:bg-[#4338CA] text-white font-semibold px-3.5 rounded-lg flex items-center justify-center gap-1.5 shadow-2xs transition"
            >
              <Send className="w-3.5 h-3.5" />
              Gửi đề xuất
            </button>
            <button
              type="button"
              onClick={() => setShowProposeForm(false)}
              className="min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 sm:h-9 sm:w-9 inline-flex items-center justify-center text-[#667085] hover:text-[#101828] bg-white border border-[#D0D5DD] hover:bg-[#F9FAFB] rounded-lg"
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
          onReporterNameChange={showReporterName}
          shiftResolving={shiftResolving}
          activeProducts={activeProducts}
          targetReportId={
            editingTarget?.formCode === 'BM.KTCN.04.02' ? editingTarget.reportId : null
          }
          onClearTargetReport={onClearEditingTarget}
          readOnlyView={isViewOnly}
          onEnterEditMode={onSwitchToEditMode}
          headerBadgeEl={headerBadgeEl}
          headerActionsEl={headerActionsEl}
          canProposeProduct={!isViewOnly && Boolean(session.permissions['products.propose_new'])}
          showProposeForm={showProposeForm}
          onToggleProposeForm={() => setShowProposeForm((v) => !v)}
        />
      ) : (
        <BM0403ReportWorkspace
          session={session}
          selectedWorkshop={selectedWs ?? null}
          shiftInfo={shiftInfo}
          shiftOptions={shiftOptions}
          onShiftContextChange={changeShiftContext}
          reporterName={reporterName}
          onReporterNameChange={showReporterName}
          shiftResolving={shiftResolving}
          activeProducts={activeProducts}
          targetReportId={
            editingTarget?.formCode === 'BM.KTCN.04.03' ? editingTarget.reportId : null
          }
          onClearTargetReport={onClearEditingTarget}
          readOnlyView={isViewOnly}
          onEnterEditMode={onSwitchToEditMode}
          headerBadgeEl={headerBadgeEl}
          headerActionsEl={headerActionsEl}
          canProposeProduct={!isViewOnly && Boolean(session.permissions['products.propose_new'])}
          showProposeForm={showProposeForm}
          onToggleProposeForm={() => setShowProposeForm((v) => !v)}
        />
      )}
    </div>
  );
};
