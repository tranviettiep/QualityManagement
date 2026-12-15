import React, { useEffect, useState } from 'react';
import { Download, ExternalLink, FileSpreadsheet, FileText } from 'lucide-react';
import { apiFetchBlob } from '../api';
import { useToast } from './ui/ToastProvider';

interface MarkdownDocViewerProps {
  title: string;
  filename?: string | null;
  mimeType?: string | null;
  reportContent?: string | null;
  extractedMarkdown: string;
  streamPath?: string | null;
  driveWebLink?: string | null;
}

function renderFormattedBlocks(markdown: string): React.ReactNode[] {
  const lines = (markdown || '').replace(/\r\n/g, '\n').split('\n');
  const nodes: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const raw = lines[i];
    const trimmed = raw.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Bảng Markdown (Excel / Word table)
    if (trimmed.startsWith('|') && trimmed.endsWith('|')) {
      const tableLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        tableLines.push(lines[i].trim());
        i += 1;
      }
      const parsedRows = tableLines
        .filter((tl) => !/^\|[\s\-:|]+\|$/.test(tl))
        .map((tl) =>
          tl
            .slice(1, -1)
            .split('|')
            .map((c) => c.trim()),
        );
      if (parsedRows.length > 0) {
        const [header, ...body] = parsedRows;
        nodes.push(
          <div key={`tbl-${i}`} className="overflow-x-auto my-2 border border-slate-200 rounded-lg">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="bg-slate-100 text-slate-800 border-b border-slate-200 text-left">
                  {header.map((cell, ci) => (
                    <th key={ci} className="p-2 font-bold whitespace-normal break-words leading-snug">
                      {cell || '—'}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {body.map((row, ri) => (
                  <tr key={ri} className="hover:bg-slate-50">
                    {header.map((_, ci) => (
                      <td key={ci} className="p-2 text-slate-700 align-top whitespace-normal break-words leading-snug">
                        {row[ci] || ''}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>,
        );
      }
      continue;
    }

    if (trimmed.startsWith('### ')) {
      nodes.push(
        <h4 key={`h3-${i}`} className="font-bold text-xs text-indigo-900 mt-3 mb-1">
          {trimmed.slice(4)}
        </h4>,
      );
      i += 1;
      continue;
    }
    if (trimmed.startsWith('## ')) {
      nodes.push(
        <h3
          key={`h2-${i}`}
          className="font-bold text-sm text-slate-900 mt-3 mb-1 border-b border-slate-100 pb-1"
        >
          {trimmed.slice(3)}
        </h3>,
      );
      i += 1;
      continue;
    }
    if (trimmed.startsWith('# ')) {
      nodes.push(
        <h2 key={`h1-${i}`} className="font-extrabold text-sm text-slate-900 mt-2 mb-1">
          {trimmed.slice(2)}
        </h2>,
      );
      i += 1;
      continue;
    }
    if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
      const items: string[] = [];
      while (
        i < lines.length &&
        (lines[i].trim().startsWith('- ') || lines[i].trim().startsWith('* '))
      ) {
        items.push(lines[i].trim().slice(2));
        i += 1;
      }
      nodes.push(
        <ul key={`ul-${i}`} className="list-disc pl-5 space-y-1 text-xs text-slate-700 my-1.5">
          {items.map((it, idx) => (
            <li key={idx}>{it}</li>
          ))}
        </ul>,
      );
      continue;
    }

    nodes.push(
      <p key={`p-${i}`} className="text-xs text-slate-700 leading-relaxed my-1 whitespace-pre-wrap break-words">
        {raw}
      </p>,
    );
    i += 1;
  }

  return nodes;
}

export const MarkdownDocViewer: React.FC<MarkdownDocViewerProps> = ({
  title,
  filename = '',
  mimeType = '',
  reportContent = '',
  extractedMarkdown,
  streamPath,
  driveWebLink,
}) => {
  const { toast } = useToast();
  const safeName = filename || '';
  const safeMime = mimeType || '';
  const lowerName = safeName.toLowerCase();
  const isPdf = safeMime.includes('pdf') || lowerName.endsWith('.pdf');
  const isImage =
    safeMime.startsWith('image/') ||
    /\.(png|jpg|jpeg|webp|bmp|gif)$/.test(lowerName);
  const hasWrittenReport = Boolean((reportContent || '').trim());
  const canPreviewOriginal = Boolean(streamPath && (isPdf || isImage));

  const [viewMode, setViewMode] = useState<'formatted' | 'original'>(
    canPreviewOriginal && !hasWrittenReport ? 'original' : 'formatted',
  );
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [loadingBlob, setLoadingBlob] = useState(false);

  useEffect(() => {
    setViewMode(canPreviewOriginal && !hasWrittenReport ? 'original' : 'formatted');
  }, [streamPath, canPreviewOriginal, hasWrittenReport]);

  useEffect(() => {
    if (!canPreviewOriginal || viewMode !== 'original' || !streamPath) {
      return;
    }
    let active = true;
    let createdUrl: string | null = null;
    setLoadingBlob(true);
    apiFetchBlob(streamPath)
      .then((blob) => {
        if (!active) return;
        createdUrl = URL.createObjectURL(blob);
        setBlobUrl(createdUrl);
      })
      .catch(() => {
        if (active) setViewMode('formatted');
      })
      .finally(() => {
        if (active) setLoadingBlob(false);
      });

    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
      setBlobUrl(null);
    };
  }, [canPreviewOriginal, viewMode, streamPath]);

  const handleDownload = async () => {
    if (!streamPath) return;
    try {
      const blob = await apiFetchBlob(streamPath);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = safeName || `${title}.txt`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast.error((err as Error).message || 'Không thể tải tài liệu đính kèm.');
    }
  };

  const writtenTrimmed = (reportContent || '').trim();
  const extractedTrimmed = (extractedMarkdown || '').trim();
  const combinedMarkdown =
    writtenTrimmed && extractedTrimmed && writtenTrimmed !== extractedTrimmed
      ? `${writtenTrimmed}\n\n## Tài liệu đính kèm${safeName ? ` (${safeName})` : ''}\n${extractedTrimmed}`
      : writtenTrimmed || extractedTrimmed;

  return (
    <div className="border border-slate-200 rounded-xl bg-white overflow-hidden">
      <div className="bg-slate-50 border-b border-slate-200 px-3 sm:px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-start gap-2 min-w-0 flex-1">
          {lowerName.endsWith('.xlsx') || lowerName.endsWith('.xlsm') || lowerName.endsWith('.csv') ? (
            <FileSpreadsheet className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
          ) : (
            <FileText className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
          )}
          <div className="min-w-0 flex-1">
            <div className="font-bold text-xs text-slate-900 whitespace-normal break-words leading-snug">
              {title}
            </div>
            {safeName && safeName !== title && (
              <div className="text-[11px] font-mono text-slate-500 whitespace-normal break-all leading-snug mt-0.5">
                {safeName}
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[11px] w-full sm:w-auto">
          {canPreviewOriginal && (
            <div className="inline-flex flex-wrap rounded-lg border border-slate-200 bg-white p-0.5">
              <button
                type="button"
                onClick={() => setViewMode('original')}
                className={`px-2.5 py-1 min-h-[44px] md:min-h-0 rounded-md font-semibold inline-flex items-center ${
                  viewMode === 'original'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Bản gốc ({isPdf ? 'PDF' : 'Ảnh'})
              </button>
              <button
                type="button"
                onClick={() => setViewMode('formatted')}
                className={`px-2.5 py-1 min-h-[44px] md:min-h-0 rounded-md font-semibold inline-flex items-center ${
                  viewMode === 'formatted'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Nội dung &amp; Bảng
              </button>
            </div>
          )}

          {streamPath && (
            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex items-center gap-1 px-2.5 py-1 min-h-[44px] md:min-h-0 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 font-semibold"
            >
              <Download className="w-3.5 h-3.5" />
              Tải về
            </button>
          )}

          {driveWebLink && (
            <a
              href={driveWebLink}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 px-2.5 py-1 min-h-[44px] md:min-h-0 rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-800 font-semibold"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              Mở Drive
            </a>
          )}
        </div>
      </div>

      <div className="p-3 sm:p-4 max-h-[540px] overflow-y-auto bg-white">
        {viewMode === 'original' && canPreviewOriginal ? (
          loadingBlob ? (
            <div className="py-12 text-center text-xs text-slate-400">
              Đang tải bản gốc báo cáo trực tiếp trên App...
            </div>
          ) : blobUrl && isPdf ? (
            <iframe
              src={blobUrl}
              title={title}
              className="w-full h-[320px] sm:h-[480px] rounded-lg border border-slate-200"
            />
          ) : blobUrl && isImage ? (
            <div className="flex justify-center">
              <img
                src={blobUrl}
                alt={title}
                className="max-h-[460px] rounded-lg border border-slate-200 object-contain"
              />
            </div>
          ) : null
        ) : combinedMarkdown ? (
          <div className="space-y-1">{renderFormattedBlocks(combinedMarkdown)}</div>
        ) : (
          <p className="text-xs text-slate-400 py-6 text-center">
            Chưa có nội dung báo cáo.
          </p>
        )}
      </div>
    </div>
  );
};
