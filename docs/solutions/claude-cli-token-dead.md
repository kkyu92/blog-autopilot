# claude-cli-token-dead — usage limit을 인증 만료로 오분류하는 critical 오발화

**fingerprint:** `claude-cli-token-dead-*` (4회 재발로 docs/solutions/ 승격)

## 증상

`token-monitor-claude.yml` 의 `claude --print 'ok'` probe 가 실패하면 무조건
critical incident (`claude-cli-token-dead-<date>`) 를 허브로 dispatch 하고
"claude logout && claude login" relogin runbook 을 안내한다.

그러나 실패 원인이 **usage/weekly limit** ("You've reached your Fable 5 limit"
등) 인 경우 relogin 은 무효 — reset 시각까지 대기만 가능하다. 인증 만료가
아닌데 critical 알림 + 잘못된 runbook 이 발화된다.

## 재발 이력

| 날짜 | 이슈 | 결과 |
|---|---|---|
| 2026-07-24/25 | #415 | lesson 150c927e — `healthcheck.ts isTransient()` 분리 + runbook 구분. **워크플로 자체는 미수정** (push 차단) |
| 2026-09-11 | #429 | 재발 — 패치 미반영 |
| 2026-10-17 | #4725 / #440 | 재발 — 패치 95b0d10f 작성, push 거부로 로컬만. pending-manual-patches.md 신설 |
| 2026-11-19 | hub#5883 / #444 | **4번째 재발** — 패치 여전히 origin/main 미반영 |

## 근본 원인 (2단)

1. **직접 원인:** `token-monitor-claude.yml` 에 usage-limit 분기 없음 —
   모든 probe 실패가 critical + relogin 안내로 수렴.
2. **재발 원인:** 수정 패치(95b0d10f)가 GitHub App 토큰의 `workflows` scope
   부재로 `git push origin main` 항상 거부 → 4개월간 미반영. 게다가 runner
   workspace 재생성 시 `pending/token-monitor-claude-fix` 브랜치가 사라져
   커밋이 dangling 상태로 추적까지 끊겼다 (2026-11-23 세션에서
   `git branch pending/token-monitor-claude-fix 95b0d10f` 로 복구).

## 해결

- **코드 (적용됨):** `src/lib/healthcheck.ts:125` — `weekly limit|usage limit`
  패턴은 non-transient 처리 (retry 무의미). 발행 파이프라인 쪽은 안전.
- **워크플로 (수동 push 대기):** 패치 95b0d10f — usage limit 감지 시
  severity `warning` + fingerprint `claude-cli-usage-limit-*` 로 분리 dispatch.
  home-mbp 본인 자격증명으로:
  ```sh
  git merge pending/token-monitor-claude-fix && git push origin main
  ```
  반영 여부는 `git log origin/main -- .github/workflows/token-monitor-claude.yml`
  로 확인 — 마지막 커밋이 b571d597 (최초 추가) 이면 아직 미반영.

## 교훈

- push 차단된 패치는 "커밋했다"가 아니라 "미반영"이다. 반영 확인까지가 수정.
- dangling commit 은 브랜치가 사라지면 추적 불가 — pending patch 는 커밋
  해시를 문서(pending-manual-patches.md)에 반드시 박제할 것 (이번에 해시
  기록 덕분에 복구 가능했다).
- 이 fingerprint 의 incident 가 또 오면: stdout 에 limit 문구 있는지 먼저
  확인 → 있으면 relogin 하지 말고 reset 대기 + 이 문서 참조.
