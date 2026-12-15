import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  ExternalLink,
  FolderSync,
  HardDrive,
  KeyRound,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { ErrorHelpLink } from './guide/ErrorHelpLink';
import { apiFetch } from '../api';
import { ConfirmReasonModal } from './ui/ConfirmReasonModal';
import { useToast } from './ui/ToastProvider';
import { copyTextToClipboard } from '../utils/clipboard';
import {
  AiProviderConfigData,
  EdgeDeviceConfigData,
  EdgeHealthTestResult,
  EdgePumpCatalogItem,
  ThingsBoardTestResult,
} from '../types';

export interface DriveAdminStatus {
  drive_backend: string;
  root_folder_id: string | null;
  token_file_name: string;
  token_file_exists: boolean;
  token_updated_at: string | null;
  client_credentials_exists: boolean;
  client_type: string | null;
  oauth_ready: boolean;
  oauth_redirect_uri: string;
  checked_live: boolean;
  connected: boolean | null;
  connected_email: string | null;
  root_folder_name: string | null;
  status_message: string;
}

interface AiTestProviderResult {
  configured: boolean;
  ok: boolean;
  message: string;
}

interface AiTestAllResult {
  gemini: AiTestProviderResult;
  openai: AiTestProviderResult;
}

interface Props {
  onConfigChanged?: () => void;
  onDriveConnectedChange?: (connected: boolean | null) => void;
}

const OCR_MODEL_SUGGESTIONS = [
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-2.0-flash',
  'gemini-2.5-pro',
];

const EMBED_MODEL_SUGGESTIONS = [
  'gemini-embedding-001',
  'text-embedding-3-small',
  'text-embedding-3-large',
];

