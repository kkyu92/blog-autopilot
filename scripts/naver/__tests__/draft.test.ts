import { describe, it, expect } from 'vitest';
import { checkDraft, headingFit, readabilityIssues, spaceParagraphs, imageMarkers, normalizeSizes, styleTables, visibleText, type NaverDraft } from '../lib/draft';
import { parseList } from '../lib/sources';

const para = (t: string) => `<p><span style="font-size:16px">${t}</span></p>`;
const head = (t: string) => `<blockquote><p><span style="font-size:19px"><b>${t}</b></span></p></blockquote>`;
const table = `<table><tr><th>항목</th><th>내용</th></tr><tr><td>대상</td><td>근로자</td></tr></table>`;
// 1문장 문단 9개 (긴 문단 검사 통과용)
const filler = '연말정산 자료는 회사가 1월 14일까지 근로자 명단을 등록하면 국세청이 한 번에 제공합니다.';
const fillerParas = Array(9).fill(0).map(() => `<p><span style="font-size:16px">${filler}</span></p>`).join('');

function good(): NaverDraft {
  const body = [
    '<p>[[IMG:1]]</p>',
    para('연말정산 자료를 회사가 한 번에 받으려면 1월 14일까지 근로자 명단을 등록해야 합니다.'),
    `<blockquote><p>대상: 근로자</p><p>기한: 1월 14일</p><p>2026년 12월 기준, 출처: 국세청</p></blockquote>`,
    head('누가 신청하나요?'), fillerParas, table,
    '<p>[[IMG:2]]</p>',
    head('언제까지 하나요?'), fillerParas,
    head('어떻게 신청하나요?'), fillerParas, table,
    '<p>[[IMG:3]]</p>',
    head('많이 하는 실수는 무엇인가요?'), fillerParas,
    head('자주 묻는 질문'), '<p><b>Q. 개인도 하나요?</b></p>', para('A. 회사가 신청합니다.'), fillerParas,
    '<p><a href="https://www.korea.kr/news/policyNewsView.do?newsId=1">정책브리핑 원문</a></p>',
  ].join('');
  return {
    keyword: '연말정산 간소화',
    title: '연말정산 자료 일괄제공, 1월 14일까지 회사가 할 일과 근로자 확인 사항',
    content_html: body,
    cards: [1, 2, 3].map((i) => ({ kind: i === 1 ? 'cover' : 'points', heading: `카드 ${i}`, lines: ['한 줄'], source: '국세청' })),
    tags: ['연말정산', '간소화', '국세청', '홈택스', '근로자', '회사', '명단', '일괄제공', '공제', '13월의월급'],
  } as NaverDraft;
}

describe('checkDraft', () => {
  it('정상 원고는 통과', () => {
    const d = good();
    expect(visibleText(d.content_html).length).toBeGreaterThanOrEqual(2500);
    expect(checkDraft(d)).toEqual([]);
  });

  it('금지 문구·엠대시·자리표시를 잡는다', () => {
    const d = good();
    d.content_html += para('이 글에서는 알아보겠습니다 — 약 ○○○가구');
    const errs = checkDraft(d).join(' | ');
    expect(errs).toMatch(/알아보겠습니다/);
    expect(errs).toMatch(/엠대시/);
    expect(errs).toMatch(/자리표시/);
  });

  it('소제목이 많거나 분량이 모자라면 고칠 양을 알려 준다 (#464)', () => {
    const d = good();
    d.content_html += head('추가 소제목 하나') + head('추가 소제목 둘');
    expect(checkDraft(d).join(' ')).toMatch(/소제목 7개.*1개를 다른 소제목과 합치거나 뺄 것/);
    const s = good();
    s.content_html = s.content_html.replace(fillerParas, '');
    const len = visibleText(s.content_html).length;
    expect(len).toBeLessThan(2500);
    expect(checkDraft(s).join(' ')).toContain(`분량 ${len}자 (기준 2,500~4,500자): ${2800 - len}자 이상 늘려`);
  });

  it('이미지 표식 순서와 카드 수가 다르면 실패', () => {
    const d = good();
    d.cards = d.cards.slice(0, 2).concat(d.cards[0], d.cards[0]);
    expect(checkDraft(d).join(' ')).toMatch(/이미지 표식/);
  });

  it('div·class 는 허용하지 않는다', () => {
    const d = good();
    d.content_html += '<div class="box">x</div>';
    const errs = checkDraft(d).join(' ');
    expect(errs).toMatch(/허용되지 않은 태그: div/);
    expect(errs).toMatch(/class/);
  });

  it('imageMarkers 는 등장 순서를 돌려준다', () => {
    expect(imageMarkers('<p>[[IMG:2]]</p><p>[[IMG:1]]</p>')).toEqual([2, 1]);
  });
});

