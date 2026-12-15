import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  ClipboardList,
  ExternalLink,
  FileText,
  Flame,
  FlaskConical,
  FolderGit2,
  Gauge,
  Image as ImageIcon,
  Pencil,
  RefreshCw,
  Search,
  ShieldCheck,
  ShieldOff,
  Upload,
  X,
  Trash2,
} from 'lucide-react';
import { API_BASE, apiFetch, apiFetchBlob, apiUploadFiles } from '../api';
import {
  ProductItem,
  ProductWorkspacePayload,
  WorkspaceDrivePhotoItem,
  WorkspaceKaizenProjectItem,
  WorkspaceKbDocItem,
} from '../types';
import { useEscapeKey } from '../hooks/useEscapeKey';
import {
  formatEffectivenessStatus,
  formatKaizenStatus,
  formatKbSourceType,
  formatTicketStatus,
} from '../vnLabels';
import { MarkdownDocViewer } from './MarkdownDocViewer';
import { ConfirmReasonModal } from './ui/ConfirmReasonModal';
import { useToast } from './ui/ToastProvider';

export interface ProductDossierViewProps {
  productId: number;
  allProducts: ProductItem[];
  refreshTick?: number;
  canManageProduct?: boolean;
  canEditDossier?: boolean;
  canViewKph?: boolean;
  onBack: () => void;
  onSelectProduct: (productId: number) => void;
  onEditProduct?: (product: ProductItem) => void;
  onSyncedDrive?: () => Promise<void> | void;
  onOpenKphTicket?: (ticketId: number) => void;
  onToggleCompactSidebar?: (forced: boolean) => void;
}

type DossierTab = 'tech' | 'defects' | 'casting' | 'photos';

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

function DrivePhotoImage({
  photo,
  className,
}: {
  photo: WorkspaceDrivePhotoItem;
  className?: string;
}) {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);

  useEffect(() => {
    if (photo.public_url) {
      setBlobUrl(null);
      return;
    }
    let active = true;
    let createdUrl: string | null = null;
    apiFetchBlob(photo.drive_stream_url)
      .then((blob) => {
        if (!active) return;
        createdUrl = URL.createObjectURL(blob);
        setBlobUrl(createdUrl);
      })
      .catch(() => {
        if (active) setBlobUrl(null);
      });
    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [photo.public_url, photo.drive_stream_url]);

  const src = photo.public_url ? `${API_BASE}${photo.public_url}` : blobUrl;
  if (!src) {
    return (
      <div
        className={`flex items-center justify-center bg-slate-100 text-slate-400 text-xs ${
          className || 'w-full h-32'
        }`}
      >
        <ImageIcon className="w-5 h-5 opacity-60" />
      </div>
    );
  }
  return <img src={src} alt={photo.name} className={className} />;
}

