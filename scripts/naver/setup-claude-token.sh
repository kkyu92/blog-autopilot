#!/bin/bash
# 새벽 무인 작업(네이버 원고 생성 등)용 Claude 장기 토큰을 발급받아 .env.local 에 넣는다.
#
# 왜: 대화형 로그인은 기한이 지나면 연장되지 않아 12/20~12/29 원고 생성이 9일 멈췄다 (2026-12-29).
# - 사람이 할 일: 브라우저에서 로그인·승인 1번 (코드가 나오면 터미널에 붙여 넣기).
# - 토큰은 화면·대화에 남기지 않고 .env.local 의 CLAUDE_CODE_OAUTH_TOKEN 줄만 바꾼다. 임시 기록은 바로 지운다.
# 사용: 새 터미널 창에서  bash ~/projects/blog-autopilot/scripts/naver/setup-claude-token.sh
set -euo pipefail
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
ENVF="$REPO/.env.local"
TMP="$(mktemp -t claude-token)"
chmod 600 "$TMP"
trap 'rm -f "$TMP"' EXIT

echo "브라우저가 열리면 블로그 자동화에 쓸 Claude 계정으로 로그인하고 승인하세요."
echo "브라우저에 코드가 나오면 이 창에 붙여 넣고 Enter."
echo
# script: 대화형 입력을 그대로 살리면서 출력을 임시 파일에도 남긴다 (macOS 문법)
script -q "$TMP" claude setup-token >/dev/null

TOKEN="$(LC_ALL=C tr -d '\r' <"$TMP" | LC_ALL=C sed 's/\x1b\[[0-9;?]*[A-Za-z]//g' | grep -oE 'sk-ant-oat[0-9A-Za-z_-]{20,}' | tail -1 || true)"
if [ -z "$TOKEN" ]; then
  echo "토큰을 찾지 못했습니다. 승인을 끝냈는지 확인하고 다시 실행하세요." >&2
  exit 1
fi

touch "$ENVF"
cp "$ENVF" "$ENVF.bak-$(date +%Y%m%d%H%M%S)"
grep -v '^CLAUDE_CODE_OAUTH_TOKEN=' "$ENVF" >"$ENVF.tmp" || true
printf 'CLAUDE_CODE_OAUTH_TOKEN=%s\n' "$TOKEN" >>"$ENVF.tmp"
mv "$ENVF.tmp" "$ENVF"
chmod 600 "$ENVF"

# 새벽 작업과 같은 방식(.env.local 적용, 기본 설정 폴더)으로 실제 호출 확인
if env -i HOME="$HOME" USER="$USER" PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin" CLAUDE_CODE_OAUTH_TOKEN="$TOKEN" \
  claude -p "숫자 2만 답해" --model haiku 2>/dev/null | grep -q 2; then
  echo "✅ 등록 완료 — 토큰 끝 4자리 ${TOKEN: -4}. Claude에게 \"넣었어\"라고만 알려 주세요."
else
  echo "⚠️ .env.local 에 넣었지만 시험 호출이 실패했습니다. Claude에게 알려 주세요." >&2
  exit 1
fi
