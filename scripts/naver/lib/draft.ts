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
  if (len < 2500 || len > 4500) errs.push(`분량 ${len}자 (기준 2,500~4,500자)`);

  const tl = d.title.length;
  if (tl < 20 || tl > 45) errs.push(`제목 ${tl}자 (기준 28~40자)`);

  const quotes = countTag(html, 'blockquote');
  // 요약 상자 1 + 소제목 5~6
  if (quotes < 6 || quotes > 7) errs.push(`blockquote ${quotes}개 (요약 1 + 소제목 5~6 = 6~7개여야 함)`);

  const tables = countTag(html, 'table');
  if (tables < 2 || tables > 3) errs.push(`표 ${tables}개 (기준 2~3개)`);

  const markers = imageMarkers(html);
  const cards = Array.isArray(d.cards) ? d.cards : [];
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
    .replace(/<th(\s[^>]*)?>/g, `<th style="${CELL};background:#f3f9ec">`)
    .replace(/<td(\s[^>]*)?>/g, `<td style="${CELL}">`);
}
