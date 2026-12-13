// 정책브리핑(korea.kr) 정책뉴스에서 생활 경제 소재를 모은다.
// 목록은 검색어 POST 로 받고(페이지 넘김은 GET 파라미터를 무시함), 본문은 .article_body 에서 뽑는다.
// 보도자료(pressReleaseView)는 본문이 첨부파일에만 있어 쓰지 않는다.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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
export async function collectCandidates(maxAgeDays = 21, now = new Date(), words: string[] = SEARCH_WORDS): Promise<SourceCandidate[]> {
  const all = new Map<string, SourceCandidate>();
  for (const w of words) {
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
  if (c.url.includes('molit.go.kr')) return fetchMolit(c);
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

// ── 부동산: 국토교통부 보도자료 + 정책브리핑 부동산 검색어 (12/11) ─────────────
export const RE_SEARCH_WORDS = ['분양', '청약', '재건축', '재개발', '주택', '전세', '임대', '부동산', '공시가격', '주거'];
const MOLIT = 'https://www.molit.go.kr';
const MOLIT_LIST = `${MOLIT}/USR/NEWS/m_71/lst.jsp?lcmspage=`;
const MOLIT_VIEW = `${MOLIT}/USR/NEWS/m_71/dtl.jsp?lcmspage=1&id=`;

// 국토부는 첫 요청에 쿠키(TMOSHCooKie)를 주고 같은 주소로 307 을 보낸다 (12/12~).
// fetch 는 쿠키를 저장하지 않아 'redirect count exceeded' → 받은 쿠키를 다음 요청에 실어 보낸다.
const molitCookies = new Map<string, string>();
async function molitFetch(url: string, timeoutMs = 20_000): Promise<Response> {
  let cur = url;
  for (let hop = 0; hop < 5; hop++) {
    const cookie = [...molitCookies].map(([k, v]) => `${k}=${v}`).join('; ');
    const res = await fetch(cur, {
      headers: { 'User-Agent': UA, ...(cookie ? { Cookie: cookie } : {}) },
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    });
    for (const sc of res.headers.getSetCookie()) {
      const [kv] = sc.split(';');
      const i = kv.indexOf('=');
      if (i > 0) molitCookies.set(kv.slice(0, i).trim(), kv.slice(i + 1).trim());
    }
    const loc = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && loc) {
      cur = new URL(loc, cur).toString();
      continue;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
    return res;
  }
  throw new Error(`국토부 리디렉션 반복: ${url}`);
}

/** 국토부 보도자료 목록에서 '주택토지' 분야만 */
export function parseMolitList(html: string): SourceCandidate[] {
  const d = new JSDOM(html).window.document;
  const out: SourceCandidate[] = [];
  for (const tr of d.querySelectorAll('tr')) {
    const field = tr.querySelector('.bd_field')?.textContent?.trim();
    const a = tr.querySelector('a[href*="dtl.jsp"]');
    const id = (a?.getAttribute('href') ?? '').match(/id=(\d+)/)?.[1];
    if (!a || !id || field !== '주택토지') continue;
    const title = (a.textContent ?? '').replace(/\s+/g, ' ').trim();
    const date = tr.querySelector('.bd_date')?.textContent?.trim() ?? null;
    out.push({ newsId: `molit-${id}`, title, date, dept: '국토교통부', url: MOLIT_VIEW + id });
  }
  return out;
}

export async function collectRealEstateCandidates(maxAgeDays = 21, now = new Date()): Promise<SourceCandidate[]> {
  const cutoff = new Date(now.getTime() - maxAgeDays * 86400_000).toISOString().slice(0, 10);
  const all = new Map<string, SourceCandidate>();
  for (let page = 1; page <= 5; page++) {
    try {
      const list = parseMolitList(await (await molitFetch(MOLIT_LIST + page)).text());
      for (const c of list) if (c.date && c.date >= cutoff) all.set(c.newsId, c);
    } catch (err) {
      console.warn(`[naver-sources] 국토부 목록 ${page}쪽 실패: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  for (const c of await collectCandidates(maxAgeDays, now, RE_SEARCH_WORDS)) all.set(c.newsId, c);
  return [...all.values()];
}

/** 국토부 보도자료 본문은 첨부 PDF 에만 있다 → '보도자료' PDF 를 받아 pdftotext 로 뽑는다 */
async function fetchMolit(c: SourceCandidate): Promise<SourceArticle> {
  const html = await (await molitFetch(c.url)).text();
  const d = new JSDOM(html).window.document;
  const title = c.title || d.querySelector('meta[property="og:title"]')?.getAttribute('content') || d.title || '';
  const links = [...d.querySelectorAll('a[href]')]
    .map((a) => ({ href: a.getAttribute('href') ?? '', name: `${a.getAttribute('title') ?? ''} ${a.textContent ?? ''} ${decodeURIComponent((a.getAttribute('href') ?? '').replace(/\+/g, ' '))}` }))
    .filter((l) => /DWN\.jsp|Download/i.test(l.href) && /\.pdf/i.test(l.name));
  const pick = links.find((l) => /보도자료/.test(l.name) && !/인포그래픽|브리핑문/.test(l.name)) ?? links.find((l) => !/인포그래픽/.test(l.name));
  if (!pick) throw new Error(`보도자료 PDF 없음: ${c.url}`);
  const res = await molitFetch(new URL(pick.href, MOLIT).toString(), 60_000);
  const tmp = path.join(os.tmpdir(), `molit-${process.pid}-${Date.now()}.pdf`);
  fs.writeFileSync(tmp, Buffer.from(await res.arrayBuffer()));
  try {
    const text = execFileSync('/opt/homebrew/bin/pdftotext', ['-enc', 'UTF-8', tmp, '-'], { encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 });
    const body = text.replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n').trim();
    if (body.length < 300) throw new Error(`PDF 본문이 너무 짧음 (${body.length}자)`);
    return { ...c, title, body: body.slice(0, 8000) };
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}
