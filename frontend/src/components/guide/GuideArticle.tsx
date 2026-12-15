import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, ImageOff, ListChecks, MapPin, X, ZoomIn } from 'lucide-react';
import { useTopEscape } from '../../hooks/useTopEscape';
import { formatDateVn } from '../../utils/formatters';
import { loadGuideImage } from '../../utils/guide';
import { type GuideArticleData, type GuideBlock, guideArticleLabel } from '../../utils/guideSearch';

export const RichText: React.FC<{ text: string }> = ({ text }) => (
  <>
    {text.split('\n').map((line, i) => (
      <React.Fragment key={i}>
        {i > 0 && <br />}
        {line
          .split(/\*\*(.+?)\*\*/g)
          .map((part, j) => (j % 2 === 1 ? <strong key={j}>{part}</strong> : part))}
      </React.Fragment>
    ))}
  </>
);

const GuideLightbox: React.FC<{ url: string; caption: string; onClose: () => void }> = ({
  url,
  caption,
  onClose,
}) => {
  const [actualSize, setActualSize] = useState(false);
  useTopEscape(true, onClose);
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={caption || 'Ảnh hướng dẫn phóng to'}
      className="vico-no-print fixed inset-0 z-[140] bg-black/85 flex flex-col"
      onClick={onClose}
    >
      <div className="shrink-0 flex items-center justify-between gap-3 px-3 py-2 text-white">
        <span className="text-xs min-w-0 break-words">{caption}</span>
        <button
          type="button"
          autoFocus
          onClick={onClose}
          aria-label="Đóng ảnh phóng to"
          className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-lg hover:bg-white/10 shrink-0"
        >
          <X className="w-5 h-5" aria-hidden="true" />
        </button>
      </div>
      <div className="flex-1 min-h-0 overflow-auto p-2 flex">
        <img
          src={url}
          alt={caption}
          onClick={(e) => {
            e.stopPropagation();
            setActualSize((v) => !v);
          }}
          className={
            actualSize
              ? 'm-auto max-w-none cursor-zoom-out'
              : 'm-auto max-w-full max-h-full object-contain cursor-zoom-in'
          }
        />
      </div>
    </div>
  );
};

const GuideImage: React.FC<{ block: GuideBlock; revision: string }> = ({ block, revision }) => {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [zoomed, setZoomed] = useState(false);
  const openerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    let alive = true;
    setFailed(false);
    loadGuideImage(block.src || '', revision)
      .then((u) => alive && setUrl(u))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [block.src, revision, attempt]);

  return (
    <figure className="my-3 break-inside-avoid">
      {failed ? (
        <button
          type="button"
          onClick={() => setAttempt((n) => n + 1)}
          className="w-full min-h-[88px] rounded-lg border border-dashed flex items-center justify-center gap-2 text-xs"
          style={{ borderColor: 'var(--vico-border-strong)', color: 'var(--vico-text-muted)' }}
        >
          <ImageOff className="w-4 h-4" aria-hidden="true" />
          Chưa tải được ảnh. Bấm để thử lại
        </button>
      ) : (
        <button
          ref={openerRef}
          type="button"
          onClick={() => url && setZoomed(true)}
          aria-label={`Phóng to: ${block.caption || 'ảnh hướng dẫn'}`}
          className="relative block w-full rounded-lg border overflow-hidden cursor-zoom-in"
          style={{
            borderColor: 'var(--vico-border)',
            backgroundColor: 'var(--vico-bg-muted)',
            aspectRatio: `${block.width} / ${block.height}`,
          }}
        >
          {url && <img src={url} alt={block.caption || ''} className="w-full h-full block" />}
          <span
            className="vico-no-print absolute right-2 bottom-2 rounded-md p-1.5 bg-black/60 text-white"
            aria-hidden="true"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </span>
        </button>
      )}
      {block.caption && (
        <figcaption
          className="mt-1.5 text-center text-[11.5px] italic"
          style={{ color: 'var(--vico-text-muted)' }}
        >
          {block.caption}
        </figcaption>
      )}
      {zoomed && url && (
        <GuideLightbox
          url={url}
          caption={block.caption || ''}
          onClose={() => {
            setZoomed(false);
            openerRef.current?.focus();
          }}
        />
      )}
    </figure>
  );
};

