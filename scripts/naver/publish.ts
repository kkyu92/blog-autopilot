// 네이버 블로그 발행: naver_queue 의 오늘 슬롯 원고 1편을 스마트에디터 ONE 으로 입력·발행·점검한다.
// 실행: launchd com.user.naver-publish-am (07:30) / -pm (18:00). caffeinate -i 로 감싸서 실행.
// 수동: tsx scripts/naver/publish.ts --slot=am [--id=N] [--no-wait] [--stop-before-publish] [--visibility=private|public]
// 설계: docs/designs/naver-blog-automation.md
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium, type BrowserContext, type Frame, type Page, type Response } from 'playwright-core';
import { alert } from './lib/alert';
import {
  expireStale, getRow, kstDate, rowForSlot, rowsInStatus, updateRow,
  type NaverQueueRow, type NaverSlot,
} from './lib/queue';
import { countTag, imageMarkers, normalizeSizes, spaceParagraphs, styleTables } from './lib/draft';

// 12/10 dizzzdevil 탈퇴 → 당분간 apt_signal 블로그(부동산 글과 공존)에서 발행. 2027-01 이후 새 아이디(sik2eee)로 이전 예정.
const BLOG_ID = process.env.NAVER_BLOG_ID ?? 'apt_signal';
const PROFILE = path.join(os.homedir(), '.naver-blog-profile');
const SHOT_DIR = path.join(os.homedir(), 'naver-blog-data', 'shots');
// 무작위 대기 상한: 재시도 10분을 더해도 창(am 07:30~09:30, noon 12:00~13:30, pm 18:00~20:00, night 21:00~22:40) 안에 들어가게
const MAX_WAIT_MIN: Record<NaverSlot, number> = { am: 105, noon: 75, pm: 105, night: 80 };
const RETRY_DELAY_MS = Number(process.env.NAVER_RETRY_DELAY_MS ?? 10 * 60_000);

const argv = process.argv.slice(2);
const arg = (n: string) => argv.find((a) => a.startsWith(`--${n}=`))?.split('=')[1];
const flag = (n: string) => argv.includes(`--${n}`);

/** 사람 손이 필요한 상태 (로그인 풀림, 추가 인증, 제재 등). 재시도하지 않는다. */
class StopError extends Error {}
/** 최종 발행 버튼을 누른 뒤의 실패. 재시도하지 않고 중복 확인만 한다. */
class PostClickError extends Error {}

const log = (...a: unknown[]) => console.log(`[naver-publish ${new Date().toISOString().slice(11, 19)}]`, ...a);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function shot(page: Page, name: string): Promise<string> {
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  const f = path.join(SHOT_DIR, `${kstDate()}-${name}-${Date.now()}.png`);
  await page.screenshot({ path: f, fullPage: false }).catch(() => {});
  return f;
}

function normTitle(s: string): string {
  return s.replace(/\s+/g, '').replace(/[^\p{L}\p{N}]/gu, '');
}

async function openContext(headless: boolean): Promise<BrowserContext> {
  return chromium.launchPersistentContext(PROFILE, {
    channel: 'chrome',
    headless,
    viewport: { width: 1400, height: 1000 },
    locale: 'ko-KR',
    permissions: ['clipboard-read', 'clipboard-write'],
  });
}

async function assertLoggedIn(ctx: BrowserContext) {
  const cookies = await ctx.cookies('https://naver.com');
  if (!cookies.some((c) => c.name === 'NID_AUT')) throw new StopError('NID_AUT 쿠키 없음 (로그아웃 상태). 사용자 재로그인 필요');
}

async function assertNotBlocked(page: Page) {
  const url = page.url();
  if (/nid\.naver\.com/.test(url)) throw new StopError(`로그인/추가 인증 화면으로 이동: ${url}`);
  const body = (await page.locator('body').innerText().catch(() => '')).slice(0, 3000);
  if (/보안\s*문자|자동입력\s*방지|이용\s*제한|이용이\s*제한|일시적으로\s*제한/.test(body)) {
    throw new StopError('보안 문자 또는 이용 제한 안내가 보임');
  }
}

