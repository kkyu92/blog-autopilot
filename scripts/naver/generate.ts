// 네이버 블로그 원고 생성: 정책브리핑 소재 선정 → 작성 → 결정론 검사 + 검수 → 카드 렌더링 → naver_queue (am/pm).
// 실행: launchd com.user.naver-generate (03:30 KST). 수동: pnpm tsx scripts/naver/generate.ts [--count=2] [--dry-run]
// 같은 소재로 다시 쓰기: --from-row=N [--title-suffix=' (시험)'] → run_date '{오늘}-regen' 으로 저장(자동 발행 대상 아님)
// 설계: docs/designs/naver-blog-automation.md
import fs from 'node:fs';
import path from 'node:path';
import { callClaude } from '../../src/lib/llm';
import { buildCurrentDateHeader } from '../../src/lib/current-date';
import { collectCandidates, fetchArticle, type SourceArticle, type SourceCandidate } from './lib/sources';
import { checkDraft, type NaverDraft } from './lib/draft';
import { renderCards, pruneOldImages } from './lib/cards';
import { getRow, insertRow, kstDate, openQueueDb, recentKeywords, rowForSlot, type NaverSlot } from './lib/queue';
import { alert } from './lib/alert';

const ROOT = path.resolve(__dirname, '../..');
const WRITER = fs.readFileSync(path.join(ROOT, 'prompts/agents/naver-writer.md'), 'utf-8');
const EDITOR = fs.readFileSync(path.join(ROOT, 'prompts/agents/naver-editor.md'), 'utf-8');
const CATEGORIES = ['정부 지원금·정책', '생활·소비', '금융·세금'] as const;
const PASS_SCORE = 85;

interface Pick {
  newsId: string;
  category: (typeof CATEGORIES)[number];
  keyword: string;
  angle: string;
}

function arg(name: string): string | undefined {
  return process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
}
const DRY = process.argv.includes('--dry-run');

/** 블로거 published_posts 키워드 (정확 일치 중복 차단용) */
function bloggerKeywords(): Set<string> {
  try {
    const rows = openQueueDb()
      .prepare(`SELECT keyword FROM published_posts WHERE created_at >= datetime('now','-90 days')`)
      .all() as { keyword: string }[];
    return new Set(rows.map((r) => r.keyword.replace(/\s+/g, '')));
  } catch {
    return new Set();
  }
}

async function pickTopics(cands: SourceCandidate[], n: number): Promise<Pick[]> {
  const recent = recentKeywords(90);
  const usedIds = new Set(recent.map((r) => r.source_id).filter(Boolean));
  const pool = cands.filter((c) => !usedIds.has(c.newsId));
  if (!pool.length) return [];
  const system = `${buildCurrentDateHeader()}
너는 네이버 블로그 "식이"(생활 경제: 정부 지원금, 세금, 생활비 절약)의 편집장이다.
정책브리핑 기사 목록에서 일반 가계 독자가 "나도 받을 수 있나, 얼마나 아끼나"를 바로 행동으로 옮길 수 있는 기사를 고른다.
제외: 산업·기업 지원, 외교, 국방, 거시 계획(2030년 목표 등), 대통령·장관 동정, KTV [정책 바로보기] 반박 기사, 지자체 대상 교부금.
선호: 신청 기한이 있는 혜택, 할인·환급·감면, 본인부담 변경, 연말정산·세금 일정, 생활요금.
최근 다룬 키워드와 겹치는 주제는 고르지 않는다.
category 는 ${CATEGORIES.map((c) => `"${c}"`).join(', ')} 중 하나.
keyword 는 독자가 네이버에 검색할 말(예: "온누리상품권 할인", "연말정산 간소화").
좋은 순서로 최대 ${n + 2}개를 고른다. JSON 배열만 출력: [{"newsId":"...","category":"...","keyword":"...","angle":"독자 관점 한 줄"}]`;
  const user = JSON.stringify({
    recent_keywords: recent.map((r) => r.keyword),
    candidates: pool.map((c) => ({ newsId: c.newsId, title: c.title, date: c.date, dept: c.dept })),
  });
  const raw = await callClaude({ systemPrompt: system, userMessage: user, expectJson: true });
  const picks = JSON.parse(raw) as Pick[];
  const blogger = bloggerKeywords();
  const seen = new Set(recent.map((r) => r.keyword.replace(/\s+/g, '')));
  return picks.filter((p) => {
    const k = p.keyword?.replace(/\s+/g, '');
    if (!k || seen.has(k) || blogger.has(k)) return false;
    if (!CATEGORIES.includes(p.category)) return false;
    if (!pool.some((c) => c.newsId === p.newsId)) return false;
    seen.add(k);
    return true;
  });
}

