import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardCopy,
  Download,
  ExternalLink,
  Eye,
  History,
  ImagePlus,
  Lock,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  Pencil,
  Plus,
  PlusCircle,
  Save,
  Trash2,
  Unlock,
  Upload,
  X,
  ZoomIn,
} from 'lucide-react';
import { ErrorHelpLink } from './guide/ErrorHelpLink';
import { API_BASE, apiFetch, apiFetchBlob, apiUploadFiles } from '../api';
import { useTableKeyboardNav } from '../hooks/useTableKeyboardNav';
import {
  AlbumLink,
  AttachmentItem,
  AuthSession,
  BM0403ReportItem,
  DefectTypeItem,
  ProductItem,
  ResolvedShift,
  ShiftItem,
  WorkshopUnitItem,
} from '../types';
import { formatDateVn } from '../utils/formatters';
import { copyTextToClipboard } from '../utils/clipboard';
import {
  getPickStatus,
  isBlankDefectRow,
  isDefaultPlaceholder,
  isUntouchedLine,
  mergePickedProducts,
  PreviousDefect,
  PreviousProduct,
  PreviousTemplate,
  remainingDefectHints,
} from '../utils/previousTemplate';
import { PreviousTemplateModal } from './PreviousTemplateModal';
import { ShiftMoveControl } from './ShiftMoveControl';
import { ReportContextNotice } from './ReportContextNotice';
import { reportContextKey, useReportContextGuard } from '../hooks/useReportContextGuard';
import { useSingleFlight } from '../hooks/useSingleFlight';
import { ConfirmReasonModal } from './ui/ConfirmReasonModal';
import { useToast } from './ui/ToastProvider';

interface Props {
  session: AuthSession;
  selectedWorkshop: WorkshopUnitItem | null;
  shiftInfo: ResolvedShift | null;
  shiftOptions: ShiftItem[];
  onShiftContextChange: (reportDate: string, shiftCode: string) => void;
  reporterName: string;
  /** Hiện tên người lập của phiếu đang mở; null = tên đã ghi nhớ trên máy */
  onReporterNameChange: (name: string | null) => void;
  shiftResolving?: boolean;
  activeProducts: ProductItem[];
  targetReportId?: number | null;
  onClearTargetReport?: () => void;
  readOnlyView?: boolean;
  onEnterEditMode?: () => void;
  headerBadgeEl?: HTMLDivElement | null;
  headerActionsEl?: HTMLDivElement | null;
  canProposeProduct?: boolean;
  showProposeForm?: boolean;
  onToggleProposeForm?: () => void;
}

type DefectDisposition = 'REWORK' | 'SCRAP'; // REWORK = Xử lý, SCRAP = Hủy

interface PendingRowPhoto {
  uid: string;
  file: File;
  previewUrl: string;
}

interface DraftDefectRow {
  uid: string;
  db_id: number | null;
  disposition: DefectDisposition;
  qty: number;
  defect_type_id: number | null;
  is_pass_manual_override: boolean;
  manual_pass_qty: number;
  note: string;
  attachments: AttachmentItem[];
  pendingPhotos: PendingRowPhoto[];
}

interface DraftLine {
  uid: string;
  product_id: number;
  evaluated_qty: number;
  is_100_pass: boolean;
  note: string;
  defect_rows: DraftDefectRow[];
  /** Tham khảo từ phiếu trước, chỉ hiển thị, không gửi lên máy chủ */
  previous?: { evaluated_qty: number; defects: PreviousDefect[] };
}

interface TrayPhotoItem {
  uid: string;
  file: File;
  previewUrl: string;
  selected: boolean;
}

interface LightboxPhoto {
  key: string;
  url: string;
  name: string;
}

interface PhotoLightboxState {
  photos: LightboxPhoto[];
  index: number;
  title: string;
}

type ConfirmActionState =
  | { kind: 'unlock' }
  | { kind: 'delete_photo'; lineUid: string; rowUid: string; attachmentId: number; filename: string }
  | { kind: 'delete_defect_row'; lineUid: string; rowUid: string }
  | { kind: 'delete_line'; lineUid: string; lineNo: number }
  | null;

const TRAY_DRAG_MIME = 'application/x-vico-tray-uids';

let uidCounter = 1;
const makeUid = (prefix: string) => `${prefix}_${Date.now()}_${uidCounter++}`;

function isSameLocalFile(a: File, b: File): boolean {
  return (
    a.name === b.name &&
    a.size === b.size &&
    a.lastModified === b.lastModified
  );
}

function createEmptyDefectRow(disposition: DefectDisposition = 'REWORK'): DraftDefectRow {
  return {
    uid: makeUid('row'),
    db_id: null,
    disposition,
    qty: 0,
    defect_type_id: null,
    is_pass_manual_override: false,
    manual_pass_qty: 0,
    note: '',
    attachments: [],
    pendingPhotos: [],
  };
}

function createEmptyLine(defaultProductId: number): DraftLine {
  return {
    uid: makeUid('line'),
    product_id: defaultProductId,
    evaluated_qty: 0, // để trống: bắt buộc nhập số thực tế trước khi lưu
    is_100_pass: false,
    note: '',
    defect_rows: [createEmptyDefectRow()],
  };
}

function hasDefectRowData(row: DraftDefectRow): boolean {
  return Boolean(
    (Number(row.qty) || 0) > 0 ||
      row.defect_type_id !== null ||
      row.note.trim() ||
      row.attachments.length > 0 ||
      row.pendingPhotos.length > 0,
  );
}

function hasProductLineData(line: DraftLine): boolean {
  return Boolean(
    line.note.trim() ||
      line.defect_rows.some((r) => hasDefectRowData(r)),
  );
}

function mapReportToDraftLines(report: BM0403ReportItem): DraftLine[] {
  return report.lines.map((line) => {
    const mappedRows: DraftDefectRow[] = [];
    for (const r of line.defect_rows) {
      if (r.rework_qty > 0 && r.scrap_qty > 0) {
        mappedRows.push({
          uid: makeUid('row'),
          db_id: r.id,
          disposition: 'REWORK',
          qty: r.rework_qty,
          defect_type_id: r.rework_defect_type_id,
          is_pass_manual_override: r.is_pass_manual_override,
          manual_pass_qty: r.pass_qty,
          note: r.note || '',
          attachments: r.attachments || [],
          pendingPhotos: [],
        });
        mappedRows.push({
          uid: makeUid('row'),
          db_id: null,
          disposition: 'SCRAP',
          qty: r.scrap_qty,
          defect_type_id: r.scrap_defect_type_id,
          is_pass_manual_override: false,
          manual_pass_qty: r.pass_qty,
          note: '',
          attachments: [],
          pendingPhotos: [],
        });
      } else if (r.scrap_qty > 0) {
        mappedRows.push({
          uid: makeUid('row'),
          db_id: r.id,
          disposition: 'SCRAP',
          qty: r.scrap_qty,
          defect_type_id: r.scrap_defect_type_id,
          is_pass_manual_override: r.is_pass_manual_override,
          manual_pass_qty: r.pass_qty,
          note: r.note || '',
          attachments: r.attachments || [],
          pendingPhotos: [],
        });
      } else {
        mappedRows.push({
          uid: makeUid('row'),
          db_id: r.id,
          disposition: 'REWORK',
          qty: r.rework_qty,
          defect_type_id: r.rework_defect_type_id,
          is_pass_manual_override: r.is_pass_manual_override,
          manual_pass_qty: r.pass_qty,
          note: r.note || '',
          attachments: r.attachments || [],
          pendingPhotos: [],
        });
      }
    }

    return {
      uid: makeUid('line'),
      product_id: line.product_id,
      evaluated_qty: line.evaluated_qty,
      is_100_pass: line.is_100_pass,
      note: line.note || '',
      defect_rows: mappedRows.length > 0 ? mappedRows : [createEmptyDefectRow()],
    };
  });
}

function formatPct(qty: number, evaluated: number): string {
  if (!evaluated || evaluated <= 0) return '0%';
  const val = (qty * 100) / evaluated;
  return Number.isInteger(val) ? `${val}%` : `${val.toFixed(1).replace('.', ',')}%`;
}

