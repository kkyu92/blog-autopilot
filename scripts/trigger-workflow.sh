#!/bin/bash
# GitHub schedule 대체 트리거 — launchd 가 정시에 workflow_dispatch 실행.
#
# 배경 (2026-12-10): GitHub Actions schedule 이 계정 전체에서 6~21시간 지연/누락
# (auto-publish 12월 평균 10h, moneyballscore 리포도 동일 날짜 동일 지연). 리포 설정 문제 아님.
# runner 가 이 맥이므로 이 맥의 launchd 가 정시 트리거를 맡는다.
#
# 사용: trigger-workflow.sh auto-publish.yml | daily-check.yml
# 가드: 같은 KST 날짜에 해당 워크플로 런이 이미 있으면 skip (launchd 가 sleep 후 깨어나
#       놓친 시각을 재발화하거나 중복 등록돼도 하루 두 번 발행 방지).
# launchd: ~/Library/LaunchAgents/com.user.blog-trigger-{publish,dailycheck}.plist
# 로그: ~/logs/blog-trigger.log
set -euo pipefail
export PATH="/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin"

WF="${1:?workflow file name required}"
REPO="kkyu92/blog-autopilot"
ts() { date '+%Y-%m-%d %H:%M:%S'; }
TODAY_KST=$(TZ=Asia/Seoul date '+%Y-%m-%d')

# 오늘(KST) 생성된 런 수 (event 무관)
COUNT=$(gh run list -R "$REPO" --workflow="$WF" -L 20 --json createdAt \
  -q "[.[] | select((.createdAt | fromdate + 32400 | strftime(\"%Y-%m-%d\")) == \"$TODAY_KST\")] | length")

if [ "$COUNT" -gt 0 ]; then
  echo "$(ts) [trigger] $WF skip — 오늘($TODAY_KST) 이미 런 ${COUNT}건"
  exit 0
fi

gh workflow run "$WF" -R "$REPO"
echo "$(ts) [trigger] $WF dispatched ($TODAY_KST)"
