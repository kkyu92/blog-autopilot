# GSC 0% 색인 복구 — 발행 볼륨 축소 + author box 차별화 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** AS/HS/TS 3개 Blogspot 사이트가 1199페이지 제출·0건 색인인 근본원인(대량·동일 템플릿 자동발행 패턴 — Google scaled-content-abuse 의심) 완화를 위해, 발행 볼륨을 하루 12건→6건으로 줄이고 니치별 author box 텍스트를 3종 로테이션으로 차별화한다.

**Architecture:** 두 개의 독립적인 변경. (1) `auto-publish.yml`의 `slot_count` 기본값과 `daily-check.ts`의 목표 상수를 4→2 / 12→6으로 낮춰 발행량을 줄인다. (2) `src/lib/editor.ts`의 `injectAuthorBox`가 니치당 고정 1종 텍스트를 매번 동일하게 붙이던 것을, 니치당 3종 텍스트 중 글 제목 해시로 결정론적으로 고르는 방식으로 바꾸고, 중복삽입 방지(idempotent) 체크를 "특정 한국어 문구 매칭"에서 "고정 HTML 마커(`data-author-box`) 매칭"으로 바꿔 텍스트가 달라져도 재주입 로직이 깨지지 않게 한다.

**Tech Stack:** TypeScript, vitest, GitHub Actions (YAML), better-sqlite3.

**Out of scope (별도 결정 필요, 이 플랜에서 안 건드림):**
- 이미 발행된 1199건(0% 색인)의 noindex 처리/삭제 여부 — 사용자 결정 보류 상태.
- GSC Manual Actions 리포트 확인 결과에 따른 후속 대응 — 사람이 직접 콘솔 확인 필요, 코드 변경 아님.

---

### Task 1: 발행 볼륨 축소 (12건/일 → 6건/일)

**Files:**
- Modify: `.github/workflows/auto-publish.yml:16,52,60`
- Modify: `scripts/daily-check.ts:18-19`
- Create: `scripts/__tests__/daily-check.test.ts`

**사전 확인 (중요):** `scripts/daily-check.ts`는 현재 `main().catch(...)`를 파일 최하단에서
**가드 없이** 무조건 실행한다 (`scripts/daily-check.ts:264`). 이 상태로 테스트 파일에서
`import { TARGET_PER_NICHE } from '../daily-check'`를 하면 import 시점에 실제 `gh` CLI가
호출되어 `pnpm test` 실행마다 진짜 GitHub API를 두드리고 최악의 경우 이슈가 생성된다.
`scripts/auto-publish.ts:1059-1067`에 이미 안전하게 쓰이고 있는 `isMain` 가드 패턴을
먼저 적용한다 (Step 0).

- [ ] **Step 0: main() 가드 추가 — import 시 실제 실행되지 않도록**

`scripts/daily-check.ts:12-15` (import 구역) 에 `fileURLToPath` 추가:

```typescript
import { execSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
```

파일 최하단 `main().catch(...)` 블록 (`scripts/daily-check.ts:264` 부근)을 다음으로 교체:

```typescript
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
```

Run: `pnpm tsx scripts/daily-check.ts --help 2>&1 | head -5 || true` 대신, 실제 cron과 동일하게
동작하는지는 Task 1 끝의 "실행 후 수동 확인"에서 실제 workflow 1회 실행으로 검증한다
(이 변경은 가드 추가만이고 `main()` 내부 로직은 안 건드렸으므로 동작 동일성은 가드 존재 여부에만 달림).

- [ ] **Step 1: daily-check.ts 상수를 export하고 테스트 작성 (실패 확인용)**

`scripts/daily-check.ts:17-20`을 다음과 같이 수정 (export 추가, 값은 아직 바꾸지 않음 — 이번 스텝은 export만):

```typescript
const NICHES = ['HS', 'TS', 'AS'] as const;
export const TARGET_PER_NICHE = 4;
export const TARGET_TOTAL = 12;
const MAX_FILL_DISPATCHES = 3;
```

새 파일 `scripts/__tests__/daily-check.test.ts`:

