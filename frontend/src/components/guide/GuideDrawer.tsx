import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronRight,
  ExternalLink,
  LifeBuoy,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { useTopEscape } from '../../hooks/useTopEscape';
import { type GuideData, guidePageUrl, type GuideTarget, loadGuide } from '../../utils/guide';
import {
  articlesForScreen,
  type GuideArticleData,
  guideArticleLabel,
  searchGuide,
} from '../../utils/guideSearch';
import { GuideArticle, RichText } from './GuideArticle';

interface GuideDrawerProps {
  target: GuideTarget;
  /** Màn hình đang mở; null = màn hình đăng nhập */
  screen: string | null;
  onClose: () => void;
}

const ArticleList: React.FC<{
  title?: string;
  articles: GuideArticleData[];
  onOpen: (id: string) => void;
}> = ({ title, articles, onOpen }) => {
  if (articles.length === 0) return null;
  return (
    <section className="mt-5 first:mt-0">
      {title && (
        <h3 className="text-xs font-bold mb-2" style={{ color: 'var(--vico-text-muted)' }}>
          {title}
        </h3>
      )}
      <ul className="space-y-1.5">
        {articles.map((a) => (
          <li key={a.id}>
            <button
              type="button"
              onClick={() => onOpen(a.id)}
              className="w-full min-h-[44px] text-left px-3 py-2.5 rounded-lg border flex items-center gap-2 text-[13px] font-medium transition-colors hover:bg-[var(--vico-primary-soft)]"
              style={{ borderColor: 'var(--vico-border)' }}
            >
              <span className="min-w-0 flex-1 break-words">{guideArticleLabel(a)}</span>
              <ChevronRight className="w-4 h-4 shrink-0" aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
};

/** Bảng hướng dẫn trượt ra cạnh phải (điện thoại: toàn màn hình), nằm trên cả hộp thoại đang mở. */
export const GuideDrawer: React.FC<GuideDrawerProps> = ({ target, screen, onClose }) => {
  const [guide, setGuide] = useState<GuideData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [articleId, setArticleId] = useState<string | null>(target.articleId ?? null);
  const [query, setQuery] = useState('');
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);

  useTopEscape(true, onClose);

  useEffect(() => {
    const opener = document.activeElement;
    closeRef.current?.focus();
    return () => {
      if (opener instanceof HTMLElement) opener.focus();
    };
  }, []);

  useEffect(() => {
    let alive = true;
    setLoadError(null);
    loadGuide()
      .then((g) => alive && setGuide(g))
      .catch((err) => alive && setLoadError((err as Error).message));
    return () => {
      alive = false;
    };
  }, [attempt]);

  useEffect(() => {
    bodyRef.current?.scrollTo({ top: 0 });
  }, [articleId]);

  const articles = useMemo(() => guide?.articles ?? [], [guide]);
  const ownArticles = useMemo(() => articles.filter((a) => a.mine), [articles]);
  const results = useMemo(
    () => (query.trim() ? searchGuide(ownArticles, query).slice(0, 12) : null),
    [ownArticles, query],
  );

  const article = articles.find((a) => a.id === articleId) ?? null;
  const errorHelp = target.errorCode ? guide?.errors[target.errorCode] : undefined;

  const renderHome = (data: GuideData) => {
    if (errorHelp) {
      const related = errorHelp.articles
        .map((id) => articles.find((a) => a.id === id && a.mine))
        .filter((a): a is GuideArticleData => Boolean(a));
      return (
        <>
          <section
            className="rounded-xl border p-3.5 text-[13px] leading-relaxed space-y-2"
            style={{
              backgroundColor: 'var(--vico-danger-soft)',
              borderColor: 'var(--vico-danger)',
            }}
          >
            <h2 className="text-[15px] font-bold flex items-center gap-1.5">
              <LifeBuoy className="w-4 h-4 shrink-0" aria-hidden="true" />
              {errorHelp.title}
            </h2>
            <p>
              <strong>Vì sao: </strong>
              <RichText text={errorHelp.cause} />
            </p>
            <p>
              <strong>Cách xử lý: </strong>
              <RichText text={errorHelp.fix} />
            </p>
          </section>
          <ArticleList title="Bài liên quan" articles={related} onOpen={setArticleId} />
        </>
      );
    }
    if (!screen) {
      return <ArticleList articles={articles} onOpen={setArticleId} />;
    }
    return (
      <>
        <label className="relative block mb-5">
          <span className="sr-only">Tìm trong hướng dẫn</span>
          <Search
            className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2"
            style={{ color: 'var(--vico-text-muted)' }}
            aria-hidden="true"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Tìm, gõ không dấu cũng được"
            className="w-full min-h-[44px] border rounded-lg pl-9 pr-3 text-sm"
            style={{
              backgroundColor: 'var(--vico-bg-elevated)',
              borderColor: 'var(--vico-border-strong)',
              color: 'var(--vico-text-primary)',
            }}
          />
        </label>
        {results ? (
          results.length > 0 ? (
            <ArticleList title="Kết quả tìm kiếm" articles={results} onOpen={setArticleId} />
          ) : (
            <p className="text-[13px]">Không có bài nào khớp. Thử từ ngắn hơn.</p>
          )
        ) : (
          <>
            <ArticleList
              title="Màn hình đang mở"
              articles={articlesForScreen(articles, screen, data.own_chapter)}
              onOpen={setArticleId}
            />
            <ArticleList
              title="Thao tác chung"
              articles={articles.filter((a) => a.mine && (a.chapter === 2 || a.id === '12.0'))}
              onOpen={setArticleId}
            />
          </>
        )}
      </>
    );
  };

  return (
    <div className="vico-no-print fixed inset-0 z-[130] flex justify-end">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} aria-hidden="true" />
      <section
        role="dialog"
        aria-modal="true"
        aria-label="Hướng dẫn sử dụng"
        className="relative w-full sm:w-[440px] h-full flex flex-col sm:border-l"
        style={{
          backgroundColor: 'var(--vico-bg-surface)',
          borderColor: 'var(--vico-border)',
          color: 'var(--vico-text-primary)',
          boxShadow: 'var(--vico-shadow-md)',
        }}
      >
        <div
          className="shrink-0 flex items-center gap-1 px-2 py-2 border-b"
          style={{ borderColor: 'var(--vico-border)' }}
        >
          {article && (
            <button
              type="button"
              onClick={() => setArticleId(null)}
              aria-label="Quay lại danh sách bài"
              className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-lg hover:bg-[var(--vico-bg-muted)]"
            >
              <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
          <span className="flex-1 min-w-0 text-sm font-bold px-2">Hướng dẫn sử dụng</span>
          {screen && (
            <a
              href={guidePageUrl(article?.id)}
              target="_blank"
              rel="noopener"
              className="min-h-[44px] px-2 inline-flex items-center gap-1.5 rounded-lg text-xs font-semibold hover:bg-[var(--vico-bg-muted)]"
              style={{ color: 'var(--vico-primary-text)' }}
            >
              <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
              Mở toàn trang
            </a>
          )}
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Đóng hướng dẫn"
            className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-lg hover:bg-[var(--vico-bg-muted)]"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div
          ref={bodyRef}
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 pt-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))]"
        >
          {loadError ? (
            <div role="alert" className="text-[13px] space-y-3">
              <p>Chưa tải được hướng dẫn: {loadError}</p>
              <button
                type="button"
                onClick={() => setAttempt((n) => n + 1)}
                className="vico-btn-secondary min-h-[44px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                Thử lại
              </button>
            </div>
          ) : !guide ? (
            <p role="status" className="text-[13px]" style={{ color: 'var(--vico-text-muted)' }}>
              Đang tải hướng dẫn...
            </p>
          ) : article ? (
            <GuideArticle
              key={article.id}
              article={article}
              revision={guide.revision}
              detailsOpen={false}
            />
          ) : (
            renderHome(guide)
          )}
        </div>
      </section>
    </div>
  );
};
