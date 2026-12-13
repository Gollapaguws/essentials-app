# Public Site QA Scan — Report

- **Scan date:** 2026-12-12, 09:12–09:16 UTC
- **Spec:** [`docs/site-qa-scan-spec.md`](./site-qa-scan-spec.md)
- **Raw evidence:** `docs/site-qa-scan/raw/essentialsedm.com.json`,
  `docs/site-qa-scan/raw/sonus.essentialsedm.com.json`
- **Screenshots (failures):** `docs/site-qa-scan/evidence/<domain>/`
- **Domains:** `essentialsedm.com`, `sonus.essentialsedm.com`
- **Build reference:**
  - `essentialsedm.com` — `/assets/index-CEoLeis2.js`, `/assets/index-BB3ch-Gc.css`
  - `sonus.essentialsedm.com` — `/assets/index-DFsJWsKd.js`,
    `/assets/apiBase-CLPc4eDq.js`, `/assets/index-CelZcMGf.css`
- **Method:** Playwright 1.65.1 / Chromium 158.0.8127.88. Every route at
  390×844, 768×1024 and 1440×900, plus the passive S-series. No account was
  created and no write was made beyond the site's own visit beacon.
  **This was not a penetration test.**

## 1. Summary

`sonus.essentialsedm.com` serves the current build and mostly works: every page
loads with no console errors, no broken images, no horizontal overflow and no
dead links. Its problems are metadata lengths and one gated page.

`essentialsedm.com` is **not running this repository's site**. It serves a
different, legacy Base44 application (`index-CEoLeis2.js`, behind
Cloudflare → Caddy → uvicorn). Only `/` renders; every other public route paints
an in-app "404 Page Not Found" with HTTP 200. That single deployment gap
accounts for 30 of the 33 blocker findings and most of the metadata gaps below.

There is **no exposed secret** in either bundle, no source map, no open redirect,
and no unauthenticated data leak. Public API responses contain only public fields
and `/api/auth/me` correctly returns 401.

| Severity | Grouped issues |
| --- | --- |
| Blocker | 2 |
| High | 2 |
| Medium | 4 |
| Low | 7 |
| **Total** | **15** |

All four Blocker/High findings moved after this snapshot: `SITE-001` no longer
reproduces (the apex now serves the current build), `SITE-002` is deployed and a
P1 re-scan returns 45 pass / 0 findings, `SITE-003` is fixed in the site's `setPageMeta`, and `SITE-004` no longer
reproduces now that the apex uses the repo vhost. The counts above are the scan
run as performed on 2026-12-12 and are left unchanged.

**Phase 2 close-out (2026-12-13).** The last four findings are resolved: SITE-007
(cache parity) and SITE-015 (apex visit beacon) are fixed and verified live,
SITE-013 now ships a real `security.txt`, and SITE-014 is a recorded, accepted
exception (the vendor publishes no hashable embed). Apex auth and `/dashboard`
now `302` to sonus per D1/D3, so one session store serves the console.

Acceptance re-scan, 2026-12-13 (`docs/site-qa-scan/raw/phase2-2026-12-13/`):
**762 pass, 0 fail, 0 warn, 0 findings** across both hosts, all routes and three
viewports, including P11 redirects, P12 robots/sitemap, S1/S2 headers and S13
security.txt. Both hosts serve the same asset hash (`index-BKh6-9JF.js`).


**Top 5 issues**

1. `SITE-001` (Blocker) — `essentialsedm.com` runs the legacy app; every route
   except `/` is an in-app 404.
2. `SITE-002` (Blocker) — `sonus.essentialsedm.com/whats-new` bounces signed-out
   visitors to `/login`.
3. `SITE-003` (High) — the apex site publishes no canonical, no `og:url` and no
   Twitter card on any page.
4. `SITE-004` (High) — the apex origin sends no CSP and no `Permissions-Policy`,
   and HSTS omits `includeSubDomains`.
5. `SITE-005` (Medium) — `/signup`, `/sign-up`, `/dashboard` and `/events/`
   answer `200` instead of redirecting; duplication is left to the SPA.

**Result by domain** (page-run level; one route × viewport = one run)

| Domain | Check results | Pass | Fail | Warn | Skip | Raw findings (Blocker/High) |
| --- | --- | --- | --- | --- | --- | --- |
| `essentialsedm.com` | 33 page runs + 16 domain checks | 217 | 69 | 4 | 23 | 69 (30 / 0) |
| `sonus.essentialsedm.com` | 45 page runs + 16 domain checks | 364 | 23 | 3 | 31 | 23 (3 / 0) |

Raw findings are the script's per-check severities (one per route × viewport). The
15 grouped issues in §3 are the same evidence de-duplicated; `SITE-004` is
escalated to High on triage because §5.8 sets a missing CSP at High, while the
script's heuristic scored it Medium.

## 2. Coverage matrix

`✔` pass · `✘` fail · `–` skip. Essentials has 11 routes because its
`/api/site/events` and `/api/site/djs` return 404, so no detail IDs could be
discovered; sonus has 15 (two events, two DJs, and the deliberate bad-ID route).

