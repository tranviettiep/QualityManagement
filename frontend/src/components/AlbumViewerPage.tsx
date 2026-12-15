import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  X,
} from 'lucide-react';
import { API_BASE, apiFetch } from '../api';
import { PublicAlbumData } from '../types';
import { useEscapeKey } from '../hooks/useEscapeKey';

interface Props {
  shareToken: string;
}

interface LightboxPhoto {
  url: string;
  caption: string;
  filename: string;
  driveRef: string | null;
}

export const AlbumViewerPage: React.FC<Props> = ({ shareToken }) => {
  const [album, setAlbum] = useState<PublicAlbumData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  useEscapeKey(lightboxIndex !== null, () => setLightboxIndex(null));

  useEffect(() => {
    setLoading(true);
    setError(null);
    apiFetch<PublicAlbumData>(`/api/reports/public-album/${encodeURIComponent(shareToken)}`)
      .then(setAlbum)
      .catch((err) => setError((err as Error).message))
      .finally(() => setLoading(false));
  }, [shareToken]);

  const flatPhotos: LightboxPhoto[] = [];
  if (album) {
    for (const line of album.lines) {
      for (const row of line.rows) {
        const defectDesc = [
          row.rework_qty > 0
            ? `Xử lý ${row.rework_qty} (${row.rework_defect_name || 'Lỗi'})`
            : null,
          row.scrap_qty > 0
            ? `Hỏng ${row.scrap_qty} (${row.scrap_defect_name || 'Hỏng'})`
            : null,
        ]
          .filter(Boolean)
          .join(' · ');
        for (const p of row.photos) {
          flatPhotos.push({
            url: `${API_BASE}${p.url}`,
            caption: `${line.product_name} (${line.product_code}) — ${defectDesc}`,
            filename: p.original_filename,
            driveRef: p.drive_file_ref,
          });
        }
      }
    }
  }

  const exitAlbumToApp = () => {
    window.location.href = window.location.pathname;
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-900 text-white flex items-center justify-center text-sm">
        Đang mở Album ảnh báo cáo chất lượng VICO...
      </div>
    );
  }

  if (error || !album) {
    return (
      <div className="min-h-screen bg-slate-900 flex items-center justify-center p-4">
        <div className="bg-white rounded-2xl max-w-md w-full p-6 text-center space-y-4">
          <AlertTriangle className="w-10 h-10 text-rose-600 mx-auto" />
          <h1 className="font-bold text-slate-900 text-lg">Không mở được Album ảnh</h1>
          <p className="text-sm text-slate-600">{error || 'Link không hợp lệ.'}</p>
          <button
            type="button"
            onClick={exitAlbumToApp}
            className="bg-slate-900 text-white text-sm font-semibold px-4 py-2 rounded-lg"
          >
            Vào trang chính VICO QMS
          </button>
        </div>
      </div>
    );
  }

  let runningPhotoIdx = 0;

  return (
    <div className="min-h-screen bg-slate-100 pb-12">
      {/* Header di động chuẩn Zalo cho Chủ tịch & BGĐ */}
      <header className="bg-slate-900 text-white sticky top-0 z-20 shadow pt-[env(safe-area-inset-top)]">
        <div className="w-full px-3.5 sm:px-6 py-3 flex items-start sm:items-center justify-between gap-2.5 sm:gap-3">
          <div className="flex items-start sm:items-center gap-2.5 sm:gap-3 min-w-0">
            <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-blue-600 flex items-center justify-center font-extrabold text-sm tracking-tight border border-pink-400 shrink-0">
              ViCO
            </div>
            <div className="min-w-0">
              <div className="text-[11px] uppercase tracking-wider text-orange-300 font-semibold whitespace-normal break-words leading-tight">
                CÔNG TY TNHH THẮNG LỢI · {album.form_code}
              </div>
              <h1 className="font-bold text-sm sm:text-base whitespace-normal break-words leading-snug mt-0.5">
                Album Ảnh Lỗi — {album.workshop_name} ({album.report_date})
              </h1>
            </div>
          </div>

          <button
            type="button"
            onClick={exitAlbumToApp}
            className="min-h-[44px] sm:min-h-0 text-xs bg-slate-800 hover:bg-slate-700 px-3 py-1.5 rounded-lg flex items-center gap-1.5 shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Mở QMS
          </button>
        </div>
      </header>

      <main className="w-full px-3.5 sm:px-6 pt-4 space-y-4">
        {/* Thông tin chung & 4 chỉ số tổng không trùng lặp */}
        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <div>
              Ca báo cáo: <strong className="text-slate-900">{album.shift_label}</strong> · Người
              lập: <strong className="text-slate-900">{album.reporter_name}</strong>
            </div>
            <span
              className={`px-2.5 py-0.5 rounded-full font-semibold ${
                album.is_within_24h
                  ? 'bg-amber-100 text-amber-800'
                  : 'bg-slate-100 text-slate-700'
              }`}
            >
              {album.is_within_24h ? 'Mới gửi (<24h)' : 'Đã chốt sổ (>24h)'}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="bg-slate-50 rounded-lg p-3 border border-slate-200">
              <div className="text-[11px] text-slate-500">Tổng SL Đánh giá</div>
              <div className="text-lg font-extrabold text-slate-900">
                {album.summary_stats.total_evaluated_qty} <span className="text-xs font-normal">cái</span>
              </div>
            </div>
            <div className="bg-amber-50 rounded-lg p-3 border border-amber-200">
              <div className="text-[11px] text-amber-800">Cần xử lý (không cộng trùng)</div>
              <div className="text-lg font-extrabold text-amber-900">
                {album.summary_stats.total_rework_qty} ({album.summary_stats.rework_rate_pct}%)
              </div>
            </div>
            <div className="bg-rose-50 rounded-lg p-3 border border-rose-200">
              <div className="text-[11px] text-rose-800">Hỏng / Phế phẩm</div>
              <div className="text-lg font-extrabold text-rose-700">
                {album.summary_stats.total_scrap_qty} ({album.summary_stats.scrap_rate_pct}%)
              </div>
            </div>
            <div className="bg-blue-50 rounded-lg p-3 border border-blue-200">
              <div className="text-[11px] text-blue-800">Tổng ảnh thực tế</div>
              <div className="text-lg font-extrabold text-blue-900 flex items-center gap-1.5">
                <Camera className="w-4 h-4 text-blue-600" />
                {album.summary_stats.total_photos} ảnh
              </div>
            </div>
          </div>
        </div>

        {/* Danh sách Sản phẩm & Chùm ảnh theo từng dòng lỗi con */}
        {album.lines.map((line) => (
          <section
            key={line.line_no}
            className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden"
          >
            <div className="bg-slate-50 px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="text-xs font-bold text-slate-500 mr-2">#{line.line_no}</span>
                <span className="font-bold text-slate-900">{line.product_name}</span>
                <span className="ml-2 font-mono text-xs text-blue-700 font-semibold">
                  ({line.product_code})
                </span>
                <div className="text-xs text-slate-600 mt-0.5">
                  {line.customer_name && (
                    <>
                      Khách hàng: <strong>{line.customer_name}</strong> ·{' '}
                    </>
                  )}
                  Mác thép:{' '}
                  <strong>{line.steel_grade || '—'}</strong> · SL Đánh giá:{' '}
                  <strong>{line.evaluated_qty}</strong>
                </div>
              </div>

              {line.is_100_pass && (
                <span className="inline-flex items-center gap-1 bg-emerald-100 text-emerald-800 text-xs font-bold px-3 py-1 rounded-full">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Đạt 100% ({line.evaluated_qty}/{line.evaluated_qty})
                </span>
              )}
            </div>

            {!line.is_100_pass && (
              <div className="divide-y divide-slate-100">
                {line.rows.map((row) => (
                  <div key={row.id} className="p-4 space-y-3">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 font-semibold border border-emerald-200">
                        Đạt: {row.pass_qty}
                      </span>
                      {row.rework_qty > 0 && (
                        <span className="px-2.5 py-0.5 rounded bg-amber-50 text-rose-700 font-bold border border-amber-300">
                          Xử lý: {row.rework_qty} — {row.rework_defect_name || 'Lỗi cần xử lý'}
                        </span>
                      )}
                      {row.scrap_qty > 0 && (
                        <span className="px-2.5 py-0.5 rounded bg-rose-100 text-rose-800 font-bold border border-rose-300">
                          Hỏng: {row.scrap_qty} — {row.scrap_defect_name || 'Phế phẩm'}
                        </span>
                      )}
                      {row.defect_location_name && (
                        <span className="text-slate-600">
                          · Vị trí: <strong>{row.defect_location_name}</strong>
                        </span>
                      )}
                      {row.handling_mode === 'REQUEST_NCCN' && (
                        <span className="px-2 py-0.5 rounded bg-purple-100 text-purple-800 font-semibold">
                          Đề nghị NCCN hỗ trợ
                        </span>
                      )}
                    </div>

                    {row.photos.length > 0 ? (
                      <div className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-6 gap-2">
                        {row.photos.map((photo) => {
                          const thisIdx = runningPhotoIdx++;
                          return (
                            <button
                              key={photo.id}
                              type="button"
                              onClick={() => setLightboxIndex(thisIdx)}
                              className="group relative aspect-square rounded-lg overflow-hidden border border-slate-200 bg-slate-100 focus:outline-none focus:ring-2 focus:ring-orange-500"
                            >
                              <img
                                src={`${API_BASE}${photo.url}`}
                                alt={photo.original_filename}
                                loading="lazy"
                                className="w-full h-full object-cover group-hover:scale-105 transition"
                              />
                              <span className="absolute bottom-1 right-1 bg-black/60 text-white text-[10px] px-1.5 py-0.5 rounded">
                                #{thisIdx + 1}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="text-xs text-slate-400 italic">
                        Chưa đính kèm ảnh cho dòng lỗi này.
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        ))}
      </main>

      {/* Lightbox phóng to ảnh trên điện thoại */}
      {lightboxIndex !== null && flatPhotos[lightboxIndex] && (
        <div className="fixed inset-0 z-50 bg-black/90 flex flex-col justify-between p-3 sm:p-6">
          <div className="flex items-start justify-between text-white text-xs sm:text-sm gap-3">
            <div className="font-medium whitespace-normal break-words leading-snug min-w-0">
              [{lightboxIndex + 1}/{flatPhotos.length}] {flatPhotos[lightboxIndex].caption}
            </div>
            <button
              type="button"
              onClick={() => setLightboxIndex(null)}
              aria-label="Đóng xem ảnh"
              className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 p-2 rounded-full bg-white/10 hover:bg-white/20 shrink-0 inline-flex items-center justify-center"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="relative flex-1 flex items-center justify-center my-2 overflow-hidden">
            {lightboxIndex > 0 && (
              <button
                type="button"
                onClick={() => setLightboxIndex(lightboxIndex - 1)}
                className="absolute left-2 p-2.5 rounded-full bg-white/15 hover:bg-white/30 text-white"
              >
                <ChevronLeft className="w-6 h-6" />
              </button>
            )}
            <img
              src={flatPhotos[lightboxIndex].url}
              alt={flatPhotos[lightboxIndex].filename}
              className="max-h-[78vh] max-w-full object-contain rounded"
            />
            {lightboxIndex < flatPhotos.length - 1 && (
              <button
                type="button"
                onClick={() => setLightboxIndex(lightboxIndex + 1)}
                className="absolute right-2 p-2.5 rounded-full bg-white/15 hover:bg-white/30 text-white"
              >
                <ChevronRight className="w-6 h-6" />
              </button>
            )}
          </div>

          <div className="text-center text-[11px] text-slate-300 flex flex-wrap items-center justify-center gap-3">
            <span>File: {flatPhotos[lightboxIndex].filename}</span>
            {flatPhotos[lightboxIndex].driveRef && (
              <span className="font-mono text-slate-400">
                Drive: {flatPhotos[lightboxIndex].driveRef}
              </span>
            )}
            <a
              href={flatPhotos[lightboxIndex].url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-orange-300 underline"
            >
              <ExternalLink className="w-3 h-3" />
              Mở ảnh gốc
            </a>
          </div>
        </div>
      )}
    </div>
  );
};