/** 로그인 프로필로 최근 글 목록(비공개 포함)을 읽어 {title, logNo} 반환 */
// PC 용 PostTitleListAsync 는 글이 0편일 때 resultCode E 를 돌려줘 오류와 구분이 안 되므로 모바일 API 를 쓴다.
async function recentPosts(page: Page): Promise<{ title: string; logNo: string }[]> {
  const p = await page.context().newPage();
  try {
    await p.goto(`https://m.blog.naver.com/${BLOG_ID}`, { waitUntil: 'domcontentloaded' });
    const url = `https://m.blog.naver.com/api/blogs/${BLOG_ID}/post-list?categoryNo=0&itemCount=30&page=1`;
    const json = await p.evaluate(async (u) => (await fetch(u, { credentials: 'include' })).json(), url);
    if (!json?.isSuccess) throw new Error(`글 목록 API 실패: ${JSON.stringify(json).slice(0, 200)}`);
    return (json.result?.items ?? []).map((it: Record<string, unknown>) => ({
      logNo: String(it.logNo),
      title: String(it.titleWithInspectMessage ?? it.title ?? ''),
    }));
  } finally {
    await p.close();
  }
}

async function findExisting(page: Page, title: string): Promise<string | null> {
  const posts = await recentPosts(page);
  const t = normTitle(title);
  return posts.find((p) => normTitle(p.title) === t)?.logNo ?? null;
}

async function editorFrame(page: Page): Promise<Frame> {
  await page.goto(`https://blog.naver.com/${BLOG_ID}?Redirect=Write`, { waitUntil: 'domcontentloaded' });
  await assertNotBlocked(page);
  const deadline = Date.now() + 30_000;
  let f: Frame | undefined;
  while (Date.now() < deadline) {
    f = page.frames().find((x) => x.name() === 'mainFrame');
    if (f && (await f.locator('.se-title-text').count().catch(() => 0))) break;
    await sleep(1000);
  }
  if (!f || !(await f.locator('.se-title-text').count())) {
    await assertNotBlocked(page);
    throw new Error('30초 안에 에디터 제목 칸이 보이지 않음');
  }
  await sleep(1500);
  // 임시저장 복원 확인창 → 취소, 도움말 패널 → 닫기
  const pop = f.locator('.se-popup-alert-confirm');
  if ((await pop.count()) && (await pop.first().isVisible())) {
    log('임시저장 복원 창 → 취소');
    await pop.first().locator('.se-popup-button-cancel').click();
    await sleep(800);
  }
  const help = f.locator('.se-help-panel-close-button');
  if ((await help.count()) && (await help.first().isVisible())) await help.first().click();
  return f;
}

async function setQuoteLayout(page: Page, f: Frame, idx: number, layout: string) {
  const q = f.locator('.se-components-wrap .se-component.se-quotation').nth(idx);
  await q.scrollIntoViewIfNeeded();
  await q.click({ position: { x: 6, y: 6 } });
  await sleep(400);
  const btn = f.locator(`button[data-name="quotation-layout"][data-value="${layout}"]:visible`).first();
  await btn.click();
  await sleep(400);
  const cls = (await q.getAttribute('class')) ?? '';
  if (!cls.includes(`se-l-${layout}`)) throw new Error(`인용구 ${idx + 1} 모양 변환 실패 (${layout}): ${cls}`);
}

async function uploadImage(page: Page, f: Frame, n: number, file: string) {
  const before = await f.locator('.se-components-wrap .se-component.se-image').count();
  const [fc] = await Promise.all([
    page.waitForEvent('filechooser', { timeout: 15_000 }),
    f.locator('button.se-image-toolbar-button').first().click(),
  ]);
  await fc.setFiles(file);
  const deadline = Date.now() + 60_000;
  let srcs: string[] = [];
  while (Date.now() < deadline) {
    srcs = await f
      .locator('.se-components-wrap .se-component.se-image img')
      .evaluateAll((els) => els.map((e) => (e as HTMLImageElement).src));
    // data:image/svg 는 화면 밖 이미지의 지연 로딩 자리표시라 업로드 중으로 보지 않는다
    const pending = srcs.filter((u) => !u || u.startsWith('blob:'));
    if (srcs.length > before && !pending.length) {
      await sleep(800);
      return;
    }
    await sleep(1000);
  }
  throw new Error(`이미지 ${n} 업로드가 60초 안에 끝나지 않음 (img ${srcs.length}개, 이전 ${before}개: ${srcs.map((u) => u.slice(0, 50)).join(' , ')})`);
}

