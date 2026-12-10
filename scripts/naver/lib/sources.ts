// 정책브리핑(korea.kr) 정책뉴스에서 생활 경제 소재를 모은다.
// 목록은 검색어 POST 로 받고(페이지 넘김은 GET 파라미터를 무시함), 본문은 .article_body 에서 뽑는다.
// 보도자료(pressReleaseView)는 본문이 첨부파일에만 있어 쓰지 않는다.
import { JSDOM } from 'jsdom';

const LIST_URL = 'https://www.korea.kr/news/policyNewsList.do';
const VIEW_URL = 'https://www.korea.kr/news/policyNewsView.do?newsId=';
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36';

export const SEARCH_WORDS = ['지원금', '공제', '환급', '신청', '할인', '요금', '세금', '급여', '바우처', '감면'];

export interface SourceCandidate {
  newsId: string;
  title: string;
  date: string | null; // YYYY-MM-DD
  dept: string | null;
  url: string;
}

export interface SourceArticle extends SourceCandidate {
  body: string;
}

async function fetchText(url: string, init?: RequestInit): Promise<string> {
  const res = await fetch(url, {
    ...init,
    headers: { 'User-Agent': UA, ...(init?.headers ?? {}) },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
  return res.text();
}

export function parseList(html: string): SourceCandidate[] {
  const d = new JSDOM(html).window.document;
  const out = new Map<string, SourceCandidate>();
  for (const a of d.querySelectorAll('a[href*="policyNewsView"]')) {
    const id = (a.getAttribute('href') ?? '').match(/newsId=(\d+)/)?.[1];
    if (!id || out.has(id)) continue;
    const title = (a.querySelector('strong')?.textContent ?? a.textContent ?? '').replace(/\s+/g, ' ').trim();
    const info = (a.closest('li')?.textContent ?? '').replace(/\s+/g, ' ');
    const m = info.match(/(20\d\d-\d\d-\d\d)\s*([^\s|]+)?/);
    out.set(id, { newsId: id, title, date: m?.[1] ?? null, dept: m?.[2] ?? null, url: VIEW_URL + id });
  }
  return [...out.values()];
}

/** 검색어별 1페이지씩 모아 최근 maxAgeDays 이내만 반환 (날짜 없는 항목은 제외) */
export async function collectCandidates(maxAgeDays = 21, now = new Date()): Promise<SourceCandidate[]> {
  const all = new Map<string, SourceCandidate>();
  for (const w of SEARCH_WORDS) {
    try {
      const html = await fetchText(LIST_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ srchWord: w, pageIndex: '1' }).toString(),
      });
      for (const c of parseList(html)) if (!all.has(c.newsId)) all.set(c.newsId, c);
    } catch (err) {
      console.warn(`[naver-sources] '${w}' 목록 실패: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  const cutoff = new Date(now.getTime() - maxAgeDays * 86400_000).toISOString().slice(0, 10);
  return [...all.values()].filter((c) => c.date && c.date >= cutoff);
}

export async function fetchArticle(c: SourceCandidate): Promise<SourceArticle> {
  const html = await fetchText(c.url);
  const d = new JSDOM(html).window.document;
  const el = d.querySelector('.article_body') ?? d.querySelector('.view_cont');
  // 사진 캡션·저작권 문구는 그대로 두면 원고에 섞이므로 figure/캡션 제거
  el?.querySelectorAll('figure, .figure_txt, .img_caption, script, style').forEach((n) => n.remove());
  const body = (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
  if (body.length < 300) throw new Error(`본문이 너무 짧음 (${body.length}자): ${c.url}`);
  // 목록 없이 주소만으로 부를 때(다시 쓰기) 제목은 페이지에서 읽는다
  const title = c.title || d.querySelector('meta[property="og:title"]')?.getAttribute('content') || d.title || '';
  return { ...c, title, body: body.slice(0, 6000) };
}
