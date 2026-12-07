# 2026-12-07 PC 이전 핸드오프

> 다른 PC의 새 Claude 세션이 이 문서를 **전부 읽고** 시작한다. 이 문서는 git으로 옮겨지는
> 유일한 세션 맥락이다 (`~/.gstack` 체크포인트, `~/.claude` 메모리는 이전 머신 로컬 전용).

## 0. 한 줄 상태

GSC 0% 색인 대응(10/11, 볼륨 12→6/일 + author box 로테이션)을 했지만 **8주 뒤인 오늘도 색인 0건**.
AdSense는 10/14 "가치 있는 콘텐츠 부족"으로 재반려. 발행 자동화 자체는 정상(12/05~ 6/6).
**재신청 금지, 색인 0 탈출이 선결.**

## 1. 프로젝트 한눈에

- AS(apt-signal) / HS(health-signal) / TS(trip-signal) 3개 Blogspot 블로그에 Claude로 글 자동생성·예약발행
- 자동화: GitHub Actions → **self-hosted runner `home-mbp`(이전 맥북)**. `auto-publish.yml` KST 01:17, `daily-check.yml` KST 07:17, `token-monitor-*.yml` KST 18:17
- 발행 흐름 문서: `docs/auto-publish-process.md` (§10에 GSC 대응 기록)
- DB: `data/blog.db` (gitignore). `published_posts` 1,800+건. **runner는 `DATABASE_PATH` secret으로 `/Users/kyusikkim/projects/blog-autopilot/data/blog.db`(이전 맥북 경로)를 직접 가리킴** — runner workspace에는 `data/` 없음.

## 2. 10/10 ~ 12/07 타임라인 (검증된 사실만)

| 날짜 | 사실 | 근거 |
|---|---|---|
| 10/10 | GSC sitemap: 1199 제출 / **0 색인**. robots/canonical/redirect 정상. 홈페이지 `Crawled - currently not indexed`, 신규 글 `Discovered - currently not indexed` | GSC API 직접 조회 (`webmasters/v3 sitemaps`, `urlInspection`) |
| 10/11 | 대응 merge+push: slot_count 4→2(12→6/일), `editor.ts` author box 니치당 3종 로테이션(`data-author-box` 마커) | 커밋 `eed80eb`, `e3b242f`, 플랜 `docs/superpowers/plans/2026-10-10-gsc-zero-index-recovery.md` |
| 10/12 | GSC Manual Actions 3사이트 전부 "감지된 문제 없음" | 콘솔 UI 직접 확인 (API 없음) |
| 10/14 | AdSense 재반려, 사유 "가치 있는 콘텐츠 부족". 신청 자체는 10/11 수정 **이전** 상태로 들어간 것 | 사용자 보고 |
| 11/27~12/04 | 8일 연속 0/6 발행 — Claude CLI **진짜 OAuth 만료**(fingerprint `claude-cli-token-dead` 5번째, 1~4번째는 usage limit 오분류). 12/05 relogin으로 복구 | `docs/solutions/claude-cli-token-dead.md`, 이슈 #446~#454 |
| 12/07 | **색인 여전히 0** — AS 672/0, HS 57/0, TS 680/0 (sitemap.xml 기준). Google은 AS/TS sitemap을 12/05~06에 재다운로드하고도 0. HS sitemap.xml·TS atom.xml은 5월 이후 다운로드 자체 안 함 | GSC API 재조회 |
| 12/07 | 4개월 push 차단됐던 workflow 패치(95b0d10f, usage limit→warning 분리) origin/main 반영 완료 | 커밋 `65acaac`, `docs/ops/pending-manual-patches.md` 종결 |

## 3. 결론: 10/11 수정은 불충분했다

볼륨 축소 + 템플릿 다양화만으로는 8주간 색인 0 → 0. 이제 "대량 발행 패턴" 단독 가설은 기각에 가깝다.
다음 세션이 검토할 가설 (검증 순서 제안, 아직 결정된 것 없음):

1. **수동 색인 요청 프로브** — GSC URL 검사에서 가장 좋은 글 5~10개 "색인 요청". 2주 뒤에도 안 들어오면 사이트 단위 품질 판정이 확정. 비용 0, 가장 먼저.
2. **사이트맵 fetch 정지 원인** — health-signal `sitemap.xml` lastDownloaded 2026-05-14, trip-signal `atom.xml` 2026-05-11. Google이 왜 7개월째 안 긁는지 (GSC Sitemaps 보고서 UI에서 상태/오류 확인).
3. **mobile `?m=1` 302** — 모든 URL이 mobile UA에 302. Blogger 표준이지만 10/10 URL 검사에서 옛 글 `pageFetchState: REDIRECT_ERROR`(5/22 크롤) 확인됨. Blogger 설정 "모바일 템플릿" 끄고 반응형으로 가는 옵션 검토. 단, 메모리상 5/7에 "mobile theme separate 복구"가 다른 문제(AS redirect stuck)를 풀었던 이력 있음 — 되돌릴 때 그 문제 재발 여부 같이 봐야 함.
4. **도메인 신뢰 0** — blogspot 서브도메인 3개, 외부 백링크 0, 운영 7개월. 커스텀 도메인 이전 / 소수 깊은 글(AS는 MOLIT 실거래 API 실데이터가 실제 차별점) 전략. 큰 결정이라 사용자와 먼저 논의.
5. **콘텐츠 자체** — writer 프롬프트가 여전히 구조 템플릿. 10/11 변경은 author box만 다양화했음.

