// 네이버 원고 결정론 검사 (LLM 무관). 실패 사유 목록을 돌려주고, 비어 있으면 통과.
import { findUnfinishedPlaceholders } from '../../../src/lib/placeholders';
import type { Card } from './cards';

export interface NaverDraft {
  keyword: string;
  title: string;
  content_html: string;
  cards: Card[];
  tags: string[];
}

const ALLOWED_TAGS = new Set([
  'p', 'span', 'b', 'strong', 'blockquote', 'table', 'thead', 'tbody', 'tr', 'th', 'td',
  'ul', 'ol', 'li', 'a', 'hr', 'br',
]);

// polish-ko 문장 규칙 중 정규식으로 잡을 수 있는 것
const BANNED_PHRASES: RegExp[] = [
  /알아보겠습니다/, /알아볼게요/, /꼼꼼히\s*정리/, /쉽게\s*알려\s*드릴/, /도움이\s*되(셨|었)(길|으면)/,
  /결론적으로/, /요약하자면/, /하는\s*것이\s*중요합니다/, /꼭\s*확인하시기\s*바랍니다/,
  /데이터를\s*분석하면/, /전문가들은/, /확인일을\s*적어/, /최종\s*확인일/,
  /다양한/, /효과적인/, /체계적인/, /유용한/,
];