| Route | essentialsedm.com | sonus.essentialsedm.com |
| --- | --- | --- |
| `/` | ✔ loads, ✘ 2× h1 | ✔ |
| `/events` | ✘ 404 page | ✔ (title 14 chars) |
| `/events/:id` (×2) | – not discoverable | ✔ |
| `/djs/:id` (×2) | – not discoverable | ✔ (metadata lengths) |
| `/login` | ✘ 404 page | ✔ |
| `/register` | ✘ 404 page | ✔ |
| `/forgot-password` | ✘ 404 page | ✔ |
| `/reset-password` | ✘ 404 page | ✔ (description 42 chars) |
| `/auth/callback` | ✘ 404 page | ✔ (no h1; needs `noindex`) |
| `/privacy` | ✘ 404 page | ✔ |
| `/whats-new` | ✘ 404 page | ✘ redirects to `/login` |
| `/partner` | ✘ 404 page | ✔ |
| `/events/does-not-exist-qa` | ✘ 404 page | ✔ error state renders |
| `/signup`, `/sign-up`, `/dashboard`, `/events/` | ✘ 200, no HTTP redirect | ✘ 200, no HTTP redirect |

**Check coverage**

| Check group | Result | Exception |
| --- | --- | --- |
| P1 route loads | 45 pass / 33 fail | all essentials non-root routes |
| P2 console errors | 78 pass | expected 401/404/429 probes allowlisted |
| P3 request failures | 78 pass | expected signed-out 401s allowlisted |
| P4 metadata | 30 pass / 48 fail | see SITE-003, SITE-008, SITE-009 |
| P5 headings | 72 pass / 6 fail | duplicate h1 (apex), zero h1 (callback) |
| P6 horizontal overflow | 78 pass | none at any width |
| P7 tap targets | 25 pass / 1 fail / 52 skip | one 20 px-high link on callback |
| P8 images | 78 pass | third-party avatar 429 ignored after render |
| P9 hash links | 78 pass | |
| P10 link integrity | 39 links (34 internal, 5 external) | 0 broken; one Facebook share URL returned 400 to the scanner UA but 302 to a browser UA |
| P11 redirects | fail both | see SITE-005 |
| P12 robots/sitemap | sonus pass; apex 404 | see SITE-006 |
| S1–S13 | see §4 | S10 skipped (no QA session supplied) |

## 3. Findings

### SITE-001 — `essentialsedm.com` serves a legacy application, not the repo build

- **Severity:** Blocker
- **Dimension:** links/routes, content, SEO/metadata, security
- **Domain:** `essentialsedm.com`
- **Route(s) / viewport(s):** `/events`, `/login`, `/register`,
  `/forgot-password`, `/reset-password`, `/auth/callback`, `/privacy`,
  `/whats-new`, `/partner`, `/events/does-not-exist-qa` — phone, tablet, desktop
- **Check:** P1 (30 failures), corroborated by S1/S2/P12/S12
- **Observed:** Each route returns HTTP 200 and renders the shell, then paints
  **"404 — Page Not Found — The page "events" could not be found in this
  application."** No shared route works. The origin is a different stack from
  sonus:

  | Signal | `essentialsedm.com` | `sonus.essentialsedm.com` |
  | --- | --- | --- |
  | Entry asset | `/assets/index-CEoLeis2.js` | `/assets/index-DFsJWsKd.js` |
  | `Server` | `cloudflare` (origin `Caddy` / `x-render-origin-server: uvicorn`) | `nginx/1.28.3 (Ubuntu)` |
  | Auth/API | `/api/apps/6ae368e034a3cd7d85cf47f2/entities/User/me` | `/api/auth/me`, `/api/site/*` |

  The legacy app also logs a signed-out Base44 probe (`…/entities/User/me`, 401)
  on every page and returns `405` for `POST /api/site/visit`, the beacon the
  current bundle sends.
- **Evidence:** `raw/essentialsedm.com.json` → `pages[].checks.P1`,
  `scan.build.assets`, `domain_checks.S1/S2/P12/S12`;
  `evidence/essentialsedm.com/events__phone__P3.png`
- **Expected:** Both hosts serve the same `apps/site` build, as the spec states;
  `/events`, `/login`, `/register`, `/privacy`, `/whats-new` and `/partner` are
  public routes (`apps/site/src/App.jsx`).
- **Likely source:** deployment/hosting configuration, not application source.
  The apex is still pointed at the Base44 app;   the current build is only deployed to `/var/www/essentialsedm/` behind
  the sonus vhost.
- **Suggested fix:** point `essentialsedm.com` at the same nginx vhost/build as
  sonus (or deploy `apps/site/dist/` there), then re-run this scan. This is a
  larger deployment change, not a code edit.
- **Status (2026-12-12, after the scan):** no longer reproduces. The apex now
  resolves to the nginx host (`72.62.211.31`, same as sonus) and serves the same
  bundle as sonus (`assets/index-Brw5DLXX.js`, previously the legacy
  `index-CEoLeis2.js`). `/events` returns `200` with no "Page Not Found" shell,
  and `www.essentialsedm.com` answers `301 → https://essentialsedm.com/`. Checked
  by hand with `curl`, not by a second scan — re-run the scanner to close it
  with evidence.