export const BM0403ReportWorkspace: React.FC<Props> = ({
  session,
  selectedWorkshop,
  shiftInfo,
  shiftOptions,
  onShiftContextChange,
  reporterName,
  onReporterNameChange,
  shiftResolving = false,
  activeProducts,
  targetReportId,
  readOnlyView = false,
  onEnterEditMode,
  headerBadgeEl,
  headerActionsEl,
  canProposeProduct = false,
  showProposeForm = false,
  onToggleProposeForm,
}) => {
  const { toast } = useToast();
  const contextKey = reportContextKey(
    targetReportId,
    selectedWorkshop?.id,
    shiftInfo?.report_date,
    shiftInfo?.shift_code,
  );
  const contextGuard = useReportContextGuard(contextKey, shiftResolving);

  const [defectTypes, setDefectTypes] = useState<DefectTypeItem[]>([]);

  const [currentReport, setCurrentReport] = useState<BM0403ReportItem | null>(null);
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [reportNotes, setReportNotes] = useState<string>('');
  const [showReportNotes, setShowReportNotes] = useState(false);
  const reportNotesInputRef = useRef<HTMLInputElement | null>(null);
  const [targetRowUid, setTargetRowUid] = useState<string | null>(null);

  // Khay ảnh tạm phía trên (Photo Tray)
  const [trayItems, setTrayItems] = useState<TrayPhotoItem[]>([]);
  const trayInputRef = useRef<HTMLInputElement | null>(null);

  const [saving, setSaving] = useState(false);
  const [uploadingPhotos, setUploadingPhotos] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null,
  );
  const [previousTemplate, setPreviousTemplate] = useState<PreviousTemplate | null>(null);
  const [loadingPrevious, setLoadingPrevious] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [openLineMenuUid, setOpenLineMenuUid] = useState<string | null>(null);
  const [confirmState, setConfirmState] = useState<ConfirmActionState>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const moreMenuRef = useRef<HTMLDivElement | null>(null);
  const gridContainerRef = useRef<HTMLDivElement | null>(null);

  // Modal Xuất ảnh báo cáo 14 cột + Link Album Zalo
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [confirmRevokeAlbum, setConfirmRevokeAlbum] = useState(false);
  const [exportPngBlob, setExportPngBlob] = useState<Blob | null>(null);
  const [exportPngUrl, setExportPngUrl] = useState<string | null>(null);
  const [exportLoading, setExportLoading] = useState(false);
  const [copyFeedback, setCopyFeedback] = useState<{
    type: 'ok' | 'warn';
    text: string;
  } | null>(null);
  const zaloMsgTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  // Lightbox xem ảnh lỗi kích thước thật & điều hướng toàn bộ ảnh của dòng lỗi
  const [lightbox, setLightbox] = useState<PhotoLightboxState | null>(null);
  const [lightboxActualSize, setLightboxActualSize] = useState(false);
  const [lightboxNaturalDim, setLightboxNaturalDim] = useState<{ w: number; h: number } | null>(
    null,
  );

  useEffect(() => {
    const onDocMouseDown = (ev: MouseEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(ev.target as Node)) {
        setMoreMenuOpen(false);
      }
      const target = ev.target as HTMLElement | null;
      if (target && !target.closest('[data-bm0403-line-menu]')) {
        setOpenLineMenuUid(null);
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setMoreMenuOpen(false);
        setOpenLineMenuUid(null);
      }
    };
    document.addEventListener('mousedown', onDocMouseDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocMouseDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  useEffect(() => {
    if (!lightbox) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLightbox(null);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setLightboxNaturalDim(null);
        setLightbox((prev) =>
          prev
            ? {
                ...prev,
                index: (prev.index - 1 + prev.photos.length) % prev.photos.length,
              }
            : null,
        );
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setLightboxNaturalDim(null);
        setLightbox((prev) =>
          prev
            ? {
                ...prev,
                index: (prev.index + 1) % prev.photos.length,
              }
            : null,
        );
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [Boolean(lightbox)]);

  useEffect(() => {
    apiFetch<DefectTypeItem[]>('/api/catalog/defect-types')
      .then(setDefectTypes)
      .catch(console.error);
  }, []);

  useEffect(() => {
    setShowReportNotes(false);
  }, [currentReport?.id, selectedWorkshop?.id, shiftInfo?.report_date, shiftInfo?.shift_code]);

  useEffect(() => {
    return () => {
      if (exportPngUrl) URL.revokeObjectURL(exportPngUrl);
    };
  }, [exportPngUrl]);

  const revokeLinesPendingUrls = (draftLines: DraftLine[]) => {
    for (const l of draftLines) {
      for (const r of l.defect_rows) {
        for (const p of r.pendingPhotos) {
          URL.revokeObjectURL(p.previewUrl);
        }
      }
    }
  };

  const applyLoadedReport = (rep: BM0403ReportItem) => {
    setLines((prev) => {
      revokeLinesPendingUrls(prev);
      return prev;
    });
    setCurrentReport(rep);
    onReporterNameChange(rep.reporter_name || null);
    const mapped = mapReportToDraftLines(rep);
    setLines(mapped);
    setReportNotes(rep.notes || '');
    const firstDefectUid = mapped[0]?.defect_rows[0]?.uid || null;
    setTargetRowUid(firstDefectUid);
  };

  const resetToNewDraftForCurrentShift = () => {
    setLines((prev) => {
      revokeLinesPendingUrls(prev);
      return prev;
    });
    setCurrentReport(null);
    onReporterNameChange(null);
    const defaultProdId = activeProducts[0]?.id || 0;
    const initialLine = createEmptyLine(defaultProdId);
    setLines(defaultProdId ? [initialLine] : []);
    setReportNotes('');
    setTargetRowUid(initialLine.defect_rows[0]?.uid || null);
  };

  // Nạp báo cáo chỉ định từ Sổ báo cáo chất lượng (nếu bấm Sửa), hoặc nạp theo Ca hiện tại
  useEffect(() => {
    let cancelled = false;
    const cancel = () => {
      cancelled = true;
    };
    if (!contextGuard.isLoadedForKey) {
      // Đổi sang phiếu khác: bỏ ngay nội dung phiếu cũ để không thể lưu nhầm
      setCurrentReport(null);
      setLines((prev) => {
        revokeLinesPendingUrls(prev);
        return [];
      });
      setReportNotes('');
    }
    contextGuard.markLoading();

    if (targetReportId) {
      apiFetch<BM0403ReportItem>(`/api/reports/bm0403/${targetReportId}`)
        .then((rep) => {
          if (cancelled) return;
          applyLoadedReport(rep);
          contextGuard.markLoaded();
          onShiftContextChange(rep.report_date, rep.shift_code);
        })
        .catch((err) => {
          if (cancelled) return;
          contextGuard.markFailed((err as Error).message);
        });
      return cancel;
    }

    if (!selectedWorkshop || !shiftInfo) return;
    if (selectedWorkshop.default_form_code !== 'BM.KTCN.04.03') {
      setCurrentReport(null);
      setLines([]);
      contextGuard.markLoaded();
      return;
    }

    const qs = new URLSearchParams({
      workshop_unit_id: String(selectedWorkshop.id),
      report_date: shiftInfo.report_date,
      shift_code: shiftInfo.shift_code,
    });
    apiFetch<BM0403ReportItem | null>(`/api/reports/bm0403/by-context?${qs.toString()}`)
      .then((found) => {
        if (cancelled) return;
        if (found) {
          applyLoadedReport(found);
        } else {
          resetToNewDraftForCurrentShift();
        }
        contextGuard.markLoaded();
      })
      .catch((err) => {
        if (cancelled) return;
        contextGuard.markFailed((err as Error).message);
      });
    return cancel;
  }, [contextKey, activeProducts.length, contextGuard.reloadTick]);

  // Kiểm tra quyền chỉnh sửa trên UI (RBAC: bắt buộc reports.create_edit_own_24h + đúng xưởng)
  const canCreateNewForSelectedWs = Boolean(
    selectedWorkshop &&
      selectedWorkshop.default_form_code === 'BM.KTCN.04.03' &&
      session.permissions['reports.create_edit_own_24h'] &&
      (!session.user.workshop_unit_id ||
        session.user.workshop_unit_id === selectedWorkshop.id),
  );

  const canEditReport = currentReport
    ? Boolean(
        currentReport.is_editable_now &&
          session.permissions['reports.create_edit_own_24h'] &&
          (!session.user.workshop_unit_id ||
            session.user.workshop_unit_id === currentReport.workshop_unit_id),
      )
    : canCreateNewForSelectedWs;
  const canUnlock = Boolean(session.permissions['reports.unlock_override_24h']);
  const canRevokeAlbumLink =
    canUnlock ||
    Boolean(
      currentReport &&
        session.permissions['reports.create_edit_own_24h'] &&
        session.user.workshop_unit_id === currentReport.workshop_unit_id,
    );
  const isEditable = !readOnlyView && canEditReport && contextGuard.ready;

  // --- LẤY DANH SÁCH SẢN PHẨM TỪ PHIẾU TRƯỚC (không chép số liệu) ---
  const defaultProductId = activeProducts[0]?.id;
  const untouchedLineCount = lines.filter(isUntouchedLine).length;
  const isFreshDraft = !currentReport && isDefaultPlaceholder(lines, defaultProductId);

  useEffect(() => {
    // Đổi xưởng/ngày/ca: đóng bảng chọn của phiếu cũ
    setPreviousTemplate(null);
  }, [contextKey]);

  const handleOpenPreviousTemplate = async () => {
    const workshopId = currentReport?.workshop_unit_id ?? selectedWorkshop?.id;
    const reportDate = currentReport?.report_date ?? shiftInfo?.report_date;
    const shiftCode = currentReport?.shift_code ?? shiftInfo?.shift_code;
    if (!workshopId || !reportDate || !shiftCode) return;
    const key = contextGuard.currentKey();
    setLoadingPrevious(true);
    try {
      const qs = new URLSearchParams({
        workshop_unit_id: String(workshopId),
        report_date: reportDate,
        shift_code: shiftCode,
      });
      const found = await apiFetch<PreviousTemplate | null>(
        `/api/reports/bm0403/previous-template?${qs.toString()}`,
      );
      if (!contextGuard.isStillCurrent(key)) return;
      if (found) setPreviousTemplate(found);
      else toast.info('Phân xưởng chưa có phiếu trước để lấy.');
    } catch (err) {
      if (contextGuard.isStillCurrent(key)) toast.error((err as Error).message);
    } finally {
      setLoadingPrevious(false);
    }
  };

  const focusEvalQty = (lineUid: string | undefined) => {
    if (!lineUid) return;
    setTimeout(() => {
      const el = document.querySelector<HTMLInputElement>(`[data-eval-qty="${lineUid}"]`);
      el?.focus();
      el?.scrollIntoView({ block: 'center' });
    }, 0);
  };

  const handleApplyPreviousProducts = (picked: PreviousProduct[]) => {
    const next = mergePickedProducts(lines, picked, defaultProductId, (p) => ({
      ...createEmptyLine(p.product_id),
      previous: { evaluated_qty: p.evaluated_qty, defects: p.defects },
    }));
    setLines(next);
    setPreviousTemplate(null);
    const firstNew = next.find((l) => !lines.includes(l));
    if (!next.some((l) => l.defect_rows.some((r) => r.uid === targetRowUid))) {
      setTargetRowUid(firstNew?.defect_rows[0]?.uid || null);
    }
    focusEvalQty(firstNew?.uid);
    toast.success(`Đã thêm ${picked.length} sản phẩm. Hãy nhập số lượng của hôm nay.`);
  };

  const handleRemoveUntouchedLines = () => {
    const kept = lines.filter((l) => !isUntouchedLine(l));
    const next = kept.length > 0 ? kept : lines.slice(0, 1);
    setLines(next);
    if (!next.some((l) => l.defect_rows.some((r) => r.uid === targetRowUid))) {
      setTargetRowUid(next[0]?.defect_rows[0]?.uid || null);
    }
  };

  const handleAddDefectHint = (line: DraftLine, hint: PreviousDefect) => {
    const blank = line.defect_rows.find(isBlankDefectRow);
    const row: DraftDefectRow = {
      ...(blank ?? createEmptyDefectRow()),
      disposition: hint.disposition,
      defect_type_id: hint.defect_type_id,
    };
    setLines((prev) =>
      prev.map((l) =>
        l.uid !== line.uid
          ? l
          : {
              ...l,
              defect_rows: blank
                ? l.defect_rows.map((r) => (r.uid === row.uid ? row : r))
                : [...l.defect_rows, row],
            },
      ),
    );
    setTargetRowUid(row.uid);
    setTimeout(() => {
      const el = document.querySelector<HTMLInputElement>(`[data-defect-qty="${row.uid}"]`);
      el?.focus();
      el?.select();
    }, 0);
  };

  // Tra cứu sản phẩm đầy đủ (kể cả SP lịch sử nếu báo cáo cũ đã ngừng SX)
  const findProductInfo = (productId: number): ProductItem | undefined => {
    const active = activeProducts.find((p) => p.id === productId);
    if (active) return active;
    if (currentReport) {
      const fromRep = currentReport.lines.find((l) => l.product_id === productId)?.product;
      if (fromRep) return fromRep;
    }
    return undefined;
  };

  const openRowPhotoLightbox = (
    line: DraftLine,
    row: DraftDefectRow,
    startIndex = 0,
  ) => {
    const photos: LightboxPhoto[] = [];
    if (currentReport) {
      for (const att of row.attachments) {
        photos.push({
          key: `att_${att.id}`,
          url: `${API_BASE}/api/reports/public-album/${currentReport.album_share_token}/photos/${att.id}?k=${currentReport.album_photo_key}`,
          name: att.original_filename,
        });
      }
    }
    for (const p of row.pendingPhotos) {
      photos.push({
        key: p.uid,
        url: p.previewUrl,
        name: p.file.name,
      });
    }
    if (photos.length === 0) return;
    const prod = findProductInfo(line.product_id);
    const dtName = defectTypes.find((dt) => dt.id === row.defect_type_id)?.name;
    const dispLabel = row.disposition === 'SCRAP' ? 'Hủy' : 'Xử lý';
    const titleParts = [prod?.name || 'Sản phẩm', dispLabel, dtName].filter(Boolean);
    setLightboxActualSize(false);
    setLightboxNaturalDim(null);
    setLightbox({
      photos,
      index: Math.max(0, Math.min(startIndex, photos.length - 1)),
      title: titleParts.join(' · '),
    });
  };

  const updateRow = (
    lineUid: string,
    rowUid: string,
    updater: (prev: DraftDefectRow) => DraftDefectRow,
  ) => {
    setLines((prev) =>
      prev.map((line) =>
        line.uid !== lineUid
          ? line
          : {
              ...line,
              defect_rows: line.defect_rows.map((r) =>
                r.uid === rowUid ? updater(r) : r,
              ),
            },
      ),
    );
  };

  // Lưu báo cáo (Create hoặc Update trong 24h) + tự động tải lên các ảnh chờ gắn trên từng dòng lỗi
  // Nút Cập nhật, Ctrl+S và nút Xuất ảnh Zalo dùng CHUNG một lần lưu: đang lưu thì các lần gọi sau
  // chờ kết quả của lần đó, không bắt đầu lần lưu chồng lên (nếu chồng sẽ nhân đôi dòng / mất ảnh).
  const runSingleSave = useSingleFlight<BM0403ReportItem | null>();
  const saveReportInternal = (): Promise<BM0403ReportItem | null> =>
    runSingleSave(doSaveReport);

  const doSaveReport = async (): Promise<BM0403ReportItem | null> => {
    if (!isEditable) return null;
    const savingKey = contextGuard.currentKey();
    const effectiveReporter = reporterName.trim();
    if (!effectiveReporter) {
      const msg = 'Vui lòng nhập tên Người lập báo cáo.';
      setStatusMsg({ type: 'err', text: msg });
      toast.warning(msg);
      return null;
    }
    if (lines.length === 0) {
      const msg = 'Báo cáo phải có ít nhất 1 dòng Sản phẩm.';
      setStatusMsg({ type: 'err', text: msg });
      toast.warning(msg);
      return null;
    }

    // Kiểm tra dữ liệu dòng lỗi (đặc biệt bảo vệ các dòng đã lấy ảnh từ Khay ảnh tạm nhưng quên nhập SL/Lỗi)
    for (let lIdx = 0; lIdx < lines.length; lIdx++) {
      const l = lines[lIdx];
      if (!(Number(l.evaluated_qty) > 0)) {
        const name = findProductInfo(l.product_id)?.name;
        const msg = `Sản phẩm #${lIdx + 1}${name ? ` (${name})` : ''}: Vui lòng nhập SL đánh giá, hoặc xóa dòng nếu hôm nay không làm.`;
        setStatusMsg({ type: 'err', text: msg });
        toast.warning(msg);
        focusEvalQty(l.uid);
        return null;
      }
      if (l.is_100_pass) continue;
      for (let rIdx = 0; rIdx < l.defect_rows.length; rIdx++) {
        const r = l.defect_rows[rIdx];
        const qty = Number(r.qty) || 0;
        const hasPhotos = r.attachments.length > 0 || r.pendingPhotos.length > 0;
        if ((hasPhotos || r.defect_type_id !== null) && qty <= 0) {
          const msg = `Sản phẩm #${lIdx + 1} (dòng lỗi #${rIdx + 1}): Vui lòng nhập Số lượng lỗi (> 0).`;
          setStatusMsg({ type: 'err', text: msg });
          toast.warning(msg);
          return null;
        }
        if (qty > 0 && !r.defect_type_id) {
          const msg = `Sản phẩm #${lIdx + 1} (dòng lỗi #${rIdx + 1}): Vui lòng chọn Tình trạng lỗi.`;
          setStatusMsg({ type: 'err', text: msg });
          toast.warning(msg);
          return null;
        }
      }
    }

    const pendingUploads: {
      lineUid: string;
      rowUid: string;
      lineIdx: number;
      effectiveRowIdx: number;
      files: File[];
      previewUrls: string[];
    }[] = [];

    const linesPayload = lines.map((l, lineIdx) => {
      let effectiveCounter = 0;
      const mappedDefectRows = l.is_100_pass
        ? []
        : l.defect_rows.map((r) => {
            const qty = Number(r.qty) || 0;
            if (qty > 0) {
              if (r.pendingPhotos.length > 0) {
                pendingUploads.push({
                  lineUid: l.uid,
                  rowUid: r.uid,
                  lineIdx,
                  effectiveRowIdx: effectiveCounter,
                  files: r.pendingPhotos.map((p) => p.file),
                  previewUrls: r.pendingPhotos.map((p) => p.previewUrl),
                });
              }
              effectiveCounter += 1;
            }
            const isScrap = r.disposition === 'SCRAP';
            return {
              id: r.db_id,
              rework_defect_type_id: isScrap ? null : r.defect_type_id,
              scrap_defect_type_id: isScrap ? r.defect_type_id : null,
              rework_qty: isScrap ? 0 : qty,
              scrap_qty: isScrap ? qty : 0,
              pass_qty: r.is_pass_manual_override ? Number(r.manual_pass_qty) || 0 : null,
              is_pass_manual_override: r.is_pass_manual_override,
              handling_mode: null,
              defect_location_note: null,
              trend_vs_previous: null,
              note: r.note.trim() || null,
            };
          });

      return {
        product_id: l.product_id,
        evaluated_qty: Number(l.evaluated_qty) || 0,
        is_100_pass: l.is_100_pass,
        note: l.note.trim() || null,
        defect_rows: mappedDefectRows,
      };
    });

    setSaving(true);
    setStatusMsg(null);
    try {
      let saved: BM0403ReportItem;
      if (currentReport) {
        saved = await apiFetch<BM0403ReportItem>(
          `/api/reports/bm0403/${currentReport.id}`,
          {
            method: 'PUT',
            body: JSON.stringify({
              reporter_name: effectiveReporter,
              notes: reportNotes.trim() || null,
              lines: linesPayload,
            }),
          },
        );
      } else {
        if (!selectedWorkshop || !shiftInfo) {
          throw new Error('Chưa xác định được Phân xưởng hoặc Ca báo cáo.');
        }
        saved = await apiFetch<BM0403ReportItem>('/api/reports/bm0403', {
          method: 'POST',
          body: JSON.stringify({
            workshop_unit_id: selectedWorkshop.id,
            report_date: shiftInfo.report_date,
            shift_code: shiftInfo.shift_code,
            shift_label: shiftInfo.display_label,
            reporter_name: effectiveReporter,
            notes: reportNotes.trim() || null,
            lines: linesPayload,
          }),
        });
      }

      // Người dùng đã chuyển sang ngày/ca khác trong lúc lưu -> không nạp phiếu cũ đè lên màn hình
      const stillCurrent = () => contextGuard.isStillCurrent(savingKey);

      if (pendingUploads.length > 0) {
        // Đồng bộ ngay phiếu đã lưu & db_id mới trước khi tải ảnh để bảo toàn pendingPhotos nếu upload lỗi
        if (stillCurrent()) setCurrentReport(saved);
        setLines((prev) =>
          !stillCurrent() ? prev :
          prev.map((l, lIdx) => {
            if (l.is_100_pass) return l;
            let effIdx = 0;
            return {
              ...l,
              defect_rows: l.defect_rows.map((r) => {
                const qty = Number(r.qty) || 0;
                if (qty <= 0) return r;
                const savedRow = saved.lines[lIdx]?.defect_rows[effIdx];
                effIdx += 1;
                return savedRow
                  ? {
                      ...r,
                      db_id: savedRow.id,
                      attachments: savedRow.attachments || r.attachments,
                    }
                  : r;
              }),
            };
          }),
        );

        try {
          for (const item of pendingUploads) {
            const savedRowId =
              saved.lines[item.lineIdx]?.defect_rows[item.effectiveRowIdx]?.id;
            if (savedRowId) {
              const uploaded = await apiUploadFiles<AttachmentItem[]>(
                `/api/reports/bm0403/defect-rows/${savedRowId}/photos`,
                item.files,
              );
              for (const url of item.previewUrls) {
                URL.revokeObjectURL(url);
              }
              updateRow(item.lineUid, item.rowUid, (r) => ({
                ...r,
                pendingPhotos: [],
                attachments: [...r.attachments, ...uploaded],
              }));
            }
          }
          saved = await apiFetch<BM0403ReportItem>(`/api/reports/bm0403/${saved.id}`);
        } catch (uploadErr) {
          if (!reporterName.trim()) {
            onReporterNameChange(effectiveReporter);
          }
          const msg = `Đã lưu nội dung báo cáo (#${saved.id}), nhưng chưa tải được ảnh lên Google Drive: ${(uploadErr as Error).message}`;
          setStatusMsg({ type: 'err', text: msg });
          toast.error(msg);
          return null;
        }
      }

      if (!reporterName.trim()) {
        onReporterNameChange(effectiveReporter);
      }
      if (stillCurrent()) applyLoadedReport(saved);
      const okMsg = `Đã lưu báo cáo BM.KTCN.04.03 (#${saved.id}) thành công!`;
      setStatusMsg({ type: 'ok', text: okMsg });
      toast.success(okMsg);
      return saved;
    } catch (err) {
      const msg = (err as Error).message;
      setStatusMsg({ type: 'err', text: msg });
      toast.error(msg);
      return null;
    } finally {
      setSaving(false);
    }
  };

  const { handleTableKeyDown } = useTableKeyboardNav({
    containerRef: gridContainerRef,
    onSave: isEditable ? () => void saveReportInternal() : undefined,
    enabled: isEditable,
  });

  // --- KHAY ẢNH TẠM PHÍA TRÊN & LUỒNG CHUYỂN ẢNH VÀO BÁO CÁO ---
  const isFileAlreadyInReport = (file: File): boolean => {
    for (const l of lines) {
      for (const r of l.defect_rows) {
        if (r.pendingPhotos.some((p) => isSameLocalFile(p.file, file))) {
          return true;
        }
        if (
          r.attachments.some(
            (a) => a.original_filename === file.name && a.size_bytes === file.size,
          )
        ) {
          return true;
        }
      }
    }
    return false;
  };

  const addFilesToTray = (fileList: FileList | File[]) => {
    const rawFiles = Array.from(fileList);
    const emptyFiles = rawFiles.filter((f) => f.size <= 0);
    if (emptyFiles.length > 0) {
      toast.error('Không thể tải tệp ảnh rỗng (0 byte) — vui lòng chọn ảnh hợp lệ.');
    }
    const imgs = rawFiles.filter((f) => f.type.startsWith('image/') && f.size > 0);
    if (imgs.length === 0) return;
    setTrayItems((prev) => {
      const uniqueNew = imgs.filter(
        (file) =>
          !prev.some((existing) => isSameLocalFile(existing.file, file)) &&
          !isFileAlreadyInReport(file),
      );
      if (uniqueNew.length === 0) return prev;
      const newItems: TrayPhotoItem[] = uniqueNew.map((file) => ({
        uid: makeUid('tray'),
        file,
        previewUrl: URL.createObjectURL(file),
        selected: false,
      }));
      return [...prev, ...newItems];
    });
  };

  const removeTrayItemsByUid = (uidsToRemove: Set<string>, revokeUrls = true) => {
    if (uidsToRemove.size === 0) return;
    setTrayItems((prev) => {
      if (revokeUrls) {
        for (const item of prev) {
          if (uidsToRemove.has(item.uid)) {
            URL.revokeObjectURL(item.previewUrl);
          }
        }
      }
      return prev.filter((item) => !uidsToRemove.has(item.uid));
    });
  };

  // Đưa danh sách file vào dòng lỗi mục tiêu và xóa vĩnh viễn khỏi Khay ảnh tạm ngay lập tức
  const movePhotosIntoRow = async (
    lineUid: string,
    rowUid: string,
    incomingPhotos: { file: File; previewUrl?: string; trayUid?: string }[],
  ) => {
    if (!isEditable || incomingPhotos.length === 0) return;
    const validPhotos = incomingPhotos.filter((p) => p.file.size > 0);
    if (validPhotos.length < incomingPhotos.length) {
      toast.error('Không thể tải tệp ảnh rỗng (0 byte) — vui lòng chọn ảnh hợp lệ.');
    }
    if (validPhotos.length === 0) return;
    incomingPhotos = validPhotos;

    const trayUidSet = new Set(
      incomingPhotos.map((p) => p.trayUid).filter((x): x is string => Boolean(x)),
    );
    const incomingFiles = incomingPhotos.map((p) => p.file);
    setTrayItems((prev) => {
      const remaining: TrayPhotoItem[] = [];
      for (const item of prev) {
        const matchedByUid = trayUidSet.has(item.uid);
        const matchedByFile =
          !matchedByUid && incomingFiles.some((f) => isSameLocalFile(f, item.file));
        if (matchedByUid) {
          continue;
        }
        if (matchedByFile) {
          URL.revokeObjectURL(item.previewUrl);
          continue;
        }
        remaining.push(item);
      }
      return remaining;
    });

    setTargetRowUid(rowUid);

    const targetLine = lines.find((l) => l.uid === lineUid);
    const targetRow = targetLine?.defect_rows.find((r) => r.uid === rowUid);
    if (!targetLine || !targetRow) return;

    const canImmediateUpload = Boolean(
      currentReport &&
        !targetLine.is_100_pass &&
        targetRow.db_id &&
        (Number(targetRow.qty) || 0) > 0,
    );

    if (canImmediateUpload && targetRow.db_id && currentReport) {
      setUploadingPhotos(true);
      setStatusMsg(null);
      try {
        const uploaded = await apiUploadFiles<AttachmentItem[]>(
          `/api/reports/bm0403/defect-rows/${targetRow.db_id}/photos`,
          incomingFiles,
        );
        for (const p of incomingPhotos) {
          if (p.previewUrl) URL.revokeObjectURL(p.previewUrl);
        }
        updateRow(lineUid, rowUid, (r) => ({
          ...r,
          attachments: [...r.attachments, ...uploaded],
        }));
        setCurrentReport((prev) =>
          prev
            ? {
                ...prev,
                summary_stats: {
                  ...prev.summary_stats,
                  total_photos: prev.summary_stats.total_photos + uploaded.length,
                },
              }
            : prev,
        );
        if (uploaded.length === 0) {
          const warnMsg = 'Không có ảnh hợp lệ nào được tải lên (vui lòng kiểm tra dung lượng tệp).';
          setStatusMsg({ type: 'err', text: warnMsg });
          toast.error(warnMsg);
          return;
        }
        const msg = `Đã đưa ${uploaded.length} ảnh vào dòng báo cáo và tải lên thành công!`;
        setStatusMsg({ type: 'ok', text: msg });
        toast.success(msg);
        return;
      } catch (err) {
        const msg = `Chưa tải được ảnh lên Google Drive (ảnh đang giữ tạm trên dòng để thử lại khi Lưu): ${(err as Error).message}`;
        setStatusMsg({ type: 'err', text: msg });
        toast.warning(msg);
      } finally {
        setUploadingPhotos(false);
      }
    }

    const staged: PendingRowPhoto[] = incomingPhotos.map((p) => ({
      uid: makeUid('pending_photo'),
      file: p.file,
      previewUrl: p.previewUrl || URL.createObjectURL(p.file),
    }));

    setLines((prev) =>
      prev.map((l) =>
        l.uid !== lineUid
          ? l
          : {
              ...l,
              is_100_pass: false,
              defect_rows: l.defect_rows.map((r) =>
                r.uid === rowUid
                  ? { ...r, pendingPhotos: [...r.pendingPhotos, ...staged] }
                  : r,
              ),
            },
      ),
    );
  };

  const resolveTargetLineAndRow = (): { lineUid: string; rowUid: string } | null => {
    for (const l of lines) {
      for (const r of l.defect_rows) {
        if (r.uid === targetRowUid) {
          return { lineUid: l.uid, rowUid: r.uid };
        }
      }
    }
    if (lines[0]?.defect_rows[0]) {
      return { lineUid: lines[0].uid, rowUid: lines[0].defect_rows[0].uid };
    }
    return null;
  };

  const handleAssignTrayUidsToRow = async (
    lineUid: string,
    rowUid: string,
    uids: string[],
  ) => {
    const uidSet = new Set(uids);
    const chosen = trayItems.filter((t) => uidSet.has(t.uid));
    if (chosen.length === 0) return;
    await movePhotosIntoRow(
      lineUid,
      rowUid,
      chosen.map((c) => ({
        file: c.file,
        previewUrl: c.previewUrl,
        trayUid: c.uid,
      })),
    );
  };

  const handleAssignSelectedTrayPhotos = async () => {
    const selected = trayItems.filter((t) => t.selected);
    if (selected.length === 0) return;
    const target = resolveTargetLineAndRow();
    if (!target) {
      const msg = 'Vui lòng thêm ít nhất 1 dòng Sản phẩm trước khi gắn ảnh.';
      setStatusMsg({ type: 'err', text: msg });
      toast.warning(msg);
      return;
    }
    await handleAssignTrayUidsToRow(
      target.lineUid,
      target.rowUid,
      selected.map((s) => s.uid),
    );
  };

  const handleRemovePendingPhoto = (
    lineUid: string,
    rowUid: string,
    pendingUid: string,
  ) => {
    updateRow(lineUid, rowUid, (r) => {
      const target = r.pendingPhotos.find((p) => p.uid === pendingUid);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return {
        ...r,
        pendingPhotos: r.pendingPhotos.filter((p) => p.uid !== pendingUid),
      };
    });
  };

  const handleDeleteUploadedPhoto = async (
    lineUid: string,
    rowUid: string,
    attachmentId: number,
  ) => {
    if (!currentReport || !isEditable) return;
    try {
      await apiFetch<void>(`/api/reports/bm0403/attachments/${attachmentId}`, {
        method: 'DELETE',
      });
      updateRow(lineUid, rowUid, (r) => ({
        ...r,
        attachments: r.attachments.filter((a) => a.id !== attachmentId),
      }));
      setCurrentReport((prev) =>
        prev
          ? {
              ...prev,
              summary_stats: {
                ...prev.summary_stats,
                total_photos: Math.max(0, prev.summary_stats.total_photos - 1),
              },
            }
          : prev,
      );
      toast.success('Đã xóa ảnh đính kèm.');
    } catch (err) {
      const msg = (err as Error).message;
      setStatusMsg({ type: 'err', text: msg });
      toast.error(msg);
    }
  };

  const handleConfirmAction = async (reason: string) => {
    if (!confirmState) return;
    if (confirmState.kind === 'unlock') {
      if (!currentReport) return;
      setConfirmBusy(true);
      try {
        const unlocked = await apiFetch<BM0403ReportItem>(
          `/api/reports/bm0403/${currentReport.id}/unlock`,
          {
            method: 'POST',
            body: JSON.stringify({ hours: 24, reason }),
          },
        );
        applyLoadedReport(unlocked);
        const msg =
          'Đã mở khóa 24 giờ cho phân xưởng chỉnh sửa báo cáo này (đã ghi Audit Log).';
        setStatusMsg({ type: 'ok', text: msg });
        toast.success(msg);
        setConfirmState(null);
      } catch (err) {
        const msg = (err as Error).message;
        setStatusMsg({ type: 'err', text: msg });
        toast.error(msg);
      } finally {
        setConfirmBusy(false);
      }
      return;
    }

    if (confirmState.kind === 'delete_photo') {
      setConfirmBusy(true);
      try {
        await handleDeleteUploadedPhoto(
          confirmState.lineUid,
          confirmState.rowUid,
          confirmState.attachmentId,
        );
        setConfirmState(null);
      } finally {
        setConfirmBusy(false);
      }
      return;
    }

    if (confirmState.kind === 'delete_defect_row') {
      setLines((prev) =>
        prev.map((l) => {
          if (l.uid !== confirmState.lineUid) return l;
          const target = l.defect_rows.find((x) => x.uid === confirmState.rowUid);
          if (target) {
            for (const p of target.pendingPhotos) {
              URL.revokeObjectURL(p.previewUrl);
            }
          }
          return {
            ...l,
            defect_rows: l.defect_rows.filter((x) => x.uid !== confirmState.rowUid),
          };
        }),
      );
      setConfirmState(null);
      return;
    }

    if (confirmState.kind === 'delete_line') {
      const target = lines.find((l) => l.uid === confirmState.lineUid);
      if (target) revokeLinesPendingUrls([target]);
      setLines((prev) => prev.filter((l) => l.uid !== confirmState.lineUid));
      setOpenLineMenuUid(null);
      setConfirmState(null);
    }
  };

  const requestDeleteDefectRow = (lineUid: string, row: DraftDefectRow) => {
    if (hasDefectRowData(row)) {
      setConfirmState({ kind: 'delete_defect_row', lineUid, rowUid: row.uid });
    } else {
      setLines((prev) =>
        prev.map((l) =>
          l.uid === lineUid
            ? { ...l, defect_rows: l.defect_rows.filter((x) => x.uid !== row.uid) }
            : l,
        ),
      );
    }
  };

  const requestDeleteLine = (line: DraftLine, lineNo: number) => {
    if (lines.length <= 1) return;
    if (hasProductLineData(line)) {
      setConfirmState({ kind: 'delete_line', lineUid: line.uid, lineNo });
    } else {
      revokeLinesPendingUrls([line]);
      setLines((prev) => prev.filter((l) => l.uid !== line.uid));
      setOpenLineMenuUid(null);
    }
  };

  // --- XUẤT ẢNH BẢNG 14 CỘT EXCEL & COPY GỬI ZALO ---
  const hasAnyPendingPhotos = lines.some((l) =>
    l.defect_rows.some((r) => r.pendingPhotos.length > 0),
  );

  const updateAlbumLink = async (reportId: number, action: 'renew' | 'revoke') => {
    try {
      const link = await apiFetch<AlbumLink>(
        `/api/reports/daily/${reportId}/album-link/${action}`,
        { method: 'POST' },
      );
      setCurrentReport((prev) => (prev && prev.id === reportId ? { ...prev, ...link } : prev));
      return true;
    } catch (err) {
      toast.error((err as Error).message);
      return false;
    }
  };

  const handleRevokeAlbumLink = async () => {
    if (!currentReport) return;
    if (!confirmRevokeAlbum) {
      setConfirmRevokeAlbum(true);
      return;
    }
    setConfirmRevokeAlbum(false);
    if (await updateAlbumLink(currentReport.id, 'revoke')) {
      setExportModalOpen(false);
      toast.success('Đã thu hồi link album. Link đã gửi trên Zalo không còn mở được.');
    }
  };

  const openExportModal = async () => {
    let rep = currentReport;
    if (!rep || (isEditable && hasAnyPendingPhotos)) {
      rep = await saveReportInternal();
      if (!rep) return;
    }
    // Link gửi Zalo có hạn 30 ngày: sắp hết hạn thì gia hạn trước khi người dùng copy
    const expiringSoon =
      new Date(rep.album_expires_at).getTime() - Date.now() < 7 * 24 * 60 * 60 * 1000;
    if (expiringSoon && rep.summary_stats.total_photos > 0) {
      await updateAlbumLink(rep.id, 'renew');
    }
    setConfirmRevokeAlbum(false);
    setExportModalOpen(true);
    setExportLoading(true);
    setCopyFeedback(null);
    try {
      const blob = await apiFetchBlob(`/api/reports/bm0403/${rep.id}/export-image.png`);
      if (exportPngUrl) URL.revokeObjectURL(exportPngUrl);
      setExportPngBlob(blob);
      setExportPngUrl(URL.createObjectURL(blob));
    } catch (err) {
      const msg = (err as Error).message;
      setStatusMsg({ type: 'err', text: msg });
      toast.error(msg);
      setExportModalOpen(false);
    } finally {
      setExportLoading(false);
    }
  };

  const canCopyImageToClipboard =
    typeof window !== 'undefined' &&
    window.isSecureContext &&
    Boolean(navigator.clipboard?.write) &&
    typeof ClipboardItem !== 'undefined';

  const buildZaloAlbumMessage = (rep: BM0403ReportItem): string => {
    const albumUrl = `${window.location.origin}/?album=${rep.album_share_token}`;
    return [
      `📊 [BÁO CÁO NGÀY ${rep.form_code}] ${rep.workshop_unit.name}`,
      `• Ngày: ${formatDateVn(rep.report_date)} (${rep.shift_label}) — Người lập: ${rep.reporter_name}`,
      `• Tổng đánh giá: ${rep.summary_stats.total_evaluated_qty} SP | Xử lý: ${rep.summary_stats.total_rework_qty} (${rep.summary_stats.rework_rate_pct}%) | Hủy: ${rep.summary_stats.total_scrap_qty} (${rep.summary_stats.scrap_rate_pct}%)`,
      `📸 Xem Album ${rep.summary_stats.total_photos} ảnh lỗi thực tế theo từng mã hàng:`,
      albumUrl,
    ].join('\n');
  };

  const handleCopyImageToClipboard = async () => {
    if (!exportPngBlob) return;
    try {
      if (!canCopyImageToClipboard) {
        setCopyFeedback({
          type: 'warn',
          text: 'Trình duyệt chặn copy ảnh trực tiếp trên HTTP — hãy bấm "Tải file PNG" bên dưới.',
        });
        return;
      }
      await navigator.clipboard.write([
        new ClipboardItem({ 'image/png': exportPngBlob }),
      ]);
      const msg = '✓ Đã copy Ảnh bảng báo cáo vào Clipboard! Mở Zalo bấm Ctrl+V gửi ngay.';
      setCopyFeedback({ type: 'ok', text: msg });
      toast.success('Đã copy ảnh bảng báo cáo vào Clipboard.');
    } catch {
      setCopyFeedback({
        type: 'warn',
        text: 'Trình duyệt chặn copy ảnh trực tiếp — hãy bấm "Tải file PNG" bên dưới.',
      });
    }
  };

  const handleCopyZaloAlbumMessage = async () => {
    if (!currentReport) return;
    const msg = buildZaloAlbumMessage(currentReport);
    const copied = await copyTextToClipboard(msg, zaloMsgTextareaRef.current);
    if (copied) {
      setCopyFeedback({
        type: 'ok',
        text: '✓ Đã copy Tin nhắn tóm tắt + Link Album Ảnh Zalo vào Clipboard! Mở Zalo bấm Ctrl+V để gửi.',
      });
      toast.success('Đã copy tin nhắn + link Album Zalo.');
    } else {
      zaloMsgTextareaRef.current?.focus({ preventScroll: true });
      zaloMsgTextareaRef.current?.select();
      setCopyFeedback({
        type: 'warn',
        text: 'Trình duyệt không cho copy tự động — nội dung bên trên đã được bôi đen, hãy bấm Ctrl+C.',
      });
      toast.warning('Hãy bấm Ctrl+C để copy tin nhắn + link Album vừa chọn.');
    }
  };

  // Thống kê nháp trực tiếp trên màn hình (không cộng trùng % Xử lý các dòng con cùng 1 SP)
  const liveTotals = lines.reduce(
    (acc, line) => {
      const ev = Number(line.evaluated_qty) || 0;
      acc.evaluated += ev;
      if (!line.is_100_pass) {
        const lineScrap = line.defect_rows.reduce(
          (s, r) => s + (r.disposition === 'SCRAP' ? Number(r.qty) || 0 : 0),
          0,
        );
        const lineMaxRework = line.defect_rows.reduce(
          (m, r) =>
            r.disposition === 'REWORK' ? Math.max(m, Number(r.qty) || 0) : m,
          0,
        );
        acc.scrap += lineScrap;
        acc.rework += Math.min(lineMaxRework, Math.max(0, ev - lineScrap));
      }
      acc.photos += line.defect_rows.reduce(
        (s, r) => s + r.attachments.length + r.pendingPhotos.length,
        0,
      );
      return acc;
    },
    { evaluated: 0, scrap: 0, rework: 0, photos: 0 },
  );

  const livePass = Math.max(
    0,
    liveTotals.evaluated - liveTotals.scrap - liveTotals.rework,
  );
  const selectedTrayCount = trayItems.filter((t) => t.selected).length;
  const isNotesVisible = showReportNotes || reportNotes.length > 0;
  const hasMoreHeaderItems = Boolean(
    (currentReport && isEditable) ||
      (currentReport && !currentReport.is_editable_now && canUnlock) ||
      (canProposeProduct && onToggleProposeForm),
  );

  // Tính row index tuần tự cho useTableKeyboardNav (Product header row + Defect sub-rows)
  let navRowSeq = 0;

  return (
    <div className="w-full space-y-3.5">
      <ReportContextNotice
        ready={contextGuard.ready}
        loadError={contextGuard.loadError}
        onRetry={contextGuard.reload}
      />
      {statusMsg && (
        <div
          role={statusMsg.type === 'err' ? 'alert' : 'status'}
          className="px-3 py-2.5 rounded-xl border text-xs font-medium flex items-center justify-between gap-3"
          style={
            statusMsg.type === 'ok'
              ? {
                  backgroundColor: 'var(--vico-success-soft)',
                  borderColor: 'var(--vico-success)',
                  color: 'var(--vico-success-text)',
                }
              : {
                  backgroundColor: 'var(--vico-danger-soft)',
                  borderColor: 'var(--vico-danger)',
                  color: 'var(--vico-danger-text)',
                }
          }
        >
          <span className="flex items-center gap-2 min-w-0">
            {statusMsg.type === 'ok' && (
              <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
            )}
            <span className="break-words">
              {statusMsg.text}
              {statusMsg.type === 'err' && <ErrorHelpLink message={statusMsg.text} />}
            </span>
          </span>
          <button
            type="button"
            tabIndex={-1}
            onClick={() => setStatusMsg(null)}
            className="vico-hit underline font-semibold shrink-0"
          >
            Đóng
          </button>
        </div>
      )}

      {!currentReport &&
      selectedWorkshop &&
      selectedWorkshop.default_form_code !== 'BM.KTCN.04.03' ? (
        <div
          className="border rounded-xl p-4 text-sm"
          style={{
            backgroundColor: 'var(--vico-bg-surface)',
            borderColor: 'var(--vico-border)',
            color: 'var(--vico-text-secondary)',
          }}
        >
          Phân xưởng <strong>{selectedWorkshop.name}</strong> sử dụng biểu mẫu{' '}
          <code className="font-semibold" style={{ color: 'var(--vico-primary-text)' }}>
            {selectedWorkshop.default_form_code}
          </code>
          .
        </div>
      ) : (
        <div className="space-y-3.5">
          <input
            ref={trayInputRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files) {
                addFilesToTray(e.target.files);
                e.target.value = '';
              }
            }}
          />

          {/* 1. KHAY ẢNH TẠM PHÍA TRÊN (CHỈ HIỆN KHI ĐÃ CÓ ẢNH) */}
          {trayItems.length > 0 && (
            <div
              onPaste={(e) => {
                if (!isEditable) return;
                const files = Array.from(e.clipboardData.files).filter((f) =>
                  f.type.startsWith('image/'),
                );
                if (files.length > 0) {
                  e.preventDefault();
                  addFilesToTray(files);
                }
              }}
              onDragOver={(e) => {
                if (!isEditable) return;
                if (!e.dataTransfer.types.includes(TRAY_DRAG_MIME)) {
                  e.preventDefault();
                }
              }}
              onDrop={(e) => {
                if (!isEditable) return;
                if (e.dataTransfer.types.includes(TRAY_DRAG_MIME)) return;
                e.preventDefault();
                if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                  addFilesToTray(e.dataTransfer.files);
                }
              }}
              tabIndex={0}
              className="max-w-full overflow-hidden rounded-xl border px-3 sm:px-3.5 py-2.5 space-y-2 sticky top-2 z-20"
              style={{
                backgroundColor: 'var(--vico-bg-surface)',
                borderColor: 'var(--vico-primary)',
                boxShadow: 'var(--vico-shadow-md)',
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span
                  className="font-bold text-[13px] inline-flex items-center gap-1.5"
                  style={{ color: 'var(--vico-text-primary)' }}
                >
                  <Upload
                    className="w-4 h-4 shrink-0"
                    style={{ color: 'var(--vico-primary-text)' }}
                    aria-hidden="true"
                  />
                  Khay ảnh tạm ({trayItems.length})
                </span>

                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <button
                    type="button"
                    disabled={!isEditable}
                    onClick={() => trayInputRef.current?.click()}
                    className="vico-btn-secondary min-h-[40px] lg:min-h-0 lg:h-8 px-2.5 rounded-lg font-medium inline-flex items-center gap-1.5"
                  >
                    <ImagePlus
                      className="w-3.5 h-3.5"
                      style={{ color: 'var(--vico-primary-text)' }}
                      aria-hidden="true"
                    />
                    <span>+ Thêm ảnh</span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      setTrayItems((prev) => prev.map((t) => ({ ...t, selected: true })))
                    }
                    className="vico-btn-secondary min-h-[40px] lg:min-h-0 lg:h-8 px-2.5 rounded-lg font-medium"
                  >
                    Chọn hết
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setTrayItems((prev) =>
                        prev.map((t) => ({ ...t, selected: false })),
                      )
                    }
                    className="vico-btn-secondary min-h-[40px] lg:min-h-0 lg:h-8 px-2.5 rounded-lg font-medium"
                  >
                    Bỏ chọn
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      removeTrayItemsByUid(new Set(trayItems.map((t) => t.uid)))
                    }
                    className="vico-btn-secondary min-h-[40px] lg:min-h-0 lg:h-8 px-2.5 rounded-lg font-medium"
                  >
                    Dọn khay
                  </button>

                  <button
                    type="button"
                    disabled={!isEditable || selectedTrayCount === 0 || uploadingPhotos}
                    onClick={handleAssignSelectedTrayPhotos}
                    className="vico-btn-primary min-h-[40px] lg:min-h-0 lg:h-8 px-3 rounded-lg font-semibold inline-flex items-center gap-1.5"
                  >
                    <ImagePlus className="w-3.5 h-3.5" aria-hidden="true" />
                    {uploadingPhotos
                      ? 'Đang gắn ảnh...'
                      : `Gắn ${selectedTrayCount} ảnh vào dòng đang chọn`}
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-2 overflow-x-auto pb-1 pt-0.5">
                {trayItems.map((item) => (
                  <div
                    key={item.uid}
                    draggable={isEditable}
                    onDragStart={(e) => {
                      const selectedUids = trayItems
                        .filter((t) => t.selected)
                        .map((t) => t.uid);
                      const dragUids =
                        item.selected && selectedUids.length > 0
                          ? selectedUids
                          : [item.uid];
                      e.dataTransfer.setData(TRAY_DRAG_MIME, JSON.stringify(dragUids));
                      e.dataTransfer.effectAllowed = 'move';
                    }}
                    onClick={() =>
                      setTrayItems((prev) =>
                        prev.map((t) =>
                          t.uid === item.uid ? { ...t, selected: !t.selected } : t,
                        ),
                      )
                    }
                    title={`${item.file.name} — Bấm để chọn hoặc kéo thả xuống dòng lỗi`}
                    className="relative shrink-0 w-16 h-16 lg:w-14 lg:h-14 rounded-lg overflow-hidden cursor-pointer select-none transition"
                    style={{
                      backgroundColor: 'var(--vico-bg-surface)',
                      border: item.selected
                        ? '2px solid var(--vico-primary)'
                        : '1px solid var(--vico-border)',
                      opacity: item.selected ? 1 : 0.88,
                    }}
                  >
                    <img
                      src={item.previewUrl}
                      alt={item.file.name}
                      className="w-full h-full object-cover pointer-events-none"
                    />
                    {item.selected && (
                      <span
                        className="absolute top-1 right-1 text-white rounded-full p-0.5"
                        style={{ backgroundColor: 'var(--vico-primary)' }}
                      >
                        <Check className="w-2.5 h-2.5" aria-hidden="true" />
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Portals Header Badge & Actions */}
          {headerBadgeEl &&
            createPortal(
              <>
                {currentReport ? (
                  !currentReport.is_editable_now ? (
                    <span
                      className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11.5px] font-medium"
                      style={{
                        backgroundColor: 'var(--vico-bg-muted)',
                        color: 'var(--vico-text-muted)',
                      }}
                    >
                      <Lock className="w-3 h-3" aria-hidden="true" />
                      Đã khóa sửa
                    </span>
                  ) : readOnlyView || !canEditReport ? (
                    <span
                      className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11.5px] font-medium"
                      style={{
                        backgroundColor: 'var(--vico-info-soft)',
                        color: 'var(--vico-info-text)',
                      }}
                    >
                      <Eye className="w-3 h-3" aria-hidden="true" />
                      Chỉ đọc
                    </span>
                  ) : (
                    <span
                      className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11.5px] font-medium"
                      style={{
                        backgroundColor: 'var(--vico-success-soft)',
                        color: 'var(--vico-success-text)',
                      }}
                    >
                      <span
                        aria-hidden="true"
                        className="w-1.5 h-1.5 rounded-full"
                        style={{ backgroundColor: 'var(--vico-success)' }}
                      />
                      Đang mở sửa (&lt;24h)
                    </span>
                  )
                ) : (
                  <span
                    className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11.5px] font-medium"
                    style={{
                      backgroundColor: 'var(--vico-warning-soft)',
                      color: 'var(--vico-warning-text)',
                    }}
                  >
                    <span
                      aria-hidden="true"
                      className="w-1.5 h-1.5 rounded-full"
                      style={{ backgroundColor: 'var(--vico-warning)' }}
                    />
                    Bản nháp mới
                  </span>
                )}
              </>,
              headerBadgeEl,
            )}

          {headerActionsEl &&
            createPortal(
              <>
                {hasMoreHeaderItems && (
                  <div className="relative" ref={moreMenuRef}>
                    <button
                      type="button"
                      onClick={() => setMoreMenuOpen((v) => !v)}
                      aria-expanded={moreMenuOpen}
                      className="vico-btn-secondary min-h-[44px] lg:min-h-0 lg:h-9 px-3 rounded-lg text-[13px] font-medium inline-flex items-center gap-1"
                    >
                      <span>Thao tác khác</span>
                      <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>

                    {moreMenuOpen && (
                      <div
                        role="menu"
                        className="absolute right-0 mt-1.5 w-60 max-w-[calc(100vw-2rem)] rounded-xl border p-2 z-40 space-y-1.5"
                        style={{
                          backgroundColor: 'var(--vico-bg-surface)',
                          borderColor: 'var(--vico-border)',
                          boxShadow: 'var(--vico-shadow-md)',
                        }}
                      >
                        {currentReport && isEditable && (
                          <div>
                            <ShiftMoveControl
                              compact
                              reportId={currentReport.id}
                              reportDate={currentReport.report_date}
                              shiftCode={currentReport.shift_code}
                              shiftOptions={shiftOptions}
                              onMoved={(res) => {
                                setCurrentReport({
                                  ...currentReport,
                                  report_date: res.report_date,
                                  shift_code: res.shift_code,
                                  shift_label: res.shift_label,
                                });
                                onShiftContextChange(res.report_date, res.shift_code);
                                const msg = `Đã chuyển phiếu sang ${res.shift_label}.`;
                                setStatusMsg({ type: 'ok', text: msg });
                                toast.success(msg);
                                setMoreMenuOpen(false);
                              }}
                            />
                          </div>
                        )}

                        {currentReport &&
                          !currentReport.is_editable_now &&
                          canUnlock && (
                            <button
                              type="button"
                              onClick={() => {
                                setMoreMenuOpen(false);
                                setConfirmState({ kind: 'unlock' });
                              }}
                              className="w-full h-8 px-2.5 rounded-lg text-xs font-medium flex items-center gap-2 text-left transition hover:opacity-85"
                              style={{
                                backgroundColor: 'var(--vico-warning-soft)',
                                color: 'var(--vico-warning-text)',
                              }}
                            >
                              <Unlock className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Mở khóa 24h</span>
                            </button>
                          )}

                        {canProposeProduct && onToggleProposeForm && (
                          <button
                            type="button"
                            onClick={() => {
                              onToggleProposeForm();
                              setMoreMenuOpen(false);
                            }}
                            className="w-full h-8 px-2.5 rounded-lg text-xs font-medium flex items-center gap-2 text-left transition hover:opacity-85"
                            style={{
                              backgroundColor: showProposeForm
                                ? 'var(--vico-primary-soft)'
                                : 'var(--vico-bg-elevated)',
                              color: showProposeForm
                                ? 'var(--vico-primary-text)'
                                : 'var(--vico-text-primary)',
                            }}
                          >
                            <PlusCircle className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>+ Đề xuất SP mới</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {currentReport && (
                  <button
                    type="button"
                    onClick={openExportModal}
                    disabled={saving}
                    title={saving ? 'Đang lưu báo cáo, vui lòng đợi xong rồi xuất ảnh' : undefined}
                    className="vico-btn-secondary min-h-[44px] lg:min-h-0 lg:h-9 text-[13px] font-medium px-3.5 rounded-lg flex items-center gap-1.5 disabled:opacity-60 disabled:cursor-wait"
                  >
                    <Camera className="w-4 h-4" aria-hidden="true" />
                    <span>{saving ? 'Đang lưu…' : 'Xuất ảnh gửi Zalo'}</span>
                  </button>
                )}

                {readOnlyView && currentReport && canEditReport && onEnterEditMode ? (
                  <button
                    type="button"
                    onClick={onEnterEditMode}
                    className="vico-btn-primary min-h-[44px] lg:min-h-0 lg:h-9 text-[13px] font-semibold px-4 rounded-lg flex items-center gap-1.5"
                  >
                    <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Sửa nội dung</span>
                  </button>
                ) : (
                  isEditable && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={saveReportInternal}
                      className="vico-btn-primary min-h-[44px] lg:min-h-0 lg:h-9 text-[13px] font-semibold px-4 rounded-lg flex items-center gap-1.5"
                    >
                      <Save className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>
                        {saving
                          ? 'Đang lưu...'
                          : currentReport
                            ? 'Cập nhật báo cáo'
                            : 'Lưu báo cáo ngày'}
                      </span>
                    </button>
                  )
                )}
              </>,
              headerActionsEl,
            )}

          {currentReport && !currentReport.is_editable_now && canUnlock && (
            <div
              className="rounded-xl p-2.5 border flex flex-wrap items-center justify-between gap-2 text-xs"
              style={{
                backgroundColor: 'var(--vico-warning-soft)',
                borderColor: 'var(--vico-warning)',
                color: 'var(--vico-warning-text)',
              }}
            >
              <span className="flex items-center gap-1.5 font-medium">
                <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                Phiếu ngày {formatDateVn(currentReport.report_date)} đã quá hạn sửa 24h.
              </span>
              <button
                type="button"
                onClick={() => setConfirmState({ kind: 'unlock' })}
                className="vico-btn-secondary h-7 px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1"
              >
                <Unlock className="w-3.5 h-3.5" aria-hidden="true" />
                Mở khóa 24h
              </button>
            </div>
          )}

          {/* 2. KHUNG BÁO CÁO NGÀY BM.KTCN.04.03 CHUẨN VÒNG 2 (1040px, 0px CUỘN NGANG) */}
          <div
            ref={gridContainerRef}
            onKeyDown={handleTableKeyDown}
            className="rounded-xl border overflow-hidden"
            style={{
              backgroundColor: 'var(--vico-bg-surface)',
              borderColor: 'var(--vico-border)',
              boxShadow: 'var(--vico-shadow-sm)',
            }}
          >
            {/* Header Tóm tắt số liệu & Album Zalo */}
            <div
              className="border-b px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
              style={{
                backgroundColor: 'var(--vico-bg-elevated)',
                borderColor: 'var(--vico-border)',
              }}
            >
              <div
                className="flex flex-wrap items-center gap-y-1 gap-x-3"
                style={{ color: 'var(--vico-text-secondary)' }}
              >
                <span className="font-bold text-[13px]" style={{ color: 'var(--vico-text-primary)' }}>
                  Chi tiết sản phẩm ({lines.length})
                </span>
                <span>
                  Đánh giá:{' '}
                  <strong className="font-semibold tabular-nums" style={{ color: 'var(--vico-text-primary)' }}>
                    {liveTotals.evaluated}
                  </strong>
                </span>
                <span>
                  Đạt:{' '}
                  <strong className="font-semibold tabular-nums" style={{ color: 'var(--vico-success-text)' }}>
                    {livePass} ({formatPct(livePass, liveTotals.evaluated)})
                  </strong>
                </span>
                <span>
                  Xử lý:{' '}
                  <strong className="font-semibold tabular-nums" style={{ color: 'var(--vico-warning-text)' }}>
                    {liveTotals.rework} ({formatPct(liveTotals.rework, liveTotals.evaluated)})
                  </strong>
                </span>
                <span>
                  Hủy:{' '}
                  <strong className="font-semibold tabular-nums" style={{ color: 'var(--vico-danger-text)' }}>
                    {liveTotals.scrap} ({formatPct(liveTotals.scrap, liveTotals.evaluated)})
                  </strong>
                </span>
                {liveTotals.photos > 0 && (
                  <span>
                    Ảnh:{' '}
                    <strong className="font-semibold tabular-nums" style={{ color: 'var(--vico-text-primary)' }}>
                      {liveTotals.photos}
                    </strong>
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {currentReport && currentReport.summary_stats.total_photos > 0 && (
                  <a
                    href={`/?album=${currentReport.album_share_token}`}
                    target="_blank"
                    rel="noreferrer"
                    className="min-h-[44px] sm:min-h-0 hover:underline font-semibold inline-flex items-center gap-1 px-1"
                    style={{ color: 'var(--vico-primary-text)' }}
                  >
                    <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                    Mở Album Zalo ({currentReport.summary_stats.total_photos} ảnh)
                  </a>
                )}

                {isEditable && trayItems.length === 0 && (
                  <button
                    type="button"
                    onClick={() => trayInputRef.current?.click()}
                    className="vico-btn-secondary min-h-[44px] lg:min-h-0 lg:h-8 px-2.5 rounded-lg font-medium inline-flex items-center gap-1.5"
                  >
                    <ImagePlus
                      className="w-3.5 h-3.5"
                      style={{ color: 'var(--vico-primary-text)' }}
                      aria-hidden="true"
                    />
                    <span>+ Tải nhiều ảnh</span>
                  </button>
                )}
              </div>
            </div>

            {/* Danh sách từng Sản phẩm (Product Header Row 36px + Defect Sub-rows 36px) */}
            <div className="p-3 space-y-2.5">
              {lines.map((line, lineIdx) => {
                const prod = findProductInfo(line.product_id);
                const evQty = Number(line.evaluated_qty) || 0;
                const totalScrapOfLine = line.is_100_pass
                  ? 0
                  : line.defect_rows.reduce(
                      (sum, r) =>
                        sum + (r.disposition === 'SCRAP' ? Number(r.qty) || 0 : 0),
                      0,
                    );
                const maxReworkOfLine = line.is_100_pass
                  ? 0
                  : line.defect_rows.reduce(
                      (m, r) =>
                        r.disposition === 'REWORK' ? Math.max(m, Number(r.qty) || 0) : m,
                      0,
                    );
                const netLinePass = line.is_100_pass
                  ? evQty
                  : Math.max(0, evQty - totalScrapOfLine - maxReworkOfLine);

                const headerNavRow = navRowSeq++;
                const defectHints = remainingDefectHints(line, line.previous?.defects).filter((h) =>
                  defectTypes.some((dt) => dt.id === h.defect_type_id),
                );

                return (
                  <div
                    key={line.uid}
                    className="border rounded-xl overflow-visible"
                    style={{
                      backgroundColor: 'var(--vico-bg-surface)',
                      borderColor: 'var(--vico-border)',
                    }}
                  >
                    {/* PRODUCT HEADER ROW (~36px trên lg+, card dọc thoáng trên mobile/tablet) */}
                    <div
                      className="min-h-[36px] p-3 lg:px-3 lg:py-1 border-b flex flex-wrap lg:flex-nowrap items-center gap-2.5 lg:gap-2 text-xs rounded-t-xl"
                      style={{
                        backgroundColor: 'var(--vico-bg-elevated)',
                        borderColor: 'var(--vico-border)',
                      }}
                    >
                      <span
                        className="shrink-0 w-6 text-[12px] font-bold tabular-nums"
                        style={{ color: 'var(--vico-primary-text)' }}
                      >
                        #{lineIdx + 1}
                      </span>

                      <div className="w-full sm:w-auto sm:flex-1 sm:min-w-[180px]" data-nav-row={headerNavRow} data-nav-col="product">
                        <select
                          aria-label={`Chọn sản phẩm dòng ${lineIdx + 1}`}
                          disabled={!isEditable}
                          value={line.product_id}
                          onChange={(e) => {
                            const newProdId = Number(e.target.value);
                            setLines((prev) =>
                              prev.map((l) =>
                                l.uid === line.uid
                                  ? { ...l, product_id: newProdId, previous: undefined }
                                  : l,
                              ),
                            );
                          }}
                          className="w-full min-h-[44px] lg:min-h-0 lg:h-[28px] border rounded-md px-2 text-xs font-semibold focus:outline-none"
                          style={{
                            backgroundColor: 'var(--vico-bg-surface)',
                            borderColor: 'var(--vico-border-strong)',
                            color: 'var(--vico-text-primary)',
                          }}
                        >
                          {prod &&
                            !activeProducts.some((ap) => ap.id === prod.id) && (
                              <option value={prod.id}>
                                {prod.name} ({prod.code}) [Lịch sử]
                              </option>
                            )}
                          {activeProducts.map((ap) => (
                            <option key={ap.id} value={ap.id}>
                              {ap.name} ({ap.code})
                            </option>
                          ))}
                        </select>
                      </div>

                      <div
                        className="text-[11px] whitespace-normal break-words leading-snug lg:max-w-[260px]"
                        style={{ color: 'var(--vico-text-muted)' }}
                        title={`Khách hàng: ${prod?.customer?.name || prod?.customer?.code || '—'} · Mác thép: ${prod?.steel_grade || '—'}`}
                      >
                        {prod?.customer?.code || prod?.customer?.name || '—'} · {prod?.steel_grade || '—'}
                      </div>

                      <div
                        className="flex items-center gap-1.5 lg:gap-1 shrink-0"
                        data-nav-row={headerNavRow}
                        data-nav-col="eval_qty"
                      >
                        <span className="font-semibold text-[11px]" style={{ color: 'var(--vico-text-secondary)' }}>
                          SL đánh giá:
                        </span>
                        <input
                          type="number"
                          min={1}
                          aria-label={`SL đánh giá sản phẩm ${lineIdx + 1}`}
                          data-eval-qty={line.uid}
                          disabled={!isEditable}
                          value={line.evaluated_qty || ''}
                          onChange={(e) => {
                            const val = Math.max(0, Number(e.target.value) || 0);
                            setLines((prev) =>
                              prev.map((l) =>
                                l.uid === line.uid ? { ...l, evaluated_qty: val } : l,
                              ),
                            );
                          }}
                          className="min-h-[44px] lg:min-h-0 lg:h-[28px] w-20 lg:w-14 border rounded-md px-1.5 text-xs font-semibold text-center tabular-nums focus:outline-none"
                          style={{
                            backgroundColor: 'var(--vico-bg-surface)',
                            borderColor: 'var(--vico-border-strong)',
                            color: 'var(--vico-text-primary)',
                          }}
                        />
                        {isEditable && line.previous && (
                          <span
                            className="text-[11px] tabular-nums whitespace-nowrap"
                            style={{ color: 'var(--vico-text-muted)' }}
                          >
                            trước: {line.previous.evaluated_qty}
                          </span>
                        )}
                      </div>

                      <span
                        className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold tabular-nums"
                        style={{
                          backgroundColor: 'var(--vico-success-soft)',
                          color: 'var(--vico-success-text)',
                        }}
                      >
                        <span
                          aria-hidden="true"
                          className="w-1.5 h-1.5 rounded-full"
                          style={{ backgroundColor: 'var(--vico-success)' }}
                        />
                        Đạt: {netLinePass} ({formatPct(netLinePass, evQty)})
                      </span>

                      <label
                        className="min-h-[44px] lg:min-h-0 lg:h-[28px] shrink-0 inline-flex items-center gap-1.5 lg:gap-1 cursor-pointer select-none border px-3 lg:px-2 rounded-md text-[11.5px] font-medium"
                        style={{
                          backgroundColor: 'var(--vico-bg-surface)',
                          borderColor: 'var(--vico-border-strong)',
                          color: 'var(--vico-text-primary)',
                        }}
                      >
                        <input
                          type="checkbox"
                          disabled={!isEditable}
                          checked={line.is_100_pass}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setLines((prev) =>
                              prev.map((l) =>
                                l.uid === line.uid
                                  ? {
                                      ...l,
                                      is_100_pass: checked,
                                      defect_rows:
                                        l.defect_rows.length > 0
                                          ? l.defect_rows
                                          : [createEmptyDefectRow()],
                                    }
                                  : l,
                              ),
                            );
                          }}
                          className="rounded"
                        />
                        <span>Đạt 100%</span>
                      </label>

                      <div className="ml-auto flex items-center gap-1.5 lg:gap-1 shrink-0 relative" data-bm0403-line-menu>
                        {isEditable && !line.is_100_pass && (
                          <button
                            type="button"
                            tabIndex={-1}
                            onClick={() => {
                              const newRow = createEmptyDefectRow();
                              setLines((prev) =>
                                prev.map((l) =>
                                  l.uid === line.uid
                                    ? { ...l, defect_rows: [...l.defect_rows, newRow] }
                                    : l,
                                ),
                              );
                              setTargetRowUid(newRow.uid);
                            }}
                            className="vico-btn-secondary min-h-[44px] lg:min-h-0 lg:h-[28px] px-3 lg:px-2 rounded-md text-[11.5px] font-semibold inline-flex items-center gap-1"
                          >
                            <Plus
                              className="w-3 h-3"
                              style={{ color: 'var(--vico-primary-text)' }}
                              aria-hidden="true"
                            />
                            <span>Lỗi</span>
                          </button>
                        )}

                        {isEditable && lines.length > 1 && (
                          <>
                            <button
                              type="button"
                              tabIndex={-1}
                              aria-label={`Tùy chọn sản phẩm dòng ${lineIdx + 1}`}
                              onClick={() =>
                                setOpenLineMenuUid((cur) => (cur === line.uid ? null : line.uid))
                              }
                              className="vico-btn-secondary min-h-[44px] min-w-[44px] lg:min-h-0 lg:min-w-0 lg:h-[28px] lg:w-[28px] rounded-md inline-flex items-center justify-center"
                            >
                              <MoreHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>

                            {openLineMenuUid === line.uid && (
                              <div
                                role="menu"
                                className="absolute right-0 top-8 w-44 rounded-xl border p-1.5 z-30"
                                style={{
                                  backgroundColor: 'var(--vico-bg-surface)',
                                  borderColor: 'var(--vico-border)',
                                  boxShadow: 'var(--vico-shadow-md)',
                                }}
                              >
                                <button
                                  type="button"
                                  tabIndex={-1}
                                  onClick={() => requestDeleteLine(line, lineIdx + 1)}
                                  className="vico-btn-destructive w-full h-8 px-2.5 rounded-lg text-xs font-semibold flex items-center gap-1.5"
                                >
                                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>Xóa sản phẩm #{lineIdx + 1}</span>
                                </button>
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    </div>

                    {isEditable && defectHints.length > 0 && (
                      <div
                        className="px-3 py-1.5 border-b flex flex-wrap items-center gap-1.5 text-[11.5px]"
                        style={{ borderColor: 'var(--vico-border)' }}
                      >
                        <span style={{ color: 'var(--vico-text-muted)' }}>Lỗi lần trước:</span>
                        {defectHints.map((h) => (
                          <button
                            key={`${h.defect_type_id}_${h.disposition}`}
                            type="button"
                            tabIndex={-1}
                            onClick={() => handleAddDefectHint(line, h)}
                            className="vico-btn-secondary min-h-[44px] lg:min-h-0 lg:h-[26px] px-3 lg:px-2 rounded-md font-medium inline-flex items-center gap-1"
                          >
                            <Plus className="w-3 h-3" aria-hidden="true" />
                            <span>
                              {h.name} · {h.disposition === 'SCRAP' ? 'Hủy' : 'Xử lý'}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}

                    {/* DEFECT SUB-ROWS (~36px) hoặc Lô Đạt 100% */}
                    {line.is_100_pass ? (
                      <div
                        onDragOver={(e) => {
                          if (isEditable) e.preventDefault();
                        }}
                        onDrop={(e) => {
                          if (!isEditable || !line.defect_rows[0]) return;
                          e.preventDefault();
                          const firstRowUid = line.defect_rows[0].uid;
                          const rawTrayUids = e.dataTransfer.getData(TRAY_DRAG_MIME);
                          if (rawTrayUids) {
                            try {
                              const parsed = JSON.parse(rawTrayUids) as string[];
                              if (Array.isArray(parsed) && parsed.length > 0) {
                                handleAssignTrayUidsToRow(line.uid, firstRowUid, parsed);
                                return;
                              }
                            } catch {
                              // ignore invalid drag payload
                            }
                          }
                          if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                            const imgs = Array.from(e.dataTransfer.files).filter((f) =>
                              f.type.startsWith('image/'),
                            );
                            if (imgs.length > 0) {
                              movePhotosIntoRow(
                                line.uid,
                                firstRowUid,
                                imgs.map((file) => ({ file })),
                              );
                            }
                          }
                        }}
                        className="min-h-[36px] p-3 lg:px-3 lg:py-1 flex flex-wrap items-center justify-between gap-2 text-xs rounded-b-xl"
                        style={{
                          backgroundColor: 'var(--vico-bg-surface)',
                          color: 'var(--vico-text-secondary)',
                        }}
                      >
                        <span className="font-medium flex items-center gap-1.5 pl-0 lg:pl-4">
                          <CheckCircle2
                            className="w-4 h-4 shrink-0"
                            style={{ color: 'var(--vico-success)' }}
                            aria-hidden="true"
                          />
                          <span>
                            Lô hàng đạt 100%:{' '}
                            <strong className="tabular-nums" style={{ color: 'var(--vico-text-primary)' }}>
                              {evQty}/{evQty} SP
                            </strong>{' '}
                            · Xử lý: 0 · Hủy: 0
                          </span>
                        </span>
                        <input
                          type="text"
                          disabled={!isEditable}
                          placeholder="Ghi chú lô hàng (tùy chọn)..."
                          value={line.note}
                          onChange={(e) =>
                            setLines((prev) =>
                              prev.map((l) =>
                                l.uid === line.uid ? { ...l, note: e.target.value } : l,
                              ),
                            )
                          }
                          className="min-h-[44px] lg:min-h-0 lg:h-[28px] border rounded-md px-2 text-xs w-full sm:w-72 focus:outline-none"
                          style={{
                            backgroundColor: 'var(--vico-bg-surface)',
                            borderColor: 'var(--vico-border-strong)',
                            color: 'var(--vico-text-primary)',
                          }}
                        />
                      </div>
                    ) : (
                      <div className="divide-y" style={{ borderColor: 'var(--vico-border)' }}>
                        {line.defect_rows.map((row) => {
                          const isTarget = targetRowUid === row.uid;
                          const isScrap = row.disposition === 'SCRAP';
                          const rowQty = Number(row.qty) || 0;
                          const subNavRow = navRowSeq++;
                          const savedPhotoCount = currentReport ? row.attachments.length : 0;
                          const totalRowPhotos = savedPhotoCount + row.pendingPhotos.length;
                          const usePhotoGalleryRow = totalRowPhotos > 2;

                          const renderRowThumbnails = (sizeClass: string) => (
                            <>
                              {row.attachments.map((att, attIdx) => (
                                <div
                                  key={`att_${att.id}`}
                                  onClick={(ev) => {
                                    ev.stopPropagation();
                                    openRowPhotoLightbox(line, row, attIdx);
                                  }}
                                  className={`relative group ${sizeClass} rounded overflow-hidden border cursor-zoom-in shrink-0`}
                                  style={{
                                    borderColor: 'var(--vico-border-strong)',
                                    backgroundColor: 'var(--vico-bg-surface)',
                                  }}
                                  title={`${att.original_filename} — Bấm để phóng to`}
                                >
                                  {currentReport && (
                                    <img
                                      src={`${API_BASE}/api/reports/public-album/${currentReport.album_share_token}/photos/${att.id}?k=${currentReport.album_photo_key}`}
                                      alt={att.original_filename}
                                      className="w-full h-full object-cover"
                                    />
                                  )}
                                  {isEditable && (
                                    <button
                                      type="button"
                                      tabIndex={-1}
                                      aria-label="Xóa ảnh đính kèm"
                                      onClick={(ev) => {
                                        ev.stopPropagation();
                                        setConfirmState({
                                          kind: 'delete_photo',
                                          lineUid: line.uid,
                                          rowUid: row.uid,
                                          attachmentId: att.id,
                                          filename: att.original_filename,
                                        });
                                      }}
                                      className="absolute top-0 right-0 z-10 min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 inline-flex items-center justify-center bg-slate-900/75 text-white rounded-bl sm:p-0.5 opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 transition"
                                    >
                                      <X className="w-2.5 h-2.5" aria-hidden="true" />
                                    </button>
                                  )}
                                </div>
                              ))}

                              {row.pendingPhotos.map((p, pendIdx) => (
                                <div
                                  key={p.uid}
                                  onClick={(ev) => {
                                    ev.stopPropagation();
                                    const offset = currentReport ? row.attachments.length : 0;
                                    openRowPhotoLightbox(line, row, offset + pendIdx);
                                  }}
                                  className={`relative group ${sizeClass} rounded overflow-hidden border border-dashed cursor-zoom-in shrink-0`}
                                  style={{
                                    borderColor: 'var(--vico-primary)',
                                    backgroundColor: 'var(--vico-bg-surface)',
                                  }}
                                  title={`${p.file.name} — Bấm để phóng to (Sẽ tải lên khi Lưu báo cáo)`}
                                >
                                  <img
                                    src={p.previewUrl}
                                    alt={p.file.name}
                                    className="w-full h-full object-cover"
                                  />
                                  {isEditable && (
                                    <button
                                      type="button"
                                      tabIndex={-1}
                                      aria-label="Gỡ ảnh chờ tải lên"
                                      onClick={(ev) => {
                                        ev.stopPropagation();
                                        handleRemovePendingPhoto(line.uid, row.uid, p.uid);
                                      }}
                                      className="absolute top-0 right-0 z-10 min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 inline-flex items-center justify-center bg-slate-900/75 text-white rounded-bl sm:p-0.5 opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 transition"
                                    >
                                      <X className="w-2.5 h-2.5" aria-hidden="true" />
                                    </button>
                                  )}
                                </div>
                              ))}
                            </>
                          );

                          return (
                            <div
                              key={row.uid}
                              onClick={() => setTargetRowUid(row.uid)}
                              onPaste={(e) => {
                                if (!isEditable) return;
                                const files = Array.from(e.clipboardData.files).filter((f) =>
                                  f.type.startsWith('image/'),
                                );
                                if (files.length > 0) {
                                  e.preventDefault();
                                  movePhotosIntoRow(
                                    line.uid,
                                    row.uid,
                                    files.map((file) => ({ file })),
                                  );
                                }
                              }}
                              onDragOver={(e) => {
                                if (isEditable) e.preventDefault();
                              }}
                              onDrop={(e) => {
                                if (!isEditable) return;
                                e.preventDefault();
                                const rawTrayUids = e.dataTransfer.getData(TRAY_DRAG_MIME);
                                if (rawTrayUids) {
                                  try {
                                    const parsed = JSON.parse(rawTrayUids) as string[];
                                    if (Array.isArray(parsed) && parsed.length > 0) {
                                      handleAssignTrayUidsToRow(line.uid, row.uid, parsed);
                                      return;
                                    }
                                  } catch {
                                    // ignore invalid drag payload
                                  }
                                }
                                if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                                  const imgs = Array.from(e.dataTransfer.files).filter((f) =>
                                    f.type.startsWith('image/'),
                                  );
                                  if (imgs.length > 0) {
                                    movePhotosIntoRow(
                                      line.uid,
                                      row.uid,
                                      imgs.map((file) => ({ file })),
                                    );
                                  }
                                }
                              }}
                              className="min-h-[36px] p-3 lg:px-3 lg:py-1.5 flex flex-col gap-2 text-xs border-l-2 transition"
                              style={{
                                backgroundColor:
                                  trayItems.length > 0 && isTarget
                                    ? 'var(--vico-primary-soft)'
                                    : 'var(--vico-bg-surface)',
                                borderLeftColor:
                                  trayItems.length > 0 && isTarget
                                    ? 'var(--vico-primary)'
                                    : 'transparent',
                              }}
                            >
                              <div className="flex flex-wrap xl:flex-nowrap items-center gap-2.5 lg:gap-2 min-w-0">
                              {/* Radio chọn dòng nhận ảnh từ Khay ảnh tạm */}
                              <input
                                type="radio"
                                name={`bm0403-photo-target-${currentReport?.id || 'draft'}`}
                                tabIndex={-1}
                                checked={isTarget}
                                onChange={() => setTargetRowUid(row.uid)}
                                onClick={(ev) => ev.stopPropagation()}
                                title="Chọn dòng này nhận ảnh từ Khay ảnh tạm / Ctrl+V"
                                aria-label="Chọn dòng nhận ảnh từ Khay ảnh tạm"
                                className="shrink-0 w-4 h-4 lg:w-3.5 lg:h-3.5 cursor-pointer accent-indigo-600"
                              />

                              {/* Segmented Pill: Xử lý | Hủy */}
                              <div
                                className="shrink-0 min-h-[44px] lg:min-h-0 lg:h-[28px] inline-flex items-center rounded-md border p-0 lg:p-0.5"
                                style={{
                                  backgroundColor: 'var(--vico-bg-elevated)',
                                  borderColor: 'var(--vico-border)',
                                }}
                              >
                                <button
                                  type="button"
                                  tabIndex={-1}
                                  disabled={!isEditable}
                                  onClick={(ev) => {
                                    ev.stopPropagation();
                                    setTargetRowUid(row.uid);
                                    updateRow(line.uid, row.uid, (r) => ({
                                      ...r,
                                      disposition: 'REWORK',
                                    }));
                                  }}
                                  className="min-h-[44px] lg:min-h-0 lg:h-full px-3 lg:px-2 rounded text-[11px] font-semibold transition-colors"
                                  style={
                                    !isScrap
                                      ? {
                                          backgroundColor: 'var(--vico-warning-soft)',
                                          color: 'var(--vico-warning-text)',
                                          border: '1px solid var(--vico-warning)',
                                        }
                                      : {
                                          backgroundColor: 'transparent',
                                          color: 'var(--vico-text-muted)',
                                        }
                                  }
                                >
                                  Xử lý
                                </button>
                                <button
                                  type="button"
                                  tabIndex={-1}
                                  disabled={!isEditable}
                                  onClick={(ev) => {
                                    ev.stopPropagation();
                                    setTargetRowUid(row.uid);
                                    updateRow(line.uid, row.uid, (r) => ({
                                      ...r,
                                      disposition: 'SCRAP',
                                    }));
                                  }}
                                  className="min-h-[44px] lg:min-h-0 lg:h-full px-3 lg:px-2 rounded text-[11px] font-semibold transition-colors"
                                  style={
                                    isScrap
                                      ? {
                                          backgroundColor: 'var(--vico-danger)',
                                          color: '#ffffff',
                                        }
                                      : {
                                          backgroundColor: 'transparent',
                                          color: 'var(--vico-text-muted)',
                                        }
                                  }
                                >
                                  Hủy
                                </button>
                              </div>

                              {/* Số lượng lỗi + % */}
                              <div
                                className="shrink-0 flex items-center gap-1"
                                data-nav-row={subNavRow}
                                data-nav-col="defect_qty"
                              >
                                <span
                                  className="font-medium text-[11px]"
                                  style={{ color: 'var(--vico-text-muted)' }}
                                >
                                  SL:
                                </span>
                                <input
                                  type="number"
                                  min={0}
                                  aria-label="Số lượng lỗi"
                                  data-defect-qty={row.uid}
                                  disabled={!isEditable}
                                  value={row.qty}
                                  onChange={(e) =>
                                    updateRow(line.uid, row.uid, (r) => ({
                                      ...r,
                                      qty: Math.max(0, Number(e.target.value) || 0),
                                    }))
                                  }
                                  className="min-h-[44px] lg:min-h-0 lg:h-[28px] w-20 lg:w-14 border rounded-md px-1.5 text-xs font-semibold text-center tabular-nums focus:outline-none"
                                  style={{
                                    backgroundColor: 'var(--vico-bg-surface)',
                                    borderColor: 'var(--vico-border-strong)',
                                    color: 'var(--vico-text-primary)',
                                  }}
                                />
                                <span
                                  className="text-[11px] min-w-[38px] text-right tabular-nums"
                                  style={{ color: 'var(--vico-text-muted)' }}
                                >
                                  ({formatPct(rowQty, evQty)})
                                </span>
                              </div>

                              {/* Tình trạng lỗi */}
                              <div
                                className="w-full sm:w-auto sm:min-w-[155px] sm:flex-1 min-w-0"
                                data-nav-row={subNavRow}
                                data-nav-col="defect_type"
                              >
                                <select
                                  aria-label="Tình trạng lỗi"
                                  disabled={!isEditable}
                                  value={row.defect_type_id || ''}
                                  onChange={(e) =>
                                    updateRow(line.uid, row.uid, (r) => ({
                                      ...r,
                                      defect_type_id: e.target.value
                                        ? Number(e.target.value)
                                        : null,
                                    }))
                                  }
                                  className="min-h-[44px] lg:min-h-0 lg:h-[28px] w-full border rounded-md px-2 text-xs font-medium focus:outline-none"
                                  style={{
                                    backgroundColor: 'var(--vico-bg-surface)',
                                    borderColor: 'var(--vico-border-strong)',
                                    color: 'var(--vico-text-primary)',
                                  }}
                                >
                                  <option value="">— Chọn tình trạng lỗi —</option>
                                  {defectTypes.map((dt) => (
                                    <option key={dt.id} value={dt.id}>
                                      {dt.name}
                                    </option>
                                  ))}
                                </select>
                              </div>

                              {/* Ghi chú */}
                              <div
                                className="w-full sm:w-auto sm:min-w-[120px] sm:flex-1 min-w-0"
                                data-nav-row={subNavRow}
                                data-nav-col="defect_note"
                              >
                                <input
                                  type="text"
                                  disabled={!isEditable}
                                  placeholder="Ghi chú chi tiết (nếu có)..."
                                  value={row.note}
                                  onChange={(e) =>
                                    updateRow(line.uid, row.uid, (r) => ({
                                      ...r,
                                      note: e.target.value,
                                    }))
                                  }
                                  className="min-h-[44px] lg:min-h-0 lg:h-[28px] w-full border rounded-md px-2 text-xs focus:outline-none"
                                  style={{
                                    backgroundColor: 'var(--vico-bg-surface)',
                                    borderColor: 'var(--vico-border-strong)',
                                    color: 'var(--vico-text-primary)',
                                  }}
                                />
                              </div>

                              {/* Thumbnail inline (1-2 ảnh) + Phóng to + + Ảnh + Xóa dòng */}
                              <div className="flex items-center gap-1.5 lg:gap-1 shrink-0 ml-auto">
                                {!usePhotoGalleryRow && renderRowThumbnails('w-10 h-10 lg:w-7 lg:h-7')}

                                {totalRowPhotos > 0 && (
                                  <button
                                    type="button"
                                    tabIndex={-1}
                                    onClick={(ev) => {
                                      ev.stopPropagation();
                                      openRowPhotoLightbox(line, row, 0);
                                    }}
                                    title="Phóng to xem ảnh kích thước thật"
                                    aria-label={
                                      usePhotoGalleryRow
                                        ? `Phóng to ${totalRowPhotos} ảnh`
                                        : 'Phóng to'
                                    }
                                    className={
                                      usePhotoGalleryRow
                                        ? 'vico-btn-secondary min-h-[44px] lg:min-h-0 lg:h-[28px] px-2.5 lg:px-2 inline-flex items-center gap-1 rounded-md text-[11.5px] font-semibold whitespace-nowrap shrink-0 tabular-nums'
                                        : 'vico-btn-secondary min-h-[44px] min-w-[44px] lg:min-h-0 lg:min-w-0 lg:h-[28px] lg:w-[28px] inline-flex items-center justify-center rounded-md shrink-0'
                                    }
                                  >
                                    <ZoomIn
                                      className="w-3.5 h-3.5 shrink-0"
                                      style={{ color: 'var(--vico-primary-text)' }}
                                      aria-hidden="true"
                                    />
                                    {usePhotoGalleryRow && <span>{totalRowPhotos} ảnh</span>}
                                  </button>
                                )}

                                {isEditable && (
                                  <label
                                    onClick={(ev) => ev.stopPropagation()}
                                    title="Chọn ảnh từ máy, kéo thả từ Khay tạm hoặc bấm dòng rồi Ctrl+V"
                                    className="vico-btn-secondary min-h-[44px] lg:min-h-0 lg:h-[28px] cursor-pointer inline-flex items-center gap-1 px-3 lg:px-2 rounded-md text-[11.5px] font-medium whitespace-nowrap shrink-0"
                                  >
                                    <ImagePlus
                                      className="w-3.5 h-3.5 shrink-0"
                                      style={{ color: 'var(--vico-primary-text)' }}
                                      aria-hidden="true"
                                    />
                                    <span>+ Ảnh</span>
                                    <input
                                      type="file"
                                      tabIndex={-1}
                                      accept="image/*"
                                      multiple
                                      className="hidden"
                                      onChange={(ev) => {
                                        if (ev.target.files && ev.target.files.length > 0) {
                                          movePhotosIntoRow(
                                            line.uid,
                                            row.uid,
                                            Array.from(ev.target.files).map((file) => ({
                                              file,
                                            })),
                                          );
                                          ev.target.value = '';
                                        }
                                      }}
                                    />
                                  </label>
                                )}

                                {isEditable && line.defect_rows.length > 1 && (
                                  <button
                                    type="button"
                                    tabIndex={-1}
                                    title="Xóa dòng lỗi này"
                                    aria-label="Xóa dòng lỗi"
                                    onClick={(ev) => {
                                      ev.stopPropagation();
                                      requestDeleteDefectRow(line.uid, row);
                                    }}
                                    className="shrink-0 min-h-[44px] min-w-[44px] lg:min-h-0 lg:min-w-0 lg:h-7 lg:w-7 inline-flex items-center justify-center rounded-md transition hover:opacity-80"
                                    style={{ color: 'var(--vico-danger-text)' }}
                                  >
                                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                                  </button>
                                )}
                              </div>
                              </div>

                              {usePhotoGalleryRow && (
                                <div
                                  data-bm0403-photo-gallery
                                  className="pl-0 lg:pl-6 pt-2 border-t border-dashed flex flex-wrap items-center gap-1.5 max-h-40 overflow-y-auto"
                                  style={{ borderColor: 'var(--vico-border)' }}
                                >
                                  {renderRowThumbnails('w-11 h-11 lg:w-9 lg:h-9')}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Chân biểu mẫu: 1 nút Thêm sản phẩm + Ghi chú ca thu gọn */}
            {((isEditable && activeProducts.length > 0) || isEditable || isNotesVisible) && (
              <div
                className="px-3.5 py-2.5 border-t flex flex-wrap items-center gap-3"
                style={{
                  backgroundColor: 'var(--vico-bg-elevated)',
                  borderColor: 'var(--vico-border)',
                }}
              >
                {isEditable && activeProducts.length > 0 && (
                  <button
                    type="button"
                    onClick={handleOpenPreviousTemplate}
                    disabled={loadingPrevious}
                    className={`${isFreshDraft ? 'vico-btn-primary' : 'vico-btn-secondary'} min-h-[44px] lg:min-h-0 lg:h-9 px-3.5 rounded-lg text-[12.5px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-60`}
                  >
                    <History className="w-4 h-4" aria-hidden="true" />
                    <span>{loadingPrevious ? 'Đang lấy...' : 'Lấy từ phiếu trước'}</span>
                  </button>
                )}

                {isEditable && activeProducts.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      const nl = createEmptyLine(activeProducts[0].id);
                      setLines((prev) => [...prev, nl]);
                      setTargetRowUid(nl.defect_rows[0].uid);
                    }}
                    className="vico-btn-secondary min-h-[44px] lg:min-h-0 lg:h-9 px-3.5 rounded-lg text-[12.5px] font-semibold inline-flex items-center gap-1.5"
                  >
                    <Plus
                      className="w-4 h-4"
                      style={{ color: 'var(--vico-primary-text)' }}
                      aria-hidden="true"
                    />
                    <span>Thêm sản phẩm</span>
                  </button>
                )}

                {isEditable && lines.length > 1 && untouchedLineCount > 0 && (
                  <button
                    type="button"
                    onClick={handleRemoveUntouchedLines}
                    className="vico-btn-secondary min-h-[44px] lg:min-h-0 lg:h-9 px-3.5 rounded-lg text-[12.5px] font-medium inline-flex items-center gap-1.5"
                  >
                    <Trash2 className="w-4 h-4" aria-hidden="true" />
                    <span>Bỏ {untouchedLineCount} dòng chưa nhập</span>
                  </button>
                )}

                {!isNotesVisible ? (
                  isEditable && (
                    <button
                      type="button"
                      tabIndex={-1}
                      onClick={() => {
                        setShowReportNotes(true);
                        setTimeout(() => reportNotesInputRef.current?.focus(), 0);
                      }}
                      className="min-h-[44px] lg:min-h-0 lg:h-9 px-3 rounded-lg text-[12.5px] font-medium inline-flex items-center gap-1 transition hover:opacity-80"
                      style={{ color: 'var(--vico-text-muted)' }}
                    >
                      <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Ghi chú ca</span>
                    </button>
                  )
                ) : (
                  <div className="flex items-center gap-1.5 w-full sm:flex-1 sm:min-w-[240px]">
                    <input
                      ref={reportNotesInputRef}
                      type="text"
                      disabled={!isEditable}
                      value={reportNotes}
                      onChange={(e) => setReportNotes(e.target.value)}
                      placeholder="Ghi chú chung của ca sản xuất..."
                      className="min-h-[44px] lg:min-h-0 lg:h-9 flex-1 border rounded-lg px-3 text-[12.5px] focus:outline-none"
                      style={{
                        backgroundColor: 'var(--vico-bg-surface)',
                        borderColor: 'var(--vico-border-strong)',
                        color: 'var(--vico-text-primary)',
                      }}
                    />
                    {isEditable && reportNotes.length === 0 && (
                      <button
                        type="button"
                        tabIndex={-1}
                        title="Thu gọn ghi chú ca"
                        onClick={() => setShowReportNotes(false)}
                        className="vico-btn-secondary min-h-[44px] min-w-[44px] lg:min-h-0 lg:min-w-0 lg:h-9 lg:w-9 shrink-0 inline-flex items-center justify-center rounded-lg"
                      >
                        <X className="w-4 h-4" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* MODAL XUẤT ẢNH BẢNG 14 CỘT EXCEL & GỬI ZALO */}
      {exportModalOpen && currentReport && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-2 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Xuất ảnh báo cáo 14 cột"
        >
          <div
            className="rounded-2xl max-w-5xl w-full max-h-[92dvh] flex flex-col overflow-hidden border"
            style={{
              backgroundColor: 'var(--vico-bg-surface)',
              borderColor: 'var(--vico-border)',
              color: 'var(--vico-text-primary)',
              boxShadow: 'var(--vico-shadow-md)',
            }}
          >
            <div
              className="border-b px-4 sm:px-6 py-3 sm:py-4 flex items-start justify-between gap-3"
              style={{ borderColor: 'var(--vico-border)' }}
            >
              <div className="min-w-0 flex-1">
                <h3
                  className="font-bold text-sm sm:text-base whitespace-normal break-words leading-snug"
                  style={{ color: 'var(--vico-text-primary)' }}
                >
                  Ảnh Báo cáo Ngày chuẩn 14 cột ({currentReport.form_code})
                </h3>
                <p
                  className="text-xs whitespace-normal break-words leading-snug"
                  style={{ color: 'var(--vico-text-muted)' }}
                >
                  Bố cục 14 cột chuẩn BM.KTCN.04.03 kèm đường dẫn Album xem ảnh lỗi theo mã hàng.
                </p>
              </div>
              <button
                type="button"
                title="Đóng"
                aria-label="Đóng hộp thoại xuất ảnh"
                onClick={() => setExportModalOpen(false)}
                className="min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 sm:h-8 sm:w-8 rounded-lg inline-flex items-center justify-center shrink-0 transition hover:opacity-80"
                style={{ color: 'var(--vico-text-muted)' }}
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div
              className="p-2.5 sm:p-4 flex-1 overflow-auto flex items-center justify-center"
              style={{ backgroundColor: 'var(--vico-bg-muted)' }}
            >
              {exportLoading ? (
                <div className="py-16 text-sm font-medium text-center" style={{ color: 'var(--vico-text-muted)' }}>
                  Đang kết xuất ảnh báo cáo độ nét cao...
                </div>
              ) : exportPngUrl ? (
                <div className="vico-print-paper p-2 rounded-lg border max-w-full overflow-auto" style={{ borderColor: 'var(--vico-border)' }}>
                  <img
                    src={exportPngUrl}
                    alt="BM.KTCN.04.03 PNG Preview"
                    className="max-w-full h-auto rounded"
                  />
                </div>
              ) : null}
            </div>

            <div
              className="px-4 sm:px-6 py-3 sm:py-4 border-t space-y-2.5"
              style={{
                backgroundColor: 'var(--vico-bg-surface)',
                borderColor: 'var(--vico-border)',
              }}
            >
              <div className="space-y-1">
                <label
                  htmlFor="bm0403-zalo-msg-preview"
                  className="block text-[11px] font-semibold"
                  style={{ color: 'var(--vico-text-muted)' }}
                >
                  Tin nhắn tóm tắt &amp; Link Album Zalo (bấm vào khung để chọn nhanh)
                </label>
                <textarea
                  id="bm0403-zalo-msg-preview"
                  ref={zaloMsgTextareaRef}
                  readOnly
                  rows={3}
                  value={buildZaloAlbumMessage(currentReport)}
                  onClick={(e) => e.currentTarget.select()}
                  className="w-full rounded-lg border px-2.5 py-1.5 text-[11.5px] leading-snug font-mono resize-none focus:outline-none"
                  style={{
                    backgroundColor: 'var(--vico-bg-elevated)',
                    borderColor: 'var(--vico-border-strong)',
                    color: 'var(--vico-text-primary)',
                  }}
                />
              </div>

              {!canCopyImageToClipboard && (
                <p className="text-[11px] leading-snug" style={{ color: 'var(--vico-text-muted)' }}>
                  Đang truy cập qua HTTP: bấm &quot;Tải file PNG&quot; hoặc chuột phải vào ảnh →
                  &quot;Sao chép hình ảnh&quot; để dán thẳng vào Zalo (Copy ảnh 1 chạm tự mở khi dùng
                  HTTPS).
                </p>
              )}

              {copyFeedback && (
                <div
                  className="text-xs font-medium border px-3 py-2 rounded-lg whitespace-normal break-words"
                  style={
                    copyFeedback.type === 'ok'
                      ? {
                          backgroundColor: 'var(--vico-success-soft)',
                          borderColor: 'var(--vico-success)',
                          color: 'var(--vico-success-text)',
                        }
                      : {
                          backgroundColor: 'var(--vico-warning-soft)',
                          borderColor: 'var(--vico-warning)',
                          color: 'var(--vico-warning-text)',
                        }
                  }
                >
                  {copyFeedback.text}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="w-full sm:w-auto flex flex-wrap items-center gap-2">
                  {canCopyImageToClipboard && (
                    <button
                      type="button"
                      disabled={!exportPngBlob}
                      onClick={handleCopyImageToClipboard}
                      className="vico-btn-primary min-h-[44px] sm:min-h-0 sm:h-9 w-full sm:w-auto justify-center text-xs font-semibold px-4 rounded-lg flex items-center gap-1.5"
                    >
                      <ClipboardCopy className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>1. Copy ảnh bảng vào Clipboard</span>
                    </button>
                  )}

                  {exportPngUrl && (
                    <a
                      href={exportPngUrl}
                      download={`BM_KTCN_04_03_${currentReport.workshop_unit.code}_${currentReport.report_date}.png`}
                      className={`${
                        canCopyImageToClipboard ? 'vico-btn-secondary font-medium' : 'vico-btn-primary font-semibold'
                      } min-h-[44px] sm:min-h-0 sm:h-9 w-full sm:w-auto justify-center text-xs px-3.5 rounded-lg flex items-center gap-1.5`}
                    >
                      <Download className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>Tải file PNG</span>
                    </a>
                  )}

                  <button
                    type="button"
                    onClick={handleCopyZaloAlbumMessage}
                    className="vico-btn-secondary min-h-[44px] sm:min-h-0 sm:h-9 w-full sm:w-auto justify-center text-xs font-medium px-3.5 rounded-lg flex items-center gap-1.5"
                  >
                    <ClipboardCopy className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>
                      {canCopyImageToClipboard
                        ? `2. Copy tin nhắn + Link Album (${currentReport.summary_stats.total_photos} ảnh)`
                        : `Copy tin nhắn + Link Album (${currentReport.summary_stats.total_photos} ảnh)`}
                    </span>
                  </button>
                </div>

                <a
                  href={`/?album=${currentReport.album_share_token}`}
                  target="_blank"
                  rel="noreferrer"
                  className="text-xs font-semibold hover:underline inline-flex items-center gap-1"
                  style={{ color: 'var(--vico-primary-text)' }}
                >
                  <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                  Xem trước giao diện Album
                </a>

                {currentReport.summary_stats.total_photos > 0 && (
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span style={{ color: 'var(--vico-text-secondary)' }}>
                      Link mở được đến {formatDateVn(currentReport.album_expires_at.slice(0, 10))}.
                    </span>
                    {canRevokeAlbumLink && (
                      <button
                        type="button"
                        onClick={handleRevokeAlbumLink}
                        className="min-h-[44px] sm:min-h-0 font-semibold hover:underline"
                        style={{ color: 'var(--vico-danger-text)' }}
                      >
                        {confirmRevokeAlbum
                          ? 'Bấm lần nữa để thu hồi (link đã gửi sẽ hỏng)'
                          : 'Thu hồi link đã gửi'}
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* LIGHTBOX PHÓNG TO ẢNH LỖI KÍCH THƯỚC THẬT & ĐIỀU HƯỚNG */}
      {lightbox &&
        lightbox.photos[lightbox.index] &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Xem ảnh lỗi phóng to"
            onClick={() => setLightbox(null)}
            className="fixed inset-0 z-[100] bg-black/92 text-white flex flex-col select-none"
          >
            <div
              onClick={(ev) => ev.stopPropagation()}
              className="flex items-start justify-between gap-3 px-4 py-3 bg-black/60 border-b border-white/15 shrink-0"
            >
              <div className="min-w-0 flex-1 flex flex-wrap items-center justify-between gap-2.5">
                <div className="min-w-0 flex flex-col">
                  <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-white whitespace-normal break-words leading-snug">
                    <span className="whitespace-normal break-words leading-snug">{lightbox.title}</span>
                    <span className="px-2 py-0.5 rounded-full bg-white/15 text-xs font-bold tabular-nums shrink-0">
                      {lightbox.index + 1} / {lightbox.photos.length}
                    </span>
                    {lightboxNaturalDim && (
                      <span className="text-xs text-zinc-300 font-mono shrink-0">
                        {lightboxNaturalDim.w} × {lightboxNaturalDim.h} px
                      </span>
                    )}
                  </div>
                  <span className="text-xs text-zinc-400 whitespace-normal break-words leading-snug">
                    {lightbox.photos[lightbox.index].name}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => setLightboxActualSize((v) => !v)}
                  className={`h-9 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 border transition ${
                    lightboxActualSize
                      ? 'bg-[#4F46E5] border-[#6366F1] text-white'
                      : 'bg-white/10 hover:bg-white/20 border-white/20 text-white'
                  }`}
                >
                  {lightboxActualSize ? (
                    <>
                      <Minimize2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Vừa màn hình</span>
                    </>
                  ) : (
                    <>
                      <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Kích thước thật (1:1)</span>
                    </>
                  )}
                </button>
              </div>

              <button
                type="button"
                title="Đóng"
                aria-label="Đóng xem ảnh"
                onClick={() => setLightbox(null)}
                className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 sm:h-9 sm:w-9 rounded-lg bg-white/10 hover:bg-white/20 border border-white/20 inline-flex items-center justify-center text-white transition shrink-0"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="relative flex-1 min-h-0 flex items-center justify-center">
              {lightbox.photos.length > 1 && (
                <button
                  type="button"
                  aria-label="Ảnh trước"
                  onClick={(ev) => {
                    ev.stopPropagation();
                    setLightboxNaturalDim(null);
                    setLightbox((prev) =>
                      prev
                        ? {
                            ...prev,
                            index: (prev.index - 1 + prev.photos.length) % prev.photos.length,
                          }
                        : null,
                    );
                  }}
                  className="absolute left-3 sm:left-5 z-20 h-11 w-11 rounded-full bg-black/70 hover:bg-black/90 border border-white/25 text-white flex items-center justify-center shadow-lg transition"
                >
                  <ChevronLeft className="w-6 h-6" aria-hidden="true" />
                </button>
              )}

              <div
                onClick={(ev) => ev.stopPropagation()}
                className={`w-full h-full p-4 sm:p-8 flex ${
                  lightboxActualSize
                    ? 'overflow-auto items-start justify-start'
                    : 'overflow-hidden items-center justify-center'
                }`}
              >
                <img
                  src={lightbox.photos[lightbox.index].url}
                  alt={lightbox.photos[lightbox.index].name}
                  onLoad={(e) => {
                    const img = e.currentTarget;
                    if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                      setLightboxNaturalDim({
                        w: img.naturalWidth,
                        h: img.naturalHeight,
                      });
                    }
                  }}
                  onClick={() => setLightboxActualSize((v) => !v)}
                  className={
                    lightboxActualSize
                      ? 'max-w-none max-h-none w-auto h-auto mx-auto my-auto cursor-zoom-out rounded shadow-2xl'
                      : 'max-w-[92vw] max-h-[76vh] object-contain cursor-zoom-in rounded-lg shadow-2xl'
                  }
                />
              </div>

              {lightbox.photos.length > 1 && (
                <button
                  type="button"
                  aria-label="Ảnh sau"
                  onClick={(ev) => {
                    ev.stopPropagation();
                    setLightboxNaturalDim(null);
                    setLightbox((prev) =>
                      prev
                        ? {
                            ...prev,
                            index: (prev.index + 1) % prev.photos.length,
                          }
                        : null,
                    );
                  }}
                  className="absolute right-3 sm:right-5 z-20 h-11 w-11 rounded-full bg-black/70 hover:bg-black/90 border border-white/25 text-white flex items-center justify-center shadow-lg transition"
                >
                  <ChevronRight className="w-6 h-6" aria-hidden="true" />
                </button>
              )}
            </div>

            {lightbox.photos.length > 1 && (
              <div
                onClick={(ev) => ev.stopPropagation()}
                className="px-4 py-2.5 bg-black/70 border-t border-white/15 flex items-center justify-center gap-2 overflow-x-auto shrink-0"
              >
                {lightbox.photos.map((ph, idx) => (
                  <button
                    key={ph.key}
                    type="button"
                    aria-label={`Xem ảnh ${idx + 1}`}
                    onClick={() => {
                      setLightboxNaturalDim(null);
                      setLightbox((prev) => (prev ? { ...prev, index: idx } : null));
                    }}
                    className={`shrink-0 w-12 h-12 rounded-md overflow-hidden border-2 transition ${
                      idx === lightbox.index
                        ? 'border-[#6366F1] ring-2 ring-[#6366F1]/50 opacity-100'
                        : 'border-white/25 opacity-60 hover:opacity-100'
                    }`}
                  >
                    <img
                      src={ph.url}
                      alt={ph.name}
                      className="w-full h-full object-cover"
                    />
                  </button>
                ))}
              </div>
            )}
          </div>,
          document.body,
        )}

      {previousTemplate && isEditable && (
        <PreviousTemplateModal
          template={previousTemplate}
          statusOf={(p) =>
            getPickStatus(p, lines, new Set(activeProducts.map((a) => a.id)), defaultProductId)
          }
          onConfirm={handleApplyPreviousProducts}
          onCancel={() => setPreviousTemplate(null)}
        />
      )}

      <ConfirmReasonModal
        open={confirmState !== null}
        title={
          confirmState?.kind === 'unlock'
            ? 'Mở khóa chỉnh sửa báo cáo 24h'
            : confirmState?.kind === 'delete_photo'
              ? 'Xác nhận xóa ảnh đính kèm'
              : confirmState?.kind === 'delete_line'
                ? `Xác nhận xóa sản phẩm #${confirmState.lineNo}`
                : 'Xác nhận xóa dòng lỗi'
        }
        description={
          confirmState?.kind === 'unlock'
            ? 'Cho phép phân xưởng chỉnh sửa lại báo cáo đã quá hạn 24h. Lý do sẽ được ghi vào Audit Log.'
            : confirmState?.kind === 'delete_photo'
              ? `Ảnh "${confirmState.filename}" sẽ bị xóa khỏi hệ thống và Google Drive.`
              : confirmState?.kind === 'delete_line'
                ? 'Sản phẩm này đã có dữ liệu/ảnh lỗi. Bạn có chắc muốn xóa khỏi báo cáo?'
                : 'Dòng lỗi này đang có số liệu hoặc ảnh đính kèm. Bạn có chắc muốn xóa?'
        }
        variant={confirmState?.kind === 'unlock' ? 'warning' : 'destructive'}
        reasonRequired={confirmState?.kind === 'unlock'}
        showReasonInput={confirmState?.kind === 'unlock'}
        minReasonLength={5}
        reasonLabel="Lý do mở khóa"
        reasonPlaceholder="Nhập lý do chi tiết (tối thiểu 5 ký tự)..."
        confirmLabel={
          confirmState?.kind === 'unlock'
            ? 'Mở khóa 24h'
            : confirmState?.kind === 'delete_photo'
              ? 'Xóa ảnh'
              : 'Xóa'
        }
        loading={confirmBusy}
        onConfirm={handleConfirmAction}
        onCancel={() => {
          if (!confirmBusy) setConfirmState(null);
        }}
      />
    </div>
  );
};
