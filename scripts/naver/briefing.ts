/**
 * 매일 08:00 브리핑: 발행 결과·문제, 서로이웃 신청, 새 이웃·댓글, 방문 통계, 검색 노출을 GitHub 이슈 하나로 정리한다.
 *
 * 왜: 사용자 요청 (2026-12-15) — 매일 아침 발행이 잘됐는지, 문제는 없는지, 이웃 신청은 없는지 브리핑.
 * - 로그인 정보(이웃·댓글·통계)는 새벽 account-snapshot.ts 결과를 읽는다 (08:00은 아침 발행이 프로필을 쓰는 시간).
 * - 이슈 제목 "[브리핑] YYYY-MM-DD", 라벨 briefing. 전날 브리핑 이슈는 닫는다.
 * - 읽기만 한다. 신청 수락·거절, 차단, 삭제는 하지 않는다.
 *
 * 사용: tsx scripts/naver/briefing.ts [--dry-run(이슈 만들지 않고 출력만)]
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { kstDate, openQueueDb } from './lib/queue';
import type { AccountSnapshot } from './account-snapshot';
import { authLine, claudeAuthState } from './lib/claude-auth';

const DATA = path.join(os.homedir(), 'naver-blog-data');
const BLOG_ID = process.env.NAVER_BLOG_ID ?? 'apt_signal';
const SLOT_LABEL: Record<string, string> = { am: '07:30 생활', noon: '12:00 부동산', pm: '18:00 생활', night: '21:00 부동산' };
const SLOT_ORDER = ['am', 'noon', 'pm', 'night'];
const SPAM = /부업|수익|재테크 방|카톡|카카오톡|오픈채팅|텔레그램|문의 ?주세요|https?:\/\/|무료 ?상담|대출 ?가능/;
const MOVE_DAY = '2027-01-10'; // 새 아이디(식이 생활경제 노트) 만들 수 있는 날
const REVIEW_DAY = '2026-12-18'; // 가이드형 전환 검토일 (검색 노출 관찰 결과로 판단)

function readJson<T>(file: string): T | undefined {
  try {
    return JSON.parse(fs.readFileSync(path.join(DATA, file), 'utf8')) as T;
  } catch {
    return undefined;
  }
}

function gh(args: string[]): string {
  return execFileSync('gh', args, { cwd: path.resolve(__dirname, '../..'), encoding: 'utf8', timeout: 30_000 }).trim();
}

function shiftDate(d: string, days: number): string {
  return new Date(new Date(`${d}T12:00:00+09:00`).getTime() + days * 86_400_000).toISOString().slice(0, 10);
}

export function buildBriefing(today: string): { title: string; body: string; problems: number } {
  const y = shiftDate(today, -1);
  const db = openQueueDb();
  const lines: string[] = [];
  let problems = 0;
  const warn = (s: string) => {
    problems++;
    lines.push(`- ⚠️ ${s}`);
  };

  // 1. 네이버 발행
  type Row = { id: number; scheduled_slot: string; status: string; title: string; log_no: string | null; quality_score: number | null; error: string | null };
  const q = (date: string) =>
    (db.prepare(`SELECT id, scheduled_slot, status, title, log_no, quality_score, error FROM naver_queue WHERE run_date = ?`).all(date) as Row[]).sort(
      (a, b) => SLOT_ORDER.indexOf(a.scheduled_slot) - SLOT_ORDER.indexOf(b.scheduled_slot),
    );
  const yRows = q(y);
  const moved = (db.prepare(`SELECT COUNT(*) AS n FROM naver_queue WHERE error LIKE ?`).get(`requeue: ${y} %`) as { n: number }).n;
  const yPub = yRows.filter((r) => r.status === 'published');
  lines.push(`## 네이버 (${BLOG_ID})`, '');
  // 0. 새벽 원고 생성 인증 (12/20~12/29 로그인 만료로 9일 0편 → 만료 전에 미리 경고)
  const auth = authLine(claudeAuthState());
  let critical = false;
  if (auth.warn) {
    warn(auth.text);
    critical = true;
  } else {
    lines.push(`- ${auth.text}`);
  }
  // 원고 없는 날이 이어지면 며칠째인지 (오늘 포함)
  let emptyDays = 0;
  while (emptyDays < 30 && !(db.prepare(`SELECT 1 FROM naver_queue WHERE run_date = ? LIMIT 1`).get(shiftDate(today, -emptyDays)))) emptyDays++;
  if (emptyDays >= 2) {
    warn(`🚨 원고 ${emptyDays}일째 0편 — ~/logs/naver-generate.log 의 FATAL 확인`);
    critical = true;
  }
  lines.push('');
  lines.push(`**어제 ${y.slice(5)} 발행 ${yPub.length}/${yRows.length}**${moved ? ` (실패 ${moved}편은 다른 슬롯으로 옮김)` : ''}`);
  for (const r of yRows) {
    const mark = r.status === 'published' ? '✅' : '❌';
    const link = r.log_no ? ` — https://blog.naver.com/${BLOG_ID}/${r.log_no}` : '';
    lines.push(`- ${mark} ${SLOT_LABEL[r.scheduled_slot] ?? r.scheduled_slot} #${r.id} ${r.title}${r.quality_score ? ` (${r.quality_score}점)` : ''}${link}`);
    if (r.status !== 'published') lines.push(`  - 상태 ${r.status}: ${(r.error ?? '').replace(/\s+/g, ' ').slice(0, 160)}`);
  }
  if (yRows.length - yPub.length > 0) problems++;

  const tRows = q(today);
  const slots = (process.env.NAVER_SLOTS ?? 'am,noon,pm,night').split(',').map((s) => s.trim()).filter(Boolean);
  lines.push('', `**오늘 ${today.slice(5)} 원고 ${tRows.length}/${slots.length}**`);
  for (const r of tRows) {
    const st = r.status === 'published' ? '✅ 발행됨' : r.status === 'ready' ? '⏳ 대기' : `❌ ${r.status}`;
    lines.push(`- ${SLOT_LABEL[r.scheduled_slot] ?? r.scheduled_slot} ${st} #${r.id} ${r.title}`);
  }
  if (tRows.length < slots.length) warn(`오늘 원고 부족 ${tRows.length}/${slots.length} (~/logs/naver-generate.log)`);
  const failed = db
    .prepare(`SELECT id FROM naver_queue WHERE status = 'failed' AND run_date >= ? ORDER BY id`)
    .all(shiftDate(today, -7)) as { id: number }[];
  if (failed.length) warn(`다시 내보낼 실패 원고 ${failed.map((f) => `#${f.id}`).join(', ')} — 원인 수정 후 \`tsx scripts/naver/requeue.ts --id=N --apply\``);
  const vfail = db.prepare(`SELECT id FROM naver_queue WHERE status = 'verify_failed' AND run_date >= ?`).all(shiftDate(today, -7)) as { id: number }[];
  if (vfail.length) warn(`발행 버튼 뒤 실패 ${vfail.map((f) => `#${f.id}`).join(', ')} — 블로그 글 목록에서 실제 발행 여부 확인`);

  // 2. 검색 노출
  const sc = readJson<{ runDate: string; found: number; total: number }[]>('search-check.json');
  if (sc?.length) {
    lines.push('', `**검색 노출(발행일별)**: ${sc.slice(-7).map((h) => `${h.runDate.slice(5)} ${h.found}/${h.total}`).join(', ')}`);
  }

  // 3. 계정 현황 (새벽 수집)
  const snap = readJson<AccountSnapshot>('account-snapshot.json');
  lines.push('', '## 이웃·댓글·방문', '');
  if (!snap || snap.date !== today) {
    warn(`새벽 계정 현황 수집이 없음 (마지막 ${snap?.date ?? '없음'}) — ~/logs/naver-generate.log 의 [naver-account] 확인`);
  }
  if (snap) {
    lines.push(snap.invites.length ? `- 🔔 **서로이웃 신청 ${snap.invites.length}건**` : '- 서로이웃 신청: 없음');
    for (const i of snap.invites) lines.push(`  - ${i.id} — ${i.text}`);
    const prevF = new Set((snap.prev?.followers ?? []).map((f) => f.id));
    const newF = snap.prev ? snap.followers.filter((f) => !prevF.has(f.id)) : [];
    lines.push(`- 나를 추가한 이웃 ${snap.followers.length}명${newF.length ? `, 새로 ${newF.length}명: ${newF.map((f) => f.id).join(', ')}` : ''}`);
    const prevC = new Set((snap.prev?.comments ?? []).map((c) => c.key));
    const newC = snap.prev ? snap.comments.filter((c) => !prevC.has(c.key)) : [];
    if (newC.length) {
      lines.push(`- 💬 새 댓글 ${newC.length}건`);
      for (const c of newC) lines.push(`  - ${SPAM.test(c.text) ? '🚫 스팸 의심 ' : ''}${c.nick}(${c.id}) "${c.text.slice(0, 80)}" — ${c.post.slice(0, 30)} (${c.date})`);
    } else {
      lines.push('- 새 댓글: 없음');
    }
    const st = snap.stats;
    if (st) {
      const trend = st.cvTrend.slice(-7);
      const avg7 = Math.round(trend.reduce((s, x) => s + x.cv, 0) / Math.max(1, trend.length));
      const search = st.referers.filter((r) => r.name.includes('검색')).reduce((s, r) => s + r.pct, 0);
      lines.push(`- 어제 조회수 **${st.cv}** (최근 7일 평균 ${avg7}, 추이 ${trend.map((x) => x.cv).join('→')})${st.likes ? `, 공감 ${st.likes}` : ''}`);
      lines.push(`- 유입: 검색 ${Math.round(search)}% · ${st.referers.slice(0, 3).map((r) => `${r.name} ${r.pct}%`).join(', ')}`);
      if (st.queries.length) lines.push(`- 검색어: ${st.queries.slice(0, 6).join(' / ')}`);
      if (st.posts?.length) {
        // 자동 발행 글(naver_queue 에 logNo 있음) vs 다른 환경에서 쓴 글
        const ours = new Set((db.prepare(`SELECT log_no FROM naver_queue WHERE log_no IS NOT NULL`).all() as { log_no: string }[]).map((r) => r.log_no));
        const o = st.posts.filter((p) => ours.has(p.logNo)).reduce((s, p) => s + p.cv, 0);
        const e = st.posts.filter((p) => !ours.has(p.logNo)).reduce((s, p) => s + p.cv, 0);
        const top = st.posts.filter((p) => ours.has(p.logNo)).sort((a, b) => b.cv - a.cv)[0];
        lines.push(`- 글별 조회: 자동 발행 글 ${o} · 다른 환경 글 ${e}${top ? ` (자동 발행 최다: ${top.title.slice(0, 30)} ${top.cv})` : ''}`);
      }
    }
  }

  // 4. Blogger (01:17 실행분: 오늘 0시 KST 이후 기록)
  const bl = db
    .prepare(`SELECT niche, status FROM published_posts WHERE created_at >= ?`)
    .all(`${y} 15:00:00`) as { niche: string; status: string }[];
  const byNiche = ['AS', 'HS', 'TS'].map((n) => `${n} ${bl.filter((b) => b.niche === n && b.status === 'published').length}`);
  const blOk = bl.filter((b) => b.status === 'published').length;
  lines.push('', '## Blogger', '', `- 오늘 발행 ${blOk}/6 (${byNiche.join(', ')})`);
  if (blOk < 6) warn(`Blogger 발행 ${blOk}/6`);

  // 5. 열린 경고 이슈
  try {
    const open = JSON.parse(gh(['issue', 'list', '--state', 'open', '--label', 'naver-alert', '--json', 'number,title', '--limit', '20'])) as { number: number; title: string }[];
    if (open.length) {
      lines.push('', '## 열린 경고 이슈', '');
      for (const i of open) lines.push(`- #${i.number} ${i.title}`);
    }
  } catch {
    /* gh 없음 */
  }

  if (today >= REVIEW_DAY && today <= shiftDate(REVIEW_DAY, 3)) {
    lines.push('', '## 검토 일정', '', `- 📌 부동산 2편 중 1편 가이드형(검색어 질문에 답하는 정리 글) 전환 검토 — 검색 노출·글별 조회 결과로 판단 (12/15 결정)`);
  }
  const dday = Math.round((new Date(`${MOVE_DAY}T00:00:00+09:00`).getTime() - new Date(`${today}T00:00:00+09:00`).getTime()) / 86_400_000);
  if (dday >= 0) lines.push('', `---`, `새 아이디(식이 생활경제 노트) 만들 수 있는 날 ${MOVE_DAY}까지 D-${dday}`);

  const title = `[브리핑] ${today} ${critical ? '🚨 원고 생성 멈춤/위험 · ' : ''}${problems ? `⚠️ 확인 ${problems}건` : '이상 없음'}`;
  return { title, body: lines.join('\n'), problems };
}

function main() {
  const today = kstDate();
  const { title, body } = buildBriefing(today);
  if (process.argv.includes('--dry-run')) {
    console.log(`${title}\n\n${body}`);
    return;
  }
  const prev = JSON.parse(gh(['issue', 'list', '--state', 'open', '--label', 'briefing', '--json', 'number', '--limit', '10'])) as { number: number }[];
  const url = gh(['issue', 'create', '--title', title, '--body', body, '--label', 'briefing']);
  for (const p of prev) gh(['issue', 'close', String(p.number), '--comment', `새 브리핑: ${url}`]);
  console.log(`[naver-briefing] ${url}`);
  try {
    execFileSync('osascript', ['-e', `display notification ${JSON.stringify(title)} with title "블로그 브리핑"`]);
  } catch {
    /* 알림 실패 무시 */
  }
}

main();