async function pasteHtml(page: Page, html: string) {
  await page.evaluate(async (h) => {
    await navigator.clipboard.write([
      new ClipboardItem({
        'text/html': new Blob([h], { type: 'text/html' }),
        'text/plain': new Blob([h.replace(/<[^>]*>/g, ' ')], { type: 'text/plain' }),
      }),
    ]);
  }, html);
  await page.keyboard.press('Meta+V');
  await sleep(2500);
}

/** 커서를 본문 맨 끝 빈 문단으로 옮긴다 (이미지 업로드 뒤 다음 글을 이어 붙이기 위해) */
async function caretToEnd(page: Page, f: Frame) {
  const last = f.locator('.se-components-wrap > .se-component').last();
  const isText = ((await last.getAttribute('class')) ?? '').includes('se-text');
  if (isText) {
    await last.locator('.se-text-paragraph').last().click();
    await page.keyboard.press('Meta+ArrowDown');
  } else {
    // 마지막이 이미지면 아래 '본문 추가' 영역을 눌러 새 문단을 만든다
    const add = f.locator('button.se-canvas-bottom-button, .se-canvas-bottom');
    if (await add.count()) await add.first().click();
    else {
      await last.click();
      await page.keyboard.press('ArrowDown');
    }
  }
  await sleep(300);
}

/**
 * 원고를 이미지 표식에서 잘라 "글 붙여넣기 → 이미지 올리기" 순서로 넣는다.
 * (표식을 붙여넣고 나중에 키로 지우는 방식은 에디터 재렌더링 때 글자가 되살아나 쓰지 않는다.)
 */
async function fillEditor(page: Page, f: Frame, row: NaverQueueRow) {
  await f.locator('.se-title-text').first().click();
  await page.keyboard.insertText(row.title);
  await sleep(300);
  await f.locator('.se-components-wrap .se-component.se-text .se-text-paragraph').first().click();

  const images = JSON.parse(row.images) as string[];
  const parts = row.content_html.split(/<p>\s*\[\[IMG:(\d+)\]\]\s*<\/p>/);
  // split 결과: [html, n, html, n, html ...]
  for (let k = 0; k < parts.length; k++) {
    if (k % 2 === 1) {
      const n = Number(parts[k]);
      await uploadImage(page, f, n, images[n - 1]);
      await caretToEnd(page, f);
    } else if (parts[k].trim()) {
      await pasteHtml(page, spaceParagraphs(styleTables(normalizeSizes(parts[k]))));
    }
  }
  await sleep(1500);

  if (await f.locator('.se-components-wrap', { hasText: '[[IMG:' }).count()) {
    throw new Error('이미지 표식 글자가 본문에 남음');
  }
  const imgCount = await f.locator('.se-components-wrap .se-component.se-image').count();
  if (imgCount !== imageMarkers(row.content_html).length) {
    throw new Error(`이미지 ${imgCount}장, 원고 ${imageMarkers(row.content_html).length}장`);
  }

  // 인용구: 원고 순서 그대로 들어온다. 첫 번째 = 요약 상자(postit), 나머지 = 소제목(세로줄)
  const expectQuotes = countTag(row.content_html, 'blockquote');
  const quotes = await f.locator('.se-components-wrap .se-component.se-quotation').count();
  if (quotes !== expectQuotes) throw new Error(`붙여넣은 인용구 ${quotes}개, 원고 ${expectQuotes}개`);
  await setQuoteLayout(page, f, 0, 'quotation_postit');
  for (let i = 1; i < quotes; i++) await setQuoteLayout(page, f, i, 'quotation_line');

  const tables = await f.locator('.se-components-wrap .se-component.se-table').count();
  const expectTables = countTag(row.content_html, 'table');
  if (tables !== expectTables) throw new Error(`붙여넣은 표 ${tables}개, 원고 ${expectTables}개`);
}