async function write(src: SourceArticle, pick: Pick, feedback?: string, prev?: NaverDraft): Promise<NaverDraft> {
  const user = JSON.stringify({
    SOURCE: { title: src.title, dept: src.dept, date: src.date, url: src.url, body: src.body },
    keyword_hint: pick.keyword,
    angle: pick.angle,
    category: pick.category,
    ...(feedback ? { revision_feedback: feedback, previous_draft: prev } : {}),
  });
  const raw = await callClaude({ systemPrompt: buildCurrentDateHeader() + WRITER, userMessage: user, expectJson: true });
  return JSON.parse(raw) as NaverDraft;
}

async function review(src: SourceArticle, d: NaverDraft): Promise<{ score: number; verdict: string; notes: string[] }> {
  const user = JSON.stringify({
    SOURCE: { title: src.title, dept: src.dept, date: src.date, url: src.url, body: src.body },
    DRAFT: d,
  });
  const raw = await callClaude({ systemPrompt: buildCurrentDateHeader() + EDITOR, userMessage: user, expectJson: true });
  const r = JSON.parse(raw) as { score: number; verdict: string; fact_issues?: string[]; revision_notes?: string[] };
  return { score: Number(r.score) || 0, verdict: r.verdict, notes: [...(r.fact_issues ?? []), ...(r.revision_notes ?? [])] };
}

/** 작성 → 검사/검수 → (실패 시) 1회 수정. 통과 시 draft+score, 아니면 null */
async function produce(src: SourceArticle, pick: Pick): Promise<{ draft: NaverDraft; score: number } | null> {
  let draft = await write(src, pick);
  const MAX = 3; // 최초 작성 + 수정 2회
  for (let attempt = 1; attempt <= MAX; attempt++) {
    const errs = checkDraft(draft);
    let feedback: string[] = errs.map((e) => `[형식] ${e}`);
    let score = 0;
    if (!errs.length) {
      const r = await review(src, draft);
      score = r.score;
      console.log(`[naver-generate] ${pick.keyword} attempt ${attempt}: score=${r.score} verdict=${r.verdict}`);
      if (r.verdict === 'pass' && r.score >= PASS_SCORE) return { draft, score };
      feedback = r.notes.map((n) => `[검수] ${n}`);
      for (const n of r.notes.slice(0, 6)) console.log(`    - ${n.slice(0, 200)}`);
    } else {
      console.log(`[naver-generate] ${pick.keyword} attempt ${attempt}: 형식 실패 ${errs.join(' | ')}`);
    }
    if (attempt === MAX) return null;
    draft = await write(src, pick, feedback.join('\n'), draft);
  }
  return null;
}

/** 기존 큐 기록과 같은 소재·키워드·카테고리로 원고를 새로 쓴다 (규칙 바꾼 뒤 시험용) */
async function regenerate(rowId: number) {
  const row = getRow(rowId);
  if (!row?.source_url) throw new Error(`큐 #${rowId} 없음 또는 출처 없음`);
  const today = kstDate();
  // 기사 날짜를 비워 두면 검수가 '기준 연·월'을 근거 없는 숫자로 감점한다 → 원래 원고를 만든 날로 채움
  const cand: SourceCandidate = { newsId: row.source_id ?? '', title: '', date: String(row.created_at ?? today).slice(0, 10), dept: null, url: row.source_url };
  const src = await fetchArticle(cand);
  const pick: Pick = { newsId: cand.newsId, category: row.category as Pick['category'], keyword: row.keyword, angle: '독자가 바로 행동할 수 있게' };
  console.log(`[naver-generate] 다시 쓰기 #${rowId} "${src.title}" (${pick.keyword})`);
  const out = await produce(src, pick);
  if (!out) throw new Error('검수 통과 실패');
  const images = await renderCards(out.draft.cards, `${today}-regen-${rowId}`);
  const id = insertRow({
    keyword: out.draft.keyword || pick.keyword,
    category: pick.category,
    title: out.draft.title + (arg('title-suffix') ?? ''),
    content_html: out.draft.content_html,
    tags: JSON.stringify(out.draft.tags.slice(0, 10)),
    images: JSON.stringify(images),
    source_id: src.newsId,
    source_url: src.url,
    scheduled_slot: row.scheduled_slot,
    run_date: `${today}-regen`,
    quality_score: out.score,
  });
  console.log(`[naver-generate] queue #${id} "${out.draft.title}" score=${out.score}`);
}

