#!/usr/bin/env tsx
// scripts/daily-check.ts
// KST 07:17 cron — 오늘 6게시물 달성 검증. 부족 시 자동 보충 dispatch (fire-and-forget). RC 분석 + 리포트.
//
// flow:
//   1. 오늘 KST cron run 찾기 (auto-publish.yml, started ~6h ago)
//   2. DB count per niche
//   3. 부족 시 dispatch fill (1 slot/niche, 최대 3회) — 대기 X (단일 self-hosted runner 점유 시 fill 들이 queue stuck → timeout deadlock)
//   4. RC pattern 분석 (cron fail 시만; fill 은 익일 daily-check 에서 검증)
//   5. 결과 출력 + 이슈 생성 (불완전 시)

import { execFileSync, execSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const NICHES = ['HS', 'TS', 'AS'] as const;
export const TARGET_PER_NICHE = 2;
export const TARGET_TOTAL = 6;
const MAX_FILL_DISPATCHES = 3;

type Niche = (typeof NICHES)[number];

interface RunSummary {
  databaseId: number;
  conclusion: string;
  createdAt: string;
  status?: string;
}

function todayKstDate(): string {
  const kst = new Date(Date.now() + 9 * 60 * 60 * 1000);
  return kst.toISOString().slice(0, 10);
}

function ghJson<T>(cmd: string): T {
  const out = execSync(cmd, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  return JSON.parse(out) as T;
}

function findTodayCronRun(): RunSummary | null {
  const runs = ghJson<RunSummary[]>(
    `gh run list --workflow=auto-publish.yml --limit 5 --json databaseId,conclusion,createdAt,status`,
  );
  const today = todayKstDate();
  return (
    runs.find((r) => {
      const kstDate = new Date(new Date(r.createdAt).getTime() + 9 * 60 * 60 * 1000)
        .toISOString()
        .slice(0, 10);
      return kstDate === today;
    }) ?? null
  );
}

function countByNicheFromDb(): Record<Niche, number> {
  const dbPath = process.env.DATABASE_PATH ?? 'data/blog.db';
  const today = todayKstDate();
  const out = execSync(
    `sqlite3 "${dbPath}" "SELECT niche, COUNT(*) FROM published_posts WHERE date(published_at,'localtime')='${today}' AND status='published' GROUP BY niche"`,
    { encoding: 'utf8' },
  );
  const counts: Record<Niche, number> = { HS: 0, TS: 0, AS: 0 };
  for (const line of out.trim().split('\n').filter(Boolean)) {
    const [niche, cnt] = line.split('|');
    if (niche === 'HS' || niche === 'TS' || niche === 'AS') {
      counts[niche] = parseInt(cnt, 10);
    }
  }
  return counts;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function dispatchFill(niche: Niche): Promise<number> {
  console.log(`[daily-check] dispatching fill: niche=${niche} slot_count=1`);
  execSync(
    `gh workflow run auto-publish.yml -f niche=${niche} -f slot_count=1 -f mode=normal -f runner=home`,
    { stdio: 'inherit' },
  );
  await sleep(6000);
  const runs = ghJson<RunSummary[]>(
    `gh run list --workflow=auto-publish.yml --limit 1 --json databaseId,status,createdAt,conclusion`,
  );
  return runs[0].databaseId;
}

interface RcMatch {
  pattern: string;
  hint: string;
}

function analyzeFailureRc(runId: number): RcMatch[] {
  let log = '';
  try {
    log = execSync(`gh run view ${runId} --log 2>&1`, { encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 });
  } catch {
    return [];
  }
  const rcs: RcMatch[] = [];
  if (/lost communication with the server/i.test(log)) {
    rcs.push({
      pattern: 'runner_sleep',
      hint: 'macOS self-hosted runner sleep stuck. launchctl kickstart 필요.',
    });
  }
  if (/claude CLI timeout after 900000ms/i.test(log)) {
    rcs.push({
      pattern: 'writer_timeout',
      hint: 'writer 15min hard timeout. bdca69f retry 적용됨 — 1차 fail 시 자동 재시도.',
    });
  }
  if (/queue exhausted/i.test(log)) {
    rcs.push({
      pattern: 'queue_exhausted',
      hint: 'LLM 이 count 미만 반환. 7f0787f fallback 적용됨 — 부족분 추가 호출.',
    });
  }
  if (/You've hit your limit/i.test(log) || /usage limit/i.test(log)) {
    rcs.push({
      pattern: 'sonnet_quota',
      hint: 'sonnet 한도 도달. workflow yml 에 BLOG_LLM_MODEL_OVERRIDE: opus 임시 추가 필요.',
    });
  }
  const exit1Count = (log.match(/claude CLI exit 1:/gi) ?? []).length;
  if (exit1Count > 0) {
    rcs.push({
      pattern: 'claude_cli_exit1',
      hint: `claude CLI 즉시 종료 (empty stderr) ×${exit1Count}. 보통 sonnet quota 또는 transient. retry 로 회복 가능.`,
    });
  }
  const factcheckCount = (log.match(/editor_reject_factcheck_critical/gi) ?? []).length;
  if (factcheckCount > 0) {
    rcs.push({
      pattern: 'editor_reject_factcheck_critical',
      hint: `editor factcheck CRITICAL hard-reject ×${factcheckCount} (89a43bc 도입). 통계/금액/날짜 검증 미통과 — writer prompt 의 source citation 강화 필요.`,
    });
  }
  if (/The operation was canceled\./i.test(log)) {
    rcs.push({
      pattern: 'runner_job_canceled',
      hint: 'Runner job 외부 취소 (GitHub Actions cancel or runner 재시작). LLM CLI hang 중 취소 多. fill dispatch 재실행으로 복구 가능.',
    });
  }
  return rcs;
}

function createIssue(title: string, body: string): void {
  const tmpFile = join(tmpdir(), `daily-check-body-${Date.now()}.md`);
  writeFileSync(tmpFile, body);
  try {
    // 셸을 거치지 않고 인자 배열로 넘긴다 — 제목에 ", `, $ 가 있어도 해석되지 않는다
    execFileSync('gh', ['issue', 'create', '--title', title, '--body-file', tmpFile], {
      stdio: 'inherit',
    });
  } catch (err) {
    console.warn(`[daily-check] gh issue create failed: ${(err as Error).message}`);
  }
}

/** 네이버 블로그(launchd 로컬 발행) 점검: 어제 원고는 모두 발행됐는지, 오늘 03:30 원고가 하루 편수만큼 있는지 */
// 하루 편수 = 발행 슬롯 수. 12/11부터 am·noon·pm·night 4편 (생활 경제 2 + 부동산 2).
// 점검은 GitHub 러너에서 돌아 로컬 .env.local(NAVER_SLOTS)을 못 읽으므로, 값이 없으면 4로 본다.
export const NAVER_TARGET = (process.env.NAVER_SLOTS ?? 'am,noon,pm,night').split(',').filter((x) => x.trim()).length;
const NAVER_START = '2026-12-11'; // 자동 발행 첫날. 그 전 날짜는 점검하지 않는다
export function naverStatus(today: string): { published: number; queued: number; generated: number; problems: string[] } {
  const dbPath = process.env.DATABASE_PATH ?? 'data/blog.db';
  const y = new Date(new Date(`${today}T12:00:00+09:00`).getTime() - 86_400_000).toISOString().slice(0, 10);
  const q = (sql: string) => {
    try {
      return parseInt(execSync(`sqlite3 "${dbPath}" "${sql}"`, { encoding: 'utf8' }).trim() || '0', 10);
    } catch {
      return -1; // 테이블 없음 등
    }
  };
  // requeue 로 다른 날 슬롯에 옮겨 간 실패분(error 'requeue: {날짜} ...')은 그날 처리된 것으로 센다
  const published =
    q(`SELECT COUNT(*) FROM naver_queue WHERE run_date='${y}' AND status='published'`) +
    q(`SELECT COUNT(*) FROM naver_queue WHERE error LIKE 'requeue: ${y} %'`);
  // 어제 원고가 하루 편수보다 많으면(다시 만든 원고 등) 그 수를 기준으로 본다
  const queued = Math.max(NAVER_TARGET, q(`SELECT COUNT(*) FROM naver_queue WHERE run_date='${y}'`));
  const generated = q(`SELECT COUNT(*) FROM naver_queue WHERE run_date='${today}'`);
  const problems: string[] = [];
  if (y >= NAVER_START && published < queued) problems.push(`네이버 어제(${y}) 발행 ${published}/${queued}`);
  if (today >= NAVER_START && generated < NAVER_TARGET) problems.push(`네이버 오늘 원고 ${generated}/${NAVER_TARGET} (03:30 생성)`);
  // 발행 버튼 전 실패(failed)로 남은 원고: 원인을 고친 뒤 requeue 로 다시 내보낼 수 있다
  try {
    const failed = execSync(
      `sqlite3 "${dbPath}" "SELECT id FROM naver_queue WHERE status='failed' AND run_date >= date('${today}','-7 day') ORDER BY id"`,
      { encoding: 'utf8' },
    ).trim().split('\n').filter(Boolean);
    if (failed.length) {
      problems.push(
        `네이버 다시 내보낼 실패 원고 ${failed.map((x) => `#${x}`).join(', ')} — 원인 수정 후 \`tsx scripts/naver/requeue.ts --id=N --apply\``,
      );
    }
  } catch {
    /* 테이블 없음 */
  }
  return { published, queued, generated, problems };
}

/** 네이버 검색 노출 (scripts/naver/search-check.ts 가 03:30 생성 뒤 남긴 결과). 발행 8일 지나도 0편 노출이면 문제로 본다 */
export function naverSearchLines(today: string): { lines: string[]; problems: string[] } {
  let hist: { runDate: string; found: number; total: number; checked: string }[] = [];
  try {
    hist = JSON.parse(readFileSync(join(homedir(), 'naver-blog-data', 'search-check.json'), 'utf8'));
  } catch {
    return { lines: [], problems: [] };
  }
  const recent = hist.slice(-7);
  if (recent.length === 0) return { lines: [], problems: [] };
  const lines = [`- 네이버 검색 노출(발행일별): ${recent.map((h) => `${h.runDate.slice(5)} ${h.found}/${h.total}`).join(', ')}`];
  const cutoff = new Date(new Date(`${today}T12:00:00+09:00`).getTime() - 8 * 86_400_000).toISOString().slice(0, 10);
  const problems = recent
    .filter((h) => h.runDate <= cutoff && h.found === 0)
    .map((h) => `네이버 ${h.runDate} 발행 글이 8일 넘게 검색에 안 나옴 (0/${h.total}) — 하루 편수 줄이기 검토`);
  return { lines, problems };
}

async function main(): Promise<void> {
  const today = todayKstDate();
  console.log(`[daily-check] start ${today} KST`);

  const cronRun = findTodayCronRun();
  if (cronRun) {
    console.log(
      `[daily-check] today cron: run=${cronRun.databaseId} conclusion=${cronRun.conclusion} status=${cronRun.status ?? '?'}`,
    );
    if (cronRun.status && cronRun.status !== 'completed') {
      console.warn(`[daily-check] cron still running — abort, retry tomorrow`);
      return;
    }
  } else {
    console.warn(`[daily-check] no cron run found for ${today} — proceed with DB check`);
  }

  const initialCounts = countByNicheFromDb();
  const initialTotal = initialCounts.HS + initialCounts.TS + initialCounts.AS;
  console.log(
    `[daily-check] initial counts: HS=${initialCounts.HS} TS=${initialCounts.TS} AS=${initialCounts.AS} total=${initialTotal}/${TARGET_TOTAL}`,
  );

  const fillRuns: { niche: Niche; runId: number; conclusion: string }[] = [];
  let dispatches = 0;

  for (const niche of NICHES) {
    const shortage = TARGET_PER_NICHE - initialCounts[niche];
    if (shortage <= 0) continue;
    for (let i = 0; i < shortage; i++) {
      if (dispatches >= MAX_FILL_DISPATCHES) {
        console.warn(`[daily-check] max ${MAX_FILL_DISPATCHES} fills reached — stop`);
        break;
      }
      const runId = await dispatchFill(niche);
      dispatches++;
      console.log(
        `[daily-check] fill ${niche} run=${runId} dispatched (fire-and-forget; executes after this workflow exits)`,
      );
      fillRuns.push({ niche, runId, conclusion: 'dispatched' });
    }
    if (dispatches >= MAX_FILL_DISPATCHES) break;
  }

  const finalCounts = countByNicheFromDb();
  const finalTotal = finalCounts.HS + finalCounts.TS + finalCounts.AS;
  console.log(
    `[daily-check] final counts: HS=${finalCounts.HS} TS=${finalCounts.TS} AS=${finalCounts.AS} total=${finalTotal}/${TARGET_TOTAL}`,
  );

  // RC analysis: cron fail 만 (fill 은 fire-and-forget, 익일 daily-check 에서 검증)
  const rcSources: { source: string; rcs: RcMatch[] }[] = [];
  if (cronRun && cronRun.conclusion !== 'success') {
    rcSources.push({ source: `cron run ${cronRun.databaseId}`, rcs: analyzeFailureRc(cronRun.databaseId) });
  }

  // Report
  const lines: string[] = [];
  lines.push(`## ${today} Daily Check — ${finalTotal}/${TARGET_TOTAL}`);
  lines.push('');
  if (cronRun) {
    lines.push(`- Cron run: \`${cronRun.databaseId}\` conclusion=\`${cronRun.conclusion}\``);
  } else {
    lines.push(`- Cron run: not found`);
  }
  lines.push(
    `- Initial: HS=${initialCounts.HS} TS=${initialCounts.TS} AS=${initialCounts.AS} (total ${initialTotal})`,
  );
  if (fillRuns.length > 0) {
    lines.push('- Fill dispatches (fire-and-forget — execute after this workflow exits; 익일 daily-check 가 검증):');
    for (const fr of fillRuns) {
      lines.push(`  - ${fr.niche} run \`${fr.runId}\` → ${fr.conclusion}`);
    }
  } else {
    lines.push(`- Fill dispatches: none`);
  }
  lines.push(
    `- Final: HS=${finalCounts.HS} TS=${finalCounts.TS} AS=${finalCounts.AS} (total ${finalTotal})`,
  );
  if (rcSources.length > 0) {
    lines.push('- RC analysis:');
    for (const rs of rcSources) {
      if (rs.rcs.length === 0) {
        lines.push(`  - ${rs.source}: no known pattern matched`);
      } else {
        for (const rc of rs.rcs) {
          lines.push(`  - ${rs.source}: \`${rc.pattern}\` — ${rc.hint}`);
        }
      }
    }
  }

  const naver = naverStatus(today);
  lines.push(`- 네이버: 어제 발행 ${naver.published}/${naver.queued}, 오늘 원고 ${naver.generated}/${NAVER_TARGET}`);
  for (const pr of naver.problems) lines.push(`  - ⚠️ ${pr} (로그 ~/logs/naver-*.log)`);
  const nsearch = naverSearchLines(today);
  lines.push(...nsearch.lines);
  for (const pr of nsearch.problems) lines.push(`  - ⚠️ ${pr}`);
  naver.problems.push(...nsearch.problems);

  const body = lines.join('\n');
  console.log('\n' + body);

  if (finalTotal < TARGET_TOTAL || rcSources.length > 0 || naver.problems.length > 0) {
    createIssue(`[daily-check] ${today}: ${finalTotal}/${TARGET_TOTAL}`, body);
  } else {
    console.log(`[daily-check] all good — no issue created`);
  }
}

const isMain = (() => {
  try {
    return process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
  } catch {
    return false;
  }
})();

if (isMain) {
  main().catch((err) => {
    console.error(`[daily-check] fatal: ${(err as Error).message}`);
    console.error((err as Error).stack);
    process.exit(1);
  });
}