```typescript
import { describe, it, expect } from 'vitest';
import { TARGET_PER_NICHE, TARGET_TOTAL } from '../daily-check';

describe('daily-check 발행 목표치', () => {
  it('니치당 2건 × 3니치 = 총 6건이어야 한다 (볼륨 축소 반영)', () => {
    expect(TARGET_PER_NICHE).toBe(2);
    expect(TARGET_TOTAL).toBe(6);
  });

  it('TARGET_TOTAL은 TARGET_PER_NICHE × 3과 항상 일치해야 한다 (드리프트 방지)', () => {
    expect(TARGET_TOTAL).toBe(TARGET_PER_NICHE * 3);
  });
});
```

- [ ] **Step 2: 테스트 실행 — 실패 확인**

Run: `pnpm vitest run scripts/__tests__/daily-check.test.ts`
Expected: FAIL — `expect(TARGET_PER_NICHE).toBe(2)` 에서 `4 !== 2`

- [ ] **Step 3: daily-check.ts 상수값 변경**

`scripts/daily-check.ts:17-20`:

```typescript
const NICHES = ['HS', 'TS', 'AS'] as const;
export const TARGET_PER_NICHE = 2;
export const TARGET_TOTAL = 6;
const MAX_FILL_DISPATCHES = 3;
```

`scripts/daily-check.ts:3` 상단 주석도 실제 목표치와 맞춘다:

```typescript
// KST 07:17 cron — 오늘 6게시물 달성 검증. 부족 시 자동 보충 dispatch (fire-and-forget). RC 분석 + 리포트.
```

- [ ] **Step 4: 테스트 재실행 — 통과 확인**

Run: `pnpm vitest run scripts/__tests__/daily-check.test.ts`
Expected: PASS (2 tests)

- [ ] **Step 5: GitHub Actions workflow 기본값 변경**

`.github/workflows/auto-publish.yml:13-16` (`slot_count` input 기본값):

```yaml
      slot_count:
        description: 'niche당 슬롯 수'
        type: string
        default: '2'
```

`.github/workflows/auto-publish.yml:52` (cron 발동 시 fallback — `inputs.slot_count`가 빈 문자열일 때 사용):

```yaml
          echo "expected_slots=$(( ${{ inputs.slot_count || '2' }} * 3 ))" >> "$GITHUB_OUTPUT"
```

`.github/workflows/auto-publish.yml:60` (스크립트 호출 fallback):

```yaml
          pnpm tsx scripts/auto-publish.ts --niche=${{ inputs.niche || 'all' }} --slot-count=${{ inputs.slot_count || '2' }} --mode=${{ inputs.mode || 'normal' }}
```

- [ ] **Step 6: YAML 문법 검증**

Run: `cd .github/workflows && yamllint auto-publish.yml || python3 -c "import yaml; yaml.safe_load(open('auto-publish.yml'))"`
Expected: 에러 없음 (yamllint 없으면 python yaml 파서로 구문 검증)

- [ ] **Step 7: 전체 테스트 스위트 회귀 확인**

Run: `pnpm test`
Expected: 기존 테스트 전부 PASS, 신규 2건 포함

- [ ] **Step 8: Commit**

```bash
git add .github/workflows/auto-publish.yml scripts/daily-check.ts scripts/__tests__/daily-check.test.ts
git commit -m "fix(publish): 발행 볼륨 12건/일 → 6건/일 축소 — GSC 0% 색인(1199페이지 제출/0건) 대응

Google이 homepage까지 'Crawled - currently not indexed'로 판정 — 기술적
에러(robots/canonical/redirect) 전부 정상인데도 색인 보류 중. 하루 12건 ×
3개 블로그스팟 서브도메인 동시 대량발행 패턴이 scaled-content-abuse 분류
위험 신호로 판단, slot_count 기본값 4→2 (니치당 하루 2건, 총 6건)로 축소.

부수 변경: daily-check.ts에 isMain 가드 추가 (auto-publish.ts와 동일 패턴) —
기존엔 main()이 무조건 실행돼 테스트에서 import만 해도 실제 gh CLI가 호출됐음."
```

---

### Task 2: Author box 니치당 3종 로테이션 (템플릿 차별화)