### SITE-002 — `/whats-new` is gated behind login on the sonus site

- **Severity:** Blocker
- **Dimension:** links/routes, content
- **Domain:** `sonus.essentialsedm.com`
- **Route(s) / viewport(s):** `/whats-new` — phone, tablet, desktop
- **Check:** P1 (3 failures)
- **Observed:** Requesting `/whats-new` ends at `/login` (HTTP 200, final URL
  changed) with no changelog content. `/whats-new` is linked from public
  navigation and listed as a public route in the spec.
- **Evidence:** `raw/sonus.essentialsedm.com.json` → `pages[].checks.P1`
  for `/whats-new` (`error_page: null`, `final_url: …/login`)
- **Expected:** A public "what's new" page, per §2 of the spec and the site's
  own navigation.
- **Likely source:** `apps/site/src/pages/WhatsNew.jsx:99-117` — the component
  calls `useAuth()` and returns `<Navigate to="/login" replace />` when
  `!isAuthenticated`.
- **Suggested fix:** quick win — remove the auth gate from `WhatsNew.jsx` and
  render the changelog for everyone (or split the members-only section out).
  If the page is intentionally members-only, remove it from public navigation
  and the sitemap, and treat the redirect as intended.
- **Status (2026-12-12):** closed. `WhatsNew.jsx` no longer calls `useAuth()`, so
  a signed-out visitor gets the changelog instead of a bounce to `/login`, and
  the `WHAT'S NEW` nav entry is no longer marked members-only. Deployed in build
  `assets/index-Dz-kOrLA.js`; a re-run of `node scripts/scan-site.mjs --base
  https://sonus.essentialsedm.com --routes all --viewports all --only P1`
  returned **45 pass, 0 fail, 0 findings** (exit 0).

### SITE-003 — Apex pages have no canonical, `og:url` or Twitter card

- **Severity:** High
- **Dimension:** SEO/metadata
- **Domain:** `essentialsedm.com`
- **Route(s) / viewport(s):** `/` plus all 10 non-root routes, all viewports
  (33 page runs)
- **Check:** P4 (33 failures)
- **Observed:** `<link rel="canonical">` is absent, `og:url` is absent, and no
  `twitter:*` tags are emitted. `og:title`, `og:description` and a valid
  `og:image` (200, `image/png`) are present. Titles are 25 chars and
  descriptions 121 chars, so the gaps are specifically canonical/social URL
  identity.
- **Evidence:** `raw/essentialsedm.com.json` → `pages[].checks.P4.evidence`
  (`canonical: null`, `og.url: null`, `twitter_card: null`)
- **Expected:** Absolute `https` canonical on the requested host and an
  `og:url`/Twitter card, as sonus already emits
  (`apps/site/src/lib/share.js`, `setPageMeta`).
- **Likely source:** two layers. Today it is the legacy apex deployment. There
  is also a latent repo issue: `setPageMeta` defaults `origin`/`brand` to
  `SITE_URL` (`apps/site/.env.production` → `https://sonus.essentialsedm.com`),
  and only `Essentials.jsx` passes `origin: ESSENTIALS_URL`. Shared routes such
  as `Events.jsx` and `Privacy.jsx` pass only `path`, so on the apex they would
  emit a **sonus** canonical even after the current build is deployed.
- **Suggested fix:** deploy the current build (SITE-001), then make
  `setPageMeta` derive the room from `window.location.host` (or pass
  `origin`/`brand` on every shared route) before treating P4 as fixed. Larger
  than a copy change.
- **Status (2026-12-12):** closed. `apps/site/src/lib/share.js` now derives
  `origin` from `window.location.origin` and picks the brand and default
  title/description from the requested room (`isEssentialsRoom()`), with
  explicit `origin`/`brand` still winning, so a shared route on the apex no
  longer claims the label's URL. P4 re-run on both hosts (`--routes all
  --viewports all --only P4`):
  - `essentialsedm.com` — 33 pass / 12 fail, 0 blocker/high. Every route now
    carries a canonical with `canonical_host_matches: true`, e.g.
    `/events` → `https://essentialsedm.com/events`, `og:url` and `og:image` on
    the apex origin, and `twitter:card: summary_large_image`.
  - `sonus.essentialsedm.com` — 30 pass / 15 fail, 0 blocker/high, unchanged
    host-correct metadata.

  The remaining P4 failures are metadata *lengths* (SITE-008) and
  `/auth/callback` publishing no route metadata (SITE-009); neither is a
  canonical or social-URL gap.

### SITE-004 — Apex security headers: no CSP, no Permissions-Policy, HSTS without subdomains

- **Severity:** High
- **Dimension:** security
- **Domain:** `essentialsedm.com`
- **Route(s):** HTML document (once per domain)
- **Check:** S1
- **Observed:** `Strict-Transport-Security: max-age=31536000` (no
  `includeSubDomains`), **no** `Content-Security-Policy`,
  **no** `Permissions-Policy`, `X-Content-Type-Options: nosniff`,
  `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`,
  `Cache-Control: private, no-store`.
  Sonus by contrast sends HSTS with `includeSubDomains`, a CSP
  (`frame-ancestors 'self'; object-src 'none'; base-uri 'self'`),
  `Permissions-Policy`, `nosniff` and `X-Frame-Options: SAMEORIGIN`.