export const ProductDossierView: React.FC<ProductDossierViewProps> = ({
  productId,
  allProducts,
  refreshTick = 0,
  canManageProduct = false,
  canEditDossier = false,
  canViewKph = false,
  onBack,
  onSelectProduct,
  onEditProduct,
  onSyncedDrive,
  onOpenKphTicket,
  onToggleCompactSidebar,
}) => {
  const { toast } = useToast();
  const isMobile = useIsMobile();
  const [workspace, setWorkspace] = useState<ProductWorkspacePayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<DossierTab>('tech');
  const [selectedDoc, setSelectedDoc] = useState<WorkspaceKbDocItem | null>(null);
  const [selectedKaizenReport, setSelectedKaizenReport] = useState<
    NonNullable<WorkspaceKaizenProjectItem['reports']>[number] | null
  >(null);
  const [lightboxPhoto, setLightboxPhoto] = useState<WorkspaceDrivePhotoItem | null>(
    null,
  );
  const [photoToDelete, setPhotoToDelete] = useState<WorkspaceDrivePhotoItem | null>(null);
  const [deletingPhoto, setDeletingPhoto] = useState(false);
  useEscapeKey(lightboxPhoto !== null && photoToDelete === null, () => setLightboxPhoto(null));
  const [syncing, setSyncing] = useState(false);
  const [uploadingPhotos, setUploadingPhotos] = useState(false);

  // Bộ lọc nhanh bên trong các tab chi tiết
  const [docSearch, setDocSearch] = useState('');
  const [defectSearch, setDefectSearch] = useState('');
  const [castingSearch, setCastingSearch] = useState('');
  const [castingOnlyViolations, setCastingOnlyViolations] = useState(false);
  const [photoSearch, setPhotoSearch] = useState('');

  const currentProductItem = useMemo(
    () => allProducts.find((p) => p.id === productId) || null,
    [allProducts, productId],
  );

  const driveHref = useMemo(() => {
    const ref =
      currentProductItem?.drive_folder_ref || workspace?.drive_media_group.folder_ref;
    if (!ref) return null;
    if (ref.startsWith('http://') || ref.startsWith('https://')) return ref;
    if (ref.startsWith('https:/') || ref.startsWith('http:/')) {
      return ref.replace(/^https?:\//i, (m) => `${m}/`);
    }
    if (ref.startsWith('linked_urls/')) {
      const folderId = ref.slice('linked_urls/'.length).trim();
      return folderId ? `https://drive.google.com/drive/folders/${folderId}` : null;
    }
    if (!ref.includes('/') && !ref.includes('\\')) {
      return `https://drive.google.com/drive/folders/${ref}`;
    }
    return null;
  }, [currentProductItem?.drive_folder_ref, workspace?.drive_media_group.folder_ref]);

  const loadWorkspace = async (targetId: number) => {
    setLoading(true);
    setErrorMsg(null);
    setSelectedDoc(null);
    setSelectedKaizenReport(null);
    try {
      const ws = await apiFetch<ProductWorkspacePayload>(
        `/api/ai-chat/products/${targetId}/workspace`,
      );
      setWorkspace(ws);
      if (ws.tech_group.kb_docs.length > 0) {
        setSelectedDoc(ws.tech_group.kb_docs[0]);
      }
    } catch (err) {
      setErrorMsg((err as Error).message);
      setWorkspace(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!onToggleCompactSidebar) return;
    onToggleCompactSidebar(true);
    return () => onToggleCompactSidebar(false);
  }, [onToggleCompactSidebar]);

  useEffect(() => {
    loadWorkspace(productId).catch(console.error);
  }, [productId, refreshTick]);

  const handleSyncDrive = async () => {
    setSyncing(true);
    try {
      const ws = await apiFetch<ProductWorkspacePayload>(
        `/api/ai-chat/products/${productId}/sync-drive`,
        { method: 'POST' },
      );
      setWorkspace(ws);
      if (ws.tech_group.kb_docs.length > 0 && !selectedDoc) {
        setSelectedDoc(ws.tech_group.kb_docs[0]);
      }
      if (onSyncedDrive) {
        await onSyncedDrive();
      }
      toast.success('Đã đồng bộ dữ liệu Folder Drive cho Hồ sơ Kỹ thuật sản phẩm.');
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSyncing(false);
    }
  };

  const handleUploadDossierPhotos = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const rawFiles = Array.from(fileList);
    const validFiles = rawFiles.filter((f) => f.size > 0);
    if (validFiles.length === 0) {
      toast.error('Không thể tải tệp ảnh rỗng (0 byte) — vui lòng chọn ảnh hợp lệ.');
      return;
    }
    if (validFiles.length < rawFiles.length) {
      toast.warning(`Đã bỏ qua ${rawFiles.length - validFiles.length} tệp rỗng (0 byte).`);
    }

    setUploadingPhotos(true);
    try {
      const ws = await apiUploadFiles<ProductWorkspacePayload>(
        `/api/ai-chat/products/${productId}/drive-photos`,
        validFiles,
      );
      setWorkspace(ws);
      if (onSyncedDrive) {
        await onSyncedDrive();
      }
      toast.success(`Đã tải ${validFiles.length} ảnh hiện trường lên thư mục Ảnh lỗi!`);
    } catch (err) {
      toast.error((err as Error).message || 'Không thể tải ảnh hiện trường lên.');
    } finally {
      setUploadingPhotos(false);
    }
  };

  const handleDeleteDossierPhoto = async () => {
    if (!photoToDelete) return;
    setDeletingPhoto(true);
    try {
      const ws = await apiFetch<ProductWorkspacePayload>(
        `/api/ai-chat/products/${productId}/drive-photo?file_ref=${encodeURIComponent(photoToDelete.file_ref)}`,
        { method: 'DELETE' },
      );
      setWorkspace(ws);
      setLightboxPhoto(null);
      toast.success(`Đã xóa ảnh ${photoToDelete.name}.`);
      setPhotoToDelete(null);
    } catch (err) {
      toast.error((err as Error).message || 'Không thể xóa ảnh.');
    } finally {
      setDeletingPhoto(false);
    }
  };

  const dossierStats = useMemo(() => {
    if (!workspace) {
      return {
        kbCount: 0,
        kaizenCount: 0,
        defectBatchCount: 0,
        ticketCount: 0,
        totalScrapPcs: 0,
        castingBatchCount: 0,
        castingViolationCount: 0,
        photoCount: 0,
      };
    }
    const totalScrapPcs = workspace.defect_reports_group.reports.reduce(
      (acc, r) => acc + (r.scrap_qty || 0),
      0,
    );
    const castingViolationCount = workspace.casting_reports_group.reports.filter(
      (r) => r.has_spec_violation,
    ).length;
    return {
      kbCount: workspace.tech_group.kb_docs.length,
      kaizenCount: workspace.tech_group.kaizen_projects?.length || 0,
      defectBatchCount: workspace.defect_reports_group.reports.length,
      ticketCount: workspace.defect_reports_group.tickets.length,
      totalScrapPcs,
      castingBatchCount: workspace.casting_reports_group.reports.length,
      castingViolationCount,
      photoCount: workspace.drive_media_group.photos.length,
    };
  }, [workspace]);

  const filteredKbDocs = useMemo(() => {
    if (!workspace) return [];
    const q = docSearch.trim().toLowerCase();
    if (!q) return workspace.tech_group.kb_docs;
    return workspace.tech_group.kb_docs.filter(
      (d) =>
        d.title.toLowerCase().includes(q) ||
        (d.doc_code || '').toLowerCase().includes(q) ||
        d.raw_text.toLowerCase().includes(q),
    );
  }, [workspace, docSearch]);

  const filteredDefectReports = useMemo(() => {
    if (!workspace) return [];
    const q = defectSearch.trim().toLowerCase();
    if (!q) return workspace.defect_reports_group.reports;
    return workspace.defect_reports_group.reports.filter((rep) => {
      const defectsStr = rep.rows
        .map((r) => `${r.rework_defect_name || ''} ${r.scrap_defect_name || ''}`)
        .join(' ');
      return (
        rep.report_date.toLowerCase().includes(q) ||
        rep.workshop_name.toLowerCase().includes(q) ||
        defectsStr.toLowerCase().includes(q)
      );
    });
  }, [workspace, defectSearch]);

  const filteredCastingReports = useMemo(() => {
    if (!workspace) return [];
    const q = castingSearch.trim().toLowerCase();
    return workspace.casting_reports_group.reports.filter((cr) => {
      if (castingOnlyViolations && !cr.has_spec_violation) return false;
      if (!q) return true;
      return (
        cr.report_date.toLowerCase().includes(q) ||
        (cr.heat_code || '').toLowerCase().includes(q) ||
        (cr.pour_group_code || '').toLowerCase().includes(q) ||
        (cr.anomaly_note || '').toLowerCase().includes(q)
      );
    });
  }, [workspace, castingSearch, castingOnlyViolations]);

  const filteredPhotos = useMemo(() => {
    if (!workspace) return [];
    const q = photoSearch.trim().toLowerCase();
    if (!q) return workspace.drive_media_group.photos;
    return workspace.drive_media_group.photos.filter(
      (ph) =>
        ph.name.toLowerCase().includes(q) ||
        (ph.report_date || '').toLowerCase().includes(q) ||
        (ph.batch_folder || '').toLowerCase().includes(q) ||
        (ph.workshop_name || '').toLowerCase().includes(q) ||
        (ph.defect_name || '').toLowerCase().includes(q),
    );
  }, [workspace, photoSearch]);

  return (
    <div className="space-y-4">
      {/* Thanh điều hướng quay lại Danh sách sản phẩm + Chuyển nhanh SP & Thao tác */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 w-full lg:w-auto">
          <button
            type="button"
            onClick={() => {
              onToggleCompactSidebar?.(false);
              onBack();
            }}
            className="vico-btn-secondary min-h-[44px] md:min-h-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold"
          >
            <ArrowLeft className="w-3.5 h-3.5 text-[#4F46E5]" />
            Quay lại Danh sách sản phẩm
          </button>

          {allProducts.length > 0 && (
            <div className="flex items-center gap-1.5 text-xs w-full sm:w-auto min-w-0">
              <span className="text-slate-500 font-medium hidden sm:inline shrink-0">
                Chuyển nhanh SP:
              </span>
              <select
                aria-label="Chuyển nhanh Hồ sơ Kỹ thuật sản phẩm"
                value={productId}
                onChange={(e) => onSelectProduct(Number(e.target.value))}
                className="border border-slate-300 rounded-lg px-2.5 py-2 md:py-1.5 text-xs font-semibold bg-white text-slate-900 w-full sm:w-auto sm:max-w-[260px]"
              >
                {allProducts.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} — {p.name} ({p.steel_grade})
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto">
          <button
            type="button"
            disabled={loading}
            onClick={() => loadWorkspace(productId)}
            className="vico-btn-secondary min-h-[44px] md:min-h-0 px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 text-slate-500 ${loading ? 'animate-spin' : ''}`}
            />
            Làm mới
          </button>

          {driveHref && (
            <a
              href={driveHref}
              target="_blank"
              rel="noreferrer"
              className="min-h-[44px] md:min-h-0 border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition"
            >
              Mở Folder Drive
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          )}

          {canManageProduct && currentProductItem && onEditProduct && (
            <button
              type="button"
              onClick={() => onEditProduct(currentProductItem)}
              className="min-h-[44px] md:min-h-0 border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition"
            >
              <Pencil className="w-3.5 h-3.5" />
              Sửa thông tin SP
            </button>
          )}

          {canEditDossier && <button
            type="button"
            disabled={syncing || !workspace}
            onClick={handleSyncDrive}
            className="vico-btn-primary min-h-[44px] md:min-h-0 text-xs font-semibold px-3.5 py-1.5 rounded-lg inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
            {syncing ? 'Đang đồng bộ...' : 'Đồng bộ Folder Drive'}
          </button>}
        </div>
      </div>

      {errorMsg && (
        <div className="bg-rose-50 border border-rose-200 text-rose-800 rounded-xl p-4 text-xs font-medium">
          Không thể tải Hồ sơ Kỹ thuật sản phẩm: {errorMsg}
        </div>
      )}

      {loading && !workspace && (
        <div className="bg-white rounded-xl border border-slate-200 p-10 text-center text-xs text-slate-500">
          Đang tải Hồ sơ Kỹ thuật sản phẩm...
        </div>
      )}

      {workspace && (
        <>
          {/* Khung định danh sản phẩm & đặc trưng hình học */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-3.5 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-mono font-bold px-2.5 py-0.5 rounded-full bg-[#EEF2FF] text-[#4338CA]">
                    {workspace.product.product_code}
                  </span>
                  <span className="text-xs font-medium text-[#667085] whitespace-normal break-words leading-snug">
                    Khách hàng: <strong className="text-slate-800">{workspace.product.customer_name || '—'}</strong>{' '}
                    · Mác thép: <strong className="text-slate-800">{workspace.product.steel_grade}</strong>{' '}
                    · Công nghệ: <strong className="text-slate-800">{workspace.product.casting_process}</strong>{' '}
                    (v{workspace.product.current_tech_version_no})
                  </span>
                  {currentProductItem && (
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                        currentProductItem.is_active_production
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {currentProductItem.is_active_production ? 'Đang sản xuất' : 'Tạm ngưng SX'}
                    </span>
                  )}
                </div>
                <h2 className="text-base sm:text-lg font-bold text-[#101828] mt-1.5 whitespace-normal break-words leading-snug">
                  Hồ sơ Kỹ thuật: {workspace.product.product_name}
                </h2>
              </div>

              {workspace.product.suggested_doc_codes &&
                Object.keys(workspace.product.suggested_doc_codes).length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    {Object.entries(workspace.product.suggested_doc_codes)
                      .slice(0, 3)
                      .map(([k, v]) => (
                        <span
                          key={k}
                          className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200 font-mono text-slate-700 whitespace-normal break-words leading-snug"
                        >
                          {k}: <strong>{v}</strong>
                        </span>
                      ))}
                  </div>
                )}
            </div>

            {(workspace.product.wall_thickness_min_mm != null ||
              workspace.product.bounding_box_mm ||
              workspace.product.has_sand_core ||
              workspace.product.weight_per_piece_kg != null ||
              workspace.product.thermal_hotspot_count != null) && (
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-700 pt-1">
                {workspace.product.weight_per_piece_kg != null && (
                  <span className="px-2.5 py-1 rounded-md bg-slate-100 border border-slate-200 font-mono font-semibold whitespace-normal break-words leading-snug">
                    Đơn trọng: {workspace.product.weight_per_piece_kg} kg/SP
                  </span>
                )}
                {workspace.product.wall_thickness_min_mm != null && (
                  <span className="px-2.5 py-1 rounded-md bg-emerald-50 border border-emerald-200 font-semibold text-emerald-900 whitespace-normal break-words leading-snug">
                    Chiều dày thành: {workspace.product.wall_thickness_min_mm} ÷{' '}
                    {workspace.product.wall_thickness_max_mm ?? '?'} mm
                  </span>
                )}
                <span className="px-2.5 py-1 rounded-md bg-slate-100 border border-slate-200 font-medium whitespace-normal break-words leading-snug">
                  Lõi cát: {workspace.product.has_sand_core ? 'Có đặt lõi' : 'Không'}
                </span>
                {workspace.product.bounding_box_mm && (
                  <span className="px-2.5 py-1 rounded-md bg-slate-100 border border-slate-200 font-mono whitespace-normal break-words leading-snug">
                    KT bao: {workspace.product.bounding_box_mm} mm
                  </span>
                )}
                {workspace.product.thermal_hotspot_count != null && (
                  <span className="px-2.5 py-1 rounded-md bg-amber-50 border border-amber-200 font-medium text-amber-900 whitespace-normal break-words leading-snug">
                    Nút nhiệt chính: {workspace.product.thermal_hotspot_count}
                  </span>
                )}
              </div>
            )}
          </div>

          {/* DẢI 5 THẺ DASHBOARD TỔNG HỢP HỒ SƠ KỸ THUẬT SẢN PHẨM (ĐỒNG BỘ KPH & HĐKP) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs min-w-0">
              <div className="text-[11px] font-bold text-slate-600 flex items-center gap-1">
                <Gauge className="w-3.5 h-3.5 text-[#4F46E5] shrink-0" /> Thông số Nấu rót chuẩn
              </div>
              <div className="text-sm sm:text-base font-extrabold text-slate-900 mt-1.5 font-mono whitespace-normal break-words leading-snug">
                CK: {workspace.product.required_vacuum_display}
              </div>
              <div className="text-[11px] text-slate-500 mt-1 whitespace-normal break-words leading-snug">
                {workspace.product.required_temp_c} · {workspace.product.required_speed_kgs}
              </div>
            </div>

            <button
              type="button"
              onClick={() => setActiveTab('tech')}
              className="text-left bg-indigo-50/70 hover:bg-indigo-50 rounded-xl border border-indigo-200 p-4 shadow-xs transition"
            >
              <div className="text-[11px] font-bold text-indigo-900 flex items-center gap-1">
                <BookOpen className="w-3.5 h-3.5 shrink-0" /> Tài liệu HDCN &amp; RCA
              </div>
              <div className="text-2xl font-extrabold text-indigo-700 mt-1 tabular-nums">
                {dossierStats.kbCount}
              </div>
              <div className="text-[11px] text-indigo-800/80 mt-0.5 whitespace-normal break-words leading-snug">
                {dossierStats.kaizenCount} dự án cải tiến · v
                {workspace.product.current_tech_version_no}
              </div>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('defects')}
              className="text-left bg-rose-50/70 hover:bg-rose-50 rounded-xl border border-rose-200 p-4 shadow-xs transition"
            >
              <div className="text-[11px] font-bold text-rose-900 flex items-center gap-1">
                <AlertOctagon className="w-3.5 h-3.5 shrink-0" /> Báo cáo Lỗi 04.03 &amp; KPH
              </div>
              <div className="text-2xl font-extrabold text-rose-700 mt-1 tabular-nums">
                {dossierStats.defectBatchCount}{' '}
                <span className="text-xs font-semibold">lô</span>
              </div>
              <div className="text-[11px] text-rose-800/80 mt-0.5 whitespace-normal break-words leading-snug">
                {dossierStats.ticketCount} Hồ sơ KPH · Hỏng {dossierStats.totalScrapPcs} SP
              </div>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('casting')}
              className="text-left bg-amber-50/70 hover:bg-amber-50 rounded-xl border border-amber-200 p-4 shadow-xs transition"
            >
              <div className="text-[11px] font-bold text-amber-900 flex items-center gap-1">
                <Flame className="w-3.5 h-3.5 shrink-0" /> Nhật ký Đúc 04.02
              </div>
              <div className="text-2xl font-extrabold text-amber-700 mt-1 tabular-nums">
                {dossierStats.castingBatchCount}{' '}
                <span className="text-xs font-semibold">mẻ</span>
              </div>
              <div className="text-[11px] text-amber-900/80 mt-0.5 whitespace-normal break-words leading-snug">
                {dossierStats.castingViolationCount > 0
                  ? `${dossierStats.castingViolationCount} mẻ cảnh báo lệch chuẩn`
                  : '100% mẻ trong dải chuẩn'}
              </div>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('photos')}
              className="text-left bg-emerald-50/70 hover:bg-emerald-50 rounded-xl border border-emerald-200 p-4 shadow-xs sm:col-span-2 lg:col-span-1 transition"
            >
              <div className="text-[11px] font-bold text-emerald-800 flex items-center gap-1">
                <ImageIcon className="w-3.5 h-3.5 shrink-0" /> Ảnh hiện trường Drive
              </div>
              <div className="text-2xl font-extrabold text-emerald-700 mt-1 tabular-nums">
                {dossierStats.photoCount}{' '}
                <span className="text-xs font-semibold">ảnh</span>
              </div>
              <div className="text-[11px] text-emerald-800/80 mt-0.5 whitespace-normal break-words leading-snug">
                Khóa cứng bảo mật Hợp đồng
              </div>
            </button>
          </div>

          {/* Thanh chọn 4 nhóm Hồ sơ gạch chân chuẩn XBuddy */}
          <div className="flex items-center gap-5 sm:gap-6 border-b border-[#EAECF0] pt-1 overflow-x-auto no-scrollbar">
            <button
              type="button"
              onClick={() => setActiveTab('tech')}
              className={`shrink-0 min-h-[44px] md:min-h-0 flex items-center gap-1.5 pb-2.5 -mb-px border-b-2 text-[13.5px] whitespace-nowrap transition-colors ${
                activeTab === 'tech'
                  ? 'border-[#4F46E5] text-[#4F46E5] font-semibold'
                  : 'border-transparent text-[#667085] hover:text-[#101828] font-medium'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5 shrink-0" />
              Công nghệ &amp; Báo cáo RCA ({workspace.tech_group.kb_docs.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('defects')}
              className={`shrink-0 min-h-[44px] md:min-h-0 flex items-center gap-1.5 pb-2.5 -mb-px border-b-2 text-[13.5px] whitespace-nowrap transition-colors ${
                activeTab === 'defects'
                  ? 'border-[#4F46E5] text-[#4F46E5] font-semibold'
                  : 'border-transparent text-[#667085] hover:text-[#101828] font-medium'
              }`}
            >
              <ClipboardList className="w-3.5 h-3.5 shrink-0" />
              Báo cáo Lỗi 04.03 ({workspace.defect_reports_group.reports.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('casting')}
              className={`shrink-0 min-h-[44px] md:min-h-0 flex items-center gap-1.5 pb-2.5 -mb-px border-b-2 text-[13.5px] whitespace-nowrap transition-colors ${
                activeTab === 'casting'
                  ? 'border-[#4F46E5] text-[#4F46E5] font-semibold'
                  : 'border-transparent text-[#667085] hover:text-[#101828] font-medium'
              }`}
            >
              <Flame className="w-3.5 h-3.5 shrink-0" />
              Nhật ký Đúc 04.02 ({workspace.casting_reports_group.reports.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('photos')}
              className={`shrink-0 min-h-[44px] md:min-h-0 flex items-center gap-1.5 pb-2.5 -mb-px border-b-2 text-[13.5px] whitespace-nowrap transition-colors ${
                activeTab === 'photos'
                  ? 'border-[#4F46E5] text-[#4F46E5] font-semibold'
                  : 'border-transparent text-[#667085] hover:text-[#101828] font-medium'
              }`}
            >
              <ImageIcon className="w-3.5 h-3.5 shrink-0" />
              Ảnh hiện trường Drive ({workspace.drive_media_group.photos.length})
            </button>
          </div>

          {/* TAB 1: Tài liệu HDCN, Báo cáo RCA & Phiên bản công nghệ */}
          {activeTab === 'tech' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                <div className="lg:col-span-5 bg-white rounded-xl border border-slate-200 shadow-xs p-3.5 sm:p-4 space-y-3 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-bold text-xs text-slate-800">
                      Tài liệu HDCN &amp; Báo cáo Chất lượng / RCA
                    </h3>
                    <span className="text-[11px] font-semibold text-slate-500">
                      {filteredKbDocs.length} tệp
                    </span>
                  </div>

                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={docSearch}
                      onChange={(e) => setDocSearch(e.target.value)}
                      placeholder="Lọc nhanh tài liệu HDCN, bài học..."
                      className="w-full border border-slate-300 rounded-lg pl-8 pr-3 py-1.5 text-xs bg-white focus:outline-none focus:border-[#4F46E5]"
                    />
                  </div>

                  <div className="space-y-1.5 max-h-96 overflow-y-auto">
                    {filteredKbDocs.map((doc) => (
                      <button
                        key={doc.id}
                        type="button"
                        onClick={() => setSelectedDoc(doc)}
                        className={`w-full text-left p-2.5 rounded-lg border text-xs transition ${
                          selectedDoc?.id === doc.id
                            ? 'border-[#4F46E5] bg-[#EEF2FF]/60'
                            : 'border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 text-[10px] font-semibold text-slate-700">
                            {formatKbSourceType(doc.source_type)}
                          </span>
                          <span className="text-[10px] text-slate-400">
                            {new Date(doc.updated_at).toLocaleDateString('vi-VN')}
                          </span>
                        </div>
                        <div className="font-semibold text-slate-900 mt-1 whitespace-normal break-words leading-snug">{doc.title}</div>
                      </button>
                    ))}
                    {filteredKbDocs.length === 0 && (
                      <p className="text-xs text-slate-400 py-4 text-center">
                        Chưa có tài liệu HDCN hoặc báo cáo RCA khớp bộ lọc.
                      </p>
                    )}
                  </div>
                </div>

                <div className="lg:col-span-7 bg-white rounded-xl border border-slate-200 shadow-xs p-3.5 sm:p-4 min-w-0">
                  {selectedDoc ? (
                    <div className="space-y-2">
                      <div className="border-b border-slate-100 pb-2">
                        <div className="font-bold text-sm text-slate-900 whitespace-normal break-words leading-snug">
                          {selectedDoc.title}
                        </div>
                        {selectedDoc.drive_file_ref && (
                          <div className="text-[11px] font-mono text-slate-500 mt-0.5 whitespace-normal break-all leading-snug">
                            Đường dẫn tệp: {selectedDoc.drive_file_ref}
                          </div>
                        )}
                      </div>
                      <pre className="whitespace-pre-wrap break-words font-sans text-xs text-slate-700 leading-relaxed max-h-96 overflow-y-auto">
                        {selectedDoc.raw_text}
                      </pre>
                    </div>
                  ) : (
                    <p className="text-xs text-slate-400 py-8 text-center">
                      Chọn một tài liệu bên trái để đọc nội dung chi tiết.
                    </p>
                  )}
                </div>
              </div>

              {/* Dự án & Chương trình Cải tiến liên quan */}
              {workspace.tech_group.kaizen_projects &&
                workspace.tech_group.kaizen_projects.length > 0 && (
                  <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-4 space-y-3 text-xs">
                    <div className="flex items-center gap-2">
                      <FlaskConical className="w-4 h-4 text-[#4F46E5]" />
                      <h3 className="font-bold text-slate-900">
                        Dự Án &amp; Chương Trình Cải Tiến Áp Dụng (
                        {workspace.tech_group.kaizen_projects.length})
                      </h3>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {workspace.tech_group.kaizen_projects.map((kp) => {
                        const unit = kp.metric_unit || '% lỗi';
                        return (
                          <div
                            key={kp.id}
                            className="border border-slate-200 rounded-xl p-3 bg-slate-50/70 space-y-2"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono font-bold text-[#4F46E5]">
                                {kp.code}
                              </span>
                              <span className="px-2 py-0.5 rounded-full bg-white border border-slate-200 text-[10.5px] font-semibold">
                                {formatKaizenStatus(kp.status)}
                              </span>
                            </div>
                            <div className="font-bold text-slate-900">{kp.name}</div>
                            {(kp.before_defect_rate_pct != null ||
                              kp.after_defect_rate_pct != null) && (
                              <div className="text-[11px] font-mono text-emerald-800 font-semibold">
                                Chỉ số ({unit}): {kp.before_defect_rate_pct ?? '—'} →{' '}
                                {kp.after_defect_rate_pct ?? '…'}
                              </div>
                            )}
                            {kp.conclusion_note && (
                              <div className="text-[11px] text-slate-700">
                                <strong>Kết luận:</strong> {kp.conclusion_note}
                              </div>
                            )}
                            {kp.reports && kp.reports.length > 0 && (
                              <div className="flex flex-wrap gap-1.5 pt-1">
                                {kp.reports.map((rep) => (
                                  <button
                                    key={rep.id}
                                    type="button"
                                    onClick={() => setSelectedKaizenReport(rep)}
                                    className={`min-h-[44px] md:min-h-0 inline-flex items-center gap-1 px-2.5 py-1.5 md:py-1 rounded-lg border text-[11px] font-semibold text-left whitespace-normal break-words leading-snug transition ${
                                      selectedKaizenReport?.id === rep.id
                                        ? 'bg-[#4F46E5] text-white border-[#4F46E5]'
                                        : 'bg-white text-indigo-800 border-indigo-200 hover:bg-indigo-50'
                                    }`}
                                  >
                                    <FileText className="w-3 h-3 shrink-0" />
                                    <span>Đọc: {rep.title}</span>
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {selectedKaizenReport && (
                      <div className="pt-2">
                        <MarkdownDocViewer
                          title={selectedKaizenReport.title}
                          filename={selectedKaizenReport.original_filename}
                          mimeType={selectedKaizenReport.mime_type}
                          reportContent={selectedKaizenReport.report_content}
                          extractedMarkdown={selectedKaizenReport.extracted_markdown}
                          streamPath={
                            selectedKaizenReport.original_filename
                              ? `/api/kaizen/reports/${selectedKaizenReport.id}/content`
                              : null
                          }
                          driveWebLink={selectedKaizenReport.drive_web_link}
                        />
                      </div>
                    )}
                  </div>
                )}

              {workspace.tech_group.tech_versions.length > 0 && (
                <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-4 space-y-2 text-xs">
                  <h3 className="font-bold text-slate-900">
                    Lịch sử Phiên bản Công nghệ ({workspace.tech_group.tech_versions.length})
                  </h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                    {workspace.tech_group.tech_versions.map((tv) => (
                      <div
                        key={tv.id}
                        className="border border-slate-200 rounded-lg p-2.5 bg-slate-50"
                      >
                        <div className="font-bold text-slate-900">
                          v{tv.version_no} · {tv.casting_process} · {tv.steel_grade}
                        </div>
                        <div className="text-slate-600 font-mono text-[11px] mt-0.5">
                          CK: {tv.vacuum_display} · Nhiệt: {tv.temp_range_c}
                        </div>
                        {tv.change_summary && (
                          <div className="text-slate-500 mt-1">
                            {tv.effective_from}: {tv.change_summary}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Học chéo từ các Mã Sản phẩm Tương đồng */}
              {workspace.tech_group.similar_products &&
                workspace.tech_group.similar_products.length > 0 && (
                  <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-4 space-y-2.5 text-xs">
                    <div>
                      <h3 className="font-bold text-slate-900">
                        Học Chéo Từ Các Mã Sản Phẩm Tương Đồng (
                        {workspace.tech_group.similar_products.length})
                      </h3>
                      <p className="text-[11px] text-slate-500">
                        Tự động đối sánh Mác thép, Công nghệ đúc, Nhóm kết cấu, Chiều dày thành &amp; Lõi cát để kế thừa bài học cho mã mới / mã quay lại sau nhiều tháng.
                      </p>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                      {workspace.tech_group.similar_products.map((sp) => (
                        <div
                          key={sp.product_id}
                          className="border border-indigo-200 bg-indigo-50/40 rounded-lg p-3 space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => onSelectProduct(sp.product_id)}
                              className="vico-hit font-bold text-[#4F46E5] hover:underline text-left"
                            >
                              {sp.product_code} — {sp.product_name}
                            </button>
                            <span className="px-2 py-0.5 rounded bg-indigo-100 text-indigo-800 font-mono font-bold text-[10px]">
                              Tương đồng {(sp.similarity_score * 100).toFixed(0)}%
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-600">
                            {sp.match_reasons.join(' · ')}
                          </div>
                          {sp.shared_knowledge.length > 0 && (
                            <div className="space-y-1 pt-1 border-t border-indigo-100">
                              {sp.shared_knowledge.slice(0, 2).map((sk) => (
                                <div key={sk.id} className="text-[11px] text-slate-700">
                                  <span className="font-semibold text-slate-900">
                                    [{formatKbSourceType(sk.source_type)}]
                                  </span>{' '}
                                  {sk.title}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

              {/* Tầng 1: Hồ sơ Nền Năng lực Thiết bị & KSCL Nhà máy */}
              {workspace.tech_group.plant_profile_markdown && (
                <details className="bg-white rounded-xl border border-slate-200 shadow-xs p-4 text-xs">
                  <summary className="font-bold text-slate-800 cursor-pointer">
                    Tầng 1: Hồ Sơ Nền Năng Lực Thiết Bị &amp; Quy Định KSCL Nhà Máy VICO (Đính kèm tự động)
                  </summary>
                  <pre className="mt-2.5 whitespace-pre-wrap font-sans text-slate-600 leading-relaxed bg-slate-50 border border-slate-200 rounded-lg p-3">
                    {workspace.tech_group.plant_profile_markdown}
                  </pre>
                </details>
              )}
            </div>
          )}

          {/* TAB 2: Báo cáo Lỗi 04.03 & Hồ sơ KPH */}
          {activeTab === 'defects' && (
            <div className="space-y-4">
              {workspace.defect_reports_group.tickets.length > 0 && (
                <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-4 space-y-2.5 text-xs">
                  <h3 className="font-bold text-slate-900">
                    Hồ sơ KPH &amp; Phương án Họp Công nghệ (
                    {workspace.defect_reports_group.tickets.length})
                  </h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {workspace.defect_reports_group.tickets.map((t) => (
                      <div
                        key={t.id}
                        className="border border-slate-200 rounded-lg p-3 bg-slate-50/70 space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2 font-bold">
                          {canViewKph && onOpenKphTicket ? (
                            <button
                              type="button"
                              onClick={() => onOpenKphTicket(t.id)}
                              className="vico-hit text-[#4F46E5] hover:underline text-left"
                            >
                              {t.code} — {t.symptom_name}
                            </button>
                          ) : (
                            <span className="text-[#4F46E5]">
                              {t.code} — {t.symptom_name}
                            </span>
                          )}
                          <span className="px-2 py-0.5 rounded bg-white border border-slate-200 text-[10px]">
                            {formatTicketStatus(t.status)}
                          </span>
                        </div>
                        {t.verified_root_cause && (
                          <div className="text-emerald-800">
                            <strong>Nguyên nhân gốc:</strong> {t.verified_root_cause}
                          </div>
                        )}
                        {t.recommendations.map((rc) => (
                          <div
                            key={rc.version_no}
                            className="bg-white border border-slate-200 rounded p-2"
                          >
                            <div className="font-semibold text-indigo-900">
                              Phương án v{rc.version_no} ({rc.meeting_date}) —{' '}
                              {formatEffectivenessStatus(rc.effectiveness_status)}
                            </div>
                            <div>Hàng hiện tại: {rc.current_goods_action}</div>
                            {rc.process_change_summary && (
                              <div>Đổi công nghệ: {rc.process_change_summary}</div>
                            )}
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
                <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                  <div className="relative w-full sm:w-72">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={defectSearch}
                      onChange={(e) => setDefectSearch(e.target.value)}
                      placeholder="Lọc theo ngày, phân xưởng, tên lỗi..."
                      className="w-full border border-slate-300 rounded-lg pl-8 pr-3 py-1.5 text-xs bg-white focus:outline-none focus:border-[#4F46E5]"
                    />
                  </div>
                  <span className="text-xs text-slate-500">
                    Hiển thị <strong>{filteredDefectReports.length}</strong> lô kiểm tra BM.KTCN.04.03
                  </span>
                </div>

                {isMobile ? (
                  <div className="p-3 space-y-2.5">
                    {filteredDefectReports.map((rep) => {
                      const defectSummary = rep.is_100_pass
                        ? 'Đạt 100%'
                        : rep.rows
                            .map((r) => r.rework_defect_name || r.scrap_defect_name || '—')
                            .join(', ');
                      return (
                        <div
                          key={rep.line_id}
                          className="rounded-xl border border-slate-200 p-3 bg-slate-50/60 space-y-2 text-xs"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-mono font-bold text-slate-900">
                              {rep.report_date}
                            </span>
                            <span className="font-semibold text-slate-700 whitespace-normal break-words leading-snug">
                              {rep.workshop_name}
                            </span>
                          </div>
                          <div className="grid grid-cols-3 gap-2 text-center bg-white rounded-lg border border-slate-200 p-2">
                            <div>
                              <div className="text-[10px] text-slate-500">Đánh giá</div>
                              <div className="font-bold tabular-nums">{rep.evaluated_qty}</div>
                            </div>
                            <div>
                              <div className="text-[10px] text-amber-800">Xử lý</div>
                              <div className="font-semibold text-amber-800 tabular-nums">
                                {rep.rework_qty} ({rep.rework_rate_pct}%)
                              </div>
                            </div>
                            <div>
                              <div className="text-[10px] text-rose-700">Hỏng</div>
                              <div className="font-semibold text-rose-700 tabular-nums">
                                {rep.scrap_qty} ({rep.scrap_rate_pct}%)
                              </div>
                            </div>
                          </div>
                          <div className="text-slate-700 whitespace-normal break-words leading-snug">
                            <span className="font-semibold text-slate-500">Chi tiết: </span>
                            {defectSummary}
                          </div>
                          {rep.photos.length > 0 && (
                            <a
                              href={`/?album=${rep.album_share_token}`}
                              target="_blank"
                              rel="noreferrer"
                              className="min-h-[44px] inline-flex items-center gap-1.5 text-[#4F46E5] font-semibold hover:underline"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                              Xem album ({rep.photos.length} ảnh)
                            </a>
                          )}
                        </div>
                      );
                    })}
                    {filteredDefectReports.length === 0 && (
                      <div className="p-6 text-center text-slate-400">
                        Chưa có báo cáo kiểm tra BM.KTCN.04.03 khớp bộ lọc.
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs border-collapse">
                      <thead>
                        <tr className="bg-slate-100/90 text-slate-700 border-b border-slate-200 text-left">
                          <th className="py-2.5 px-3 font-bold whitespace-nowrap">Ngày báo cáo</th>
                          <th className="py-2.5 px-3 font-bold whitespace-nowrap">Phân xưởng</th>
                          <th className="py-2.5 px-3 font-bold text-right whitespace-nowrap">
                            SL Đánh giá
                          </th>
                          <th className="py-2.5 px-3 font-bold text-right whitespace-nowrap">
                            SL Xử lý
                          </th>
                          <th className="py-2.5 px-3 font-bold text-right whitespace-nowrap">
                            SL Hỏng
                          </th>
                          <th className="py-2.5 px-3 font-bold whitespace-nowrap">
                            Chi tiết lỗi ghi nhận
                          </th>
                          <th className="py-2.5 px-3 font-bold whitespace-nowrap">Album ảnh</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredDefectReports.map((rep) => {
                          const defectSummary = rep.is_100_pass
                            ? 'Đạt 100%'
                            : rep.rows
                                .map((r) => r.rework_defect_name || r.scrap_defect_name || '—')
                                .join(', ');
                          return (
                            <tr key={rep.line_id} className="hover:bg-slate-50/80 transition">
                              <td className="py-2.5 px-3 font-mono font-bold text-slate-900 whitespace-nowrap">
                                {rep.report_date}
                              </td>
                              <td className="py-2.5 px-3 font-semibold text-slate-900 whitespace-normal break-words leading-snug">
                                {rep.workshop_name}
                              </td>
                              <td className="py-2.5 px-3 text-right font-bold tabular-nums whitespace-nowrap">
                                {rep.evaluated_qty}
                              </td>
                              <td className="py-2.5 px-3 text-right text-amber-800 font-semibold tabular-nums whitespace-nowrap">
                                {rep.rework_qty} ({rep.rework_rate_pct}%)
                              </td>
                              <td className="py-2.5 px-3 text-right text-rose-700 font-semibold tabular-nums whitespace-nowrap">
                                {rep.scrap_qty} ({rep.scrap_rate_pct}%)
                              </td>
                              <td
                                className="py-2.5 px-3 text-slate-600 min-w-[180px] whitespace-normal break-words leading-snug"
                                title={defectSummary}
                              >
                                {defectSummary}
                              </td>
                              <td className="py-2.5 px-3 whitespace-nowrap">
                                {rep.photos.length > 0 ? (
                                  <a
                                    href={`/?album=${rep.album_share_token}`}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="inline-flex items-center gap-1 text-[#4F46E5] font-semibold hover:underline whitespace-nowrap"
                                  >
                                    <ExternalLink className="w-3 h-3" />
                                    {rep.photos.length} ảnh
                                  </a>
                                ) : (
                                  '—'
                                )}
                              </td>
                            </tr>
                          );
                        })}
                        {filteredDefectReports.length === 0 && (
                          <tr>
                            <td colSpan={7} className="p-8 text-center text-slate-400">
                              Chưa có báo cáo kiểm tra BM.KTCN.04.03 khớp bộ lọc.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 3: Nhật ký Đúc 1 (BM.KTCN.04.02) */}
          {activeTab === 'casting' && (
            <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="p-3.5 sm:p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3 w-full sm:w-auto">
                  <div className="relative w-full sm:w-64">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={castingSearch}
                      onChange={(e) => setCastingSearch(e.target.value)}
                      placeholder="Tìm ngày đúc, mã mẻ, thùng..."
                      className="w-full border border-slate-300 rounded-lg pl-8 pr-3 py-1.5 text-xs bg-white focus:outline-none focus:border-[#4F46E5]"
                    />
                  </div>
                  <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={castingOnlyViolations}
                      onChange={(e) => setCastingOnlyViolations(e.target.checked)}
                      className="rounded border-slate-300 text-[#4F46E5]"
                    />
                    Chỉ hiện mẻ lệch thông số chuẩn ({dossierStats.castingViolationCount})
                  </label>
                </div>
                <span className="text-xs text-slate-500">
                  Hiển thị <strong>{filteredCastingReports.length}</strong> mẻ nấu rót BM.KTCN.04.02
                </span>
              </div>

              {isMobile ? (
                <div className="p-3 space-y-2.5">
                  {filteredCastingReports.map((cr) => {
                    const peerText =
                      cr.copoured_peers.length > 0
                        ? `Rót chung: ${cr.copoured_peers
                            .map((p) => `${p.product_code} (lỗi ${p.defect_rate_pct}%)`)
                            .join(', ')}`
                        : '';
                    const fullCastNote =
                      [cr.anomaly_note || '', peerText].filter(Boolean).join(' · ') || '—';
                    return (
                      <div
                        key={cr.line_id}
                        className={`rounded-xl border p-3 space-y-2 text-xs ${
                          cr.has_spec_violation
                            ? 'border-rose-200 bg-rose-50/60'
                            : 'border-slate-200 bg-slate-50/60'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono font-bold text-slate-900">
                            {cr.report_date} · Mẻ {cr.heat_code || '—'}
                          </span>
                          <span className="font-mono font-semibold text-[#4F46E5]">
                            Thùng: {cr.pour_group_code || '—'}
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-2 bg-white rounded-lg border border-slate-200 p-2">
                          <div>
                            <div className="text-[10px] text-slate-500">SL Đúc</div>
                            <div className="font-mono font-bold tabular-nums">
                              {cr.cast_qty_text} ({cr.cast_total_pcs} SP)
                            </div>
                          </div>
                          <div>
                            <div className="text-[10px] text-slate-500">Áp suất thực tế</div>
                            <div className="font-mono font-semibold flex items-center gap-1">
                              <span>{cr.vacuum_display}</span>
                              {cr.has_spec_violation && (
                                <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                              )}
                            </div>
                          </div>
                          <div>
                            <div className="text-[10px] text-slate-500">Nhiệt rót</div>
                            <div className="font-mono">{cr.pour_temp_c ?? '—'} °C</div>
                          </div>
                          <div>
                            <div className="text-[10px] text-slate-500">Vận tốc</div>
                            <div className="font-mono">{cr.pour_speed_kgs ?? '—'} kg/s</div>
                          </div>
                        </div>
                        <div className="text-slate-700 whitespace-normal break-words leading-snug">
                          <span className="font-semibold text-slate-500">Ghi chú: </span>
                          {fullCastNote}
                        </div>
                      </div>
                    );
                  })}
                  {filteredCastingReports.length === 0 && (
                    <div className="p-6 text-center text-slate-400">
                      Chưa có nhật ký đúc BM.KTCN.04.02 khớp bộ lọc.
                    </div>
                  )}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="bg-slate-100/90 text-slate-700 border-b border-slate-200 text-left">
                        <th className="py-2.5 px-3 font-bold whitespace-nowrap">Ngày đúc</th>
                        <th className="py-2.5 px-3 font-bold whitespace-nowrap">Mã mẻ</th>
                        <th className="py-2.5 px-3 font-bold whitespace-nowrap">Thùng chung</th>
                        <th className="py-2.5 px-3 font-bold text-center whitespace-nowrap">
                          SL Đúc
                        </th>
                        <th className="py-2.5 px-3 font-bold whitespace-nowrap">Áp suất thực tế</th>
                        <th className="py-2.5 px-3 font-bold whitespace-nowrap">Nhiệt rót</th>
                        <th className="py-2.5 px-3 font-bold whitespace-nowrap">Vận tốc</th>
                        <th className="py-2.5 px-3 font-bold whitespace-nowrap">
                          Ghi chú &amp; Mã rót chung
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredCastingReports.map((cr) => {
                        const peerText =
                          cr.copoured_peers.length > 0
                            ? `Rót chung: ${cr.copoured_peers
                                .map((p) => `${p.product_code} (lỗi ${p.defect_rate_pct}%)`)
                                .join(', ')}`
                            : '';
                        const fullCastNote =
                          [cr.anomaly_note || '', peerText].filter(Boolean).join(' · ') || '—';
                        return (
                          <tr
                            key={cr.line_id}
                            className={
                              cr.has_spec_violation
                                ? 'bg-rose-50/60 hover:bg-rose-50'
                                : 'hover:bg-slate-50/80'
                            }
                          >
                            <td className="py-2.5 px-3 font-mono font-bold text-slate-900 whitespace-nowrap">
                              {cr.report_date}
                            </td>
                            <td className="py-2.5 px-3 font-mono whitespace-nowrap">
                              {cr.heat_code || '—'}
                            </td>
                            <td className="py-2.5 px-3 font-mono font-semibold text-[#4F46E5] whitespace-nowrap">
                              {cr.pour_group_code || '—'}
                            </td>
                            <td className="py-2.5 px-3 text-center font-mono font-bold tabular-nums whitespace-nowrap">
                              {cr.cast_qty_text} ({cr.cast_total_pcs} SP)
                            </td>
                            <td className="py-2.5 px-3 font-mono whitespace-nowrap">
                              {cr.vacuum_display}
                              {cr.has_spec_violation && (
                                <AlertTriangle className="w-3.5 h-3.5 inline ml-1 text-rose-600" />
                              )}
                            </td>
                            <td className="py-2.5 px-3 font-mono whitespace-nowrap">
                              {cr.pour_temp_c ?? '—'} °C
                            </td>
                            <td className="py-2.5 px-3 font-mono whitespace-nowrap">
                              {cr.pour_speed_kgs ?? '—'} kg/s
                            </td>
                            <td
                              className="py-2.5 px-3 text-slate-600 min-w-[200px] whitespace-normal break-words leading-snug"
                              title={fullCastNote}
                            >
                              {fullCastNote}
                            </td>
                          </tr>
                        );
                      })}
                      {filteredCastingReports.length === 0 && (
                        <tr>
                          <td colSpan={8} className="p-8 text-center text-slate-400">
                            Chưa có nhật ký đúc BM.KTCN.04.02 khớp bộ lọc.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* TAB 4: Ảnh hiện trường & Cây 4 thư mục Drive */}
          {activeTab === 'photos' && (
            <div className="space-y-4">
              <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-4 space-y-2.5 text-xs">
                <div className="flex items-center gap-1.5 font-bold text-slate-800 whitespace-normal break-words">
                  <FolderGit2 className="w-4 h-4 text-[#4F46E5] shrink-0" />
                  <span>{workspace.drive_media_group.display_path}</span>
                </div>

                {workspace.drive_media_group.backend === 'local_sandbox' && (
                  <div className="rounded-lg border border-amber-200 bg-amber-50/90 px-3 py-2 text-[11.5px] text-amber-900 leading-relaxed whitespace-normal break-words">
                    Đang chạy chế độ kho nội bộ (<code>local_sandbox</code>) — chưa kết nối OAuth Google Drive thật nên nút{' '}
                    <strong>Đồng bộ Folder Drive</strong> chỉ quét thư mục nội bộ trên máy chủ, chưa tự kéo tệp từ{' '}
                    <code>drive.google.com</code> về. Bạn có thể bấm{' '}
                    <strong>+ Tải ảnh hiện trường</strong> ngay bên dưới để tải ảnh trực tiếp, hoặc nhờ Admin bật kết nối
                    Google Drive trong <em>Quản trị Hệ thống → Tích hợp</em>.
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {workspace.drive_media_group.subfolders.map((sf) => (
                    <div
                      key={sf.name}
                      className="border border-slate-200 rounded-lg p-3 bg-slate-50/70 space-y-1"
                    >
                      <div className="font-semibold text-slate-900">{sf.name}</div>
                      {sf.rag_policy === 'BLOCKED_CONFIDENTIAL' ? (
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-rose-700 bg-rose-50 border border-rose-200 px-1.5 py-0.5 rounded">
                          <ShieldOff className="w-3 h-3" /> Khóa bảo mật
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded">
                          <ShieldCheck className="w-3 h-3" /> {sf.file_count} tệp
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
                <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                  <div className="relative w-full sm:w-72">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={photoSearch}
                      onChange={(e) => setPhotoSearch(e.target.value)}
                      placeholder="Tìm tên ảnh, ngày báo cáo, xưởng..."
                      className="w-full border border-slate-300 rounded-lg pl-8 pr-3 py-1.5 text-xs bg-white focus:outline-none focus:border-[#4F46E5]"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="text-xs text-slate-500">
                      Hiển thị <strong>{filteredPhotos.length}</strong> ảnh hiện trường
                    </span>
                    {canEditDossier && <label
                      className={`vico-btn-primary min-h-[44px] md:min-h-0 px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                        uploadingPhotos ? 'opacity-60 pointer-events-none' : ''
                      }`}
                    >
                      <Upload className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>
                        {uploadingPhotos ? 'Đang tải ảnh...' : '+ Tải ảnh hiện trường'}
                      </span>
                      <input
                        type="file"
                        accept="image/*"
                        multiple
                        disabled={uploadingPhotos}
                        className="hidden"
                        onChange={(ev) => {
                          void handleUploadDossierPhotos(ev.target.files);
                          ev.target.value = '';
                        }}
                      />
                    </label>}
                  </div>
                </div>

                <div className="p-4">
                  {filteredPhotos.length > 0 ? (
                    <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 gap-3">
                      {filteredPhotos.map((ph) => (
                        <button
                          key={ph.file_ref}
                          type="button"
                          onClick={() => setLightboxPhoto(ph)}
                          className="group text-left border border-slate-200 rounded-lg overflow-hidden hover:border-[#4F46E5] transition"
                        >
                          <DrivePhotoImage
                            photo={ph}
                            className="w-full h-28 object-cover group-hover:scale-105 transition"
                          />
                          <div className="p-2 text-[11px] space-y-0.5">
                            <div className="font-semibold text-slate-800 whitespace-normal break-words leading-snug">
                              {ph.name}
                            </div>
                            <div className="text-slate-500 whitespace-normal break-words leading-snug">
                              {ph.report_date || ph.batch_folder}
                            </div>
                          </div>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-400 py-8 text-center">
                      Chưa có ảnh hiện trường khớp bộ lọc trong thư mục Ảnh lỗi của sản phẩm này.
                    </p>
                  )}
                </div>
              </div>
            </div>
          )}
        </>
      )}

      <ConfirmReasonModal
        open={photoToDelete !== null}
        title="Xóa ảnh hiện trường?"
        description={
          photoToDelete
            ? `Ảnh "${photoToDelete.name}" sẽ bị xóa khỏi thư mục Ảnh lỗi của sản phẩm.`
            : undefined
        }
        confirmLabel="Xóa ảnh"
        variant="destructive"
        loading={deletingPhoto}
        onConfirm={handleDeleteDossierPhoto}
        onCancel={() => setPhotoToDelete(null)}
      />

      {/* Lightbox phóng to ảnh */}
      {lightboxPhoto && (
        <div
          onClick={() => setLightboxPhoto(null)}
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-xl max-w-3xl w-full overflow-hidden shadow-2xl"
          >
            <div className="px-4 py-2.5 bg-slate-900 text-white flex items-start justify-between gap-2 text-xs">
              <span className="font-semibold whitespace-normal break-words leading-snug min-w-0 flex-1 pt-0.5">{lightboxPhoto.name}</span>
              {/* Ảnh thuộc phiếu báo cáo (có report_date) chỉ được xóa từ chính phiếu đó */}
              {canManageProduct && !lightboxPhoto.report_date && (
                <button
                  type="button"
                  onClick={() => setPhotoToDelete(lightboxPhoto)}
                  title="Xóa ảnh"
                  aria-label="Xóa ảnh hiện trường"
                  className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 sm:h-8 sm:w-8 hover:bg-slate-700 text-rose-300 rounded-lg inline-flex items-center justify-center shrink-0"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setLightboxPhoto(null)}
                title="Đóng"
                aria-label="Đóng xem ảnh"
                className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 sm:h-8 sm:w-8 hover:bg-slate-700 rounded-lg inline-flex items-center justify-center shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 bg-slate-950 flex justify-center max-h-[80vh] overflow-auto">
              <DrivePhotoImage
                photo={lightboxPhoto}
                className="max-h-[75vh] w-auto object-contain rounded"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
