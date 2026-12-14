/**
 * 네이버 검색 노출 점검: 최근 발행 글의 제목으로 네이버 블로그 검색을 해서 우리 글이 잡히는지 본다.
 *
 * 왜: 하루 4편이 네이버 기준(업계 경험치 2~3편)보다 많아 검색 누락이 생기는지 2주간 지켜보기로 했다 (2026-12-14).
 * - 발행 직후는 색인 전이라 2~8일 전 글을 매일 다시 본다. 처음 잡힌 날을 기록해 색인까지 걸리는 날수를 잰다.
 * - 12/14 첫 확인: 12/9 글까지는 노출, 12/10~12/13 글은 모두 없음 (4편 전환 12/11 이전부터라 원인 미확정).
 * - 로그인 없는 새 브라우저로 검색만 한다 (발행 프로필을 쓰지 않으므로 발행 작업과 겹쳐도 된다).
 * - 결과는 ~/naver-blog-data/search-check.json 에 최근 30일치를 쌓는다. 매일 점검(daily-check)이 읽어 보고한다.
 *
 * 사용: tsx scripts/naver/search-check.ts [--date=YYYY-MM-DD(이 발행일만)]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { kstDate, openQueueDb } from './lib/queue';

export const RESULT_PATH = path.join(os.homedir(), 'naver-blog-data', 'search-check.json');
const BLOG_ID = process.env.NAVER_BLOG_ID ?? 'apt_signal';

export interface SearchCheckEntry {
  checked: string; // 마지막 점검한 날 (KST)
  runDate: string; // 발행일
  found: number;
  total: number;
  missing: string[]; // 아직 못 찾은 글 제목
  firstSeen?: Record<string, string>; // logNo → 처음 검색에 잡힌 점검일
}

function arg(name: string): string | undefined {
  return process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
}

async function searchHit(page: import('playwright-core').Page, title: string, logNo: string): Promise<boolean> {
  await page.goto(`https://search.naver.com/search.naver?ssc=tab.blog.all&query=${encodeURIComponent(title)}`, {
    waitUntil: 'domcontentloaded',
    timeout: 30_000,
  });
  await page.waitForTimeout(2500);
  for (let i = 0; i < 3; i++) {
    await page.mouse.wheel(0, 4000);
    await page.waitForTimeout(800);
  }
  return page.$$eval('a[href]', (as, needle) => as.some((a) => (a as HTMLAnchorElement).href.includes(needle)), `${BLOG_ID}/${logNo}`);
}

async function main() {
  const today = kstDate();
  const one = arg('date');
  const dates = one ? [one] : [2, 3, 4, 5, 6, 7, 8].map((d) => kstDate(new Date(Date.now() - d * 86_400_000)));
  let history: SearchCheckEntry[] = [];
  try {
    history = JSON.parse(fs.readFileSync(RESULT_PATH, 'utf8'));
  } catch {
    /* 첫 실행 */
  }
  const db = openQueueDb();
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await (await browser.newContext({ locale: 'ko-KR' })).newPage();
    for (const runDate of dates) {
      const prev = history.find((h) => h.runDate === runDate);
      if (prev && prev.total > 0 && prev.found === prev.total) continue; // 모두 노출 확인됨
      const rows = db
        .prepare(`SELECT log_no, title FROM naver_queue WHERE run_date = ? AND status = 'published' AND log_no IS NOT NULL`)
        .all(runDate) as { log_no: string; title: string }[];
      if (rows.length === 0) continue;
      const firstSeen = { ...(prev?.firstSeen ?? {}) };
      const missing: string[] = [];
      for (const r of rows) {
        if (!firstSeen[r.log_no]) {
          if (await searchHit(page, r.title, r.log_no)) firstSeen[r.log_no] = today;
          await page.waitForTimeout(3000); // 검색 간격
        }
        if (!firstSeen[r.log_no]) missing.push(r.title);
      }
      const entry: SearchCheckEntry = { checked: today, runDate, found: rows.length - missing.length, total: rows.length, missing, firstSeen };
      history = [...history.filter((h) => h.runDate !== runDate), entry];
      console.log(`[naver-search-check] ${runDate} 발행 글 검색 노출 ${entry.found}/${entry.total}`);
    }
  } finally {
    await browser.close();
  }
  history = history.sort((a, b) => a.runDate.localeCompare(b.runDate)).slice(-30);
  fs.mkdirSync(path.dirname(RESULT_PATH), { recursive: true });
  fs.writeFileSync(RESULT_PATH, JSON.stringify(history, null, 2));
}

main().catch((err) => {
  console.error(`[naver-search-check] 실패 ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