async function main() {
  const fromRow = arg('from-row');
  if (fromRow) return regenerate(Number(fromRow));
  const today = kstDate();
  // 하루 편수: NAVER_DAILY_COUNT(기본 2). 3이면 am·pm·noon.
  // 단, 어제 원고 중 발행 못 한 것이 있으면 2편으로 줄인다 (문제 있는 날 늘리지 않기)
  let count = Number(arg('count') ?? process.env.NAVER_DAILY_COUNT ?? 2);
  if (count > 2 && !arg('count')) {
    const y = new Date(new Date(`${today}T12:00:00+09:00`).getTime() - 86_400_000).toISOString().slice(0, 10);
    const bad = openQueueDb().prepare(`SELECT COUNT(*) n FROM naver_queue WHERE run_date = ? AND status != 'published'`).get(y) as { n: number };
    if (bad.n > 0) {
      console.warn(`[naver-generate] 어제(${y}) 미발행 ${bad.n}건 → 오늘은 2편만`);
      count = 2;
    }
  }
  const slots: NaverSlot[] = (['am', 'pm', 'noon'] as NaverSlot[]).slice(0, count);
  const todo = slots.filter((s) => !rowForSlot(today, s));
  if (!todo.length) {
    console.log(`[naver-generate] ${today} 원고 이미 있음, 종료`);
    return;
  }
  console.log(`[naver-generate] ${today} 생성 대상 슬롯: ${todo.join(',')}${DRY ? ' (dry-run)' : ''}`);
  console.log(`[naver-generate] 오래된 이미지 정리 ${pruneOldImages()}건`);

  const cands = await collectCandidates();
  console.log(`[naver-generate] 소재 후보 ${cands.length}건`);
  const picks = await pickTopics(cands, todo.length);
  console.log(`[naver-generate] 선정 ${picks.map((p) => p.keyword).join(' / ')}`);

  const made: string[] = [];
  for (const pick of picks) {
    if (made.length >= todo.length) break;
    const cand = cands.find((c) => c.newsId === pick.newsId)!;
    try {
      const src = await fetchArticle(cand);
      const out = await produce(src, pick);
      if (!out) {
        console.warn(`[naver-generate] ${pick.keyword} 검수 탈락, 다음 소재로`);
        continue;
      }
      const slot = todo[made.length];
      const key = `${today}-${slot}`;
      const images = await renderCards(out.draft.cards, key);
      if (DRY) {
        const f = path.join(path.dirname(images[0]), 'draft.json');
        fs.writeFileSync(f, JSON.stringify({ pick, source: src.url, ...out }, null, 2));
        console.log(`[naver-generate] dry-run 저장 ${f}`);
      } else {
        const id = insertRow({
          keyword: out.draft.keyword || pick.keyword,
          category: pick.category,
          title: out.draft.title,
          content_html: out.draft.content_html,
          tags: JSON.stringify(out.draft.tags.slice(0, 10)),
          images: JSON.stringify(images),
          source_id: src.newsId,
          source_url: src.url,
          scheduled_slot: slot,
          run_date: today,
          quality_score: out.score,
        });
        console.log(`[naver-generate] queue #${id} ${slot} "${out.draft.title}" score=${out.score}`);
      }
      made.push(pick.keyword);
    } catch (err) {
      console.warn(`[naver-generate] ${pick.keyword} 실패: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  if (made.length < todo.length) {
    const msg = `${today} 네이버 원고 ${made.length}/${todo.length}건 생성 (후보 ${cands.length}, 선정 ${picks.length})`;
    console.warn(`[naver-generate] ${msg}`);
    if (!DRY) await alert('원고 생성 부족', msg);
    process.exitCode = 1;
  }
}

main().catch(async (err) => {
  const msg = err instanceof Error ? err.stack ?? err.message : String(err);
  console.error(`[naver-generate] FATAL ${msg}`);
  if (!DRY) await alert('원고 생성 실패', msg);
  process.exit(1);
});
