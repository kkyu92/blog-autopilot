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

const BLOG_ID = process.env.NAVER_BLOG_ID ?? 'dizzzdevilsik2eee';

(async () => {
  const logNo = process.argv[2];
  if (!/^\d{9,}$/.test(logNo ?? '')) throw new Error('logNo 를 넣어 주세요');
  const out = process.argv[3] ?? path.join(os.homedir(), 'naver-blog-data', 'shots', `post-${logNo}.png`);
  const ctx = await chromium.launchPersistentContext(path.join(os.homedir(), '.naver-blog-profile'), {
    channel: 'chrome',
    headless: true,
    locale: 'ko-KR',
    ...devices['iPhone 13'],
    deviceScaleFactor: 2,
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
    await el.screenshot({ path: out });
    console.log(out);
  } finally {
    await ctx.close();
  }
})();
