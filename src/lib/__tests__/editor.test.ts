import { describe, it, expect, vi, beforeEach } from 'vitest';

// Hoist mocks — must be at top level for vi.mock hoisting
vi.mock('../llm', () => ({
  callClaude: vi.fn(),
}));

vi.mock('../factcheck', () => ({
  factcheck: vi.fn(),
}));

/** Minimal valid draft that passes quantitative checks */
function validDraft() {
  return {
    title: '건강한 생활습관 가이드',
    content_html: '<p>본문 내용</p>',
    word_count: 1200,
    image_slots: [
      { slot_id: 'img-1', search_query: '건강', alt_text: '건강 이미지' },
      { slot_id: 'img-2', search_query: '운동', alt_text: '운동 이미지' },
    ],
    faq: [{ q: 'FAQ 질문', a: 'FAQ 답변' }],
    keyword: '건강한 생활습관',
  };
}

describe('editor.review', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  // Test 1: Pass path — all checks pass
  it('word_count ≥ 1200 + image_slots ≥ 2 + factcheck pass + LLM pass → verdict=pass, score from LLM', async () => {
    const { callClaude } = await import('../llm');
    const { factcheck } = await import('../factcheck');
    vi.mocked(callClaude).mockResolvedValue(
      JSON.stringify({
        status: 'approved',
        quality_score: 88,
        final_html: '<p>polished</p>',
        final_meta: { title: 't', meta_description: 'd', slug: 's', labels: ['l'] },
      }),
    );
    vi.mocked(factcheck).mockResolvedValue({ verdict: 'pass' });

    const { review } = await import('../editor');
    const result = await review({ draft: validDraft(), niche: 'HS' });

    expect(result.verdict).toBe('pass');
    expect(result.score).toBe(88);
  });

  // Test 2: word_count < 1200 → revision_needed, feedback contains '1200'
  it('word_count < 1200 → revision_needed + feedback mentions 1200', async () => {
    const { callClaude } = await import('../llm');
    const { factcheck } = await import('../factcheck');
    vi.mocked(callClaude).mockResolvedValue(
      JSON.stringify({
        status: 'approved',
        quality_score: 85,
        final_html: '<p>polished</p>',
        final_meta: { title: 't', meta_description: 'd', slug: 's', labels: ['l'] },
      }),
    );
    vi.mocked(factcheck).mockResolvedValue({ verdict: 'pass' });

    const { review } = await import('../editor');
    const draft = { ...validDraft(), word_count: 800 };
    const result = await review({ draft, niche: 'TS' });

    expect(result.verdict).toBe('revision_needed');
    expect(result.feedback).toContain('1200');
  });

  // Test 3: image_slots < 2 → revision_needed, feedback mentions image_slots
  it('image_slots < 2 → revision_needed + feedback mentions image_slots', async () => {
    const { callClaude } = await import('../llm');
    const { factcheck } = await import('../factcheck');
    vi.mocked(callClaude).mockResolvedValue(
      JSON.stringify({
        status: 'approved',
        quality_score: 85,
        final_html: '<p>polished</p>',
        final_meta: { title: 't', meta_description: 'd', slug: 's', labels: ['l'] },
      }),
    );
    vi.mocked(factcheck).mockResolvedValue({ verdict: 'pass' });

    const { review } = await import('../editor');
    const draft = { ...validDraft(), image_slots: [{ slot_id: 'img-1', search_query: 'test', alt_text: 'test' }] };
    const result = await review({ draft, niche: 'TS' });

    expect(result.verdict).toBe('revision_needed');
    expect(result.feedback).toMatch(/image_slots/i);
  });

  // Test 4: WS niche → factcheck called once with niche='HS'
  it('WS niche → factcheck 호출 (niche=WS)', async () => {
    const { callClaude } = await import('../llm');
    const { factcheck } = await import('../factcheck');
    vi.mocked(callClaude).mockResolvedValue(
      JSON.stringify({
        status: 'approved',
        quality_score: 85,
        final_html: '<p>polished</p>',
        final_meta: { title: 't', meta_description: 'd', slug: 's', labels: ['l'] },
      }),
    );
    vi.mocked(factcheck).mockResolvedValue({ verdict: 'pass' });

    const { review } = await import('../editor');
    await review({ draft: validDraft(), niche: 'HS' });

    expect(factcheck).toHaveBeenCalledTimes(1);
    expect(vi.mocked(factcheck).mock.calls[0][0].niche).toBe('HS');
  });

  // Test 5: AS niche → factcheck called once with niche='AS'
  it('AS niche → factcheck 호출 (niche=AS)', async () => {
    const { callClaude } = await import('../llm');
    const { factcheck } = await import('../factcheck');
    vi.mocked(callClaude).mockResolvedValue(
      JSON.stringify({
        status: 'approved',
        quality_score: 85,
        final_html: '<p>polished</p>',
        final_meta: { title: 't', meta_description: 'd', slug: 's', labels: ['l'] },
      }),
    );
    vi.mocked(factcheck).mockResolvedValue({ verdict: 'pass' });

    const { review } = await import('../editor');
    await review({ draft: validDraft(), niche: 'AS' });

    expect(factcheck).toHaveBeenCalledTimes(1);
    expect(vi.mocked(factcheck).mock.calls[0][0].niche).toBe('AS');
  });

  // Test 6: TS niche → factcheck NOT called
  it('TS niche → factcheck 호출 안 함', async () => {
    const { callClaude } = await import('../llm');
    const { factcheck } = await import('../factcheck');
    vi.mocked(callClaude).mockResolvedValue(
      JSON.stringify({
        status: 'approved',
        quality_score: 85,
        final_html: '<p>polished</p>',
        final_meta: { title: 't', meta_description: 'd', slug: 's', labels: ['l'] },
      }),
    );

    const { review } = await import('../editor');
    await review({ draft: validDraft(), niche: 'TS' });

    expect(factcheck).not.toHaveBeenCalled();
  });

  // Test 7: factcheck needs_revision → soft-warn only (NOT hard reject) per 운영 정책.
  // 학술 출처(DOI/URL/저널) 강제는 첫 운영부터 비현실적; LLM editor의 quality_score만 신뢰.
  it('factcheck needs_revision → soft warn (verdict pass 유지)', async () => {
    const { callClaude } = await import('../llm');
    const { factcheck } = await import('../factcheck');
    vi.mocked(callClaude).mockResolvedValue(
      JSON.stringify({
        status: 'approved',
        quality_score: 85,
        final_html: '<p>polished</p>',
        final_meta: { title: 't', meta_description: 'd', slug: 's', labels: ['l'] },
      }),
    );
    vi.mocked(factcheck).mockResolvedValue({
      verdict: 'needs_revision',
      issues: [
        // non-critical (severity='warn') — 출처 보강 권고 류는 LLM approved 시 soft-warn 유지
        { type: 'source' as const, description: '통계 보강 권고 (minor)', suggested_fix: '추가 출처 보강', severity: 'warn' as const },
      ],
    });

    const { review } = await import('../editor');
    const result = await review({ draft: validDraft(), niche: 'HS' });

    // 새 정책: factcheck needs_revision은 hard reject 안 함, LLM editor가 approved하면 pass
    expect(result.verdict).toBe('pass');
  });

  // 5/29 AdSense reject family — factcheck CRITICAL escalation
  it('factcheck critical issue (severity=critical) → LLM approved 라도 verdict=revision_needed + factcheck_critical_count 전파', async () => {
    const { callClaude } = await import('../llm');
    const { factcheck } = await import('../factcheck');
    vi.mocked(callClaude).mockResolvedValue(
      JSON.stringify({
        status: 'approved',
        quality_score: 88,
        final_html: '<p>polished</p>',
        final_meta: { title: 't', meta_description: 'd', slug: 's', labels: ['l'] },
      }),
    );
    vi.mocked(factcheck).mockResolvedValue({
      verdict: 'needs_revision',
      issues: [
        { type: 'source' as const, description: '구체적 출처 전무', suggested_fix: 'URL 추가', severity: 'critical' as const },
        { type: 'source' as const, description: 'URL-데이터 불일치', suggested_fix: '정확한 도메인 사용', severity: 'critical' as const },
        { type: 'source' as const, description: '발화자 미명시', suggested_fix: '인용자 명시', severity: 'critical' as const },
      ],
    });

    const { review } = await import('../editor');
    const result = await review({ draft: validDraft(), niche: 'AS' });

    expect(result.verdict).toBe('revision_needed');
    expect(result.factcheck_critical_count).toBe(3);
    expect(result.feedback).toContain('[CRITICAL FACTCHECK]');
    expect(result.feedback).toContain('구체적 출처 전무');
    expect(result.feedback).toContain('URL-데이터 불일치');
    expect(result.feedback).toContain('발화자 미명시');
  });

  it('factcheck critical 0건 + LLM approved → verdict=pass + factcheck_critical_count 미설정', async () => {
    const { callClaude } = await import('../llm');
    const { factcheck } = await import('../factcheck');
    vi.mocked(callClaude).mockResolvedValue(
      JSON.stringify({
        status: 'approved',
        quality_score: 85,
        final_html: '<p>polished</p>',
        final_meta: { title: 't', meta_description: 'd', slug: 's', labels: ['l'] },
      }),
    );
    vi.mocked(factcheck).mockResolvedValue({
      verdict: 'needs_revision',
      issues: [
        { type: 'source' as const, description: '보강 권고 minor', suggested_fix: 'x', severity: 'warn' as const },
      ],
    });

    const { review } = await import('../editor');
    const result = await review({ draft: validDraft(), niche: 'HS' });

    expect(result.verdict).toBe('pass');
    expect(result.factcheck_critical_count).toBeUndefined();
  });

  // Test 8: factcheck disclaimer_added → editor returns modified_html + disclaimer_inserted=true (no input mutation)
  it('factcheck disclaimer_added=true → editor result에 disclaimer_inserted=true + modified_html 반환 (input 불변)', async () => {
    const { callClaude } = await import('../llm');
    const { factcheck } = await import('../factcheck');
    const modifiedHtml = '<p>본문</p><p>이 글은 정보 제공 목적이며 전문 상담을 대체하지 않습니다.</p>';
    vi.mocked(callClaude).mockResolvedValue(
      JSON.stringify({
        status: 'approved',
        quality_score: 85,
        final_html: '<p>polished</p>',
        final_meta: { title: 't', meta_description: 'd', slug: 's', labels: ['l'] },
      }),
    );
    vi.mocked(factcheck).mockResolvedValue({
      verdict: 'pass',
      disclaimer_added: true,
      modified_html: modifiedHtml,
    });

    const { review } = await import('../editor');
    const draft = validDraft();
    const originalHtml = draft.content_html;
    const result = await review({ draft, niche: 'AS' });

    expect(result.disclaimer_inserted).toBe(true);
    // dd53edb: author box 가 disclaimer 위에 자동 inject → modified_html 가 disclaimer + author box 둘 다 포함
    expect(result.modified_html).toContain('이 글은 정보 제공 목적이며');
    expect(result.modified_html).toContain('글쓴이');
    // Input must NOT be mutated
    expect(draft.content_html).toBe(originalHtml);
  });

  // Test 8b (5/4 L1 fallback): factcheck needs_revision + disclaimer issue + disclaimer_added missing →
  // editor가 표준 면책 박스 자체 inject. 5/3~5/4 evidence: caller fix (44f6d95) 단독으로는 누락 차단 불가
  // (factcheck soft-warn 경로로 bypass) → editor 단계에서 fallback inject로 차단.
  it('factcheck needs_revision + disclaimer issue + disclaimer_added 미설정 → editor가 fallback 면책 inject', async () => {
    const { callClaude } = await import('../llm');
    const { factcheck } = await import('../factcheck');
    vi.mocked(callClaude).mockResolvedValue(
      JSON.stringify({
        status: 'approved',
        quality_score: 85,
        final_html: '<p>polished</p>',
        final_meta: { title: 't', meta_description: 'd', slug: 's', labels: ['l'] },
      }),
    );
    vi.mocked(factcheck).mockResolvedValue({
      verdict: 'needs_revision',
      issues: [
        { type: 'disclaimer' as const, description: 'AS niche 필수 면책 문구 누락', suggested_fix: '면책 박스 추가' },
      ],
      // disclaimer_added 미설정 — caller fix bypass 케이스
    });

    const { review } = await import('../editor');
    const draft = validDraft();
    const originalHtml = draft.content_html;
    const result = await review({ draft, niche: 'AS' });

    expect(result.disclaimer_inserted).toBe(true);
    expect(result.modified_html).toBeDefined();
    expect(result.modified_html).toContain('⚠️ 면책 고지');
    expect(draft.content_html).toBe(originalHtml); // input 불변
  });

  // Test 8c: idempotent — 본문에 면책 고지/면책고지 (이모지 변형 포함) 있으면 fallback skip
  // 5/4 ADMIN view evidence: factcheck strict matching이 의미상 동등한 다른 wording disclaimer를
  // 누락으로 분류 → broader idempotent check 필요.
  it.each([
    ['⚠️ 면책 고지'],
    ['⚖️ 면책고지'],
    ['※ 면책 고지'],
  ])('factcheck disclaimer issue + 본문에 "%s" 있음 → fallback skip', async (existingDisclaimer) => {
    const { callClaude } = await import('../llm');
    const { factcheck } = await import('../factcheck');
    vi.mocked(callClaude).mockResolvedValue(
      JSON.stringify({
        status: 'approved',
        quality_score: 85,
        final_html: '<p>polished</p>',
        final_meta: { title: 't', meta_description: 'd', slug: 's', labels: ['l'] },
      }),
    );
    vi.mocked(factcheck).mockResolvedValue({
      verdict: 'needs_revision',
      issues: [{ type: 'disclaimer' as const, description: '면책 누락', suggested_fix: '추가' }],
    });

    const { review } = await import('../editor');
    const draft = { ...validDraft(), content_html: `<div><p>본문</p><p>${existingDisclaimer} 이미 있음</p></div>` };
    const result = await review({ draft, niche: 'AS' });

    expect(result.disclaimer_inserted).toBeUndefined();
    // dd53edb: author box 가 fallback skip 케이스에도 자동 inject — disclaimer fallback 만 skip 보존
    expect(result.modified_html).toContain('글쓴이');
    expect(result.modified_html).not.toContain('이 글은 정보 제공 목적이며');
  });

  // Test 8d: source-only issue (disclaimer issue 없음) → fallback inject 안 함
  it('factcheck needs_revision + source issue만 (disclaimer 없음) → fallback inject 안 함', async () => {
    const { callClaude } = await import('../llm');
    const { factcheck } = await import('../factcheck');
    vi.mocked(callClaude).mockResolvedValue(
      JSON.stringify({
        status: 'approved',
        quality_score: 85,
        final_html: '<p>polished</p>',
        final_meta: { title: 't', meta_description: 'd', slug: 's', labels: ['l'] },
      }),
    );
    vi.mocked(factcheck).mockResolvedValue({
      verdict: 'needs_revision',
      issues: [{ type: 'source' as const, description: '출처 누락', suggested_fix: '출처 추가' }],
    });

    const { review } = await import('../editor');
    const result = await review({ draft: validDraft(), niche: 'HS' });

    expect(result.disclaimer_inserted).toBeUndefined();
    // dd53edb: author box 자동 inject — fallback disclaimer 만 skip 보존
    expect(result.modified_html).toContain('글쓴이');
    expect(result.modified_html).not.toContain('이 글은 정보 제공 목적이며');
  });

  // Test 9: LLM revision_needed → editor revision_needed even if quantitative passes
  it('LLM revision_needed → editor revision_needed (정량 통과해도)', async () => {
    const { callClaude } = await import('../llm');
    const { factcheck } = await import('../factcheck');
    vi.mocked(callClaude).mockResolvedValue(
      JSON.stringify({
        status: 'revision_needed',
        quality_score: 55,
        revision_notes: 'CTA가 누락되었습니다',
      }),
    );
    vi.mocked(factcheck).mockResolvedValue({ verdict: 'pass' });

    const { review } = await import('../editor');
    const result = await review({ draft: validDraft(), niche: 'HS' });

    expect(result.verdict).toBe('revision_needed');
    expect(result.feedback).toContain('CTA가 누락되었습니다');
  });

  // Test 10: LLM returns unexpected status → throws with runtime guard
  it('LLM 예상치 못한 status → 런타임 가드 에러 throw', async () => {
    const { callClaude } = await import('../llm');
    const { factcheck } = await import('../factcheck');
    vi.mocked(callClaude).mockResolvedValue(
      JSON.stringify({ status: 'unknown' }),
    );
    vi.mocked(factcheck).mockResolvedValue({ verdict: 'pass' });

    const { review } = await import('../editor');
    await expect(review({ draft: validDraft(), niche: 'TS' })).rejects.toThrow(
      /missing status\/verdict/,
    );
  });

  // Test 10b: 4/29 dispatch 25091647631 evidence — LLM이 status 누락한 채 final_meta만 반환.
  // final_meta는 persona schema상 approve 시에만 생성되는 필드 → approved fallback 처리.
  it('LLM이 status 누락한 채 final_meta만 반환 → approved fallback', async () => {
    const { callClaude } = await import('../llm');
    const { factcheck } = await import('../factcheck');
    vi.mocked(callClaude).mockResolvedValue(
      JSON.stringify({
        final_meta: { title: 't', meta_description: 'd', slug: 's', labels: ['l'] },
        final_html: '<p>polished</p>',
      }),
    );
    vi.mocked(factcheck).mockResolvedValue({ verdict: 'pass' });

    const { review } = await import('../editor');
    const result = await review({ draft: validDraft(), niche: 'TS' });
    expect(result.verdict).toBe('pass');
    expect(result.final_meta).toEqual({ title: 't', meta_description: 'd', slug: 's', labels: ['l'] });
    expect(result.score).toBe(85); // default for approved without explicit quality_score
  });

  // Test 10c: 5/2 cron 25224338485 AS 분당 재건축 evidence — LLM이 final_meta wrap을 풀어 그 4 필드
  // (title, meta_description, slug, labels)를 최상위에 flat하게 emit하는 drift 변형.
  // 4/29 fix(Test 10b)는 wrap된 final_meta만 잡고 풀린 케이스는 못 잡아 throw → 슬롯 영구 fail.
  // raw keys: title, meta_description, slug, labels (= final_meta interface 정확 일치).
  it('LLM이 final_meta 키 4개를 최상위에 flat 풀어 emit (wrap 누락) → approved fallback', async () => {
    const { callClaude } = await import('../llm');
    const { factcheck } = await import('../factcheck');
    vi.mocked(callClaude).mockResolvedValue(
      JSON.stringify({
        title: '분당 재건축 결합지정 선도지구 2026',
        meta_description: '분당 재건축 추진 현황과 조합원 투자 전망',
        slug: 'bundang-redevelopment-2026',
        labels: ['재건축', '분당', '투자'],
      }),
    );
    vi.mocked(factcheck).mockResolvedValue({ verdict: 'pass' });

    const { review } = await import('../editor');
    const result = await review({ draft: validDraft(), niche: 'AS' });
    expect(result.verdict).toBe('pass');
    expect(result.score).toBe(85); // approved 추론 + LLM quality_score 없음 → 기본 85
  });

  // Test 11: 정량 issues (word_count + image_slots) — factcheck는 soft-warn이므로 hard reject 안 함
  it('정량 실패: word_count 부족 + image_slots 부족 → 2개 이슈 feedback에 포함 (factcheck는 soft-warn)', async () => {
    const { callClaude } = await import('../llm');
    const { factcheck } = await import('../factcheck');
    vi.mocked(callClaude).mockResolvedValue(
      JSON.stringify({
        status: 'approved',
        quality_score: 85,
        final_html: '<p>polished</p>',
        final_meta: { title: 't', meta_description: 'd', slug: 's', labels: ['l'] },
      }),
    );
    vi.mocked(factcheck).mockResolvedValue({
      verdict: 'needs_revision',
      issues: [
        { type: 'disclaimer' as const, description: '면책 문구 누락', suggested_fix: '면책 문구 추가' },
      ],
    });

    const { review } = await import('../editor');
    const draft = { ...validDraft(), word_count: 500, image_slots: [] };
    const result = await review({ draft, niche: 'HS' });

    // word_count + image_slots 정량 fail은 hard reject 유지
    expect(result.verdict).toBe('revision_needed');
    expect(result.feedback).toContain('1200');
    expect(result.feedback).toMatch(/image_slots/i);
    // factcheck issue는 더 이상 feedback에 포함 안 됨 (soft-warn 정책)
    expect(result.feedback).not.toContain('면책 문구 누락');
  });

  // Test 12: Score defaults — 60 on revision (no LLM quality_score), 85 on pass (no LLM quality_score)
  it('LLM quality_score 없을 때 기본값: revision_needed → 60, pass → 85', async () => {
    const { callClaude } = await import('../llm');
    const { factcheck } = await import('../factcheck');

    // revision case: no quality_score field
    vi.mocked(callClaude).mockResolvedValueOnce(
      JSON.stringify({ status: 'revision_needed', revision_notes: '품질 미달' }),
    );
    vi.mocked(factcheck).mockResolvedValue({ verdict: 'pass' });

    const { review } = await import('../editor');
    const revisionResult = await review({ draft: validDraft(), niche: 'TS' });
    expect(revisionResult.verdict).toBe('revision_needed');
    expect(revisionResult.score).toBe(60);

    vi.resetAllMocks();

    // pass case: no quality_score field
    vi.mocked(callClaude).mockResolvedValueOnce(
      JSON.stringify({ status: 'approved' }),
    );
    vi.mocked(factcheck).mockResolvedValue({ verdict: 'pass' });

    const passResult = await review({ draft: validDraft(), niche: 'TS' });
    expect(passResult.verdict).toBe('pass');
    expect(passResult.score).toBe(85);
  });

  // Test 13: LLM status='approved' → final_html and final_meta forwarded in result
  it('LLM status=approved → EditorReviewResult에 final_html + final_meta 포함', async () => {
    const { callClaude } = await import('../llm');
    const { factcheck } = await import('../factcheck');
    const finalHtml = '<article><p>최종 편집된 내용입니다.</p></article>';
    const finalMeta = {
      title: '건강한 생활습관 완전 가이드',
      meta_description: '건강한 생활습관을 위한 10가지 핵심 전략',
      slug: 'healthy-lifestyle-guide',
      labels: ['건강', '생활습관', '웰빙'],
    };
    vi.mocked(callClaude).mockResolvedValue(
      JSON.stringify({
        status: 'approved',
        quality_score: 92,
        final_html: finalHtml,
        final_meta: finalMeta,
      }),
    );
    vi.mocked(factcheck).mockResolvedValue({ verdict: 'pass' });

    const { review } = await import('../editor');
    const result = await review({ draft: validDraft(), niche: 'TS' });

    expect(result.verdict).toBe('pass');
    expect(result.score).toBe(92);
    expect(result.final_html).toBe(finalHtml);
    expect(result.final_meta).toEqual(finalMeta);
  });

  // 4/28 cron 25010381167 regression: factcheck 내부 claude CLI 가 무한 hang →
  // editor.review() 도 무한 hang. soft-degrade 정책 확장: factcheck throw도 review 진행 차단 X.
  it('factcheck throw (claude CLI timeout 등) → soft-degrade, review 정상 진행', async () => {
    const { callClaude } = await import('../llm');
    const { factcheck } = await import('../factcheck');
    vi.mocked(callClaude).mockResolvedValue(
      JSON.stringify({
        status: 'approved',
        quality_score: 88,
        final_html: '<p>polished</p>',
        final_meta: { title: 't', meta_description: 'd', slug: 's', labels: ['l'] },
      }),
    );
    vi.mocked(factcheck).mockRejectedValue(new Error('claude CLI timeout after 600000ms'));

    const { review } = await import('../editor');
    const result = await review({ draft: validDraft(), niche: 'AS' });

    expect(result.verdict).toBe('pass');
    expect(result.score).toBe(88);
  });

  // 4/28 사고 — post 30 "장기안심주택 ... 2025" 발행 회귀.
  // title 에 outdated year 박혀있으면 hard reject (writer retry 유도).
  it('title에 outdated year (current 미만) → verdict revision_needed + feedback에 연도 언급', async () => {
    const { callClaude } = await import('../llm');
    const { factcheck } = await import('../factcheck');
    vi.mocked(callClaude).mockResolvedValue(
      JSON.stringify({
        status: 'approved',
        quality_score: 88,
        final_html: '<p>polished</p>',
        final_meta: { title: 't', meta_description: 'd', slug: 's', labels: ['l'] },
      }),
    );
    vi.mocked(factcheck).mockResolvedValue({ verdict: 'pass' });

    const { review } = await import('../editor');
    // findOutdatedYearInTitle regex 가 (20\d{2}) 매치 — 2024 는 current(2026+) 미만이라 outdated
    const draft = { ...validDraft(), title: '서울 장기안심주택 보증금 지원 신청 방법 완벽 가이드 2024' };
    const result = await review({ draft, niche: 'AS' });

    expect(result.verdict).toBe('revision_needed');
    expect(result.feedback).toContain('2024');
    expect(result.feedback).toMatch(/outdated/i);
  });

  it('title에 future year (예약·일정 토픽) → outdated 검증 통과', async () => {
    const { callClaude } = await import('../llm');
    const { factcheck } = await import('../factcheck');
    vi.mocked(callClaude).mockResolvedValue(
      JSON.stringify({
        status: 'approved',
        quality_score: 88,
        final_html: '<p>polished</p>',
        final_meta: { title: 't', meta_description: 'd', slug: 's', labels: ['l'] },
      }),
    );
    vi.mocked(factcheck).mockResolvedValue({ verdict: 'pass' });

    const { review } = await import('../editor');
    // future year (2099) — outdated 아님, 통과
    const draft = { ...validDraft(), title: '청약 일정 미리보기 2099' };
    const result = await review({ draft, niche: 'AS' });

    expect(result.verdict).toBe('pass');
  });

  // 5/7 cron 25451848284 TS FIFA 월드컵 호텔 evidence: LLM이 review 응답을 chunk 패턴
  // (_resume_note + html_part2) 으로 반환 → throw 대신 revision_needed 처리해서 retry 유도.
  it('LLM chunk drift (_resume_note + html_part2) → revision_needed (throw 안 함)', async () => {
    const { callClaude } = await import('../llm');
    const { factcheck } = await import('../factcheck');
    vi.mocked(callClaude).mockResolvedValue(
      JSON.stringify({
        _resume_note: '응답이 길어서 분할됩니다.',
        html_part2: '<p>continuation chunk</p>',
      }),
    );
    vi.mocked(factcheck).mockResolvedValue({ verdict: 'pass' });

    const { review } = await import('../editor');
    const result = await review({ draft: validDraft(), niche: 'TS' });

    // throw 안 하고 revision_needed로 fallback (writeAndReview attempt 2 retry 유도)
    expect(result.verdict).toBe('revision_needed');
  });

  // 5/26 cron 26413387928 AS 청약 가점 evidence: editor LLM 이 review 응답을 array 로 반환
  // (raw keys: 0,1,2,3,4) → inferStatus 모든 분기 miss → throw 로 슬롯 영구 fail.
  // Fix: array 감지 시 revision_needed fallback 으로 attempt 2 retry 유도.
  it('LLM array response drift → revision_needed (throw 안 함)', async () => {
    const { callClaude } = await import('../llm');
    const { factcheck } = await import('../factcheck');
    vi.mocked(callClaude).mockResolvedValue(
      JSON.stringify([
        { note: 'review item 1' },
        { note: 'review item 2' },
        { note: 'review item 3' },
        { note: 'review item 4' },
        { note: 'review item 5' },
      ]),
    );
    vi.mocked(factcheck).mockResolvedValue({ verdict: 'pass' });

    const { review } = await import('../editor');
    const result = await review({ draft: validDraft(), niche: 'AS' });

    expect(result.verdict).toBe('revision_needed');
  });
});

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