- **Evidence:** `raw/essentialsedm.com.json` → `domain_checks.S1.evidence.headers`
- **Expected:** §5.8 baseline: HSTS with a long max-age and `includeSubDomains`
  where safe, CSP present, `nosniff`, frame protection, `Referrer-Policy`,
  `Permissions-Policy`.
- **Likely source:** the apex edge/origin configuration (Cloudflare → Caddy →
  uvicorn), not `apps/site`. Header ownership must be confirmed with the
  hosting layer before editing nginx.
- **Suggested fix:** add the sonus header set at the apex edge; extend HSTS to
  subdomains. Keep this a launch blocker only if the legacy app remains at the
  apex after SITE-001 is fixed.
- **Status (2026-12-12):** closed. The apex is now served by the same repo vhost
  (`deploy/nginx-essentialsedm.conf` + `deploy/nginx-security-headers.conf`), so
  both hosts answer with `Strict-Transport-Security: max-age=31536000;
  includeSubDomains`, `Content-Security-Policy: frame-ancestors 'self';
  object-src 'none'; base-uri 'self'`, `Permissions-Policy`, `nosniff`,
  `X-Frame-Options: SAMEORIGIN` and `Referrer-Policy:
  strict-origin-when-cross-origin`. Verified with `curl -sSI` against both
  origins; no code change was needed beyond the SITE-001 deployment fix.

### SITE-005 — Aliases and slash variants return 200 instead of redirecting

- **Severity:** Medium
- **Dimension:** links/routes, SEO/metadata
- **Domain(s):** both
- **Route(s):** `/signup`, `/sign-up`, `/dashboard`, `/events/`
- **Check:** P11 (fail both domains)
- **Observed:** All four return `200` with no `Location`. `/signup` and
  `/sign-up` are handled only by a client-side `<Navigate to="/register">`;
  `/events/` serves a second URL for the same page; `/dashboard` serves the
  public shell instead of redirecting to the dashboard origin/login.
  `http://` → `https://` is a single 301 on both, and `www` → apex is a 301.
  Note `http://www.essentialsedm.com/` currently takes two hops
  (`http://www` → `https://www` → apex).
- **Evidence:** `raw/<domain>.json` → `domain_checks.P11.evidence.redirects`
- **Expected:** Single permanent hop to the intended canonical route, so
  crawlers and shared links never see duplicated 200s.
- **Likely source:** nginx server block (`/etc/nginx/sites-enabled/…`) for
  sonus; apex edge rules for essentials. Client-side redirects live in
  `apps/site/src/App.jsx` but cannot produce an HTTP 3xx.
- **Suggested fix:** add explicit `301`s for `/signup`, `/sign-up`, `/events/`
  and a `302`/`301` for `/dashboard` at the vhost/edge. Quick win once the
  owner confirms the canonical dashboard origin.
- **Status (2026-12-13):** closed for `/signup`, `/sign-up` and the trailing
  slash; `/dashboard` was left as it is, because the console already answers
  `/dashboard/` with a 308 to `/dashboard` and the public shell is not served
  for it. `deploy/nginx-essentialsedm.conf` now sends `^/sign-?up/?$` to
  `/register` on the requested host, and `location /` sends any remaining
  trailing-slash public route to the slashless form. The more specific
  locations (`/dashboard/`, `/media/`, `/webmail/`, `/assets/`) are matched
  first, so their directories are not affected. The redirect target is written
  as `https://$host/register`: a relative one is made absolute by nginx with
  `$server_port`, which is the internal 8443 used by the TLS stream and is not
  reachable from outside. Live after the deploy (`eae01cc`, `f6297a2`):
  - `essentialsedm.com` — `/signup` → 301 `/register`, `/sign-up/?x=1` → 301
    `/register?x=1`, `/events/` → 301 `/events`, `/dashboard/` → 308
    `/dashboard`, `/webmail/` → 200
  - `sonus.essentialsedm.com` — `/signup` → 301 `/register`, `/events/` → 301
    `/events`

  P11 re-run on both hosts (`--routes all --viewports all --only P11`): pass
  each, 45 page runs, 0 findings, every case a single hop. `http://www` still
  reaches `https://www` first, but `www.essentialsedm.com` resolves to the old
  Cloudflare origin, not this vhost, so that hop is set at the edge and not in
  this repo.

### SITE-006 — Apex `robots.txt` and `sitemap.xml` are missing

- **Severity:** Medium
- **Dimension:** SEO/metadata
- **Domain:** `essentialsedm.com`
- **Check:** P12 (warn)
- **Observed:** Both `/robots.txt` and `/sitemap.xml` return `404`. Sonus
  returns 200 for both, with 25 sitemap URLs all resolving, `Disallow` covering
  `/dashboard`, `/login`, `/register`, `/auth/`, `/reset-password`,
  `/forgot-password` and `/api/`.
