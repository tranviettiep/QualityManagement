import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useBusyAction } from '../hooks/useBusyAction';
import {
  AlertTriangle,
  Bell,
  Building2,
  CheckCircle2,
  ChevronDown,
  Clock,
  Columns3,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FolderGit2,
  FolderSearch,
  Layers,
  Link2,
  MoreHorizontal,
  Package,
  PauseCircle,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { apiFetch, apiFetchBlob, apiPostFormData } from '../api';
import {
  ColumnVisibilityDef,
  useColumnVisibility,
} from '../hooks/useColumnVisibility';
import {
  AuthSession,
  CustomerItem,
  DefectTypeItem,
  FactoryItem,
  MaterialMetaResponse,
  ProductChatSummaryItem,
  ProductCodePreview,
  ProductFamilyItem,
  ProductGroupItem,
  ProductItem,
  ShiftItem,
  WorkshopUnitItem,
} from '../types';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { downloadAuthedFile } from '../utils/download';
import { ExcelHistoricalImporterPanel } from './ExcelHistoricalImporterPanel';
import { MaterialCatalogPanel } from './MaterialCatalogPanel';
import { ProductDossierView } from './ProductDossierView';
import { ConfirmReasonModal } from './ui/ConfirmReasonModal';
import { useToast } from './ui/ToastProvider';

type HubSubTab =
  | 'products'
  | 'materials'
  | 'customers'
  | 'families'
  | 'groups'
  | 'workshops'
  | 'defects'
  | 'excel_import';

type ProductStatusFilter = 'ALL' | 'ACTIVE' | 'INACTIVE' | 'NO_DRIVE';
type ProdColKey =
  | 'customer'
  | 'family'
  | 'group'
  | 'steel_grade'
  | 'weight'
  | 'dossier'
  | 'drive'
  | 'status';
type WsSectionFilter = 'ALL' | 'FACTORIES' | 'WORKSHOPS' | 'SHIFTS';
type WsCreateMode = 'factory' | 'workshop' | 'shift' | null;

const PROD_COL_DEFS: ColumnVisibilityDef<ProdColKey>[] = [
  { key: 'customer', label: 'Khách hàng', defaultVisible: true },
  { key: 'family', label: 'Họ SP', defaultVisible: true },
  { key: 'group', label: 'Nhóm SP', defaultVisible: true },
  { key: 'steel_grade', label: 'Mác thép', defaultVisible: true },
  { key: 'weight', label: 'Đơn trọng (kg)', defaultVisible: true },
  { key: 'dossier', label: 'Hồ sơ Kỹ thuật SP', defaultVisible: true },
  { key: 'drive', label: 'Folder Drive', defaultVisible: true },
  { key: 'status', label: 'Trạng thái SX', defaultVisible: true },
];

function formatDriveInputFromRef(folderRef: string | null | undefined): string {
  if (!folderRef) return '';
  if (folderRef.startsWith('http://') || folderRef.startsWith('https://')) return folderRef;
  if (!folderRef.includes('/') && !folderRef.includes('\\')) {
    return `https://drive.google.com/drive/folders/${folderRef}`;
  }
  return folderRef;
}

interface CatalogExcelBarProps {
  canManage: boolean;
  exportPath: string;
  importPath: string;
  filenamePrefix: string;
  catalogLabel: string;
  onSuccess: (msg: string) => void;
}

const CatalogExcelBar: React.FC<CatalogExcelBarProps> = ({
  canManage,
  exportPath,
  importPath,
  filenamePrefix,
  catalogLabel,
  onSuccess,
}) => {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const handleExport = async () => {
    setBusy(true);
    try {
      const blob = await apiFetchBlob(exportPath);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${filenamePrefix}_${new Date().toISOString().slice(0, 10)}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  // File mẫu Import: cùng cột với Export, chưa có dữ liệu, kèm sheet "Hướng dẫn"
  const handleDownloadTemplate = async () => {
    setBusy(true);
    try {
      await downloadAuthedFile(
        importPath.replace(/import-excel$/, 'template.xlsx'),
        `Mau_Import_${filenamePrefix.replace(/^Danh_Muc_/, '')}.xlsx`,
      );
    } catch (err) {
      toast.error((err as Error).message || 'Không thể tải file mẫu.');
    } finally {
      setBusy(false);
    }
  };

  const handleImport = async (file: File | null) => {
    if (!file) return;
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', file, file.name);
      const res = await apiPostFormData<{ created_count: number; updated_count: number }>(
        importPath,
        fd,
      );
      onSuccess(
        `Đã nạp Excel ${catalogLabel}: thêm mới ${res.created_count} dòng, cập nhật ${res.updated_count} dòng!`,
      );
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      {canManage && (
        <>
          <input
            ref={fileRef}
            type="file"
            accept=".xlsx,.xls"
            className="hidden"
            onChange={(e) => handleImport(e.target.files?.[0] || null)}
          />
          <button
            type="button"
            disabled={busy}
            onClick={handleDownloadTemplate}
            title={`Tải file Excel mẫu để điền ${catalogLabel} rồi Import`}
            className="min-h-[44px] md:min-h-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-60 text-slate-700 font-semibold transition"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
            Tải file mẫu
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => fileRef.current?.click()}
            className="min-h-[44px] md:min-h-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-60 text-slate-700 font-semibold transition"
          >
            <Upload className="w-3.5 h-3.5 text-[#4F46E5]" />
            Import Excel
          </button>
        </>
      )}
      <button
        type="button"
        disabled={busy}
        onClick={handleExport}
        className="min-h-[44px] md:min-h-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-60 text-slate-700 font-semibold transition"
      >
        <Download className="w-3.5 h-3.5 text-emerald-600" />
        Export Excel
      </button>
    </div>
  );
};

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

export interface NccnDataHubPageProps {
  session: AuthSession;
  externalDossierProductId?: number | null;
  onClearExternalDossierProduct?: () => void;
  onOpenKphTicket?: (ticketId: number) => void;
  onToggleCompactSidebar?: (forced: boolean) => void;
}

export const NccnDataHubPage: React.FC<NccnDataHubPageProps> = ({
  session,
  externalDossierProductId = null,
  onClearExternalDossierProduct,
  onOpenKphTicket,
  onToggleCompactSidebar,
}) => {
  const { toast } = useToast();
  const isMobile = useIsMobile();
  const canManage = Boolean(session.permissions['catalog.manage']);
  const canViewDossier = Boolean(session.permissions['ai_chat.access']);
  const canViewKph = Boolean(session.permissions['tech_meeting.view']);

  const [subTab, setSubTab] = useState<HubSubTab>('products');
  const [refreshing, setRefreshing] = useState(false);

  // Unified confirmation modal & dropdown menus
  type NccnConfirmAction =
    | { kind: 'delete_product'; product: ProductItem }
    | { kind: 'toggle_prod_status'; product: ProductItem }
    | { kind: 'delete_customer'; customer: CustomerItem }
    | { kind: 'delete_family'; family: ProductFamilyItem }
    | { kind: 'delete_group'; group: ProductGroupItem }
    | { kind: 'delete_factory'; factory: FactoryItem }
    | { kind: 'delete_workshop'; workshop: WorkshopUnitItem }
    | { kind: 'delete_shift'; shift: ShiftItem }
    | { kind: 'delete_defect'; defect: DefectTypeItem };
  const [pendingConfirm, setPendingConfirm] = useState<NccnConfirmAction | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [openRowMenuId, setOpenRowMenuId] = useState<number | null>(null);
  const [prodToolsBusy, setProdToolsBusy] = useState(false);
  const prodImportRef = useRef<HTMLInputElement | null>(null);
  const prodToolsRef = useRef<HTMLDivElement | null>(null);
  const prodTableRef = useRef<HTMLDivElement | null>(null);

  const notifySuccess = (msg: string) => {
    toast.success(msg);
  };

  const [products, setProducts] = useState<ProductItem[]>([]);
  const [dossierSummaries, setDossierSummaries] = useState<ProductChatSummaryItem[]>([]);
  const [loadingDossierSummaries, setLoadingDossierSummaries] = useState(false);
  const [creatingProduct, runCreateProduct] = useBusyAction();
  const [customers, setCustomers] = useState<CustomerItem[]>([]);
  const [families, setFamilies] = useState<ProductFamilyItem[]>([]);
  const [groups, setGroups] = useState<ProductGroupItem[]>([]);
  const [factories, setFactories] = useState<FactoryItem[]>([]);
  const [workshops, setWorkshops] = useState<WorkshopUnitItem[]>([]);
  const [shifts, setShifts] = useState<ShiftItem[]>([]);
  const [defectTypes, setDefectTypes] = useState<DefectTypeItem[]>([]);
  const [materialMeta, setMaterialMeta] = useState<MaterialMetaResponse | null>(null);
  const [externalMaterialGrade, setExternalMaterialGrade] = useState<string | null>(null);

  // --- HỒ SƠ KỸ THUẬT SẢN PHẨM (TÍCH HỢP TRONG DANH SÁCH SP) ---
  const [dossierProductId, setDossierProductId] = useState<number | null>(null);
  const [dossierRefreshTick, setDossierRefreshTick] = useState(0);

  useEffect(() => {
    if (!onToggleCompactSidebar) return;
    const isDossierOpen =
      subTab === 'products' && dossierProductId !== null && canViewDossier;
    onToggleCompactSidebar(isDossierOpen);
    return () => onToggleCompactSidebar(false);
  }, [subTab, dossierProductId, canViewDossier, onToggleCompactSidebar]);

  // --- 1. SẢN PHẨM ---
  const [showCreateProdForm, setShowCreateProdForm] = useState(false);
  const [showPendingProposals, setShowPendingProposals] = useState(false);
  const [prodName, setProdName] = useState('');
  const [custId, setCustId] = useState<number>(0);
  const [approvingProposal, runApproveProposal] = useBusyAction();
  const [proposalGrades, setProposalGrades] = useState<Record<number, string>>({});
  const [grpId, setGrpId] = useState<number>(0);
  const [prodFamId, setProdFamId] = useState<number>(0);
  const [steelGrade, setSteelGrade] = useState('SCW480');
  const [unitWeight, setUnitWeight] = useState('');
  const [manualDriveUrl, setManualDriveUrl] = useState('');
  const [codePreview, setCodePreview] = useState<ProductCodePreview | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [filterCustId, setFilterCustId] = useState<number>(0);
  const [filterFamId, setFilterFamId] = useState<number>(0);
  const [filterGrpId, setFilterGrpId] = useState<number>(0);
  const [filterSteelGrade, setFilterSteelGrade] = useState('');
  const [filterStatus, setFilterStatus] = useState<ProductStatusFilter>('ACTIVE');
  const [showProdColMenu, setShowProdColMenu] = useState(false);
  const {
    visibleCols: visibleProdCols,
    toggleCol: toggleProdCol,
    resetCols: resetProdCols,
  } = useColumnVisibility<ProdColKey>('vico.nccn.products.cols', PROD_COL_DEFS);

  const [editingProd, setEditingProd] = useState<ProductItem | null>(null);
  const [editName, setEditName] = useState('');
  const [editSteelGrade, setEditSteelGrade] = useState('');
  const [editFamilyId, setEditFamilyId] = useState<number>(0);
  const [editWeight, setEditWeight] = useState('');
  const [editDriveUrl, setEditDriveUrl] = useState('');
  const [editActive, setEditActive] = useState(true);
  const [savingEdit, setSavingEdit] = useState(false);

  // --- 2. KHÁCH HÀNG ---
  const [showCreateCustForm, setShowCreateCustForm] = useState(false);
  const [newCustType, setNewCustType] = useState<'ENTERPRISE' | 'INDIVIDUAL'>('ENTERPRISE');
  const [newCustCode, setNewCustCode] = useState('');
  const [newCustName, setNewCustName] = useState('');
  const [newCustAliases, setNewCustAliases] = useState('');
  const [newCustNotes, setNewCustNotes] = useState('');
  const [custSearch, setCustSearch] = useState('');
  const [custTypeFilter, setCustTypeFilter] = useState<'ALL' | 'ENTERPRISE' | 'INDIVIDUAL'>('ALL');
  const [custHasProdFilter, setCustHasProdFilter] = useState<'ALL' | 'HAS_PROD' | 'NO_PROD'>('ALL');
  const [editingCust, setEditingCust] = useState<CustomerItem | null>(null);
  const [editCustCode, setEditCustCode] = useState('');
  const [editCustName, setEditCustName] = useState('');
  const [editCustType, setEditCustType] = useState<'ENTERPRISE' | 'INDIVIDUAL'>('ENTERPRISE');
  const [editCustAliases, setEditCustAliases] = useState('');
  const [editCustNotes, setEditCustNotes] = useState('');

  // --- 3A. HỌ SẢN PHẨM ---
  const [showCreateFamForm, setShowCreateFamForm] = useState(false);
  const [newFamCode, setNewFamCode] = useState('');
  const [newFamName, setNewFamName] = useState('');
  const [newFamSeq, setNewFamSeq] = useState('1');
  const [newFamDesc, setNewFamDesc] = useState('');
  const [famSearch, setFamSearch] = useState('');
  const [editingFam, setEditingFam] = useState<ProductFamilyItem | null>(null);
  const [editFamCode, setEditFamCode] = useState('');
  const [editFamName, setEditFamName] = useState('');
  const [editFamSeq, setEditFamSeq] = useState('1');
  const [editFamDesc, setEditFamDesc] = useState('');

  // --- 3B. NHÓM SP CHUẨN ---
  const [showCreateGrpForm, setShowCreateGrpForm] = useState(false);
  const [newGrpCode, setNewGrpCode] = useState('');
  const [newGrpName, setNewGrpName] = useState('');
  const [newGrpFamId, setNewGrpFamId] = useState<number>(0);
  const [newGrpDesc, setNewGrpDesc] = useState('');
  const [grpSearch, setGrpSearch] = useState('');
  const [grpLenFilter, setGrpLenFilter] = useState<'ALL' | '1' | '2'>('ALL');
  const [editingGrp, setEditingGrp] = useState<ProductGroupItem | null>(null);
  const [editGrpCode, setEditGrpCode] = useState('');
  const [editGrpName, setEditGrpName] = useState('');
  const [editGrpFamId, setEditGrpFamId] = useState<number>(0);
  const [editGrpDesc, setEditGrpDesc] = useState('');

  // --- 4. NHÀ MÁY, PHÂN XƯỞNG & CA LÀM VIỆC ---
  const [wsSectionFilter, setWsSectionFilter] = useState<WsSectionFilter>('ALL');
  const [wsFactoryFilter, setWsFactoryFilter] = useState<number>(0);
  const [wsSearch, setWsSearch] = useState('');
  const [wsCreateMode, setWsCreateMode] = useState<WsCreateMode>(null);

  const [newFacCode, setNewFacCode] = useState('');
  const [newFacName, setNewFacName] = useState('');
  const [newFacDesc, setNewFacDesc] = useState('');
  const [editingFac, setEditingFac] = useState<FactoryItem | null>(null);
  const [editFacCode, setEditFacCode] = useState('');
  const [editFacName, setEditFacName] = useState('');
  const [editFacDesc, setEditFacDesc] = useState('');

  const [newWsFactoryId, setNewWsFactoryId] = useState<number>(0);
  const [newWsSeq, setNewWsSeq] = useState('10');
  const [newWsCode, setNewWsCode] = useState('');
  const [newWsName, setNewWsName] = useState('');
  const [newWsHasRep, setNewWsHasRep] = useState(true);
  const [newWsFormCode, setNewWsFormCode] = useState('BM.KTCN.04.03');
  const [newWsDesc, setNewWsDesc] = useState('');
  const [editingWs, setEditingWs] = useState<WorkshopUnitItem | null>(null);
  const [editWsFactoryId, setEditWsFactoryId] = useState<number>(0);
  const [editWsSeq, setEditWsSeq] = useState('1');
  const [editWsCode, setEditWsCode] = useState('');
  const [editWsName, setEditWsName] = useState('');
  const [editWsHasRep, setEditWsHasRep] = useState(false);
  const [editWsFormCode, setEditWsFormCode] = useState('BM.KTCN.04.03');
  const [editWsDesc, setEditWsDesc] = useState('');

  const [newShiftCode, setNewShiftCode] = useState('');
  const [newShiftName, setNewShiftName] = useState('');
  const [newShiftWsId, setNewShiftWsId] = useState<number>(0);
  const [newShiftStart, setNewShiftStart] = useState('07:00');
  const [newShiftEnd, setNewShiftEnd] = useState('17:00');
  const [newShiftCross, setNewShiftCross] = useState(false);
  const [editingShift, setEditingShift] = useState<ShiftItem | null>(null);
  const [editShiftCode, setEditShiftCode] = useState('');
  const [editShiftName, setEditShiftName] = useState('');
  const [editShiftWsId, setEditShiftWsId] = useState<number>(0);
  const [editShiftStart, setEditShiftStart] = useState('07:00');
  const [editShiftEnd, setEditShiftEnd] = useState('17:00');
  const [editShiftCross, setEditShiftCross] = useState(false);

  // --- 5. LOẠI LỖI CHUNG ---
  const [showCreateDefForm, setShowCreateDefForm] = useState(false);
  const [newDefCode, setNewDefCode] = useState('');
  const [newDefName, setNewDefName] = useState('');
  const [newDefCategory, setNewDefCategory] = useState('');
  const [newDefAliases, setNewDefAliases] = useState('');
  const [newDefCompound, setNewDefCompound] = useState(false);
  const [defSearch, setDefSearch] = useState('');
  const [defCatFilter, setDefCatFilter] = useState('');
  const [defCompoundFilter, setDefCompoundFilter] = useState<'ALL' | 'SINGLE' | 'COMPOUND'>('ALL');
  const [editingDef, setEditingDef] = useState<DefectTypeItem | null>(null);
  const canCloseEditModal = pendingConfirm === null && !savingEdit;
  useEscapeKey(editingProd !== null && canCloseEditModal, () => setEditingProd(null));
  useEscapeKey(editingCust !== null && canCloseEditModal, () => setEditingCust(null));
  useEscapeKey(editingFam !== null && canCloseEditModal, () => setEditingFam(null));
  useEscapeKey(editingGrp !== null && canCloseEditModal, () => setEditingGrp(null));
  useEscapeKey(editingFac !== null && canCloseEditModal, () => setEditingFac(null));
  useEscapeKey(editingWs !== null && canCloseEditModal, () => setEditingWs(null));
  useEscapeKey(editingShift !== null && canCloseEditModal, () => setEditingShift(null));
  useEscapeKey(editingDef !== null && canCloseEditModal, () => setEditingDef(null));
  const [editDefCode, setEditDefCode] = useState('');
  const [editDefName, setEditDefName] = useState('');
  const [editDefCategory, setEditDefCategory] = useState('');
  const [editDefAliases, setEditDefAliases] = useState('');
  const [editDefDesc, setEditDefDesc] = useState('');
  const [editDefCompound, setEditDefCompound] = useState(false);

  // Số liệu Hồ sơ KT SP (đếm ảnh trên Google Drive) chậm hơn hẳn các danh mục khác:
  // tải riêng ở nền để danh sách hiện ngay, không bắt cả trang đứng chờ Drive.
  const loadDossierSummaries = async () => {
    if (!canViewDossier) return;
    setLoadingDossierSummaries(true);
    try {
      setDossierSummaries(await apiFetch<ProductChatSummaryItem[]>('/api/ai-chat/products'));
    } catch {
      // Giữ số liệu cũ nếu Drive tạm lỗi
    } finally {
      setLoadingDossierSummaries(false);
    }
  };

  const loadAll = async () => {
    setRefreshing(true);
    void loadDossierSummaries();
    try {
      const [p, c, pf, g, f, w, s, dt, matMeta] = await Promise.all([
        apiFetch<ProductItem[]>('/api/products'),
        apiFetch<CustomerItem[]>('/api/catalog/customers'),
        apiFetch<ProductFamilyItem[]>('/api/catalog/product-families'),
        apiFetch<ProductGroupItem[]>('/api/catalog/product-groups'),
        apiFetch<FactoryItem[]>('/api/catalog/factories'),
        apiFetch<WorkshopUnitItem[]>('/api/catalog/workshops'),
        apiFetch<ShiftItem[]>('/api/catalog/shifts'),
        apiFetch<DefectTypeItem[]>('/api/catalog/defect-types'),
        apiFetch<MaterialMetaResponse>('/api/materials/meta').catch(() => null),
      ]);
      setProducts(p);
      setCustomers(c);
      setFamilies(pf);
      setGroups(g);
      setFactories(f);
      setWorkshops(w);
      setShifts(s);
      setDefectTypes(dt);
      if (matMeta) setMaterialMeta(matMeta);
      if (!custId && c.length > 0) setCustId(c[0].id);
      if (!grpId && g.length > 0) {
        const isGrp = g.find((x) => x.code === 'IS') || g[0];
        setGrpId(isGrp.id);
        if (!prodFamId && isGrp.product_family_id) {
          setProdFamId(isGrp.product_family_id);
        }
      }
      if (!newGrpFamId && pf.length > 0) setNewGrpFamId(pf[0].id);
      if (!newWsFactoryId && f.length > 0) setNewWsFactoryId(f[0].id);
    } finally {
      setRefreshing(false);
    }
  };

  useEffect(() => {
    loadAll().catch(console.error);
  }, []);

  useEffect(() => {
    if (externalDossierProductId != null) {
      setSubTab('products');
      setDossierProductId(externalDossierProductId);
      onClearExternalDossierProduct?.();
    }
  }, [externalDossierProductId, onClearExternalDossierProduct]);

  useEffect(() => {
    if (!custId || !grpId) return;
    apiFetch<ProductCodePreview>('/api/products/preview-code', {
      method: 'POST',
      body: JSON.stringify({
        customer_id: custId,
        product_group_id: grpId,
      }),
    })
      .then(setCodePreview)
      .catch(() => setCodePreview(null));
  }, [custId, grpId, products.length]);

  useEffect(() => {
    if (!showProdColMenu && openRowMenuId === null) return;
    const onDocMouseDown = (ev: MouseEvent) => {
      const target = ev.target as Node;
      if (showProdColMenu && prodToolsRef.current && !prodToolsRef.current.contains(target)) {
        setShowProdColMenu(false);
      }
      if (openRowMenuId !== null && prodTableRef.current && !prodTableRef.current.contains(target)) {
        setOpenRowMenuId(null);
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setShowProdColMenu(false);
        setOpenRowMenuId(null);
      }
    };
    document.addEventListener('mousedown', onDocMouseDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocMouseDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [showProdColMenu, openRowMenuId]);

  const handleExcelImported = async (msg: string) => {
    notifySuccess(msg);
    await loadAll();
  };

  const handleProductExportExcel = async () => {
    setProdToolsBusy(true);
    try {
      const blob = await apiFetchBlob('/api/products/export.xlsx');
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Danh_Muc_San_Pham_VICO_${new Date().toISOString().slice(0, 10)}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
      setShowProdColMenu(false);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setProdToolsBusy(false);
    }
  };

  const handleProductDownloadTemplate = async () => {
    setProdToolsBusy(true);
    try {
      await downloadAuthedFile('/api/products/template.xlsx', 'Mau_Import_San_Pham_VICO.xlsx');
      setShowProdColMenu(false);
    } catch (err) {
      toast.error((err as Error).message || 'Không thể tải file mẫu.');
    } finally {
      setProdToolsBusy(false);
    }
  };

  const handleProductImportExcel = async (file: File | null) => {
    if (!file) return;
    setProdToolsBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', file, file.name);
      const res = await apiPostFormData<{ created_count: number; updated_count: number }>(
        '/api/products/import-excel',
        fd,
      );
      setShowProdColMenu(false);
      await handleExcelImported(
        `Đã nạp Excel Danh mục Sản phẩm: thêm mới ${res.created_count} dòng, cập nhật ${res.updated_count} dòng!`,
      );
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setProdToolsBusy(false);
      if (prodImportRef.current) prodImportRef.current.value = '';
    }
  };

  // ================= HANDLERS: SẢN PHẨM =================
  const openEditModal = (prod: ProductItem) => {
    setEditingProd(prod);
    setEditName(prod.name);
    setEditSteelGrade(prod.steel_grade);
    setEditFamilyId(
      prod.product_family_id || prod.product_group?.product_family_id || 0,
    );
    setEditWeight(prod.weight_per_piece_kg != null ? String(prod.weight_per_piece_kg) : '');
    setEditDriveUrl(formatDriveInputFromRef(prod.drive_folder_ref));
    setEditActive(prod.is_active_production);
  };

  const handleCreateProduct = (e: React.FormEvent) => {
    e.preventDefault();
    // Khóa nút trong lúc máy chủ sinh mã & tạo cây thư mục Drive (vài giây): bấm tiếp bị bỏ qua
    void runCreateProduct(createProduct);
  };

  const createProduct = async () => {
    const trimmedManualDrive = manualDriveUrl.trim();
    try {
      const created = await apiFetch<ProductItem>('/api/products', {
        method: 'POST',
        body: JSON.stringify({
          name: prodName,
          customer_id: custId,
          product_group_id: grpId,
          product_family_id: prodFamId || null,
          steel_grade: steelGrade,
          weight_per_piece_kg: unitWeight.trim() ? Number(unitWeight) : null,
          manual_drive_folder_url: trimmedManualDrive || null,
          create_drive_folders: true,
        }),
      });
      notifySuccess(
        trimmedManualDrive
          ? `Đã tạo Mã SP chuẩn "${created.code}" & tạo đủ 4 thư mục con trong folder Drive đã gắn!`
          : `Đã tạo Mã SP chuẩn "${created.code}" & tự động tạo cây thư mục chuẩn trên Google Drive!`,
      );
      setProdName('');
      setUnitWeight('');
      setManualDriveUrl('');
      setShowCreateProdForm(false);
      await loadAll();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const handleSaveEditProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProd) return;
    const trimmedDrive = editDriveUrl.trim();
    setSavingEdit(true);
    try {
      const updated = await apiFetch<ProductItem>(`/api/products/${editingProd.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editName.trim(),
          steel_grade: editSteelGrade.trim(),
          product_family_id: editFamilyId || null,
          weight_per_piece_kg: editWeight.trim() ? Number(editWeight) : null,
          manual_drive_folder_url: trimmedDrive,
          is_active_production: editActive,
        }),
      });
      notifySuccess(`Đã cập nhật thông tin Sản phẩm "${updated.code}" thành công!`);
      setEditingProd(null);
      await loadAll();
      setDossierRefreshTick((t) => t + 1);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDeleteProduct = (p: ProductItem) => {
    setPendingConfirm({ kind: 'delete_product', product: p });
  };

  const handleToggleActiveProd = (p: ProductItem) => {
    setPendingConfirm({ kind: 'toggle_prod_status', product: p });
  };

  const handleApproveProposal = async (proposal: ProductItem) => {
    if (!custId || !grpId) return;
    const steelGrade = (proposal.steel_grade || proposalGrades[proposal.id] || '').trim();
    if (!steelGrade) {
      toast.warning(`Vui lòng nhập Mác thép cho đề xuất ${proposal.code} trước khi duyệt.`);
      return;
    }
    try {
      const approved = await apiFetch<ProductItem>(`/api/products/${proposal.id}/approve`, {
        method: 'POST',
        body: JSON.stringify({
          customer_id: custId,
          product_group_id: grpId,
          steel_grade: steelGrade,
          casting_process: 'LFC',
          is_active_production: true,
          create_drive_folders: false,
        }),
      });
      notifySuccess(
        `Đã duyệt đề xuất → sinh Mã chuẩn "${approved.code}". Vui lòng dán link Folder Google Drive cho sản phẩm!`,
      );
      await loadAll();
      openEditModal(approved);
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  // ================= HANDLERS: KHÁCH HÀNG =================
  const handleSuggestIndividualCust = async (name: string) => {
    setNewCustName(name);
    if (newCustType === 'INDIVIDUAL' && name.trim().length >= 3) {
      try {
        const res = await apiFetch<{ suggested_code: string }>(
          `/api/catalog/customers/suggest-individual-code?full_name=${encodeURIComponent(name)}`,
        );
        setNewCustCode(res.suggested_code);
      } catch {
        // ignore
      }
    }
  };

  const handleCreateCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const c = await apiFetch<CustomerItem>('/api/catalog/customers', {
        method: 'POST',
        body: JSON.stringify({
          code: newCustCode || null,
          name: newCustName,
          customer_type: newCustType,
          legacy_aliases: newCustAliases
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
          notes: newCustNotes.trim() || null,
        }),
      });
      notifySuccess(`Đã thêm Khách hàng ${c.code} (${c.name})`);
      setNewCustCode('');
      setNewCustName('');
      setNewCustAliases('');
      setNewCustNotes('');
      setShowCreateCustForm(false);
      await loadAll();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const openEditCustomer = (c: CustomerItem) => {
    setEditingCust(c);
    setEditCustCode(c.code);
    setEditCustName(c.name);
    setEditCustType(c.customer_type === 'INDIVIDUAL' ? 'INDIVIDUAL' : 'ENTERPRISE');
    setEditCustAliases((c.legacy_aliases || []).join(', '));
    setEditCustNotes(c.notes || '');
  };

  const handleSaveEditCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCust) return;
    try {
      const updated = await apiFetch<CustomerItem>(`/api/catalog/customers/${editingCust.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          code: editCustCode.trim(),
          name: editCustName.trim(),
          customer_type: editCustType,
          legacy_aliases: editCustAliases
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
          notes: editCustNotes.trim() || null,
        }),
      });
      notifySuccess(`Đã cập nhật Khách hàng "${updated.code}".`);
      setEditingCust(null);
      await loadAll();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const handleDeleteCustomer = (c: CustomerItem) => {
    setPendingConfirm({ kind: 'delete_customer', customer: c });
  };

  // ================= HANDLERS: HỌ SẢN PHẨM & NHÓM SP CHUẨN =================
  const handleCreateFamily = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const created = await apiFetch<ProductFamilyItem>('/api/catalog/product-families', {
        method: 'POST',
        body: JSON.stringify({
          code: newFamCode.trim(),
          name: newFamName.trim(),
          sequence_order: Number(newFamSeq) || families.length + 1,
          description: newFamDesc.trim() || null,
        }),
      });
      notifySuccess(`Đã thêm Họ sản phẩm "${created.name}" (${created.code}).`);
      setNewFamCode('');
      setNewFamName('');
      setNewFamDesc('');
      setShowCreateFamForm(false);
      await loadAll();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const openEditFamily = (fam: ProductFamilyItem) => {
    setEditingFam(fam);
    setEditFamCode(fam.code);
    setEditFamName(fam.name);
    setEditFamSeq(String(fam.sequence_order));
    setEditFamDesc(fam.description || '');
  };

  const handleSaveEditFamily = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingFam) return;
    try {
      const updated = await apiFetch<ProductFamilyItem>(
        `/api/catalog/product-families/${editingFam.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            code: editFamCode.trim(),
            name: editFamName.trim(),
            sequence_order: Number(editFamSeq) || 1,
            description: editFamDesc.trim() || null,
          }),
        },
      );
      notifySuccess(`Đã cập nhật Họ sản phẩm "${updated.name}".`);
      setEditingFam(null);
      await loadAll();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const handleDeleteFamily = (fam: ProductFamilyItem) => {
    setPendingConfirm({ kind: 'delete_family', family: fam });
  };

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const created = await apiFetch<ProductGroupItem>('/api/catalog/product-groups', {
        method: 'POST',
        body: JSON.stringify({
          code: newGrpCode.trim(),
          name: newGrpName.trim(),
          product_family_id: newGrpFamId || null,
          description: newGrpDesc.trim() || null,
        }),
      });
      notifySuccess(`Đã thêm Nhóm SP chuẩn "${created.code} — ${created.name}".`);
      setNewGrpCode('');
      setNewGrpName('');
      setNewGrpDesc('');
      setShowCreateGrpForm(false);
      await loadAll();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const openEditGroup = (g: ProductGroupItem) => {
    setEditingGrp(g);
    setEditGrpCode(g.code);
    setEditGrpName(g.name);
    setEditGrpFamId(g.product_family_id || 0);
    setEditGrpDesc(g.description || '');
  };

  const handleSaveEditGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingGrp) return;
    try {
      const updated = await apiFetch<ProductGroupItem>(
        `/api/catalog/product-groups/${editingGrp.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            code: editGrpCode.trim(),
            name: editGrpName.trim(),
            product_family_id: editGrpFamId || null,
            description: editGrpDesc.trim() || null,
          }),
        },
      );
      notifySuccess(`Đã cập nhật Nhóm SP "${updated.code}".`);
      setEditingGrp(null);
      await loadAll();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const handleDeleteGroup = (g: ProductGroupItem) => {
    setPendingConfirm({ kind: 'delete_group', group: g });
  };

  // ================= HANDLERS: NHÀ MÁY, XƯỞNG, CA =================
  const handleCreateFactory = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const created = await apiFetch<FactoryItem>('/api/catalog/factories', {
        method: 'POST',
        body: JSON.stringify({
          code: newFacCode.trim(),
          name: newFacName.trim(),
          description: newFacDesc.trim() || null,
        }),
      });
      notifySuccess(`Đã thêm Nhà máy "${created.code}".`);
      setNewFacCode('');
      setNewFacName('');
      setNewFacDesc('');
      setWsCreateMode(null);
      await loadAll();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const openEditFactory = (f: FactoryItem) => {
    setEditingFac(f);
    setEditFacCode(f.code);
    setEditFacName(f.name);
    setEditFacDesc(f.description || '');
  };

  const handleSaveEditFactory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingFac) return;
    try {
      const updated = await apiFetch<FactoryItem>(`/api/catalog/factories/${editingFac.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          code: editFacCode.trim(),
          name: editFacName.trim(),
          description: editFacDesc.trim() || null,
        }),
      });
      notifySuccess(`Đã cập nhật Nhà máy "${updated.code}".`);
      setEditingFac(null);
      await loadAll();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const handleDeleteFactory = (f: FactoryItem) => {
    setPendingConfirm({ kind: 'delete_factory', factory: f });
  };

  const handleCreateWorkshop = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newWsFactoryId) {
      toast.warning('Vui lòng chọn Nhà máy trực thuộc.');
      return;
    }
    try {
      const created = await apiFetch<WorkshopUnitItem>('/api/catalog/workshops', {
        method: 'POST',
        body: JSON.stringify({
          factory_id: newWsFactoryId,
          sequence_order: Number(newWsSeq) || 1,
          code: newWsCode.trim(),
          name: newWsName.trim(),
          has_daily_report: newWsHasRep,
          default_form_code: newWsHasRep ? newWsFormCode : null,
          description: newWsDesc.trim() || null,
        }),
      });
      notifySuccess(`Đã thêm Phân xưởng "${created.code} — ${created.name}".`);
      setNewWsCode('');
      setNewWsName('');
      setNewWsDesc('');
      setWsCreateMode(null);
      await loadAll();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const handleToggleWorkshopReport = async (w: WorkshopUnitItem) => {
    const nextHas = !w.has_daily_report;
    const nextForm = nextHas
      ? w.code.includes('DUC')
        ? 'BM.KTCN.04.02'
        : 'BM.KTCN.04.03'
      : null;
    try {
      await apiFetch(`/api/catalog/workshops/${w.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ has_daily_report: nextHas, default_form_code: nextForm }),
      });
      await loadAll();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const openEditWorkshop = (w: WorkshopUnitItem) => {
    setEditingWs(w);
    setEditWsFactoryId(w.factory_id);
    setEditWsSeq(String(w.sequence_order));
    setEditWsCode(w.code);
    setEditWsName(w.name);
    setEditWsHasRep(w.has_daily_report);
    setEditWsFormCode(w.default_form_code || 'BM.KTCN.04.03');
    setEditWsDesc(w.description || '');
  };

  const handleSaveEditWorkshop = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingWs) return;
    try {
      const updated = await apiFetch<WorkshopUnitItem>(`/api/catalog/workshops/${editingWs.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          factory_id: editWsFactoryId,
          sequence_order: Number(editWsSeq) || 1,
          code: editWsCode.trim(),
          name: editWsName.trim(),
          has_daily_report: editWsHasRep,
          default_form_code: editWsHasRep ? editWsFormCode : null,
          description: editWsDesc.trim() || null,
        }),
      });
      notifySuccess(`Đã cập nhật Phân xưởng "${updated.code}".`);
      setEditingWs(null);
      await loadAll();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const handleDeleteWorkshop = (w: WorkshopUnitItem) => {
    setPendingConfirm({ kind: 'delete_workshop', workshop: w });
  };

  const handleCreateShift = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const created = await apiFetch<ShiftItem>('/api/catalog/shifts', {
        method: 'POST',
        body: JSON.stringify({
          code: newShiftCode.trim(),
          name: newShiftName.trim(),
          workshop_unit_id: newShiftWsId || null,
          start_time: newShiftStart.trim(),
          end_time: newShiftEnd.trim(),
          crosses_midnight: newShiftCross,
        }),
      });
      notifySuccess(`Đã thêm Ca làm việc "${created.code}".`);
      setNewShiftCode('');
      setNewShiftName('');
      setWsCreateMode(null);
      await loadAll();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const openEditShift = (s: ShiftItem) => {
    setEditingShift(s);
    setEditShiftCode(s.code);
    setEditShiftName(s.name);
    setEditShiftWsId(s.workshop_unit_id || 0);
    setEditShiftStart(s.start_time);
    setEditShiftEnd(s.end_time);
    setEditShiftCross(s.crosses_midnight);
  };

  const handleSaveEditShift = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingShift) return;
    try {
      const updated = await apiFetch<ShiftItem>(`/api/catalog/shifts/${editingShift.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          code: editShiftCode.trim(),
          name: editShiftName.trim(),
          workshop_unit_id: editShiftWsId || null,
          start_time: editShiftStart.trim(),
          end_time: editShiftEnd.trim(),
          crosses_midnight: editShiftCross,
        }),
      });
      notifySuccess(`Đã cập nhật Ca làm việc "${updated.code}".`);
      setEditingShift(null);
      await loadAll();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const handleDeleteShift = (s: ShiftItem) => {
    setPendingConfirm({ kind: 'delete_shift', shift: s });
  };

  // ================= HANDLERS: LOẠI LỖI CHUNG =================
  const handleCreateDefectType = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const created = await apiFetch<DefectTypeItem>('/api/catalog/defect-types', {
        method: 'POST',
        body: JSON.stringify({
          code: newDefCode.trim(),
          name: newDefName.trim(),
          category: newDefCategory.trim() || null,
          is_compound: newDefCompound,
          legacy_names: newDefAliases
            .split(',')
            .map((x) => x.trim())
            .filter(Boolean),
        }),
      });
      notifySuccess(`Đã thêm Loại lỗi "${created.code} — ${created.name}".`);
      setNewDefCode('');
      setNewDefName('');
      setNewDefCategory('');
      setNewDefAliases('');
      setNewDefCompound(false);
      setShowCreateDefForm(false);
      await loadAll();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const openEditDefectType = (d: DefectTypeItem) => {
    setEditingDef(d);
    setEditDefCode(d.code);
    setEditDefName(d.name);
    setEditDefCategory(d.category || '');
    setEditDefAliases((d.legacy_names || []).join(', '));
    setEditDefDesc(d.description || '');
    setEditDefCompound(d.is_compound);
  };

  const handleSaveEditDefectType = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingDef) return;
    try {
      const updated = await apiFetch<DefectTypeItem>(`/api/catalog/defect-types/${editingDef.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          code: editDefCode.trim(),
          name: editDefName.trim(),
          category: editDefCategory.trim() || null,
          is_compound: editDefCompound,
          legacy_names: editDefAliases
            .split(',')
            .map((x) => x.trim())
            .filter(Boolean),
          description: editDefDesc.trim() || null,
        }),
      });
      notifySuccess(`Đã cập nhật Loại lỗi "${updated.code}".`);
      setEditingDef(null);
      await loadAll();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const handleDeleteDefectType = (d: DefectTypeItem) => {
    setPendingConfirm({ kind: 'delete_defect', defect: d });
  };

  const executePendingConfirm = async () => {
    if (!pendingConfirm) return;
    setConfirmBusy(true);
    try {
      switch (pendingConfirm.kind) {
        case 'delete_product': {
          const p = pendingConfirm.product;
          await apiFetch(`/api/products/${p.id}`, { method: 'DELETE' });
          notifySuccess(`Đã xóa Sản phẩm "${p.code}".`);
          if (dossierProductId === p.id) setDossierProductId(null);
          await loadAll();
          break;
        }
        case 'toggle_prod_status': {
          const p = pendingConfirm.product;
          const nextActive = !p.is_active_production;
          await apiFetch(`/api/products/${p.id}`, {
            method: 'PATCH',
            body: JSON.stringify({ is_active_production: nextActive }),
          });
          notifySuccess(
            nextActive
              ? `Đã chuyển Sản phẩm "${p.code}" sang trạng thái Đang SX.`
              : `Đã chuyển Sản phẩm "${p.code}" sang trạng thái Tạm ngưng.`,
          );
          await loadAll();
          break;
        }
        case 'delete_customer': {
          const c = pendingConfirm.customer;
          await apiFetch(`/api/catalog/customers/${c.id}`, { method: 'DELETE' });
          notifySuccess(`Đã xóa Khách hàng "${c.code}".`);
          await loadAll();
          break;
        }
        case 'delete_family': {
          const fam = pendingConfirm.family;
          await apiFetch(`/api/catalog/product-families/${fam.id}`, { method: 'DELETE' });
          notifySuccess(`Đã xóa Họ sản phẩm "${fam.name}".`);
          await loadAll();
          break;
        }
        case 'delete_group': {
          const g = pendingConfirm.group;
          await apiFetch(`/api/catalog/product-groups/${g.id}`, { method: 'DELETE' });
          notifySuccess(`Đã xóa Nhóm SP "${g.code}".`);
          await loadAll();
          break;
        }
        case 'delete_factory': {
          const f = pendingConfirm.factory;
          await apiFetch(`/api/catalog/factories/${f.id}`, { method: 'DELETE' });
          notifySuccess(`Đã xóa Nhà máy "${f.code}".`);
          await loadAll();
          break;
        }
        case 'delete_workshop': {
          const w = pendingConfirm.workshop;
          await apiFetch(`/api/catalog/workshops/${w.id}`, { method: 'DELETE' });
          notifySuccess(`Đã xóa Phân xưởng "${w.code}".`);
          await loadAll();
          break;
        }
        case 'delete_shift': {
          const s = pendingConfirm.shift;
          await apiFetch(`/api/catalog/shifts/${s.id}`, { method: 'DELETE' });
          notifySuccess(`Đã xóa Ca làm việc "${s.code}".`);
          await loadAll();
          break;
        }
        case 'delete_defect': {
          const d = pendingConfirm.defect;
          await apiFetch(`/api/catalog/defect-types/${d.id}`, { method: 'DELETE' });
          notifySuccess(`Đã xóa Loại lỗi "${d.code}".`);
          await loadAll();
          break;
        }
      }
      setPendingConfirm(null);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setConfirmBusy(false);
    }
  };

  // ================= COMPUTED STATS & FILTERED LISTS =================
  const dossierSummaryMap = useMemo(
    () => new Map(dossierSummaries.map((s) => [s.product_id, s])),
    [dossierSummaries],
  );

  const pendingProposals = useMemo(
    () => products.filter((p) => p.approval_status === 'PENDING_APPROVAL'),
    [products],
  );
  const approvedProducts = useMemo(
    () => products.filter((p) => p.approval_status !== 'PENDING_APPROVAL'),
    [products],
  );
  const activeProdCount = useMemo(
    () => approvedProducts.filter((p) => p.is_active_production).length,
    [approvedProducts],
  );
  const inactiveCount = approvedProducts.length - activeProdCount;
  const driveLinkedCount = useMemo(
    () => approvedProducts.filter((p) => Boolean(p.drive_folder_ref)).length,
    [approvedProducts],
  );
  const steelGradeOptions = useMemo(
    () =>
      Array.from(
        new Set(approvedProducts.map((p) => p.steel_grade).filter(Boolean)),
      ).sort(),
    [approvedProducts],
  );

  const prodCountByCustomer = useMemo(() => {
    const m = new Map<number, number>();
    for (const p of approvedProducts) {
      if (p.customer_id) m.set(p.customer_id, (m.get(p.customer_id) || 0) + 1);
    }
    return m;
  }, [approvedProducts]);

  const prodCountByFamily = useMemo(() => {
    const m = new Map<number, number>();
    for (const p of approvedProducts) {
      const effFamId = p.product_family_id || p.product_group?.product_family_id;
      if (effFamId) m.set(effFamId, (m.get(effFamId) || 0) + 1);
    }
    return m;
  }, [approvedProducts]);

  const prodCountByGroup = useMemo(() => {
    const m = new Map<number, number>();
    for (const p of approvedProducts) {
      if (p.product_group_id) m.set(p.product_group_id, (m.get(p.product_group_id) || 0) + 1);
    }
    return m;
  }, [approvedProducts]);

  const hasActiveFilter =
    Boolean(searchQuery.trim()) ||
    filterCustId !== 0 ||
    filterFamId !== 0 ||
    filterGrpId !== 0 ||
    Boolean(filterSteelGrade) ||
    filterStatus !== 'ACTIVE';

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return approvedProducts.filter((p) => {
      if (filterCustId && p.customer_id !== filterCustId) return false;
      if (filterFamId) {
        const effFamId = p.product_family_id || p.product_group?.product_family_id;
        if (effFamId !== filterFamId) return false;
      }
      if (filterGrpId && p.product_group_id !== filterGrpId) return false;
      if (filterSteelGrade && p.steel_grade !== filterSteelGrade) return false;
      if (filterStatus === 'ACTIVE' && !p.is_active_production) return false;
      if (filterStatus === 'INACTIVE' && p.is_active_production) return false;
      if (filterStatus === 'NO_DRIVE' && Boolean(p.drive_folder_ref)) return false;
      if (q) {
        const hay = [
          p.code,
          p.name,
          p.steel_grade,
          p.customer?.name || '',
          p.customer?.code || '',
          p.product_family?.name || p.product_group?.product_family?.name || '',
          p.product_group?.code || '',
          p.product_group?.name || '',
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    approvedProducts,
    searchQuery,
    filterCustId,
    filterFamId,
    filterGrpId,
    filterSteelGrade,
    filterStatus,
  ]);

  const filteredCustomers = useMemo(() => {
    const q = custSearch.trim().toLowerCase();
    return customers.filter((c) => {
      if (custTypeFilter === 'ENTERPRISE' && c.customer_type === 'INDIVIDUAL') return false;
      if (custTypeFilter === 'INDIVIDUAL' && c.customer_type !== 'INDIVIDUAL') return false;
      const cnt = prodCountByCustomer.get(c.id) || 0;
      if (custHasProdFilter === 'HAS_PROD' && cnt === 0) return false;
      if (custHasProdFilter === 'NO_PROD' && cnt > 0) return false;
      if (!q) return true;
      return [c.code, c.name, ...(c.legacy_aliases || []), c.notes || '']
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [customers, custSearch, custTypeFilter, custHasProdFilter, prodCountByCustomer]);

  const filteredFamilies = useMemo(() => {
    const q = famSearch.trim().toLowerCase();
    if (!q) return families;
    return families.filter((f) =>
      [f.code, f.name, f.description || ''].join(' ').toLowerCase().includes(q),
    );
  }, [families, famSearch]);

  const filteredGroups = useMemo(() => {
    const q = grpSearch.trim().toLowerCase();
    return groups.filter((g) => {
      if (grpLenFilter === '1' && g.code.length !== 1) return false;
      if (grpLenFilter === '2' && g.code.length !== 2) return false;
      if (!q) return true;
      return [g.code, g.name, g.description || ''].join(' ').toLowerCase().includes(q);
    });
  }, [groups, grpSearch, grpLenFilter]);

  const filteredFactories = useMemo(() => {
    const q = wsSearch.trim().toLowerCase();
    return factories.filter((f) => {
      if (wsFactoryFilter && f.id !== wsFactoryFilter) return false;
      if (!q) return true;
      return [f.code, f.name, f.description || ''].join(' ').toLowerCase().includes(q);
    });
  }, [factories, wsFactoryFilter, wsSearch]);

  const filteredWorkshops = useMemo(() => {
    const q = wsSearch.trim().toLowerCase();
    return workshops.filter((w) => {
      if (wsFactoryFilter && w.factory_id !== wsFactoryFilter) return false;
      if (!q) return true;
      const fac = factories.find((f) => f.id === w.factory_id);
      return [w.code, w.name, w.default_form_code || '', w.description || '', fac?.name || '']
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [workshops, factories, wsFactoryFilter, wsSearch]);

  const filteredShifts = useMemo(() => {
    const q = wsSearch.trim().toLowerCase();
    return shifts.filter((s) => {
      const ws = workshops.find((w) => w.id === s.workshop_unit_id);
      if (wsFactoryFilter && ws && ws.factory_id !== wsFactoryFilter) return false;
      if (!q) return true;
      return [s.code, s.name, s.start_time, s.end_time, ws?.code || '', ws?.name || '']
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [shifts, workshops, wsFactoryFilter, wsSearch]);

  const defectCategoryOptions = useMemo(
    () => Array.from(new Set(defectTypes.map((d) => d.category || '').filter(Boolean))).sort(),
    [defectTypes],
  );

  const filteredDefectTypes = useMemo(() => {
    const q = defSearch.trim().toLowerCase();
    return defectTypes.filter((d) => {
      if (defCatFilter && (d.category || '') !== defCatFilter) return false;
      if (defCompoundFilter === 'SINGLE' && d.is_compound) return false;
      if (defCompoundFilter === 'COMPOUND' && !d.is_compound) return false;
      if (!q) return true;
      return [d.code, d.name, d.category || '', ...(d.legacy_names || [])]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [defectTypes, defSearch, defCatFilter, defCompoundFilter]);

  const resetFilters = () => {
    setSearchQuery('');
    setFilterCustId(0);
    setFilterFamId(0);
    setFilterGrpId(0);
    setFilterSteelGrade('');
    setFilterStatus('ACTIVE');
  };

  return (
    <div className="space-y-4">
      {/* HEADER & UNDERLINE TABS ĐỒNG BỘ KPH VÀ HĐKP */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-[22px] leading-7 font-bold tracking-[-0.015em] text-[#101828]">
            Danh mục Chuẩn NCCN
          </h1>

          <span className="inline-flex items-center gap-1.5 text-xs px-3 py-1 rounded-full bg-[#EEF2FF] text-[#4338CA] font-medium">
            <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-[#4F46E5]" />
            {canManage ? 'Chế độ Quản trị NCCN (Đọc & Ghi)' : 'Chế độ Chỉ xem tra cứu'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 border-b border-[#EAECF0]">
          {[
            { id: 'products', label: `Sản phẩm & Hồ sơ KT (${approvedProducts.length})` },
            {
              id: 'materials',
              label: `Vật liệu & Mác thép (${materialMeta?.internal_materials ?? 689})`,
            },
            { id: 'customers', label: `Khách hàng (${customers.length})` },
            { id: 'families', label: `Họ sản phẩm (${families.length})` },
            { id: 'groups', label: `Nhóm SP chuẩn (${groups.length})` },
            { id: 'workshops', label: `Nhà máy, Xưởng & Ca (${workshops.length})` },
            { id: 'defects', label: `Loại lỗi chung (${defectTypes.length})` },
            { id: 'excel_import', label: 'Nạp Excel Lịch sử & Ghép Alias' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setSubTab(t.id as HubSubTab);
                if (t.id === 'products') setDossierProductId(null);
                setShowCreateProdForm(false);
                setShowPendingProposals(false);
                setShowCreateCustForm(false);
                setShowCreateFamForm(false);
                setShowCreateGrpForm(false);
                setWsCreateMode(null);
                setShowCreateDefForm(false);
                setShowProdColMenu(false);
              }}
              className={`min-h-[44px] md:min-h-0 pb-2.5 -mb-px border-b-2 text-[13.5px] whitespace-nowrap transition-colors ${
                subTab === t.id
                  ? 'border-[#4F46E5] text-[#4F46E5] font-semibold'
                  : 'border-transparent text-[#667085] hover:text-[#101828] font-medium'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* ==================================================================== */}
      {/* TAB 1: SẢN PHẨM & HỒ SƠ KỸ THUẬT SP + GOOGLE DRIVE                   */}
      {/* ==================================================================== */}
      {subTab === 'products' && (
        <div className="space-y-4">
          {dossierProductId !== null && canViewDossier ? (
            <ProductDossierView
              productId={dossierProductId}
              allProducts={approvedProducts}
              refreshTick={dossierRefreshTick}
              canManageProduct={canManage}
              canEditDossier={Boolean(session.permissions['product_dossier.edit'])}
              canViewKph={canViewKph}
              onBack={() => setDossierProductId(null)}
              onSelectProduct={(nextId) => setDossierProductId(nextId)}
              onEditProduct={(prod) => openEditModal(prod)}
              onSyncedDrive={() => loadAll()}
              onOpenKphTicket={onOpenKphTicket}
              onToggleCompactSidebar={onToggleCompactSidebar}
            />
          ) : (
            <>
              {/* DẢI 5 THẺ DASHBOARD TỔNG HỢP SẢN PHẨM */}
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3">
                <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
                  <div className="text-[11px] font-bold text-slate-600 flex items-center gap-1">
                    <Package className="w-3.5 h-3.5 text-[#4F46E5]" /> Tổng mã SP chuẩn
                  </div>
                  <div className="text-2xl font-extrabold text-slate-900 mt-1 tabular-nums">
                    {approvedProducts.length}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    Trên {steelGradeOptions.length} mác thép chuẩn
                  </div>
                </div>

                <div className="bg-emerald-50/70 rounded-xl border border-emerald-200 p-4 shadow-xs">
                  <div className="text-[11px] font-bold text-emerald-800 flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5" /> Đang sản xuất
                  </div>
                  <div className="text-2xl font-extrabold text-emerald-700 mt-1 tabular-nums">
                    {activeProdCount}
                  </div>
                  <div className="text-[11px] text-emerald-800/80 mt-0.5">
                    Hiển thị nhập báo cáo ca tại xưởng
                  </div>
                </div>

                <div className="bg-indigo-50/70 rounded-xl border border-indigo-200 p-4 shadow-xs">
                  <div className="text-[11px] font-bold text-indigo-900 flex items-center gap-1">
                    <FolderGit2 className="w-3.5 h-3.5" /> Đã gắn Folder Drive
                  </div>
                  <div className="text-2xl font-extrabold text-indigo-700 mt-1 tabular-nums">
                    {driveLinkedCount}{' '}
                    <span className="text-xs font-semibold">
                      (
                      {approvedProducts.length > 0
                        ? Math.round((driveLinkedCount / approvedProducts.length) * 100)
                        : 0}
                      %)
                    </span>
                  </div>
                  <div className="text-[11px] text-indigo-800/80 mt-0.5">
                    Đồng bộ ảnh lỗi &amp; tài liệu công nghệ
                  </div>
                </div>

                <div className="bg-blue-50/70 rounded-xl border border-blue-200 p-4 shadow-xs">
                  <div className="text-[11px] font-bold text-blue-900 flex items-center gap-1">
                    <PauseCircle className="w-3.5 h-3.5" /> Tạm ngưng sản xuất
                  </div>
                  <div className="text-2xl font-extrabold text-blue-700 mt-1 tabular-nums">
                    {inactiveCount}
                  </div>
                  <div className="text-[11px] text-blue-800/80 mt-0.5">
                    Lưu trữ lịch sử &amp; Hồ sơ Kỹ thuật SP
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    if (pendingProposals.length > 0) {
                      setShowPendingProposals((prev) => !prev);
                    }
                  }}
                  className={`text-left bg-amber-50/70 rounded-xl border border-amber-200 p-4 shadow-xs col-span-2 lg:col-span-1 transition ${
                    pendingProposals.length > 0 ? 'hover:bg-amber-100/70 cursor-pointer' : ''
                  }`}
                >
                  <div className="text-[11px] font-bold text-amber-900 flex items-center gap-1">
                    <Bell className="w-3.5 h-3.5" /> Đề xuất SP chờ duyệt
                  </div>
                  <div className="text-2xl font-extrabold text-amber-700 mt-1 tabular-nums">
                    {pendingProposals.length}
                  </div>
                  <div className="text-[11px] text-amber-900/80 mt-0.5">
                    {pendingProposals.length > 0
                      ? 'Nhấn để mở danh sách duyệt mã SP'
                      : 'Đề xuất phát sinh từ các phân xưởng'}
                  </div>
                </button>
              </div>

              {/* BANNER ĐỀ XUẤT SẢN PHẨM MỚI TỪ PHÂN XƯỞNG (THU GỌN MẶC ĐỊNH) */}
              {pendingProposals.length > 0 && (
                <div className="bg-amber-50/80 border border-amber-300 rounded-xl p-3.5 space-y-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-bold text-amber-950 flex items-center gap-1.5">
                      <Bell className="w-4 h-4 text-amber-700 shrink-0" />
                      Đang có {pendingProposals.length} đề xuất Sản phẩm mới từ Phân xưởng chờ duyệt
                    </h3>
                    <button
                      type="button"
                      onClick={() => setShowPendingProposals((prev) => !prev)}
                      className="min-h-[44px] md:min-h-0 px-3 py-1 rounded-lg bg-white border border-amber-300 text-amber-900 hover:bg-amber-100 font-semibold transition"
                    >
                      {showPendingProposals ? 'Thu gọn' : 'Xem & Duyệt đề xuất'}
                    </button>
                  </div>

                  {showPendingProposals && (
                    <>
                      {canManage && (
                        <div className="flex flex-wrap items-center gap-2 bg-white/80 p-2.5 rounded-lg border border-amber-200">
                          <span className="font-semibold text-slate-700 w-full sm:w-auto">
                            Chọn Khách hàng &amp; Nhóm SP đích để duyệt sinh mã:
                          </span>
                          <select
                            value={custId}
                            onChange={(e) => setCustId(Number(e.target.value))}
                            className="w-full sm:w-auto border border-slate-300 rounded-lg px-2.5 py-2 md:py-1 bg-white font-medium"
                          >
                            {customers.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.code} — {c.name}
                              </option>
                            ))}
                          </select>
                          <select
                            value={grpId}
                            onChange={(e) => setGrpId(Number(e.target.value))}
                            className="w-full sm:w-auto border border-slate-300 rounded-lg px-2.5 py-2 md:py-1 bg-white font-medium"
                          >
                            {groups.map((g) => (
                              <option key={g.id} value={g.id}>
                                {g.code} — {g.name}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                      <div className="space-y-2">
                        {pendingProposals.map((prop) => (
                          <div
                            key={prop.id}
                            className="bg-white border border-amber-200 rounded-lg p-3 flex flex-wrap items-center justify-between gap-3"
                          >
                            <div className="min-w-0 flex-1 whitespace-normal break-words leading-snug">
                              <span className="font-mono text-[11px] font-bold bg-amber-100 text-amber-800 px-2 py-0.5 rounded mr-2">
                                {prop.code}
                              </span>
                              <strong className="text-slate-900">{prop.name}</strong>
                              {prop.steel_grade && (
                                <span className="text-slate-600 ml-2">· Mác: {prop.steel_grade}</span>
                              )}
                              {prop.notes && (
                                <span className="text-slate-500 ml-2">({prop.notes})</span>
                              )}
                            </div>
                            {canManage && (
                              <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                                {!prop.steel_grade && (
                                  <input
                                    type="text"
                                    aria-label={`Mác thép của đề xuất ${prop.code}`}
                                    placeholder="Mác thép (bắt buộc)"
                                    value={proposalGrades[prop.id] ?? ''}
                                    onChange={(e) =>
                                      setProposalGrades((prev) => ({ ...prev, [prop.id]: e.target.value }))
                                    }
                                    className="w-full sm:w-40 border border-slate-300 rounded-lg px-2.5 py-2 md:py-1.5 text-xs bg-white"
                                  />
                                )}
                                <button
                                  type="button"
                                  disabled={approvingProposal}
                                  onClick={() => void runApproveProposal(() => handleApproveProposal(prop))}
                                  className="min-h-[44px] md:min-h-0 flex-1 sm:flex-initial bg-[#4F46E5] hover:bg-[#4338CA] text-white font-semibold px-3 py-1.5 rounded-lg"
                                >
                                  Duyệt &amp; Sinh Mã chuẩn
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteProduct(prop)}
                                  className="min-h-[44px] md:min-h-0 text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 font-semibold px-3 py-1.5 rounded-lg"
                                >
                                  Xóa
                                </button>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              )}

              {/* BIỂU MẪU COLLAPSIBLE TẠO SẢN PHẨM MỚI */}
              {canManage && showCreateProdForm && (
                <form
                  onSubmit={handleCreateProduct}
                  className="bg-white rounded-xl border-2 border-[#4F46E5] shadow-md p-3.5 sm:p-5 space-y-3.5 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-bold text-sm text-slate-900 flex items-center gap-1.5">
                      <Plus className="w-4 h-4 text-[#4F46E5] shrink-0" />
                      Tạo Sản phẩm mới — Tự sinh Mã SP chuẩn &amp; Gắn Folder Google Drive
                    </h3>
                    <div className="flex items-center gap-2">
                      {codePreview && (
                        <div className="bg-indigo-50 border border-indigo-200 rounded-lg px-3 py-1 flex flex-wrap items-center gap-2.5">
                          <span>
                            Mã SP tự sinh:{' '}
                            <strong className="font-mono text-xs text-[#4F46E5]">
                              {codePreview.product_code}
                            </strong>
                          </span>
                          <span className="text-slate-600">
                            HDCN: <code>{codePreview.suggested_doc_codes['HDCN']}</code>
                          </span>
                          <span className="text-slate-600">
                            BVCN: <code>{codePreview.suggested_doc_codes['BVCN']}</code>
                          </span>
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => setShowCreateProdForm(false)}
                        className="min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 text-slate-400 hover:text-slate-700 p-1 inline-flex items-center justify-center"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Khách hàng (YY) *
                      </label>
                      <select
                        value={custId}
                        onChange={(e) => {
                          const nextCust = Number(e.target.value);
                          setCustId(nextCust);
                          const cObj = customers.find((x) => x.id === nextCust);
                          if (cObj && cObj.code.toUpperCase() === 'CR') {
                            const crFam = families.find((f) => f.code === 'CR');
                            if (crFam) setProdFamId(crFam.id);
                          }
                        }}
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
                      >
                        {customers.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.code} — {c.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Nhóm SP chuẩn (XX) *
                      </label>
                      <select
                        value={grpId}
                        onChange={(e) => {
                          const nextGrp = Number(e.target.value);
                          setGrpId(nextGrp);
                          const gObj = groups.find((x) => x.id === nextGrp);
                          if (gObj?.product_family_id) {
                            setProdFamId(gObj.product_family_id);
                          }
                        }}
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
                      >
                        {groups.map((g) => (
                          <option key={g.id} value={g.id}>
                            {g.code} — {g.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Họ sản phẩm
                      </label>
                      <select
                        value={prodFamId}
                        onChange={(e) => setProdFamId(Number(e.target.value))}
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
                      >
                        <option value={0}>-- Tự gán theo nhóm --</option>
                        {families.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Tên sản phẩm *
                      </label>
                      <input
                        required
                        value={prodName}
                        onChange={(e) => setProdName(e.target.value)}
                        placeholder="VD: ISHIZUE 406-850"
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
                      />
                    </div>

                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Mác thép *
                      </label>
                      <input
                        required
                        list="vico-internal-steel-grades"
                        value={steelGrade}
                        onChange={(e) => setSteelGrade(e.target.value)}
                        placeholder="VD: SCW480"
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
                      />
                    </div>

                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Đơn trọng (kg)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={unitWeight}
                        onChange={(e) => setUnitWeight(e.target.value)}
                        placeholder="VD: 45.5"
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
                      />
                    </div>
                  </div>

                  <div className="bg-indigo-50/50 border border-indigo-200/80 rounded-lg p-3 space-y-1.5">
                    <label className="font-semibold text-slate-800 flex items-center gap-1.5">
                      <Link2 className="w-3.5 h-3.5 text-[#4F46E5]" />
                      Đường dẫn Folder Sản phẩm trên Google Drive (tùy chọn)
                    </label>
                    <input
                      value={manualDriveUrl}
                      onChange={(e) => setManualDriveUrl(e.target.value)}
                      placeholder="Để trống để tự tạo cây 4 thư mục chuẩn trên Drive, hoặc dán link https://drive.google.com/drive/folders/..."
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-mono text-xs"
                    />
                    <div className="text-[11px] text-slate-500">
                      Khi các xưởng báo cáo lỗi hằng ngày, ảnh sẽ tự động được đưa vào thư mục con{' '}
                      <strong className="text-slate-700">Ảnh lỗi</strong> bên trong folder sản phẩm này.
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setShowCreateProdForm(false)}
                      className="min-h-[44px] md:min-h-0 px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 font-semibold hover:bg-slate-50"
                    >
                      Hủy
                    </button>
                    <button
                      type="submit"
                      disabled={creatingProduct}
                      aria-busy={creatingProduct}
                      className="min-h-[44px] md:min-h-0 bg-[#4F46E5] hover:bg-[#4338CA] disabled:opacity-70 disabled:cursor-wait text-white font-semibold px-4 py-1.5 rounded-lg inline-flex items-center gap-1.5"
                    >
                      {creatingProduct && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                      {creatingProduct
                        ? 'Đang tạo mã & thư mục Drive… (vài giây)'
                        : 'Tạo Mã SP & Gắn Folder Drive'}
                    </button>
                  </div>
                </form>
              )}

              {/* KHUNG BỘ LỌC + TOOLBAR + BẢNG SẢN PHẨM & HỒ SƠ KT */}
              <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-visible">
                <div className="p-3.5 sm:p-4 border-b border-slate-200 flex flex-wrap items-end justify-between gap-3">
                  <div className="flex flex-wrap items-end gap-2.5 w-full lg:w-auto">
                    <div className="w-full sm:w-auto">
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Khách hàng
                      </label>
                      <select
                        value={filterCustId}
                        onChange={(e) => setFilterCustId(Number(e.target.value))}
                        className="border border-slate-300 rounded-lg px-2.5 py-2 md:py-1.5 text-xs font-medium bg-white text-slate-900 w-full sm:w-auto sm:max-w-[180px]"
                      >
                        <option value={0}>Tất cả khách hàng</option>
                        {customers.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.code} — {c.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="w-full sm:w-auto">
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Họ sản phẩm
                      </label>
                      <select
                        value={filterFamId}
                        onChange={(e) => setFilterFamId(Number(e.target.value))}
                        className="border border-slate-300 rounded-lg px-2.5 py-2 md:py-1.5 text-xs font-medium bg-white text-slate-900 w-full sm:w-auto sm:max-w-[175px]"
                      >
                        <option value={0}>Tất cả họ SP</option>
                        {families.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="w-full sm:w-auto">
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Nhóm SP
                      </label>
                      <select
                        value={filterGrpId}
                        onChange={(e) => setFilterGrpId(Number(e.target.value))}
                        className="border border-slate-300 rounded-lg px-2.5 py-2 md:py-1.5 text-xs font-medium bg-white text-slate-900 w-full sm:w-auto sm:max-w-[160px]"
                      >
                        <option value={0}>Tất cả nhóm SP</option>
                        {groups.map((g) => (
                          <option key={g.id} value={g.id}>
                            {g.code} — {g.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="w-full sm:w-auto">
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Mác thép
                      </label>
                      <select
                        value={filterSteelGrade}
                        onChange={(e) => setFilterSteelGrade(e.target.value)}
                        className="border border-slate-300 rounded-lg px-2.5 py-2 md:py-1.5 text-xs font-medium bg-white text-slate-900 w-full sm:w-auto sm:max-w-[140px]"
                      >
                        <option value="">Tất cả mác thép</option>
                        {steelGradeOptions.map((sg) => (
                          <option key={sg} value={sg}>
                            {sg}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="w-full sm:w-auto">
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Trạng thái SX
                      </label>
                      <select
                        value={filterStatus}
                        onChange={(e) => setFilterStatus(e.target.value as ProductStatusFilter)}
                        className="border border-slate-300 rounded-lg px-2.5 py-2 md:py-1.5 text-xs font-medium bg-white text-slate-900 w-full sm:w-auto"
                      >
                        <option value="ACTIVE">Đang sản xuất ({activeProdCount})</option>
                        <option value="INACTIVE">Tạm ngưng ({inactiveCount})</option>
                        <option value="ALL">Tất cả ({approvedProducts.length})</option>
                        <option value="NO_DRIVE">Chưa gắn Drive</option>
                      </select>
                    </div>

                    <div className="w-full sm:w-auto">
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Tìm kiếm nhanh
                      </label>
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-[15px] md:top-2" />
                        <input
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          placeholder="Mã SP, tên SP, KH, mác thép..."
                          className="border border-slate-300 rounded-lg pl-8 pr-2.5 py-2 md:py-1.5 text-xs bg-white w-full sm:w-52"
                        />
                      </div>
                    </div>

                    {hasActiveFilter && (
                      <button
                        type="button"
                        onClick={resetFilters}
                        className="min-h-[44px] md:min-h-0 text-xs font-semibold text-[#4F46E5] hover:underline py-1.5 px-1"
                      >
                        Xóa lọc
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={refreshing}
                      onClick={() => loadAll().catch(console.error)}
                      className="vico-btn-secondary min-h-[44px] md:min-h-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                      Làm mới
                    </button>

                    <div className="relative" ref={prodToolsRef}>
                      {canManage && (
                        <input
                          ref={prodImportRef}
                          type="file"
                          accept=".xlsx,.xls"
                          className="hidden"
                          onChange={(e) => handleProductImportExcel(e.target.files?.[0] || null)}
                        />
                      )}
                      <button
                        type="button"
                        disabled={prodToolsBusy}
                        aria-expanded={showProdColMenu}
                        onClick={() => setShowProdColMenu((prev) => !prev)}
                        className="vico-btn-secondary min-h-[44px] md:min-h-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold"
                      >
                        <Columns3 className="w-3.5 h-3.5 text-[#4F46E5]" />
                        <span>Công cụ dữ liệu</span>
                        <ChevronDown className="w-3.5 h-3.5 opacity-70" />
                      </button>
                      {showProdColMenu && (
                        <div
                          role="dialog"
                          aria-label="Công cụ dữ liệu sản phẩm"
                          className="absolute right-0 mt-1.5 w-64 rounded-xl border p-2.5 z-30 space-y-2 text-xs"
                          style={{
                            backgroundColor: 'var(--vico-bg-surface)',
                            borderColor: 'var(--vico-border)',
                            color: 'var(--vico-text-primary)',
                            boxShadow: 'var(--vico-shadow-md)',
                          }}
                        >
                          <div className="space-y-1 pb-2 border-b" style={{ borderColor: 'var(--vico-border)' }}>
                            <div
                              className="px-1.5 text-[11px] font-bold uppercase tracking-wide"
                              style={{ color: 'var(--vico-text-muted)' }}
                            >
                              Thao tác Excel
                            </div>
                            {canManage && (
                              <button
                                type="button"
                                disabled={prodToolsBusy}
                                onClick={handleProductDownloadTemplate}
                                className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 font-semibold flex items-center gap-2"
                              >
                                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                                <span>Tải file mẫu nhập</span>
                              </button>
                            )}
                            {canManage && (
                              <button
                                type="button"
                                disabled={prodToolsBusy}
                                onClick={() => prodImportRef.current?.click()}
                                className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 font-semibold flex items-center gap-2"
                              >
                                <Upload className="w-3.5 h-3.5 text-[#4F46E5]" />
                                <span>Import Excel</span>
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={prodToolsBusy}
                              onClick={handleProductExportExcel}
                              className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 font-semibold flex items-center gap-2"
                            >
                              <Download className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                              <span>Export Excel</span>
                            </button>
                          </div>

                          <div className="space-y-1">
                            <div className="flex items-center justify-between px-1.5 pb-1">
                              <span
                                className="text-[11px] font-bold"
                                style={{ color: 'var(--vico-text-secondary)' }}
                              >
                                Trường dữ liệu
                              </span>
                              <button
                                type="button"
                                onClick={resetProdCols}
                                className="inline-flex items-center gap-1 text-[11px] font-semibold hover:underline"
                                style={{ color: 'var(--vico-primary-text)' }}
                              >
                                <RotateCcw className="w-3 h-3" />
                                Mặc định
                              </button>
                            </div>
                            {PROD_COL_DEFS.map((col) => (
                              <label
                                key={col.key}
                                className="flex items-center gap-2 px-1.5 py-1 rounded hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer font-medium"
                              >
                                <input
                                  type="checkbox"
                                  checked={Boolean(visibleProdCols[col.key])}
                                  onChange={() => toggleProdCol(col.key)}
                                />
                                <span>{col.label}</span>
                              </label>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>

                    {canManage && (
                      <button
                        type="button"
                        onClick={() => setShowCreateProdForm((prev) => !prev)}
                        className="vico-btn-primary min-h-[44px] md:min-h-0 text-xs font-semibold px-3.5 py-1.5 rounded-lg inline-flex items-center gap-1.5"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Tạo sản phẩm mới
                      </button>
                    )}
                  </div>
                </div>

                {isMobile ? (
                  <div className="p-3 space-y-3 text-xs">
                    {filteredProducts.length === 0 ? (
                      <div className="py-10 text-center text-slate-400">
                        Không tìm thấy sản phẩm nào khớp với bộ lọc hiện tại.
                      </div>
                    ) : (
                      filteredProducts.map((p) => {
                        const driveHref =
                          p.drive_folder_ref &&
                          !p.drive_folder_ref.includes('/') &&
                          !p.drive_folder_ref.includes('\\')
                            ? `https://drive.google.com/drive/folders/${p.drive_folder_ref}`
                            : p.drive_folder_ref?.startsWith('http')
                              ? p.drive_folder_ref
                              : null;
                        const sum = dossierSummaryMap.get(p.id);
                        return (
                          <div
                            key={p.id}
                            className="rounded-xl border border-slate-200 p-3.5 bg-white space-y-2.5 shadow-2xs"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              {canViewDossier ? (
                                <button
                                  type="button"
                                  onClick={() => setDossierProductId(p.id)}
                                  className="vico-hit font-mono font-bold text-[#4F46E5] hover:underline text-left"
                                >
                                  {p.code}
                                </button>
                              ) : (
                                <span className="font-mono font-bold text-[#4F46E5]">{p.code}</span>
                              )}
                              <button
                                type="button"
                                disabled={!canManage}
                                onClick={() => handleToggleActiveProd(p)}
                                className={`vico-hit px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                                  p.is_active_production
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : 'bg-slate-200 text-slate-600'
                                }`}
                              >
                                {p.is_active_production ? 'Đang SX' : 'Tạm ngưng'}
                              </button>
                            </div>

                            <div className="font-bold text-sm text-slate-900 whitespace-normal break-words leading-snug">
                              {p.name}
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                              {p.customer && (
                                <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 whitespace-normal break-words leading-snug">
                                  KH: <strong className="font-mono">{p.customer.code}</strong> · {p.customer.name}
                                </span>
                              )}
                              {(p.product_family || p.product_group?.product_family) && (
                                <span className="px-2 py-0.5 rounded bg-[#EEF2FF] text-[#4338CA] font-semibold">
                                  {p.product_family?.name || p.product_group?.product_family?.name}
                                </span>
                              )}
                              {p.product_group && (
                                <span className="font-mono font-semibold bg-slate-100 text-slate-700 px-2 py-0.5 rounded">
                                  Nhóm {p.product_group.code}
                                </span>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setExternalMaterialGrade(p.steel_grade);
                                  setSubTab('materials');
                                }}
                                className="font-mono font-semibold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded whitespace-normal break-words leading-snug"
                              >
                                {p.steel_grade}
                              </button>
                              {p.weight_per_piece_kg != null && (
                                <span className="font-mono text-slate-700 bg-slate-100 px-2 py-0.5 rounded tabular-nums">
                                  {p.weight_per_piece_kg} kg
                                </span>
                              )}
                            </div>

                            {sum && canViewDossier && (
                              <div className="text-[11px] text-slate-500 tabular-nums">
                                {sum.tech_group_count} TL · {sum.defect_group_count} lỗi ·{' '}
                                {sum.casting_group_count} đúc · {sum.drive_photo_count} ảnh
                              </div>
                            )}

                            <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100">
                              {canViewDossier && (
                                <button
                                  type="button"
                                  onClick={() => setDossierProductId(p.id)}
                                  className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-1 font-semibold text-[#4F46E5] bg-[#EEF2FF] hover:bg-indigo-100 px-3 py-1.5 rounded-lg"
                                >
                                  <FolderSearch className="w-3.5 h-3.5" />
                                  Mở Hồ sơ
                                </button>
                              )}
                              {driveHref ? (
                                <a
                                  href={driveHref}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="min-h-[44px] inline-flex items-center justify-center gap-1 font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-1.5 rounded-lg"
                                >
                                  Drive <ExternalLink className="w-3 h-3" />
                                </a>
                              ) : canManage && !p.drive_folder_ref ? (
                                <button
                                  type="button"
                                  onClick={() => openEditModal(p)}
                                  className="min-h-[44px] text-amber-800 bg-amber-50 border border-amber-200 px-3 py-1.5 rounded-lg font-semibold"
                                >
                                  + Drive
                                </button>
                              ) : null}
                              {canManage && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => openEditModal(p)}
                                    className="min-h-[44px] inline-flex items-center justify-center gap-1 font-semibold text-indigo-700 bg-indigo-50 px-3 py-1.5 rounded-lg"
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                    Sửa
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteProduct(p)}
                                    aria-label={`Xóa ${p.code}`}
                                    className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center text-rose-700 bg-rose-50 px-3 py-1.5 rounded-lg"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                ) : (
                <div className="overflow-x-auto" ref={prodTableRef}>
                  <table className="vico-table-fit w-full text-xs border-collapse">
                    <thead>
                      <tr className="bg-slate-100/90 text-slate-700 border-b border-slate-200 text-left">
                        <th className="py-2.5 px-3 font-bold whitespace-nowrap">Mã SP</th>
                        <th className="py-2.5 px-3 font-bold whitespace-nowrap">Tên sản phẩm</th>
                        {visibleProdCols.customer && (
                          <th className="py-2.5 px-3 font-bold whitespace-nowrap">Khách hàng</th>
                        )}
                        {visibleProdCols.family && (
                          <th className="py-2.5 px-3 font-bold whitespace-nowrap">Họ SP</th>
                        )}
                        {visibleProdCols.group && (
                          <th className="py-2.5 px-3 font-bold whitespace-nowrap">Nhóm SP</th>
                        )}
                        {visibleProdCols.steel_grade && (
                          <th className="py-2.5 px-3 font-bold whitespace-nowrap">Mác thép</th>
                        )}
                        {visibleProdCols.weight && (
                          <th className="py-2.5 px-3 font-bold text-right whitespace-nowrap">
                            Đơn trọng (kg)
                          </th>
                        )}
                        {visibleProdCols.dossier && canViewDossier && (
                          <th className="py-2.5 px-3 font-bold whitespace-nowrap">
                            Hồ sơ Kỹ thuật SP
                          </th>
                        )}
                        {visibleProdCols.drive && (
                          <th className="py-2.5 px-3 font-bold whitespace-nowrap">Folder Drive</th>
                        )}
                        {visibleProdCols.status && (
                          <th className="py-2.5 px-3 font-bold whitespace-nowrap">Trạng thái</th>
                        )}
                        {(canManage || canViewDossier) && (
                          <th className="py-2.5 px-3 font-bold text-right whitespace-nowrap sticky right-0 z-20 bg-slate-100 dark:bg-[#1E2430] border-l border-slate-200/80 shadow-[-4px_0_8px_-4px_rgba(15,23,42,0.08)]">
                            Thao tác
                          </th>
                        )}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredProducts.length === 0 ? (
                        <tr>
                          <td colSpan={10} className="py-10 text-center text-slate-400">
                            Không tìm thấy sản phẩm nào khớp với bộ lọc hiện tại.
                          </td>
                        </tr>
                      ) : (
                        filteredProducts.map((p) => {
                          const driveHref =
                            p.drive_folder_ref &&
                            !p.drive_folder_ref.includes('/') &&
                            !p.drive_folder_ref.includes('\\')
                              ? `https://drive.google.com/drive/folders/${p.drive_folder_ref}`
                              : p.drive_folder_ref?.startsWith('http')
                                ? p.drive_folder_ref
                                : null;
                          const sum = dossierSummaryMap.get(p.id);
                          const custLabel = p.customer
                            ? `${p.customer.code} · ${p.customer.name}`
                            : '—';

                          return (
                            <tr key={p.id} className="hover:bg-slate-50/80 transition-colors">
                              <td className="py-2.5 px-3 whitespace-nowrap">
                                {canViewDossier ? (
                                  <button
                                    type="button"
                                    onClick={() => setDossierProductId(p.id)}
                                    title="Mở Hồ sơ Kỹ thuật SP"
                                    className="vico-hit font-mono font-bold text-[#4F46E5] hover:text-[#4338CA] hover:underline"
                                  >
                                    {p.code}
                                  </button>
                                ) : (
                                  <span className="font-mono font-bold text-[#4F46E5]">
                                    {p.code}
                                  </span>
                                )}
                              </td>
                              <td
                                className="py-2.5 px-3 font-semibold text-slate-900 min-w-[180px] whitespace-normal break-words leading-snug"
                                title={p.name}
                              >
                                {p.name}
                              </td>
                              {visibleProdCols.customer && (
                                <td
                                  className="py-2.5 px-3 text-slate-700 min-w-[160px] whitespace-normal break-words leading-snug"
                                  title={custLabel}
                                >
                                  {p.customer ? (
                                    <span>
                                      <strong className="font-mono text-slate-900">
                                        {p.customer.code}
                                      </strong>{' '}
                                      · {p.customer.name}
                                    </span>
                                  ) : (
                                    '—'
                                  )}
                                </td>
                              )}
                              {visibleProdCols.family && (
                                <td className="py-2.5 px-3 whitespace-normal break-words leading-snug">
                                  {p.product_family || p.product_group?.product_family ? (
                                    <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-[#EEF2FF] text-[#4338CA] text-[11px] font-semibold">
                                      {p.product_family?.name ||
                                        p.product_group?.product_family?.name}
                                    </span>
                                  ) : (
                                    '—'
                                  )}
                                </td>
                              )}
                              {visibleProdCols.group && (
                                <td className="py-2.5 px-3 whitespace-nowrap">
                                  {p.product_group ? (
                                    <span className="font-mono font-semibold bg-slate-100 text-slate-700 px-2 py-0.5 rounded">
                                      {p.product_group.code}
                                    </span>
                                  ) : (
                                    '—'
                                  )}
                                </td>
                              )}
                              {visibleProdCols.steel_grade && (
                                <td
                                  className="py-2.5 px-3 font-medium text-slate-700 whitespace-normal break-words leading-snug"
                                  title={`Tra cứu thông số & quy đổi mác ${p.steel_grade}`}
                                >
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setExternalMaterialGrade(p.steel_grade);
                                      setSubTab('materials');
                                    }}
                                    className="vico-hit font-mono font-semibold text-slate-800 hover:text-[#4F46E5] hover:underline text-left whitespace-normal break-words leading-snug"
                                  >
                                    {p.steel_grade}
                                  </button>
                                </td>
                              )}
                              {visibleProdCols.weight && (
                                <td className="py-2.5 px-3 font-mono text-right text-slate-800 whitespace-nowrap tabular-nums">
                                  {p.weight_per_piece_kg != null
                                    ? `${p.weight_per_piece_kg} kg`
                                    : '—'}
                                </td>
                              )}
                              {visibleProdCols.dossier && canViewDossier && (
                                <td className="py-2.5 px-3 whitespace-nowrap">
                                  {sum ? (
                                    <span
                                      className="text-[11px] text-slate-500 tabular-nums"
                                      title="Tài liệu KT · Lô lỗi 04.03 · Nhật ký đúc 04.02 · Ảnh hiện trường"
                                    >
                                      {sum.tech_group_count} TL · {sum.defect_group_count} lỗi ·{' '}
                                      {sum.casting_group_count} đúc · {sum.drive_photo_count} ảnh
                                    </span>
                                  ) : (
                                    <span className="text-slate-400">
                                      {loadingDossierSummaries ? 'Đang đếm…' : '—'}
                                    </span>
                                  )}
                                </td>
                              )}
                              {visibleProdCols.drive && (
                                <td className="py-2.5 px-3 whitespace-nowrap">
                                  {driveHref ? (
                                    <a
                                      href={driveHref}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="inline-flex items-center gap-1 font-semibold text-emerald-700 hover:underline"
                                    >
                                      Mở Drive <ExternalLink className="w-3 h-3" />
                                    </a>
                                  ) : p.drive_folder_ref ? (
                                    <span
                                      className="font-mono text-[11px] text-emerald-700"
                                      title={p.drive_folder_ref}
                                    >
                                      Đã gắn
                                    </span>
                                  ) : canManage ? (
                                    <button
                                      type="button"
                                      onClick={() => openEditModal(p)}
                                      className="text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 px-2 py-0.5 rounded font-semibold"
                                    >
                                      + Gắn Drive
                                    </button>
                                  ) : (
                                    <span className="text-slate-400">Chưa gắn</span>
                                  )}
                                </td>
                              )}
                              {visibleProdCols.status && (
                                <td className="py-2.5 px-3 whitespace-nowrap">
                                  <button
                                    type="button"
                                    disabled={!canManage}
                                    onClick={() => handleToggleActiveProd(p)}
                                    className={`vico-hit px-2.5 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap ${
                                      p.is_active_production
                                        ? 'bg-emerald-100 text-emerald-800'
                                        : 'bg-slate-200 text-slate-600'
                                    }`}
                                  >
                                    {p.is_active_production ? 'Đang SX' : 'Tạm ngưng'}
                                  </button>
                                </td>
                              )}
                              {(canManage || canViewDossier) && (
                                <td className={`py-2 px-3 text-right whitespace-nowrap sticky right-0 bg-white dark:bg-[#161B26] border-l border-slate-200/80 shadow-[-4px_0_8px_-4px_rgba(15,23,42,0.08)] ${openRowMenuId === p.id ? 'z-40' : 'z-10'}`}>
                                  <div className="relative inline-block">
                                    <button
                                      type="button"
                                      aria-label={`Thao tác sản phẩm ${p.code}`}
                                      aria-expanded={openRowMenuId === p.id}
                                      onClick={() =>
                                        setOpenRowMenuId((prev) => (prev === p.id ? null : p.id))
                                      }
                                      className="vico-btn-secondary px-2 py-1 rounded-md inline-flex items-center"
                                      title="Thao tác"
                                    >
                                      <MoreHorizontal className="w-3.5 h-3.5" />
                                    </button>
                                    {openRowMenuId === p.id && (
                                      <div
                                        role="menu"
                                        className="absolute right-0 mt-1 w-44 rounded-xl border p-1 z-30 space-y-0.5 text-left"
                                        style={{
                                          backgroundColor: 'var(--vico-bg-surface)',
                                          borderColor: 'var(--vico-border)',
                                          boxShadow: 'var(--vico-shadow-md)',
                                        }}
                                      >
                                        {canViewDossier && (
                                          <button
                                            type="button"
                                            role="menuitem"
                                            onClick={() => {
                                              setOpenRowMenuId(null);
                                              setDossierProductId(p.id);
                                            }}
                                            className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-semibold text-[#4F46E5] dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 flex items-center gap-2"
                                          >
                                            <FolderSearch className="w-3.5 h-3.5" />
                                            <span>Mở Hồ sơ</span>
                                          </button>
                                        )}
                                        {canManage && (
                                          <button
                                            type="button"
                                            role="menuitem"
                                            onClick={() => {
                                              setOpenRowMenuId(null);
                                              openEditModal(p);
                                            }}
                                            className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2"
                                          >
                                            <Pencil className="w-3.5 h-3.5 text-[#4F46E5]" />
                                            <span>Sửa</span>
                                          </button>
                                        )}
                                        {canManage && (
                                          <button
                                            type="button"
                                            role="menuitem"
                                            onClick={() => {
                                              setOpenRowMenuId(null);
                                              handleDeleteProduct(p);
                                            }}
                                            className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center gap-2"
                                          >
                                            <Trash2 className="w-3.5 h-3.5" />
                                            <span>Xóa</span>
                                          </button>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                </td>
                              )}
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
                )}
              </div>
            </>
          )}

          {/* MODAL CHỈNH SỬA SẢN PHẨM (DÙNG CHUNG CHO CẢ BẢNG & TRONG HỒ SƠ KT) */}
          {editingProd && canManage && (
            <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-3 sm:p-4">
              <div className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-lg max-h-[92dvh] flex flex-col overflow-hidden text-xs">
                <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex items-start justify-between gap-2 bg-slate-50 shrink-0">
                  <div className="min-w-0 flex-1">
                    <div className="font-mono font-bold text-[#4F46E5] whitespace-normal break-words leading-snug">
                      {editingProd.code}
                      {editingProd.customer ? ` · ${editingProd.customer.name}` : ''}
                    </div>
                    <h4 className="font-bold text-slate-900 text-sm whitespace-normal break-words leading-snug">
                      Chỉnh sửa thông tin Sản phẩm
                    </h4>
                  </div>
                  <button
                    type="button"
                    onClick={() => setEditingProd(null)}
                    title="Đóng"
                    aria-label="Đóng hộp thoại"
                    className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 sm:h-8 sm:w-8 text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 rounded-lg inline-flex items-center justify-center shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <form onSubmit={handleSaveEditProduct} className="p-4 sm:p-5 space-y-3.5 overflow-y-auto">
                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                    <div className="sm:col-span-2 md:col-span-3">
                      <label className="block font-semibold text-slate-700 mb-1">
                        Tên sản phẩm *
                      </label>
                      <input
                        required
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Họ sản phẩm
                      </label>
                      <select
                        value={editFamilyId}
                        onChange={(e) => setEditFamilyId(Number(e.target.value))}
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
                      >
                        <option value={0}>-- Chưa gán họ SP --</option>
                        {families.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Mác thép *</label>
                      <input
                        required
                        list="vico-internal-steel-grades"
                        value={editSteelGrade}
                        onChange={(e) => setEditSteelGrade(e.target.value)}
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Đơn trọng (kg)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={editWeight}
                        onChange={(e) => setEditWeight(e.target.value)}
                        placeholder="VD: 45.5"
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5"
                      />
                    </div>
                  </div>

                  <div className="bg-indigo-50/50 border border-indigo-200 rounded-lg p-3 space-y-1.5">
                    <label className="font-semibold text-slate-800 flex items-center gap-1.5">
                      <Link2 className="w-3.5 h-3.5 text-[#4F46E5]" />
                      Đường dẫn Folder Sản phẩm trên Google Drive (tùy chọn)
                    </label>
                    <input
                      value={editDriveUrl}
                      onChange={(e) => setEditDriveUrl(e.target.value)}
                      placeholder="Để trống nếu muốn xóa link cũ để hệ thống tự tạo lại, hoặc dán link https://drive.google.com/drive/folders/..."
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-mono"
                    />
                  </div>

                  <label className="flex items-center gap-2 cursor-pointer font-medium text-slate-700 pt-1">
                    <input
                      type="checkbox"
                      checked={editActive}
                      onChange={(e) => setEditActive(e.target.checked)}
                    />
                    Đang sản xuất (hiển thị trong danh sách chọn của các phân xưởng)
                  </label>

                  <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => setEditingProd(null)}
                      className="min-h-[44px] md:min-h-0 px-4 py-1.5 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50 font-semibold"
                    >
                      Hủy
                    </button>
                    <button
                      type="submit"
                      disabled={savingEdit}
                      className="min-h-[44px] md:min-h-0 px-4 py-1.5 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] disabled:opacity-60 text-white font-semibold"
                    >
                      {savingEdit ? 'Đang lưu...' : 'Lưu thay đổi'}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ==================================================================== */}
      {/* TAB 2: KHÁCH HÀNG                                                    */}
      {/* ==================================================================== */}
      {subTab === 'customers' && (
        <div className="space-y-4 text-xs">
          {/* DẢI 5 THẺ DASHBOARD KHÁCH HÀNG */}
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3">
            <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
              <div className="text-[11px] font-bold text-slate-600 flex items-center gap-1">
                <Users className="w-3.5 h-3.5 text-[#4F46E5]" /> Tổng khách hàng
              </div>
              <div className="text-2xl font-extrabold text-slate-900 mt-1 tabular-nums">
                {customers.length}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                Danh mục mã KH chuẩn (YY)
              </div>
            </div>

            <div className="bg-blue-50/70 rounded-xl border border-blue-200 p-4 shadow-xs">
              <div className="text-[11px] font-bold text-blue-900 flex items-center gap-1">
                <Building2 className="w-3.5 h-3.5" /> Khách hàng Doanh nghiệp
              </div>
              <div className="text-2xl font-extrabold text-blue-700 mt-1 tabular-nums">
                {customers.filter((c) => c.customer_type !== 'INDIVIDUAL').length}
              </div>
              <div className="text-[11px] text-blue-800/80 mt-0.5">
                Mã viết tắt doanh nghiệp (WW, CH...)
              </div>
            </div>

            <div className="bg-amber-50/70 rounded-xl border border-amber-200 p-4 shadow-xs">
              <div className="text-[11px] font-bold text-amber-900 flex items-center gap-1">
                <Users className="w-3.5 h-3.5" /> Khách hàng Cá nhân / Lẻ
              </div>
              <div className="text-2xl font-extrabold text-amber-700 mt-1 tabular-nums">
                {customers.filter((c) => c.customer_type === 'INDIVIDUAL').length}
              </div>
              <div className="text-[11px] text-amber-900/80 mt-0.5">
                Tự sinh mã 0NVA, 01NVA...
              </div>
            </div>

            <div className="bg-emerald-50/70 rounded-xl border border-emerald-200 p-4 shadow-xs">
              <div className="text-[11px] font-bold text-emerald-800 flex items-center gap-1">
                <Package className="w-3.5 h-3.5" /> KH đang có sản phẩm
              </div>
              <div className="text-2xl font-extrabold text-emerald-700 mt-1 tabular-nums">
                {customers.filter((c) => (prodCountByCustomer.get(c.id) || 0) > 0).length}
              </div>
              <div className="text-[11px] text-emerald-800/80 mt-0.5">
                Đã gắn với ít nhất 1 mã SP chuẩn
              </div>
            </div>

            <div className="bg-indigo-50/70 rounded-xl border border-indigo-200 p-4 shadow-xs col-span-2 lg:col-span-1">
              <div className="text-[11px] font-bold text-indigo-900 flex items-center gap-1">
                <Link2 className="w-3.5 h-3.5" /> Đã khai báo Alias Excel
              </div>
              <div className="text-2xl font-extrabold text-indigo-700 mt-1 tabular-nums">
                {customers.filter((c) => (c.legacy_aliases?.length || 0) > 0).length}
              </div>
              <div className="text-[11px] text-indigo-800/80 mt-0.5">
                Khớp tên gọi cũ trong báo cáo lịch sử
              </div>
            </div>
          </div>

          {/* BIỂU MẪU COLLAPSIBLE THÊM KHÁCH HÀNG */}
          {canManage && showCreateCustForm && (
            <form
              onSubmit={handleCreateCustomer}
              className="bg-white rounded-xl border-2 border-[#4F46E5] shadow-md p-5 space-y-3.5"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-sm text-slate-900 flex items-center gap-1.5">
                  <Plus className="w-4 h-4 text-[#4F46E5]" />
                  Thêm Khách hàng mới
                </h3>
                <button
                  type="button"
                  onClick={() => setShowCreateCustForm(false)}
                  className="text-slate-400 hover:text-slate-700 p-1"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Loại khách hàng</label>
                  <select
                    value={newCustType}
                    onChange={(e) =>
                      setNewCustType(e.target.value as 'ENTERPRISE' | 'INDIVIDUAL')
                    }
                    className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
                  >
                    <option value="ENTERPRISE">Doanh nghiệp (WW, CH, ĐPHU)</option>
                    <option value="INDIVIDUAL">Khách lẻ (Tự sinh 0NVA, 01NVA)</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Tên khách hàng *
                  </label>
                  <input
                    required
                    value={newCustName}
                    onChange={(e) => handleSuggestIndividualCust(e.target.value)}
                    placeholder="VD: Nguyễn Văn Anh"
                    className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Mã KH chuẩn {newCustType === 'INDIVIDUAL' ? '(Tự gợi ý)' : '*'}
                  </label>
                  <input
                    value={newCustCode}
                    onChange={(e) => setNewCustCode(e.target.value)}
                    placeholder="VD: WW / 0NVA"
                    className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Tên gọi cũ Excel (cách dấu phẩy)
                  </label>
                  <input
                    value={newCustAliases}
                    onChange={(e) => setNewCustAliases(e.target.value)}
                    placeholder="Win - Win, W-W"
                    className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Ghi chú</label>
                  <input
                    value={newCustNotes}
                    onChange={(e) => setNewCustNotes(e.target.value)}
                    placeholder="Tùy chọn..."
                    className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5"
                  />
                </div>
              </div>
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowCreateCustForm(false)}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 font-semibold hover:bg-slate-50"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="bg-[#4F46E5] hover:bg-[#4338CA] text-white font-semibold px-4 py-1.5 rounded-lg"
                >
                  Lưu khách hàng
                </button>
              </div>
            </form>
          )}

          {/* BỘ LỌC + TOOLBAR + BẢNG KHÁCH HÀNG */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex flex-wrap items-end justify-between gap-3">
              <div className="flex flex-wrap items-end gap-2.5">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Phân loại
                  </label>
                  <select
                    value={custTypeFilter}
                    onChange={(e) =>
                      setCustTypeFilter(e.target.value as 'ALL' | 'ENTERPRISE' | 'INDIVIDUAL')
                    }
                    className="border border-slate-300 rounded-lg px-2.5 py-1.5 font-medium bg-white text-slate-900"
                  >
                    <option value="ALL">Tất cả phân loại</option>
                    <option value="ENTERPRISE">Doanh nghiệp</option>
                    <option value="INDIVIDUAL">Khách lẻ</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Tình trạng SP
                  </label>
                  <select
                    value={custHasProdFilter}
                    onChange={(e) =>
                      setCustHasProdFilter(e.target.value as 'ALL' | 'HAS_PROD' | 'NO_PROD')
                    }
                    className="border border-slate-300 rounded-lg px-2.5 py-1.5 font-medium bg-white text-slate-900"
                  >
                    <option value="ALL">Tất cả</option>
                    <option value="HAS_PROD">Đang có mã SP</option>
                    <option value="NO_PROD">Chưa có mã SP</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Tìm kiếm nhanh
                  </label>
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-[15px] md:top-2" />
                    <input
                      value={custSearch}
                      onChange={(e) => setCustSearch(e.target.value)}
                      placeholder="Mã KH, tên KH, Alias..."
                      className="border border-slate-300 rounded-lg pl-8 pr-2.5 py-2 md:py-1.5 bg-white w-full sm:w-56"
                    />
                  </div>
                </div>

                {(custTypeFilter !== 'ALL' ||
                  custHasProdFilter !== 'ALL' ||
                  Boolean(custSearch.trim())) && (
                  <button
                    type="button"
                    onClick={() => {
                      setCustTypeFilter('ALL');
                      setCustHasProdFilter('ALL');
                      setCustSearch('');
                    }}
                    className="font-semibold text-[#4F46E5] hover:underline py-1.5"
                  >
                    Xóa lọc
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={refreshing}
                  onClick={() => loadAll().catch(console.error)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-700"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                  Làm mới
                </button>

                <CatalogExcelBar
                  canManage={canManage}
                  exportPath="/api/catalog/customers/export.xlsx"
                  importPath="/api/catalog/customers/import-excel"
                  filenamePrefix="Danh_Muc_Khach_Hang_VICO"
                  catalogLabel="Danh mục Khách hàng"
                  onSuccess={handleExcelImported}
                />

                {canManage && (
                  <button
                    type="button"
                    onClick={() => setShowCreateCustForm((prev) => !prev)}
                    className="bg-[#4F46E5] hover:bg-[#4338CA] text-white font-semibold px-3.5 py-1.5 rounded-lg inline-flex items-center gap-1.5 shadow-2xs transition"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Thêm khách hàng
                  </button>
                )}
              </div>
            </div>

            {isMobile ? (
              <div className="p-3 space-y-3">
                {filteredCustomers.length === 0 ? (
                  <div className="py-10 text-center text-slate-400">
                    Không có khách hàng nào khớp bộ lọc.
                  </div>
                ) : (
                  filteredCustomers.map((c) => {
                    const spCount = prodCountByCustomer.get(c.id) || 0;
                    const aliasesStr = c.legacy_aliases?.join(', ') || '—';
                    return (
                      <div
                        key={c.id}
                        className="rounded-xl border border-slate-200 p-3.5 bg-white space-y-2 shadow-2xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono font-bold text-[#4F46E5]">{c.code}</span>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                              c.customer_type === 'INDIVIDUAL'
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-blue-100 text-blue-800'
                            }`}
                          >
                            {c.customer_type === 'INDIVIDUAL' ? 'Khách lẻ' : 'Doanh nghiệp'}
                          </span>
                        </div>
                        <div className="font-bold text-sm text-slate-900 whitespace-normal break-words leading-snug">
                          {c.name}
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          <span className="text-slate-600 whitespace-normal break-words leading-snug">
                            <strong>Alias:</strong> {aliasesStr}
                          </span>
                          {spCount > 0 ? (
                            <button
                              type="button"
                              onClick={() => {
                                setFilterCustId(c.id);
                                setFilterStatus('ALL');
                                setDossierProductId(null);
                                setSubTab('products');
                              }}
                              className="vico-hit text-[#4F46E5] hover:underline font-mono font-bold shrink-0"
                            >
                              {spCount} SP
                            </button>
                          ) : (
                            <span className="font-mono text-slate-400">0 SP</span>
                          )}
                        </div>
                        {c.notes && (
                          <div className="text-slate-500 whitespace-normal break-words leading-snug">
                            <strong>Ghi chú:</strong> {c.notes}
                          </div>
                        )}
                        {canManage && (
                          <div className="flex items-center gap-2 pt-2 border-t border-slate-100">
                            <button
                              type="button"
                              onClick={() => openEditCustomer(c)}
                              className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-1 font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 px-3 py-1.5 rounded-lg transition"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              Sửa
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteCustomer(c)}
                              className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-1 font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 px-3 py-1.5 rounded-lg transition"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Xóa
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-100/90 text-slate-700 text-left border-b border-slate-200">
                    <th className="py-2.5 px-3 font-bold whitespace-nowrap">Mã KH</th>
                    <th className="py-2.5 px-3 font-bold whitespace-nowrap">Tên khách hàng</th>
                    <th className="py-2.5 px-3 font-bold whitespace-nowrap">Phân loại</th>
                    <th className="py-2.5 px-3 font-bold text-right whitespace-nowrap">Số mã SP</th>
                    <th className="py-2.5 px-3 font-bold whitespace-nowrap">Tên gọi cũ (Alias)</th>
                    <th className="py-2.5 px-3 font-bold whitespace-nowrap">Ghi chú</th>
                    {canManage && (
                      <th className="py-2.5 px-3 font-bold text-right whitespace-nowrap sticky right-0 z-20 bg-slate-100 dark:bg-[#1E2430] border-l border-slate-200/80 shadow-[-4px_0_8px_-4px_rgba(15,23,42,0.08)]">
                        Thao tác
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredCustomers.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-slate-400">
                        Không có khách hàng nào khớp bộ lọc.
                      </td>
                    </tr>
                  ) : (
                    filteredCustomers.map((c) => {
                      const spCount = prodCountByCustomer.get(c.id) || 0;
                      const aliasesStr = c.legacy_aliases?.join(', ') || '—';
                      return (
                        <tr key={c.id} className="hover:bg-slate-50/80">
                          <td className="py-2.5 px-3 font-mono font-bold text-[#4F46E5] whitespace-nowrap">
                            {c.code}
                          </td>
                          <td
                            className="py-2.5 px-3 font-semibold text-slate-900 min-w-[160px] whitespace-normal break-words leading-snug"
                            title={c.name}
                          >
                            {c.name}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap ${
                                c.customer_type === 'INDIVIDUAL'
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-blue-100 text-blue-800'
                              }`}
                            >
                              {c.customer_type === 'INDIVIDUAL' ? 'Khách lẻ' : 'Doanh nghiệp'}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-semibold text-slate-700 tabular-nums whitespace-nowrap">
                            {spCount > 0 ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setFilterCustId(c.id);
                                  setFilterStatus('ALL');
                                  setDossierProductId(null);
                                  setSubTab('products');
                                }}
                                className="vico-hit text-[#4F46E5] hover:underline font-bold"
                                title="Xem các sản phẩm của khách hàng này"
                              >
                                {spCount} SP
                              </button>
                            ) : (
                              <span className="text-slate-400">0</span>
                            )}
                          </td>
                          <td
                            className="py-2.5 px-3 text-slate-600 min-w-[160px] whitespace-normal break-words leading-snug"
                            title={aliasesStr}
                          >
                            {aliasesStr}
                          </td>
                          <td
                            className="py-2.5 px-3 text-slate-500 min-w-[150px] whitespace-normal break-words leading-snug"
                            title={c.notes || '—'}
                          >
                            {c.notes || '—'}
                          </td>
                          {canManage && (
                            <td className="py-2 px-3 text-right whitespace-nowrap sticky right-0 z-10 bg-white dark:bg-[#161B26] border-l border-slate-200/80 shadow-[-4px_0_8px_-4px_rgba(15,23,42,0.08)]">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => openEditCustomer(c)}
                                  className="inline-flex items-center gap-1 font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 px-2.5 py-1 rounded-md transition"
                                >
                                  <Pencil className="w-3 h-3" />
                                  Sửa
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteCustomer(c)}
                                  className="inline-flex items-center gap-1 font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 px-2.5 py-1 rounded-md transition"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  Xóa
                                </button>
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            )}
          </div>

          {editingCust && canManage && (
            <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-3 sm:p-4">
              <div className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-lg max-h-[92dvh] flex flex-col overflow-hidden">
                <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex items-start justify-between gap-2 bg-slate-50 shrink-0">
                  <h4 className="font-bold text-slate-900 text-sm min-w-0 flex-1 pt-0.5">Chỉnh sửa Khách hàng</h4>
                  <button
                    type="button"
                    onClick={() => setEditingCust(null)}
                    title="Đóng"
                    aria-label="Đóng hộp thoại"
                    className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 sm:h-8 sm:w-8 text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 rounded-lg inline-flex items-center justify-center shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <form onSubmit={handleSaveEditCustomer} className="p-4 sm:p-5 space-y-3 overflow-y-auto">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Mã Khách hàng *
                      </label>
                      <input
                        required
                        value={editCustCode}
                        onChange={(e) => setEditCustCode(e.target.value)}
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Phân loại</label>
                      <select
                        value={editCustType}
                        onChange={(e) =>
                          setEditCustType(e.target.value as 'ENTERPRISE' | 'INDIVIDUAL')
                        }
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
                      >
                        <option value="ENTERPRISE">Doanh nghiệp</option>
                        <option value="INDIVIDUAL">Khách lẻ</option>
                      </select>
                    </div>
                    <div className="md:col-span-2">
                      <label className="block font-semibold text-slate-700 mb-1">
                        Tên Khách hàng *
                      </label>
                      <input
                        required
                        value={editCustName}
                        onChange={(e) => setEditCustName(e.target.value)}
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5"
                      />
                    </div>
                    <div className="md:col-span-2">
                      <label className="block font-semibold text-slate-700 mb-1">
                        Tên gọi cũ Excel (cách dấu phẩy)
                      </label>
                      <input
                        value={editCustAliases}
                        onChange={(e) => setEditCustAliases(e.target.value)}
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5"
                      />
                    </div>
                    <div className="md:col-span-2">
                      <label className="block font-semibold text-slate-700 mb-1">Ghi chú</label>
                      <input
                        value={editCustNotes}
                        onChange={(e) => setEditCustNotes(e.target.value)}
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5"
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => setEditingCust(null)}
                      className="min-h-[44px] md:min-h-0 px-4 py-1.5 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50 font-semibold"
                    >
                      Hủy
                    </button>
                    <button
                      type="submit"
                      className="min-h-[44px] md:min-h-0 px-4 py-1.5 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white font-semibold"
                    >
                      Lưu thay đổi
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ==================================================================== */}
      {/* TAB 3A: HỌ SẢN PHẨM (PHỤ TÙNG, BI NGHIỀN, CÁNH XOẮN & KHỚP NỐI, CR)  */}
      {/* ==================================================================== */}
      {subTab === 'families' && (
        <div className="space-y-4 text-xs">
          {/* DẢI DASHBOARD HỌ SẢN PHẨM */}
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3">
            <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
              <div className="text-[11px] font-bold text-slate-600 flex items-center gap-1">
                <Layers className="w-3.5 h-3.5 text-[#4F46E5]" /> Tổng Họ sản phẩm
              </div>
              <div className="text-2xl font-extrabold text-slate-900 mt-1 tabular-nums">
                {families.length}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                Phân loại dòng sản phẩm chủ lực
              </div>
            </div>

            {families.slice(0, 4).map((f, idx) => {
              const palettes = [
                'bg-indigo-50/70 border-indigo-200 text-indigo-900',
                'bg-emerald-50/70 border-emerald-200 text-emerald-900',
                'bg-amber-50/70 border-amber-200 text-amber-900',
                'bg-blue-50/70 border-blue-200 text-blue-900',
              ];
              const spCnt = prodCountByFamily.get(f.id) || 0;
              const grpCnt = groups.filter((g) => g.product_family_id === f.id).length;
              return (
                <div
                  key={f.id}
                  className={`rounded-xl border p-4 shadow-xs ${palettes[idx % palettes.length]}`}
                >
                  <div className="text-[11px] font-bold flex items-start gap-1 whitespace-normal break-words leading-snug">
                    <Package className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>{f.name}</span>
                  </div>
                  <div className="text-2xl font-extrabold mt-1 tabular-nums">
                    {spCnt} <span className="text-xs font-semibold">SP</span>
                  </div>
                  <div className="text-[11px] opacity-80 mt-0.5">
                    {grpCnt} nhóm SP chuẩn liên kết
                  </div>
                </div>
              );
            })}
          </div>

          {/* BIỂU MẪU COLLAPSIBLE THÊM HỌ SẢN PHẨM */}
          {canManage && showCreateFamForm && (
            <form
              onSubmit={handleCreateFamily}
              className="bg-white rounded-xl border-2 border-[#4F46E5] shadow-md p-5 space-y-3.5"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-sm text-slate-900 flex items-center gap-1.5">
                  <Plus className="w-4 h-4 text-[#4F46E5]" />
                  Thêm Họ Sản phẩm mới
                </h3>
                <button
                  type="button"
                  onClick={() => setShowCreateFamForm(false)}
                  className="text-slate-400 hover:text-slate-700 p-1"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Tên Họ sản phẩm *
                  </label>
                  <input
                    required
                    value={newFamName}
                    onChange={(e) => setNewFamName(e.target.value)}
                    placeholder="VD: Cánh xoắn & khớp nối"
                    className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Mã Họ SP (Để trống = Tự sinh)
                  </label>
                  <input
                    value={newFamCode}
                    onChange={(e) => setNewFamCode(e.target.value.toUpperCase())}
                    placeholder="VD: CANH_XOAN_KHOP_NOI"
                    className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Thứ tự hiển thị
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={newFamSeq}
                    onChange={(e) => setNewFamSeq(e.target.value)}
                    className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 tabular-nums"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">Mô tả</label>
                  <input
                    value={newFamDesc}
                    onChange={(e) => setNewFamDesc(e.target.value)}
                    placeholder="Mô tả phạm vi sản phẩm thuộc họ này..."
                    className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowCreateFamForm(false)}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 font-semibold hover:bg-slate-50"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="bg-[#4F46E5] hover:bg-[#4338CA] text-white font-semibold px-4 py-1.5 rounded-lg"
                >
                  Lưu họ sản phẩm
                </button>
              </div>
            </form>
          )}

          {/* BỘ LỌC + TOOLBAR + BẢNG HỌ SẢN PHẨM */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex flex-wrap items-end justify-between gap-3">
              <div className="flex flex-wrap items-end gap-2.5">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Tìm kiếm nhanh
                  </label>
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-[15px] md:top-2" />
                    <input
                      value={famSearch}
                      onChange={(e) => setFamSearch(e.target.value)}
                      placeholder="Mã hoặc tên họ sản phẩm..."
                      className="border border-slate-300 rounded-lg pl-8 pr-2.5 py-2 md:py-1.5 bg-white w-full sm:w-64"
                    />
                  </div>
                </div>
                {Boolean(famSearch.trim()) && (
                  <button
                    type="button"
                    onClick={() => setFamSearch('')}
                    className="font-semibold text-[#4F46E5] hover:underline py-1.5"
                  >
                    Xóa lọc
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={refreshing}
                  onClick={() => loadAll().catch(console.error)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-700"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                  Làm mới
                </button>

                <CatalogExcelBar
                  canManage={canManage}
                  exportPath="/api/catalog/product-families/export.xlsx"
                  importPath="/api/catalog/product-families/import-excel"
                  filenamePrefix="Danh_Muc_Ho_San_Pham_VICO"
                  catalogLabel="Danh mục Họ sản phẩm"
                  onSuccess={handleExcelImported}
                />

                {canManage && (
                  <button
                    type="button"
                    onClick={() => {
                      setNewFamSeq(String(families.length + 1));
                      setShowCreateFamForm((prev) => !prev);
                    }}
                    className="bg-[#4F46E5] hover:bg-[#4338CA] text-white font-semibold px-3.5 py-1.5 rounded-lg inline-flex items-center gap-1.5 shadow-2xs transition"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Thêm họ sản phẩm
                  </button>
                )}
              </div>
            </div>

            {isMobile ? (
              <div className="p-3 space-y-3">
                {filteredFamilies.length === 0 ? (
                  <div className="py-10 text-center text-slate-400">
                    Chưa có họ sản phẩm nào khớp bộ lọc.
                  </div>
                ) : (
                  filteredFamilies.map((f) => {
                    const spCount = prodCountByFamily.get(f.id) || 0;
                    const linkedGroups = groups.filter((g) => g.product_family_id === f.id);
                    return (
                      <div
                        key={f.id}
                        className="rounded-xl border border-slate-200 p-3.5 bg-white space-y-2 shadow-2xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono font-bold text-[#4F46E5]">
                            #{f.sequence_order} · {f.code}
                          </span>
                          {spCount > 0 ? (
                            <button
                              type="button"
                              onClick={() => {
                                setFilterFamId(f.id);
                                setFilterStatus('ALL');
                                setDossierProductId(null);
                                setSubTab('products');
                              }}
                              className="vico-hit text-[#4F46E5] hover:underline font-mono font-bold"
                            >
                              {spCount} SP
                            </button>
                          ) : (
                            <span className="font-mono text-slate-400">0 SP</span>
                          )}
                        </div>
                        <div className="font-bold text-sm text-slate-900 whitespace-normal break-words leading-snug">
                          {f.name}
                        </div>
                        {linkedGroups.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {linkedGroups.slice(0, 8).map((g) => (
                              <span
                                key={g.id}
                                className="font-mono text-[11px] font-semibold bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded"
                              >
                                {g.code}
                              </span>
                            ))}
                            {linkedGroups.length > 8 && (
                              <span className="text-[11px] text-slate-500">
                                +{linkedGroups.length - 8}
                              </span>
                            )}
                          </div>
                        )}
                        {f.description && (
                          <div className="text-slate-500 whitespace-normal break-words leading-snug">
                            {f.description}
                          </div>
                        )}
                        {canManage && (
                          <div className="flex items-center gap-2 pt-2 border-t border-slate-100">
                            <button
                              type="button"
                              onClick={() => openEditFamily(f)}
                              className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-1 font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 px-3 py-1.5 rounded-lg"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              Sửa
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteFamily(f)}
                              className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-1 font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 px-3 py-1.5 rounded-lg"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Xóa
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-100/90 text-slate-700 text-left border-b border-slate-200">
                    <th className="py-2.5 px-3 font-bold w-14 text-center">STT</th>
                    <th className="py-2.5 px-3 font-bold whitespace-nowrap">Mã Họ SP</th>
                    <th className="py-2.5 px-3 font-bold whitespace-nowrap">Tên Họ sản phẩm</th>
                    <th className="py-2.5 px-3 font-bold whitespace-nowrap">
                      Các Nhóm SP chuẩn thuộc họ
                    </th>
                    <th className="py-2.5 px-3 font-bold text-right whitespace-nowrap">
                      Số mã SP
                    </th>
                    <th className="py-2.5 px-3 font-bold whitespace-nowrap">Mô tả</th>
                    {canManage && (
                      <th className="py-2.5 px-3 font-bold text-right whitespace-nowrap sticky right-0 z-20 bg-slate-100 dark:bg-[#1E2430] border-l border-slate-200/80 shadow-[-4px_0_8px_-4px_rgba(15,23,42,0.08)]">
                        Thao tác
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredFamilies.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-slate-400">
                        Chưa có họ sản phẩm nào khớp bộ lọc.
                      </td>
                    </tr>
                  ) : (
                    filteredFamilies.map((f) => {
                      const spCount = prodCountByFamily.get(f.id) || 0;
                      const linkedGroups = groups.filter((g) => g.product_family_id === f.id);
                      return (
                        <tr key={f.id} className="hover:bg-slate-50/80">
                          <td className="py-2.5 px-3 text-center font-mono text-slate-500 tabular-nums">
                            {f.sequence_order}
                          </td>
                          <td className="py-2.5 px-3 font-mono font-bold text-[#4F46E5] whitespace-nowrap">
                            {f.code}
                          </td>
                          <td className="py-2.5 px-3 font-bold text-slate-900 whitespace-normal break-words leading-snug">
                            {f.name}
                          </td>
                          <td className="py-2.5 px-3">
                            {linkedGroups.length === 0 ? (
                              <span className="text-slate-400">—</span>
                            ) : (
                              <div className="flex flex-wrap gap-1 max-w-xs">
                                {linkedGroups.slice(0, 8).map((g) => (
                                  <span
                                    key={g.id}
                                    className="font-mono text-[11px] font-semibold bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded"
                                    title={g.name}
                                  >
                                    {g.code}
                                  </span>
                                ))}
                                {linkedGroups.length > 8 && (
                                  <span className="text-[11px] text-slate-500">
                                    +{linkedGroups.length - 8}
                                  </span>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums whitespace-nowrap">
                            {spCount > 0 ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setFilterFamId(f.id);
                                  setFilterStatus('ALL');
                                  setDossierProductId(null);
                                  setSubTab('products');
                                }}
                                className="vico-hit text-[#4F46E5] hover:underline font-bold"
                                title="Xem danh sách sản phẩm thuộc họ này"
                              >
                                {spCount} SP
                              </button>
                            ) : (
                              <span className="text-slate-400">0</span>
                            )}
                          </td>
                          <td
                            className="py-2.5 px-3 text-slate-500 min-w-[180px] whitespace-normal break-words leading-snug"
                            title={f.description || '—'}
                          >
                            {f.description || '—'}
                          </td>
                          {canManage && (
                            <td className="py-2 px-3 text-right whitespace-nowrap sticky right-0 z-10 bg-white dark:bg-[#161B26] border-l border-slate-200/80 shadow-[-4px_0_8px_-4px_rgba(15,23,42,0.08)]">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => openEditFamily(f)}
                                  className="inline-flex items-center gap-1 font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 px-2.5 py-1 rounded-md transition"
                                >
                                  <Pencil className="w-3 h-3" />
                                  Sửa
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteFamily(f)}
                                  className="inline-flex items-center gap-1 font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 px-2.5 py-1 rounded-md transition"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  Xóa
                                </button>
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            )}
          </div>

          {editingFam && canManage && (
            <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-3 sm:p-4">
              <div className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-md max-h-[92dvh] flex flex-col overflow-hidden">
                <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex items-start justify-between gap-2 bg-slate-50 shrink-0">
                  <h4 className="font-bold text-slate-900 text-sm min-w-0 flex-1 pt-0.5">Chỉnh sửa Họ Sản phẩm</h4>
                  <button
                    type="button"
                    onClick={() => setEditingFam(null)}
                    title="Đóng"
                    aria-label="Đóng hộp thoại"
                    className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 sm:h-8 sm:w-8 text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 rounded-lg inline-flex items-center justify-center shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <form onSubmit={handleSaveEditFamily} className="p-4 sm:p-5 space-y-3 overflow-y-auto">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="sm:col-span-2">
                      <label className="block font-semibold text-slate-700 mb-1">
                        Mã Họ SP *
                      </label>
                      <input
                        required
                        value={editFamCode}
                        onChange={(e) => setEditFamCode(e.target.value.toUpperCase())}
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Thứ tự</label>
                      <input
                        type="number"
                        min={1}
                        value={editFamSeq}
                        onChange={(e) => setEditFamSeq(e.target.value)}
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 tabular-nums"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Tên Họ sản phẩm *
                    </label>
                    <input
                      required
                      value={editFamName}
                      onChange={(e) => setEditFamName(e.target.value)}
                      className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Mô tả</label>
                    <input
                      value={editFamDesc}
                      onChange={(e) => setEditFamDesc(e.target.value)}
                      className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5"
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => setEditingFam(null)}
                      className="min-h-[44px] md:min-h-0 px-4 py-1.5 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50 font-semibold"
                    >
                      Hủy
                    </button>
                    <button
                      type="submit"
                      className="min-h-[44px] md:min-h-0 px-4 py-1.5 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white font-semibold"
                    >
                      Lưu thay đổi
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ==================================================================== */}
      {/* TAB 3B: NHÓM SẢN PHẨM CHUẨN                                          */}
      {/* ==================================================================== */}
      {subTab === 'groups' && (
        <div className="space-y-4 text-xs">
          {/* DẢI 5 THẺ DASHBOARD NHÓM SP */}
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3">
            <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
              <div className="text-[11px] font-bold text-slate-600 flex items-center gap-1">
                <Layers className="w-3.5 h-3.5 text-[#4F46E5]" /> Tổng nhóm SP chuẩn
              </div>
              <div className="text-2xl font-extrabold text-slate-900 mt-1 tabular-nums">
                {groups.length}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                Theo Quy định đặt mã 6.3.1
              </div>
            </div>

            <div className="bg-amber-50/70 rounded-xl border border-amber-200 p-4 shadow-xs">
              <div className="text-[11px] font-bold text-amber-900 flex items-center gap-1">
                <Layers className="w-3.5 h-3.5" /> Mã nhóm 1 ký tự
              </div>
              <div className="text-2xl font-extrabold text-amber-700 mt-1 tabular-nums">
                {groups.filter((g) => g.code.length === 1).length}
              </div>
              <div className="text-[11px] text-amber-900/80 mt-0.5">
                Nhóm ký hiệu đơn (L, B, R...)
              </div>
            </div>

            <div className="bg-blue-50/70 rounded-xl border border-blue-200 p-4 shadow-xs">
              <div className="text-[11px] font-bold text-blue-900 flex items-center gap-1">
                <Layers className="w-3.5 h-3.5" /> Mã nhóm 2 ký tự
              </div>
              <div className="text-2xl font-extrabold text-blue-700 mt-1 tabular-nums">
                {groups.filter((g) => g.code.length === 2).length}
              </div>
              <div className="text-[11px] text-blue-800/80 mt-0.5">
                Nhóm ký hiệu kép (IS, TL...)
              </div>
            </div>

            <div className="bg-emerald-50/70 rounded-xl border border-emerald-200 p-4 shadow-xs">
              <div className="text-[11px] font-bold text-emerald-800 flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" /> Nhóm đang có sản phẩm
              </div>
              <div className="text-2xl font-extrabold text-emerald-700 mt-1 tabular-nums">
                {groups.filter((g) => (prodCountByGroup.get(g.id) || 0) > 0).length}
              </div>
              <div className="text-[11px] text-emerald-800/80 mt-0.5">
                Đang áp dụng trên danh mục SP
              </div>
            </div>

            <div className="bg-indigo-50/70 rounded-xl border border-indigo-200 p-4 shadow-xs col-span-2 lg:col-span-1">
              <div className="text-[11px] font-bold text-indigo-900 flex items-center gap-1">
                <Package className="w-3.5 h-3.5" /> Tổng SP đã phân nhóm
              </div>
              <div className="text-2xl font-extrabold text-indigo-700 mt-1 tabular-nums">
                {approvedProducts.filter((p) => Boolean(p.product_group_id)).length}
              </div>
              <div className="text-[11px] text-indigo-800/80 mt-0.5">
                Đồng bộ học chéo trong Hồ sơ KT
              </div>
            </div>
          </div>

          {/* BIỂU MẪU COLLAPSIBLE THÊM NHÓM SP */}
          {canManage && showCreateGrpForm && (
            <form
              onSubmit={handleCreateGroup}
              className="bg-white rounded-xl border-2 border-[#4F46E5] shadow-md p-5 space-y-3.5"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-sm text-slate-900 flex items-center gap-1.5">
                  <Plus className="w-4 h-4 text-[#4F46E5]" />
                  Thêm Nhóm Sản phẩm chuẩn (1–2 ký tự theo Quy định 6.3.1)
                </h3>
                <button
                  type="button"
                  onClick={() => setShowCreateGrpForm(false)}
                  className="text-slate-400 hover:text-slate-700 p-1"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Mã Nhóm SP (1–2 ký tự) *
                  </label>
                  <input
                    required
                    maxLength={2}
                    value={newGrpCode}
                    onChange={(e) => setNewGrpCode(e.target.value.toUpperCase())}
                    placeholder="VD: IS / L"
                    className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Tên Nhóm Sản phẩm *
                  </label>
                  <input
                    required
                    value={newGrpName}
                    onChange={(e) => setNewGrpName(e.target.value)}
                    placeholder="VD: Ishizue / Tấm lót"
                    className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Họ SP mặc định
                  </label>
                  <select
                    value={newGrpFamId}
                    onChange={(e) => setNewGrpFamId(Number(e.target.value))}
                    className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
                  >
                    <option value={0}>-- Chọn họ SP --</option>
                    {families.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="md:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">Mô tả</label>
                  <input
                    value={newGrpDesc}
                    onChange={(e) => setNewGrpDesc(e.target.value)}
                    placeholder="Mô tả nhóm sản phẩm..."
                    className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5"
                  />
                </div>
              </div>
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowCreateGrpForm(false)}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 font-semibold hover:bg-slate-50"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="bg-[#4F46E5] hover:bg-[#4338CA] text-white font-semibold px-4 py-1.5 rounded-lg"
                >
                  Lưu nhóm SP
                </button>
              </div>
            </form>
          )}

          {/* BỘ LỌC + TOOLBAR + BẢNG NHÓM SP */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex flex-wrap items-end justify-between gap-3">
              <div className="flex flex-wrap items-end gap-2.5">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Độ dài mã nhóm
                  </label>
                  <select
                    value={grpLenFilter}
                    onChange={(e) => setGrpLenFilter(e.target.value as 'ALL' | '1' | '2')}
                    className="border border-slate-300 rounded-lg px-2.5 py-1.5 font-medium bg-white text-slate-900"
                  >
                    <option value="ALL">Tất cả độ dài</option>
                    <option value="1">Mã 1 ký tự</option>
                    <option value="2">Mã 2 ký tự</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Tìm kiếm nhanh
                  </label>
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-[15px] md:top-2" />
                    <input
                      value={grpSearch}
                      onChange={(e) => setGrpSearch(e.target.value)}
                      placeholder="Mã nhóm hoặc tên nhóm SP..."
                      className="border border-slate-300 rounded-lg pl-8 pr-2.5 py-2 md:py-1.5 bg-white w-full sm:w-60"
                    />
                  </div>
                </div>

                {(grpLenFilter !== 'ALL' || Boolean(grpSearch.trim())) && (
                  <button
                    type="button"
                    onClick={() => {
                      setGrpLenFilter('ALL');
                      setGrpSearch('');
                    }}
                    className="font-semibold text-[#4F46E5] hover:underline py-1.5"
                  >
                    Xóa lọc
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={refreshing}
                  onClick={() => loadAll().catch(console.error)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-700"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                  Làm mới
                </button>

                <CatalogExcelBar
                  canManage={canManage}
                  exportPath="/api/catalog/product-groups/export.xlsx"
                  importPath="/api/catalog/product-groups/import-excel"
                  filenamePrefix="Danh_Muc_Nhom_SP_VICO"
                  catalogLabel="Danh mục Nhóm SP"
                  onSuccess={handleExcelImported}
                />

                {canManage && (
                  <button
                    type="button"
                    onClick={() => setShowCreateGrpForm((prev) => !prev)}
                    className="bg-[#4F46E5] hover:bg-[#4338CA] text-white font-semibold px-3.5 py-1.5 rounded-lg inline-flex items-center gap-1.5 shadow-2xs transition"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Thêm nhóm SP
                  </button>
                )}
              </div>
            </div>

            {isMobile ? (
              <div className="p-3 space-y-3">
                {filteredGroups.length === 0 ? (
                  <div className="py-10 text-center text-slate-400">
                    Không có nhóm sản phẩm nào khớp bộ lọc.
                  </div>
                ) : (
                  filteredGroups.map((g) => {
                    const spCount = prodCountByGroup.get(g.id) || 0;
                    return (
                      <div
                        key={g.id}
                        className="rounded-xl border border-slate-200 p-3.5 bg-white space-y-2 shadow-2xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span
                            className={`font-mono font-bold px-2.5 py-0.5 rounded ${
                              g.code.length === 1
                                ? 'bg-amber-100 text-amber-800 border border-amber-300'
                                : 'bg-indigo-100 text-[#4338CA]'
                            }`}
                          >
                            {g.code}
                          </span>
                          {spCount > 0 ? (
                            <button
                              type="button"
                              onClick={() => {
                                setFilterGrpId(g.id);
                                setFilterStatus('ALL');
                                setDossierProductId(null);
                                setSubTab('products');
                              }}
                              className="vico-hit text-[#4F46E5] hover:underline font-mono font-bold"
                            >
                              {spCount} SP
                            </button>
                          ) : (
                            <span className="font-mono text-slate-400">0 SP</span>
                          )}
                        </div>
                        <div className="font-bold text-sm text-slate-900 whitespace-normal break-words leading-snug">
                          {g.name}
                        </div>
                        {g.product_family && (
                          <div>
                            <span className="px-2 py-0.5 rounded-md bg-[#EEF2FF] text-[#4338CA] text-[11px] font-semibold">
                              Họ SP: {g.product_family.name}
                            </span>
                          </div>
                        )}
                        {g.description && (
                          <div className="text-slate-500 whitespace-normal break-words leading-snug">
                            {g.description}
                          </div>
                        )}
                        {canManage && (
                          <div className="flex items-center gap-2 pt-2 border-t border-slate-100">
                            <button
                              type="button"
                              onClick={() => openEditGroup(g)}
                              className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-1 font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 px-3 py-1.5 rounded-lg"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              Sửa
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteGroup(g)}
                              className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-1 font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 px-3 py-1.5 rounded-lg"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Xóa
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-100/90 text-slate-700 text-left border-b border-slate-200">
                    <th className="py-2.5 px-3 font-bold whitespace-nowrap">Mã Nhóm SP</th>
                    <th className="py-2.5 px-3 font-bold whitespace-nowrap">Tên Nhóm Sản phẩm</th>
                    <th className="py-2.5 px-3 font-bold whitespace-nowrap">Họ SP mặc định</th>
                    <th className="py-2.5 px-3 font-bold text-right whitespace-nowrap">Số mã SP</th>
                    <th className="py-2.5 px-3 font-bold whitespace-nowrap">Mô tả</th>
                    {canManage && (
                      <th className="py-2.5 px-3 font-bold text-right whitespace-nowrap sticky right-0 z-20 bg-slate-100 dark:bg-[#1E2430] border-l border-slate-200/80 shadow-[-4px_0_8px_-4px_rgba(15,23,42,0.08)]">
                        Thao tác
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredGroups.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-slate-400">
                        Không có nhóm sản phẩm nào khớp bộ lọc.
                      </td>
                    </tr>
                  ) : (
                    filteredGroups.map((g) => {
                      const spCount = prodCountByGroup.get(g.id) || 0;
                      return (
                        <tr key={g.id} className="hover:bg-slate-50/80">
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <span
                              className={`font-mono font-bold px-2.5 py-0.5 rounded ${
                                g.code.length === 1
                                  ? 'bg-amber-100 text-amber-800 border border-amber-300'
                                  : 'bg-indigo-100 text-[#4338CA]'
                              }`}
                            >
                              {g.code}
                            </span>
                          </td>
                          <td
                            className="py-2.5 px-3 font-semibold text-slate-900 min-w-[160px] whitespace-normal break-words leading-snug"
                            title={g.name}
                          >
                            {g.name}
                          </td>
                          <td className="py-2.5 px-3 whitespace-normal break-words leading-snug">
                            {g.product_family ? (
                              <span className="px-2 py-0.5 rounded-md bg-[#EEF2FF] text-[#4338CA] text-[11px] font-semibold">
                                {g.product_family.name}
                              </span>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums whitespace-nowrap">
                            {spCount > 0 ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setFilterGrpId(g.id);
                                  setFilterStatus('ALL');
                                  setDossierProductId(null);
                                  setSubTab('products');
                                }}
                                className="vico-hit text-[#4F46E5] hover:underline font-bold"
                                title="Xem các sản phẩm thuộc nhóm này"
                              >
                                {spCount} SP
                              </button>
                            ) : (
                              <span className="text-slate-400">0</span>
                            )}
                          </td>
                          <td
                            className="py-2.5 px-3 text-slate-500 min-w-[180px] whitespace-normal break-words leading-snug"
                            title={g.description || '—'}
                          >
                            {g.description || '—'}
                          </td>
                          {canManage && (
                            <td className="py-2 px-3 text-right whitespace-nowrap sticky right-0 z-10 bg-white dark:bg-[#161B26] border-l border-slate-200/80 shadow-[-4px_0_8px_-4px_rgba(15,23,42,0.08)]">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => openEditGroup(g)}
                                  className="inline-flex items-center gap-1 font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 px-2.5 py-1 rounded-md transition"
                                >
                                  <Pencil className="w-3 h-3" />
                                  Sửa
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteGroup(g)}
                                  className="inline-flex items-center gap-1 font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 px-2.5 py-1 rounded-md transition"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  Xóa
                                </button>
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            )}
          </div>

          {editingGrp && canManage && (
            <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-3 sm:p-4">
              <div className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-md max-h-[92dvh] flex flex-col overflow-hidden">
                <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex items-start justify-between gap-2 bg-slate-50 shrink-0">
                  <h4 className="font-bold text-slate-900 text-sm min-w-0 flex-1 pt-0.5">Chỉnh sửa Nhóm Sản phẩm</h4>
                  <button
                    type="button"
                    onClick={() => setEditingGrp(null)}
                    title="Đóng"
                    aria-label="Đóng hộp thoại"
                    className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 sm:h-8 sm:w-8 text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 rounded-lg inline-flex items-center justify-center shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <form onSubmit={handleSaveEditGroup} className="p-4 sm:p-5 space-y-3 overflow-y-auto">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Mã Nhóm SP (1–2 ký tự) *
                    </label>
                    <input
                      required
                      maxLength={2}
                      value={editGrpCode}
                      onChange={(e) => setEditGrpCode(e.target.value.toUpperCase())}
                      className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Tên Nhóm Sản phẩm *
                    </label>
                    <input
                      required
                      value={editGrpName}
                      onChange={(e) => setEditGrpName(e.target.value)}
                      className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Họ SP mặc định
                    </label>
                    <select
                      value={editGrpFamId}
                      onChange={(e) => setEditGrpFamId(Number(e.target.value))}
                      className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
                    >
                      <option value={0}>-- Chưa chọn họ SP --</option>
                      {families.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Mô tả</label>
                    <input
                      value={editGrpDesc}
                      onChange={(e) => setEditGrpDesc(e.target.value)}
                      className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5"
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => setEditingGrp(null)}
                      className="min-h-[44px] md:min-h-0 px-4 py-1.5 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50 font-semibold"
                    >
                      Hủy
                    </button>
                    <button
                      type="submit"
                      className="min-h-[44px] md:min-h-0 px-4 py-1.5 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white font-semibold"
                    >
                      Lưu thay đổi
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ==================================================================== */}
      {/* TAB 4: NHÀ MÁY, PHÂN XƯỞNG & CA LÀM VIỆC                             */}
      {/* ==================================================================== */}
      {subTab === 'workshops' && (
        <div className="space-y-4 text-xs">
          {/* DẢI 5 THẺ DASHBOARD NHÀ MÁY, XƯỞNG & CA */}
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3">
            <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
              <div className="text-[11px] font-bold text-slate-600 flex items-center gap-1">
                <Building2 className="w-3.5 h-3.5 text-[#4F46E5]" /> Tổng Nhà máy
              </div>
              <div className="text-2xl font-extrabold text-slate-900 mt-1 tabular-nums">
                {factories.length}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                Tuyến công nghệ sản xuất chính
              </div>
            </div>

            <div className="bg-blue-50/70 rounded-xl border border-blue-200 p-4 shadow-xs">
              <div className="text-[11px] font-bold text-blue-900 flex items-center gap-1">
                <Layers className="w-3.5 h-3.5" /> Tổng Phân xưởng / Đơn vị
              </div>
              <div className="text-2xl font-extrabold text-blue-700 mt-1 tabular-nums">
                {workshops.length}
              </div>
              <div className="text-[11px] text-blue-800/80 mt-0.5">
                Theo trình tự công đoạn sản xuất
              </div>
            </div>

            <div className="bg-emerald-50/70 rounded-xl border border-emerald-200 p-4 shadow-xs">
              <div className="text-[11px] font-bold text-emerald-800 flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" /> Xưởng bật báo cáo ngày
              </div>
              <div className="text-2xl font-extrabold text-emerald-700 mt-1 tabular-nums">
                {workshops.filter((w) => w.has_daily_report).length}
              </div>
              <div className="text-[11px] text-emerald-800/80 mt-0.5">
                Áp dụng BM.KTCN.04.02 &amp; 04.03
              </div>
            </div>

            <div className="bg-amber-50/70 rounded-xl border border-amber-200 p-4 shadow-xs">
              <div className="text-[11px] font-bold text-amber-900 flex items-center gap-1">
                <Clock className="w-3.5 h-3.5" /> Tổng Ca làm việc
              </div>
              <div className="text-2xl font-extrabold text-amber-700 mt-1 tabular-nums">
                {shifts.length}
              </div>
              <div className="text-[11px] text-amber-900/80 mt-0.5">
                Ca dùng chung &amp; ca riêng từng xưởng
              </div>
            </div>

            <div className="bg-indigo-50/70 rounded-xl border border-indigo-200 p-4 shadow-xs col-span-2 lg:col-span-1">
              <div className="text-[11px] font-bold text-indigo-900 flex items-center gap-1">
                <Clock className="w-3.5 h-3.5" /> Ca làm việc qua đêm
              </div>
              <div className="text-2xl font-extrabold text-indigo-700 mt-1 tabular-nums">
                {shifts.filter((s) => s.crosses_midnight).length}
              </div>
              <div className="text-[11px] text-indigo-800/80 mt-0.5">
                Tự động quy chiếu ngày ca (00:00)
              </div>
            </div>
          </div>

          {/* CÁC FORM COLLAPSIBLE TẠO NHÀ MÁY / PHÂN XƯỞNG / CA */}
          {canManage && wsCreateMode === 'factory' && (
            <form
              onSubmit={handleCreateFactory}
              className="bg-white rounded-xl border-2 border-[#4F46E5] shadow-md p-5 space-y-3.5"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-sm text-slate-900 flex items-center gap-1.5">
                  <Plus className="w-4 h-4 text-[#4F46E5]" /> Thêm Nhà máy mới
                </h3>
                <button
                  type="button"
                  onClick={() => setWsCreateMode(null)}
                  className="text-slate-400 hover:text-slate-700 p-1"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Mã Nhà máy *</label>
                  <input
                    required
                    value={newFacCode}
                    onChange={(e) => setNewFacCode(e.target.value.toUpperCase())}
                    placeholder="VD: MAIN / DISA"
                    className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Tên Nhà máy *</label>
                  <input
                    required
                    value={newFacName}
                    onChange={(e) => setNewFacName(e.target.value)}
                    placeholder="VD: Nhà máy 3"
                    className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">
                    Mô tả tuyến công nghệ
                  </label>
                  <input
                    value={newFacDesc}
                    onChange={(e) => setNewFacDesc(e.target.value)}
                    placeholder="Ghi chú tuyến..."
                    className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5"
                  />
                </div>
              </div>
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setWsCreateMode(null)}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 font-semibold hover:bg-slate-50"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="bg-[#4F46E5] hover:bg-[#4338CA] text-white font-semibold px-4 py-1.5 rounded-lg"
                >
                  Lưu Nhà máy
                </button>
              </div>
            </form>
          )}

          {canManage && wsCreateMode === 'workshop' && (
            <form
              onSubmit={handleCreateWorkshop}
              className="bg-white rounded-xl border-2 border-[#4F46E5] shadow-md p-5 space-y-3.5"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-sm text-slate-900 flex items-center gap-1.5">
                  <Plus className="w-4 h-4 text-[#4F46E5]" /> Thêm Phân xưởng / Đơn vị mới
                </h3>
                <button
                  type="button"
                  onClick={() => setWsCreateMode(null)}
                  className="text-slate-400 hover:text-slate-700 p-1"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Nhà máy *</label>
                  <select
                    value={newWsFactoryId}
                    onChange={(e) => setNewWsFactoryId(Number(e.target.value))}
                    className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
                  >
                    {factories.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.code} — {f.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Mã Phân xưởng *
                  </label>
                  <input
                    required
                    value={newWsCode}
                    onChange={(e) => setNewWsCode(e.target.value.toUpperCase())}
                    placeholder="VD: PX_SON_BAO_GOI"
                    className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Tên Phân xưởng *
                  </label>
                  <input
                    required
                    value={newWsName}
                    onChange={(e) => setNewWsName(e.target.value)}
                    placeholder="VD: PX Sơn & Bao gói"
                    className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">TT</label>
                    <input
                      type="number"
                      min="1"
                      value={newWsSeq}
                      onChange={(e) => setNewWsSeq(e.target.value)}
                      className="w-full border border-slate-300 rounded-lg px-2 py-1.5"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Biểu mẫu</label>
                    <select
                      value={newWsHasRep ? newWsFormCode : 'NONE'}
                      onChange={(e) => {
                        if (e.target.value === 'NONE') {
                          setNewWsHasRep(false);
                        } else {
                          setNewWsHasRep(true);
                          setNewWsFormCode(e.target.value);
                        }
                      }}
                      className="w-full border border-slate-300 rounded-lg px-1.5 py-1.5 bg-white"
                    >
                      <option value="BM.KTCN.04.03">04.03</option>
                      <option value="BM.KTCN.04.02">04.02</option>
                      <option value="NONE">Tạm tắt</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Ghi chú</label>
                  <input
                    value={newWsDesc}
                    onChange={(e) => setNewWsDesc(e.target.value)}
                    placeholder="Tuyến công nghệ..."
                    className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5"
                  />
                </div>
              </div>
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setWsCreateMode(null)}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 font-semibold hover:bg-slate-50"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="bg-[#4F46E5] hover:bg-[#4338CA] text-white font-semibold px-4 py-1.5 rounded-lg"
                >
                  Lưu Phân xưởng
                </button>
              </div>
            </form>
          )}

          {canManage && wsCreateMode === 'shift' && (
            <form
              onSubmit={handleCreateShift}
              className="bg-white rounded-xl border-2 border-[#4F46E5] shadow-md p-5 space-y-3.5"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-sm text-slate-900 flex items-center gap-1.5">
                  <Plus className="w-4 h-4 text-[#4F46E5]" /> Thêm Ca làm việc mới
                </h3>
                <button
                  type="button"
                  onClick={() => setWsCreateMode(null)}
                  className="text-slate-400 hover:text-slate-700 p-1"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-5 gap-3 items-end">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Mã Ca *</label>
                  <input
                    required
                    value={newShiftCode}
                    onChange={(e) => setNewShiftCode(e.target.value.toUpperCase())}
                    placeholder="VD: HT_CA_DEM"
                    className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Tên Ca làm việc *
                  </label>
                  <input
                    required
                    value={newShiftName}
                    onChange={(e) => setNewShiftName(e.target.value)}
                    placeholder="VD: Ca đêm Hoàn thiện"
                    className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Phân xưởng áp dụng
                  </label>
                  <select
                    value={newShiftWsId}
                    onChange={(e) => setNewShiftWsId(Number(e.target.value))}
                    className="w-full border border-slate-300 rounded-lg px-2 py-1.5 bg-white"
                  >
                    <option value={0}>Dùng chung toàn công ty</option>
                    {workshops.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.code} — {w.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Bắt đầu *</label>
                    <input
                      required
                      value={newShiftStart}
                      onChange={(e) => setNewShiftStart(e.target.value)}
                      placeholder="07:00"
                      className="w-full border border-slate-300 rounded-lg px-2 py-1.5 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Kết thúc *</label>
                    <input
                      required
                      value={newShiftEnd}
                      onChange={(e) => setNewShiftEnd(e.target.value)}
                      placeholder="17:00"
                      className="w-full border border-slate-300 rounded-lg px-2 py-1.5 font-mono"
                    />
                  </div>
                </div>
                <label className="flex items-center gap-2 font-medium text-slate-700 pb-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newShiftCross}
                    onChange={(e) => setNewShiftCross(e.target.checked)}
                  />
                  Ca qua đêm (00:00)
                </label>
              </div>
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setWsCreateMode(null)}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 font-semibold hover:bg-slate-50"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="bg-[#4F46E5] hover:bg-[#4338CA] text-white font-semibold px-4 py-1.5 rounded-lg"
                >
                  Lưu Ca làm việc
                </button>
              </div>
            </form>
          )}

          {/* THANH BỘ LỌC CHUNG & NÚT TẠO MỚI CHO TAB NHÀ MÁY, XƯỞNG & CA */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 flex flex-wrap items-end justify-between gap-3">
            <div className="flex flex-wrap items-end gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Hiển thị danh mục
                </label>
                <select
                  value={wsSectionFilter}
                  onChange={(e) => setWsSectionFilter(e.target.value as WsSectionFilter)}
                  className="border border-slate-300 rounded-lg px-2.5 py-1.5 font-medium bg-white text-slate-900"
                >
                  <option value="ALL">Tất cả (Nhà máy · Phân xưởng · Ca)</option>
                  <option value="WORKSHOPS">Chỉ Phân xưởng ({workshops.length})</option>
                  <option value="FACTORIES">Chỉ Nhà máy ({factories.length})</option>
                  <option value="SHIFTS">Chỉ Ca làm việc ({shifts.length})</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Nhà máy
                </label>
                <select
                  value={wsFactoryFilter}
                  onChange={(e) => setWsFactoryFilter(Number(e.target.value))}
                  className="border border-slate-300 rounded-lg px-2.5 py-1.5 font-medium bg-white text-slate-900"
                >
                  <option value={0}>Tất cả nhà máy</option>
                  {factories.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.code} — {f.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="w-full sm:w-auto">
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Tìm kiếm nhanh
                </label>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-[15px] md:top-2" />
                  <input
                    value={wsSearch}
                    onChange={(e) => setWsSearch(e.target.value)}
                    placeholder="Mã xưởng, tên xưởng, biểu mẫu, ca..."
                    className="border border-slate-300 rounded-lg pl-8 pr-2.5 py-2 md:py-1.5 bg-white w-full sm:w-56"
                  />
                </div>
              </div>

              {(wsSectionFilter !== 'ALL' ||
                wsFactoryFilter !== 0 ||
                Boolean(wsSearch.trim())) && (
                <button
                  type="button"
                  onClick={() => {
                    setWsSectionFilter('ALL');
                    setWsFactoryFilter(0);
                    setWsSearch('');
                  }}
                  className="min-h-[44px] md:min-h-0 font-semibold text-[#4F46E5] hover:underline py-1.5 px-1"
                >
                  Xóa lọc
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={refreshing}
                onClick={() => loadAll().catch(console.error)}
                className="min-h-[44px] md:min-h-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-700"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                Làm mới
              </button>

              {canManage && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      setWsCreateMode((prev) => (prev === 'factory' ? null : 'factory'))
                    }
                    className="min-h-[44px] md:min-h-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#C7D2FE] bg-[#EEF2FF] hover:bg-indigo-100 text-[#4338CA] font-semibold transition"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Nhà máy
                  </button>
                  <button
                    type="button"
                    onClick={() => setWsCreateMode((prev) => (prev === 'shift' ? null : 'shift'))}
                    className="min-h-[44px] md:min-h-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#C7D2FE] bg-[#EEF2FF] hover:bg-indigo-100 text-[#4338CA] font-semibold transition"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Ca làm việc
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setWsCreateMode((prev) => (prev === 'workshop' ? null : 'workshop'))
                    }
                    className="min-h-[44px] md:min-h-0 bg-[#4F46E5] hover:bg-[#4338CA] text-white font-semibold px-3.5 py-1.5 rounded-lg inline-flex items-center gap-1.5 shadow-2xs transition"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Thêm Phân xưởng
                  </button>
                </>
              )}
            </div>
          </div>

          {/* 4.1 DANH MỤC NHÀ MÁY */}
          {(wsSectionFilter === 'ALL' || wsSectionFilter === 'FACTORIES') && (
            <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <h3 className="font-bold text-slate-900 text-xs">
                  1. Danh mục Nhà máy ({filteredFactories.length})
                </h3>
                <CatalogExcelBar
                  canManage={canManage}
                  exportPath="/api/catalog/factories/export.xlsx"
                  importPath="/api/catalog/factories/import-excel"
                  filenamePrefix="Danh_Muc_Nha_May_VICO"
                  catalogLabel="Danh mục Nhà máy"
                  onSuccess={handleExcelImported}
                />
              </div>

              {isMobile ? (
                <div className="p-3 space-y-2.5">
                  {filteredFactories.map((f) => (
                    <div
                      key={f.id}
                      className="rounded-xl border border-slate-200 p-3.5 bg-white space-y-2 shadow-2xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-bold text-[#4F46E5]">{f.code}</span>
                      </div>
                      <div className="font-bold text-sm text-slate-900 whitespace-normal break-words leading-snug">
                        {f.name}
                      </div>
                      {f.description && (
                        <div className="text-slate-600 whitespace-normal break-words leading-snug">
                          {f.description}
                        </div>
                      )}
                      {canManage && (
                        <div className="flex items-center gap-2 pt-2 border-t border-slate-100">
                          <button
                            type="button"
                            onClick={() => openEditFactory(f)}
                            className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-1 font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 px-3 py-1.5 rounded-lg"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            Sửa
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteFactory(f)}
                            className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-1 font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 px-3 py-1.5 rounded-lg"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Xóa
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-100/90 text-slate-700 text-left border-b border-slate-200">
                      <th className="py-2.5 px-3 font-bold whitespace-nowrap">Mã Nhà máy</th>
                      <th className="py-2.5 px-3 font-bold whitespace-nowrap">Tên Nhà máy</th>
                      <th className="py-2.5 px-3 font-bold whitespace-nowrap">
                        Mô tả tuyến công nghệ
                      </th>
                      {canManage && (
                        <th className="py-2.5 px-3 font-bold text-right whitespace-nowrap sticky right-0 z-20 bg-slate-100 dark:bg-[#1E2430] border-l border-slate-200/80 shadow-[-4px_0_8px_-4px_rgba(15,23,42,0.08)]">
                          Thao tác
                        </th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredFactories.map((f) => (
                      <tr key={f.id} className="hover:bg-slate-50/80">
                        <td className="py-2.5 px-3 font-mono font-bold text-[#4F46E5] whitespace-nowrap">
                          {f.code}
                        </td>
                        <td className="py-2.5 px-3 font-semibold text-slate-900 whitespace-normal break-words leading-snug">
                          {f.name}
                        </td>
                        <td
                          className="py-2.5 px-3 text-slate-600 min-w-[200px] whitespace-normal break-words leading-snug"
                          title={f.description || '—'}
                        >
                          {f.description || '—'}
                        </td>
                        {canManage && (
                          <td className="py-2 px-3 text-right whitespace-nowrap sticky right-0 z-10 bg-white dark:bg-[#161B26] border-l border-slate-200/80 shadow-[-4px_0_8px_-4px_rgba(15,23,42,0.08)]">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => openEditFactory(f)}
                                className="inline-flex items-center gap-1 font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 px-2.5 py-1 rounded-md transition"
                              >
                                <Pencil className="w-3 h-3" />
                                Sửa
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteFactory(f)}
                                className="inline-flex items-center gap-1 font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 px-2.5 py-1 rounded-md transition"
                              >
                                <Trash2 className="w-3 h-3" />
                                Xóa
                              </button>
                            </div>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              )}
            </div>
          )}

          {/* 4.2 DANH MỤC PHÂN XƯỞNG / ĐƠN VỊ */}
          {(wsSectionFilter === 'ALL' || wsSectionFilter === 'WORKSHOPS') && (
            <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <h3 className="font-bold text-slate-900 text-xs">
                  2. Danh mục Phân xưởng / Đơn vị ({filteredWorkshops.length})
                </h3>
                <CatalogExcelBar
                  canManage={canManage}
                  exportPath="/api/catalog/workshops/export.xlsx"
                  importPath="/api/catalog/workshops/import-excel"
                  filenamePrefix="Danh_Muc_Phan_Xuong_VICO"
                  catalogLabel="Danh mục Phân xưởng"
                  onSuccess={handleExcelImported}
                />
              </div>

              {isMobile ? (
                <div className="p-3 space-y-2.5">
                  {filteredWorkshops.map((w) => {
                    const fac = factories.find((f) => f.id === w.factory_id);
                    return (
                      <div
                        key={w.id}
                        className="rounded-xl border border-slate-200 p-3.5 bg-white space-y-2 shadow-2xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono font-bold text-[#4F46E5]">
                            #{w.sequence_order} · {w.code}
                          </span>
                          <button
                            type="button"
                            disabled={!canManage}
                            onClick={() => handleToggleWorkshopReport(w)}
                            className={`vico-hit px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                              w.has_daily_report
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-slate-200 text-slate-600'
                            }`}
                          >
                            {w.has_daily_report ? 'Có báo cáo ngày' : 'Tạm tắt'}
                          </button>
                        </div>
                        <div className="font-bold text-sm text-slate-900 whitespace-normal break-words leading-snug">
                          {w.name}
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
                          <span>
                            <strong>Nhà máy:</strong> {fac?.name || '—'}
                          </span>
                          <span>·</span>
                          <span className="font-mono">
                            <strong>Biểu mẫu:</strong> {w.default_form_code || '—'}
                          </span>
                        </div>
                        {w.description && (
                          <div className="text-slate-600 whitespace-normal break-words leading-snug">
                            {w.description}
                          </div>
                        )}
                        {canManage && (
                          <div className="flex items-center gap-2 pt-2 border-t border-slate-100">
                            <button
                              type="button"
                              onClick={() => openEditWorkshop(w)}
                              className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-1 font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 px-3 py-1.5 rounded-lg"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              Sửa
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteWorkshop(w)}
                              className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-1 font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 px-3 py-1.5 rounded-lg"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Xóa
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-100/90 text-slate-700 text-left border-b border-slate-200">
                      <th className="py-2.5 px-3 font-bold whitespace-nowrap">TT</th>
                      <th className="py-2.5 px-3 font-bold whitespace-nowrap">Mã PX</th>
                      <th className="py-2.5 px-3 font-bold whitespace-nowrap">Nhà máy</th>
                      <th className="py-2.5 px-3 font-bold whitespace-nowrap">
                        Phân xưởng / Đơn vị
                      </th>
                      <th className="py-2.5 px-3 font-bold whitespace-nowrap">Báo cáo ngày</th>
                      <th className="py-2.5 px-3 font-bold whitespace-nowrap">Biểu mẫu</th>
                      <th className="py-2.5 px-3 font-bold whitespace-nowrap">
                        Ghi chú tuyến công nghệ
                      </th>
                      {canManage && (
                        <th className="py-2.5 px-3 font-bold text-right whitespace-nowrap sticky right-0 z-20 bg-slate-100 dark:bg-[#1E2430] border-l border-slate-200/80 shadow-[-4px_0_8px_-4px_rgba(15,23,42,0.08)]">
                          Thao tác
                        </th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredWorkshops.map((w) => {
                      const fac = factories.find((f) => f.id === w.factory_id);
                      return (
                        <tr key={w.id} className="hover:bg-slate-50/80">
                          <td className="py-2.5 px-3 text-slate-500 tabular-nums whitespace-nowrap">
                            {w.sequence_order}
                          </td>
                          <td className="py-2.5 px-3 font-mono font-bold text-[#4F46E5] whitespace-nowrap">
                            {w.code}
                          </td>
                          <td className="py-2.5 px-3 font-medium text-slate-700 whitespace-normal break-words leading-snug">
                            {fac?.name || '—'}
                          </td>
                          <td className="py-2.5 px-3 font-semibold text-slate-900 whitespace-normal break-words leading-snug">
                            {w.name}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <button
                              type="button"
                              disabled={!canManage}
                              onClick={() => handleToggleWorkshopReport(w)}
                              className={`vico-hit px-2.5 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap ${
                                w.has_daily_report
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : 'bg-slate-200 text-slate-600'
                              }`}
                            >
                              {w.has_daily_report ? 'Có báo cáo ngày' : 'Tạm tắt'}
                            </button>
                          </td>
                          <td className="py-2.5 px-3 font-mono whitespace-nowrap">
                            {w.default_form_code || '—'}
                          </td>
                          <td
                            className="py-2.5 px-3 text-slate-600 min-w-[180px] whitespace-normal break-words leading-snug"
                            title={w.description || '—'}
                          >
                            {w.description || '—'}
                          </td>
                          {canManage && (
                            <td className="py-2 px-3 text-right whitespace-nowrap sticky right-0 z-10 bg-white dark:bg-[#161B26] border-l border-slate-200/80 shadow-[-4px_0_8px_-4px_rgba(15,23,42,0.08)]">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => openEditWorkshop(w)}
                                  className="inline-flex items-center gap-1 font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 px-2.5 py-1 rounded-md transition"
                                >
                                  <Pencil className="w-3 h-3" />
                                  Sửa
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteWorkshop(w)}
                                  className="inline-flex items-center gap-1 font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 px-2.5 py-1 rounded-md transition"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  Xóa
                                </button>
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              )}
            </div>
          )}

          {/* 4.3 DANH MỤC CA LÀM VIỆC */}
          {(wsSectionFilter === 'ALL' || wsSectionFilter === 'SHIFTS') && (
            <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <h3 className="font-bold text-slate-900 text-xs">
                  3. Danh mục Ca làm việc ({filteredShifts.length})
                </h3>
                <CatalogExcelBar
                  canManage={canManage}
                  exportPath="/api/catalog/shifts/export.xlsx"
                  importPath="/api/catalog/shifts/import-excel"
                  filenamePrefix="Danh_Muc_Ca_Lam_Viec_VICO"
                  catalogLabel="Danh mục Ca làm việc"
                  onSuccess={handleExcelImported}
                />
              </div>

              {isMobile ? (
                <div className="p-3 space-y-2.5">
                  {filteredShifts.map((s) => {
                    const ws = workshops.find((w) => w.id === s.workshop_unit_id);
                    return (
                      <div
                        key={s.id}
                        className="rounded-xl border border-slate-200 p-3.5 bg-white space-y-2 shadow-2xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono font-bold text-[#4F46E5]">{s.code}</span>
                          {s.crosses_midnight ? (
                            <span className="px-2 py-0.5 rounded bg-indigo-100 text-indigo-800 font-semibold">
                              Qua đêm
                            </span>
                          ) : (
                            <span className="text-slate-500">Trong ngày</span>
                          )}
                        </div>
                        <div className="font-bold text-sm text-slate-900 whitespace-normal break-words leading-snug">
                          {s.name}
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
                          <span className="whitespace-normal break-words leading-snug">
                            {ws ? `${ws.code} — ${ws.name}` : 'Dùng chung'}
                          </span>
                          <span className="font-mono font-semibold text-slate-800 tabular-nums">
                            {s.start_time} → {s.end_time}
                          </span>
                        </div>
                        {canManage && (
                          <div className="flex items-center gap-2 pt-2 border-t border-slate-100">
                            <button
                              type="button"
                              onClick={() => openEditShift(s)}
                              className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-1 font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 px-3 py-1.5 rounded-lg"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              Sửa
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteShift(s)}
                              className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-1 font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 px-3 py-1.5 rounded-lg"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Xóa
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-100/90 text-slate-700 text-left border-b border-slate-200">
                      <th className="py-2.5 px-3 font-bold whitespace-nowrap">Mã Ca</th>
                      <th className="py-2.5 px-3 font-bold whitespace-nowrap">Tên Ca làm việc</th>
                      <th className="py-2.5 px-3 font-bold whitespace-nowrap">
                        Phân xưởng áp dụng
                      </th>
                      <th className="py-2.5 px-3 font-bold whitespace-nowrap">Khung giờ</th>
                      <th className="py-2.5 px-3 font-bold whitespace-nowrap">Qua đêm</th>
                      {canManage && (
                        <th className="py-2.5 px-3 font-bold text-right whitespace-nowrap sticky right-0 z-20 bg-slate-100 dark:bg-[#1E2430] border-l border-slate-200/80 shadow-[-4px_0_8px_-4px_rgba(15,23,42,0.08)]">
                          Thao tác
                        </th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredShifts.map((s) => {
                      const ws = workshops.find((w) => w.id === s.workshop_unit_id);
                      return (
                        <tr key={s.id} className="hover:bg-slate-50/80">
                          <td className="py-2.5 px-3 font-mono font-bold text-[#4F46E5] whitespace-nowrap">
                            {s.code}
                          </td>
                          <td className="py-2.5 px-3 font-semibold text-slate-900 whitespace-normal break-words leading-snug">
                            {s.name}
                          </td>
                          <td className="py-2.5 px-3 text-slate-600 whitespace-normal break-words leading-snug">
                            {ws ? `${ws.code} — ${ws.name}` : 'Dùng chung'}
                          </td>
                          <td className="py-2.5 px-3 font-mono tabular-nums whitespace-nowrap">
                            {s.start_time} → {s.end_time}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            {s.crosses_midnight ? (
                              <span className="px-2 py-0.5 rounded bg-indigo-100 text-indigo-800 font-semibold whitespace-nowrap">
                                Qua đêm
                              </span>
                            ) : (
                              <span className="text-slate-400">Trong ngày</span>
                            )}
                          </td>
                          {canManage && (
                            <td className="py-2 px-3 text-right whitespace-nowrap sticky right-0 z-10 bg-white dark:bg-[#161B26] border-l border-slate-200/80 shadow-[-4px_0_8px_-4px_rgba(15,23,42,0.08)]">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => openEditShift(s)}
                                  className="inline-flex items-center gap-1 font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 px-2.5 py-1 rounded-md transition"
                                >
                                  <Pencil className="w-3 h-3" />
                                  Sửa
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteShift(s)}
                                  className="inline-flex items-center gap-1 font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 px-2.5 py-1 rounded-md transition"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  Xóa
                                </button>
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              )}
            </div>
          )}

          {/* MODAL SỬA NHÀ MÁY */}
          {editingFac && canManage && (
            <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-3 sm:p-4">
              <div className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-md max-h-[92dvh] flex flex-col overflow-hidden">
                <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex items-start justify-between gap-2 bg-slate-50 shrink-0">
                  <h4 className="font-bold text-slate-900 text-sm min-w-0 flex-1 pt-0.5">Chỉnh sửa Nhà máy</h4>
                  <button
                    type="button"
                    onClick={() => setEditingFac(null)}
                    title="Đóng"
                    aria-label="Đóng hộp thoại"
                    className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 sm:h-8 sm:w-8 text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 rounded-lg inline-flex items-center justify-center shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <form onSubmit={handleSaveEditFactory} className="p-4 sm:p-5 space-y-3 overflow-y-auto">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Mã Nhà máy *</label>
                    <input
                      required
                      value={editFacCode}
                      onChange={(e) => setEditFacCode(e.target.value.toUpperCase())}
                      className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Tên Nhà máy *</label>
                    <input
                      required
                      value={editFacName}
                      onChange={(e) => setEditFacName(e.target.value)}
                      className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Mô tả tuyến công nghệ
                    </label>
                    <input
                      value={editFacDesc}
                      onChange={(e) => setEditFacDesc(e.target.value)}
                      className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5"
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => setEditingFac(null)}
                      className="min-h-[44px] md:min-h-0 px-4 py-1.5 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50 font-semibold"
                    >
                      Hủy
                    </button>
                    <button
                      type="submit"
                      className="min-h-[44px] md:min-h-0 px-4 py-1.5 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white font-semibold"
                    >
                      Lưu thay đổi
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}

          {/* MODAL SỬA PHÂN XƯỞNG */}
          {editingWs && canManage && (
            <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-3 sm:p-4">
              <div className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-lg max-h-[92dvh] flex flex-col overflow-hidden">
                <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex items-start justify-between gap-2 bg-slate-50 shrink-0">
                  <h4 className="font-bold text-slate-900 text-sm min-w-0 flex-1 pt-0.5">
                    Chỉnh sửa Phân xưởng / Đơn vị
                  </h4>
                  <button
                    type="button"
                    onClick={() => setEditingWs(null)}
                    title="Đóng"
                    aria-label="Đóng hộp thoại"
                    className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 sm:h-8 sm:w-8 text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 rounded-lg inline-flex items-center justify-center shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <form onSubmit={handleSaveEditWorkshop} className="p-4 sm:p-5 space-y-3 overflow-y-auto">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Nhà máy *</label>
                      <select
                        value={editWsFactoryId}
                        onChange={(e) => setEditWsFactoryId(Number(e.target.value))}
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
                      >
                        {factories.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.code} — {f.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Thứ tự TT *</label>
                      <input
                        type="number"
                        min="1"
                        value={editWsSeq}
                        onChange={(e) => setEditWsSeq(e.target.value)}
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Mã Phân xưởng *
                      </label>
                      <input
                        required
                        value={editWsCode}
                        onChange={(e) => setEditWsCode(e.target.value.toUpperCase())}
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Tên Phân xưởng *
                      </label>
                      <input
                        required
                        value={editWsName}
                        onChange={(e) => setEditWsName(e.target.value)}
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5"
                      />
                    </div>
                    <div className="md:col-span-2 flex flex-wrap items-center gap-4 pt-1">
                      <label className="flex items-center gap-2 font-medium cursor-pointer">
                        <input
                          type="checkbox"
                          checked={editWsHasRep}
                          onChange={(e) => setEditWsHasRep(e.target.checked)}
                        />
                        Có lập báo cáo chất lượng hằng ngày
                      </label>
                      {editWsHasRep && (
                        <select
                          value={editWsFormCode}
                          onChange={(e) => setEditWsFormCode(e.target.value)}
                          className="border border-slate-300 rounded-lg px-2.5 py-1 bg-white font-mono"
                        >
                          <option value="BM.KTCN.04.03">BM.KTCN.04.03 (Đánh giá lô SP)</option>
                          <option value="BM.KTCN.04.02">BM.KTCN.04.02 (Thông số nấu rót)</option>
                        </select>
                      )}
                    </div>
                    <div className="md:col-span-2">
                      <label className="block font-semibold text-slate-700 mb-1">
                        Ghi chú tuyến công nghệ
                      </label>
                      <input
                        value={editWsDesc}
                        onChange={(e) => setEditWsDesc(e.target.value)}
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5"
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => setEditingWs(null)}
                      className="min-h-[44px] md:min-h-0 px-4 py-1.5 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50 font-semibold"
                    >
                      Hủy
                    </button>
                    <button
                      type="submit"
                      className="min-h-[44px] md:min-h-0 px-4 py-1.5 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white font-semibold"
                    >
                      Lưu thay đổi
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}

          {/* MODAL SỬA CA LÀM VIỆC */}
          {editingShift && canManage && (
            <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-3 sm:p-4">
              <div className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-md max-h-[92dvh] flex flex-col overflow-hidden">
                <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex items-start justify-between gap-2 bg-slate-50 shrink-0">
                  <h4 className="font-bold text-slate-900 text-sm min-w-0 flex-1 pt-0.5">Chỉnh sửa Ca làm việc</h4>
                  <button
                    type="button"
                    onClick={() => setEditingShift(null)}
                    title="Đóng"
                    aria-label="Đóng hộp thoại"
                    className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 sm:h-8 sm:w-8 text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 rounded-lg inline-flex items-center justify-center shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <form onSubmit={handleSaveEditShift} className="p-4 sm:p-5 space-y-3 overflow-y-auto">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Mã Ca *</label>
                    <input
                      required
                      value={editShiftCode}
                      onChange={(e) => setEditShiftCode(e.target.value.toUpperCase())}
                      className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Tên Ca làm việc *
                    </label>
                    <input
                      required
                      value={editShiftName}
                      onChange={(e) => setEditShiftName(e.target.value)}
                      className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Phân xưởng áp dụng
                    </label>
                    <select
                      value={editShiftWsId}
                      onChange={(e) => setEditShiftWsId(Number(e.target.value))}
                      className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
                    >
                      <option value={0}>Dùng chung toàn công ty</option>
                      {workshops.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.code} — {w.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Giờ bắt đầu *
                      </label>
                      <input
                        required
                        value={editShiftStart}
                        onChange={(e) => setEditShiftStart(e.target.value)}
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Giờ kết thúc *
                      </label>
                      <input
                        required
                        value={editShiftEnd}
                        onChange={(e) => setEditShiftEnd(e.target.value)}
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 font-mono"
                      />
                    </div>
                  </div>
                  <label className="flex items-center gap-2 font-medium text-slate-700 cursor-pointer pt-1">
                    <input
                      type="checkbox"
                      checked={editShiftCross}
                      onChange={(e) => setEditShiftCross(e.target.checked)}
                    />
                    Ca qua đêm (vắt qua 00:00)
                  </label>
                  <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => setEditingShift(null)}
                      className="min-h-[44px] md:min-h-0 px-4 py-1.5 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50 font-semibold"
                    >
                      Hủy
                    </button>
                    <button
                      type="submit"
                      className="min-h-[44px] md:min-h-0 px-4 py-1.5 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white font-semibold"
                    >
                      Lưu thay đổi
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ==================================================================== */}
      {/* TAB 5: LOẠI LỖI DÙNG CHUNG                                           */}
      {/* ==================================================================== */}
      {subTab === 'defects' && (
        <div className="space-y-4 text-xs">
          {/* DẢI 5 THẺ DASHBOARD LOẠI LỖI */}
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3">
            <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
              <div className="text-[11px] font-bold text-slate-600 flex items-center gap-1">
                <AlertTriangle className="w-3.5 h-3.5 text-[#4F46E5]" /> Tổng Loại lỗi chuẩn
              </div>
              <div className="text-2xl font-extrabold text-slate-900 mt-1 tabular-nums">
                {defectTypes.length}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                Dùng chung cho cả Xử lý &amp; Hỏng
              </div>
            </div>

            <div className="bg-blue-50/70 rounded-xl border border-blue-200 p-4 shadow-xs">
              <div className="text-[11px] font-bold text-blue-900 flex items-center gap-1">
                <Layers className="w-3.5 h-3.5" /> Nhóm phân loại lỗi
              </div>
              <div className="text-2xl font-extrabold text-blue-700 mt-1 tabular-nums">
                {defectCategoryOptions.length}
              </div>
              <div className="text-[11px] text-blue-800/80 mt-0.5">
                Rỗ, nứt, biến dạng, khuyết tật đúc...
              </div>
            </div>

            <div className="bg-emerald-50/70 rounded-xl border border-emerald-200 p-4 shadow-xs">
              <div className="text-[11px] font-bold text-emerald-800 flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" /> Loại lỗi đơn
              </div>
              <div className="text-2xl font-extrabold text-emerald-700 mt-1 tabular-nums">
                {defectTypes.filter((d) => !d.is_compound).length}
              </div>
              <div className="text-[11px] text-emerald-800/80 mt-0.5">
                Hiện tượng khuyết tật độc lập
              </div>
            </div>

            <div className="bg-amber-50/70 rounded-xl border border-amber-200 p-4 shadow-xs">
              <div className="text-[11px] font-bold text-amber-900 flex items-center gap-1">
                <Layers className="w-3.5 h-3.5" /> Tiêu chí gộp
              </div>
              <div className="text-2xl font-extrabold text-amber-700 mt-1 tabular-nums">
                {defectTypes.filter((d) => d.is_compound).length}
              </div>
              <div className="text-[11px] text-amber-900/80 mt-0.5">
                Gộp nhiều hiện tượng trên biểu mẫu
              </div>
            </div>

            <div className="bg-indigo-50/70 rounded-xl border border-indigo-200 p-4 shadow-xs col-span-2 lg:col-span-1">
              <div className="text-[11px] font-bold text-indigo-900 flex items-center gap-1">
                <Link2 className="w-3.5 h-3.5" /> Đã ghép Alias Excel
              </div>
              <div className="text-2xl font-extrabold text-indigo-700 mt-1 tabular-nums">
                {defectTypes.filter((d) => (d.legacy_names?.length || 0) > 0).length}
              </div>
              <div className="text-[11px] text-indigo-800/80 mt-0.5">
                Tự khớp tên lỗi cũ khi nạp lịch sử
              </div>
            </div>
          </div>

          {/* BIỂU MẪU COLLAPSIBLE THÊM LOẠI LỖI */}
          {canManage && showCreateDefForm && (
            <form
              onSubmit={handleCreateDefectType}
              className="bg-white rounded-xl border-2 border-[#4F46E5] shadow-md p-5 space-y-3.5"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-sm text-slate-900 flex items-center gap-1.5">
                  <Plus className="w-4 h-4 text-[#4F46E5]" />
                  Thêm Loại lỗi chuẩn (Dùng chung cho cả Xử lý &amp; Hỏng trên BM.KTCN.04.03)
                </h3>
                <button
                  type="button"
                  onClick={() => setShowCreateDefForm(false)}
                  className="text-slate-400 hover:text-slate-700 p-1"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-5 gap-3 items-end">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Mã Loại lỗi *</label>
                  <input
                    required
                    value={newDefCode}
                    onChange={(e) => setNewDefCode(e.target.value.toUpperCase())}
                    placeholder="VD: RO_KHI_2"
                    className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 font-mono"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">
                    Tên Loại lỗi chuẩn *
                  </label>
                  <input
                    required
                    value={newDefName}
                    onChange={(e) => setNewDefName(e.target.value)}
                    placeholder="Tên loại lỗi chuẩn..."
                    className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Nhóm phân loại</label>
                  <input
                    value={newDefCategory}
                    onChange={(e) => setNewDefCategory(e.target.value)}
                    placeholder="VD: Khuyết tật rỗ"
                    className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Tên gọi cũ Excel
                  </label>
                  <input
                    value={newDefAliases}
                    onChange={(e) => setNewDefAliases(e.target.value)}
                    placeholder="Cách nhau dấu phẩy"
                    className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <label className="flex items-center gap-2 font-medium text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newDefCompound}
                    onChange={(e) => setNewDefCompound(e.target.checked)}
                  />
                  Tiêu chí gộp nhiều hiện tượng
                </label>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowCreateDefForm(false)}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 font-semibold hover:bg-slate-50"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    className="bg-[#4F46E5] hover:bg-[#4338CA] text-white font-semibold px-4 py-1.5 rounded-lg"
                  >
                    Lưu loại lỗi
                  </button>
                </div>
              </div>
            </form>
          )}

          {/* BỘ LỌC + TOOLBAR + BẢNG LOẠI LỖI */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex flex-wrap items-end justify-between gap-3">
              <div className="flex flex-wrap items-end gap-2.5">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Nhóm phân loại
                  </label>
                  <select
                    value={defCatFilter}
                    onChange={(e) => setDefCatFilter(e.target.value)}
                    className="border border-slate-300 rounded-lg px-2.5 py-1.5 font-medium bg-white text-slate-900"
                  >
                    <option value="">Tất cả nhóm lỗi</option>
                    {defectCategoryOptions.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Kiểu tiêu chí
                  </label>
                  <select
                    value={defCompoundFilter}
                    onChange={(e) =>
                      setDefCompoundFilter(e.target.value as 'ALL' | 'SINGLE' | 'COMPOUND')
                    }
                    className="border border-slate-300 rounded-lg px-2.5 py-1.5 font-medium bg-white text-slate-900"
                  >
                    <option value="ALL">Tất cả</option>
                    <option value="SINGLE">Lỗi đơn</option>
                    <option value="COMPOUND">Tiêu chí gộp</option>
                  </select>
                </div>

                <div className="w-full sm:w-auto">
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Tìm kiếm nhanh
                  </label>
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-[15px] md:top-2" />
                    <input
                      value={defSearch}
                      onChange={(e) => setDefSearch(e.target.value)}
                      placeholder="Mã lỗi, tên lỗi, Alias..."
                      className="border border-slate-300 rounded-lg pl-8 pr-2.5 py-2 md:py-1.5 bg-white w-full sm:w-56"
                    />
                  </div>
                </div>

                {(Boolean(defCatFilter) ||
                  defCompoundFilter !== 'ALL' ||
                  Boolean(defSearch.trim())) && (
                  <button
                    type="button"
                    onClick={() => {
                      setDefCatFilter('');
                      setDefCompoundFilter('ALL');
                      setDefSearch('');
                    }}
                    className="min-h-[44px] md:min-h-0 font-semibold text-[#4F46E5] hover:underline py-1.5 px-1"
                  >
                    Xóa lọc
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={refreshing}
                  onClick={() => loadAll().catch(console.error)}
                  className="min-h-[44px] md:min-h-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-700"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                  Làm mới
                </button>

                <CatalogExcelBar
                  canManage={canManage}
                  exportPath="/api/catalog/defect-types/export.xlsx"
                  importPath="/api/catalog/defect-types/import-excel"
                  filenamePrefix="Danh_Muc_Loai_Loi_VICO"
                  catalogLabel="Danh mục Loại lỗi"
                  onSuccess={handleExcelImported}
                />

                {canManage && (
                  <button
                    type="button"
                    onClick={() => setShowCreateDefForm((prev) => !prev)}
                    className="bg-[#4F46E5] hover:bg-[#4338CA] text-white font-semibold px-3.5 py-1.5 rounded-lg inline-flex items-center gap-1.5 shadow-2xs transition"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Thêm loại lỗi
                  </button>
                )}
              </div>
            </div>

            {isMobile ? (
              <div className="p-3 space-y-2.5">
                {filteredDefectTypes.length === 0 ? (
                  <div className="py-10 text-center text-slate-400">
                    Không có loại lỗi nào khớp bộ lọc.
                  </div>
                ) : (
                  filteredDefectTypes.map((d) => {
                    const legacyStr = d.legacy_names?.join(', ') || '—';
                    return (
                      <div
                        key={d.id}
                        className="rounded-xl border border-slate-200 p-3.5 bg-white space-y-2 shadow-2xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono font-bold text-[#4F46E5]">{d.code}</span>
                          {d.is_compound ? (
                            <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-semibold">
                              Tiêu chí gộp
                            </span>
                          ) : (
                            <span className="text-slate-500">Đơn</span>
                          )}
                        </div>
                        <div className="font-bold text-sm text-slate-900 whitespace-normal break-words leading-snug">
                          {d.name}
                        </div>
                        <div className="text-[11px] text-slate-600 whitespace-normal break-words leading-snug">
                          <strong>Nhóm:</strong> {d.category || '—'}
                        </div>
                        <div className="text-[11px] text-slate-600 whitespace-normal break-words leading-snug bg-slate-50 border border-slate-200 rounded-lg p-2">
                          <strong>Tên cũ Excel:</strong> {legacyStr}
                        </div>
                        {canManage && (
                          <div className="flex items-center gap-2 pt-2 border-t border-slate-100">
                            <button
                              type="button"
                              onClick={() => openEditDefectType(d)}
                              className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-1 font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 px-3 py-1.5 rounded-lg"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              Sửa
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteDefectType(d)}
                              className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-1 font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 px-3 py-1.5 rounded-lg"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Xóa
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-100/90 text-slate-700 text-left border-b border-slate-200">
                    <th className="py-2.5 px-3 font-bold whitespace-nowrap">Mã Loại lỗi</th>
                    <th className="py-2.5 px-3 font-bold whitespace-nowrap">Tên Loại lỗi chuẩn</th>
                    <th className="py-2.5 px-3 font-bold whitespace-nowrap">Nhóm phân loại</th>
                    <th className="py-2.5 px-3 font-bold whitespace-nowrap">Tiêu chí gộp</th>
                    <th className="py-2.5 px-3 font-bold whitespace-nowrap">Tên gọi cũ Excel</th>
                    {canManage && (
                      <th className="py-2.5 px-3 font-bold text-right whitespace-nowrap sticky right-0 z-20 bg-slate-100 dark:bg-[#1E2430] border-l border-slate-200/80 shadow-[-4px_0_8px_-4px_rgba(15,23,42,0.08)]">
                        Thao tác
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredDefectTypes.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-slate-400">
                        Không có loại lỗi nào khớp bộ lọc.
                      </td>
                    </tr>
                  ) : (
                    filteredDefectTypes.map((d) => {
                      const legacyStr = d.legacy_names?.join(', ') || '—';
                      return (
                        <tr key={d.id} className="hover:bg-slate-50/80">
                          <td className="py-2.5 px-3 font-mono font-bold text-[#4F46E5] whitespace-nowrap">
                            {d.code}
                          </td>
                          <td
                            className="py-2.5 px-3 font-semibold text-slate-900 min-w-[180px] whitespace-normal break-words leading-snug"
                            title={d.name}
                          >
                            {d.name}
                          </td>
                          <td className="py-2.5 px-3 text-slate-600 whitespace-normal break-words leading-snug">
                            {d.category || '—'}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            {d.is_compound ? (
                              <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-semibold whitespace-nowrap">
                                Tiêu chí gộp
                              </span>
                            ) : (
                              <span className="text-slate-400">Đơn</span>
                            )}
                          </td>
                          <td
                            className="py-2.5 px-3 text-slate-600 min-w-[180px] whitespace-normal break-words leading-snug"
                            title={legacyStr}
                          >
                            {legacyStr}
                          </td>
                          {canManage && (
                            <td className="py-2 px-3 text-right whitespace-nowrap sticky right-0 z-10 bg-white dark:bg-[#161B26] border-l border-slate-200/80 shadow-[-4px_0_8px_-4px_rgba(15,23,42,0.08)]">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => openEditDefectType(d)}
                                  className="inline-flex items-center gap-1 font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 px-2.5 py-1 rounded-md transition"
                                >
                                  <Pencil className="w-3 h-3" />
                                  Sửa
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteDefectType(d)}
                                  className="inline-flex items-center gap-1 font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 px-2.5 py-1 rounded-md transition"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  Xóa
                                </button>
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            )}
          </div>

          {editingDef && canManage && (
            <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-3 sm:p-4">
              <div className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-lg max-h-[92dvh] flex flex-col overflow-hidden">
                <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex items-start justify-between gap-2 bg-slate-50 shrink-0">
                  <h4 className="font-bold text-slate-900 text-sm min-w-0 flex-1 pt-0.5">Chỉnh sửa Loại lỗi chuẩn</h4>
                  <button
                    type="button"
                    onClick={() => setEditingDef(null)}
                    title="Đóng"
                    aria-label="Đóng hộp thoại"
                    className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 sm:h-8 sm:w-8 text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 rounded-lg inline-flex items-center justify-center shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <form onSubmit={handleSaveEditDefectType} className="p-4 sm:p-5 space-y-3 overflow-y-auto">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Mã Loại lỗi *
                      </label>
                      <input
                        required
                        value={editDefCode}
                        onChange={(e) => setEditDefCode(e.target.value.toUpperCase())}
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Nhóm phân loại
                      </label>
                      <input
                        value={editDefCategory}
                        onChange={(e) => setEditDefCategory(e.target.value)}
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5"
                      />
                    </div>
                    <div className="md:col-span-2">
                      <label className="block font-semibold text-slate-700 mb-1">
                        Tên Loại lỗi chuẩn *
                      </label>
                      <input
                        required
                        value={editDefName}
                        onChange={(e) => setEditDefName(e.target.value)}
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5"
                      />
                    </div>
                    <div className="md:col-span-2">
                      <label className="block font-semibold text-slate-700 mb-1">
                        Tên gọi cũ Excel (cách dấu phẩy)
                      </label>
                      <input
                        value={editDefAliases}
                        onChange={(e) => setEditDefAliases(e.target.value)}
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5"
                      />
                    </div>
                    <div className="md:col-span-2">
                      <label className="block font-semibold text-slate-700 mb-1">Mô tả</label>
                      <input
                        value={editDefDesc}
                        onChange={(e) => setEditDefDesc(e.target.value)}
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5"
                      />
                    </div>
                  </div>
                  <label className="flex items-center gap-2 font-medium text-slate-700 cursor-pointer pt-1">
                    <input
                      type="checkbox"
                      checked={editDefCompound}
                      onChange={(e) => setEditDefCompound(e.target.checked)}
                    />
                    Tiêu chí gộp nhiều hiện tượng
                  </label>
                  <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => setEditingDef(null)}
                      className="min-h-[44px] md:min-h-0 px-4 py-1.5 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50 font-semibold"
                    >
                      Hủy
                    </button>
                    <button
                      type="submit"
                      className="min-h-[44px] md:min-h-0 px-4 py-1.5 rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] text-white font-semibold"
                    >
                      Lưu thay đổi
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ==================================================================== */}
      {/* TAB VẬT LIỆU & MÁC THÉP / GANG (NỘI BỘ VICO + KEY TO STEEL 40.852)   */}
      {/* ==================================================================== */}
      {subTab === 'materials' && (
        <MaterialCatalogPanel
          canManage={canManage}
          externalSearchGrade={externalMaterialGrade}
          onClearExternalSearchGrade={() => setExternalMaterialGrade(null)}
          onJumpToProductsByGrade={(grade) => {
            if (steelGradeOptions.includes(grade)) {
              setFilterSteelGrade(grade);
              setSearchQuery('');
            } else {
              setFilterSteelGrade('');
              setSearchQuery(grade);
            }
            setFilterStatus('ALL');
            setDossierProductId(null);
            setSubTab('products');
          }}
          onNotify={(msg) => notifySuccess(msg)}
          onMetaChanged={(m) => setMaterialMeta(m)}
        />
      )}

      {/* ==================================================================== */}
      {/* TAB 6: NẠP EXCEL LỊCH SỬ & GHÉP ALIAS                                */}
      {/* ==================================================================== */}
      {subTab === 'excel_import' && (
        <ExcelHistoricalImporterPanel
          workshops={workshops}
          products={approvedProducts}
          defectTypes={defectTypes}
          canManage={canManage}
          onCommitted={() => loadAll().catch(console.error)}
        />
      )}

      <datalist id="vico-internal-steel-grades">
        {Array.from(
          new Set([...(materialMeta?.internal_grade_names ?? []), ...steelGradeOptions]),
        ).map((grade) => (
          <option key={grade} value={grade} />
        ))}
      </datalist>

      <ConfirmReasonModal
        open={pendingConfirm !== null}
        variant={
          pendingConfirm?.kind === 'toggle_prod_status' &&
          !pendingConfirm.product.is_active_production
            ? 'primary'
            : pendingConfirm?.kind === 'toggle_prod_status'
              ? 'warning'
              : 'destructive'
        }
        showReasonInput={true}
        reasonRequired={false}
        loading={confirmBusy}
        title={
          pendingConfirm?.kind === 'toggle_prod_status'
            ? pendingConfirm.product.is_active_production
              ? 'Xác nhận Tạm ngưng sản xuất'
              : 'Xác nhận Chuyển sang Đang sản xuất'
            : pendingConfirm?.kind === 'delete_product'
              ? 'Xác nhận xóa Sản phẩm'
              : pendingConfirm?.kind === 'delete_customer'
                ? 'Xác nhận xóa Khách hàng'
                : pendingConfirm?.kind === 'delete_family'
                  ? 'Xác nhận xóa Họ sản phẩm'
                  : pendingConfirm?.kind === 'delete_group'
                    ? 'Xác nhận xóa Nhóm SP chuẩn'
                    : pendingConfirm?.kind === 'delete_factory'
                      ? 'Xác nhận xóa Nhà máy'
                      : pendingConfirm?.kind === 'delete_workshop'
                        ? 'Xác nhận xóa Phân xưởng'
                        : pendingConfirm?.kind === 'delete_shift'
                          ? 'Xác nhận xóa Ca làm việc'
                          : 'Xác nhận xóa Loại lỗi'
        }
        description={
          pendingConfirm?.kind === 'toggle_prod_status'
            ? pendingConfirm.product.is_active_production
              ? `Sản phẩm "${pendingConfirm.product.code} — ${pendingConfirm.product.name}" sẽ được chuyển sang trạng thái Tạm ngưng (ẩn khỏi biểu mẫu nhập ca hàng ngày nhưng vẫn giữ Hồ sơ Kỹ thuật).`
              : `Khôi phục sản phẩm "${pendingConfirm.product.code} — ${pendingConfirm.product.name}" về trạng thái Đang sản xuất?`
            : pendingConfirm?.kind === 'delete_product'
              ? `Xác nhận xóa Sản phẩm "${pendingConfirm.product.code} — ${pendingConfirm.product.name}"?`
              : pendingConfirm?.kind === 'delete_customer'
                ? `Xác nhận xóa Khách hàng "${pendingConfirm.customer.code} — ${pendingConfirm.customer.name}"?`
                : pendingConfirm?.kind === 'delete_family'
                  ? `Xác nhận xóa Họ sản phẩm "${pendingConfirm.family.name}" (${pendingConfirm.family.code})?`
                  : pendingConfirm?.kind === 'delete_group'
                    ? `Xác nhận xóa Nhóm SP "${pendingConfirm.group.code} — ${pendingConfirm.group.name}"?`
                    : pendingConfirm?.kind === 'delete_factory'
                      ? `Xác nhận xóa Nhà máy "${pendingConfirm.factory.code} — ${pendingConfirm.factory.name}"?`
                      : pendingConfirm?.kind === 'delete_workshop'
                        ? `Xác nhận xóa Phân xưởng "${pendingConfirm.workshop.code} — ${pendingConfirm.workshop.name}"?`
                        : pendingConfirm?.kind === 'delete_shift'
                          ? `Xác nhận xóa Ca làm việc "${pendingConfirm.shift.code} — ${pendingConfirm.shift.name}"?`
                          : pendingConfirm?.kind === 'delete_defect'
                            ? `Xác nhận xóa Loại lỗi "${pendingConfirm.defect.code} — ${pendingConfirm.defect.name}"?`
                            : undefined
        }
        reasonLabel="Ghi chú / Lý do (tùy chọn)"
        confirmLabel={
          pendingConfirm?.kind === 'toggle_prod_status'
            ? pendingConfirm.product.is_active_production
              ? 'Tạm ngưng SX'
              : 'Chuyển Đang SX'
            : 'Xác nhận xóa'
        }
        onCancel={() => {
          if (!confirmBusy) setPendingConfirm(null);
        }}
        onConfirm={executePendingConfirm}
      />
    </div>
  );
};