export const SystemIntegrationsPanel: React.FC<Props> = ({
  onConfigChanged,
  onDriveConnectedChange,
}) => {
  const { toast } = useToast();
  const [copiedEdgeKey, setCopiedEdgeKey] = useState(false);
  const [pendingDeletePumpIdx, setPendingDeletePumpIdx] = useState<number | null>(null);

  // --- GOOGLE DRIVE TOKEN STATE ---
  const [driveStatus, setDriveStatus] = useState<DriveAdminStatus | null>(null);
  const [checkingDrive, setCheckingDrive] = useState(false);
  const [startingOauth, setStartingOauth] = useState(false);
  const [fallbackAuthUrl, setFallbackAuthUrl] = useState<string | null>(null);
  const [driveFeedback, setDriveFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  const [rawTokenJson, setRawTokenJson] = useState('');
  const [verifyBeforeSave, setVerifyBeforeSave] = useState(true);
  const [savingTokenJson, setSavingTokenJson] = useState(false);
  const jsonFileInputRef = useRef<HTMLInputElement | null>(null);

  // --- AI CONFIG STATE ---
  const [aiConfig, setAiConfig] = useState<AiProviderConfigData | null>(null);
  const [cfgGeminiKey, setCfgGeminiKey] = useState('');
  const [cfgOpenaiKey, setCfgOpenaiKey] = useState('');
  const [cfgOcrModel, setCfgOcrModel] = useState('gemini-2.5-flash');
  const [cfgEmbedModel, setCfgEmbedModel] = useState('gemini-embedding-001');
  const [cfgWarnUsd, setCfgWarnUsd] = useState('100');
  const [cfgFlashUsd, setCfgFlashUsd] = useState('250');
  const [cfgBudgetCap, setCfgBudgetCap] = useState('300');
  const [savingAi, setSavingAi] = useState(false);
  const [testingAi, setTestingAi] = useState(false);
  const [aiTestResult, setAiTestResult] = useState<AiTestAllResult | null>(null);
  const [aiFeedback, setAiFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  // --- MINIPC EDGE LFC VACUUM STATE ---
  const [edgeConfig, setEdgeConfig] = useState<EdgeDeviceConfigData | null>(null);
  const [edgeDeviceId, setEdgeDeviceId] = useState('MINIPC-DUC1');
  const [edgeLabel, setEdgeLabel] = useState('MiniPC Đo Chân Không Đúc 1');
  const [edgeBaseUrl, setEdgeBaseUrl] = useState('');
  const [edgeApiKey, setEdgeApiKey] = useState('');
  const [edgeTimeoutSec, setEdgeTimeoutSec] = useState('2.5');
  const [edgeIsActive, setEdgeIsActive] = useState(true);
  const [edgePumps, setEdgePumps] = useState<EdgePumpCatalogItem[]>([
    { code: 1, label: 'Bơm 1 (Bơm cũ)' },
    { code: 2, label: 'Bơm 2 (Bơm mới)' },
  ]);
  const [edgeBatchCount, setEdgeBatchCount] = useState<number>(0);
  const [savingEdge, setSavingEdge] = useState(false);
  const [testingEdge, setTestingEdge] = useState(false);
  const [edgeTestRes, setEdgeTestRes] = useState<EdgeHealthTestResult | null>(null);
  const [edgeFeedback, setEdgeFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  // --- THINGSBOARD IOT STATE (DUC01_VACUUM_PUMP) ---
  const [tbEnabled, setTbEnabled] = useState(false);
  const [tbBaseUrl, setTbBaseUrl] = useState('');
  const [tbDeviceId, setTbDeviceId] = useState('79c167e0-f089-11f1-932e-8de2b05d79fd');
  const [tbDeviceName, setTbDeviceName] = useState('DUC01_VACUUM_PUMP');
  const [tbUsername, setTbUsername] = useState('');
  const [tbPassword, setTbPassword] = useState('');
  const [tbAccessToken, setTbAccessToken] = useState('');
  const [tbPressureUnit, setTbPressureUnit] = useState('auto');
  const [savingTb, setSavingTb] = useState(false);
  const [testingTb, setTestingTb] = useState(false);
  const [tbTestRes, setTbTestRes] = useState<ThingsBoardTestResult | null>(null);
  const [tbFeedback, setTbFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  const fetchDriveStatus = async (checkLive: boolean) => {
    setCheckingDrive(true);
    try {
      const res = await apiFetch<DriveAdminStatus>(
        `/api/drive/admin/status?check_live=${checkLive ? 'true' : 'false'}`,
      );
      setDriveStatus(res);
      onDriveConnectedChange?.(res.connected);
    } catch (err) {
      setDriveFeedback({ type: 'err', text: (err as Error).message });
    } finally {
      setCheckingDrive(false);
    }
  };

  const fetchAiConfig = async () => {
    try {
      const cfg = await apiFetch<AiProviderConfigData>('/api/kb/ai-config');
      setAiConfig(cfg);
      setCfgOcrModel(cfg.ocr_model);
      setCfgEmbedModel(cfg.embedding_model);
      setCfgWarnUsd(String(cfg.warn_threshold_usd));
      setCfgFlashUsd(String(cfg.flash_only_threshold_usd));
      setCfgBudgetCap(String(cfg.monthly_budget_limit_usd));
    } catch (err) {
      setAiFeedback({ type: 'err', text: (err as Error).message });
    }
  };

  const fetchEdgeConfig = async () => {
    try {
      const [cfg, batches] = await Promise.all([
        apiFetch<EdgeDeviceConfigData>('/api/vacuum/edge-config'),
        apiFetch<unknown[]>('/api/vacuum/batches?limit=500').catch(() => []),
      ]);
      setEdgeConfig(cfg);
      setEdgeDeviceId(cfg.device_id);
      setEdgeLabel(cfg.label);
      setEdgeBaseUrl(cfg.base_url);
      setEdgeTimeoutSec(String(cfg.timeout_sec));
      setEdgeIsActive(cfg.is_active);
      if (cfg.pumps.length > 0) setEdgePumps(cfg.pumps);
      setEdgeBatchCount(batches.length);
      setTbEnabled(Boolean(cfg.tb_enabled));
      setTbBaseUrl(cfg.tb_base_url || '');
      setTbDeviceId(cfg.tb_device_id || '79c167e0-f089-11f1-932e-8de2b05d79fd');
      setTbDeviceName(cfg.tb_device_name || 'DUC01_VACUUM_PUMP');
      setTbUsername(cfg.tb_username || '');
      setTbPressureUnit(cfg.tb_pressure_unit || 'auto');
    } catch (err) {
      setEdgeFeedback({ type: 'err', text: (err as Error).message });
    }
  };

  useEffect(() => {
    fetchDriveStatus(true).catch(console.error);
    fetchAiConfig().catch(console.error);
    fetchEdgeConfig().catch(console.error);
  }, []);

  // Lắng nghe kết quả trả về từ cửa sổ popup OAuth Google
  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      const payload = ev.data as
        | { type?: string; ok?: boolean; message?: string }
        | undefined;
      if (!payload || payload.type !== 'VICO_DRIVE_OAUTH_DONE') return;
      setFallbackAuthUrl(null);
      setDriveFeedback({
        type: payload.ok ? 'ok' : 'err',
        text:
          payload.message ||
          (payload.ok
            ? 'Đã cập nhật Token Google Drive.'
            : 'Xác thực Google Drive không thành công.'),
      });
      if (payload.ok) {
        fetchDriveStatus(true).catch(console.error);
        onConfigChanged?.();
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const handleStartOauthPopup = async () => {
    setStartingOauth(true);
    setDriveFeedback(null);
    setFallbackAuthUrl(null);
    try {
      const res = await apiFetch<{
        auth_url: string;
        redirect_uri: string;
        client_type: string | null;
      }>('/api/drive/admin/oauth/start', { method: 'POST' });

      const popup = window.open(
        res.auth_url,
        'vico_drive_oauth',
        'width=560,height=700,menubar=no,toolbar=no,status=no',
      );
      if (!popup || popup.closed || typeof popup.closed === 'undefined') {
        setFallbackAuthUrl(res.auth_url);
        setDriveFeedback({
          type: 'err',
          text: 'Trình duyệt đã chặn cửa sổ bật lên (Popup). Bấm liên kết bên dưới để mở trang đăng nhập Google.',
        });
      }
    } catch (err) {
      setDriveFeedback({ type: 'err', text: (err as Error).message });
    } finally {
      setStartingOauth(false);
    }
  };

  const handlePickJsonFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setRawTokenJson(typeof reader.result === 'string' ? reader.result : '');
      setDriveFeedback(null);
    };
    reader.readAsText(file, 'utf-8');
    e.target.value = '';
  };

  const handleSaveTokenJson = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingTokenJson(true);
    setDriveFeedback(null);
    try {
      const res = await apiFetch<{
        connected: boolean | null;
        message: string;
      }>('/api/drive/admin/token-json', {
        method: 'POST',
        body: JSON.stringify({
          raw_json: rawTokenJson,
          verify_before_save: verifyBeforeSave,
        }),
      });
      setRawTokenJson('');
      setDriveFeedback({ type: 'ok', text: res.message });
      await fetchDriveStatus(true);
      onConfigChanged?.();
    } catch (err) {
      setDriveFeedback({ type: 'err', text: (err as Error).message });
    } finally {
      setSavingTokenJson(false);
    }
  };

  const handleSaveAiConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingAi(true);
    setAiFeedback(null);
    try {
      const payload: Record<string, unknown> = {
        ocr_model: cfgOcrModel.trim(),
        embedding_model: cfgEmbedModel.trim(),
        warn_threshold_usd: Number(cfgWarnUsd) || 100,
        flash_only_threshold_usd: Number(cfgFlashUsd) || 250,
        monthly_budget_limit_usd: Number(cfgBudgetCap) || 300,
      };
      if (cfgGeminiKey.trim()) payload.gemini_api_key = cfgGeminiKey.trim();
      if (cfgOpenaiKey.trim()) payload.openai_api_key = cfgOpenaiKey.trim();

      const updated = await apiFetch<AiProviderConfigData>('/api/kb/ai-config', {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      setAiConfig(updated);
      setCfgGeminiKey('');
      setCfgOpenaiKey('');
      setAiTestResult(null);
      setAiFeedback({
        type: 'ok',
        text: 'Đã lưu cấu hình Model AI & Hạn mức ngân sách.',
      });
      onConfigChanged?.();
    } catch (err) {
      setAiFeedback({ type: 'err', text: (err as Error).message });
    } finally {
      setSavingAi(false);
    }
  };

  const handleTestAiKeys = async () => {
    setTestingAi(true);
    setAiFeedback(null);
    try {
      const res = await apiFetch<AiTestAllResult>('/api/kb/ai-config/test', {
        method: 'POST',
      });
      setAiTestResult(res);
    } catch (err) {
      setAiFeedback({ type: 'err', text: (err as Error).message });
    } finally {
      setTestingAi(false);
    }
  };

  const handleGenerateEdgeKey = () => {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    const key = 'vico_edge_' + Array.from(bytes, (b) => chars[b % chars.length]).join('');
    setEdgeApiKey(key);
    setEdgeFeedback({
      type: 'ok',
      text: 'Đã sinh mã X-Edge-Api-Key mới (bấm Lưu cấu hình và dán mã này vào MiniPC Edge).',
    });
  };

  const handleSaveEdgeConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingEdge(true);
    setEdgeFeedback(null);
    try {
      const cleanPumps = edgePumps
        .filter((p) => Number.isFinite(p.code) && p.code > 0 && p.label.trim())
        .map((p) => ({ code: Number(p.code), label: p.label.trim() }));
      const payload: Record<string, unknown> = {
        device_id: edgeDeviceId.trim() || 'MINIPC-DUC1',
        label: edgeLabel.trim() || 'MiniPC Đo Chân Không Đúc 1',
        base_url: edgeBaseUrl.trim(),
        timeout_sec: Number(edgeTimeoutSec) || 2.5,
        is_active: edgeIsActive,
        pumps: cleanPumps,
      };
      if (edgeApiKey.trim()) payload.api_key = edgeApiKey.trim();
      const updated = await apiFetch<EdgeDeviceConfigData>('/api/vacuum/edge-config', {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      setEdgeConfig(updated);
      setEdgeApiKey('');
      setEdgeFeedback({
        type: 'ok',
        text: 'Đã lưu cấu hình kết nối MiniPC Edge (D200–D203 & X-Edge-Api-Key).',
      });
      onConfigChanged?.();
    } catch (err) {
      setEdgeFeedback({ type: 'err', text: (err as Error).message });
    } finally {
      setSavingEdge(false);
    }
  };

  const handleTestEdgeConnection = async () => {
    setTestingEdge(true);
    setEdgeFeedback(null);
    try {
      const res = await apiFetch<EdgeHealthTestResult>('/api/vacuum/edge-config/test', {
        method: 'POST',
        body: JSON.stringify({ base_url: edgeBaseUrl.trim() || null }),
      });
      setEdgeTestRes(res);
      await fetchEdgeConfig();
    } catch (err) {
      setEdgeFeedback({ type: 'err', text: (err as Error).message });
    } finally {
      setTestingEdge(false);
    }
  };

  const handleSaveThingsBoardConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingTb(true);
    setTbFeedback(null);
    try {
      const payload: Record<string, unknown> = {
        device_id: edgeDeviceId.trim() || 'MINIPC-DUC1',
        label: edgeLabel.trim() || 'MiniPC Đo Chân Không Đúc 1',
        base_url: edgeBaseUrl.trim(),
        timeout_sec: Number(edgeTimeoutSec) || 2.5,
        is_active: edgeIsActive,
        tb_enabled: tbEnabled,
        tb_base_url: tbBaseUrl.trim(),
        tb_device_id: tbDeviceId.trim() || '79c167e0-f089-11f1-932e-8de2b05d79fd',
        tb_device_name: tbDeviceName.trim() || 'DUC01_VACUUM_PUMP',
        tb_username: tbUsername.trim(),
        tb_pressure_unit: tbPressureUnit,
      };
      if (tbPassword.trim()) payload.tb_password = tbPassword.trim();
      if (tbAccessToken.trim()) payload.tb_device_access_token = tbAccessToken.trim();

      const updated = await apiFetch<EdgeDeviceConfigData>('/api/vacuum/edge-config', {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      setEdgeConfig(updated);
      setTbPassword('');
      setTbAccessToken('');
      setTbFeedback({
        type: 'ok',
        text: `Đã lưu cấu hình ThingsBoard cho thiết bị ${updated.tb_device_name || 'DUC01_VACUUM_PUMP'}.`,
      });
      onConfigChanged?.();
    } catch (err) {
      setTbFeedback({ type: 'err', text: (err as Error).message });
    } finally {
      setSavingTb(false);
    }
  };

  const handleTestThingsBoard = async () => {
    setTestingTb(true);
    setTbFeedback(null);
    try {
      const res = await apiFetch<ThingsBoardTestResult>('/api/vacuum/thingsboard/test', {
        method: 'POST',
        body: JSON.stringify({
          tb_base_url: tbBaseUrl.trim() || null,
          tb_device_id: tbDeviceId.trim() || null,
          tb_device_name: tbDeviceName.trim() || null,
          tb_username: tbUsername.trim() || null,
          tb_password: tbPassword.trim() || null,
          tb_device_access_token: tbAccessToken.trim() || null,
        }),
      });
      setTbTestRes(res);
      await fetchEdgeConfig();
    } catch (err) {
      setTbFeedback({ type: 'err', text: (err as Error).message });
    } finally {
      setTestingTb(false);
    }
  };

  const isLocalSandbox =
    driveStatus && driveStatus.drive_backend.toLowerCase() !== 'google_drive';

  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-5 items-start">
      {/* =================================================================
          THẺ 1: QUẢN LÝ TOKEN GOOGLE DRIVE (2 CÁCH CẬP NHẬT)
         ================================================================= */}
      <div className="bg-white rounded-xl border border-[#EAECF0] shadow-[0_1px_2px_rgba(16,24,40,0.03)] p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#EAECF0] pb-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <HardDrive className="w-4 h-4 text-[#4F46E5] shrink-0" />
            <h2 className="text-[15px] font-bold text-[#101828]">
              Kết nối Google Drive (Token OAuth)
            </h2>
            {driveStatus && (
              isLocalSandbox ? (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11.5px] font-medium bg-[#F2F4F7] text-[#475467]">
                  Chế độ nội bộ
                </span>
              ) : driveStatus.connected === true ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11.5px] font-medium bg-[#ECFDF3] text-[#027A48]">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#12B76A]" />
                  Đang kết nối
                </span>
              ) : driveStatus.connected === false ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11.5px] font-medium bg-[#FEF3F2] text-[#B42318]">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#F04438]" />
                  Hết hạn / Lỗi token
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11.5px] font-medium bg-[#FFFAEB] text-[#B54708]">
                  Chưa kiểm tra
                </span>
              )
            )}
          </div>

          <button
            type="button"
            disabled={checkingDrive}
            onClick={() => fetchDriveStatus(true)}
            className="min-h-[44px] md:min-h-0 md:h-8 px-3 rounded-lg bg-white border border-[#D0D5DD] hover:bg-[#F9FAFB] text-xs font-semibold text-[#344054] inline-flex items-center gap-1.5 transition disabled:opacity-50"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 text-[#667085] ${checkingDrive ? 'animate-spin' : ''}`}
            />
            <span>{checkingDrive ? 'Đang kiểm tra...' : 'Kiểm tra kết nối'}</span>
          </button>
        </div>

        {/* Thông tin trạng thái hiện tại */}
        {driveStatus && (
          <div className="rounded-xl bg-[#F9FAFB] border border-[#EAECF0] p-3.5 space-y-2 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5 text-[#475467]">
              <div>
                Chế độ:{' '}
                <strong className="font-mono text-[#101828]">
                  {driveStatus.drive_backend}
                </strong>
              </div>
              <div>
                Tệp token:{' '}
                <strong className="font-mono text-[#101828]">
                  {driveStatus.token_file_name}
                </strong>
              </div>
              {driveStatus.connected_email && (
                <div>
                  Tài khoản:{' '}
                  <strong className="text-[#027A48]">
                    {driveStatus.connected_email}
                  </strong>
                </div>
              )}
              {driveStatus.root_folder_id && (
                <div className="whitespace-normal break-words leading-snug" title={driveStatus.root_folder_id}>
                  Thư mục gốc:{' '}
                  <strong className="text-[#101828] break-all">
                    {driveStatus.root_folder_name || driveStatus.root_folder_id}
                  </strong>
                </div>
              )}
              {driveStatus.token_updated_at && (
                <div className="sm:col-span-2 text-[#667085]">
                  Cập nhật lần cuối:{' '}
                  <span className="font-mono">
                    {new Date(driveStatus.token_updated_at).toLocaleString('vi-VN')}
                  </span>
                </div>
              )}
            </div>

            <div
              className={`pt-1.5 border-t border-[#EAECF0] font-medium flex items-start gap-1.5 ${
                driveStatus.connected === false
                  ? 'text-[#B42318]'
                  : driveStatus.connected === true
                    ? 'text-[#027A48]'
                    : 'text-[#475467]'
              }`}
            >
              {driveStatus.connected === false ? (
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              )}
              <span>{driveStatus.status_message}</span>
            </div>
          </div>
        )}

        {driveFeedback && (
          <div
            className={`p-3 rounded-xl border text-xs font-medium flex items-start gap-2 ${
              driveFeedback.type === 'ok'
                ? 'bg-[#ECFDF3] border-[#ABEFC6] text-[#027A48]'
                : 'bg-[#FEF3F2] border-[#FECDCA] text-[#B42318]'
            }`}
          >
            {driveFeedback.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <div className="space-y-1">
              <div>
                {driveFeedback.text}
                {driveFeedback.type === 'err' && <ErrorHelpLink message={driveFeedback.text} />}
              </div>
              {fallbackAuthUrl && (
                <a
                  href={fallbackAuthUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 underline font-semibold text-[#4F46E5]"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Mở trang đăng nhập Google Drive
                </a>
              )}
            </div>
          </div>
        )}

        {/* CÁCH 1: ĐĂNG NHẬP GOOGLE 1 CHẠM (OAUTH WEB) */}
        <div className="rounded-xl border border-[#EAECF0] p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-[13px] font-semibold text-[#101828]">
              Cách 1: Đăng nhập Google 1 chạm (OAuth)
            </div>
            <button
              type="button"
              disabled={startingOauth || !driveStatus?.oauth_ready}
              onClick={handleStartOauthPopup}
              className="min-h-[44px] md:min-h-0 md:h-9 px-4 w-full sm:w-auto justify-center rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] disabled:opacity-50 text-white text-[13px] font-semibold inline-flex items-center gap-1.5 shadow-2xs transition"
            >
              <FolderSync className="w-3.5 h-3.5" />
              <span>
                {startingOauth ? 'Đang tạo phiên...' : 'Kết nối / Gia hạn qua Google'}
              </span>
            </button>
          </div>
          {driveStatus && (
            <div className="text-[11.5px] text-[#667085] break-all">
              Redirect URI: <code className="font-mono">{driveStatus.oauth_redirect_uri}</code>
            </div>
          )}
        </div>

        {/* CÁCH 2: TẢI TỆP .JSON HOẶC DÁN JSON TOKEN */}
        <form
          onSubmit={handleSaveTokenJson}
          className="rounded-xl border border-[#EAECF0] p-3.5 space-y-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-[13px] font-semibold text-[#101828]">
              Cách 2: Tải tệp .json hoặc dán JSON Token
            </div>
            <input
              ref={jsonFileInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={handlePickJsonFile}
            />
            <button
              type="button"
              onClick={() => jsonFileInputRef.current?.click()}
              className="min-h-[44px] md:min-h-0 md:h-8 px-3 rounded-lg bg-white border border-[#D0D5DD] hover:bg-[#F9FAFB] text-xs font-medium text-[#344054] inline-flex items-center gap-1.5 transition"
            >
              <Upload className="w-3.5 h-3.5 text-[#4F46E5]" />
              <span>Chọn tệp .json</span>
            </button>
          </div>

          <textarea
            rows={4}
            value={rawTokenJson}
            onChange={(e) => setRawTokenJson(e.target.value)}
            placeholder='Dán nội dung google_oauth_token.json (chứa "refresh_token", "client_id", "client_secret"...)'
            className="w-full bg-white border border-[#D0D5DD] rounded-lg px-3 py-2 text-xs font-mono text-[#101828] focus:outline-none focus:border-[#4F46E5]"
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex items-center gap-2 text-xs text-[#344054] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={verifyBeforeSave}
                onChange={(e) => setVerifyBeforeSave(e.target.checked)}
                className="rounded border-[#D0D5DD] accent-[#4F46E5]"
              />
              <span>Kiểm tra kết nối trước khi lưu</span>
            </label>

            <button
              type="submit"
              disabled={savingTokenJson || !rawTokenJson.trim()}
              className="min-h-[44px] md:min-h-0 md:h-9 px-4 w-full sm:w-auto justify-center rounded-lg bg-white border border-[#D0D5DD] hover:bg-[#F9FAFB] disabled:opacity-50 text-[13px] font-semibold text-[#101828] inline-flex items-center gap-1.5 transition"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-[#4F46E5]" />
              <span>
                {savingTokenJson ? 'Đang xác thực & lưu...' : 'Lưu Token Google Drive'}
              </span>
            </button>
          </div>
        </form>
      </div>

      {/* =================================================================
          THẺ 2: QUẢN LÝ MODEL AI & API KEY
         ================================================================= */}
      <form
        onSubmit={handleSaveAiConfig}
        className="bg-white rounded-xl border border-[#EAECF0] shadow-[0_1px_2px_rgba(16,24,40,0.03)] p-4 sm:p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#EAECF0] pb-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <Bot className="w-4 h-4 text-[#4F46E5] shrink-0" />
            <h2 className="text-[15px] font-bold text-[#101828]">
              Cấu hình Model AI (OCR &amp; Embedding)
            </h2>
            {aiConfig && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11.5px] font-medium bg-[#EFF4FF] text-[#1D4ED8] tabular-nums">
                Tháng {aiConfig.current_billing_month}: ${aiConfig.monthly_cost_usd.toFixed(2)} / $
                {aiConfig.monthly_budget_limit_usd}
              </span>
            )}
          </div>

          <button
            type="button"
            disabled={testingAi}
            onClick={handleTestAiKeys}
            className="min-h-[44px] md:min-h-0 md:h-8 px-3 rounded-lg bg-white border border-[#D0D5DD] hover:bg-[#F9FAFB] text-xs font-semibold text-[#344054] inline-flex items-center gap-1.5 transition disabled:opacity-50"
          >
            <KeyRound className="w-3.5 h-3.5 text-[#4F46E5]" />
            <span>{testingAi ? 'Đang kiểm tra...' : 'Kiểm tra API Key'}</span>
          </button>
        </div>

        {aiFeedback && (
          <div
            className={`p-3 rounded-xl border text-xs font-medium flex items-center gap-2 ${
              aiFeedback.type === 'ok'
                ? 'bg-[#ECFDF3] border-[#ABEFC6] text-[#027A48]'
                : 'bg-[#FEF3F2] border-[#FECDCA] text-[#B42318]'
            }`}
          >
            {aiFeedback.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span>{aiFeedback.text}</span>
          </div>
        )}

        {aiTestResult && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
            <div
              className={`p-2.5 rounded-lg border font-medium ${
                aiTestResult.gemini.ok
                  ? 'bg-[#ECFDF3] border-[#ABEFC6] text-[#027A48]'
                  : 'bg-[#FEF3F2] border-[#FECDCA] text-[#B42318]'
              }`}
            >
              <strong>Gemini:</strong> {aiTestResult.gemini.message}
            </div>
            <div
              className={`p-2.5 rounded-lg border font-medium ${
                aiTestResult.openai.ok
                  ? 'bg-[#ECFDF3] border-[#ABEFC6] text-[#027A48]'
                  : aiTestResult.openai.configured
                    ? 'bg-[#FEF3F2] border-[#FECDCA] text-[#B42318]'
                    : 'bg-[#F9FAFB] border-[#EAECF0] text-[#475467]'
              }`}
            >
              <strong>OpenAI:</strong> {aiTestResult.openai.message}
            </div>
          </div>
        )}

        {/* API Keys */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div>
            <label className="block text-[12px] font-semibold text-[#344054] mb-1">
              Google Gemini API Key (
              <span className="font-mono text-[#667085]">
                {aiConfig?.gemini_key_masked || 'Chưa cấu hình'}
              </span>
              )
            </label>
            <input
              type="password"
              value={cfgGeminiKey}
              onChange={(e) => setCfgGeminiKey(e.target.value)}
              placeholder="Để trống nếu giữ nguyên..."
              className="h-9 w-full bg-white border border-[#D0D5DD] rounded-lg px-3 text-xs font-mono text-[#101828] focus:outline-none focus:border-[#4F46E5]"
            />
          </div>

          <div>
            <label className="block text-[12px] font-semibold text-[#344054] mb-1">
              OpenAI API Key (
              <span className="font-mono text-[#667085]">
                {aiConfig?.openai_key_masked || 'Chưa cấu hình'}
              </span>
              )
            </label>
            <input
              type="password"
              value={cfgOpenaiKey}
              onChange={(e) => setCfgOpenaiKey(e.target.value)}
              placeholder="Để trống nếu giữ nguyên..."
              className="h-9 w-full bg-white border border-[#D0D5DD] rounded-lg px-3 text-xs font-mono text-[#101828] focus:outline-none focus:border-[#4F46E5]"
            />
          </div>
        </div>

        {/* 2 Model OCR & Embedding */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div>
            <label className="block text-[12px] font-semibold text-[#344054] mb-1">
              Model OCR Ảnh / Ghi âm
            </label>
            <input
              list="vico-ocr-models"
              value={cfgOcrModel}
              onChange={(e) => setCfgOcrModel(e.target.value)}
              className="h-9 w-full bg-white border border-[#D0D5DD] rounded-lg px-3 text-xs font-mono text-[#101828] focus:outline-none focus:border-[#4F46E5]"
            />
            <datalist id="vico-ocr-models">
              {OCR_MODEL_SUGGESTIONS.map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
          </div>

          <div>
            <label className="block text-[12px] font-semibold text-[#344054] mb-1">
              Model Vector Embedding{' '}
              {aiConfig && (
                <span className="font-mono font-normal text-[#667085]">
                  ({aiConfig.active_embedding_model_tag})
                </span>
              )}
            </label>
            <input
              list="vico-embed-models"
              value={cfgEmbedModel}
              onChange={(e) => setCfgEmbedModel(e.target.value)}
              className="h-9 w-full bg-white border border-[#D0D5DD] rounded-lg px-3 text-xs font-mono text-[#101828] focus:outline-none focus:border-[#4F46E5]"
            />
            <datalist id="vico-embed-models">
              {EMBED_MODEL_SUGGESTIONS.map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
          </div>
        </div>

        {/* 3 Mức ngân sách USD/tháng */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div>
            <label className="block text-[12px] font-semibold text-[#344054] mb-1">
              Ngưỡng cảnh báo (USD)
            </label>
            <input
              type="number"
              min={0}
              step="1"
              value={cfgWarnUsd}
              onChange={(e) => setCfgWarnUsd(e.target.value)}
              className="h-9 w-full bg-white border border-[#D0D5DD] rounded-lg px-3 text-xs font-mono text-[#101828] focus:outline-none focus:border-[#4F46E5]"
            />
          </div>
          <div>
            <label className="block text-[12px] font-semibold text-[#344054] mb-1">
              Ngưỡng ép Flash (USD)
            </label>
            <input
              type="number"
              min={0}
              step="1"
              value={cfgFlashUsd}
              onChange={(e) => setCfgFlashUsd(e.target.value)}
              className="h-9 w-full bg-white border border-[#D0D5DD] rounded-lg px-3 text-xs font-mono text-[#101828] focus:outline-none focus:border-[#4F46E5]"
            />
          </div>
          <div>
            <label className="block text-[12px] font-semibold text-[#344054] mb-1">
              Trần cứng tháng (USD)
            </label>
            <input
              type="number"
              min={1}
              step="1"
              value={cfgBudgetCap}
              onChange={(e) => setCfgBudgetCap(e.target.value)}
              className="h-9 w-full bg-white border border-[#D0D5DD] rounded-lg px-3 text-xs font-mono font-bold text-[#101828] focus:outline-none focus:border-[#4F46E5]"
            />
          </div>
        </div>

        <div className="flex justify-end pt-1">
          <button
            type="submit"
            disabled={savingAi}
            className="min-h-[44px] md:min-h-0 md:h-9 px-4 w-full sm:w-auto justify-center rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] disabled:opacity-50 text-white text-[13px] font-semibold inline-flex items-center gap-1.5 shadow-2xs transition"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{savingAi ? 'Đang lưu...' : 'Lưu cấu hình Model AI'}</span>
          </button>
        </div>
      </form>

      {/* =================================================================
          THẺ 3: KẾT NỐI MINIPC EDGE ĐO CHÂN KHÔNG LFC (CỔNG 8010)
         ================================================================= */}
      <form
        onSubmit={handleSaveEdgeConfig}
        className="xl:col-span-2 bg-white rounded-xl border border-[#EAECF0] shadow-[0_1px_2px_rgba(16,24,40,0.03)] p-4 sm:p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#EAECF0] pb-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <Cpu className="w-4 h-4 text-[#4F46E5] shrink-0" />
            <h2 className="text-[15px] font-bold text-[#101828]">
              Kết nối MiniPC Đo Chân Không LFC (Cổng 8010 &amp; PLC D200–D203)
            </h2>
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11.5px] font-medium bg-[#EFF4FF] text-[#1D4ED8] tabular-nums">
              Đã đồng bộ: {edgeBatchCount} mẻ 1 Hz
            </span>
            {edgeTestRes && (
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11.5px] font-medium ${
                  edgeTestRes.ok
                    ? 'bg-[#ECFDF3] text-[#027A48]'
                    : 'bg-[#FEF3F2] text-[#B42318]'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    edgeTestRes.ok ? 'bg-[#12B76A]' : 'bg-[#F04438]'
                  }`}
                />
                {edgeTestRes.ok ? 'MiniPC Online' : 'MiniPC Offline'}
              </span>
            )}
          </div>

          <button
            type="button"
            disabled={testingEdge}
            onClick={handleTestEdgeConnection}
            className="min-h-[44px] md:min-h-0 md:h-8 px-3 rounded-lg bg-white border border-[#D0D5DD] hover:bg-[#F9FAFB] text-xs font-semibold text-[#344054] inline-flex items-center gap-1.5 transition disabled:opacity-50"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 text-[#4F46E5] ${testingEdge ? 'animate-spin' : ''}`}
            />
            <span>{testingEdge ? 'Đang kiểm tra...' : 'Kiểm tra MiniPC (/api/health)'}</span>
          </button>
        </div>

        {edgeFeedback && (
          <div
            className={`p-3 rounded-xl border text-xs font-medium flex items-center gap-2 ${
              edgeFeedback.type === 'ok'
                ? 'bg-[#ECFDF3] border-[#ABEFC6] text-[#027A48]'
                : 'bg-[#FEF3F2] border-[#FECDCA] text-[#B42318]'
            }`}
          >
            {edgeFeedback.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span>{edgeFeedback.text}</span>
          </div>
        )}

        {edgeTestRes && (
          <div
            className={`p-3 rounded-xl border text-xs font-medium ${
              edgeTestRes.ok
                ? 'bg-[#ECFDF3] border-[#ABEFC6] text-[#027A48]'
                : 'bg-[#FEF3F2] border-[#FECDCA] text-[#B42318]'
            }`}
          >
            {edgeTestRes.message}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
          <div className="md:col-span-2">
            <label className="block text-[12px] font-semibold text-[#344054] mb-1">
              MiniPC Base URL (Đẩy D200–D203 xuống PLC)
            </label>
            <input
              value={edgeBaseUrl}
              onChange={(e) => setEdgeBaseUrl(e.target.value)}
              placeholder="http://192.168.1.50:8010"
              className="h-9 w-full bg-white border border-[#D0D5DD] rounded-lg px-3 font-mono text-xs text-[#101828] focus:outline-none focus:border-[#4F46E5]"
            />
          </div>
          <div>
            <label className="block text-[12px] font-semibold text-[#344054] mb-1">
              Device ID
            </label>
            <input
              value={edgeDeviceId}
              onChange={(e) => setEdgeDeviceId(e.target.value)}
              className="h-9 w-full bg-white border border-[#D0D5DD] rounded-lg px-3 font-mono text-xs text-[#101828] focus:outline-none focus:border-[#4F46E5]"
            />
          </div>
          <div>
            <label className="block text-[12px] font-semibold text-[#344054] mb-1">
              Timeout (giây)
            </label>
            <input
              type="number"
              min={0.5}
              max={15}
              step="0.5"
              value={edgeTimeoutSec}
              onChange={(e) => setEdgeTimeoutSec(e.target.value)}
              className="h-9 w-full bg-white border border-[#D0D5DD] rounded-lg px-3 font-mono text-xs text-[#101828] focus:outline-none focus:border-[#4F46E5]"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <div>
            <label className="block text-[12px] font-semibold text-[#344054] mb-1">
              X-Edge-Api-Key (
              <span className="font-mono text-[#667085]">
                {edgeConfig?.has_api_key ? edgeConfig.api_key_masked : 'Chưa đặt khóa'}
              </span>
              )
            </label>
            <div className="flex flex-wrap sm:flex-nowrap gap-2">
              <input
                value={edgeApiKey}
                onChange={(e) => setEdgeApiKey(e.target.value)}
                placeholder="Để trống nếu giữ nguyên khóa cũ..."
                className="h-11 md:h-9 min-w-0 flex-1 bg-white border border-[#D0D5DD] rounded-lg px-3 font-mono text-xs text-[#101828] focus:outline-none focus:border-[#4F46E5]"
              />
              <button
                type="button"
                onClick={handleGenerateEdgeKey}
                className="min-h-[44px] md:min-h-0 md:h-9 px-3 rounded-lg bg-white border border-[#D0D5DD] hover:bg-[#F9FAFB] text-xs font-medium text-[#344054] inline-flex items-center gap-1 shrink-0"
              >
                <Sparkles className="w-3.5 h-3.5 text-[#4F46E5]" />
                Sinh khóa
              </button>
              {edgeApiKey && (
                <button
                  type="button"
                  onClick={async () => {
                    const ok = await copyTextToClipboard(edgeApiKey);
                    if (ok) {
                      setCopiedEdgeKey(true);
                      toast.success('Đã sao chép khóa X-Edge-Api-Key.');
                      setTimeout(() => setCopiedEdgeKey(false), 1500);
                    } else {
                      toast.error('Không thể sao chép vào clipboard.');
                    }
                  }}
                  title="Sao chép khóa"
                  className="vico-btn-secondary min-h-[44px] md:min-h-0 md:h-9 px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                >
                  {copiedEdgeKey ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedEdgeKey ? 'Đã chép' : 'Chép'}</span>
                </button>
              )}
            </div>
          </div>

          <div>
            <label className="block text-[12px] font-semibold text-[#344054] mb-1">
              Tên hiển thị trạm Edge
            </label>
            <input
              value={edgeLabel}
              onChange={(e) => setEdgeLabel(e.target.value)}
              className="h-9 w-full bg-white border border-[#D0D5DD] rounded-lg px-3 text-xs text-[#101828] focus:outline-none focus:border-[#4F46E5]"
            />
          </div>
        </div>

        {/* Danh mục Số bơm D202 */}
        <div className="rounded-xl border border-[#EAECF0] bg-[#F9FAFB] p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#101828]">
              Danh mục Số bơm chân không (D202 trên Bãi rót Mobile)
            </span>
            <button
              type="button"
              onClick={() =>
                setEdgePumps([
                  ...edgePumps,
                  { code: edgePumps.length + 1, label: `Bơm ${edgePumps.length + 1}` },
                ])
              }
              className="min-h-[44px] md:min-h-0 md:h-7 px-2.5 rounded-lg bg-white border border-[#D0D5DD] hover:bg-[#F9FAFB] text-xs font-medium text-[#344054] inline-flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5 text-[#4F46E5]" /> Thêm bơm
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {edgePumps.map((p, idx) => (
              <div
                key={idx}
                className="flex items-center gap-1.5 bg-white border border-[#EAECF0] rounded-lg p-1.5"
              >
                <input
                  type="number"
                  min={1}
                  value={p.code}
                  onChange={(e) => {
                    const next = [...edgePumps];
                    next[idx] = { ...p, code: Number(e.target.value) || 1 };
                    setEdgePumps(next);
                  }}
                  className="h-9 md:h-7 w-14 border border-[#D0D5DD] rounded px-2 font-mono text-xs text-center font-semibold text-[#101828]"
                />
                <input
                  value={p.label}
                  onChange={(e) => {
                    const next = [...edgePumps];
                    next[idx] = { ...p, label: e.target.value };
                    setEdgePumps(next);
                  }}
                  className="h-9 md:h-7 flex-1 min-w-0 border border-[#D0D5DD] rounded px-2 text-xs text-[#101828]"
                />
                {edgePumps.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setPendingDeletePumpIdx(idx)}
                    aria-label={`Xóa ${p.label}`}
                    title={`Xóa ${p.label}`}
                    className="min-h-[44px] md:min-h-0 md:h-7 px-2.5 md:px-2 rounded border border-rose-200 dark:border-rose-500/40 bg-rose-50/70 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-900/50 inline-flex items-center gap-1 text-[11px] font-semibold text-[#B42318] dark:text-rose-300 shrink-0"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Xóa</span>
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <label className="inline-flex items-center gap-2 text-xs text-[#344054] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={edgeIsActive}
              onChange={(e) => setEdgeIsActive(e.target.checked)}
              className="rounded border-[#D0D5DD] accent-[#4F46E5]"
            />
            <span>Kích hoạt tự động đẩy D200–D203 xuống MiniPC khi bấm Rót chùm</span>
          </label>

          <button
            type="submit"
            disabled={savingEdge}
            className="min-h-[44px] md:min-h-0 md:h-9 px-4 w-full sm:w-auto justify-center rounded-lg bg-[#4F46E5] hover:bg-[#4338CA] disabled:opacity-50 text-white text-[13px] font-semibold inline-flex items-center gap-1.5 shadow-2xs transition"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{savingEdge ? 'Đang lưu...' : 'Lưu cấu hình MiniPC Edge'}</span>
          </button>
        </div>
      </form>

      {/* =================================================================
          THẺ 4: KẾT NỐI THINGSBOARD IOT (DUC01_VACUUM_PUMP · 2 HỆ BƠM)
         ================================================================= */}
      <form
        onSubmit={handleSaveThingsBoardConfig}
        className="xl:col-span-2 bg-white rounded-xl border border-[#EAECF0] shadow-[0_1px_2px_rgba(16,24,40,0.03)] p-4 sm:p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#EAECF0] pb-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <Sparkles className="w-4 h-4 text-[#0F766E] dark:text-teal-400 shrink-0" />
            <h2 className="text-[15px] font-bold text-[#101828]">
              Kết nối ThingsBoard IoT — Chân không LFC (2 Hệ Bơm · DUC01_VACUUM_PUMP)
            </h2>
            {edgeConfig?.tb_last_sync_at && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11.5px] font-medium bg-[#ECFDF3] text-[#027A48]">
                Đồng bộ gần nhất:{' '}
                {new Date(edgeConfig.tb_last_sync_at).toLocaleString('vi-VN')}
              </span>
            )}
            {tbTestRes && (
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11.5px] font-medium ${
                  tbTestRes.ok
                    ? 'bg-[#ECFDF3] text-[#027A48]'
                    : 'bg-[#FEF3F2] text-[#B42318]'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    tbTestRes.ok ? 'bg-[#12B76A]' : 'bg-[#F04438]'
                  }`}
                />
                {tbTestRes.ok ? 'ThingsBoard Online' : 'ThingsBoard Lỗi'}
              </span>
            )}
          </div>

          <button
            type="button"
            disabled={testingTb}
            onClick={handleTestThingsBoard}
            className="min-h-[44px] md:min-h-0 md:h-8 px-3 rounded-lg bg-white border border-[#D0D5DD] hover:bg-[#F9FAFB] text-xs font-semibold text-[#344054] inline-flex items-center gap-1.5 transition disabled:opacity-50"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 text-[#0F766E] dark:text-teal-400 ${testingTb ? 'animate-spin' : ''}`}
            />
            <span>{testingTb ? 'Đang kiểm tra...' : 'Kiểm tra ThingsBoard'}</span>
          </button>
        </div>

        {tbFeedback && (
          <div
            className={`p-3 rounded-xl border text-xs font-medium flex items-center gap-2 ${
              tbFeedback.type === 'ok'
                ? 'bg-[#ECFDF3] border-[#ABEFC6] text-[#027A48]'
                : 'bg-[#FEF3F2] border-[#FECDCA] text-[#B42318]'
            }`}
          >
            {tbFeedback.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span>{tbFeedback.text}</span>
          </div>
        )}

        {tbTestRes && (
          <div
            className={`p-3 rounded-xl border text-xs space-y-1 ${
              tbTestRes.ok
                ? 'bg-[#ECFDF3] border-[#ABEFC6] text-[#027A48]'
                : 'bg-[#FEF3F2] border-[#FECDCA] text-[#B42318]'
            }`}
          >
            <div className="font-semibold">{tbTestRes.message}</div>
            {tbTestRes.device_label && (
              <div>
                Nhãn thiết bị: <strong>{tbTestRes.device_label}</strong> ({tbTestRes.device_id})
              </div>
            )}
            {tbTestRes.latest_keys.length > 0 && (
              <div className="font-mono text-[11px] break-words">
                Keys đang có: {tbTestRes.latest_keys.join(', ')}
              </div>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          <div>
            <label className="block text-[12px] font-semibold text-[#344054] mb-1">
              ThingsBoard Server URL
            </label>
            <input
              value={tbBaseUrl}
              onChange={(e) => setTbBaseUrl(e.target.value)}
              placeholder="http://192.168.1.30:8080"
              className="h-9 w-full bg-white border border-[#D0D5DD] rounded-lg px-3 font-mono text-xs text-[#101828] focus:outline-none focus:border-[#4F46E5]"
            />
          </div>
          <div>
            <label className="block text-[12px] font-semibold text-[#344054] mb-1">
              Device Name (ThingsBoard)
            </label>
            <input
              value={tbDeviceName}
              onChange={(e) => setTbDeviceName(e.target.value)}
              placeholder="DUC01_VACUUM_PUMP"
              className="h-9 w-full bg-white border border-[#D0D5DD] rounded-lg px-3 font-mono text-xs text-[#101828] focus:outline-none focus:border-[#4F46E5]"
            />
          </div>
          <div>
            <label className="block text-[12px] font-semibold text-[#344054] mb-1">
              Device UUID
            </label>
            <input
              value={tbDeviceId}
              onChange={(e) => setTbDeviceId(e.target.value)}
              placeholder="79c167e0-f089-11f1-932e-8de2b05d79fd"
              className="h-9 w-full bg-white border border-[#D0D5DD] rounded-lg px-3 font-mono text-xs text-[#101828] focus:outline-none focus:border-[#4F46E5]"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
          <div>
            <label className="block text-[12px] font-semibold text-[#344054] mb-1">
              Tài khoản đọc Telemetry
            </label>
            <input
              value={tbUsername}
              onChange={(e) => setTbUsername(e.target.value)}
              placeholder="admin@vico.vn"
              className="h-9 w-full bg-white border border-[#D0D5DD] rounded-lg px-3 text-xs text-[#101828] focus:outline-none focus:border-[#4F46E5]"
            />
          </div>
          <div>
            <label className="block text-[12px] font-semibold text-[#344054] mb-1">
              Mật khẩu (
              <span className="font-mono text-[#667085]">
                {edgeConfig?.has_tb_password ? edgeConfig.tb_password_masked : 'Chưa đặt'}
              </span>
              )
            </label>
            <input
              type="password"
              value={tbPassword}
              onChange={(e) => setTbPassword(e.target.value)}
              placeholder="Để trống = giữ nguyên..."
              className="h-9 w-full bg-white border border-[#D0D5DD] rounded-lg px-3 font-mono text-xs text-[#101828] focus:outline-none focus:border-[#4F46E5]"
            />
          </div>
          <div>
            <label className="block text-[12px] font-semibold text-[#344054] mb-1">
              Device Access Token (tùy chọn —{' '}
              <span className="font-mono text-[#667085]">
                {edgeConfig?.has_tb_access_token
                  ? edgeConfig.tb_access_token_masked
                  : 'Dùng JWT'}
              </span>
              )
            </label>
            <input
              type="password"
              value={tbAccessToken}
              onChange={(e) => setTbAccessToken(e.target.value)}
              placeholder="Token đẩy telemetry..."
              className="h-9 w-full bg-white border border-[#D0D5DD] rounded-lg px-3 font-mono text-xs text-[#101828] focus:outline-none focus:border-[#4F46E5]"
            />
          </div>
          <div>
            <label className="block text-[12px] font-semibold text-[#344054] mb-1">
              Đơn vị áp suất HMI gửi lên
            </label>
            <select
              value={tbPressureUnit}
              onChange={(e) => setTbPressureUnit(e.target.value)}
              className="h-9 w-full bg-white border border-[#D0D5DD] rounded-lg px-2.5 text-xs font-medium text-[#101828]"
            >
              <option value="auto">Tự động nhận diện (Khuyên dùng)</option>
              <option value="kpa_x10">Raw PLC (kPa ×10, VD -550)</option>
              <option value="kpa">kPa (VD -55.0)</option>
              <option value="kgcm2">kg/cm² (VD -0.560)</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <label className="inline-flex items-center gap-2 text-xs text-[#344054] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={tbEnabled}
              onChange={(e) => setTbEnabled(e.target.checked)}
              className="rounded border-[#D0D5DD] accent-[#0F766E] dark:accent-teal-400"
            />
            <span>
              Bật đồng bộ ThingsBoard (Đẩy sự kiện rót từ Mobile &amp; Kéo 1 Hz vào BM.KTCN.04.02)
            </span>
          </label>

          <button
            type="submit"
            disabled={savingTb}
            className="min-h-[44px] md:min-h-0 md:h-9 px-4 w-full sm:w-auto justify-center rounded-lg bg-[#0F766E] hover:bg-[#115E59] dark:bg-teal-600 dark:hover:bg-teal-500 disabled:opacity-50 text-white text-[13px] font-semibold inline-flex items-center gap-1.5 shadow-2xs transition"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{savingTb ? 'Đang lưu...' : 'Lưu cấu hình ThingsBoard'}</span>
          </button>
        </div>
      </form>

      <ConfirmReasonModal
        open={pendingDeletePumpIdx !== null}
        variant="destructive"
        title="Xác nhận xóa bơm khỏi danh mục MiniPC Edge"
        description={
          pendingDeletePumpIdx !== null && edgePumps[pendingDeletePumpIdx]
            ? `Bạn chuẩn bị xóa "${edgePumps[pendingDeletePumpIdx].label}" (Mã D202: ${edgePumps[pendingDeletePumpIdx].code}). Bấm Lưu cấu hình MiniPC Edge sau khi xóa để áp dụng xuống trạm.`
            : undefined
        }
        confirmLabel="Xóa bơm này"
        onCancel={() => setPendingDeletePumpIdx(null)}
        onConfirm={() => {
          if (pendingDeletePumpIdx === null) return;
          const removed = edgePumps[pendingDeletePumpIdx];
          setEdgePumps((prev) => prev.filter((_, i) => i !== pendingDeletePumpIdx));
          setPendingDeletePumpIdx(null);
          toast.info(
            removed
              ? `Đã gỡ "${removed.label}". Bấm "Lưu cấu hình MiniPC Edge" để lưu thay đổi.`
              : 'Đã gỡ bơm khỏi danh sách.',
          );
        }}
      />
    </div>
  );
};
