/**
 * 네이버 블로그 계정 현황 수집 (로그인 프로필 사용): 서로이웃 신청, 나를 추가한 이웃, 최근 댓글, 방문 통계.
 *
 * 왜: 매일 08:00 브리핑(briefing.ts)에 넣는다. 08:00은 아침 발행(07:30~09:15)이 프로필을 쓰는 시간이라
 *     새벽 원고 생성 뒤(run.sh generate)에 미리 모아 ~/naver-blog-data/account-snapshot.json 에 둔다 (2026-12-15).
 * - 읽기만 한다. 신청 수락·거절, 이웃·댓글 삭제는 하지 않는다.
 * - 발행 스크립트가 실행 중이면(프로필 잠김) 건너뛴다.
 * - 직전 수집분을 prev 로 남겨 브리핑에서 새로 생긴 항목을 가려낸다.
 */
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium, type Frame, type Page } from 'playwright-core';
import { kstDate } from './lib/queue';

export const SNAPSHOT_PATH = path.join(os.homedir(), 'naver-blog-data', 'account-snapshot.json');
const PROFILE = path.join(os.homedir(), '.naver-blog-profile');
const BLOG_ID = process.env.NAVER_BLOG_ID ?? 'apt_signal';

export interface AccountSnapshot {
  at: string; // ISO
  date: string; // 수집한 날 (KST)
  invites: { id: string; text: string }[]; // 받은 서로이웃 신청
  followers: { id: string; name: string; date: string }[]; // 나를 추가한 이웃
  comments: { key: string; id: string; nick: string; post: string; text: string; date: string }[]; // 최근 댓글
  stats?: {
    day: string; // 통계 기준일 (어제)
    cv: number; // 어제 조회수
    cvTrend: { date: string; cv: number }[]; // 최근 15일
    likes?: number;
    referers: { name: string; cv: number; pct: number }[];
    queries: string[]; // 어제 검색 유입 검색어
    posts?: { logNo: string; cv: number; title: string }[]; // 어제 글별 조회수 (PC·모바일 합산 순위표)
  };
  prev?: Omit<AccountSnapshot, 'prev'>;
}

async function frameOf(page: Page, url: string, frameKey: string): Promise<Frame> {
  await page.goto(url, { waitUntil: 'networkidle', timeout: 30_000 });
  await page.waitForTimeout(2000);
  const f = page.frames().find((x) => x.url().includes(frameKey));
  if (!f) throw new Error(`프레임 없음: ${frameKey}`);
  return f;
}