**Files:**
- Modify: `src/lib/editor.ts:19-61,127`
- Modify: `src/lib/__tests__/editor.test.ts`

**배경:** 현재 `AUTHOR_BOX_BY_NICHE`는 니치당 완전히 동일한 HTML 문자열을 모든 글에 그대로 붙인다 (568~574건/니치, 바이트 단위로 동일). 중복삽입 방지 체크(`AUTHOR_BOX_PATTERN`)가 한국어 문구를 직접 매칭하기 때문에, 문구를 로테이션시키려면 이 매칭 방식부터 고정 HTML 마커 기반으로 바꿔야 한다.

- [ ] **Step 1: 실패하는 테스트 먼저 작성 — 로테이션 + 마커 기반 idempotency**

`src/lib/__tests__/editor.test.ts` 파일 끝에 추가 (기존 `describe` 블록들 뒤, 최상위 레벨).
이 파일의 기존 관례대로 `../editor`는 각 `it()` 안에서 동적 `await import(...)`로 가져온다
(파일 상단 `vi.mock('../llm')` / `vi.mock('../factcheck')` 호이스팅과 맞물려 이 파일 전체가
이 패턴을 쓰고 있음 — 새 테스트만 static import로 하면 스타일이 섞인다):

```typescript
describe('injectAuthorBox — 니치별 3종 로테이션', () => {
  it('AS 니치: data-author-box="AS" 마커를 포함한 박스를 추가한다', async () => {
    const { injectAuthorBox } = await import('../editor');
    const result = injectAuthorBox('<p>본문</p>', 'AS', '청약 가점 계산법');
    expect(result).toContain('data-author-box="AS"');
    expect(result.startsWith('<p>본문</p>')).toBe(true);
  });

  it('이미 마커가 있으면 재주입하지 않는다 (idempotent, attempt 2 retry 대비)', async () => {
    const { injectAuthorBox } = await import('../editor');
    const once = injectAuthorBox('<p>본문</p>', 'HS', '숙면에 좋은 음식');
    const twice = injectAuthorBox(once, 'HS', '숙면에 좋은 음식');
    expect(twice).toBe(once);
  });

  it('서로 다른 제목(seed)이면 3종 중 2개 이상의 variant가 나와야 한다 (완전 동일 반복 방지)', async () => {
    const { injectAuthorBox } = await import('../editor');
    const seeds = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l'];
    const variants = new Set(
      seeds.map((seed) => injectAuthorBox('<p>본문</p>', 'TS', seed)),
    );
    expect(variants.size).toBeGreaterThan(1);
  });

  it('niche별로 variant 텍스트가 섞이지 않는다 (AS variant에 health-signal 문구 없음)', async () => {
    const { injectAuthorBox } = await import('../editor');
    const result = injectAuthorBox('<p>본문</p>', 'AS', 'any-seed');
    expect(result).not.toContain('health-signal');
    expect(result).not.toContain('trip-signal');
    expect(result).toContain('apt-signal');
  });
});
```

- [ ] **Step 2: 테스트 실행 — 실패 확인**

Run: `pnpm vitest run src/lib/__tests__/editor.test.ts -t "injectAuthorBox"`
Expected: FAIL — `TypeError: injectAuthorBox is not a function` (현재 editor.ts에서 export 안 된 private 함수라 동적 import 결과가 `undefined`)

- [ ] **Step 3: editor.ts — AUTHOR_BOX_BY_NICHE를 3-variant 배열로 교체**

`src/lib/editor.ts:19-61`을 통째로 다음으로 교체:

