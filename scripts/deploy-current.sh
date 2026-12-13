#!/usr/bin/env bash
# Deploy whatever is checked out right now — no fetch, no reset, no branch change.
#
# This is the part of a deploy that actually ships code, shared by
# scripts/deploy-vps.sh (which checks out main first) and the post-commit hook
# (which must ship the commit that was just made, on whatever branch it is on).
# It is safe to run while someone is working: the console build goes to a
# scratch directory and only replaces the live one once it is complete.
set -eo pipefail
cd "$(dirname "$0")/.."

# One deploy at a time: the hook, a manual run and deploy-vps.sh all queue here,
# so two builds never write the same dist or restart the API over each other.
exec 9>.git/deploy.lock
flock -w 3600 9 || { echo "Another deploy is still running; gave up waiting."; exit 1; }

echo "Deploying $(git log --oneline -1)"

# next build inlines NEXT_PUBLIC_* into the bundle and only reads .env files
# inside apps/web, so the root .env has to be exported first — otherwise every
# page fails to prerender with "supabaseUrl is required".
# .env is not shell-safe (MAIL_FROM contains "Name <addr>"), so pull only the
# values the build needs instead of sourcing the whole file.
env_value() { grep -m1 "^$1=" .env | cut -d= -f2- | sed 's/[[:space:]]*$//'; }
export NEXT_PUBLIC_SUPABASE_URL="$(env_value NEXT_PUBLIC_SUPABASE_URL)"
export NEXT_PUBLIC_SUPABASE_ANON_KEY="$(env_value NEXT_PUBLIC_SUPABASE_ANON_KEY)"
export NEXT_PUBLIC_API_URL="${NEXT_PUBLIC_API_URL:-/api}"
# Must match the systemd unit's runtime value, or the HTML and the files disagree
# about where /_next lives and every chunk 404s into the site's index.html.
export NEXT_BASE_PATH="${NEXT_BASE_PATH:-/dashboard}"

npm install --no-audit --no-fund
npm run generate -w @essentials/db
npm run migrate:deploy -w @essentials/db
# Gate: never build or restart the API while a migration is pending or the
# database no longer matches schema.prisma. A client compiled from the new schema
# against the old database 500s every query on the new columns, and the process
# looks healthy until someone opens the page. The systemd unit runs the same
# check, so manual restarts are gated too.
node scripts/check-migrations.mjs
npm run build -w @essentials/db
# dist/ is not committed, so web would typecheck against a stale client without this.
npm run build -w @essentials/api-client
npm run build -w @essentials/api
# Rebuild, restart and verify the dashboard in one step. It builds into a
# scratch directory, so the old build keeps serving until the new one is
# complete, and it fails the deploy unless the served HTML names the build it
# just made. `npm run deploy:console` runs the same step on its own.
scripts/deploy-console.sh

(cd apps/site && npm run build)
rsync -a apps/site/dist/ /var/www/essentialsedm/

# The public vhost is repo-managed, so a rebuilt host cannot fall back to the
# old /live-hls/ proxy that redirected to the internal :8443 port and sent two
# Access-Control-Allow-Origin values. Certbot owns the certificate files; only
# install the vhost once they exist, or nginx -t would fail on a fresh host.
if [ -f /etc/letsencrypt/live/essentialsedm.com/fullchain.pem ]; then
  install -m 0644 deploy/nginx-essentialsedm.conf /etc/nginx/sites-available/essentialsedm
  install -m 0644 deploy/nginx-security-headers.conf /etc/nginx/snippets/essentials-security-headers.conf
  ln -sfn /etc/nginx/sites-available/essentialsedm /etc/nginx/sites-enabled/essentialsedm
  nginx -t
  systemctl reload nginx
else
  echo "nginx vhost: skipped (TLS certificate not issued yet)"
fi

systemctl restart essentials-api
sleep 6
systemctl is-active essentials-api essentials-web

# The media server's HLS transcode is audio-first and repo-managed too (see
# deploy/mediamtx.yml). Only install and restart when it actually changed: a
# mediamtx restart drops every listener, so it must not ride along on normal
# deploys.
if [ -f /opt/mediamtx/mediamtx.yml ]; then
  if ! cmp -s deploy/mediamtx.yml /opt/mediamtx/mediamtx.yml; then
    install -m 0644 deploy/mediamtx.yml /opt/mediamtx/mediamtx.yml
    systemctl is-active --quiet mediamtx && systemctl restart mediamtx
    echo "mediamtx config updated"
  fi
else
  echo "mediamtx: not installed on this host, skipped"
fi
curl -s -o /dev/null -w "site:%{http_code}\n" https://sonus.essentialsedm.com/
curl -s -o /dev/null -w "dashboard:%{http_code}\n" https://sonus.essentialsedm.com/dashboard
curl -s -o /dev/null -w "api:%{http_code}\n" https://sonus.essentialsedm.com/api/auth/me

# The smoke run is the only thing that proves the stack works end to end, so it
# is the deploy gate: it goes through nginx like a real client, and any failing
# check (health, lineup, cookie session, recovery origin, RBAC, door pass) stops
# the script with a non-zero exit instead of reporting a success nobody checked.
echo
echo "Deploy gate: npm run smoke"
API_URL=https://sonus.essentialsedm.com/api npm run smoke

# The plain smoke proves sign-in; this proves the second factor and recovery
# codes against the deployed database and auth service.
echo
echo "Deploy gate: npm run smoke:mfa"
API_URL=https://sonus.essentialsedm.com/api npm run smoke:mfa

# The smoke run proves the HTML and chunks are served; it never executes them.
# This drives a real browser through the login page and a protected route, so a
# dashboard that hydrates into a loading shell fails the deploy instead of
# reaching a user.
echo
echo "Deploy gate: npm run e2e:dashboard"
SITE_URL=https://sonus.essentialsedm.com npm run e2e:dashboard

echo
echo "Deployed $(git log --oneline -1)"
