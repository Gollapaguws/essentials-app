# Deploy and Rollback Runbook

Status: Active
Applies to: production VPS (`/opt/essentials/app`), `essentialsedm.com`,
`sonus.essentialsedm.com`
Companion:
[`docs/app-improvement-program-spec.md`](../app-improvement-program-spec.md) §8.2A/G,
[`deploy/backup/README.md`](../../deploy/backup/README.md)

> Read §4 before rolling back. Database migrations are **forward-only** in this
> repo: reverting code without checking the migration is how a rollback turns
> one broken page into a broken API.

## 1. Topology

| Piece | Where | Port / unit |
| --- | --- | --- |
| nginx TLS entry | host, stream router 443 → vhost 8443 | `nginx` |
| Public site (Vite build) | `/var/www/essentialsedm` | static, vhost `:8443` |
| Dashboard (Next.js) | `apps/web`, proxied at `/dashboard` | `essentials-web.service`, `127.0.0.1:4200` |
| API (NestJS) | `apps/api/dist/main.js` | `essentials-api.service`, `127.0.0.1:4000` |
| Postgres | Docker Compose service `postgres` | `127.0.0.1:5432` |
| Redis | Docker Compose service `redis` | `127.0.0.1:6379` |
| Supabase (auth/storage) | local stack | `127.0.0.1:54321`, proxied at `/supabase/` |
| MediaMTX / HLS | host services | `/live-hls/`, `/hls/` |
| Uptime watcher | systemd timer | `essentials-uptime.timer` |
| Nightly backup | systemd timer | `essentials-backup.timer` |

Environment: `/opt/essentials/app/.env` (untracked). The deploy scripts read only
the `NEXT_PUBLIC_*` values from it and export them for the build; everything else
is loaded by the systemd `EnvironmentFile`.

## 2. Access and responsibilities

- Deploy user: an account with write access to `/opt/essentials/app`, permission
  to `systemctl restart essentials-web essentials-api`, `nginx`, and Docker
  Compose.
- The agent may deploy unattended **only** when all of §3 passes and no event is
  live (§5).
- A human reviews and merges the PR; the agent does not push to `main`.
- Alert mailbox and escalation contact: `ALERT_EMAIL` in
  `/etc/essentials-backup.conf` (backup alerts) and the owner's address for
  telemetry/deploy alerts. Do not hardcode addresses in this file.

## 3. Pre-flight checklist

Run from `/opt/essentials/app` unless stated otherwise.

- [ ] The change is on its own branch, reviewed, and merged by a human.
- [ ] `git log --oneline -1` and `git status --short` recorded; tree is clean.
- [ ] No live event: §5 returns `none`.
- [ ] Tests for the touched surface pass:
  - API: `npm test --workspace @essentials/api` and
    `npx tsc --noEmit -p apps/api`
  - Web: `npm run build --workspace @essentials/web` and
    `npm run lint --workspace @essentials/web`
  - Site: `npm run build --workspace @essentials/site`
  - Mobile (if touched): `npx tsc --noEmit -p apps/mobile`
- [ ] Contrast gate if UI changed: `npm run check:contrast`.
- [ ] Migration reviewed: additive and backward-compatible with the currently
      running code. If not, this deploy needs a two-step release (§4.3).
- [ ] Backup is recent: `systemctl list-timers essentials-backup.timer` and
      `rclone lsf idrive:essentials-backups --recursive | tail`.
- [ ] Disk space: `df -h /` shows > 2 GB free.
- [ ] TLS certificate has > 14 days left:
      `openssl s_client -servername sonus.essentialsedm.com -connect sonus.essentialsedm.com:443 </dev/null 2>/dev/null | openssl x509 -noout -enddate`
- [ ] Release snapshot taken (below).

### 3.1 Release snapshot (rollback artifacts)

```bash
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p /opt/essentials/releases/"$STAMP"
git rev-parse HEAD > /opt/essentials/releases/"$STAMP"/sha
cp -a apps/web/.next /opt/essentials/releases/"$STAMP"/web-next 2>/dev/null || true
cp -a apps/api/dist /opt/essentials/releases/"$STAMP"/api-dist 2>/dev/null || true
cp -a /var/www/essentialsedm /opt/essentials/releases/"$STAMP"/site 2>/dev/null || true
echo "$STAMP" > /opt/essentials/releases/LATEST
```

Keep the last three releases. This is what makes an API or site rollback
possible; `dist/` and the site build are not in git.

## 4. Deploy

### 4.1 Full deploy (normal path)

```bash
cd /opt/essentials/app
git fetch origin --prune
git checkout main
git reset --hard origin/main
scripts/deploy-current.sh
```

`deploy-current.sh` performs, in order:

1. acquires `.git/deploy.lock` (one deploy at a time);
2. exports the `NEXT_PUBLIC_*` values from `.env`;
3. `npm install --no-audit --no-fund`;
4. `prisma generate` + `prisma migrate deploy`;
5. `scripts/check-migrations.mjs` — refuses to continue on pending migration or
   schema drift;
