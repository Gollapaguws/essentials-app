#!/usr/bin/env bash
# Install the post-commit hook that deploys every commit made in this checkout.
# Run once per clone; re-running replaces the hook.
set -eo pipefail
cd "$(dirname "$0")/.."

hook=".git/hooks/post-commit"
cat > "$hook" <<'HOOK'
#!/usr/bin/env bash
# Ship every commit. The deploy runs in the background so a commit never waits
# on a build, and takes a lock so two commits in a row queue instead of racing.
[ "${SKIP_DEPLOY:-0}" = "1" ] && exit 0

repo="$(git rev-parse --show-toplevel)"
log="${DEPLOY_LOG:-/var/log/essentials-deploy.log}"
# A clone without /var/log write access keeps its log with the repo.
[ -w "$(dirname "$log")" ] || log="$repo/.git/deploy.log"

{
  echo "=== $(date -Is) deploy for $(git -C "$repo" log --oneline -1)"
  flock -w 3600 9
  "$repo/scripts/deploy-current.sh"
  echo "=== $(date -Is) deploy finished"
} 9>"$repo/.git/deploy.lock" >>"$log" 2>&1 </dev/null &
HOOK
chmod +x "$hook"

echo "Installed $hook"