**AdSense 재신청은 색인 건수가 0을 벗어난 뒤에만.** (메모리 룰: "GSC 회복 후 신청" — 10월 건은 이 룰 무시하고 들어가서 떨어진 것)

## 4. 알려진 미해결 버그

- **daily-check의 GSC fetch가 CI에서 매일 silent fail.** `gsc_metrics` 테이블 1행(2026-05-16)뿐. CI 로그는 searchAnalytics 403, `continue-on-error: true`로 묻힘. 이전 맥북 `.env.local`의 토큰은 scope `blogger webmasters`로 정상 동작 → **GitHub Secret `GOOGLE_REFRESH_TOKEN`이 로컬 토큰과 다르거나 webmasters scope 없는 구 토큰**일 가능성 높음. 로컬 `.env.local` 값으로 secret 갱신 후 `gh workflow run daily-check.yml`로 확인. GA4용 `GA4_PROPERTY_ID_*` secret은 비어 있음(미설정).
- GSC 데이터가 0건이라 "어떤 글이 되는지" 실측이 전혀 없음 — 색인이 생기기 전까진 어차피 비어 있음.

## 5. 이전 머신(home-mbp) 로컬 전용 자산 — 옮기거나 결정할 것

| 자산 | 위치 | 조치 |
|---|---|---|
| `.env.local` | repo 루트 (gitignore) | 안전 채널로 복사. GOOGLE_CLIENT_ID/SECRET/REFRESH_TOKEN, CLAUDE/ANTHROPIC, PIXABAY/PEXELS, MOLIT, GH_TOKEN 등 10+개 |
| `data/blog.db` (+ `-wal/-shm`) | repo 루트 `data/` | 복사. dedup/카운트 소스 오브 트루스 |
| self-hosted runner | `~/actions-runner` (label `self-hosted, home`) | **결정 필요** — (a) 맥북 계속 켜두고 runner 유지(가장 단순), (b) 새 PC로 runner 이전: 새 runner 등록(label `home` 유지), `DATABASE_PATH` secret을 새 경로로, `claude login`, `claude --print ok` 확인, 기존 runner 제거 |
| Claude CLI 로그인 | 머신별 | 새 PC에서 `claude login` (OAuth 만료 사고 이력 — 12/02) |
| `~/.gstack/projects/kkyu92-blog-autopilot/` | 체크포인트/learnings | 안 옮겨짐. 이 문서가 대체 |
| `~/.claude/projects/.../memory/` | Claude 메모리 | 안 옮겨짐. 핵심만 §6에 발췌 |

## 6. 이전 메모리에서 살릴 룰 (검증된 것만)

- `exit 1` + 빈 stderr = Claude 사용량 한도. 인증 만료 아님. 리셋(KST 07:10 이후) 대기. 진짜 만료는 stdout에 "OAuth session expired" 문구.
- macOS runner sleep 후 heartbeat 끊김 → `launchctl kickstart` 필요. KeepAlive는 crash만 잡음.
- auto-publish 슬롯 1개 20~30분 정상. 30분 전에 cancel하지 말 것.
- SCHEDULED 글 검증은 Blogger ADMIN view로. 라이브 fetch는 false-positive.
- Blogger API v3는 settings(테마/파비콘/검색설명) 미지원 — 콘솔 UI 전용. labels patch만 자동화.
- `editor.ts`에 HTML inject 추가 시 `editor.test.ts` mock도 수정 (CI 6회 재발 이력).
- 이전 세션의 "P0/데드라인" 주장은 실행 전 검증 (handoff 스냅샷이 추측을 사실처럼 박제한 사례 있음).
- 60분+ 배치의 외부 API 호출은 매 호출 직전 토큰 refresh.
- workflow 파일 수정은 runner의 GitHub App 토큰으로 push 불가(workflows scope 없음) → 본인 자격증명 머신에서 push. `docs/ops/pending-manual-patches.md`로 추적.

## 7. 개발 환경 메모

- 테스트: `./node_modules/.bin/vitest run` (10/11 기준 26 files / 397 tests). **`pnpm test`/`pnpm install`은 로컬 pnpm이 프로젝트 설정보다 신식이면 `pnpm-lock.yaml`/`pnpm-workspace.yaml`을 멋대로 고침** — 워크플로는 pnpm 9 사용(`pnpm/action-setup@v4 version 9`). 새 PC는 pnpm 9로 맞출 것.
- `better-sqlite3` 네이티브 빌드 필요 — 새 pnpm은 빌드 스크립트를 기본 차단하므로 `pnpm approve-builds better-sqlite3` (sharp/unrs-resolver는 프로젝트가 의도적으로 ignore).
- GSC/URL 검사 API 호출 예시는 10/10~12/07 세션에서 `node --env-file=.env.local -e '...'`로 직접 호출 — `scripts/gsc-fetch.mjs`의 `refreshAccessToken()` 패턴 재사용.

## 8. 새 PC 첫 세션이 할 일 (순서)

1. `git log -1` 이 이 문서의 커밋 이후인지 확인, `git status` 클린 확인
2. `.env.local`, `data/blog.db` 존재 확인 → `./node_modules/.bin/vitest run` 397 PASS 확인
3. runner 결정(§5) — 맥북 유지면 건드리지 말 것
4. §4 GSC secret 불일치부터 고치기 (작고 확실함)
5. §3-1 수동 색인 요청 프로브 시작 → 2주 타이머
6. 그동안 §3-2~5는 사용자와 방향 논의. AdSense 재신청은 하지 않는다.
