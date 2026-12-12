# Phase 2 — Public Site Consolidation Plan

Status: Draft for approval
Window: Weeks 3–4 (10 working days)
Source evidence: [`docs/site-qa-scan-report.md`](./site-qa-scan-report.md),
[`docs/site-qa-scan-spec.md`](./site-qa-scan-spec.md)
Program parent: [`docs/app-improvement-program-spec.md`](./app-improvement-program-spec.md) §9
Owner decisions still open: §9

---

## 1. Why this phase

The QA scan found the two public domains are **not the same application**:

| | `essentialsedm.com` | `sonus.essentialsedm.com` |
| --- | --- | --- |
| Entry asset | `/assets/index-CEoLeis2.js` | `/assets/index-DFsJWsKd.js` |
| Server | `cloudflare` → Caddy/uvicorn (legacy Base44) | `nginx/1.28.3` + repo build |
| Non-root routes | in-app "404 Page Not Found" at HTTP 200 | working |
| Canonical / `og:url` | missing on all pages | correct per page |
| `robots.txt` / `sitemap.xml` | 404 | 200, 25 URLs |
| CSP / Permissions-Policy | missing | present |
| Hashed asset cache | 7 days, not immutable | 1 year, immutable |

Everything below assumes the repo build at `/var/www/essentialsedm` becomes the
only public origin for both hosts. The sonus side already has the right shape;
the work is the apex cutover plus the host-awareness the one-bundle design
currently lacks.

**Definition of done:** both domains serve the same asset hashes; the QA
P-series and S1/S2/P11/P12 pass on both; no Blocker/High finding remains; the
apex no longer depends on Base44.

## 2. Target behaviour

| Concern | Target |
| --- | --- |
| Hosting | One nginx vhost, one `apps/site/dist`, both names |
| Landing | `/` = ESSENTIALS on apex, Home on sonus (already host-based in `src/lib/room.js`) |
| Canonical | Absolute URL on the **request host**, per route |
| `og:url` / Twitter | Same host as canonical |
| Static HTML metadata | Host-correct before JavaScript runs (two HTML shells, §4.2) |
| Auth | Remains on `sonus.essentialsedm.com`; apex auth routes redirect there (§4.4) |
| `/dashboard` | 302 to the sonus dashboard from the apex |
| Aliases | `/signup`, `/sign-up` → 301 `/register`; `/events/` → 301 `/events` |
| robots/sitemap | 200 on both, each URL on its own host |
| Headers | Same baseline on both (HSTS + CSP + Permissions-Policy + nosniff + frame + referrer) |
| Hashed assets | `public, max-age=31536000, immutable` on both |
| `/whats-new` | Public on both |
| `/auth/callback` | `noindex`, one `h1`, 24 px link |
| Security contact | `/.well-known/security.txt` on both |

## 3. Decisions required before build

| # | Decision | Recommended | Why it blocks |
| --- | --- | --- | --- |
| D1 | Does apex authentication work, or redirect to sonus? | **Redirect to sonus** in Phase 2 | Supabase `site_url` and redirect allowlist are sonus-only; a session created on one host is not visible on the other. Multi-origin auth is a Phase 3 project. |
| D2 | Is `/whats-new` public? | **Yes** | It is linked publicly, in the sitemap and disallowed by nothing; the QA report flags the login bounce as a Blocker. |
| D3 | Is the apex dashboard the same dashboard? | **302 to `https://sonus.essentialsedm.com/dashboard`** | One console origin avoids a second auth/session store. |
| D4 | Static no-JS metadata on the apex | **Two HTML shells in one Vite build** (§4.2) | Otherwise an apex share/unfurl shows SONUS branding. |
| D5 | Security contact for `security.txt` | `security@essentialsedm.com` or the published privacy contact | Check the mailbox exists before publishing. |
| D6 | Cloudflare mode at cutover | Proxy on, Full (strict) to the origin certificate | Avoids mixed-content and origin-cert errors during DNS switch. |

## 4. Workstreams

### 4.1 W1 — Cutover plumbing (1 day)

- Confirm the certificate covers `essentialsedm.com`, `www.essentialsedm.com`
  and `sonus.essentialsedm.com`:
  `openssl x509 -in /etc/letsencrypt/live/essentialsedm.com/fullchain.pem -noout -text | grep DNS`.
- Confirm 443 stream → `127.0.0.1:8443` works for all three names.
- Lower the apex DNS TTL to 300 s at least 24 h before cutover.
- Snapshot the current apex origin (DNS records, Base44 project id) so rollback
  is a DNS change, not a rebuild.
