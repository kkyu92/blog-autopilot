// 네이버 블로그 원고 생성: 정책브리핑 소재 선정 → 작성 → 결정론 검사 + 검수 → 카드 렌더링 → naver_queue (am/pm).
// 실행: launchd com.user.naver-generate (03:30 KST). 수동: pnpm tsx scripts/naver/generate.ts [--slots=am,noon,pm,night] [--dry-run] [--test]
// 같은 소재로 다시 쓰기: --from-row=N [--title-suffix=' (시험)'] → run_date '{오늘}-regen' 으로 저장(자동 발행 대상 아님)
// 설계: docs/designs/naver-blog-automation.md
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { callClaude } from '../../src/lib/llm';
import { buildCurrentDateHeader } from '../../src/lib/current-date';
import { collectCandidates, collectRealEstateCandidates, fetchArticle, type SourceArticle, type SourceCandidate } from './lib/sources';
import { checkDraft, type NaverDraft } from './lib/draft';
import { renderCards, pruneOldImages } from './lib/cards';
import { getRow, insertRow, kstDate, openQueueDb, recentKeywords, rowForSlot, type NaverSlot } from './lib/queue';
import { alert } from './lib/alert';
import { AUTH_FIX, isAuthError } from './lib/claude-auth';

const ROOT = path.resolve(__dirname, '../..');
const WRITER = fs.readFileSync(path.join(ROOT, 'prompts/agents/naver-writer.md'), 'utf-8');
const WRITER_RE = fs.readFileSync(path.join(ROOT, 'prompts/agents/naver-writer-realestate.md'), 'utf-8');
const EDITOR = fs.readFileSync(path.join(ROOT, 'prompts/agents/naver-editor.md'), 'utf-8');
const PASS_SCORE = 85;

/** 주제 갈래: 생활 경제(am·pm) / 부동산(noon·night). 12/11 사용자 결정: 하루 생활 경제 2 + 부동산 2 */
type Track = 'life' | 'realestate';
const TRACKS = {
  life: {
    label: '생활 경제',
    categories: ['정부 지원금·정책', '생활·소비', '금융·세금'],
    collect: () => collectCandidates(),
    editorBlog: '네이버 블로그 "식이"(생활 경제: 정부 지원금, 세금, 생활비 절약)',
    pickRule: `정책브리핑 기사 목록에서 일반 가계 독자가 "나도 받을 수 있나, 얼마나 아끼나"를 바로 행동으로 옮길 수 있는 기사를 고른다.
제외: 산업·기업 지원, 외교, 국방, 거시 계획(2030년 목표 등), 대통령·장관 동정, KTV [정책 바로보기] 반박 기사, 지자체 대상 교부금, 주택·부동산 정책(부동산 갈래에서 다룸).
선호: 신청 기한이 있는 혜택, 할인·환급·감면, 본인부담 변경, 연말정산·세금 일정, 생활요금.`,
    writerExtra: '',
  },
  realestate: {
    label: '부동산',
    categories: ['청약·분양정보', '재건축·정비사업', '실거래가·시장분석'],
    collect: () => collectRealEstateCandidates(),
    editorBlog: '네이버 블로그 부동산 글(청약·정비사업·주택 정책)',
    pickRule: `국토교통부 보도자료·정책브리핑 기사 목록에서 무주택 실수요자, 청약 준비자, 전월세 세입자, 정비사업 조합원이 "나한테 해당되나, 무엇을 신청·확인해야 하나"를 알 수 있는 기사를 고른다.
제외: 철도·도로·항공·드론·자율주행·건설 안전, 기관 업무협약·행사, 대통령·장관 동정, 산업단지, 주택과 무관한 금융·대출, KTV [정책 바로보기].
선호: 공공분양·임대 모집, 청약 제도 변경, 전세사기 피해 지원, 정비사업 절차·지원, 공시가격·세제, 실거래 조사 결과.
category 기준: 청약·분양·임대 모집·청약 제도 → "청약·분양정보", 재건축·재개발·정비사업 → "재건축·정비사업", 시장 동향·실거래·공시가격·전세 시장·불법거래 → "실거래가·시장분석".`,
    writerExtra: '\n\n' + WRITER_RE,
  },
} as const;
const SLOT_TRACK: Record<NaverSlot, Track> = { am: 'life', pm: 'life', noon: 'realestate', night: 'realestate' };
const trackOfCategory = (c: string): Track => ((TRACKS.realestate.categories as readonly string[]).includes(c) ? 'realestate' : 'life');

