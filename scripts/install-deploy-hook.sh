#!/usr/bin/env bash
# Install the post-commit hook that deploys every commit made in this checkout.
# Run once per clone; re-running replaces the hook.
set -eo pipefail
cd "$(dirname "$0")/.."

hook=".git/hooks/post-commit"
cat > "$hook" <<'HOOK'
#!/usr/bin/env bash
# Ship every commit. The deploy is fully detached (setsid + nohup) so a commit
# never waits on a build and the deploy survives the terminal or agent session
# that ran the commit. deploy-current.sh takes the lock, so commits in a row
# queue instead of building over each other.
[ "${SKIP_DEPLOY:-0}" = "1" ] && exit 0

repo="$(git rev-parse --show-toplevel)"
log="${DEPLOY_LOG:-/var/log/essentials-deploy.log}"
# A clone without /var/log write access keeps its log with the repo.
[ -w "$(dirname "$log")" ] || log="$repo/.git/deploy.log"

echo "=== $(date -Is) deploy queued for $(git -C "$repo" log --oneline -1)" >> "$log"
setsid nohup "$repo/scripts/deploy-current.sh" >> "$log" 2>&1 < /dev/null &
HOOK
chmod +x "$hook"

echo "Installed $hook"