async function openPublishLayer(page: Page, f: Frame, row: NaverQueueRow, visibility: string) {
  await f.locator('button[class*="publish_btn"]').first().click();
  const layer = f.locator('[class*="layer_popup"][class*="is_show"]').first();
  await layer.waitFor({ state: 'visible', timeout: 10_000 });

  // 카테고리
  const catBtn = layer.locator('button[class*="selectbox_button"]').first();
  // 하위 카테고리는 버튼 글자가 "하위 카테고리\n재건축·정비사업" 처럼 앞에 안내 문구가 붙는다 → 마지막 줄만 비교
  const catName = async () => (await catBtn.innerText()).split('\n').map((s) => s.trim()).filter(Boolean).pop() ?? '';
  const curCat = await catName();
  if (curCat !== row.category) {
    await catBtn.click();
    await sleep(500);
    const opt = f.locator(`[class*="option_list"] :text-is("${row.category}"), [class*="selectbox_list"] :text-is("${row.category}")`).first();
    if (!(await opt.count())) {
      // 목록 구조가 바뀐 경우: 보이는 요소 중 텍스트 일치 항목
      await f.getByText(row.category, { exact: true }).last().click();
    } else {
      await opt.click();
    }
    await sleep(500);
    const now = await catName();
    if (now !== row.category) throw new Error(`카테고리 선택 실패: ${now}`);
  }

  // 공개 설정
  await layer.locator(`label[for="${visibility === 'public' ? 'open_public' : 'open_private'}"]`).click();

  // 태그: 기본 추천 태그(#첫글 등)를 빈 입력칸 Backspace 로 지운 뒤 입력
  const tags = (JSON.parse(row.tags) as string[]).map((t) => t.replace(/^#/, '').replace(/\s+/g, '')).slice(0, 10);
  const tagInput = layer.locator('#tag-input');
  const tagArea = tagInput.locator('xpath=ancestor::div[contains(@class,"tag")][1]');
  const tagText = async () => ((await tagArea.innerText().catch(() => '')) || '').replace(/\s+/g, ' ');
  await tagInput.click();
  for (let i = 0; i < 5 && (await tagText()).includes('#'); i++) {
    await page.keyboard.press('Backspace');
    await sleep(200);
  }
  for (const t of tags) {
    await tagInput.click();
    await page.keyboard.insertText(t);
    await page.keyboard.press('Enter');
    await sleep(200);
  }
  const finalTags: string[] = (await tagText()).match(/#[^\s#]+/g) ?? [];
  log(`태그 ${finalTags.length}개: ${finalTags.join(' ')}`);
  if (finalTags.includes('#첫글')) throw new Error('기본 태그 #첫글 이 지워지지 않음');

  // 공개 글은 검색 허용이 켜져 있어야 한다
  if (visibility === 'public') {
    const search = layer.locator('#publish-option-search');
    if (!(await search.isChecked())) await layer.locator('label[for="publish-option-search"]').click();
    if (!(await search.isChecked())) throw new Error('검색 허용을 켜지 못함');
  }

  // 발행 시간: 현재
  await layer.locator('label[for="radio_time1"]').click();
  return layer;
}

async function readLogNo(page: Page): Promise<string | null> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    for (const u of [page.url(), ...page.frames().map((x) => x.url())]) {
      const m = u.match(/[?&]logNo=(\d+)/) ?? u.match(new RegExp(`/${BLOG_ID}/(\\d{9,})`));
      if (m) return m[1];
    }
    await sleep(1000);
  }
  return null;
}

/**
 * 발행 버튼을 누른 뒤 네이버가 돌려준 응답과 화면 안내 문구를 모은다.
 * 왜: 12/29 #44 는 발행 창만 닫히고 글이 올라가지 않았는데, 남은 기록이 없어 원인을 알 수 없었다 (#554).
 */
function tracePublish(page: Page, f: Frame) {
  const posts: string[] = [];
  const notices = new Set<string>();
  const onResponse = (res: Response) => {
    const req = res.request();
    if (req.method() !== 'POST' || !/\/\/blog\.naver\.com\//.test(res.url())) return;
    const name = new URL(res.url()).pathname;
    res.text().then((t) => t, () => '').then((body) => {
      posts.push(`${res.status()} ${name} ${body.replace(/\s+/g, ' ').slice(0, 200)}`);
    });
  };
  page.on('response', onResponse);
  const readNotices = async () => {
    const texts = await f
      .locator('[class*="se-popup-alert"]:visible, [class*="toast"]:visible, [role="alert"]:visible')
      .allInnerTexts()
      .catch(() => [] as string[]);
    for (const t of texts) if (t.trim()) notices.add(t.replace(/\s+/g, ' ').trim().slice(0, 150));
  };
  return {
    /** ms 동안 0.5초 간격으로 안내 문구를 읽는다 (잠깐 떴다 사라지는 문구 대비) */
    async watch(ms: number) {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        await readNotices();
        await sleep(500);
      }
    },
    async summary(): Promise<string> {
      await readNotices();
      page.off('response', onResponse);
      const parts = [
        `안내 문구: ${notices.size ? [...notices].join(' / ') : '없음'}`,
        `발행 요청 응답: ${posts.length ? posts.slice(-5).join(' || ') : '없음'}`,
      ];
      return parts.join('\n').slice(0, 1200);
    },
  };
}

/** 발행된 글 화면 점검: 세로줄 인용구 수 = 소제목 수, 표 수 일치, 이미지 수 이상 */
async function verify(ctx: BrowserContext, row: NaverQueueRow, logNo: string, visibility: string): Promise<string[]> {
  const expectHeads = countTag(row.content_html, 'blockquote') - 1;
  const expectTables = countTag(row.content_html, 'table');
  const expectImages = imageMarkers(row.content_html).length;
  let browser = null;
  let page: Page;
  if (visibility === 'public') {
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    page = await (await browser.newContext({ locale: 'ko-KR', viewport: { width: 420, height: 900 } })).newPage();
  } else {
    page = await ctx.newPage();
  }
  try {
    await page.goto(`https://m.blog.naver.com/${BLOG_ID}/${logNo}`, { waitUntil: 'networkidle' });
    await sleep(2000);
    const root = page.locator('.se-main-container').first();
    const heads = await root.locator('.se-component.se-quotation.se-l-quotation_line').count();
    const tables = await root.locator('.se-component.se-table').count();
    const images = await root.locator('.se-component.se-image').count();
    const noBorder = await root.locator('.se-component.se-table td').evaluateAll(
      (tds) => tds.filter((td) => getComputedStyle(td).borderTopStyle === 'none').length,
    );
    const errs: string[] = [];
    if (noBorder) errs.push(`선 없는 표 칸 ${noBorder}개`);
    if (heads !== expectHeads) errs.push(`소제목 ${heads}/${expectHeads}`);
    if (tables !== expectTables) errs.push(`표 ${tables}/${expectTables}`);
    if (images < expectImages) errs.push(`이미지 ${images}/${expectImages}`);
    if ((await root.innerText()).includes('[[IMG:')) errs.push('이미지 표식 글자 남음');
    log(`점검 소제목 ${heads}/${expectHeads}, 표 ${tables}/${expectTables}, 이미지 ${images}/${expectImages}`);
    return errs;
  } finally {
    if (browser) await browser.close();
    else await page.close();
  }
}

async function attempt(ctx: BrowserContext, page: Page, row: NaverQueueRow, visibility: string): Promise<string> {
  await assertLoggedIn(ctx);
  const f = await editorFrame(page);
  const existing = await findExisting(page, row.title);
  if (existing) {
    log(`같은 제목 글이 이미 있음 (logNo ${existing}) → 재발행하지 않음`);
    return existing;
  }
  await fillEditor(page, f, row);
  const layer = await openPublishLayer(page, f, row, visibility);
  if (flag('stop-before-publish')) {
    const s = await shot(page, `prepublish-${row.id}`);
    log(`--stop-before-publish: 발행 직전에서 멈춤. 화면 ${s}`);
    throw new StopError('stop-before-publish');
  }
  updateRow(row.id, { status: 'publishing' });
  const trace = tracePublish(page, f);
  await layer.locator('button[class*="confirm_btn"]').click();
  await trace.watch(3000);
  log(`발행 클릭 3초 뒤 화면: ${await shot(page, `afterclick-${row.id}`)} url=${page.url()}`);
  try {
    const logNo = await readLogNo(page);
    if (logNo) return logNo;
    await sleep(3000);
    const found = await findExisting(page, row.title);
    if (found) return found;
    throw new Error('발행 후 logNo 를 읽지 못함');
  } catch (err) {
    const detail = await trace.summary().catch(() => '');
    log(`발행 버튼 이후 실패 기록\n${detail}`);
    throw new PostClickError(`${err instanceof Error ? err.message : String(err)}\n${detail}`);
  }
}

async function recoverPublishing(page: Page) {
  for (const r of rowsInStatus('publishing')) {
    const logNo = await findExisting(page, r.title).catch(() => null);
    if (logNo) {
      updateRow(r.id, { status: 'published', log_no: logNo, error: 'recovered from publishing' });
      log(`#${r.id} publishing → published (logNo ${logNo}) 복구`);
    } else {
      updateRow(r.id, { status: 'failed', error: 'publishing 상태로 남았고 글 목록에 없음' });
      log(`#${r.id} publishing → failed`);
    }
  }
}

async function main() {
  const slot = (arg('slot') ?? '') as NaverSlot;
  if (!['am', 'noon', 'pm', 'night'].includes(slot) && !arg('id')) throw new Error('--slot=am|noon|pm|night 또는 --id=N 필요');
  const visibility = arg('visibility') ?? process.env.NAVER_VISIBILITY ?? 'private';
  const today = kstDate();

  const expired = expireStale(today);
  if (expired) log(`어제 이전 ready ${expired}건 → expired`);

  const row = arg('id') ? getRow(Number(arg('id'))) : rowForSlot(today, slot);
  if (!row) {
    // 설정된 슬롯(NAVER_SLOTS)이 아니면 원고가 없는 게 정상 → 알림 없이 종료
    const active = (process.env.NAVER_SLOTS ?? 'am,pm').split(',').map((x) => x.trim());
    if (!active.includes(slot)) {
      log(`${slot} 슬롯은 NAVER_SLOTS(${active.join(',')})에 없음 → 건너뜀`);
      return;
    }
    await alert(`${slot} 슬롯 원고 없음`, `${today} ${slot} 슬롯에 ready 원고가 없습니다. naver-generate 로그(~/logs/naver-generate.log)를 확인하세요.`);
    log('원고 없음 → 건너뜀');
    return;
  }
  if (row.status !== 'ready') {
    log(`#${row.id} 상태 ${row.status} → 발행하지 않음`);
    return;
  }

  if (!flag('no-wait')) {
    const min = Math.floor(Math.random() * (MAX_WAIT_MIN[slot] + 1));
    log(`무작위 대기 ${min}분`);
    await sleep(min * 60_000);
  }

  const ctx = await openContext(false);
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  // beforeunload(작성 중 페이지 이탈 확인)은 수락해야 재시도 때 에디터를 다시 열 수 있다
  page.on('dialog', (d) => {
    log(`dialog(${d.type()}): ${d.message()}`);
    (d.type() === 'beforeunload' ? d.accept() : d.dismiss()).catch(() => {});
  });
  try {
    await page.goto(`https://blog.naver.com/${BLOG_ID}`, { waitUntil: 'domcontentloaded' });
    await recoverPublishing(page);
    let logNo: string | null = null;
    for (let i = 1; i <= 2 && !logNo; i++) {
      try {
        logNo = await attempt(ctx, page, row, visibility);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const s = await shot(page, `fail-${row.id}-${i}`);
        if (err instanceof StopError) {
          if (msg === 'stop-before-publish') return;
          updateRow(row.id, { status: 'failed', error: msg });
          await alert('발행 중단 (사람 확인 필요)', `#${row.id} ${slot}\n단계: 중단\n오류: ${msg}\n화면: ${s}`);
          return;
        }
        if (err instanceof PostClickError) {
          updateRow(row.id, { status: 'verify_failed', error: msg });
          await alert('발행 버튼 이후 실패', `#${row.id} ${slot}\n오류: ${msg}\n화면: ${s}\n중복 발행을 막기 위해 재시도하지 않았습니다. 블로그 글 목록을 확인하세요.`);
          return;
        }
        log(`시도 ${i} 실패: ${msg} (화면 ${s})`);
        updateRow(row.id, { retry_count: i, error: msg });
        if (i === 2) {
          updateRow(row.id, { status: 'failed' });
          await alert('발행 실패', `#${row.id} ${slot}\n오류: ${msg}\n화면: ${s}`);
          return;
        }
        log('10분 뒤 재시도');
        await sleep(RETRY_DELAY_MS);
      }
    }
    if (!logNo) return;
    updateRow(row.id, { status: 'published', log_no: logNo, visibility, published_at: new Date().toISOString(), error: null });
    log(`#${row.id} 발행 완료 https://blog.naver.com/${BLOG_ID}/${logNo} (${visibility})`);
    const errs = await verify(ctx, row, logNo, visibility);
    if (errs.length) {
      updateRow(row.id, { status: 'verify_failed', error: errs.join(', ') });
      await alert('발행 후 점검 불일치', `#${row.id} https://blog.naver.com/${BLOG_ID}/${logNo}\n${errs.join('\n')}`);
    }
  } finally {
    await ctx.close();
  }
}

main().catch(async (err) => {
  const msg = err instanceof Error ? err.stack ?? err.message : String(err);
  console.error(`[naver-publish] FATAL ${msg}`);
  await alert('발행 스크립트 오류', msg);
  process.exit(1);
});
