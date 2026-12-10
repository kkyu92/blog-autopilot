import { describe, it, expect } from 'vitest';
import { findUnfinishedPlaceholders } from '../placeholders';

// 2026-12-10 RC: AS "청라 아크원 푸르지오 무순위 청약" 글이 '약 ○○○가구 규모로 알려진 수준',
// '청약홈 공고 확인 예정' 을 본문에 남긴 채 soft-pass(score 79) 로 발행됨.
describe('findUnfinishedPlaceholders', () => {
  it('12/10 실제 발행 문장 (HTML entity 포함) 을 잡는다', () => {
    const html =
      '<p>단지 규모와 주택형 구성은 약 &#9675;&#9675;&#9675;가구 규모로 알려진 수준이며, ' +
      '정확한 공급 물량과 타입별 가구수는 청약홈 공고 확인 예정입니다.</p>';
    const hits = findUnfinishedPlaceholders(html);
    expect(hits.length).toBe(2);
    expect(hits.join(' ')).toContain('○○○');
    expect(hits.join(' ')).toContain('확인 예정');
  });

  it.each([
    ['약 ○○가구 규모(업계 추정)'],
    ['분양가는 전용 84㎡ 기준 ○억원대 예상'],
    ['약 ◯◯만원 수준'],
    ['예상 분양가 X억대(시장 관측)'],
    ['전용 XX㎡ 기준'],
    ['약 OO세대 공급'],
    ['분양가는 추후 업데이트 예정입니다'],
    ['[수치 입력]'],
    ['TBD'],
  ])('자리표시 "%s" 탐지', (text) => {
    expect(findUnfinishedPlaceholders(`<p>${text}</p>`).length).toBeGreaterThan(0);
  });

  it.each([
    ['청약 일정은 청약홈 공식 공고 발표 후 확인 가능합니다.'],
    ['전용 84㎡ 분양가 5억대 예상(시장 추정)'],
    ['맹장 수술비 약 300만원(건강보험심사평가원 2024년 기준)'],
    ['공고문에서 확인이 필요합니다.'],
    ['XBOX 게임과 OOTD 코디'],
    ['□ 세대원 전원 주택 소유 여부 □ 만성 피로 및 무기력'],
    ['정책 시행 예정일은 2027년 1월입니다(국토교통부 고시)'],
  ])('정상 문장 "%s" 는 통과', (text) => {
    expect(findUnfinishedPlaceholders(`<p>${text}</p>`)).toEqual([]);
  });

  it('태그 속성(alt/src) 안 텍스트는 무시', () => {
    expect(findUnfinishedPlaceholders('<img alt="○○○" src="x.jpg"><p>정상</p>')).toEqual([]);
  });
});