- Keep the legacy Base44 app running and untouched until 48 h after cutover.

**Exit:** a `curl --resolve` request to the VPS with
`Host: essentialsedm.com` returns the repo build (or a documented blocker).

### 4.2 W2 — Host-aware metadata and static shells (2–3 days)

The current bundle hard-codes SONUS as the metadata origin:

- `apps/site/src/lib/apiBase.js`: `SITE_URL` is build-time
  (`VITE_SITE_URL` → `https://sonus.essentialsedm.com`).
- `apps/site/src/lib/share.js`: `origin = SITE`, `brand = "SONUS"`, and `DEFAULTS`
  are SONUS copy. Only `Essentials.jsx` passes an `origin`.
- `apps/site/src/pages/Events.jsx`, `Privacy.jsx`, `Partner.jsx`, `WhatsNew.jsx`,
  `DjProfile.jsx`, `EventDetail.jsx` pass `path` but no `origin`/`brand`.
- `apps/site/index.html` is entirely SONUS-branded (title, description, OG,
  JSON-LD) and is served on both hosts.

Changes:

1. Add `siteOrigin()` and `roomBrand()` beside `room.js`:
   - allowlist `essentialsedm.com`, `www.essentialsedm.com`,
     `sonus.essentialsedm.com`;
   - fall back to `ESSENTIALS_URL`/`SONUS_URL` for SSR/build contexts.
2. `share.js`: default `origin` to `siteOrigin()`, `brand` to `roomBrand()`;
   make `DEFAULTS` a function of the room (ESSENTIALS copy on apex, SONUS copy on
   sonus). Keep the same tag set.
3. Remove per-page hard-coded `SITE_URL` in `EventDetail.jsx` (share URL and
   `organizer.url`) and `Home.jsx`; use the room-aware origin. Update
   `Essentials.jsx` to the same helper (it can keep `ESSENTIALS_URL` but should
   not be the only page that is correct).
4. Vite two-shell build:
   - add `apps/site/essentials.html` with ESSENTIALS title/description/OG/
     JSON-LD and the same `<script type="module" src="/src/main.jsx">`;
   - add it as a second rollup input in `apps/site/vite.config.js`;
   - nginx `map $host $shell` → `/index.html` for sonus, `/essentials.html` for
     apex/www, with `try_files $uri $shell` in `location /`.
   - Keep client-side metadata authoritative; the shells only fix no-JS unfurls.
5. Fix the metadata length limits while here:
   - `share.js` currently allows title 70 and description 200; the QA bound is
     65/160. Ensure the **resolved** title (including `· SONUS`) is ≤65 and the
     description ≤160.
   - Give `REM-OD` a description ≥50 chars and the TRI-PHAZER description ≤160.

Files: `apps/site/src/lib/room.js`, `apiBase.js`, `share.js`,
`pages/*.jsx`, `index.html`, new `essentials.html`, `vite.config.js`,
`deploy/nginx-essentialsedm.conf`.

**Exit:** in a preview, `P4` passes on `/`, `/events`, `/privacy`, `/partner`
and one DJ/event detail on **both** hosts; `view-source` on apex shows ESSENTIALS
title and `og:site_name`.

### 4.3 W3 — Canonical host, redirects and aliases (1 day)

In `deploy/nginx-essentialsedm.conf`, before the SPA fallback:

```nginx
location = /signup   { return 301 /register; }
location = /sign-up  { return 301 /register; }
location = /events/  { return 301 /events; }
```

- Apex only: `/dashboard` and `/dashboard/` → 302
  `https://sonus.essentialsedm.com$request_uri` (D3).
- Apex only: `/login`, `/register`, `/forgot-password`, `/reset-password` → 302
  to the same path on sonus (D1), preserving `next` only when it is a sonus path.
- Apex `/auth/callback`: 302 to `https://sonus.essentialsedm.com/login` **without
  the query string**, so a one-time `code` is never forwarded to another origin.
  If a code ever lands here, it is discarded and the visitor starts again on
  sonus.
- Point `http://www.essentialsedm.com` directly at
  `https://essentialsedm.com$request_uri` (today it takes two hops via
  `https://www`).
- Confirm `www` → apex remains a single 301; `http` → `https` one 301.
- Keep `/supabase/`, `/api/`, `/media/`, `/hls/`, `/live-hls/`, `/sitemap.xml`
  unchanged.
- Do not redirect `/api/` or `/media/`.

**Exit:** P11 passes for `/signup`, `/sign-up`, `/events/`, `/dashboard` and the
HTTP/HTTPS + www/apex matrix; auth routes on apex land on sonus with no loop.