```typescript
const AUTHOR_BOX_VARIANTS_BY_NICHE: Record<'HS' | 'TS' | 'AS', string[]> = {
  AS: [
    '<div data-author-box="AS" style="margin-top:40px;padding:20px 24px;background:#F8F9FA;border-radius:8px;border:1px solid #E8E8E8;">' +
      '<p style="margin:0 0 4px 0;font-size:13px;font-weight:600;color:#888888;letter-spacing:0.04em;">글쓴이</p>' +
      '<p style="margin:0 0 6px 0;font-size:15px;font-weight:700;color:#1A1A1A;">시그널 에디터 | apt-signal</p>' +
      '<p style="margin:0;font-size:14px;color:#555555;line-height:1.7;">수도권 아파트 분양·청약 시장을 분석하는 부동산 정보 블로그 apt-signal 운영자입니다. ' +
      '<a href="https://rt.molit.go.kr" target="_blank" rel="noopener noreferrer" style="color:#4285F4;">국토교통부 실거래가 데이터</a>와 ' +
      '<a href="https://www.applyhome.co.kr" target="_blank" rel="noopener noreferrer" style="color:#4285F4;">청약홈 통계</a>를 기반으로 콘텐츠를 작성합니다.</p>' +
      '</div>',
    '<div data-author-box="AS" style="margin-top:40px;padding:20px 24px;background:#F8F9FA;border-radius:8px;border:1px solid #E8E8E8;">' +
      '<p style="margin:0 0 4px 0;font-size:13px;font-weight:600;color:#888888;letter-spacing:0.04em;">글쓴이</p>' +
      '<p style="margin:0 0 6px 0;font-size:15px;font-weight:700;color:#1A1A1A;">시그널 에디터 | apt-signal</p>' +
      '<p style="margin:0;font-size:14px;color:#555555;line-height:1.7;">부동산 정보 블로그 apt-signal을 운영하며, 수도권 아파트 분양·청약 흐름을 꾸준히 정리하고 있습니다. ' +
      '콘텐츠의 근거는 <a href="https://rt.molit.go.kr" target="_blank" rel="noopener noreferrer" style="color:#4285F4;">국토교통부 실거래가 데이터</a>와 ' +
      '<a href="https://www.applyhome.co.kr" target="_blank" rel="noopener noreferrer" style="color:#4285F4;">청약홈 통계</a>입니다.</p>' +
      '</div>',
    '<div data-author-box="AS" style="margin-top:40px;padding:20px 24px;background:#F8F9FA;border-radius:8px;border:1px solid #E8E8E8;">' +
      '<p style="margin:0 0 4px 0;font-size:13px;font-weight:600;color:#888888;letter-spacing:0.04em;">글쓴이</p>' +
      '<p style="margin:0 0 6px 0;font-size:15px;font-weight:700;color:#1A1A1A;">시그널 에디터 | apt-signal</p>' +
      '<p style="margin:0;font-size:14px;color:#555555;line-height:1.7;">apt-signal 운영자로서 수도권 아파트 분양가와 청약 경쟁률 변화를 꾸준히 추적합니다. ' +
      '모든 수치는 <a href="https://rt.molit.go.kr" target="_blank" rel="noopener noreferrer" style="color:#4285F4;">국토교통부 실거래가 공개 데이터</a>와 ' +
      '<a href="https://www.applyhome.co.kr" target="_blank" rel="noopener noreferrer" style="color:#4285F4;">청약홈 통계</a>에서 가져옵니다.</p>' +
      '</div>',
  ],
  HS: [
    '<div data-author-box="HS" style="margin-top:40px;padding:20px 24px;background:#F8F9FA;border-radius:8px;border:1px solid #E8E8E8;">' +
      '<p style="margin:0 0 4px 0;font-size:13px;font-weight:600;color:#888888;letter-spacing:0.04em;">글쓴이</p>' +
      '<p style="margin:0 0 6px 0;font-size:15px;font-weight:700;color:#1A1A1A;">헬스 에디터 | health-signal</p>' +
      '<p style="margin:0;font-size:14px;color:#555555;line-height:1.7;">' +
      '<a href="https://www.mohw.go.kr" target="_blank" rel="noopener noreferrer" style="color:#4285F4;">보건복지부</a>·' +
      '<a href="https://www.kdca.go.kr" target="_blank" rel="noopener noreferrer" style="color:#4285F4;">질병관리청</a> 공식 가이드라인과 의학 연구를 기반으로 건강 정보를 큐레이션하는 health-signal 운영자입니다. ' +
      '이 블로그의 콘텐츠는 전문가 상담을 대체하지 않으며, 정확한 정보 전달을 목표로 합니다.</p>' +
      '</div>',
    '<div data-author-box="HS" style="margin-top:40px;padding:20px 24px;background:#F8F9FA;border-radius:8px;border:1px solid #E8E8E8;">' +
      '<p style="margin:0 0 4px 0;font-size:13px;font-weight:600;color:#888888;letter-spacing:0.04em;">글쓴이</p>' +
      '<p style="margin:0 0 6px 0;font-size:15px;font-weight:700;color:#1A1A1A;">헬스 에디터 | health-signal</p>' +
      '<p style="margin:0;font-size:14px;color:#555555;line-height:1.7;">health-signal을 운영하며 ' +
      '<a href="https://www.mohw.go.kr" target="_blank" rel="noopener noreferrer" style="color:#4285F4;">보건복지부</a>·' +
      '<a href="https://www.kdca.go.kr" target="_blank" rel="noopener noreferrer" style="color:#4285F4;">질병관리청</a>의 공식 가이드라인과 의학 연구 자료를 바탕으로 건강 정보를 정리합니다. ' +
      '전문가 상담을 대신할 수 없다는 점을 분명히 밝힙니다.</p>' +
      '</div>',
    '<div data-author-box="HS" style="margin-top:40px;padding:20px 24px;background:#F8F9FA;border-radius:8px;border:1px solid #E8E8E8;">' +
      '<p style="margin:0 0 4px 0;font-size:13px;font-weight:600;color:#888888;letter-spacing:0.04em;">글쓴이</p>' +
      '<p style="margin:0 0 6px 0;font-size:15px;font-weight:700;color:#1A1A1A;">헬스 에디터 | health-signal</p>' +
      '<p style="margin:0;font-size:14px;color:#555555;line-height:1.7;">health-signal 운영자입니다. ' +
      '<a href="https://www.kdca.go.kr" target="_blank" rel="noopener noreferrer" style="color:#4285F4;">질병관리청</a>·' +
      '<a href="https://www.mohw.go.kr" target="_blank" rel="noopener noreferrer" style="color:#4285F4;">보건복지부</a> 발표 자료와 의학 연구 결과를 교차 확인해 건강 정보를 전달하며, 실제 진료·상담을 대체하지 않습니다.</p>' +
      '</div>',
  ],
  TS: [
    '<div data-author-box="TS" style="margin-top:40px;padding:20px 24px;background:#F8F9FA;border-radius:8px;border:1px solid #E8E8E8;">' +
      '<p style="margin:0 0 4px 0;font-size:13px;font-weight:600;color:#888888;letter-spacing:0.04em;">글쓴이</p>' +
      '<p style="margin:0 0 6px 0;font-size:15px;font-weight:700;color:#1A1A1A;">트립 에디터 | trip-signal</p>' +
      '<p style="margin:0;font-size:14px;color:#555555;line-height:1.7;">국내외 여행 정보와 실용적인 여행 팁을 큐레이션하는 trip-signal 운영자입니다. ' +
      '<a href="https://www.visitkorea.or.kr" target="_blank" rel="noopener noreferrer" style="color:#4285F4;">한국관광공사</a> 공식 데이터와 직접 수집한 여행 정보를 바탕으로 콘텐츠를 제작합니다.</p>' +
      '</div>',
    '<div data-author-box="TS" style="margin-top:40px;padding:20px 24px;background:#F8F9FA;border-radius:8px;border:1px solid #E8E8E8;">' +
      '<p style="margin:0 0 4px 0;font-size:13px;font-weight:600;color:#888888;letter-spacing:0.04em;">글쓴이</p>' +
      '<p style="margin:0 0 6px 0;font-size:15px;font-weight:700;color:#1A1A1A;">트립 에디터 | trip-signal</p>' +
      '<p style="margin:0;font-size:14px;color:#555555;line-height:1.7;">trip-signal을 운영하며 국내외 여행지 정보와 실용 팁을 정리합니다. ' +
      '<a href="https://www.visitkorea.or.kr" target="_blank" rel="noopener noreferrer" style="color:#4285F4;">한국관광공사</a> 공식 데이터와 현지 정보를 교차 확인해 콘텐츠를 만듭니다.</p>' +
      '</div>',
    '<div data-author-box="TS" style="margin-top:40px;padding:20px 24px;background:#F8F9FA;border-radius:8px;border:1px solid #E8E8E8;">' +
      '<p style="margin:0 0 4px 0;font-size:13px;font-weight:600;color:#888888;letter-spacing:0.04em;">글쓴이</p>' +
      '<p style="margin:0 0 6px 0;font-size:15px;font-weight:700;color:#1A1A1A;">트립 에디터 | trip-signal</p>' +
      '<p style="margin:0;font-size:14px;color:#555555;line-height:1.7;">여행 정보 블로그 trip-signal 운영자입니다. ' +
      '<a href="https://www.visitkorea.or.kr" target="_blank" rel="noopener noreferrer" style="color:#4285F4;">한국관광공사</a> 통계와 직접 조사한 여행 정보를 바탕으로, 실제 도움이 되는 여행 팁을 전달하려 합니다.</p>' +
      '</div>',
  ],
};

// 5/4 ADMIN view 검증: factcheck "표준 wording 부재" soft-warn은 본문에 의미상 동등한 다른 wording의
// disclaimer가 있어도 발생. broader idempotent check — '면책 고지' / '면책고지' (이모지 변형 포함) 매칭이면 skip.
const DISCLAIMER_PATTERNS = ['면책 고지', '면책고지'];

// 10/10 GSC 0% 색인 대응: author box 문구를 니치당 3종 로테이션하면서 idempotent 체크가
// 특정 한국어 문구 매칭에 의존하면 variant마다 다시 손봐야 함. 고정 HTML 마커로 전환.
function authorBoxMarker(niche: 'HS' | 'TS' | 'AS'): string {
  return `data-author-box="${niche}"`;
}

// djb2 — seed 문자열(글 제목)을 니치당 3개 variant 중 하나로 결정론적으로 매핑.
// 암호화 용도 아님, 단순 분산 목적이라 djb2로 충분 (seed 없으면 항상 같은 글이 같은 variant 받아야
// 하는 요구사항도 없음 — 매 호출 제목 기반이라 attempt 1/2 retry에서도 동일 제목이면 동일 variant).
function hashToIndex(seed: string, length: number): number {
  let hash = 5381;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 33) ^ seed.charCodeAt(i);
  }
  return Math.abs(hash) % length;
}

function injectStandardDisclaimer(html: string): string {
  if (DISCLAIMER_PATTERNS.some((p) => html.includes(p))) return html; // idempotent
  const lastDivIdx = html.lastIndexOf('</div>');
  if (lastDivIdx < 0) return html + STANDARD_DISCLAIMER_HTML;
  return html.slice(0, lastDivIdx) + STANDARD_DISCLAIMER_HTML + html.slice(lastDivIdx);
}

export function injectAuthorBox(html: string, niche: 'HS' | 'TS' | 'AS', seed: string): string {
  if (html.includes(authorBoxMarker(niche))) return html; // idempotent
  const variants = AUTHOR_BOX_VARIANTS_BY_NICHE[niche];
  const variant = variants[hashToIndex(seed, variants.length)];
  return html + variant;
}
```