async function main() {
  try {
    execSync('pgrep -f "naver/publish.ts"', { stdio: 'ignore' });
    console.log('[naver-account] 발행 실행 중(프로필 사용 중) → 건너뜀');
    return;
  } catch {
    /* 실행 중 아님 */
  }
  const yesterday = kstDate(new Date(Date.now() - 86_400_000));
  const ctx = await chromium.launchPersistentContext(PROFILE, { channel: 'chrome', headless: true, locale: 'ko-KR' });
  let snap: AccountSnapshot;
  try {
    // tsx(esbuild)가 브라우저로 넘기는 함수 안 이름 붙은 화살표 함수에 __name() 을 끼워 넣는다 → 페이지에 빈 도우미를 둔다
    await ctx.addInitScript('window.__name = (f) => f;');
    const page = ctx.pages()[0] ?? (await ctx.newPage());
    page.setDefaultTimeout(15_000);
    const admin = `https://admin.blog.naver.com/${BLOG_ID}`;

    const fi = await frameOf(page, `${admin}/buddy/relation`, 'BuddyInviteReceivedManage');
    const invites = await fi.$$eval('input[name=targetBlogId]', (es) =>
      es.map((e) => ({ id: (e as HTMLInputElement).value, text: (e.closest('tr')?.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 150) })),
    );

    const fm = await frameOf(page, `${admin}/buddy/me`, 'BuddyMeManage');
    const followers = await fm.$$eval('input[name=targetBlogId]', (es) =>
      es.map((e) => {
        const tr = e.closest('tr')!;
        return {
          id: (e as HTMLInputElement).value,
          name: (tr.querySelector('td.buddy')?.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 80),
          date: (tr.querySelector('td.date')?.textContent ?? '').trim(),
        };
      }),
    );

    const fc = await frameOf(page, `${admin}/userfilter/commentlist`, 'AdminNaverCommentManageView');
    const comments = await fc.$$eval('input[name=commentKey]', (es) =>
      es.slice(0, 20).map((e) => {
        const tr = e.closest('tr')!;
        const t = (sel: string) => (tr.querySelector(sel)?.textContent ?? '').replace(/\s+/g, ' ').trim();
        const dateSpans = [...tr.querySelectorAll('p.desc1:last-of-type span')].map((s) => s.textContent?.trim() ?? '');
        return {
          key: (e as HTMLInputElement).value,
          id: t('._writerId'),
          nick: t('._writerNickname'),
          post: t('._titleContents').replace(/^\[글\]\s*/, '').slice(0, 60),
          text: t('._replyRealContents').slice(0, 200),
          date: dateSpans.join(' '),
        };
      }),
    );

    let stats: AccountSnapshot['stats'];
    try {
      const H = { Referer: 'https://admin.blog.naver.com/' };
      const get = async (u: string) => {
        const r = await ctx.request.get(`https://blog.stat.naver.com/api/blog/${u}&exclude=`, { headers: H });
        if (!r.ok()) throw new Error(`통계 ${r.status()} ${u}`);
        return (await r.json()).result.statDataList as { dataId: string; data: any }[];
      };
      const cvList = await get(`daily/cv?timeDimension=DATE&startDate=${yesterday}`);
      const rows = cvList.find((d) => d.dataId === 'cv')!.data.rows;
      const cvTrend = (rows.date as string[]).map((date, i) => ({ date, cv: rows.cv[i] as number })).reverse();
      const dash = cvList.find((d) => d.dataId === 'dashboard')?.data.value;
      const ref = await get(`user/referer/total?timeDimension=DATE&startDate=${yesterday}`);
      const rt = ref.find((d) => d.dataId === 'refererTotal')?.data.rows ?? { referrerDomain: [], cv: [], cv_p: [] };
      const rd = ref.find((d) => d.dataId === 'refererDetail')?.data.rows ?? { searchQuery: [] };
      let posts: { logNo: string; cv: number; title: string }[] | undefined;
      try {
        const rk = (await get(`rank/cvContentPc?timeDimension=DATE&startDate=${yesterday}`)).find((d) => d.dataId === 'rankCv')?.data.rows;
        posts = ((rk?.uri ?? []) as string[]).map((u, i) => ({ logNo: u.replace(/\/$/, '').split('/').pop()!, cv: rk.cv[i], title: rk.title[i] }));
      } catch (err) {
        console.warn(`[naver-account] 글별 조회수 실패: ${err instanceof Error ? err.message : String(err)}`);
      }
      stats = {
        posts,
        day: yesterday,
        cv: cvTrend.find((x) => x.date === yesterday)?.cv ?? 0,
        cvTrend,
        likes: dash?.dailyLike,
        referers: (rt.referrerDomain as string[]).map((name, i) => ({ name, cv: rt.cv[i], pct: Math.round(rt.cv_p[i] * 10) / 10 })),
        queries: (rd.searchQuery as string[]).filter(Boolean).slice(0, 20),
      };
    } catch (err) {
      console.warn(`[naver-account] 통계 수집 실패: ${err instanceof Error ? err.message : String(err)}`);
    }
    snap = { at: new Date().toISOString(), date: kstDate(), invites, followers, comments, stats };
  } finally {
    await ctx.close();
  }

  let prev: AccountSnapshot | undefined;
  try {
    prev = JSON.parse(fs.readFileSync(SNAPSHOT_PATH, 'utf8'));
  } catch {
    /* 첫 수집 */
  }
  // 같은 날 다시 수집하면 비교 기준(prev)은 전날 것을 유지한다
  const base = prev && prev.date === snap.date ? prev.prev : prev;
  if (base) {
    const { prev: _drop, ...flat } = base as AccountSnapshot;
    snap.prev = flat;
  }
  fs.mkdirSync(path.dirname(SNAPSHOT_PATH), { recursive: true });
  fs.writeFileSync(SNAPSHOT_PATH, JSON.stringify(snap, null, 2));
  console.log(
    `[naver-account] 신청 ${snap.invites.length}, 나를 추가한 이웃 ${snap.followers.length}, 댓글 ${snap.comments.length}, 어제 조회수 ${snap.stats?.cv ?? '?'}`,
  );
}

main().catch((err) => {
  console.error(`[naver-account] 실패 ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
