// 본문 수치 산술 검증 (결정론적, LLM 무관).
//
// 2026-12-10 #458 (긱뉴스 "AI로 쓴 금융 글, 숫자 검사기 MCP"): LLM 은 "5억에서 6억으로 30% 상승"
// 처럼 시작값·종료값과 변동률을 함께 쓰면서 계산을 틀리는 경우가 잦다. factcheck(LLM) 의 consistency
// 검사는 "같은 지표 두 수치 모순" 만 보므로 단일 문장 산술 오류는 놓친다. 여기서 직접 계산해 검증.
//
// 대상 패턴: "{A}에서 {B}로 ... {X}% {상승|증가|하락|감소|...}" — A·B 가 같은 단위 금액/수량일 때만.
// A·B 자체가 % 인 경우 (금리 3.5%에서 4.0%로) 는 %p/% 혼용 여지가 커서 검사하지 않는다.

const UNIT_MULTIPLIER: Record<string, number> = {
  조: 1e12,
  억: 1e8,
  천만: 1e7,
  백만: 1e6,
  만: 1e4,
  천: 1e3,
};

// "5억 3,000만원", "12억", "3,500만 원", "1,200가구", "8.5억"
const AMOUNT_SRC =
  '(\\d[\\d,]*(?:\\.\\d+)?\\s*(?:조|억|천만|백만|만|천)?(?:\\s*\\d[\\d,]*(?:\\.\\d+)?\\s*(?:천만|백만|만|천))?)\\s*(원|가구|세대|명|건|채|㎡|평)?';

const CHANGE_RE = new RegExp(
  `${AMOUNT_SRC}\\s*에서\\s*${AMOUNT_SRC}\\s*(?:으)?로` +
    // B 뒤 30자 안에 변동률 (다른 숫자/문장 끝을 넘지 않음)
    `([^.%\\d]{0,30}?)\\(?\\s*([+-]?\\d+(?:\\.\\d+)?)\\s*%(?!\\s*p|포인트)\\s*\\)?\\s*(?:가량|가까이|정도|이상|넘게|안팎)?\\s*` +
    '(상승|증가|인상|올|늘|뛰|급등|하락|감소|인하|내렸|내려|떨어|줄|급락|낮아|높아)',
  'g',
);

const UP_WORDS = ['상승', '증가', '인상', '올', '늘', '뛰', '급등', '높아'];

/** "5억 3,000만" → 530000000. 파싱 실패 시 null. */
export function parseKoreanAmount(raw: string): number | null {
  const s = raw.replace(/,/g, '').replace(/\s+/g, '');
  const re = /(\d+(?:\.\d+)?)(조|억|천만|백만|만|천)?/g;
  let total = 0;
  let matched = false;
  for (const m of s.matchAll(re)) {
    matched = true;
    const n = Number(m[1]);
    total += m[2] ? n * UNIT_MULTIPLIER[m[2]] : n;
  }
  return matched && Number.isFinite(total) ? total : null;
}

function stripHtml(html: string): string {
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ');
}

/**
 * 변동률 산술 오류 목록 (앞뒤 문맥 + 계산값). 없으면 [].
 * 허용 오차: max(1.5%p, 계산값의 15%) — "약 5억" 같은 반올림 표기 오탐 방지.
 */
export function findNumericMismatches(html: string): string[] {
  const text = stripHtml(html);
  const hits: string[] = [];
  for (const m of text.matchAll(CHANGE_RE)) {
    const [, aRaw, aUnit, bRaw, bUnit, , pctRaw, verb] = m;
    // 단위가 둘 다 명시됐는데 다르면 비교 불가 (예: 3억원에서 1,200가구로)
    if (aUnit && bUnit && aUnit !== bUnit) continue;
    const a = parseKoreanAmount(aRaw);
    const b = parseKoreanAmount(bRaw);
    if (a === null || b === null || a <= 0) continue;
    const stated = Math.abs(Number(pctRaw));
    const actual = ((b - a) / a) * 100;
    const statedUp = UP_WORDS.some((w) => verb.startsWith(w));
    const actualUp = actual > 0;
    const ctx = m[0].trim();
    if (Math.abs(actual) >= 0.5 && statedUp !== actualUp) {
      hits.push(`"${ctx}" → 실제 ${actualUp ? '상승' : '하락'} ${Math.abs(actual).toFixed(1)}% (방향 오류)`);
      continue;
    }
    const tolerance = Math.max(1.5, Math.abs(actual) * 0.15);
    if (Math.abs(stated - Math.abs(actual)) > tolerance) {
      hits.push(`"${ctx}" → 계산값 ${Math.abs(actual).toFixed(1)}%`);
    }
  }
  return hits;
}
