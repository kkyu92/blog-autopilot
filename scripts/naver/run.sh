#!/bin/bash
# launchd 진입점: 네이버 생성/발행 스크립트를 리포 환경으로 실행한다.
# 사용: run.sh generate | run.sh publish --slot=am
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
exec /usr/bin/caffeinate -i "$REPO/node_modules/.bin/tsx" "scripts/naver/$CMD.ts" "$@"