- **Evidence:** `raw/essentialsedm.com.json` → `domain_checks.P12.evidence`
- **Expected:** A robots file that points at a same-host sitemap (§5.1 SEO).
- **Likely source:** legacy apex deployment. The sonus files are served from
  the deployed site root, not generated in `apps/site/src`.
- **Suggested fix:** deploy the current site at the apex (SITE-001); its
  `robots.txt`/`sitemap.xml` then apply. Confirm the sitemap emits the apex
  host, not sonus.
- **Status (2026-12-13):** closed in two steps. The apex deploy (SITE-001)
  restored both files but they still named the label: the static
  `apps/site/public/robots.txt` pointed at the sonus sitemap, and the sitemap
  listed 25 sonus URLs. `apps/api/src/site/sitemap.controller.ts` now builds
  both from the forwarded `Host`, checks it against a `KNOWN_HOSTS` allowlist,
  maps `www` to the apex, and falls back to `SITE_URL` when the host is unknown,
  so a forged host cannot poison a cached file. `deploy/nginx-essentialsedm.conf`
  proxies `/robots.txt` to `/api/site/robots.txt`. The controller has a new spec
  (`sitemap.controller.spec.ts`, 5 tests: apex host, `www`, host with port,
  unknown host, robots sitemap line). Live after the deploy (`c861e5c`):
  - `essentialsedm.com` → `Sitemap: https://essentialsedm.com/sitemap.xml`,
    sitemap 36 `<loc>` entries, all on the apex host
  - `sonus.essentialsedm.com` → `Sitemap: https://sonus.essentialsedm.com/sitemap.xml`,
    sitemap 36 `<loc>` entries, all on the label host

  P12 re-run on both hosts (`--routes all --viewports all --only P12`): 45 pass,
  0 fail, 0 findings each, exit 0.

### SITE-007 — Apex hashed assets are cached for only 7 days, not immutable

- **Severity:** Medium
- **Dimension:** performance-adjacent caching / deployment
- **Domain:** `essentialsedm.com`
- **Check:** S2 (fail)
- **Observed:** `/assets/index-CEoLeis2.js` and `/assets/index-BB3ch-Gc.css`
  return `Cache-Control: public, max-age=604800` (7 days) with no `immutable`.
  Sonus serves every hashed JS/CSS asset with
  `public, max-age=31536000, immutable`, no `Set-Cookie`, correct
  `application/javascript`/`text/css`.
- **Evidence:** `raw/essentialsedm.com.json` → `domain_checks.S2.evidence.assets`
- **Expected:** Hashed assets immutable for a year (§5.8).
- **Likely source:** apex CDN/origin caching rules.
- **Suggested fix:** match the sonus cache policy at the apex. Low-risk edge
  configuration change.
- **Status (2026-12-13):** closed. The apex now serves the repo build and every
  hashed `/assets/*` asset returns `public, max-age=31536000, immutable` with
  `application/javascript`/`text/css` on both hosts; HTML stays `no-cache`.

### SITE-008 — Sonus route metadata falls outside the length bounds

- **Severity:** Medium
- **Dimension:** SEO/metadata
- **Domain:** `sonus.essentialsedm.com`
- **Route(s):**
  - `/events` — title `Events · SONUS` is 14 chars (minimum 15)
  - `/djs/cmvzjhfjs00142ciuihzjjr9q` — title `REM-OD · SONUS` is 14 chars;
    description is 28 chars (minimum 50)
  - `/djs/cmvzbw69600087j8bs0414nyl` — description is 180 chars (maximum 160)
  - `/reset-password` — description is 42 chars (minimum 50)
- **Check:** P4 (15 failures across these routes at three viewports, plus
  `/auth/callback`)
- **Observed:** Canonical host, `og:url`, `og:image` and Twitter card are all
  correct on these routes; only title/description lengths miss. Example:
  `Events · SONUS`, 14 chars; TRI-PHAZER description truncated at 180 chars by
  the page's own `setPageMeta` input.
- **Evidence:** `raw/sonus.essentialsedm.com.json` → `pages[].checks.P4.evidence`
- **Expected:** Title 15–65, description 50–160 (§6.1 P4).
- **Likely source:** `apps/site/src/lib/share.js` — `limit(title, 70)` and the
  description limit of 200 exceed the 65/160 bounds — plus the per-page
  `setPageMeta` inputs in `Events.jsx`, `DjProfile.jsx` and
  `ResetPassword.jsx`.
- **Suggested fix:** quick wins — append a brand suffix to short titles
  (`Events · SONUS` → `Events · SONUS Underground`), give REM-OD a real bio
  fallback, trim the TRI-PHAZER description to ≤160, and lengthen the reset
  page description.
- **Status (2026-12-13):** closed. `setPageMeta` composes inside both bounds
  now: a short page name gains the room's qualifier, a thin description gains
  the room's tagline, and the title/description limits are 65 and 160. Live
  values after the deploy (`7965429`), P4 on both hosts → 45 pass / 0 fail:
  - `essentialsedm.com` — `/events` `Events · ESSENTIALS` (19),
    `/reset-password` description 106, REM-OD description 92, TRI-PHAZER 160
  - `sonus.essentialsedm.com` — `/events` `Events · SONUS Underground` (26),
    REM-OD `REM-OD · SONUS Underground` (26), descriptions 99 and 160