const GuideTable: React.FC<{ rows: string[][] }> = ({ rows: [head, ...rows] }) => (
  <div
    tabIndex={0}
    role="region"
    aria-label="Bảng, vuốt ngang để xem hết"
    className="my-3 overflow-x-auto rounded-lg border print:overflow-visible"
    style={{ borderColor: 'var(--vico-border)' }}
  >
    <table
      className="w-full text-[12px] border-collapse print:!min-w-0"
      style={{ minWidth: `${Math.min(head.length * 120, 900)}px` }}
    >
      <thead>
        <tr style={{ backgroundColor: 'var(--vico-bg-muted)' }}>
          {head.map((cell, j) => (
            <th
              key={j}
              scope="col"
              className="text-left align-top font-semibold px-2.5 py-2 border-b"
              style={{ borderColor: 'var(--vico-border)' }}
            >
              {cell}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, r) => (
          <tr key={r} className="break-inside-avoid">
            {row.map((cell, j) => (
              <td
                key={j}
                className="align-top px-2.5 py-2 border-b"
                style={{ borderColor: 'var(--vico-border)' }}
              >
                <RichText text={cell} />
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

const GuideBlocks: React.FC<{ blocks: GuideBlock[]; revision: string }> = ({
  blocks,
  revision,
}) => {
  let step = 0;
  return (
    <>
      {blocks.map((block, i) => {
        const text = <RichText text={block.text || ''} />;
        switch (block.type) {
          case 'heading':
            return (
              <h3 key={i} className="text-[13.5px] font-bold mt-5 mb-2 break-after-avoid">
                {block.text}
              </h3>
            );
          case 'step':
            step += 1;
            return (
              <div key={i} className="flex gap-2.5 my-2.5">
                <span
                  className="w-6 h-6 rounded-full inline-flex items-center justify-center shrink-0 text-[11.5px] font-bold border"
                  style={{
                    backgroundColor: 'var(--vico-primary-soft)',
                    borderColor: 'var(--vico-primary)',
                    color: 'var(--vico-primary-text)',
                  }}
                >
                  {step}
                </span>
                <p className="min-w-0 pt-0.5">{text}</p>
              </div>
            );
          case 'purpose':
          case 'result':
            return (
              <p key={i} className="my-2.5">
                <strong>{block.type === 'purpose' ? 'Mục đích: ' : 'Kết quả: '}</strong>
                {text}
              </p>
            );
          case 'bullet':
            return (
              <p key={i} className="my-2 pl-4 relative">
                <span className="absolute left-0" aria-hidden="true">
                  •
                </span>
                {text}
              </p>
            );
          case 'text':
            return (
              <p key={i} className="my-2.5">
                {text}
              </p>
            );
          case 'note':
            return (
              <div
                key={i}
                className="my-4 rounded-lg border p-3 break-inside-avoid"
                style={{
                  backgroundColor: 'var(--vico-warning-soft)',
                  borderColor: 'var(--vico-warning)',
                }}
              >
                <p className="font-bold mb-1.5">{block.title}</p>
                <ul className="list-disc pl-4 space-y-1.5">
                  {(block.items || []).map((item, j) => (
                    <li key={j}>
                      <RichText text={item} />
                    </li>
                  ))}
                </ul>
              </div>
            );
          case 'table':
            return block.rows ? <GuideTable key={i} rows={block.rows} /> : null;
          case 'image':
            return <GuideImage key={i} block={block} revision={revision} />;
          default:
            return null;
        }
      })}
    </>
  );
};

interface GuideArticleProps {
  article: GuideArticleData;
  revision: string;
  /** Mở sẵn phần chi tiết (trang đầy đủ trên máy tính) */
  detailsOpen: boolean;
  /** Dựng sẵn phần chi tiết kể cả khi đang thu gọn để bản in có đủ nội dung */
  printable?: boolean;
  headingRef?: React.Ref<HTMLHeadingElement>;
}

export const GuideArticle: React.FC<GuideArticleProps> = ({
  article,
  revision,
  detailsOpen,
  printable = false,
  headingRef,
}) => {
  const hasQuick = article.quick.length > 0;
  const [open, setOpen] = useState(detailsOpen || !hasQuick);
  const path = article.blocks.find((b) => b.type === 'path');
  const blocks = article.blocks.filter((b) => b.type !== 'path');

  return (
    <article className="text-[13px] leading-relaxed">
      <h2
        ref={headingRef}
        tabIndex={-1}
        className="text-[17px] font-bold leading-snug focus:outline-none"
      >
        {guideArticleLabel(article)}
      </h2>
      <p className="text-[11.5px] mt-1" style={{ color: 'var(--vico-text-muted)' }}>
        Cập nhật ngày {formatDateVn(article.updated_at)}
      </p>
      {path && (
        <p
          className="mt-2.5 flex gap-1.5 text-[12px]"
          style={{ color: 'var(--vico-text-secondary)' }}
        >
          <MapPin className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
          <span className="min-w-0">
            <RichText text={path.text || ''} />
          </span>
        </p>
      )}

      {hasQuick && (
        <>
          <section
            className="mt-3.5 rounded-xl border p-3.5 break-inside-avoid"
            style={{
              backgroundColor: 'var(--vico-primary-soft)',
              borderColor: 'var(--vico-primary)',
            }}
          >
            <h3 className="font-bold flex items-center gap-1.5 mb-2">
              <ListChecks className="w-4 h-4" aria-hidden="true" />
              Làm nhanh
            </h3>
            <ol className="list-decimal pl-5 space-y-1.5">
              {article.quick.map((line, i) => (
                <li key={i}>
                  <RichText text={line} />
                </li>
              ))}
            </ol>
          </section>
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            className="vico-no-print vico-btn-secondary mt-3 w-full min-h-[44px] rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5"
          >
            {open ? (
              <ChevronUp className="w-4 h-4" aria-hidden="true" />
            ) : (
              <ChevronDown className="w-4 h-4" aria-hidden="true" />
            )}
            {open ? 'Thu gọn chi tiết' : 'Xem chi tiết và hình minh họa'}
          </button>
        </>
      )}

      {(open || printable) && (
        <div className={open ? 'mt-3' : 'mt-3 hidden print:block'}>
          <GuideBlocks blocks={blocks} revision={revision} />
        </div>
      )}
    </article>
  );
};