6. builds db, api-client and api;
7. builds the dashboard via `deploy-console.sh` into `.next-build`, swaps
   `.next-old`/`.next`, restarts `essentials-web`, and verifies the served HTML
   names the new build and its stylesheet returns `200 text/css`;
8. builds the site and rsyncs `apps/site/dist/` to `/var/www/essentialsedm/`;
9. installs the nginx vhost + security-header snippet if the certificate exists,
   runs `nginx -t`, reloads nginx;
10. restarts `essentials-api`, waits 6 s, checks both units and three URLs;
11. runs `npm run smoke`, `npm run smoke:mfa`, `npm run e2e:dashboard` as deploy
    gates.

Do not run the steps individually "to save time"; the gates are the deploy.

### 4.2 Dashboard only

```bash
cd /opt/essentials/app
npm run deploy:console
```

Use for a web-only change. It still verifies the served build id and stylesheet,
and automatically restores `.next-old` on failure.

### 4.3 Two-step release for a breaking migration

If the new code requires a column/table that the old code cannot tolerate:

1. Deploy the additive migration alone (backward-compatible), verify the old code
   still works.
2. Deploy the code that uses it.
3. Remove the old column/table in a later release, never in the same deploy.

`prisma migrate deploy` cannot undo a migration. Rolling back the code while the
migration stays applied is safe only when the old code ignores the new schema.

### 4.4 Site only

```bash
cd /opt/essentials/app
npm run build --workspace @essentials/site
rsync -a --delete apps/site/dist/ /var/www/essentialsedm/
```

Do **not** use `--delete` without first checking `/var/www/essentialsedm/media/`
and any generated `sitemap.xml`/`robots.txt` are not served from that directory.
At present media lives under `/var/www/essentialsedm/media/` and the sitemap is
proxied to the API, so `--delete` would remove media if it were inside `dist/`.
Safer default: `rsync -a apps/site/dist/ /var/www/essentialsedm/` (no delete).

### 4.5 API only

```bash
cd /opt/essentials/app
npm run build -w @essentials/db
npm run build -w @essentials/api-client
npm run build -w @essentials/api
systemctl restart essentials-api
sleep 6
systemctl is-active essentials-api
curl -fsS http://127.0.0.1:4000/api/health | jq .
```

## 5. Live-event guard

No deploy from 30 minutes before doors until the night closes. Check the public
feed and the event status:

```bash
curl -fsS https://sonus.essentialsedm.com/api/site/events \
  | jq -r '.[] | select(.status=="live") | "\(.id) \(.title) \(.date)"'
```

Also check the dashboard **Go Live** screen or the door screen if someone is
already operating. If either shows activity, stop. The only exception is a
security incident or a total outage, and then the owner must be told before the
deploy starts.

## 6. Post-deploy verification

| Check | Command | Pass |
| --- | --- | --- |
| API readiness | `curl -fsS https://sonus.essentialsedm.com/api/health` | `ok: true`, DB and Redis ok |
| Site | `curl -s -o /dev/null -w '%{http_code}' https://sonus.essentialsedm.com/ https://essentialsedm.com/` | `200` both |
| Dashboard | `curl -s https://sonus.essentialsedm.com/dashboard/login \| grep essentials-build` | new build id |
| Login hydration | `SITE_URL=https://sonus.essentialsedm.com npm run e2e:dashboard` | all checks pass |
| Session/auth | `API_URL=https://sonus.essentialsedm.com/api npm run smoke` | pass |
| MFA | `API_URL=https://sonus.essentialsedm.com/api npm run smoke:mfa` | pass |
| Public routes | `node scripts/scan-site.mjs --base https://sonus.essentialsedm.com --only P1,P4,P11 --viewports all --routes /,/events,/login` | no new fails |
| Site headers | `node scripts/scan-site.mjs --base https://essentialsedm.com,https://sonus.essentialsedm.com --only S1,S2 --routes / --viewports desktop` | no new fails |
| Logs | `journalctl -u essentials-api -u essentials-web -n 80 --no-pager` | no new exceptions |
| Sentry (once enabled) | project release list | release SHA present, no new spike |

A deploy is **accepted** on these checks. The telemetry baseline is reviewed
later; it is not a deploy gate.

## 7. Rollback

### 7.1 Decide first

| Symptom | Action |
| --- | --- |
| Dashboard build bad, API/site healthy | §7.2 (dashboard only) |
| Site assets/routes broken | §7.3 (site only) |
| API 5xx after deploy, DB schema compatible | §7.4 (API only) |
| Migration changed the schema in a way old code cannot read | §7.5 (database restore; owner approval) |
| Auth/provider or data corruption | Stop, page the owner, §7.5 |

Do not "fix forward" during an active event. Roll back first, diagnose after.

### 7.2 Dashboard rollback

`deploy-console.sh` leaves the previous build in `apps/web/.next-old` until the
new one is verified. If it failed, it already restored it. To roll back manually:

