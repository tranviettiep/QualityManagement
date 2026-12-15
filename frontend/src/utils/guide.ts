import { apiFetch, apiFetchBlob, getSavedToken } from '../api';
import type { GuideArticleData } from './guideSearch';

export interface GuideErrorHelp {
  title: string;
  cause: string;
  fix: string;
  articles: string[];
}

export interface GuideData {
  title: string;
  version: string;
  revision: string;
  can_view_all: boolean;
  own_chapter: number | null;
  chapters: { no: number; title: string }[];
  articles: GuideArticleData[];
  errors: Record<string, GuideErrorHelp>;
}

export interface GuideTarget {
  articleId?: string;
  errorCode?: string;
}

const OPEN_EVENT = 'vico:open-guide';

export function openGuide(target: GuideTarget = {}): void {
  window.dispatchEvent(new CustomEvent<GuideTarget>(OPEN_EVENT, { detail: target }));
}

export function onOpenGuide(handler: (target: GuideTarget) => void): () => void {
  const listener = (ev: Event) => handler((ev as CustomEvent<GuideTarget>).detail || {});
  window.addEventListener(OPEN_EVENT, listener);
  return () => window.removeEventListener(OPEN_EVENT, listener);
}

// Giữ bài và ảnh trong bộ nhớ theo phiên đăng nhập: mở lại không tải lại, và khi đang dùng
// mà rớt Wi-Fi ngoài bãi rót vẫn xem được bài đã tải.
let cacheToken: string | null = null;
let guidePromise: Promise<GuideData> | null = null;
const images = new Map<string, Promise<string>>();

function syncCacheWithSession(): void {
  const token = getSavedToken();
  if (token === cacheToken) return;
  cacheToken = token;
  guidePromise = null;
  images.forEach((p) => p.then(URL.revokeObjectURL).catch(() => undefined));
  images.clear();
}

export function loadGuide(): Promise<GuideData> {
  syncCacheWithSession();
  if (guidePromise) return guidePromise;
  const request = apiFetch<GuideData>(cacheToken ? '/api/guide' : '/api/guide/public');
  guidePromise = request;
  request.catch(() => {
    if (guidePromise === request) guidePromise = null;
  });
  return request;
}

export function loadGuideImage(name: string, revision: string): Promise<string> {
  syncCacheWithSession();
  const cached = images.get(name);
  if (cached) return cached;
  const base = cacheToken ? '/api/guide/images' : '/api/guide/public/images';
  const request = apiFetchBlob(`${base}/${encodeURIComponent(name)}?v=${revision}`).then((blob) =>
    URL.createObjectURL(blob),
  );
  images.set(name, request);
  request.catch(() => {
    if (images.get(name) === request) images.delete(name);
  });
  return request;
}

export function guideImageNames(article: GuideArticleData): string[] {
  return article.blocks.flatMap((b) => (b.type === 'image' && b.src ? [b.src] : []));
}

/** Tải sẵn bài + ảnh dành cho vai trò của mình lúc còn mạng. */
export async function prefetchOwnGuide(): Promise<void> {
  try {
    const guide = await loadGuide();
    for (const article of guide.articles) {
      if (!article.mine || article.chapter !== guide.own_chapter) continue;
      for (const name of guideImageNames(article)) {
        await loadGuideImage(name, guide.revision);
      }
    }
  } catch {
    // Mất mạng giữa chừng: lần mở hướng dẫn sau sẽ tự tải lại
  }
}

export function guidePageUrl(articleId?: string): string {
  const params = new URLSearchParams({ tab: 'user_guide' });
  if (articleId) params.set('article', articleId);
  return `/?${params.toString()}`;
}

export async function downloadGuideWord(allRoles: boolean): Promise<void> {
  const blob = await apiFetchBlob(`/api/guide/word${allRoles ? '?all_roles=true' : ''}`);
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'HDSD_VICO_QMS.docx';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