이 교체는 기존 `AUTHOR_BOX_PATTERN` 상수와 옛 `injectAuthorBox(html, niche)` 2-arg 버전을 완전히 대체한다 — 둘 다 삭제됨.

- [ ] **Step 4: review() 호출부를 3-arg 시그니처로 수정**

`src/lib/editor.ts:127` 부근 (Step 2a):

```typescript
  {
    const injected = injectAuthorBox(draft.content_html, niche, draft.title);
    if (injected !== draft.content_html) {
      authorBoxInserted = true;
      modifiedHtml = injected;
      console.log(`[editor] author box injected for ${niche}`);
    }
  }
```

(`draft.content_html, niche` 뒤에 `, draft.title` 추가 — 나머지 블록은 동일)

- [ ] **Step 5: 테스트 재실행 — 통과 확인**

Run: `pnpm vitest run src/lib/__tests__/editor.test.ts`
Expected: PASS — 신규 4건 포함, 기존 editor.test.ts 테스트 전부 그대로 PASS (review() 동작 자체는 안 바뀜, author box 내용만 달라짐)

- [ ] **Step 6: 전체 테스트 스위트 회귀 확인**

Run: `pnpm test`
Expected: 전부 PASS. `AUTHOR_BOX_PATTERN`을 참조하던 다른 파일이 없는지 확인:

