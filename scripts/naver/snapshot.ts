/**
 * 발행된 네이버 글을 모바일 화면으로 한 장 캡처한다 (비공개 글도 로그인 프로필로 볼 수 있음).
 * 사용: tsx scripts/naver/snapshot.ts <logNo> [출력 경로]
 *
 * 전체 페이지(fullPage)로 찍으면 모바일 흉내 화면의 상단 고정 영역 때문에 같은 구간이 되풀이되어
 * 9만 px 넘는 이미지가 나온다 (12/10 실측). 그래서 제목+본문 영역(.se-viewer 또는 .se-main-container)만 찍는다.
 */
import os from 'node:os';
import path from 'node:path';
import { chromium, devices } from 'playwright-core';

const BLOG_ID = process.env.NAVER_BLOG_ID ?? 'apt_signal';

// 크롬은 한 장 캡처 높이가 16,384px 를 넘으면 앞부분을 되풀이해 채운다 (12/11 실측: 17,956px 에서 끝에 첫 화면 반복).
// 그래서 본문 높이를 먼저 재고, 넘치면 배율(deviceScaleFactor)을 낮춰 다시 연다.
const MAX_PX = 16_000;

async function capture(logNo: string, out: string, dpr: number): Promise<number> {
  const ctx = await chromium.launchPersistentContext(path.join(os.homedir(), '.naver-blog-profile'), {
    channel: 'chrome',
    headless: true,
    locale: 'ko-KR',
    ...devices['iPhone 13'],
    deviceScaleFactor: dpr,
  });
  try {
    const page = await ctx.newPage();
    await page.goto(`https://m.blog.naver.com/${BLOG_ID}/${logNo}`, { waitUntil: 'networkidle' });
    // 지연 로딩 이미지를 모두 불러오도록 끝까지 한 번 내린다
    const h = await page.evaluate(() => document.documentElement.scrollHeight);
    for (let y = 0; y < h; y += 500) {
      await page.evaluate((v) => window.scrollTo(0, v), y);
      await page.waitForTimeout(120);
    }
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(1000);
    const target = page.locator('.se-viewer').first();
    const el = (await target.count()) ? target : page.locator('.se-main-container').first();
    const box = await el.boundingBox();
    const cssH = box?.height ?? 0;
    if (cssH * dpr > MAX_PX) return cssH; // 너무 큼 → 배율 낮춰 다시
    await el.screenshot({ path: out });
    return 0;
  } finally {
    await ctx.close();
  }
}

(async () => {
  const logNo = process.argv[2];
  if (!/^\d{9,}$/.test(logNo ?? '')) throw new Error('logNo 를 넣어 주세요');
  const out = process.argv[3] ?? path.join(os.homedir(), 'naver-blog-data', 'shots', `post-${logNo}.png`);
  const tooTall = await capture(logNo, out, 2);
  if (tooTall) await capture(logNo, out, Math.floor((MAX_PX / tooTall) * 100) / 100);
  console.log(out);
})();
