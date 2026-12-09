#!/bin/bash
# blog.db 일일 백업 → 비공개 리포 (kkyu92/blog-autopilot-db-backup) 에 SQL dump commit + push.
#
# - 이 리포 (blog-autopilot) 는 PUBLIC 이라 DB 를 여기에 올리면 안 됨. 백업은 별도 PRIVATE 리포.
# - 바이너리 대신 `.dump` 텍스트를 커밋: git delta 압축이 잘 돼서 매일 커밋해도 리포가 거의 안 큼.
# - 복원: sqlite3 restored.db < blog.sql
# - launchd: ~/Library/LaunchAgents/com.user.blog-db-backup.plist (매일 08:30 KST)
#
# Env (선택):
#   DATABASE_PATH       기본 ~/projects/blog-autopilot/data/blog.db
#   BACKUP_REPO_DIR     기본 ~/backups/blog-autopilot-db-backup
set -euo pipefail

export PATH="/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin"

DB="${DATABASE_PATH:-$HOME/projects/blog-autopilot/data/blog.db}"
REPO="${BACKUP_REPO_DIR:-$HOME/backups/blog-autopilot-db-backup}"
SQLITE=/usr/bin/sqlite3   # PATH 상 다른 sqlite3 (Android SDK 등) 회피

ts() { date '+%Y-%m-%d %H:%M:%S'; }

[ -f "$DB" ] || { echo "$(ts) [backup] DB not found: $DB" >&2; exit 1; }
[ -d "$REPO/.git" ] || { echo "$(ts) [backup] backup repo not cloned: $REPO" >&2; exit 1; }

TMP_DB="$(mktemp -t blogdb).db"
trap 'rm -f "$TMP_DB"' EXIT

# online backup (WAL 포함 일관 스냅샷) → 무결성 확인 → dump
"$SQLITE" "$DB" ".backup '$TMP_DB'"
CHECK="$("$SQLITE" "$TMP_DB" 'PRAGMA integrity_check;')"
[ "$CHECK" = "ok" ] || { echo "$(ts) [backup] integrity_check failed: $CHECK" >&2; exit 1; }
"$SQLITE" "$TMP_DB" .dump > "$REPO/blog.sql.tmp"
mv "$REPO/blog.sql.tmp" "$REPO/blog.sql"

cd "$REPO"
git pull -q --rebase origin main 2>/dev/null || true
git add blog.sql
if git diff --cached --quiet; then
  echo "$(ts) [backup] no change"
  exit 0
fi
git commit -q -m "backup $(date '+%Y-%m-%d %H:%M')"
git push -q origin HEAD:main
echo "$(ts) [backup] pushed $(git rev-parse --short HEAD) ($(wc -c < blog.sql | tr -d ' ') bytes)"