### 4.4 W4 — Auth-origin boundary (0.5 day, with D1)

Cross-origin session issue: the Supabase client is proxied at `/supabase/` on
each host, so a session created on `sonus` is not present on `essentialsedm.com`
(or vice versa). `supabase/config.toml` lists only sonus in `site_url` and
`additional_redirect_urls`.

Phase 2 position:

- Apex is a **public brand site**; it does not authenticate. Its auth routes
  302 to sonus.
- Do not add the apex to Supabase redirect URLs in this phase; doing so without a
  shared-cookie design creates half-signed-in states.
- Multi-origin auth (auth subdomain or shared cookie) is Phase 3 work with the
  onboarding scope.

**Exit:** from apex, `/login` lands on sonus `/login`; completing sign-in stays
on sonus; no redirect loop and no token in a cross-origin URL.

### 4.5 W5 — robots, sitemap and host-correct URLs (1 day)

- `apps/api/src/site/sitemap.controller.ts` uses `process.env.SITE_URL`; change
  it to derive the origin from the request `Host` (allowlist the three hosts) so
  the apex sitemap lists apex URLs.
- Serve a host-correct robots file:
  - simplest: add `GET /api/site/robots` beside the sitemap, host-derived, and
    proxy `/robots.txt` to it the way `/sitemap.xml` is proxied;
  - remove the static `apps/site/public/robots.txt` hard-coded sonus sitemap, or
    keep it only as a fallback with a site-relative sitemap if the spec permits.
- Sitemap must include `/whats-new` only if D2 makes it public.
- Add `/.well-known/security.txt` to `apps/site/public/.well-known/` and verify
  nginx serves dotfiles in that directory (test with `curl -i`).

**Exit:** P12 passes on both hosts; sitemap `loc` values all use the requesting
host; `security.txt` returns 200 with `Contact:` and `Expires:` (S13).

### 4.6 W6 — Headers and cache parity (0.5 day)

The repo snippet already has the right shape
(`deploy/nginx-security-headers.conf`): HSTS with `includeSubDomains`, nosniff,
`SAMEORIGIN`, referrer policy, Permissions-Policy and a narrow CSP. The apex
legacy edge does not.

- Ensure the snippet is included on every `location` that serves HTML, assets,
  media and HLS (it is already repeated there; keep it).
- Confirm hashed `/assets/` returns `public, max-age=31536000, immutable` and
  HTML returns `no-cache`.
- Decide whether to add `script-src`/`default-src` to the CSP; if added, it must
  allow the Vite bundle, Jotform and MediaMTX. Recommendation: keep the current
  narrow policy in Phase 2 and schedule a stricter CSP with nonces in Phase 6.
- Remove the nginx version token if the owner wants (`server_tokens off;`); low
  priority.

**Exit:** S1 and S2 pass on both hosts.

### 4.7 W7 — Public route and content fixes (1 day)

- `apps/site/src/pages/WhatsNew.jsx`: remove the auth gate (D2) and render the
  changelog publicly, or remove it from nav/sitemap if D2 says no.
- `AuthCallback.jsx`: render an `h1` in loading/error states; call
  `setRobots("noindex,follow")`; give "Send me a new link" a ≥24 px target.
- `robots.txt`: keep `/auth/` disallowed.
- Metadata lengths from W2.
- Verify the TRI-PHAZER rename is consistent and no unintended `N.N.` appears in
  public copy; the bio's `N.N.` is intentional and stays.
- Jotform SRI: ask the vendor for a versioned URL; if unavailable, record the
  exception in the telemetry/security notes rather than removing the support
  widget in this phase.

**Exit:** `/whats-new` 200 with content on both; P5/P7/S13 pass; P4 passes for
the routes in W2.

### 4.8 W8 — Cutover and verification (1 day + 48 h watch)

Run the cutover only after W1–W7 pass against the VPS via `Host` header.

1. Confirm the apex DNS TTL is 300 s.
2. Change the apex A/CNAME to the VPS (Cloudflare proxy on, Full strict).
3. Purge the Cloudflare cache for HTML and `/assets/*`.
4. Run the verification matrix (§5) immediately.
5. Watch for 48 h; keep Base44 available for DNS rollback.

**Rollback:** restore the previous DNS record to Base44, purge cache, verify the
legacy site answers. No code or database change is involved. Keep the old origin
credentials until the 48 h watch ends.

## 5. Verification matrix

