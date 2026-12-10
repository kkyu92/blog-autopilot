import { describe, it, expect } from 'vitest';
import { findNumericMismatches, parseKoreanAmount } from '../numeric-check';

describe('parseKoreanAmount', () => {
  it.each([
    ['5억', 5e8],
    ['5억 3,000만', 5.3e8],
    ['8.5억', 8.5e8],
    ['3,500만', 3.5e7],
    ['1,200', 1200],
    ['2조 5000억', 2.5e12],
  ])('%s → %d', (raw, expected) => {
    expect(parseKoreanAmount(raw)).toBe(expected);
  });
});

describe('findNumericMismatches (#458)', () => {
  it.each([
    ['평균 매매가는 5억에서 6억으로 30% 상승했습니다.'],
    ['분양가가 3억 2,000만원에서 4억원으로 50% 올랐다.'],
    ['거래량은 1,200건에서 900건으로 10% 감소했다.'],
    ['전세가는 4억에서 3억 6천만원으로 10% 상승했다.'], // 방향 오류
    ['<p>공급은 <strong>800가구</strong>에서 <strong>1,000가구</strong>로 (40%) 증가</p>'],
  ])('산술 오류 "%s" 탐지', (text) => {
    expect(findNumericMismatches(text).length).toBe(1);
  });

  it.each([
    ['평균 매매가는 5억에서 6억으로 20% 상승했습니다.'],
    ['분양가가 3억 2,000만원에서 4억원으로 25% 올랐다.'],
    ['거래량은 1,200건에서 900건으로 25% 감소했다.'],
    ['약 5억에서 6억으로 약 21% 상승'], // 반올림 허용
    ['기준금리는 3.5%에서 3.0%로 0.5%p 인하됐다.'], // % 값 자체는 검사 X
    ['2024년에서 2025년으로 넘어오며 거래가 늘었다.'], // 변동률 없음
    ['청약 경쟁률은 10대 1 수준이었다.'],
  ])('정상 문장 "%s" 통과', (text) => {
    expect(findNumericMismatches(text)).toEqual([]);
  });
});
