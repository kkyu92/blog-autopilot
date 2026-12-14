#!/bin/bash
# launchd 진입점: 네이버 생성/발행 스크립트를 리포 환경으로 실행한다.
# 사용: run.sh generate | run.sh publish --slot=am | run.sh briefing
# - .env.local 에서 DATABASE_PATH, NODE_EXTRA_CA_CERTS(회사망 CA) 등을 읽는다. 값은 출력하지 않는다.
# - caffeinate -i: 무작위 대기 중 시스템 잠자기 방지.
set -euo pipefail
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$REPO"
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
export HOME="${HOME:-/Users/$(id -un)}"
if [ -f .env.local ]; then set -a; . ./.env.local; set +a; fi
CMD="$1"; shift
echo "=== $(date '+%Y-%m-%d %H:%M:%S') naver $CMD $* ==="
if [ "$CMD" = generate ]; then
  # 원고 생성 뒤 검색 노출 점검(로그인 없는 검색만, 실패해도 생성 결과에 영향 없음)
  rc=0
  /usr/bin/caffeinate -i "$REPO/node_modules/.bin/tsx" scripts/naver/generate.ts "$@" || rc=$?
  "$REPO/node_modules/.bin/tsx" scripts/naver/search-check.ts || echo "[naver-search-check] 실패 (무시)"
  # 08:00 브리핑용 계정 현황(서로이웃 신청·이웃·댓글·통계). 로그인 프로필을 쓰므로 발행 시간대 전에 모은다
  "$REPO/node_modules/.bin/tsx" scripts/naver/account-snapshot.ts || echo "[naver-account] 실패 (무시)"
  exit $rc
fi
exec /usr/bin/caffeinate -i "$REPO/node_modules/.bin/tsx" "scripts/naver/$CMD.ts" "$@"