| Check | Target | Command |
| --- | --- | --- |
| Both hosts load `/` | 200, correct landing | `curl -sI https://essentialsedm.com/ https://sonus.essentialsedm.com/` |
| Same build | identical asset hash | `grep -o 'assets/index-[^"]*'` on both HTML shells |
| Full QA P-series | no fail | `node scripts/scan-site.mjs --base https://essentialsedm.com,https://sonus.essentialsedm.com --routes all --viewports all --only P1,P2,P3,P4,P5,P6,P7,P8,P9,P10` |
| Redirects | P11 pass | same script `--only P11` |
| robots/sitemap | P12 pass | same script `--only P12` |
| Headers | S1/S2 pass | same script `--only S1,S2` |
| security.txt | S13 pass | `curl -i https://<host>/.well-known/security.txt` |
| Apex no-JS metadata | ESSENTIALS title/OG | `curl -s https://essentialsedm.com/ \| grep -E '<title>\|og:site_name'` |
| Auth boundary | apex → sonus, no loop | `curl -sI https://essentialsedm.com/login` |
| Dashboard | apex 302 to sonus | `curl -sI https://essentialsedm.com/dashboard` |
| TLS | valid, >14 days | `openssl s_client …` |
| Auth smoke | still works on sonus | `API_URL=https://sonus.essentialsedm.com/api npm run smoke` |

Save the before/after JSON under `docs/site-qa-scan/raw/` and attach the diff to
the PR. The phase is accepted only when the scan shows no new Blocker/High and
every SITE-00x item in scope is closed.

## 6. Ten-day schedule

| Day | Work |
| --- | --- |
| 1 | W1 cutover plumbing; certificate/DNS snapshot; TTL lowered |
| 2–3 | W2 room-aware origin/brand; metadata limits |
| 4 | W2 two HTML shells + nginx map; preview both hosts |
| 5 | W3 redirects and canonical hosts; W4 auth boundary |
| 6 | W5 sitemap/robots/security.txt |
| 7 | W6 headers/cache; W7 whats-new + callback fixes |
| 8 | Full pre-cutover scan against the VPS via `Host`; fix blockers |
| 9 | DNS cutover, purge, verification matrix |
| 10 | Buffer, 48 h watch starts; document rollback state |

If D1/D2/D5 are not answered by day 2, W4/W5/W7 slip and the cutover moves; do
not cut over with auth or robots unresolved.

## 7. Risks

| Risk | Impact | Mitigation |
| --- | --- | --- |
| Cross-origin auth half-works | Users appear signed out | D1: apex auth redirects to sonus; no apex Supabase redirect entries yet |
| Cloudflare caches the old app | Apex serves stale/404 content | Purge HTML/assets; TTL 300; verify with cache-busting query |
| Certificate does not cover a name | TLS failure at cutover | Check SAN in W1; issue/renew before DNS change |
| Static shells drift from `share.js` | Wrong no-JS metadata | One shared source of copy; test both shells in the scan |
| Sitemap lists sonus URLs on apex | SEO duplication | Host-derived sitemap; assert every `loc` host |
| Redirect loop on `/dashboard` or auth | Console unusable from apex | Test `curl -I` chains; cap redirects; no self-redirect |
| Losing Base44 access after cutover | No rollback | Keep the project and DNS snapshot until 48 h watch ends |
| CSP breaks Jotform/HLS if tightened | Chat or player dies | Keep the current policy in Phase 2; tighten in Phase 6 with tests |
| SEO loss during switch | Temporary ranking dip | Same content, 301s, canonical host, sitemap resubmission |

## 8. Out of scope

- Multi-origin authentication, auth subdomain or shared cookies (Phase 3).
- Custom domains for future tenants (SaaS decision).
- New design/brand work; the ESSENTIALS/SONUS visual system is fixed.
- A stricter CSP with nonces (Phase 6).
- Removing the Jotform widget or changing support tooling.
- Content rewrites beyond the metadata/copy fixes listed.
- Deploying a second build per host; the target is one build, two shells.

## 9. Open questions

| # | Question | Default |
| --- | --- | --- |
| 1 | D1: apex auth redirect vs multi-origin now? | Redirect to sonus |
| 2 | D2: is `/whats-new` public? | Yes |
| 3 | D3: apex `/dashboard` target? | 302 to sonus `/dashboard` |
| 4 | D5: which mailbox for `security.txt`? | Published privacy contact, after confirming it exists |
| 5 | Is Cloudflare proxy retained at the apex, or DNS-only to the VPS? | Proxy on, Full (strict) |
| 6 | Should the apex keep a visible link to sonus login/dashboard? | Yes, in the footer/nav if the brand wants it |
| 7 | Who owns the Base44 project and can confirm it is safe to retire after 48 h? | Owner |
