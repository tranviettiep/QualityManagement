export interface GuideBlock {
  type:
    | 'purpose'
    | 'path'
    | 'result'
    | 'heading'
    | 'step'
    | 'bullet'
    | 'text'
    | 'table'
    | 'note'
    | 'image';
  text?: string;
  title?: string;
  items?: string[];
  rows?: string[][];
  src?: string;
  caption?: string;
  width?: number;
  height?: number;
}

export interface GuideArticleData {
  id: string;
  chapter: number;
  title: string;
  updated_at: string;
  screens: string[];
  keywords: string;
  quick: string[];
  blocks: GuideBlock[];
  /** Đúng việc của tài khoản này; false = bài của vai trò khác (chỉ lãnh đạo/Admin nhận được) */
  mine: boolean;
}

/** Bỏ dấu tiếng Việt để gõ "bao cao duc" vẫn ra "Báo cáo đúc". */
export function foldVietnamese(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase();
}

type Folded = [title: string, keywords: string, body: string];
const foldedCache = new WeakMap<GuideArticleData, Folded>();

function folded(article: GuideArticleData): Folded {
  let value = foldedCache.get(article);
  if (!value) {
    const body = article.blocks.flatMap((b) => [
      b.text || '',
      b.title || '',
      b.caption || '',
      ...(b.items || []),
      ...(b.rows || []).flat(),
    ]);
    const fold = (parts: string[]) => foldVietnamese(parts.join(' ').replace(/\*\*/g, ''));
    value = [
      fold([article.id, article.title]),
      fold([article.keywords, ...article.quick]),
      fold(body),
    ];
    foldedCache.set(article, value);
  }
  return value;
}

/** Mọi từ khóa đều phải có mặt; khớp ở tiêu đề xếp trước, rồi tới từ khóa, rồi nội dung. */
export function searchGuide(articles: GuideArticleData[], query: string): GuideArticleData[] {
  const phrase = foldVietnamese(query).trim();
  const words = phrase.split(/\s+/).filter(Boolean);
  if (words.length === 0) return articles;

  const scored = articles.flatMap((article) => {
    const [title, keywords, body] = folded(article);
    let score = article.mine ? 2 : 0;
    for (const word of words) {
      if (title.includes(word)) score += 10;
      else if (keywords.includes(word)) score += 5;
      else if (body.includes(word)) score += 1;
      else return [];
    }
    if (title.includes(phrase)) score += 20;
    else if (keywords.includes(phrase)) score += 12;
    else if (body.includes(phrase)) score += 6;
    return [{ article, score }];
  });
  return scored.sort((a, b) => b.score - a.score).map((r) => r.article);
}

/** Bài của đúng màn hình đang mở; bài viết cho vai trò của mình xếp trước, bài tổng quan xếp sau. */
export function articlesForScreen(
  articles: GuideArticleData[],
  screen: string | null,
  ownChapter: number | null,
): GuideArticleData[] {
  const mine = articles.filter((a) => a.mine);
  if (!screen) return mine;
  const rank = (a: GuideArticleData) =>
    (a.chapter === ownChapter ? 0 : a.chapter < 11 ? 1 : 2) + (a.id.endsWith('.0') ? 3 : 0);
  return mine.filter((a) => a.screens.includes(screen)).sort((x, y) => rank(x) - rank(y));
}

export function guideArticleLabel(article: Pick<GuideArticleData, 'id' | 'title'>): string {
  return article.id.endsWith('.0') ? article.title : `${article.id}. ${article.title}`;
}