interface Pick {
  newsId: string;
  category: string;
  keyword: string;
  angle: string;
  track: Track;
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

/** 블로거 부동산(AS) 최근 30일 제목: 같은 소재를 네이버에서 다시 쓰지 않게 고르기 단계에 넘긴다 */
function bloggerRecentTitles(): string[] {
  try {
    const rows = openQueueDb()
      .prepare(`SELECT title FROM published_posts WHERE niche='AS' AND created_at >= datetime('now','-30 days') ORDER BY id DESC LIMIT 60`)
      .all() as { title: string }[];
    return rows.map((r) => r.title);
  } catch {
    return [];
  }
}

async function pickTopics(cands: SourceCandidate[], n: number, track: Track): Promise<Pick[]> {
  const T = TRACKS[track];
  const recent = recentKeywords(90);
  const usedIds = new Set(recent.map((r) => r.source_id).filter(Boolean));
  const pool = cands.filter((c) => !usedIds.has(c.newsId));
  if (!pool.length) return [];
  const system = `${buildCurrentDateHeader()}
너는 ${T.editorBlog}의 편집장이다.
${T.pickRule}
최근 다룬 키워드와 겹치는 주제는 고르지 않는다.${track === 'realestate' ? '\nblogger_titles 는 같은 운영자의 구글 블로그에 최근 올린 부동산 글 제목이다. 같은 정책·같은 발표를 다룬 기사는 고르지 않는다.' : ''}
category 는 ${T.categories.map((c) => `"${c}"`).join(', ')} 중 하나.
keyword 는 독자가 네이버에 검색할 말(예: "온누리상품권 할인", "연말정산 간소화").
좋은 순서로 최대 ${n + 2}개를 고른다. JSON 배열만 출력: [{"newsId":"...","category":"...","keyword":"...","angle":"독자 관점 한 줄"}]`;
  const user = JSON.stringify({
    recent_keywords: recent.map((r) => r.keyword),
    ...(track === 'realestate' ? { blogger_titles: bloggerRecentTitles() } : {}),
    candidates: pool.map((c) => ({ newsId: c.newsId, title: c.title, date: c.date, dept: c.dept })),
  });
  const raw = await callClaude({ systemPrompt: system, userMessage: user, expectJson: true });
  const picks = (JSON.parse(raw) as Pick[]).map((p) => ({ ...p, track }));
  const blogger = bloggerKeywords();
  const seen = new Set(recent.map((r) => r.keyword.replace(/\s+/g, '')));
  return picks.filter((p) => {
    const k = p.keyword?.replace(/\s+/g, '');
    if (!k || seen.has(k) || blogger.has(k)) return false;
    if (!(T.categories as readonly string[]).includes(p.category)) return false;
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
  const raw = await callClaude({ systemPrompt: buildCurrentDateHeader() + WRITER + TRACKS[pick.track].writerExtra, userMessage: user, expectJson: true });
  return JSON.parse(raw) as NaverDraft;
}

const EDITOR_RE = `\n\n## 부동산 글 추가 기준\n- 이 원고는 부동산 글이다. "생활 경제" 블로그 설명은 무시한다.\n- 투자 권유, 가격 전망, "오를 지역·저평가·지금 사야" 같은 표현이 하나라도 있으면 revision_needed.\n- 마지막 안내문에 "투자 판단의 책임은 본인에게 있다"는 취지가 없으면 구조 점수에서 3점 뺀다.\n- 보도자료의 참석자 명단, □·ㅇ 기호를 그대로 옮겼으면 문장 규칙에서 감점한다.`;

async function review(src: SourceArticle, d: NaverDraft, track: Track): Promise<{ score: number; verdict: string; notes: string[] }> {
  const user = JSON.stringify({
    SOURCE: { title: src.title, dept: src.dept, date: src.date, url: src.url, body: src.body },
    DRAFT: d,
  });
  const raw = await callClaude({ systemPrompt: buildCurrentDateHeader() + EDITOR + (track === 'realestate' ? EDITOR_RE : ''), userMessage: user, expectJson: true });
  const r = JSON.parse(raw) as { score: number; verdict: string; fact_issues?: string[]; revision_notes?: string[] };
  return { score: Number(r.score) || 0, verdict: r.verdict, notes: [...(r.fact_issues ?? []), ...(r.revision_notes ?? [])] };
}

/**
 * 작성 → 형식 검사 → 검수 → (실패 시) 수정. 통과 시 draft+score, 아니면 null.
 * 검수는 최대 3회. 형식 실패는 검수 횟수를 쓰지 않는다(마지막 수정본이 형식에서 걸려 버려지는 일 방지).
 * 대신 작성(최초+수정) 총횟수는 5회로 묶는다.
 */
async function produce(src: SourceArticle, pick: Pick): Promise<{ draft: NaverDraft; score: number } | null> {
  const MAX_REVIEWS = 3;
  const MAX_WRITES = 5;
  let draft = await write(src, pick);
  let reviews = 0;
  for (let writes = 1; ; writes++) {
    const errs = checkDraft(draft);
    let feedback: string[] = errs.map((e) => `[형식] ${e}`);
    if (!errs.length) {
      reviews++;
      const r = await review(src, draft, pick.track);
      console.log(`[naver-generate] ${pick.keyword} attempt ${writes} (검수 ${reviews}/${MAX_REVIEWS}): score=${r.score} verdict=${r.verdict}`);
      if (r.verdict === 'pass' && r.score >= PASS_SCORE) return { draft, score: r.score };
      feedback = r.notes.map((n) => `[검수] ${n}`);
      for (const n of r.notes.slice(0, 6)) console.log(`    - ${n.slice(0, 200)}`);
      if (reviews >= MAX_REVIEWS) return null;
    } else {
      console.log(`[naver-generate] ${pick.keyword} attempt ${writes}: 형식 실패 ${errs.join(' | ')}`);
    }
    if (writes >= MAX_WRITES) return null;
    draft = await write(src, pick, feedback.join('\n'), draft);
  }
}

/** 기존 큐 기록과 같은 소재·키워드·카테고리로 원고를 새로 쓴다 (규칙 바꾼 뒤 시험용) */
async function regenerate(rowId: number) {
  const row = getRow(rowId);
  if (!row?.source_url) throw new Error(`큐 #${rowId} 없음 또는 출처 없음`);
  const today = kstDate();
  // 기사 날짜를 비워 두면 검수가 '기준 연·월'을 근거 없는 숫자로 감점한다 → 원래 원고를 만든 날로 채움
  const cand: SourceCandidate = { newsId: row.source_id ?? '', title: '', date: String(row.created_at ?? today).slice(0, 10), dept: null, url: row.source_url };
  const src = await fetchArticle(cand);
  const pick: Pick = { newsId: cand.newsId, category: row.category, keyword: row.keyword, angle: '독자가 바로 행동할 수 있게', track: trackOfCategory(row.category) };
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
  // --test: 오늘 날짜와 겹치지 않는 '{오늘}-test' 로 저장하고 제목에 (시험). 자동 발행 대상 아님
  const TEST = process.argv.includes('--test');
  const today = kstDate() + (TEST ? '-test' : '');
  // 슬롯: NAVER_SLOTS (기본 am,pm). 12/11~ am,noon,pm,night = 생활 경제 2 + 부동산 2
  const slots = (arg('slots') ?? process.env.NAVER_SLOTS ?? 'am,pm')
    .split(',')
    .map((x) => x.trim())
    .filter((x): x is NaverSlot => x in SLOT_TRACK);
  const todo = slots.filter((s) => !rowForSlot(today, s));
  if (!todo.length) {
    console.log(`[naver-generate] ${today} 원고 이미 있음, 종료`);
    return;
  }
  console.log(`[naver-generate] ${today} 생성 대상 슬롯: ${todo.join(',')}${DRY ? ' (dry-run)' : ''}`);
  if (!TEST) console.log(`[naver-generate] 오래된 이미지 정리 ${pruneOldImages()}건`);

  const short: string[] = [];
  for (const track of ['life', 'realestate'] as Track[]) {
    const tSlots = todo.filter((s) => SLOT_TRACK[s] === track);
    if (!tSlots.length) continue;
    const T = TRACKS[track];
    const cands = await T.collect();
    console.log(`[naver-generate] [${T.label}] 소재 후보 ${cands.length}건`);
    const picks = await pickTopics(cands, tSlots.length, track);
    console.log(`[naver-generate] [${T.label}] 선정 ${picks.map((p) => p.keyword).join(' / ')}`);

    let made = 0;
    for (const pick of picks) {
      if (made >= tSlots.length) break;
      const cand = cands.find((c) => c.newsId === pick.newsId)!;
      try {
        const src = await fetchArticle(cand);
        const out = await produce(src, pick);
        if (!out) {
          console.warn(`[naver-generate] ${pick.keyword} 검수 탈락, 다음 소재로`);
          continue;
        }
        const slot = tSlots[made];
        const images = await renderCards(out.draft.cards, `${today}-${slot}`);
        if (DRY) {
          const f = path.join(path.dirname(images[0]), 'draft.json');
          fs.writeFileSync(f, JSON.stringify({ pick, source: src.url, ...out }, null, 2));
          console.log(`[naver-generate] dry-run 저장 ${f}`);
        } else {
          const id = insertRow({
            keyword: out.draft.keyword || pick.keyword,
            category: pick.category,
            title: out.draft.title + (TEST ? ' (시험)' : ''),
            content_html: out.draft.content_html,
            tags: JSON.stringify(out.draft.tags.slice(0, 10)),
            images: JSON.stringify(images),
            source_id: src.newsId,
            source_url: src.url,
            scheduled_slot: slot,
            run_date: today,
            quality_score: out.score,
          });
          console.log(`[naver-generate] queue #${id} ${slot} [${pick.category}] "${out.draft.title}" score=${out.score}`);
        }
        made++;
      } catch (err) {
        console.warn(`[naver-generate] ${pick.keyword} 실패: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (made < tSlots.length) short.push(`${T.label} ${made}/${tSlots.length} (후보 ${cands.length}, 선정 ${picks.length})`);
  }

  if (short.length) {
    const msg = `${today} 네이버 원고 부족: ${short.join(', ')}`;
    console.warn(`[naver-generate] ${msg}`);
    if (!DRY && !TEST) await alert('원고 생성 부족', msg);
    process.exitCode = 1;
  }
}

// 동시 실행 막기: 12/12 07:19 생성이 11초 차이로 두 번 돌았다 (같은 슬롯 원고가 두 번 들어갈 수 있음).
// 잠금 파일에 pid 를 적고, 살아 있는 다른 생성이 있으면 바로 끝낸다. 죽은 pid 의 잠금은 지운다.
const LOCK = path.join(os.homedir(), 'naver-blog-data', 'generate.lock');
function acquireLock(): boolean {
  fs.mkdirSync(path.dirname(LOCK), { recursive: true });
  try {
    fs.writeFileSync(LOCK, String(process.pid), { flag: 'wx' });
    return true;
  } catch {
    const pid = Number(fs.readFileSync(LOCK, 'utf8').trim());
    let alive = false;
    try {
      if (pid) process.kill(pid, 0);
      alive = !!pid;
    } catch {
      alive = false;
    }
    if (alive) return false;
    fs.rmSync(LOCK, { force: true });
    return acquireLock();
  }
}
function releaseLock() {
  try {
    if (fs.readFileSync(LOCK, 'utf8').trim() === String(process.pid)) fs.rmSync(LOCK, { force: true });
  } catch {
    /* 없음 */
  }
}
if (!acquireLock()) {
  console.error(`[naver-generate] 다른 원고 생성이 실행 중 (잠금 ${LOCK}) → 종료`);
  process.exit(0);
}
process.on('exit', releaseLock);

main().catch(async (err) => {
  const msg = err instanceof Error ? err.stack ?? err.message : String(err);
  console.error(`[naver-generate] FATAL ${msg}`);
  if (!DRY) {
    if (isAuthError(msg)) {
      // 로그인 만료는 다음 날에도 저절로 풀리지 않는다 → 이유와 고치는 법을 제목·본문에 바로 쓴다 (12/20~12/29 9일 멈춤)
      await alert('🚨 Claude 로그인 만료 — 원고 생성 멈춤', `새벽 원고 생성이 Claude CLI 인증 실패로 멈췄습니다. 고칠 때까지 매일 0편입니다.\n\n고치는 법: ${AUTH_FIX}\n\n오류:\n${msg.slice(0, 1500)}`);
      try {
        execFileSync('osascript', ['-e', 'display notification "Claude 로그인 만료 — 네이버 원고 생성 멈춤 (claude setup-token)" with title "블로그 자동화" sound name "Basso"']);
      } catch {
        /* 알림 실패 무시 */
      }
    } else {
      await alert('원고 생성 실패', msg);
    }
  }
  process.exit(1);
});
