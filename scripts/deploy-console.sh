#!/usr/bin/env bash
# Rebuild the dashboard from this checkout, restart the dashboard service, and
# refuse to report success until the served HTML names the build just produced.
#
# This exists because a restart alone once left the live console on a Nov 24
# build for days: the process was healthy, so nothing looked wrong. Building in
# a scratch directory keeps the old build serving until the new one is complete,
# and the served-build check catches a stale process, a failed restart, or a
# build stamped with the wrong environment.
#
# Dashboard only. The API and public site have their own steps in deploy-vps.sh.
set -eo pipefail
cd "$(dirname "$0")/.."

SERVICE="${WEB_SERVICE:-essentials-web.service}"
DASHBOARD_URL="${DASHBOARD_URL:-http://127.0.0.1:4200/dashboard}"
ASSET_BASE="${ASSET_BASE:-http://127.0.0.1:4200}"

# .env is not shell-safe (MAIL_FROM contains "Name <addr>"), so pull only the
# values next build needs instead of sourcing the whole file. Already-exported
# values win, which keeps a full deploy in charge of its own environment.
env_value() { grep -m1 "^$1=" .env 2>/dev/null | cut -d= -f2- | sed 's/[[:space:]]*$//'; }
export NEXT_PUBLIC_SUPABASE_URL="${NEXT_PUBLIC_SUPABASE_URL:-$(env_value NEXT_PUBLIC_SUPABASE_URL)}"
export NEXT_PUBLIC_SUPABASE_ANON_KEY="${NEXT_PUBLIC_SUPABASE_ANON_KEY:-$(env_value NEXT_PUBLIC_SUPABASE_ANON_KEY)}"
# Must match the systemd unit's runtime values, or the HTML and the files
# disagree about where /_next lives and every chunk 404s into index.html.
export NEXT_PUBLIC_API_URL="${NEXT_PUBLIC_API_URL:-/api}"
export NEXT_BASE_PATH="${NEXT_BASE_PATH:-/dashboard}"
# Stamped into every page. The served HTML carries it, so this deploy can tell
# its own build from whatever the service was still holding.
export NEXT_PUBLIC_BUILD_ID="${NEXT_PUBLIC_BUILD_ID:-$(date +%s%3N)}"

# next build rewrites this generated file; keep the checkout as it was.
NEXT_ENV_BACKUP=""
if [ -f apps/web/next-env.d.ts ]; then
  NEXT_ENV_BACKUP="$(mktemp)"
  cp apps/web/next-env.d.ts "$NEXT_ENV_BACKUP"
fi
restore_checkout() {
  if [ -n "$NEXT_ENV_BACKUP" ]; then
    cp "$NEXT_ENV_BACKUP" apps/web/next-env.d.ts
    rm -f "$NEXT_ENV_BACKUP"
  fi
}
trap restore_checkout EXIT

fail() {
  echo "deploy:console: $*" >&2
  # Put the previous build back rather than leaving the service on a build whose
  # freshness we could not prove.
  if [ -d apps/web/.next-old ]; then
    rm -rf apps/web/.next
    mv apps/web/.next-old apps/web/.next
    systemctl restart "$SERVICE" || true
    echo "deploy:console: rolled back to the previous build" >&2
  fi
  exit 1
}

echo "Deploying dashboard build $NEXT_PUBLIC_BUILD_ID"
npm run generate -w @essentials/db
npm run build -w @essentials/db
npm run build -w @essentials/api-client

# Build into a scratch directory so the running server keeps serving a complete
# build. A failed build therefore changes nothing.
export NEXT_DIST_DIR=.next-build
rm -rf apps/web/.next-build
npm run build -w @essentials/web
rm -rf apps/web/.next-old
mv apps/web/.next apps/web/.next-old 2>/dev/null || true
mv apps/web/.next-build apps/web/.next

systemctl restart "$SERVICE" || fail "could not restart $SERVICE"

# Wait for the service to come back and for the HTML to name this build. The
# port is refused for the first second or two of the restart, so failed curls
# are expected here and must not abort the script.
echo "Waiting for $DASHBOARD_URL to serve build $NEXT_PUBLIC_BUILD_ID…"
served=""
for _ in $(seq 1 30); do
  if ! systemctl is-active --quiet "$SERVICE"; then
    fail "$SERVICE is not active after restart"
  fi
  page="$(curl -fsS "$DASHBOARD_URL/login?deploy=$NEXT_PUBLIC_BUILD_ID" 2>/dev/null || true)"
  served="$(printf '%s' "$page" | sed -n 's/.*<meta name="essentials-build" content="\([^"]*\)".*/\1/p' | head -n1)"
  [ "$served" = "$NEXT_PUBLIC_BUILD_ID" ] && break
  sleep 1
done
[ "$served" = "$NEXT_PUBLIC_BUILD_ID" ] ||
  fail "served build '${served:-none}' is not '$NEXT_PUBLIC_BUILD_ID' — the console is behind the source"

# A stale process can serve old HTML; a mismatched .next serves chunks that 404.
# Load the stylesheet the new HTML names, which is what breaks on a bad swap.
page="$(curl -fsS "$DASHBOARD_URL/login?deploy=$NEXT_PUBLIC_BUILD_ID" 2>/dev/null || true)"
css_path="$(printf '%s' "$page" | grep -o '[^"]*_next/static/css/[^"]*\.css' | head -n1 || true)"
[ -n "$css_path" ] || fail "served HTML names no stylesheet"
css_status="$(curl -s -o /dev/null -w '%{http_code} %{content_type}' "$ASSET_BASE$css_path" 2>/dev/null || true)"
case "$css_status" in
  200*text/css*) ;;
  *) fail "stylesheet $css_path answered $css_status" ;;
esac

rm -rf apps/web/.next-old
echo "Dashboard is live on build $NEXT_PUBLIC_BUILD_ID ($SERVICE, $DASHBOARD_URL)"