### SITE-009 — `/auth/callback` has no canonical/`og:url` and should be `noindex`

- **Severity:** Low
- **Dimension:** SEO/metadata
- **Domain:** `sonus.essentialsedm.com`
- **Route(s):** `/auth/callback`, all viewports
- **Check:** P4 (3 failures)
- **Observed:** No canonical and no `og:url` while the callback is processing;
  `document.title` is the brand default. The route is a transient auth handler
  and should never be indexed.
- **Evidence:** `raw/sonus.essentialsedm.com.json` → `pages[].checks.P4`
- **Expected:** Utility routes carry `noindex` and need not advertise a
  canonical. `robots.txt` already disallows `/auth/`, but a meta robots tag is
  the reliable signal.
- **Likely source:** `apps/site/src/pages/AuthCallback.jsx` (no `setPageMeta` /
  `setRobots` call).
- **Suggested fix:** call `setRobots("noindex,follow")` on mount; optionally
  exempt callback from canonical checks in the scanner.
- **Status (2026-12-13):** closed. The page now sets its own metadata and
  `robots: noindex,follow`. Live after the deploy (`7965429`):
  `essentialsedm.com` → `Signing you in · ESSENTIALS` (27),
  `sonus.essentialsedm.com` → `Signing you in · SONUS` (22), both with a canonical
  on their own host and a 53-character description.
- **Evidence:** `raw/essentialsedm.com.json` and
  `raw/sonus.essentialsedm.com.json` → `/auth/callback`, `checks.P4.evidence`

### SITE-010 — Apex front page renders two visible `h1` elements

- **Severity:** Low
- **Dimension:** content, accessibility
- **Domain:** `essentialsedm.com`
- **Route(s):** `/` at phone, tablet and desktop
- **Check:** P5 (3 failures)
- **Observed:** Two visible `h1`s, both reading `ESSENTIALS`. Sonus pages have
  exactly one.
- **Evidence:** `raw/essentialsedm.com.json` → `pages[].checks.P5.evidence`
  (`h1_count: 2`, `h1_texts: ["ESSENTIALS","ESSENTIALS"]`)
- **Expected:** One visible `h1` per page (§6.1 P5). The repo's Essentials hero
  (`apps/site/src/components/essentials/Hero.jsx:32`) has a single `h1`.
- **Likely source:** legacy apex app (resolves with SITE-001).
- **Suggested fix:** deploy the current build; if the duplicate persists,
  demote one wordmark to a non-heading element.
- **Status (2026-12-13):** closed. The finding came from the legacy apex app
  (SITE-001). The current build renders one `h1`
  (`apps/site/src/components/essentials/Hero.jsx:32`); the wordmark in
  `RoomChooser` is a `p`, so it adds no heading. P5 re-run on the apex front
  page (`--routes / --viewports all --only P5`): 3 pass, 0 findings, exit 0.
  Live values, the same at phone, tablet and desktop:
  `h1_count: 1`, `h1_texts: ["ESSENTIALS"]`, outline `h1 ESSENTIALS` then four
  `h2` sections, `skipped_levels: false`.

### SITE-011 — Sonus `/auth/callback` has no `h1` or heading outline

- **Severity:** Low
- **Dimension:** content, accessibility
- **Domain:** `sonus.essentialsedm.com`
- **Route(s):** `/auth/callback`, all viewports
- **Check:** P5 (3 failures)
- **Observed:** `h1_count: 0`, empty outline during the callback/loading state.
- **Evidence:** `raw/sonus.essentialsedm.com.json` → `pages[].checks.P5`
- **Expected:** One visible `h1` naming the state ("Signing you in…" / error).
- **Likely source:** `apps/site/src/pages/AuthCallback.jsx` loading branch.
- **Suggested fix:** render an `h1` in the loading and error states; pair with
  SITE-009's `noindex`.
- **Status (2026-12-13):** closed. The loading and error state lines in
  `AuthCallback.jsx` are now the page's `h1` (same size, weight and tracking as
  before, so the look is unchanged). P5 re-run on `/auth/callback` after the
  deploy (`6b3496d`): pass at phone, tablet and desktop, `h1_count: 1`,
  `h1_texts: ["SIGN-IN FAILED"]`, outline a single `h1`.

### SITE-012 — Sonus callback's "Send me a new link" link is 20 px tall

- **Severity:** Low
- **Dimension:** responsive/accessibility
- **Domain:** `sonus.essentialsedm.com`
- **Route(s):** `/auth/callback` at phone
- **Check:** P7 (1 failure)
- **Observed:** An inline `a` with label "Send me a new link" measures
  125 × 20 CSS px, below the 24 × 24 minimum, with no 24 px separation.
- **Evidence:** `raw/sonus.essentialsedm.com.json` → `pages[].checks.P7.evidence`
- **Expected:** 24 × 24 minimum tap target (§6.1 P7).
- **Likely source:** the callback error UI (link rendered by
  `AuthCallback.jsx`/`AuthLayout`).
