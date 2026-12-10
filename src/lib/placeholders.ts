// 발행 본문에 남은 미완성 자리표시 탐지 (결정론적, LLM 무관).
//
// 2026-12-10 RC: AS "청라 아크원 푸르지오 무순위 청약" 글이 '약 ○○○가구 규모로 알려진 수준',
// '청약홈 공고 확인 예정' 을 본문에 남긴 채 soft-pass(score 79) 로 발행됨. 원인은 writer 프롬프트가
// 이런 문구를 "헤징 표현" 으로 쓰라고 지시했던 것 (prompts/agents/content-writer.md Rule 16/19).
// 점수와 무관하게 하나라도 있으면 반려 + soft-pass/salvage 차단 (scripts/auto-publish.ts).

const PATTERNS: Array<{ name: string; re: RegExp }> = [
  // ○○, ◯◯, ●●, □□ 등 기호 반복 자리표시
  { name: 'symbol', re: /[○◯●□△◇]{2,}/g },
  // ○억원대, ○만원 처럼 기호 1개 + 단위 (□ 는 체크리스트 기호라 제외: "□ 세대원 전원", "□ 만성 피로")
  { name: 'symbol-unit', re: /(?<![○◯])[○◯](?![○◯])\s?(억|만|천|가구|세대|%|원|㎡|평|명)/g },
  // X억, XX㎡, X만원, XX% (대문자 X/Ｘ 가 숫자 자리에 단독으로 쓰인 경우)
  { name: 'x-number', re: /(?<![A-Za-z])[XxＸ]{1,3}\s?(억|만|천|가구|세대|%|원|㎡|평|명|개월|년)/g },
  // OO가구, OO억 (라틴 O / 숫자 0 아님)
  { name: 'oo-number', re: /(?<![A-Za-z])O{2,3}\s?(억|만|천|가구|세대|%|원|㎡|평|명)/g },
  // 작성자 메모성 문구
  { name: 'todo-phrase', re: /(확인|업데이트|추가|보완|작성)\s?예정(입니다|이다|임)?/g },
  { name: 'bracket-input', re: /\[[^\]]{0,20}(입력|기입|삽입)\]/g },
  { name: 'tbd', re: /\b(TBD|TODO|FIXME)\b/g },
];

function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

/** 보이는 텍스트 기준 자리표시 목록 (앞뒤 문맥 포함). 없으면 []. */
export function findUnfinishedPlaceholders(html: string): string[] {
  const text = decodeEntities(html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ');
  const hits: string[] = [];
  for (const { re } of PATTERNS) {
    for (const m of text.matchAll(re)) {
      const i = m.index ?? 0;
      hits.push(text.slice(Math.max(0, i - 15), i + m[0].length + 10).trim());
    }
  }
  return hits;
}
