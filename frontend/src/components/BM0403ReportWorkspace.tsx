import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Camera,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCopy,
  Download,
  ExternalLink,
  Eye,
  ImagePlus,
  Lock,
  Maximize2,
  Minimize2,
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
import { API_BASE, apiFetch, apiFetchBlob, apiUploadFiles } from '../api';
import {
  AttachmentItem,
  AuthSession,
  BM0403ReportItem,
  DefectTypeItem,
  ProductItem,
  ResolvedShift,
  ShiftItem,
  WorkshopUnitItem,
} from '../types';
import { ShiftMoveControl } from './ShiftMoveControl';

interface Props {
  session: AuthSession;
  selectedWorkshop: WorkshopUnitItem | null;
  shiftInfo: ResolvedShift | null;
  shiftOptions: ShiftItem[];
  onShiftContextChange: (reportDate: string, shiftCode: string) => void;
  reporterName: string;
  onReporterNameChange: (val: string) => void;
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
    evaluated_qty: 10,
    is_100_pass: false,
    note: '',
    defect_rows: [createEmptyDefectRow()],
  };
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

  // Modal Xuất ảnh báo cáo 14 cột + Link Album Zalo
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [exportPngBlob, setExportPngBlob] = useState<Blob | null>(null);
  const [exportPngUrl, setExportPngUrl] = useState<string | null>(null);
  const [exportLoading, setExportLoading] = useState(false);
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null);

  // Lightbox xem ảnh lỗi kích thước thật & điều hướng toàn bộ ảnh của dòng lỗi
  const [lightbox, setLightbox] = useState<PhotoLightboxState | null>(null);
  const [lightboxActualSize, setLightboxActualSize] = useState(false);
  const [lightboxNaturalDim, setLightboxNaturalDim] = useState<{ w: number; h: number } | null>(
    null,
  );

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
    const defaultProdId = activeProducts[0]?.id || 0;
    const initialLine = createEmptyLine(defaultProdId);
    setLines(defaultProdId ? [initialLine] : []);
    setReportNotes('');
    setTargetRowUid(initialLine.defect_rows[0]?.uid || null);
  };

  // Nạp báo cáo chỉ định từ Sổ báo cáo chất lượng (nếu bấm Sửa), hoặc nạp theo Ca hiện tại
  useEffect(() => {
    if (targetReportId) {
      apiFetch<BM0403ReportItem>(`/api/reports/bm0403/${targetReportId}`)
        .then((rep) => {
          applyLoadedReport(rep);
          onShiftContextChange(rep.report_date, rep.shift_code);
          if (rep.reporter_name) {
            onReporterNameChange(rep.reporter_name);
          }
        })
        .catch((err) => {
          setStatusMsg({ type: 'err', text: (err as Error).message });
        });
      return;
    }

    if (!selectedWorkshop || !shiftInfo) return;
    if (selectedWorkshop.default_form_code !== 'BM.KTCN.04.03') {
      setCurrentReport(null);
      setLines([]);
      return;
    }

    const qs = new URLSearchParams({
      workshop_unit_id: String(selectedWorkshop.id),
      report_date: shiftInfo.report_date,
      shift_code: shiftInfo.shift_code,
    });
    apiFetch<BM0403ReportItem | null>(`/api/reports/bm0403/by-context?${qs.toString()}`)
      .then((found) => {
        if (found) {
          applyLoadedReport(found);
        } else {
          resetToNewDraftForCurrentShift();
        }
      })
      .catch(console.error);
  }, [
    targetReportId,
    selectedWorkshop?.id,
    shiftInfo?.report_date,
    shiftInfo?.shift_code,
    activeProducts.length,
  ]);

  // Kiểm tra quyền chỉnh sửa trên UI
  const canCreateNewForSelectedWs = Boolean(
    selectedWorkshop &&
      selectedWorkshop.default_form_code === 'BM.KTCN.04.03' &&
      (session.permissions['reports.unlock_override_24h'] ||
        (session.permissions['reports.create_edit_own_24h'] &&
          (!session.user.workshop_unit_id ||
            session.user.workshop_unit_id === selectedWorkshop.id))),
  );

  const canEditReport = currentReport
    ? currentReport.is_editable_now
    : canCreateNewForSelectedWs;
  const isEditable = !readOnlyView && canEditReport;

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
          url: `${API_BASE}/api/reports/public-album/${currentReport.album_share_token}/photos/${att.id}`,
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
  const saveReportInternal = async (): Promise<BM0403ReportItem | null> => {
    const effectiveReporter = (
      reporterName.trim() ||
      currentReport?.reporter_name ||
      session.user.full_name
    ).trim();
    if (!effectiveReporter) {
      setStatusMsg({ type: 'err', text: 'Vui lòng nhập tên Người lập báo cáo.' });
      return null;
    }
    if (lines.length === 0) {
      setStatusMsg({
        type: 'err',
        text: 'Báo cáo phải có ít nhất 1 dòng Sản phẩm.',
      });
      return null;
    }

    // Kiểm tra dữ liệu dòng lỗi (đặc biệt bảo vệ các dòng đã lấy ảnh từ Khay ảnh tạm nhưng quên nhập SL/Lỗi)
    for (let lIdx = 0; lIdx < lines.length; lIdx++) {
      const l = lines[lIdx];
      if (l.is_100_pass) continue;
      for (let rIdx = 0; rIdx < l.defect_rows.length; rIdx++) {
        const r = l.defect_rows[rIdx];
        const qty = Number(r.qty) || 0;
        const hasPhotos = r.attachments.length > 0 || r.pendingPhotos.length > 0;
        if ((hasPhotos || r.defect_type_id !== null) && qty <= 0) {
          setStatusMsg({
            type: 'err',
            text: `Sản phẩm #${lIdx + 1} (dòng lỗi #${rIdx + 1}): Vui lòng nhập Số lượng lỗi (> 0).`,
          });
          return null;
        }
        if (qty > 0 && !r.defect_type_id) {
          setStatusMsg({
            type: 'err',
            text: `Sản phẩm #${lIdx + 1} (dòng lỗi #${rIdx + 1}): Vui lòng chọn Tình trạng lỗi.`,
          });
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

      if (pendingUploads.length > 0) {
        // Đồng bộ ngay phiếu đã lưu & db_id mới trước khi tải ảnh để bảo toàn pendingPhotos nếu upload lỗi
        setCurrentReport(saved);
        setLines((prev) =>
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
          setStatusMsg({
            type: 'err',
            text: `Đã lưu nội dung báo cáo (#${saved.id}), nhưng chưa tải được ảnh lên Google Drive: ${(uploadErr as Error).message}`,
          });
          return null;
        }
      }

      if (!reporterName.trim()) {
        onReporterNameChange(effectiveReporter);
      }
      applyLoadedReport(saved);
      setStatusMsg({
        type: 'ok',
        text: `Đã lưu báo cáo BM.KTCN.04.03 (#${saved.id}) thành công!`,
      });
      return saved;
    } catch (err) {
      setStatusMsg({ type: 'err', text: (err as Error).message });
      return null;
    } finally {
      setSaving(false);
    }
  };

  // Mở khóa 24h (Chỉ dành cho NCCN / Admin)
  const handleUnlockReport = async () => {
    if (!currentReport) return;
    try {
      const unlocked = await apiFetch<BM0403ReportItem>(
        `/api/reports/bm0403/${currentReport.id}/unlock`,
        {
          method: 'POST',
          body: JSON.stringify({
            hours: 24,
            reason: 'Mở khóa ngoại lệ cho phân xưởng bổ sung số liệu/ảnh',
          }),
        },
      );
      applyLoadedReport(unlocked);
      setStatusMsg({
        type: 'ok',
        text: 'Đã mở khóa 24 giờ cho phân xưởng chỉnh sửa báo cáo này (đã ghi Audit Log).',
      });
    } catch (err) {
      setStatusMsg({ type: 'err', text: (err as Error).message });
    }
  };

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
    const imgs = Array.from(fileList).filter((f) => f.type.startsWith('image/'));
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

    // 1. Xóa ngay khỏi Khay ảnh tạm: cả ảnh lấy theo trayUid lẫn ảnh trùng file trong khay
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
          // previewUrl sẽ được chuyển sang dòng báo cáo (hoặc giải phóng sau khi upload)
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
        setStatusMsg({
          type: 'ok',
          text: `Đã đưa ${uploaded.length} ảnh vào dòng báo cáo và tải lên thành công!`,
        });
        return;
      } catch (err) {
        // Nếu tải trực tiếp chưa thành công, giữ ảnh ngay trong dòng báo cáo chờ Lưu và báo rõ nguyên nhân
        setStatusMsg({
          type: 'err',
          text: `Chưa tải được ảnh lên Google Drive (ảnh đang giữ tạm trên dòng để thử lại khi Lưu): ${(err as Error).message}`,
        });
      } finally {
        setUploadingPhotos(false);
      }
    }

    // Gắn trực tiếp vào dòng nháp trong báo cáo (tự tắt cờ Đạt 100% nếu đang bật)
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
      setStatusMsg({
        type: 'err',
        text: 'Vui lòng thêm ít nhất 1 dòng Sản phẩm trước khi gắn ảnh.',
      });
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
    } catch (err) {
      setStatusMsg({ type: 'err', text: (err as Error).message });
    }
  };

  // --- XUẤT ẢNH BẢNG 14 CỘT EXCEL & COPY GỬI ZALO ---
  const hasAnyPendingPhotos = lines.some((l) =>
    l.defect_rows.some((r) => r.pendingPhotos.length > 0),
  );

  const openExportModal = async () => {
    let rep = currentReport;
    if (!rep || (isEditable && hasAnyPendingPhotos)) {
      rep = await saveReportInternal();
      if (!rep) return;
    }
    setExportModalOpen(true);
    setExportLoading(true);
    setCopyFeedback(null);
    try {
      const blob = await apiFetchBlob(`/api/reports/bm0403/${rep.id}/export-image.png`);
      if (exportPngUrl) URL.revokeObjectURL(exportPngUrl);
      setExportPngBlob(blob);
      setExportPngUrl(URL.createObjectURL(blob));
    } catch (err) {
      setStatusMsg({ type: 'err', text: (err as Error).message });
      setExportModalOpen(false);
    } finally {
      setExportLoading(false);
    }
  };

  const handleCopyImageToClipboard = async () => {
    if (!exportPngBlob) return;
    try {
      await navigator.clipboard.write([
        new ClipboardItem({ 'image/png': exportPngBlob }),
      ]);
      setCopyFeedback('✓ Đã copy Ảnh bảng báo cáo vào Clipboard! Mở Zalo bấm Ctrl+V gửi ngay.');
    } catch {
      setCopyFeedback(
        'Trình duyệt chặn copy ảnh trực tiếp — hãy bấm "Tải file PNG" bên cạnh.',
      );
    }
  };

  const handleCopyZaloAlbumMessage = async () => {
    if (!currentReport) return;
    const albumUrl = `${window.location.origin}/?album=${currentReport.album_share_token}`;
    const msg = [
      `📊 [BÁO CÁO NGÀY ${currentReport.form_code}] ${currentReport.workshop_unit.name}`,
      `• Ngày: ${currentReport.report_date} (${currentReport.shift_label}) — Người lập: ${currentReport.reporter_name}`,
      `• Tổng đánh giá: ${currentReport.summary_stats.total_evaluated_qty} SP | Xử lý: ${currentReport.summary_stats.total_rework_qty} (${currentReport.summary_stats.rework_rate_pct}%) | Hủy: ${currentReport.summary_stats.total_scrap_qty} (${currentReport.summary_stats.scrap_rate_pct}%)`,
      `📸 Xem Album ${currentReport.summary_stats.total_photos} ảnh lỗi thực tế theo từng mã hàng:`,
      albumUrl,
    ].join('\n');
    await navigator.clipboard.writeText(msg);
    setCopyFeedback('✓ Đã copy Tin nhắn tóm tắt + Link Album Ảnh Zalo vào Clipboard!');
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

  return (
    <div className="space-y-4">
      {/* Thanh thông báo kết quả thao tác chuẩn XBuddy */}
      {statusMsg && (
        <div
          className={`p-3 rounded-xl border text-xs font-medium flex items-center justify-between gap-3 ${
            statusMsg.type === 'ok'
              ? 'bg-[#ECFDF3] border-[#ABEFC6] text-[#027A48]'
              : 'bg-[#FEF3F2] border-[#FECDCA] text-[#B42318]'
          }`}
        >
          <span className="flex items-center gap-2">
            {statusMsg.type === 'ok' && <CheckCircle2 className="w-4 h-4 shrink-0" />}
            {statusMsg.text}
          </span>
          <button
            type="button"
            onClick={() => setStatusMsg(null)}
            className="underline font-semibold shrink-0"
          >
            Đóng
          </button>
        </div>
      )}

      {!currentReport &&
      selectedWorkshop &&
      selectedWorkshop.default_form_code !== 'BM.KTCN.04.03' ? (
        <div className="bg-white border border-[#EAECF0] rounded-xl p-4 text-sm text-[#475467]">
          Phân xưởng <strong>{selectedWorkshop.name}</strong> sử dụng biểu mẫu{' '}
          <code className="font-semibold text-[#4F46E5]">{selectedWorkshop.default_form_code}</code>.
        </div>
      ) : (
        <div className="space-y-4">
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
              className="bg-white rounded-xl border px-4 py-3 space-y-2.5 sticky top-2 z-20 shadow-md border-[#C7D2FE] focus:outline-none focus:border-[#4F46E5]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-[13px] text-[#101828] inline-flex items-center gap-1.5">
                  <Upload className="w-4 h-4 text-[#4F46E5] shrink-0" />
                  Khay ảnh tạm ({trayItems.length})
                </span>

                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <button
                    type="button"
                    disabled={!isEditable}
                    onClick={() => trayInputRef.current?.click()}
                    className="h-8 px-3 rounded-lg border border-[#D0D5DD] bg-white hover:bg-[#F9FAFB] disabled:opacity-50 font-medium text-[#344054] inline-flex items-center gap-1.5 transition"
                  >
                    <ImagePlus className="w-3.5 h-3.5 text-[#4F46E5]" />
                    <span>+ Thêm ảnh</span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      setTrayItems((prev) => prev.map((t) => ({ ...t, selected: true })))
                    }
                    className="h-8 px-2.5 rounded-lg bg-white border border-[#D0D5DD] hover:bg-[#F9FAFB] font-medium text-[#344054] transition"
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
                    className="h-8 px-2.5 rounded-lg bg-white border border-[#D0D5DD] hover:bg-[#F9FAFB] font-medium text-[#344054] transition"
                  >
                    Bỏ chọn
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      removeTrayItemsByUid(new Set(trayItems.map((t) => t.uid)))
                    }
                    className="h-8 px-2.5 rounded-lg bg-white border border-[#D0D5DD] hover:bg-[#FEF3F2] hover:border-[#FECDCA] hover:text-[#B42318] font-medium text-[#475467] transition"
                  >
                    Dọn khay
                  </button>

                  <button
                    type="button"
                    disabled={!isEditable || selectedTrayCount === 0 || uploadingPhotos}
                    onClick={handleAssignSelectedTrayPhotos}
                    className="h-8 px-3 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] disabled:opacity-45 text-white font-semibold inline-flex items-center gap-1.5 shadow-2xs transition"
                  >
                    <ImagePlus className="w-3.5 h-3.5" />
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
                    className={`relative shrink-0 w-16 h-16 rounded-lg overflow-hidden border cursor-pointer select-none bg-white transition ${
                      item.selected
                        ? 'border-2 border-[#4F46E5] ring-2 ring-[#EEF2FF]'
                        : 'border-[#EAECF0] opacity-85 hover:opacity-100 hover:border-[#98A2B3]'
                    }`}
                  >
                    <img
                      src={item.previewUrl}
                      alt={item.file.name}
                      className="w-full h-full object-cover pointer-events-none"
                    />
                    {item.selected && (
                      <span className="absolute top-1 right-1 bg-[#4F46E5] text-white rounded-full p-0.5 shadow-2xs">
                        <Check className="w-3 h-3" />
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 2. BẢNG BÁO CÁO NGÀY BM.KTCN.04.03 ĐỒNG BỘ STYLE XBUDDY */}
          {headerBadgeEl &&
            createPortal(
              <>
                {currentReport ? (
                  !currentReport.is_editable_now ? (
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11.5px] font-medium bg-[#F2F4F7] text-[#475467]">
                      <Lock className="w-3 h-3" />
                      Đã khóa sửa
                    </span>
                  ) : readOnlyView ? (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11.5px] font-medium bg-[#EFF4FF] text-[#1D4ED8]">
                      <Eye className="w-3 h-3" />
                      Chỉ đọc
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11.5px] font-medium bg-[#ECFDF3] text-[#027A48]">
                      <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-[#12B76A]" />
                      Đang mở sửa (&lt;24h)
                    </span>
                  )
                ) : (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11.5px] font-medium bg-[#FFFAEB] text-[#B54708]">
                    <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-[#F79009]" />
                    Bản nháp mới
                  </span>
                )}
              </>,
              headerBadgeEl,
            )}

          {headerActionsEl &&
            createPortal(
              <>
                {currentReport && isEditable && (
                  <ShiftMoveControl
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
                      setStatusMsg({ type: 'ok', text: `Đã chuyển phiếu sang ${res.shift_label}.` });
                    }}
                  />
                )}

                {currentReport &&
                  !currentReport.is_editable_now &&
                  session.permissions['reports.unlock_override_24h'] && (
                    <button
                      type="button"
                      onClick={handleUnlockReport}
                      className="h-9 bg-white border border-[#D0D5DD] hover:bg-[#F9FAFB] text-[#344054] text-[13px] font-medium px-3.5 rounded-lg flex items-center gap-1.5 transition"
                    >
                      <Unlock className="w-3.5 h-3.5 text-[#667085]" />
                      <span>Mở khóa 24h</span>
                    </button>
                  )}

                {currentReport && (
                  <button
                    type="button"
                    onClick={openExportModal}
                    className="h-9 bg-white border border-[#D0D5DD] hover:bg-[#F9FAFB] text-[#344054] text-[13px] font-medium px-3.5 rounded-lg flex items-center gap-1.5 transition"
                  >
                    <Camera className="w-4 h-4 text-[#667085]" />
                    <span>Xuất ảnh gửi Zalo</span>
                  </button>
                )}

                {readOnlyView &&
                currentReport &&
                currentReport.is_editable_now &&
                onEnterEditMode ? (
                  <button
                    type="button"
                    onClick={onEnterEditMode}
                    className="h-9 bg-[#4F46E5] hover:bg-[#4338CA] text-white text-[13px] font-semibold px-4 rounded-lg flex items-center gap-1.5 shadow-2xs transition"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>Sửa nội dung</span>
                  </button>
                ) : (
                  isEditable && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={saveReportInternal}
                      className="h-9 bg-[#4F46E5] hover:bg-[#4338CA] disabled:opacity-50 text-white text-[13px] font-semibold px-4 rounded-lg flex items-center gap-1.5 shadow-2xs transition"
                    >
                      <Save className="w-3.5 h-3.5" />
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

          <div className="bg-white rounded-xl border border-[#EAECF0] shadow-[0_1px_2px_rgba(16,24,40,0.03)] overflow-hidden">
            {/* Header Khung Báo cáo & Thanh tóm tắt số liệu chuẩn Bảng XBuddy */}
            <div className="bg-[#F9FAFB] border-b border-[#EAECF0] px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex flex-wrap items-center gap-y-1 divide-x divide-[#E4E7EC] text-[#475467]">
                <span className="pr-3 font-bold text-[13px] text-[#101828]">
                  Chi tiết sản phẩm ({lines.length})
                </span>
                <span className="px-3">
                  Đánh giá:{' '}
                  <strong className="text-[#101828] font-semibold tabular-nums">
                    {liveTotals.evaluated}
                  </strong>
                </span>
                <span className="px-3">
                  Đạt:{' '}
                  <strong className="text-[#027A48] font-semibold tabular-nums">
                    {livePass} ({formatPct(livePass, liveTotals.evaluated)})
                  </strong>
                </span>
                <span className="px-3">
                  Xử lý:{' '}
                  <strong className="text-[#B54708] font-semibold tabular-nums">
                    {liveTotals.rework} ({formatPct(liveTotals.rework, liveTotals.evaluated)})
                  </strong>
                </span>
                <span className={liveTotals.photos > 0 ? 'px-3' : 'pl-3'}>
                  Hủy:{' '}
                  <strong className="text-[#B42318] font-semibold tabular-nums">
                    {liveTotals.scrap} ({formatPct(liveTotals.scrap, liveTotals.evaluated)})
                  </strong>
                </span>
                {liveTotals.photos > 0 && (
                  <span className="pl-3">
                    Ảnh:{' '}
                    <strong className="text-[#101828] font-semibold tabular-nums">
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
                    className="text-[#4F46E5] hover:underline font-semibold inline-flex items-center gap-1 mr-1"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Mở Album Zalo ({currentReport.summary_stats.total_photos} ảnh)
                  </a>
                )}

                {isEditable && (
                  <button
                    type="button"
                    onClick={() => trayInputRef.current?.click()}
                    className="h-8 px-2.5 rounded-lg bg-white border border-[#D0D5DD] hover:bg-[#F9FAFB] text-[#344054] font-medium inline-flex items-center gap-1.5 transition"
                  >
                    <ImagePlus className="w-3.5 h-3.5 text-[#4F46E5]" />
                    <span>+ Tải nhiều ảnh</span>
                  </button>
                )}

                {canProposeProduct && onToggleProposeForm && (
                  <button
                    type="button"
                    onClick={onToggleProposeForm}
                    className={`h-8 px-2.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1 transition ${
                      showProposeForm
                        ? 'bg-[#EEF2FF] border-[#C7D2FE] text-[#4338CA]'
                        : 'bg-white border-[#D0D5DD] hover:bg-[#F9FAFB] text-[#475467]'
                    }`}
                  >
                    <PlusCircle className="w-3.5 h-3.5 text-[#4F46E5]" />
                    <span>+ Đề xuất SP mới</span>
                  </button>
                )}
              </div>
            </div>

            {/* Danh sách từng Sản phẩm (Mỗi SP 2 dòng chuẩn Card/Table XBuddy) */}
            <div className="p-4 space-y-3">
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

                return (
                  <div
                    key={line.uid}
                    className="border border-[#EAECF0] rounded-xl overflow-hidden bg-white"
                  >
                    {/* DÒNG 1: Header Sản phẩm nền #F9FAFB chuẩn Table Header của các biểu mẫu khác */}
                    <div className="bg-[#F9FAFB] px-3.5 py-2.5 border-b border-[#EAECF0] flex flex-wrap lg:flex-nowrap items-center gap-2.5 text-xs">
                      <span className="shrink-0 w-6 text-[12px] font-bold text-[#4F46E5] tabular-nums">
                        #{lineIdx + 1}
                      </span>

                      <select
                        aria-label={`Chọn sản phẩm dòng ${lineIdx + 1}`}
                        disabled={!isEditable}
                        value={line.product_id}
                        onChange={(e) => {
                          const newProdId = Number(e.target.value);
                          setLines((prev) =>
                            prev.map((l) =>
                              l.uid === line.uid ? { ...l, product_id: newProdId } : l,
                            ),
                          );
                        }}
                        className="w-full sm:w-auto sm:min-w-[210px] sm:flex-1 sm:max-w-xs h-8 bg-white border border-[#D0D5DD] rounded-lg px-2.5 text-[12.5px] font-semibold text-[#101828] focus:outline-none focus:border-[#4F46E5] disabled:bg-[#F9FAFB] disabled:text-[#667085]"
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

                      <div
                        className="text-[11.5px] text-[#667085] truncate max-w-[210px] px-1"
                        title={`Khách hàng: ${prod?.customer?.name || prod?.customer?.code || '—'} · Mác thép: ${prod?.steel_grade || '—'}`}
                      >
                        {prod?.customer?.name || prod?.customer?.code || '—'} · {prod?.steel_grade || '—'}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="font-semibold text-[#475467]">SL đánh giá:</span>
                        <input
                          type="number"
                          min={1}
                          disabled={!isEditable}
                          value={line.evaluated_qty}
                          onChange={(e) => {
                            const val = Math.max(0, Number(e.target.value) || 0);
                            setLines((prev) =>
                              prev.map((l) =>
                                l.uid === line.uid ? { ...l, evaluated_qty: val } : l,
                              ),
                            );
                          }}
                          className="h-8 w-16 bg-white border border-[#D0D5DD] rounded-lg px-2 text-[12.5px] font-semibold text-center text-[#101828] tabular-nums focus:outline-none focus:border-[#4F46E5] disabled:bg-[#F9FAFB] disabled:text-[#667085]"
                        />
                      </div>

                      <span className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#ECFDF3] text-[#027A48] text-[11.5px] font-semibold tabular-nums">
                        <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-[#12B76A]" />
                        Đạt: {netLinePass} ({formatPct(netLinePass, evQty)})
                      </span>

                      <label className="h-8 shrink-0 inline-flex items-center gap-1.5 cursor-pointer select-none bg-white border border-[#D0D5DD] hover:bg-[#F9FAFB] px-2.5 rounded-lg font-medium text-[#344054]">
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
                          className="rounded border-[#D0D5DD] accent-[#4F46E5]"
                        />
                        <span>Đạt 100%</span>
                      </label>

                      <div className="ml-auto flex items-center gap-1.5 shrink-0">
                        {isEditable && !line.is_100_pass && (
                          <button
                            type="button"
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
                            className="h-8 px-2.5 rounded-lg bg-white border border-[#D0D5DD] hover:bg-[#F9FAFB] font-semibold text-[#344054] inline-flex items-center gap-1 transition"
                          >
                            <Plus className="w-3.5 h-3.5 text-[#4F46E5]" />
                            <span>Thêm lỗi</span>
                          </button>
                        )}

                        {isEditable && lines.length > 1 && (
                          <button
                            type="button"
                            title="Xóa dòng sản phẩm này"
                            onClick={() => {
                              revokeLinesPendingUrls([line]);
                              setLines((prev) => prev.filter((l) => l.uid !== line.uid));
                            }}
                            className="h-8 w-8 inline-flex items-center justify-center text-[#667085] hover:text-[#B42318] hover:bg-[#FEF3F2] rounded-lg transition"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* DÒNG 2: Hoặc Lô Đạt 100%, hoặc Dòng lỗi hợp nhất [Xử lý / Hủy] + SL + Tình trạng lỗi + Ghi chú + Ảnh */}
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
                        className="px-3.5 py-2.5 bg-white flex flex-wrap items-center justify-between gap-2 text-xs text-[#475467]"
                      >
                        <span className="font-medium flex items-center gap-1.5 pl-6">
                          <CheckCircle2 className="w-4 h-4 text-[#12B76A] shrink-0" />
                          Lô hàng đạt 100%: <strong className="text-[#101828]">{evQty}/{evQty} SP</strong> · Xử lý: 0 · Hủy: 0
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
                          className="h-8 bg-white border border-[#D0D5DD] rounded-lg px-2.5 text-xs text-[#101828] w-full sm:w-72 focus:outline-none focus:border-[#4F46E5]"
                        />
                      </div>
                    ) : (
                      <div className="divide-y divide-[#F2F4F7] bg-white">
                        {line.defect_rows.map((row) => {
                          const isTarget = targetRowUid === row.uid;
                          const isScrap = row.disposition === 'SCRAP';
                          const rowQty = Number(row.qty) || 0;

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
                              className={`px-3.5 py-2.5 flex flex-wrap lg:flex-nowrap items-center gap-2.5 text-xs border-l-2 transition ${
                                trayItems.length > 0 && isTarget
                                  ? 'border-l-[#4F46E5] bg-white'
                                  : 'border-l-transparent bg-white hover:bg-[#F9FAFB]/60'
                              }`}
                            >
                              {/* Chấm chọn dòng nhận ảnh từ Khay tạm (chỉ hiện khi có ảnh trong khay) */}
                              {trayItems.length > 0 && (
                                <span
                                  title={
                                    isTarget
                                      ? 'Đang chọn dòng này để nhận ảnh từ Khay ảnh tạm'
                                      : 'Bấm vào dòng này để chọn nhận ảnh từ Khay ảnh tạm'
                                  }
                                  className="shrink-0 w-6 flex items-center justify-center cursor-pointer select-none"
                                >
                                  <span
                                    className={`w-3.5 h-3.5 rounded-full border flex items-center justify-center ${
                                      isTarget
                                        ? 'border-[#4F46E5]'
                                        : 'border-[#D0D5DD] hover:border-[#98A2B3]'
                                    }`}
                                  >
                                    {isTarget && (
                                      <span className="w-1.5 h-1.5 rounded-full bg-[#4F46E5]" />
                                    )}
                                  </span>
                                </span>
                              )}

                              {/* Segmented Pill chuẩn XBuddy: Xử lý (Vàng cam) | Hủy (Đỏ) */}
                              <div className="shrink-0 h-8 inline-flex items-center rounded-lg bg-[#F9FAFB] border border-[#EAECF0] p-0.5">
                                <button
                                  type="button"
                                  disabled={!isEditable}
                                  onClick={(ev) => {
                                    ev.stopPropagation();
                                    setTargetRowUid(row.uid);
                                    updateRow(line.uid, row.uid, (r) => ({
                                      ...r,
                                      disposition: 'REWORK',
                                    }));
                                  }}
                                  className={`h-full px-2.5 rounded-md text-xs transition-colors ${
                                    !isScrap
                                      ? 'bg-[#D97706] text-white font-semibold'
                                      : 'text-[#475467] hover:text-[#101828] font-medium'
                                  }`}
                                >
                                  Xử lý
                                </button>
                                <button
                                  type="button"
                                  disabled={!isEditable}
                                  onClick={(ev) => {
                                    ev.stopPropagation();
                                    setTargetRowUid(row.uid);
                                    updateRow(line.uid, row.uid, (r) => ({
                                      ...r,
                                      disposition: 'SCRAP',
                                    }));
                                  }}
                                  className={`h-full px-2.5 rounded-md text-xs transition-colors ${
                                    isScrap
                                      ? 'bg-[#DC2626] text-white font-semibold'
                                      : 'text-[#475467] hover:text-[#101828] font-medium'
                                  }`}
                                >
                                  Hủy
                                </button>
                              </div>

                              {/* Số lượng lỗi + % */}
                              <div className="shrink-0 flex items-center gap-1.5">
                                <span className="font-medium text-[#667085]">SL:</span>
                                <input
                                  type="number"
                                  min={0}
                                  aria-label="Số lượng lỗi"
                                  disabled={!isEditable}
                                  value={row.qty}
                                  onChange={(e) =>
                                    updateRow(line.uid, row.uid, (r) => ({
                                      ...r,
                                      qty: Math.max(0, Number(e.target.value) || 0),
                                    }))
                                  }
                                  className="h-8 w-16 bg-white border border-[#D0D5DD] rounded-lg px-2 text-[12.5px] font-semibold text-center text-[#101828] tabular-nums focus:outline-none focus:border-[#4F46E5] disabled:bg-[#F9FAFB] disabled:text-[#667085]"
                                />
                                <span className="text-[11px] text-[#667085] min-w-[40px] tabular-nums">
                                  ({formatPct(rowQty, evQty)})
                                </span>
                              </div>

                              {/* Trường Tình trạng lỗi hợp nhất */}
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
                                className="h-8 w-full sm:w-auto sm:min-w-[200px] sm:flex-1 sm:max-w-xs bg-white border border-[#D0D5DD] rounded-lg px-2.5 text-[12.5px] font-medium text-[#101828] focus:outline-none focus:border-[#4F46E5] disabled:bg-[#F9FAFB] disabled:text-[#667085]"
                              >
                                <option value="">— Chọn tình trạng lỗi —</option>
                                {defectTypes.map((dt) => (
                                  <option key={dt.id} value={dt.id}>
                                    {dt.name}
                                  </option>
                                ))}
                              </select>

                              {/* Ghi chú gọn trên cùng dòng */}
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
                                className="h-8 w-full sm:w-auto sm:min-w-[140px] sm:flex-1 bg-white border border-[#D0D5DD] rounded-lg px-2.5 text-[12.5px] text-[#101828] focus:outline-none focus:border-[#4F46E5] disabled:bg-[#F9FAFB] disabled:text-[#667085]"
                              />

                              {/* Chùm ảnh đính kèm ngay trên cùng dòng */}
                              <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                                {row.attachments.map((att, attIdx) => (
                                  <div
                                    key={`att_${att.id}`}
                                    onClick={(ev) => {
                                      ev.stopPropagation();
                                      openRowPhotoLightbox(line, row, attIdx);
                                    }}
                                    className="relative group w-8 h-8 rounded-md overflow-hidden border border-[#D0D5DD] bg-white cursor-zoom-in"
                                    title={`${att.original_filename} — Bấm để phóng to`}
                                  >
                                    {currentReport && (
                                      <img
                                        src={`${API_BASE}/api/reports/public-album/${currentReport.album_share_token}/photos/${att.id}`}
                                        alt={att.original_filename}
                                        className="w-full h-full object-cover"
                                      />
                                    )}
                                    <span className="pointer-events-none absolute inset-0 bg-black/25 flex items-center justify-center opacity-0 group-hover:opacity-100 transition">
                                      <ZoomIn className="w-3.5 h-3.5 text-white drop-shadow" />
                                    </span>
                                    {isEditable && (
                                      <button
                                        type="button"
                                        aria-label="Xóa ảnh đính kèm"
                                        onClick={(ev) => {
                                          ev.stopPropagation();
                                          handleDeleteUploadedPhoto(line.uid, row.uid, att.id);
                                        }}
                                        className="absolute top-0 right-0 z-10 bg-slate-900/75 text-white rounded-bl p-1 opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 transition"
                                      >
                                        <X className="w-2.5 h-2.5" />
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
                                    className="relative group w-8 h-8 rounded-md overflow-hidden border border-dashed border-[#4F46E5] bg-white cursor-zoom-in"
                                    title={`${p.file.name} — Bấm để phóng to (Sẽ tải lên khi Lưu báo cáo)`}
                                  >
                                    <img
                                      src={p.previewUrl}
                                      alt={p.file.name}
                                      className="w-full h-full object-cover"
                                    />
                                    <span className="pointer-events-none absolute inset-0 bg-black/25 flex items-center justify-center opacity-0 group-hover:opacity-100 transition">
                                      <ZoomIn className="w-3.5 h-3.5 text-white drop-shadow" />
                                    </span>
                                    {isEditable && (
                                      <button
                                        type="button"
                                        aria-label="Gỡ ảnh chờ tải lên"
                                        onClick={(ev) => {
                                          ev.stopPropagation();
                                          handleRemovePendingPhoto(line.uid, row.uid, p.uid);
                                        }}
                                        className="absolute top-0 right-0 z-10 bg-slate-900/75 text-white rounded-bl p-1 opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 transition"
                                      >
                                        <X className="w-2.5 h-2.5" />
                                      </button>
                                    )}
                                  </div>
                                ))}

                                {(currentReport ? row.attachments.length : 0) +
                                  row.pendingPhotos.length >
                                  0 && (
                                  <button
                                    type="button"
                                    onClick={(ev) => {
                                      ev.stopPropagation();
                                      openRowPhotoLightbox(line, row, 0);
                                    }}
                                    title="Phóng to xem ảnh kích thước thật & chuyển các ảnh của lỗi này"
                                    className="h-8 inline-flex items-center gap-1 px-2.5 rounded-lg border border-[#D0D5DD] hover:bg-[#F9FAFB] text-xs font-medium text-[#344054] bg-white transition"
                                  >
                                    <ZoomIn className="w-3.5 h-3.5 text-[#4F46E5]" />
                                    <span>Phóng to</span>
                                  </button>
                                )}

                                {isEditable && (
                                  <label
                                    onClick={(ev) => ev.stopPropagation()}
                                    title="Chọn ảnh từ máy, kéo thả từ Khay tạm hoặc bấm dòng rồi Ctrl+V"
                                    className="h-8 cursor-pointer inline-flex items-center gap-1 px-2.5 rounded-lg border border-[#D0D5DD] hover:bg-[#F9FAFB] text-xs font-medium text-[#344054] bg-white transition"
                                  >
                                    <ImagePlus className="w-3.5 h-3.5 text-[#4F46E5]" />
                                    <span>+ Ảnh</span>
                                    <input
                                      type="file"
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
                              </div>

                              {isEditable && line.defect_rows.length > 1 && (
                                <button
                                  type="button"
                                  title="Xóa dòng lỗi này"
                                  onClick={(ev) => {
                                    ev.stopPropagation();
                                    for (const p of row.pendingPhotos) {
                                      URL.revokeObjectURL(p.previewUrl);
                                    }
                                    setLines((prev) =>
                                      prev.map((l) =>
                                        l.uid === line.uid
                                          ? {
                                              ...l,
                                              defect_rows: l.defect_rows.filter(
                                                (x) => x.uid !== row.uid,
                                              ),
                                            }
                                          : l,
                                      ),
                                    );
                                  }}
                                  className="shrink-0 h-8 w-8 inline-flex items-center justify-center text-[#667085] hover:text-[#B42318] hover:bg-[#FEF3F2] rounded-lg transition"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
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
              <div className="px-4 py-3 border-t border-[#EAECF0] bg-[#F9FAFB] flex flex-wrap items-center gap-3">
                {isEditable && activeProducts.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      const nl = createEmptyLine(activeProducts[0].id);
                      setLines((prev) => [...prev, nl]);
                      setTargetRowUid(nl.defect_rows[0].uid);
                    }}
                    className="h-9 px-3.5 bg-white border border-[#D0D5DD] hover:bg-[#F9FAFB] rounded-lg text-[12.5px] font-semibold text-[#344054] inline-flex items-center gap-1.5 transition"
                  >
                    <Plus className="w-4 h-4 text-[#4F46E5]" />
                    <span>Thêm sản phẩm</span>
                  </button>
                )}

                {!isNotesVisible ? (
                  isEditable && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowReportNotes(true);
                        setTimeout(() => reportNotesInputRef.current?.focus(), 0);
                      }}
                      className="h-9 px-3 rounded-lg text-[12.5px] font-medium text-[#475467] hover:text-[#101828] hover:bg-white border border-transparent hover:border-[#D0D5DD] inline-flex items-center gap-1 transition"
                    >
                      <Plus className="w-3.5 h-3.5 text-[#667085]" />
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
                      className="h-9 flex-1 bg-white border border-[#D0D5DD] rounded-lg px-3 text-[12.5px] text-[#101828] focus:outline-none focus:border-[#4F46E5] disabled:bg-[#F9FAFB] disabled:text-[#667085]"
                    />
                    {isEditable && reportNotes.length === 0 && (
                      <button
                        type="button"
                        title="Thu gọn ghi chú ca"
                        onClick={() => setShowReportNotes(false)}
                        className="h-9 w-9 shrink-0 inline-flex items-center justify-center rounded-lg border border-[#D0D5DD] bg-white text-[#667085] hover:text-[#101828] hover:bg-[#F9FAFB] transition"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* MODAL XUẤT ẢNH BẢNG 14 CỘT EXCEL & GỬI ZALO ĐỒNG BỘ MODAL XBUDDY */}
      {exportModalOpen && currentReport && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-5xl w-full max-h-[92vh] flex flex-col overflow-hidden shadow-2xl border border-[#EAECF0]">
            <div className="bg-white border-b border-[#EAECF0] px-6 py-4 flex items-center justify-between">
              <div>
                <h3 className="font-bold text-base text-[#101828]">
                  Ảnh Báo cáo Ngày chuẩn 14 cột ({currentReport.form_code})
                </h3>
                <p className="text-xs text-[#667085]">
                  Bố cục 14 cột chuẩn BM.KTCN.04.03 kèm đường dẫn Album xem ảnh lỗi theo mã hàng.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setExportModalOpen(false)}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-[#667085]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 bg-[#F8F9FB] flex-1 overflow-auto flex items-center justify-center">
              {exportLoading ? (
                <div className="py-16 text-sm text-[#667085] font-medium">
                  Đang kết xuất ảnh báo cáo độ nét cao...
                </div>
              ) : exportPngUrl ? (
                <img
                  src={exportPngUrl}
                  alt="BM.KTCN.04.03 PNG Preview"
                  className="max-w-full h-auto rounded-lg border border-[#EAECF0] bg-white shadow-xs"
                />
              ) : null}
            </div>

            <div className="px-6 py-4 border-t border-[#EAECF0] bg-white space-y-3">
              {copyFeedback && (
                <div className="text-xs font-medium text-[#027A48] bg-[#ECFDF3] border border-[#ABEFC6] px-3 py-2 rounded-lg">
                  {copyFeedback}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={!exportPngBlob}
                    onClick={handleCopyImageToClipboard}
                    className="h-9 bg-[#4F46E5] hover:bg-[#4338CA] text-white text-xs font-semibold px-4 rounded-lg flex items-center gap-1.5 shadow-2xs transition"
                  >
                    <ClipboardCopy className="w-4 h-4" />
                    1. Copy ảnh bảng vào Clipboard
                  </button>

                  {exportPngUrl && (
                    <a
                      href={exportPngUrl}
                      download={`BM_KTCN_04_03_${currentReport.workshop_unit.code}_${currentReport.report_date}.png`}
                      className="h-9 bg-white border border-[#D0D5DD] hover:bg-[#F9FAFB] text-[#344054] text-xs font-medium px-3.5 rounded-lg flex items-center gap-1.5 transition"
                    >
                      <Download className="w-4 h-4 text-[#667085]" />
                      Tải file PNG
                    </a>
                  )}

                  <button
                    type="button"
                    onClick={handleCopyZaloAlbumMessage}
                    className="h-9 bg-white border border-[#D0D5DD] hover:bg-[#F9FAFB] text-[#344054] text-xs font-medium px-3.5 rounded-lg flex items-center gap-1.5 transition"
                  >
                    <ClipboardCopy className="w-4 h-4 text-[#4F46E5]" />
                    2. Copy tin nhắn + Link Album ({currentReport.summary_stats.total_photos}{' '}
                    ảnh)
                  </button>
                </div>

                <a
                  href={`/?album=${currentReport.album_share_token}`}
                  target="_blank"
                  rel="noreferrer"
                  className="text-xs font-semibold text-[#4F46E5] hover:underline inline-flex items-center gap-1"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Xem trước giao diện Album
                </a>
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
            {/* Thanh công cụ phía trên */}
            <div
              onClick={(ev) => ev.stopPropagation()}
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-black/60 border-b border-white/15 shrink-0"
            >
              <div className="min-w-0 flex flex-col">
                <div className="flex items-center gap-2 text-sm font-semibold text-white truncate">
                  <span className="truncate">{lightbox.title}</span>
                  <span className="px-2 py-0.5 rounded-full bg-white/15 text-xs font-bold tabular-nums shrink-0">
                    {lightbox.index + 1} / {lightbox.photos.length}
                  </span>
                  {lightboxNaturalDim && (
                    <span className="text-xs text-zinc-300 font-mono shrink-0">
                      {lightboxNaturalDim.w} × {lightboxNaturalDim.h} px
                    </span>
                  )}
                </div>
                <span className="text-xs text-zinc-400 truncate">
                  {lightbox.photos[lightbox.index].name}
                </span>
              </div>

              <div className="flex items-center gap-2">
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
                      <Minimize2 className="w-3.5 h-3.5" />
                      <span>Vừa màn hình</span>
                    </>
                  ) : (
                    <>
                      <Maximize2 className="w-3.5 h-3.5" />
                      <span>Kích thước thật (1:1)</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  aria-label="Đóng xem ảnh"
                  onClick={() => setLightbox(null)}
                  className="h-9 w-9 rounded-lg bg-white/10 hover:bg-white/20 border border-white/20 inline-flex items-center justify-center text-white transition"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Khu vực hiển thị ảnh + 2 nút điều hướng trái/phải */}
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
                  <ChevronLeft className="w-6 h-6" />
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
                  <ChevronRight className="w-6 h-6" />
                </button>
              )}
            </div>

            {/* Dải thumbnail điều hướng nhanh bên dưới */}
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
    </div>
  );
};