- **Suggested fix:** add vertical padding or `min-height: 24px` to the link.
- **Status (2026-12-13):** closed. A new `noir-quiet-link--tap` modifier gives
  a standalone quiet link a 24 px minimum box; both callback links use it.
  P7 re-run on `/auth/callback` after the deploy (`6b3496d`): pass at phone,
  no targets under 24 px. Measured on the live page: "Send me a new link"
  133 × 29, "Back to sign in" 102 × 29.

### SITE-013 — No `security.txt` on either domain

- **Severity:** Low
- **Dimension:** security
- **Domain(s):** both
- **Check:** S13 (warn both)
- **Observed:** `sonus.essentialsedm.com/.well-known/security.txt` returns `200
  text/html` — the SPA shell, i.e. the file does not exist. The apex returns
  `404 application/json`.
- **Evidence:** `raw/<domain>.json` → `domain_checks.S13.evidence`
- **Expected:** A file with `Contact:` and `Expires:`, or a published contact
  accepted instead — open question §11 of the spec is still unresolved.
- **Likely source:** static site root (`apps/site/public/`) and nginx.
- **Suggested fix:** add `apps/site/public/.well-known/security.txt` with a
  monitored contact and expiry, and confirm nginx serves dotfiles in that path.
- **Status (2026-12-13):** closed. `apps/site/public/.well-known/security.txt`
  is shipped with a `Contact:` and `Expires:` and served as `text/plain` by an
  explicit nginx location, so the SPA fallback can no longer answer it with
  HTML and a 200. D5 resolved to `info@essentialsedm.com`: it is the only
  monitored address that exists (no `security@` or `privacy@` mailbox is
  provisioned; `/privacy` naming `privacy@` is tracked separately).

### SITE-014 — Jotform chat widget scripts have no SRI

- **Severity:** Low
- **Dimension:** security
- **Domain:** `sonus.essentialsedm.com`
- **Check:** S7 (warn)
- **Observed:** Two third-party scripts load without `integrity`:
  `https://www.jotform.com/…/embed.js` and an agent bundle from
  `https://cdn.jotfor.ms`. They execute in the page origin and can read
  `localStorage`, where the Supabase session lives.
- **Evidence:** `raw/sonus.essentialsedm.com.json` → `domain_checks.S7.evidence`
- **Expected:** Third-party scripts pinned with SRI where the vendor supports
  it, or a documented, minimal trust decision (§5.8).
- **Likely source:** the embed snippet in `apps/site/index.html` (Jotform support
  agent).
- **Suggested fix:** post-launch polish — check whether Jotform publishes a
  versioned, hashable URL; otherwise document the exception. Not a blocker.
- **Status (2026-12-13):** accepted exception. `cdn.jotfor.ms` serves an
  unversioned embed that loads further bundles of its own; there is no stable
  hash to pin and the vendor documents no SRI URL. Recorded in
  `apps/site/index.html` next to the script. Revisit if a versioned URL appears.

### SITE-015 — Apex visit beacon returns 405

- **Severity:** Low
- **Dimension:** links/routes (observability)
- **Domain:** `essentialsedm.com`
- **Check:** S12 (warn)
- **Observed:** `POST /api/site/visit` returns `405` on the apex (sonus returns
  `200` with `RateLimit-*: limit 120, remaining 113`). The current `App.jsx`
  sends this beacon on every page load, so visit analytics from the apex are
  being dropped.
- **Evidence:** `raw/essentialsedm.com.json` → `domain_checks.S12.evidence`
- **Expected:** `2xx` and rate-limit headers on the endpoint the site calls.
- **Likely source:** legacy apex app (resolves with SITE-001).
- **Suggested fix:** no separate change; verify after the apex deployment.
  On the current sonus API the rate-limit controls are present and working.
- **Status (2026-12-13):** closed. With a JSON body (the shape `App.jsx` sends)
  `POST /api/site/visit` returns `200` with `X-RateLimit-*` on both hosts.

## 4. Security posture

Passive, defensive observation only. No exploitation, fuzzing, brute force or
load was attempted. Header values are what the origin served on 2026-12-12.

### 4.1 Per-domain check results