```bash
cd /opt/essentials/app/apps/web
mv .next .next-failed
mv .next-old .next
systemctl restart essentials-web
sleep 4
curl -fsS http://127.0.0.1:4200/dashboard/login | grep essentials-build
```

If `.next-old` is gone (a successful deploy removed it), restore the snapshot:

```bash
STAMP="$(cat /opt/essentials/releases/LATEST)"
rm -rf /opt/essentials/app/apps/web/.next
cp -a /opt/essentials/releases/"$STAMP"/web-next /opt/essentials/app/apps/web/.next
systemctl restart essentials-web
```

### 7.3 Site rollback

```bash
STAMP="$(cat /opt/essentials/releases/LATEST)"
rsync -a /opt/essentials/releases/"$STAMP"/site/ /var/www/essentialsedm/
curl -s -o /dev/null -w '%{http_code}\n' https://sonus.essentialsedm.com/
```

Then re-run `node scripts/scan-site.mjs ... --only P1,P4` for the affected host.

### 7.4 API rollback (schema-compatible)

```bash
cd /opt/essentials/app
PREV="$(cat /opt/essentials/releases/LATEST)"
PREV_SHA="$(cat "/opt/essentials/releases/$PREV/sha")"
git checkout "$PREV_SHA"   # detached HEAD; this is the snapshot taken in §3.1
# or: git checkout <previous-sha> from the PR/commit log
npm install --no-audit --no-fund
npm run build -w @essentials/db
npm run build -w @essentials/api-client
npm run build -w @essentials/api
systemctl restart essentials-api
sleep 6
curl -fsS https://sonus.essentialsedm.com/api/health
```

This rebuilds from source. If the previous `dist` snapshot is known-good and the
checkout cannot be rebuilt quickly, use the snapshot instead:

```bash
systemctl stop essentials-api
rm -rf /opt/essentials/app/apps/api/dist
cp -a /opt/essentials/releases/"$STAMP"/api-dist /opt/essentials/app/apps/api/dist
systemctl start essentials-api
```

After rollback, return the checkout to `main` when the incident is closed; do not
leave a detached HEAD for the next deploy.

### 7.5 Database restore (last resort, owner approval required)

Only when the migration is incompatible or data is corrupted. Restore into a
scratch database first, verify, then swap. Follow
[`deploy/backup/README.md`](../../deploy/backup/README.md) exactly:

```bash
rclone copy idrive:essentials-backups/<stamp> /tmp/restore
gpg --decrypt --passphrase-file /root/.config/essentials/backup.passphrase \
  /tmp/restore/app-db.dump.gpg > /tmp/app-db.dump
docker compose exec -T postgres createdb -U essentials essentials_restore
docker compose exec -T postgres pg_restore -U essentials -d essentials_restore \
  --no-owner < /tmp/app-db.dump
# verify counts/rows, then switch the application database name or restore over it
```

Stop `essentials-api` and the backup timer before restoring over the live
database. Record what data was lost between the dump and the incident. This step
requires the owner's explicit approval; do not run it unattended.

## 8. Incident first five minutes

1. Confirm the scope: dashboard, API, site or auth.
2. Check the deploy log and the release SHA; was there a deploy in the last hour?
3. Run `/api/health` and the three surface URLs.
4. If a deploy caused it, roll back the affected surface (§7). Do not debug on
   production.
5. If data or auth is involved, stop writes (owner decision), preserve logs, and
   follow the privacy incident process.
6. Record the timeline, commands, symptoms and outcome in the incident note.
7. Only then fix forward on a branch.

## 9. Verification commands (copy/paste)

```bash
# units and ports
systemctl is-active essentials-api essentials-web nginx
ss -ltnp | grep -E ':(4000|4200|8443|5432|6379)\b'

# health and surfaces
curl -fsS https://sonus.essentialsedm.com/api/health | jq .
for u in https://sonus.essentialsedm.com/ https://essentialsedm.com/ \
         https://sonus.essentialsedm.com/dashboard; do
  printf '%s -> ' "$u"; curl -s -o /dev/null -w '%{http_code}\n' "$u"
done

# deploy gates
npm run smoke
npm run smoke:mfa
npm run e2e:dashboard

# site QA subset
node scripts/scan-site.mjs \
  --base https://essentialsedm.com,https://sonus.essentialsedm.com \
  --only P1,P4,P11,S1,S2 --routes / --viewports desktop --out /tmp/site-check

# logs
journalctl -u essentials-api -u essentials-web -n 100 --no-pager
```

## 10. Post-deploy actions

- [ ] Sentry release created/verified with the deployed SHA (once enabled).
- [ ] Deploy notice posted to the owner (surface, SHA, time, verification).
- [ ] Release snapshot retained; prune to the last three.
- [ ] If rollback happened, open a follow-up with the failing check and the
      missing test that would have caught it.
- [ ] Update this runbook if a step was wrong or missing.
