# Pending manual patches (workflow push 차단)

`.github/workflows/*.yml` 수정 커밋은 이 repo의 GitHub App 토큰에 `workflows`
scope 가 없어 `git push origin main` 이 항상 거부됨 (로컬 커밋 자체는 성공).
수동 push 필요 — **이 self-hosted runner 는 home-mbp 본인 머신**이므로, 아래
branch 를 본인 git 자격증명으로 push/merge 하면 됨.

같은 fingerprint 가 push 안 된 patch 때문에 네 번 재발한 사례
(claude-cli-token-dead: 2026-07-24/25 → lesson 150c927e → 미반영 → 2026-09-11
#429 재발 → 미반영 → 2026-10-17 #4725/#440 재발 → 미반영 → 2026-11-19
hub#5883/#444 재발, docs/solutions/claude-cli-token-dead.md 승격)가 있어,
이 표로 추적한다.

**주의:** runner workspace 재생성 시 로컬 branch 가 사라져 커밋이 dangling
상태가 될 수 있다 (2026-11-23 실제 발생 — `git branch <브랜치명> <해시>` 로
복구. **2026-12-06 2차 소실 → 같은 명령으로 재복구**). 그래서 이 표의 커밋
해시가 유일한 복구 수단이다.
**patch 가 실제로 push 됐는지 다음 세션이 `git log origin/main` 으로 확인하고
반영됐으면 이 표에서 줄을 지울 것.**

| 로컬 브랜치 | 파일 | 내용 | 상태 |
|---|---|---|---|
| `pending/issue-agent-shell-injection` (334f75c8) | `.github/workflows/issue-agent.yml` | 이슈 제목·본문을 `run:` 스크립트에 직접 끼워 넣던 것을 환경 변수 전달로 바꾸고, 저장소 소유자가 만든 이슈만 처리하도록 `if:` 추가. 공개 저장소 + self-hosted runner 라 우선 반영 필요 (#558) | **미반영** — 2026-12-31 작성 |

반영 이력:
- 2026-12-07 `pending/token-monitor-claude-fix` (95b0d10f) → home-mbp 본인 자격증명으로 origin/main 반영 완료 (workflow 파일만 cherry-pick). 이 행은 추적 종료.
