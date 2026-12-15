import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Download, Moon, Printer, RefreshCw, Search, Sun } from 'lucide-react';
import {
  downloadGuideWord,
  type GuideData,
  guideImageNames,
  guidePageUrl,
  loadGuide,
  loadGuideImage,
} from '../../utils/guide';
import { type GuideArticleData, guideArticleLabel, searchGuide } from '../../utils/guideSearch';
import { useToast } from '../ui/ToastProvider';
import { GuideArticle } from './GuideArticle';

interface UserGuidePageProps {
  isDark: boolean;
  onToggleTheme: () => void;
}

const readArticleParam = () => new URLSearchParams(window.location.search).get('article');

/** Trung tâm hướng dẫn (?tab=user_guide), luôn mở ở thẻ riêng để không mất dữ liệu đang nhập. */
export const UserGuidePage: React.FC<UserGuidePageProps> = ({ isDark, onToggleTheme }) => {
  const { toast } = useToast();
  const [guide, setGuide] = useState<GuideData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [articleId, setArticleId] = useState<string | null>(readArticleParam);
  const [query, setQuery] = useState('');
  const [allRoles, setAllRoles] = useState(false);
  const [busy, setBusy] = useState<'word' | 'print' | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const [isWide] = useState(() => window.matchMedia('(min-width: 1024px)').matches);

  useEffect(() => {
    document.title = 'Hướng dẫn sử dụng — VICO QMS';
    const onPopState = () => setArticleId(readArticleParam());
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    let alive = true;
    setLoadError(null);
    loadGuide()
      .then((g) => {
        if (!alive) return;
        setGuide(g);
        // Liên kết trỏ tới bài của vai trò khác thì bật luôn chế độ xem tất cả
        const linked = g.articles.find((a) => a.id === readArticleParam());
        if (linked && !linked.mine) setAllRoles(true);
      })
      .catch((err) => alive && setLoadError((err as Error).message));
    return () => {
      alive = false;
    };
  }, [attempt]);

  const scope = useMemo(
    () => (guide ? guide.articles.filter((a) => allRoles || a.mine) : []),
    [guide, allRoles],
  );
  const searching = query.trim().length > 0;
  const results = useMemo(() => searchGuide(scope, query), [scope, query]);

  // Máy tính luôn có sẵn một bài ở khung phải; điện thoại hiện danh sách trước
  const fallback = isWide
    ? (scope.find((a) => a.chapter === guide?.own_chapter && a.quick.length > 0) ?? scope[0])
    : undefined;
  const article = scope.find((a) => a.id === articleId) ?? fallback ?? null;

  const openArticle = (id: string | null) => {
    window.history.pushState({}, '', guidePageUrl(id ?? undefined));
    setArticleId(id);
    window.scrollTo({ top: 0 });
    window.setTimeout(() => headingRef.current?.focus({ preventScroll: true }), 0);
  };

  const handlePrint = async () => {
    if (!guide || !article) return;
    setBusy('print');
    try {
      await Promise.all(
        guideImageNames(article).map((name) => loadGuideImage(name, guide.revision)),
      );
      // Chờ trình duyệt dựng xong ảnh rồi mới mở hộp thoại in
      const shown = document.querySelectorAll<HTMLImageElement>('#vico-guide-article img');
      await Promise.all(Array.from(shown, (img) => img.decode().catch(() => undefined)));
      window.print();
    } catch {
      toast.error('Chưa tải đủ ảnh của bài để in. Kiểm tra mạng rồi thử lại.');
    } finally {
      setBusy(null);
    }
  };

  const handleWord = async () => {
    setBusy('word');
    try {
      await downloadGuideWord(allRoles);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const renderItem = (a: GuideArticleData) => {
    const current = a.id === article?.id;
    return (
      <li key={a.id}>
        <button
          type="button"
          onClick={() => openArticle(a.id)}
          aria-current={current ? 'page' : undefined}
          className="w-full min-h-[44px] lg:min-h-[36px] text-left px-2.5 py-2 rounded-lg text-[13px] leading-snug break-words transition-colors hover:bg-[var(--vico-bg-muted)]"
          style={
            current
              ? {
                  backgroundColor: 'var(--vico-primary-soft)',
                  color: 'var(--vico-primary-text)',
                  fontWeight: 600,
                }
              : undefined
          }
        >
          {guideArticleLabel(a)}
        </button>
      </li>
    );
  };

  return (
    <div
      className="min-h-screen print:min-h-0"
      style={{ backgroundColor: 'var(--vico-bg-canvas)', color: 'var(--vico-text-primary)' }}
    >
      <header
        className="sticky top-0 z-30 border-b"
        style={{ backgroundColor: 'var(--vico-bg-surface)', borderColor: 'var(--vico-border)' }}
      >
        <div className="max-w-6xl mx-auto px-3 sm:px-5 py-2.5 flex flex-wrap items-center gap-2">
          <a href="/" aria-label="Về phần mềm VICO QMS" className="shrink-0">
            <img src="/vico-logo.jpg" alt="VICO" className="h-7 w-auto rounded" />
          </a>
          <h1 className="text-[15px] font-bold flex-1 min-w-0">Hướng dẫn sử dụng</h1>
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={isDark ? 'Chuyển sang giao diện Sáng' : 'Chuyển sang giao diện Tối'}
            className="vico-btn-secondary min-w-[44px] min-h-[44px] lg:min-w-[36px] lg:min-h-[36px] inline-flex items-center justify-center rounded-lg"
          >
            {isDark ? (
              <Sun className="w-4 h-4" aria-hidden="true" />
            ) : (
              <Moon className="w-4 h-4" aria-hidden="true" />
            )}
          </button>
          <button
            type="button"
            onClick={handleWord}
            disabled={!guide || busy !== null}
            className="vico-btn-secondary min-h-[44px] lg:min-h-[36px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            {busy === 'word' ? 'Đang tạo...' : 'Tải Word'}
          </button>
          <label className="relative w-full lg:w-80">
            <span className="sr-only">Tìm trong hướng dẫn</span>
            <Search
              className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2"
              style={{ color: 'var(--vico-text-muted)' }}
              aria-hidden="true"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                // Điện thoại đang đọc bài: quay về danh sách để thấy kết quả
                if (!isWide && articleId) {
                  window.history.pushState({}, '', guidePageUrl());
                  setArticleId(null);
                }
              }}
              placeholder="Tìm, gõ không dấu cũng được"
              className="w-full min-h-[44px] lg:min-h-[36px] border rounded-lg pl-9 pr-3 text-sm"
              style={{
                backgroundColor: 'var(--vico-bg-elevated)',
                borderColor: 'var(--vico-border-strong)',
                color: 'var(--vico-text-primary)',
              }}
            />
          </label>
        </div>
      </header>

      <div className="max-w-6xl mx-auto px-3 sm:px-5 py-4 lg:flex lg:gap-6 print:p-0 print:block print:max-w-none">
        {loadError ? (
          <div role="alert" className="text-sm space-y-3">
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
          <p role="status" className="text-sm" style={{ color: 'var(--vico-text-muted)' }}>
            Đang tải hướng dẫn...
          </p>
        ) : (
          <>
            <aside
              className={`lg:w-72 lg:shrink-0 lg:sticky lg:top-[72px] lg:self-start lg:max-h-[calc(100dvh-88px)] lg:overflow-y-auto ${
                article ? 'hidden lg:block' : ''
              }`}
              aria-label="Danh sách bài hướng dẫn"
            >
              {guide.can_view_all && (
                <div
                  role="group"
                  aria-label="Phạm vi bài"
                  className="grid grid-cols-2 gap-1 p-1 mb-3 rounded-lg border"
                  style={{
                    borderColor: 'var(--vico-border)',
                    backgroundColor: 'var(--vico-bg-elevated)',
                  }}
                >
                  {[false, true].map((value) => (
                    <button
                      key={String(value)}
                      type="button"
                      aria-pressed={allRoles === value}
                      onClick={() => setAllRoles(value)}
                      className={`min-h-[40px] lg:min-h-[32px] rounded-md text-xs font-semibold ${
                        allRoles === value ? 'vico-btn-primary' : ''
                      }`}
                    >
                      {value ? 'Tất cả vai trò' : 'Việc của tôi'}
                    </button>
                  ))}
                </div>
              )}
              {searching ? (
                <>
                  <p className="text-xs font-bold px-2.5 mb-1.5" role="status">
                    {results.length > 0
                      ? `${results.length} bài khớp`
                      : 'Không có bài nào khớp. Thử từ ngắn hơn.'}
                  </p>
                  <ul>{results.map(renderItem)}</ul>
                </>
              ) : (
                guide.chapters
                  .map((c) => ({ ...c, items: scope.filter((a) => a.chapter === c.no) }))
                  .filter((c) => c.items.length > 0)
                  .map((c) => (
                    <section key={c.no} className="mb-4">
                      <h2
                        className="text-[11.5px] font-bold px-2.5 mb-1 leading-snug"
                        style={{ color: 'var(--vico-text-muted)' }}
                      >
                        {c.no}. {c.title}
                      </h2>
                      <ul>{c.items.map(renderItem)}</ul>
                    </section>
                  ))
              )}
            </aside>

            {article && (
              <main
                className="min-w-0 flex-1 rounded-xl border p-4 sm:p-6 print:border-0 print:p-0"
                style={{
                  backgroundColor: 'var(--vico-bg-surface)',
                  borderColor: 'var(--vico-border)',
                }}
              >
                <div className="vico-no-print flex items-center justify-between lg:justify-end gap-2 mb-3">
                  <button
                    type="button"
                    onClick={() => openArticle(null)}
                    className="lg:hidden min-h-[44px] pr-3 inline-flex items-center gap-1.5 text-xs font-semibold"
                    style={{ color: 'var(--vico-primary-text)' }}
                  >
                    <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                    Danh sách bài
                  </button>
                  <button
                    type="button"
                    onClick={handlePrint}
                    disabled={busy !== null}
                    className="vico-btn-secondary min-h-[44px] lg:min-h-[36px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <Printer className="w-3.5 h-3.5" aria-hidden="true" />
                    {busy === 'print' ? 'Đang chuẩn bị...' : 'In A4'}
                  </button>
                </div>
                <div id="vico-guide-article" className="max-w-[720px] print:max-w-none">
                  <GuideArticle
                    key={article.id}
                    article={article}
                    revision={guide.revision}
                    detailsOpen={false}
                    printable
                    headingRef={headingRef}
                  />
                </div>
              </main>
            )}
          </>
        )}
      </div>
    </div>
  );
};