describe('editor.review — 미완성 자리표시 (12/10 RC)', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('LLM 이 approved 여도 본문에 ○○○가구 / 확인 예정 있으면 revision_needed + placeholder_count', async () => {
    const { callClaude } = await import('../llm');
    const { factcheck } = await import('../factcheck');
    vi.mocked(callClaude).mockResolvedValue(
      JSON.stringify({ status: 'approved', quality_score: 90, final_html: '<p>x</p>' }),
    );
    vi.mocked(factcheck).mockResolvedValue({ verdict: 'pass' } as never);
    const { review } = await import('../editor');
    const draft = {
      title: '청라 무순위 청약 가이드',
      content_html: '<p>단지 규모는 약 &#9675;&#9675;&#9675;가구 규모로 알려진 수준이며, 가구수는 청약홈 공고 확인 예정입니다.</p>',
      word_count: 1900,
      image_slots: [
        { slot_id: 'img-1', search_query: 'a', alt_text: 'a' },
        { slot_id: 'img-2', search_query: 'b', alt_text: 'b' },
      ],
      keyword: '청라 무순위 청약',
    };
    const result = await review({ draft, niche: 'AS' });
    expect(result.verdict).toBe('revision_needed');
    expect(result.placeholder_count).toBe(2);
    expect(result.feedback).toContain('CRITICAL PLACEHOLDER');
  });
});

describe('editor.review — 수치 산술 검증 (#458)', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('LLM 이 approved 여도 변동률 계산 오류 있으면 revision_needed + numeric_mismatch_count', async () => {
    const { callClaude } = await import('../llm');
    const { factcheck } = await import('../factcheck');
    vi.mocked(callClaude).mockResolvedValue(
      JSON.stringify({ status: 'approved', quality_score: 90, final_html: '<p>x</p>' }),
    );
    vi.mocked(factcheck).mockResolvedValue({ verdict: 'pass' } as never);
    const { review } = await import('../editor');
    const draft = {
      title: '분당 아파트 시세 정리',
      content_html: '<p>평균 매매가는 5억에서 6억으로 30% 상승했습니다(국토교통부 실거래가).</p>',
      word_count: 1900,
      image_slots: [
        { slot_id: 'img-1', search_query: 'a', alt_text: 'a' },
        { slot_id: 'img-2', search_query: 'b', alt_text: 'b' },
      ],
      keyword: '분당 아파트 시세',
    };
    const result = await review({ draft, niche: 'AS' });
    expect(result.verdict).toBe('revision_needed');
    expect(result.numeric_mismatch_count).toBe(1);
    expect(result.feedback).toContain('CRITICAL NUMERIC');
  });
});