describe('parseList', () => {
  it('정책뉴스 목록에서 id·제목·날짜·부처를 뽑는다', () => {
    const html = `<ul><li><a href="/news/policyNewsView.do?newsId=148977037"><strong>연말정산 자료 일괄제공</strong></a>
      <span class="source">2026-12-02 국세청</span></li></ul>`;
    expect(parseList(html)).toEqual([
      { newsId: '148977037', title: '연말정산 자료 일괄제공', date: '2026-12-02', dept: '국세청', url: 'https://www.korea.kr/news/policyNewsView.do?newsId=148977037' },
    ]);
  });
});

describe('styleTables', () => {
  it('표·머리칸·칸에 선과 배경을 인라인으로 넣는다', () => {
    const out = styleTables('<table><tr><th>a</th></tr><tr><td class="x">b</td></tr></table><p>c</p>');
    expect(out).toContain('<table style="border-collapse:collapse;border:1px solid #c9d3c4">');
    expect(out).toContain('<th style="border:1px solid #c9d3c4;padding:8px;background:#f3f9ec;font-weight:bold">a</th>');
    expect(out).toContain('<td style="border:1px solid #c9d3c4;padding:8px">b</td>');
    expect(out).toContain('<p>c</p>');
  });
});

describe('headingFit (모바일 소제목 줄 수)', () => {
  it('짧으면 한 줄, 두 줄째가 짧으면 ambiguous, 두 줄을 채우면 two', () => {
    expect(headingFit('환급은 얼마나 받나요?')).toBe('one');
    expect(headingFit('우리 아이도 모두의카드를 쓸 수 있나요?')).toBe('ambiguous');
    expect(headingFit('만 13세부터 18세까지 청소년 자녀도 모두의카드 환급을 받을 수 있나요?')).toBe('too-long');
    expect(headingFit('만 13세 청소년 자녀도 모두의카드로 교통비를 돌려받나요?')).toBe('two');
  });
});

describe('normalizeSizes', () => {
  it('본문 16px 은 15px 로, 출처·안내문은 13px 회색으로', () => {
    const out = normalizeSizes('<p><span style="font-size:16px">본문</span></p><p><span style="font-size:16px">이 글은 정보 제공용입니다.</span></p><blockquote><p><span style="font-size:19px"><b>소제목</b></span></p></blockquote>');
    expect(out).toContain('<p><span style="font-size:15px">본문</span></p>');
    expect(out).toContain('<p><span style="font-size:13px;color:#777777">이 글은 정보 제공용입니다.</span></p>');
    expect(out).toContain('font-size:19px');
  });
});

describe('readabilityIssues', () => {
  it('긴 문단·긴 요약 줄·강조 과다·표를 옮긴 카드를 잡는다', () => {
    const html = `<blockquote><p>대상: 만 13세~18세 청소년(선불·체크카드)</p><p>2026년 12월 기준, 출처: 국토교통부</p></blockquote>`
      + `<p>${'가'.repeat(90)}</p>` + '<p><span style="background-color:#e3fdc8">a</span></p>'.repeat(8)
      + '<table><tr><th>구분</th></tr><tr><td>정률형 20%</td></tr></table>';
    const errs = readabilityIssues(html, [{ kind: 'points', lines: ['정률형 20%'] }]);
    expect(errs.join('\n')).toMatch(/긴 문단 1개/);
    expect(errs.join('\n')).toMatch(/요약 상자 줄이 김 1개/);
    expect(errs.join('\n')).toMatch(/강조 8곳/);
    expect(errs.join('\n')).toMatch(/카드 항목이 표 내용과 같음/);
  });
});

describe('spaceParagraphs', () => {
  it('본문 문단 사이에만 빈 줄, 표·인용·Q 뒤는 그대로', () => {
    const out = spaceParagraphs('<p>a</p><p>b</p><blockquote><p>x</p><p>y</p></blockquote><p><b>Q. 질문</b></p><p>A. 답</p><p>c</p>');
    expect(out).toBe('<p>a</p><p><br></p><p>b</p><blockquote><p>x</p><p>y</p></blockquote><p><b>Q. 질문</b></p><p>A. 답</p><p><br></p><p>c</p>');
  });
});

describe('spaceParagraphs 목록', () => {
  it('목록 앞뒤에 빈 줄', () => {
    expect(spaceParagraphs('<p>a</p><ol><li>x</li></ol><p>b</p>')).toBe('<p>a</p><p><br></p><ol><li>x</li></ol><p><br></p><p>b</p>');
  });
});