export function visibleText(html: string): string {
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\[\[IMG:\d+\]\]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function countTag(html: string, tag: string): number {
  return (html.match(new RegExp(`<${tag}[\\s>]`, 'gi')) ?? []).length;
}

/** 이미지 표식 번호 목록 (등장 순서) */
export function imageMarkers(html: string): number[] {
  return [...html.matchAll(/\[\[IMG:(\d+)\]\]/g)].map((m) => Number(m[1]));
}

export function checkDraft(d: NaverDraft): string[] {
  const errs: string[] = [];
  if (!d || typeof d !== 'object') return ['원고 JSON 이 객체가 아님'];
  for (const k of ['keyword', 'title', 'content_html'] as const) {
    if (typeof d[k] !== 'string' || !d[k].trim()) errs.push(`${k} 누락`);
  }
  if (errs.length) return errs;

  const html = d.content_html;
  const len = visibleText(html).length;
  // 고쳐 쓸 때 분량이 2,4xx자로 줄어 탈락하는 일이 잦다 (12/12 #464) → 모자란 글자 수와 목표를 함께 알려 준다
  if (len < 2500) errs.push(`분량 ${len}자 (기준 2,500~4,500자): ${2800 - len}자 이상 늘려 2,800자 이상으로 쓸 것 (다른 지적을 고치면서 문단을 지우지 말 것)`);
  else if (len > 4500) errs.push(`분량 ${len}자 (기준 2,500~4,500자): ${len - 4000}자 이상 줄일 것`);

  const tl = d.title.length;
  if (tl < 20 || tl > 45) errs.push(`제목 ${tl}자 (기준 28~40자)`);

  const quotes = countTag(html, 'blockquote');
  // 요약 상자 1 + 소제목 5~6
  // '자주 묻는 질문'도 소제목 하나로 센다. 주제 6개 + FAQ 로 7개를 쓰는 일이 잦다 (12/12 #464)
  if (quotes < 6 || quotes > 7) {
    const heads = Math.max(quotes - 1, 0);
    const fix = heads > 6 ? `소제목 ${heads - 6}개를 다른 소제목과 합치거나 뺄 것` : `소제목을 ${5 - heads}개 이상 더 쓸 것`;
    errs.push(`blockquote ${quotes}개 = 요약 1 + 소제목 ${heads}개 ('자주 묻는 질문' 포함 소제목 5~6개여야 함): ${fix}`);
  }

  for (const h of headingTexts(html)) {
    const fit = headingFit(h);
    if (fit === 'ambiguous') errs.push(`소제목 "${h}" 이 모바일에서 두 줄째가 짧게 남음 (공백 포함 16자 이하로 줄이거나 27~32자로 늘릴 것)`);
    if (fit === 'too-long') errs.push(`소제목 "${h}" 이 모바일에서 세 줄이 됨 (32자 이하)`);
  }

  const tables = countTag(html, 'table');
  if (tables < 2 || tables > 3) errs.push(`표 ${tables}개 (기준 2~3개)`);

  const markers = imageMarkers(html);
  const cards = Array.isArray(d.cards) ? d.cards : [];
  errs.push(...readabilityIssues(html, cards));
  if (cards.length < 3 || cards.length > 5) errs.push(`카드 ${cards.length}장 (기준 3~5장)`);
  const expected = cards.map((_, i) => i + 1).join(',');
  if (markers.join(',') !== expected) errs.push(`이미지 표식 [${markers.join(',')}] 이 카드 순서 [${expected}] 와 다름`);
  if (!/^\s*<p>\s*\[\[IMG:1\]\]\s*<\/p>/.test(html)) errs.push('본문 첫 요소가 <p>[[IMG:1]]</p> 가 아님');
  for (const [i, c] of cards.entries()) {
    if (!c || !c.heading || !Array.isArray(c.lines) || !c.source) errs.push(`카드 ${i + 1} 필드 누락`);
  }

  if (!Array.isArray(d.tags) || d.tags.length < 8 || d.tags.length > 10) errs.push(`태그 ${d.tags?.length ?? 0}개 (기준 10개)`);

  const badTags = new Set<string>();
  for (const m of html.matchAll(/<\/?([a-zA-Z0-9]+)/g)) {
    const t = m[1].toLowerCase();
    if (!ALLOWED_TAGS.has(t)) badTags.add(t);
  }
  if (badTags.size) errs.push(`허용되지 않은 태그: ${[...badTags].join(', ')}`);
  if (/\sclass=/i.test(html)) errs.push('class 속성 사용');

  const ph = findUnfinishedPlaceholders(html + ' ' + d.title + ' ' + cards.map((c) => `${c.heading} ${c.lines?.join(' ')}`).join(' '));
  if (ph.length) errs.push(`자리표시: ${ph.slice(0, 3).join(' / ')}`);

  const text = visibleText(html) + ' ' + d.title;
  if (/[—―]/.test(text)) errs.push('엠대시(—) 사용');
  for (const re of BANNED_PHRASES) {
    const m = text.match(re);
    if (m) errs.push(`금지 문구: "${m[0]}"`);
  }
  if (/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(text)) errs.push('이모지 사용');
  return errs;
}

// 표에 테두리 스타일이 없으면 스마트에디터가 border:none 으로 바꿔 선 없는 표가 된다 (12/10 실측).
// 셀마다 인라인으로 선·머리칸 배경을 넣으면 그대로 유지된다. 색은 연두 카드와 맞춘다.
const CELL = 'border:1px solid #c9d3c4;padding:8px';
export function styleTables(html: string): string {
  return html
    .replace(/<table(\s[^>]*)?>/g, '<table style="border-collapse:collapse;border:1px solid #c9d3c4">')
    .replace(/<th(\s[^>]*)?>/g, `<th style="${CELL};background:#f3f9ec;font-weight:bold">`)
    .replace(/<td(\s[^>]*)?>/g, `<td style="${CELL}">`);
}

// ── 소제목 줄 수 ─────────────────────────────────────────────
// 모바일(폭 390) 세로줄 인용구 소제목: 20px 굵게(나눔고딕), 글 폭 310px (12/10 실측).
// 글자별 대략 폭(px)으로 줄 수를 추정한다. 실제 줄바꿈은 단어 단위라 여유를 둔다.
const LINE_PX = 310;
function charPx(ch: string): number {
  if (/[가-힣ㄱ-ㅎㅏ-ㅣ]/.test(ch)) return 19;
  if (ch === ' ') return 5.5;
  if (/[0-9]/.test(ch)) return 12.5;
  if (/[A-Za-z]/.test(ch)) return 11.5;
  if (/[%~]/.test(ch)) return 16;
  if (/[,.?!·:;'"()\[\]\-]/.test(ch)) return 6.5;
  return 19;
}
export function headingPx(text: string): number {
  return [...text].reduce((w, ch) => w + charPx(ch), 0);
}
/** one: 한 줄 / two: 두 줄이 60% 이상 참 / ambiguous: 두 줄째가 짧음 / too-long: 세 줄 */
export function headingFit(text: string): 'one' | 'two' | 'ambiguous' | 'too-long' {
  const w = headingPx(text);
  if (w <= LINE_PX - 15) return 'one';
  if (w > LINE_PX * 2 - 25) return 'too-long';
  if (w >= LINE_PX * 1.6) return 'two';
  return 'ambiguous';
}
/** 두 번째부터의 blockquote(소제목) 글자 */
export function headingTexts(html: string): string[] {
  return [...html.matchAll(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/g)].slice(1).map((m) => visibleText(m[1]).trim());
}

// ── 글자 크기 단계 (참고 블로그 실측, 12/10) ─────────────────────
// 모바일 화면 기준: 소제목 20px 굵게 / 본문·요약·표 16px / 출처·안내문 14px.
// 에디터 값으로는 소제목 19, 본문 15(기본), 안내문 13. 원고가 16px 로 와도 발행 때 맞춘다.
export function normalizeSizes(html: string): string {
  return html
    .replace(/font-size:\s*16px/g, 'font-size:15px')
    .replace(/<p>(<span style=")font-size:15px(">(?:(?!<\/p>).)*(?:정보 제공용|출처:)(?:(?!<\/p>).)*<\/span><\/p>)/g, '<p>$1font-size:13px;color:#777777$2');
}

// ── 읽기 편의 검사 (12/10 개선 1~5) ─────────────────────────────
const PARA_MAX = 80; // 프롬프트는 60자, 검사는 여유를 둔다
const SUMMARY_LINE_MAX = 24; // 요약 상자(가운데 정렬) 한 줄
const HIGHLIGHT_MAX = 7; // 섹션당 1곳 + 여유
export function readabilityIssues(html: string, cards: { kind?: string; lines?: string[] }[]): string[] {
  const errs: string[] = [];
  // 본문 문단: blockquote·table·목록 밖의 <p>
  const outside = html
    .replace(/<blockquote[\s\S]*?<\/blockquote>/g, '')
    .replace(/<table[\s\S]*?<\/table>/g, '')
    .replace(/<(ul|ol)[\s\S]*?<\/\1>/g, '');
  const longParas = [...outside.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/g)]
    .map((m) => visibleText(m[1]).trim())
    .filter((t) => t.length > PARA_MAX && !/^A\./.test(t) && !/정보 제공용/.test(t));
  if (longParas.length) errs.push(`긴 문단 ${longParas.length}개 (${PARA_MAX}자 초과, 1문장 60자 이내로 나눌 것): "${longParas[0].slice(0, 30)}…"`);
  // 요약 상자 줄 길이
  const summary = html.match(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/)?.[1] ?? '';
  const longLines = [...summary.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/g)]
    .map((m) => visibleText(m[1]).trim())
    .filter((t) => t.length > SUMMARY_LINE_MAX && !/출처/.test(t));
  if (longLines.length) errs.push(`요약 상자 줄이 김 ${longLines.length}개 (${SUMMARY_LINE_MAX}자 초과): "${longLines[0]}"`);
  // 강조 개수
  const hl = (html.match(/background-color\s*:/g) ?? []).length + (html.match(/color\s*:\s*#13568f/gi) ?? []).length;
  if (hl > HIGHLIGHT_MAX) errs.push(`강조 ${hl}곳 (섹션당 1곳, ${HIGHLIGHT_MAX}곳 이하)`);
  // 카드 항목이 표 칸을 그대로 옮겼는지
  const norm = (t: string) => t.replace(/[\s,·.]/g, '');
  const cells = new Set([...html.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map((m) => norm(visibleText(m[1]))).filter((t) => t.length >= 4));
  const dup = cards.flatMap((c) => (c.kind === 'points' ? c.lines ?? [] : [])).filter((l) => cells.has(norm(l)));
  if (dup.length) errs.push(`카드 항목이 표 내용과 같음 ${dup.length}개 ("${dup[0]}") → 체크리스트·결론·비교로 바꿀 것`);
  return errs;
}

/**
 * 본문 문단 사이에 빈 줄을 넣는다 (스타일 가이드: 한 문단 1~2문장, 문단 사이 빈 줄).
 * blockquote·table·목록 안은 건드리지 않는다. FAQ 의 Q 문단 뒤(바로 답이 오는 자리)는 붙여 둔다.
 */
export function spaceParagraphs(html: string): string {
  const EMPTY = '<p><br></p>';
  const tokens = html.split(/(<blockquote[\s\S]*?<\/blockquote>|<table[\s\S]*?<\/table>|<ul[\s\S]*?<\/ul>|<ol[\s\S]*?<\/ol>)/);
  return tokens
    .map((t) => {
      if (/^<(blockquote|table|ul|ol)/.test(t)) return t;
      return t.replace(/(<p[^>]*>[\s\S]*?<\/p>)(?=\s*<p)/g, (m) => (/<b>\s*Q\./.test(m) ? m : m + EMPTY));
    })
    .join('')
    // 목록 앞뒤 문단도 빈 줄로 띄운다 (목록과 문단이 붙어 보이는 문제, 12/11)
    .replace(/(<\/(?:ul|ol)>)(\s*<p)/g, `$1${EMPTY}$2`)
    .replace(/(<\/p>)(\s*<(?:ul|ol)[\s>])/g, `$1${EMPTY}$2`);
}