Run: `grep -rn "AUTHOR_BOX_PATTERN\|AUTHOR_BOX_BY_NICHE" src/ scripts/ --include="*.ts"`
Expected: 결과 없음 (editor.ts 내부에서만 쓰이던 상수, 외부 참조 없어야 정상)

- [ ] **Step 7: Commit**

```bash
git add src/lib/editor.ts src/lib/__tests__/editor.test.ts
git commit -m "feat(editor): author box 니치당 3종 로테이션 — 동일 템플릿 반복 완화

GSC 0% 색인 디버깅(docs/superpowers/plans/2026-10-10-gsc-zero-index-recovery.md)에서
니치당 568~574건 전체에 byte-identical author box가 반복 삽입되고 있음을 확인.
idempotent 체크를 한국어 문구 매칭에서 data-author-box 마커로 바꾸고, 글 제목
해시로 니치당 3종 variant 중 하나를 결정론적으로 고르도록 변경."
```

---

### Task 3: 복구 기록 문서화

**Files:**
- Modify: `docs/auto-publish-process.md`

- [ ] **Step 1: 색인 복구 섹션 추가**

`docs/auto-publish-process.md` 파일을 Read로 먼저 읽고, 파일 끝에 다음 섹션을 추가한다:

```markdown

## 2026-10-10 GSC 0% 색인 대응

**증상:** AS/HS/TS 3개 사이트 합계 1199페이지 sitemap 제출, 색인 0건 (5개월째).
URL Inspection: 홈페이지조차 `"Crawled - currently not indexed"`, 신규 글은
`"Discovered - currently not indexed"`. robots.txt/canonical/redirect 전부 정상
확인됨 — 기술적 에러가 아니라 Google의 콘텐츠 가치 판정 문제로 결론.

**의심 원인:** 하루 12건 × 3개 블로그스팟 서브도메인 동시 대량 자동발행 +
니치당 byte-identical author box 반복 — Google scaled-content-abuse 분류 패턴과 일치.
AdSense 반려 사유("가치 있는 인벤토리 부족")와도 일치.

**조치 (이 플랜):**
1. `auto-publish.yml` slot_count 기본값 4→2 (하루 12건→6건)
2. `editor.ts` author box 니치당 3종 로테이션 (data-author-box 마커 idempotency)

**확인 안 된 것 (사람이 직접 GSC 콘솔에서 봐야 함):**
- Manual Actions 리포트 — https://search.google.com/search-console/manual-actions
  (API로 조회 불가)

**모니터링:** 변경 후 2~4주 뒤 `node --env-file=.env.local scripts/gsc-fetch.mjs --days=14`로
재확인. sitemap 색인 건수(`webmasters/v3/sites/{site}/sitemaps`)가 0에서 움직이는지가
1차 신호.

**보류 중인 결정 (이 플랜 범위 밖):** 기존 1199건 중 색인 안 되는 글의 noindex 처리 여부.
```

- [ ] **Step 2: Commit**

```bash
git add docs/auto-publish-process.md
git commit -m "docs: GSC 0% 색인 대응 기록 — 볼륨 축소 + author box 로테이션 근거"
```

---

## 실행 후 수동 확인 (코드 배포와 별개)

1. GSC Manual Actions 리포트 3개 사이트 직접 확인 (위 링크) — 여기서 뭔가 나오면 이 플랜과 별개로 최우선 대응.
2. 다음 cron(`auto-publish.yml` KST 01:17) 1회 실행 후 `gh run view --log`로 slot_count=2 정상 반영 확인 (니치당 2건, 총 6건 발행).
3. 2~4주 후 Task 3에서 적어둔 `gsc-fetch.mjs --days=14` 재실행으로 색인 변화 추적.