| ID | Check | essentialsedm.com | sonus.essentialsedm.com | Evidence / note |
| --- | --- | --- | --- | --- |
| S1 | Document headers | **fail** | pass | apex: no CSP, no `Permissions-Policy`, HSTS lacks `includeSubDomains`; sonus: HSTS + CSP + `Permissions-Policy` |
| S2 | Asset headers | **fail** | pass | apex 7-day max-age, not immutable; sonus 1-year immutable on all hashed JS/CSS |
| S3 | Transport & hosts | pass | pass | HTTP→HTTPS 301; `www`→apex 301; certs valid 46 days (apex) and 71 days (sonus) |
| S4 | Source maps | pass | pass | no `.map` served; only 1 same-origin script on apex, 15 on sonus |
| S5 | Bundle secrets | warn | warn | only `internal-host` hits; triaged as library defaults, see below |
| S6 | Build/file leakage | pass | pass | `/.env`, `/.git/HEAD`, `/package.json`, `/backup.zip`, `/dist/` all answer `200 text/html` (SPA fallback), not file content |
| S7 | Third-party scripts | pass | warn | sonus loads Jotform from two origins without SRI (SITE-014) |
| S8 | CORS | pass | pass | apex `Allow-Origin: *` without credentials; sonus sends no `Allow-Origin` and `Allow-Credentials: true` only on same-origin requests |
| S9 | Unauth API | pass | pass | events/DJs/changelog expose public fields only; `/api/auth/me` returns 401 |
| S10 | Session storage | skip | skip | no `SCAN_EMAIL`/`SCAN_PASSWORD` was supplied; no authenticated session observed |
| S11 | Redirect safety | pass | pass | `next=https://scan.invalid`, `//scan.invalid`, `%2F%2F…` never left the origin; bogus `code`/reset token show an error, no token in URL |
| S12 | Abuse controls | warn | pass | sonus `RateLimit-*` headers present (`limit 120`); apex beacon 405 (SITE-015) |
| S13 | security.txt | warn | warn | missing on both (SITE-013) |

### 4.2 Header baseline served

| Header | essentialsedm.com | sonus.essentialsedm.com | Assessment |
| --- | --- | --- | --- |
| `Strict-Transport-Security` | `max-age=31536000` | `max-age=31536000; includeSubDomains` | apex should add `includeSubDomains` |
| `Content-Security-Policy` | *(absent)* | `frame-ancestors 'self'; object-src 'none'; base-uri 'self'` | apex missing; sonus policy is narrow but has no `script-src`/`default-src` |
| `X-Content-Type-Options` | `nosniff` | `nosniff` | ok |
| `X-Frame-Options` | `DENY` | `SAMEORIGIN` | ok |
| `Referrer-Policy` | `strict-origin-when-cross-origin` | `strict-origin-when-cross-origin` | ok |
| `Permissions-Policy` | *(absent)* | `camera=(self), microphone=(self), display-capture=(self), geolocation=(self)` | apex missing |
| `Cache-Control` (HTML) | `private, no-store` | `no-cache` | both revalidate |
| `Cache-Control` (hashed asset) | `public, max-age=604800` | `public, max-age=31536000, immutable` | SITE-007 |
| `Server` | `cloudflare` (origin Caddy/uvicorn) | `nginx/1.28.3 (Ubuntu)` | sonus leaks its nginx version; cosmetic |

### 4.3 What an observer sees

The apex is fronted by Cloudflare and proxies to a Caddy/uvicorn origin. Sonus
is a plain nginx server that announces `nginx/1.28.3 (Ubuntu)`. The current
sonus bundle contains the public Supabase `anon` key (expected) and no
`service_role` key, private key, Stripe secret, database URL or cloud token. The
only pattern hits were library literals: `http://localhost:…`, `127.0.0.1` and
`this.internal` inside the bundled Supabase client — no credential and no
internal hostname. Jotform chat loads from two third-party script origins (`www.jotform.com`,
`cdn.jotfor.ms`); API and realtime traffic goes to the Supabase project host.
Public API
responses expose event/DJ/site fields only; `/api/auth/me` is 401 without a
token; no stack traces or SQL appeared in error bodies. No source maps are
served. No secret needed rotation.

## 5. Cleanup log

| Item | Action | Disposition |
| --- | --- | --- |
| QA test account | not created | no mailbox/alias was supplied, so the register flow was not walked (S10 skipped) |
| Visit beacon | the browser loaded pages normally; the site's own `POST /api/site/visit` fired | sonus 200; apex 405. No record created by the scanner beyond normal visit counting |
| Rate-limit probe | one `POST /api/site/visit` from S12 | counted as a normal visit; nothing to remove |
| Auth attempts | none | no login, reset or registration submitted |
| Other state | none | no cookies or storage were written by the scanner |

Nothing needs manual cleanup. Because no account was used, the authenticated
half of the spec (register → callback → login → logout, S10) remains unverified.

## 6. Out of scope / not verified

- **Not a penetration test.** No exploitation, fuzzing, brute force, credential
  stuffing or denial-of-service was attempted.
- **Authenticated session behaviour (S10) was not checked** — no QA account or
  mailbox was supplied. Password reset and register/login were therefore not
  walked end-to-end; only their unauthenticated landing states were observed.
- **Interaction depth was "loads and links".** Tabs, filters, carousels, modals,
  share buttons and media playback were not exercised; live-stream playback was
  not tested.
- **External link destinations were status-checked only** (plus one Facebook
  share URL that returned 400 to the scanner UA and 302 to a browser UA).
- **Performance / Core Web Vitals** were not measured.
- **Dashboard (`/dashboard`), mobile app, API internals and database** were not
  audited.
- **Dependency vulnerabilities** are covered separately by
  `node scripts/check-production-audit.mjs`.
- **Header ownership** (Cloudflare vs Caddy vs nginx) is not confirmed; SITE-004
  and SITE-007 name the observed layer, not the config file.
- **`security.txt` policy** (create vs accept an existing contact) is still open
  per §11 of the spec.
