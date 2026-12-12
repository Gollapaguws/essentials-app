# Public Site QA Scan — Specification

Short name: `site-qa-scan`
Status: Draft for approval
Author: Buffy (interviewed with the project owner)
Date: 2026-12-12

## 1. Request

> "DO A thorough scan on site"

Interpreted, after interview, as: a **full QA audit of the live public website across both
domains**, produced as a **written Markdown report with a fix list**, without changing any
code as part of the scan itself. A **passive security review** was added on request after
the first draft (see §5.8).

## 2. Background

One Vite bundle (`apps/site`) serves two public front doors:

| Domain | Landing page | Role |
| --- | --- | --- |
| `essentialsedm.com` | `Essentials` page (`src/pages/Essentials.jsx`) | ESSENTIALS brand room |
| `sonus.essentialsedm.com` | `Home` (`src/pages/Home.jsx`) | SONUS label site |

The landing page is chosen by hostname (`isEssentialsRoom()` in `src/lib/room.js`); every
route underneath is shared. Live assets are served from `/var/www/essentialsedm/`, deployed
by syncing `apps/site/dist/`. The authenticated dashboard (`apps/web`, `/dashboard`) and the
API (`apps/api`) are **out of scope** except where the public site calls them.

### Public routes in scope

- `/` — landing (differs per domain)
- `/events` — event listing
- `/events/:id` — event detail
- `/djs/:id` — DJ profile
- `/login`, `/register`, `/forgot-password`, `/reset-password`, `/auth/callback`
- `/privacy`, `/whats-new`, `/partner`
- `/signup`, `/sign-up` (redirects to `/register`)
- Unknown paths (`*`) — expected to render the landing page with `noindex,follow`

## 3. Goals

1. Establish, with evidence, whether every public page works for a first-time visitor on both
   domains at phone, tablet and desktop widths.
2. Surface broken routes/links, form and auth defects, layout breakage, content/copy
   inconsistencies, and SEO/metadata gaps.
3. Hand back a prioritised fix list precise enough that each item can be picked up without
   re-investigating the site.

## 4. Non-goals

- No code changes, no redeploy, no dependency upgrades as part of this task.
- No dashboard, mobile app, API internals, or database audit.
- No load or stress testing, and no penetration testing — the security review is passive and
  non-exploitative (§5.8).
- No judgment calls on marketing copy beyond consistency with the repo and docs.

## 5. Scope decisions (from interview)

### 5.1 Dimensions

| Dimension | In scope | Notes |
| --- | --- | --- |
| Links and route health | Yes | Every visible internal/external link, redirects, 404/5xx, hard-refresh deep links |
| Forms and auth flows | Yes | Register, login, forgot/reset password, partner and any public forms |
| Responsive layout | Yes | Three widths per page; overflow, overlap, unreachable controls, tap targets |
| Content and copy | Yes | Placeholders, typos, wrong/stale artist and event names, mixed ESSENTIALS/SONUS branding |
| SEO and metadata | Yes | Title, description, canonical, OG/Twitter image, robots, sitemap, per-domain correctness |
| Console / network errors | Opportunistic | Not a primary dimension, but any JS exception or failed request encountered is recorded |
| Performance / Core Web Vitals | No | Not requested in this pass |
| Security review | Yes | Passive only: auth flows, response headers, exposed secrets, public API surface |

### 5.2 Environment

- Scan the **live production** sites over HTTPS — real server, real data, real TLS/headers.
- Do not scan a local build. If production behaviour is ambiguous, reproduce read-only
  locally to identify the source file, but report against production.
- Record the deployed build if this is discoverable (asset hashes in `index.html`) so the
  report can be tied to a known bundle.

### 5.3 Viewports

Each page is checked at:

1. Phone — 390 × 844
2. Tablet — 768 × 1024
3. Desktop — 1440 × 900

No 320px, landscape-phone or 1920 matrix in this pass.

### 5.4 Interaction depth

"Loads and links": open each route at each viewport and follow every visible navigation item
and link. Beyond loading:

- Tabs, filters, carousels, modals, share buttons and media players are **not** exhaustively
  exercised; click them only where they are the obvious next step of a link check.
- Bad IDs (`/events/does-not-exist`, `/djs/0`), empty states, throttled networks and rapid
  repeat clicks are out of scope for this pass, though a bad-ID result noticed in passing is
  reported.

### 5.5 Live writes and test accounts

- **One** throwaway account may be created through the public register flow, using a clearly
  labelled address on a domain we control, and it must be removed or disabled after the scan.
- Auth flows to be checked: register (Google-only sign-up path and any legacy password
  entry points), login, forgot-password request, reset-password landing, auth callback,
  and the redirect behaviour of `/signup` and `/sign-up`.
- Do not use the existing `admin@` or `curator@` production accounts for this scan.
- Do not submit tips, partner enquiries or live-chat messages with real content; if a form
  must be submitted to observe validation, stop at the first validation boundary where
  possible.

### 5.6 Canonical source for copy

The **repo and docs are canonical** (`docs/`, `apps/site/src`, brand guidelines PDF, release
notes). The live site is treated as potentially drifted. Findings should say what the repo
says, what the live site says, and where the source string lives. Copy is not critiqued on
taste — only on inconsistency with the repo, internal contradiction, or obvious error
(typo, placeholder, stale date, wrong artist/event name).

### 5.7 Exclusions

- No account or data creation beyond the single labelled test account.
- Check external link targets (status, destination) but do not browse third-party sites
  beyond confirming the target resolves.
- No load or stress traffic; normal browsing pace only.
- No live-stream or media-player testing (not requested; players are checked only for
  layout/presence, not playback).

### 5.8 Security review scope

This is a **passive, defensive review** of what a normal visitor can observe. It is not a
penetration test, a vulnerability assessment with exploitation, or a compliance
certification, and it must never be described as one.

#### Rules of engagement

- No exploitation, fuzzing, brute force, credential stuffing, or denial-of-service.
- No attempts to bypass authentication, escalate privileges, or access another user's data.
  If an access-control flaw is suspected, stop at the observation and record it.
- No scanning of hosts other than the two public domains and the API origin the site itself
  calls. No port scanning, directory brute forcing, or third-party scanners.
- No destructive writes. The only account created is the single labelled QA account (§5.5).
- Limit auth attempts to one per flow. Do not retry a failing login more than once.
- Stop and report immediately if any of the following is observed, without probing further:
  a live secret in a served bundle, an unauthenticated endpoint returning other users' data,
  or a redirect that leaves the site with a token attached.
- Findings that include a real secret are reported **redacted**; the value is never written
  into the repo. The owner is told which credential to rotate, out of band.

#### Auth flows

Observed through the public UI, with the single test account:

- OAuth sign-in start and `/auth/callback` handling: PKCE/state present, a garbage or replayed
  `code` produces a clean error rather than a token or a blank page.
- Where the session token is stored (Supabase client defaults), whether it is readable from
  `localStorage`, and whether logout clears it from every tab.
- `ProtectedRoute` behaviour: a signed-out visitor deep-linking to a gated route is redirected
  to login and returns to the intended path after sign-in.
- Redirect targets: `next`/`redirect`/`returnTo` parameters must not send the browser to
  another origin, including protocol-relative (`//host`) and encoded (`%2F%2Fhost`) forms.
- Password reset: request response does not reveal whether an address exists; the reset page
  rejects a missing/expired token with a usable message.
- Client-side role handling: roles should come from `GET /api/auth/me`, not from token claims
  or a client-writable store. Confirm no privileged role checks are enforced only in the SPA.
- MFA for privileged roles is a dashboard concern (out of scope); only note whether the
  public login path leaks that a privileged account exists.

#### Response headers and transport

Checked per domain on the HTML document and on a hashed JS asset:

- `Strict-Transport-Security` (present, `max-age` ≥ 6 months, `includeSubDomains` where safe)
- `Content-Security-Policy` (or report-only) and whether `script-src`/`connect-src` are
  meaningfully restrictive rather than `*`/`unsafe-eval` everywhere
- `X-Content-Type-Options: nosniff`
- `X-Frame-Options` or CSP `frame-ancestors` (clickjacking)
- `Referrer-Policy`, `Permissions-Policy`
- `Cross-Origin-Opener-Policy` / `Cross-Origin-Resource-Policy` where relevant
- `Cache-Control` on HTML (should revalidate) versus hashed assets (long-lived, immutable)
- HTTP → HTTPS redirect is a single permanent hop; no plaintext service on port 80 that
  serves content; no duplicate `www`/apex pair both returning `200` with different canonicals
- Banner/version leakage: `Server`, `X-Powered-By`, framework version strings

#### Exposed secrets and build leakage

Scan every same-origin script the pages actually load (entry bundle plus lazily imported
chunks discovered at runtime) for:

- Supabase `service_role` JWTs or `SUPABASE_SERVICE_ROLE_KEY` — never acceptable client-side;
  the public `anon` key is expected and is not a finding.
- Stripe `sk_live_`/`sk_test_` secrets; publishable `pk_` keys are expected.
- Private keys (`BEGIN ... PRIVATE KEY`), database URLs (`postgres://`, `postgresql://`,
  `mongodb+srv://`), cloud credentials (`AKIA…`, `ghp_…`, `xox…`), generic `api_key`/
  `secret`/`token` assignments with high-entropy values.
- `.env` files, `/.git/`, backup or editor artefacts, and source maps served in production.
- HTML comments or inline config exposing internal hostnames, ticket IDs, TODO/FIXME notes,
  or unpublished contact details.

Third-party scripts are noted with their origins; absence of Subresource Integrity is a Low
finding unless the script can read auth state, in which case it is High.

#### Public API surface

- Unauthenticated `GET` on the endpoints the site calls (events, DJs, site settings) returns
  only public fields — no emails, phone numbers, internal notes, or admin flags.
- `GET /api/auth/me` without a token returns `401`, not `200` with an empty profile.
- CORS: `Access-Control-Allow-Origin` is not `*` when credentials are allowed, and reflects
  only expected origins.
- Rate-limit or abuse controls are observable on public `POST` endpoints the site uses
  (visit tracking, tips, partner enquiries) via status codes or `RateLimit-*` headers.
- Error responses do not include stack traces, SQL, or internal paths.

#### Security severity

Security findings use the same scale as §7, with these defaults: a live secret, an
unauthenticated data leak, or an auth bypass is **Blocker**; a missing HSTS/CSP,
clickjacking exposure, or open redirect is **High**; missing `nosniff`/`Referrer-Policy`,
served source maps, or a missing security contact is **Medium** to **Low**.

#### Explicitly out of scope

- Server, API and database hardening beyond what the public response reveals.
- Dependency vulnerability scanning — covered separately by
  `scripts/check-production-audit.mjs`.
- Dashboard and mobile auth, MFA enrolment, and internal admin endpoints.
- Phishing, social engineering, physical access, and denial-of-service.

## 6. Method

1. **Inventory.** Snapshot `index.html` from both domains; list asset hashes as the build
   reference. Enumerate routes from `src/App.jsx` and from links found while crawling.
2. **Crawl.** Use Playwright against installed Chromium. At each route × viewport, capture:
   final URL, HTTP status, page title, console errors, failed requests, `document.title`,
   meta description, canonical, OG tags, visible H1, horizontal overflow
   (`scrollWidth > innerWidth`), and any element wider than the viewport.
3. **Links.** Extract every `href`; classify internal/external; check internal targets for
   status and route match; check externals for reachability. Include footer, nav, in-page
   CTAs and event/DJ cards.
4. **Forms.** Inspect required fields, labels, autocomplete, error messaging and disabled
   states. Walk the single test account through register → callback → landing, then login and
   logout. Request a password reset and confirm the email is queued without changing any
   account other than the test one.
5. **Visual review.** Capture each route at each width; inspect for overlap, clipped text,
   unreadable contrast against the cosmic backdrop, and controls below the fold or off-canvas.
6. **Content diff.** Grep source data files (`src/data/*`, copy in `src/pages/*`) against
   rendered text; flag mismatches, placeholders and stale dates. Explicitly verify the
   current artist name `TRI-PHAZER` appears consistently and no `N.N.` remains in public copy.
7. **SEO.** Confirm per-domain `<title>`/description/canonical/OG image, that
   `essentialsedm.com` and `sonus.essentialsedm.com` do not claim each other's canonical,
   that unknown routes get `noindex`, and that `robots.txt` / `sitemap.xml` (if present)
   resolve and are correct.
8. **Security.** Passive checks only, per §5.8 and the S-series in §6.1: headers and
   transport, served-bundle secret patterns, source maps, CORS, unauthenticated API fields,
   redirect safety, and one attempt at each auth error path.
9. **Cleanup.** Remove/disable the test account, revert any state touched, and note anything
   that could not be cleaned up.

Tooling: Playwright scripts under `scripts/` are the established pattern; temporary diagnostic
scripts may be written and must be deleted afterwards, or promoted into a re-runnable script
only if the owner asks for one.

### 6.1 Automated check catalogue

Each check has a stable ID, is run at every route × viewport unless marked once-per-domain,
and emits a machine-readable record. "Pass" is the assertion the script makes; anything else
is `fail` (with the failing evidence) or `skip` (with a reason, e.g. feature absent).

#### Page integrity

| ID | Check | How it is performed | Pass condition | Evidence fields |
| --- | --- | --- | --- | --- |
| P1 | Route loads | `page.goto(url, {waitUntil:'load'})`, then wait 750 ms for hydration | HTTP status < 400, `#root` has ≥ 1 element child, no navigation away from the requested path | `route, requested_url, final_url, status, ttfb_ms, load_ms, root_child_count` |
| P2 | Console errors | `page.on('console')` for `type === 'error'`, plus `page.on('pageerror')` | Zero uncaught errors; allowlisted third-party noise recorded as `info` | `errors: [{type, text, location, allowlisted}]`, `pageerrors: [{message, stack_first_frame}]` |
| P3 | Request failures | `page.on('requestfailed')` and `page.on('response')` where `status ≥ 400`, same-origin or `VITE_API_URL` origin | No failed document, script, stylesheet, font, or API call the page depends on | `failures: [{url, method, resource_type, status, failure_text, initiator}]` |
| P4 | Metadata | Read `document.title`, `meta[name=description]`, `link[rel=canonical]`, `meta[property^=og:]`, `meta[name^=twitter:]`, `meta[name=robots]` | Title 15–65 chars and non-empty; description 50–160 chars; canonical absolute `https` and same host as the request; `og:title`, `og:image`, `og:url` present; `og:image` returns `200` with an image content type | `title, description_length, canonical, canonical_host_matches, og:{title,description,image,image_status,url,type}, twitter_card, robots` |
| P5 | Heading structure | `document.querySelectorAll('h1')` filtered to visible, plus h1–h3 outline | Exactly one visible `h1` with non-empty text; no skipped outline levels | `h1_count, h1_texts, outline:[{level,text}]` |
| P6 | Horizontal overflow | Compare `documentElement.scrollWidth` to `innerWidth`; then walk `body *`, keep elements whose `getBoundingClientRect().right > innerWidth + 1` and that are visible | `scrollWidth ≤ innerWidth + 1` at all three viewports | `viewport, scroll_width, inner_width, overflow_px, offenders:[{selector, tag, text_80, rect:{x,y,w,h}}]` (max 10) |
| P7 | Tap targets (mobile only) | Visible `a, button, input, select, textarea, [role=button]` with `getBoundingClientRect()` | Every target ≥ 24 × 24 CSS px, or has ≥ 24 px spacing to its nearest neighbour | `targets:[{selector, label, w, h}]` for those below threshold |
| P8 | Broken images | For each `img`, wait for `complete`, check `naturalWidth > 0`; fetch each `src` directly once | All images decode; no `404`/`403` sources; `alt` attribute present (empty allowed only inside a link with its own label) | `images:[{src, alt_present, alt, natural_w, natural_h, fetch_status, visible}]` |
| P9 | Anchors and hash links | For each `a[href^="#"]`, resolve target `id`/`name` | Target exists, or a smooth-scroll handler is registered for it | `hash_links:[{href, target_found}]` |
| P10 | Link integrity | Collect every `a[href]` and `area[href]`; classify internal/external; dedupe; internal checked by request, external by `HEAD` then `GET` fallback, 10 s timeout, max 3 redirects | Internal: `2xx` or expected `3xx` to a live route. External: `2xx/3xx`; `403/429` from bot-blocking hosts reported as `unverified`, not failed | `links:[{href, text_80, source_route, kind, scheme, status, final_url, redirects, error}]`; `mailto:`/`tel:` recorded, not fetched |
| P11 | Redirects and aliases | `GET` with `redirect: 'manual'` on `/signup`, `/sign-up`, `/dashboard`, a trailing-slash variant, and `http://` for each domain | One hop, permanent status, lands on the intended route; `http` upgrades to `https`; apex/`www` resolve to a single canonical host | `redirects:[{from, status, location, hops, final_url}]` |
| P12 | robots and sitemap | `GET /robots.txt`, `/sitemap.xml`; parse `Sitemap:`/`Disallow:`; fetch up to 25 sitemap URLs | Files return `200` with the right content type; no accidental `Disallow: /`; sitemap URLs `2xx` and same host | `robots_status, robots_rules, sitemap_status, url_count, sampled:[{url,status}]` |

#### Security

| ID | Check | How it is performed | Pass condition | Evidence fields |
| --- | --- | --- | --- | --- |
| S1 | Response headers — document | `GET` each domain's HTML, read headers | HSTS present (`max-age` ≥ 15552000); `nosniff`; frame protection; `Referrer-Policy`; CSP present and not `*` for `script-src` | `domain, status, headers:{hsts, csp, csp_report_only, xcto, xfo, frame_ancestors, referrer_policy, permissions_policy, coop, corp, server, x_powered_by}` |
| S2 | Response headers — assets | `GET` the entry JS and one CSS asset per domain | Hashed assets `Cache-Control: public, max-age≥31536000, immutable`; no `Set-Cookie` on static assets; correct `Content-Type` | `asset, status, cache_control, content_type, set_cookie, etag` |
| S3 | Transport and host canonicalisation | `curl`-style requests for `http://` and `https://` on apex, `www`, and the `sonus` subdomain; inspect TLS issuer/expiry | HTTPS only, one permanent redirect from HTTP, valid certificate with ≥ 14 days left, single canonical host per brand | `hosts:[{host, scheme, status, location, tls_issuer, tls_expires_at, days_left}]` |
| S4 | Source maps exposed | For each loaded script, request `<script_url>.map` and `sourceMappingURL` target | `404` (or non-`200`) in production; no `//# sourceMappingURL=` pointing at a served file | `maps:[{script_url, source_mapping_url, map_status, map_bytes}]` |
| S5 | Secrets in served bundles | Fetch every same-origin script loaded during the crawl (entry + runtime-discovered chunks); regex scan (see patterns below) | No service-role key, private key, `sk_live_`, DB URL, or cloud token. Public Supabase `anon` key and Stripe `pk_` are expected and reported as `expected_public` | `hits:[{bundle_url, pattern_id, redacted_match, match_length, context_redacted, entropy}]`, `public_keys_detected:[...]` |
| S6 | Build and file leakage | Request `/.env`, `/.env.local`, `/.git/HEAD`, `/package.json`, `/.DS_Store`, `/backup.zip`, `/dist/`; inspect HTML comments and inline JSON for internal hosts/TODO/internal emails | All return `404`/`403`; no internal hostnames, ticket IDs, unpublished addresses | `probes:[{path,status,content_type,bytes}]`, `comment_hits:[{route, excerpt_redacted}]`, `inline_config_keys:[...]` |
| S7 | Third-party scripts | Enumerate external script origins from the DOM and `performance.getEntriesByType('resource')` | Each origin is expected and documented; scripts that can read auth state have `integrity` or are first-party | `third_parties:[{origin, script_count, has_sri, can_read_storage}]` |
| S8 | CORS behaviour | `OPTIONS` preflight and `GET` with `Origin: https://scan.invalid` against the public API endpoints | No `Access-Control-Allow-Origin: *` together with `Allow-Credentials: true`; origin reflection limited to expected hosts | `endpoint, method, request_origin, allow_origin, allow_credentials, allow_methods, vary_origin` |
| S9 | Unauthenticated API exposure | `GET` the public endpoints with no token; `GET /api/auth/me` with no token and with a malformed bearer | Public endpoints return only public fields; `me` returns `401`; no stack traces or SQL in errors | `endpoint, status, content_type, field_names, suspicious_fields, error_body_80` |
| S10 | Session storage and cookies | After test-account login, enumerate `localStorage`/`sessionStorage` keys, `document.cookie` metadata, and `Secure`/`HttpOnly`/`SameSite` attributes | Auth token is not readable where it need not be; no auth cookie without `Secure`; no session id in a URL | `storage:[{area,key,value_length}]`, `cookies:[{name,secure,http_only,same_site,domain,path}]`, no values recorded |
| S11 | Redirect and parameter safety | Load `/login?next=https://scan.invalid`, `//scan.invalid`, `/%2F%2Fscan.invalid`, `/auth/callback?code=invalid`, and a reset link with a bogus token, read-only | No navigation or `Location` to `scan.invalid`; invalid codes/tokens show an error state, never a session | `cases:[{input, status, final_url, left_origin, error_shown, token_in_url}]` |
| S12 | Abuse controls | One login attempt with a wrong password and one reset request for the QA address; read response headers/status | No lockout triggered by a single attempt; `RateLimit-*` or `Retry-After` present on public `POST`s, or documented as handled server-side | `probes:[{endpoint, status, retry_after, ratelimit_headers, message_80}]` |
| S13 | Security contact | `GET /.well-known/security.txt` | Present with a contact and expiry, or reported as a Low recommendation | `status, content_type, fields` |

Secret pattern IDs used by S5 (matched case-insensitively where safe):

| Pattern ID | Match |
| --- | --- |
| `supabase-service-role` | JWT whose decoded `role` is `service_role`, or `SUPABASE_SERVICE_ROLE` / `service_role` in an assignment |
| `stripe-secret` | `sk_live_[0-9A-Za-z]{16,}` or `sk_test_[0-9A-Za-z]{16,}` |
| `private-key` | `-----BEGIN (RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----` |
| `database-url` | `postgres(ql)?://[^\s"']+`, `mongodb(\+srv)?://[^\s"']+`, `redis://[^\s"']+` |
| `cloud-token` | `AKIA[0-9A-Z]{16}`, `ghp_[0-9A-Za-z]{36}`, `github_pat_[0-9A-Za-z_]{20,}`, `xox[baprs]-[0-9A-Za-z-]{10,}` |
| `generic-secret` | `(api[_-]?key|secret|token|password)\s*[:=]\s*["'][A-Za-z0-9_\-]{20,}["']` with Shannon entropy ≥ 3.5 |
| `internal-host` | `(localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|[a-z0-9-]+\.internal)(:\d+)?` |

A hit is a **finding only after manual triage**: minified variable names and public anon keys
produce false positives, and every hit is checked against the source before it is reported.
Matches are redacted to `first 6 chars + "…" + length` in all output.

### 6.2 Evidence record schema

The script writes one JSON document per domain to `docs/site-qa-scan/raw/<domain>.json`
(gitignored working output, summarised in the report) with this shape:

```jsonc
{
  "scan": {
    "schema_version": 1,
    "started_at": "2026-12-12T10:00:00Z",   // ISO 8601, UTC
    "finished_at": "2026-12-12T10:24:00Z",
    "base_url": "https://sonus.essentialsedm.com",
    "build": { "assets": ["index-DFsJWsKd.js"], "etag": "…" },
    "viewport": { "name": "phone", "width": 390, "height": 844 },
    "user_agent": "…",
    "tool": { "playwright": "x.y.z", "chromium": "x.y.z" }
  },
  "pages": [
    {
      "route": "/events",
      "requested_url": "https://sonus.essentialsedm.com/events",
      "final_url": "https://sonus.essentialsedm.com/events",
      "status": 200,
      "timing_ms": { "ttfb": 120, "dom_content_loaded": 480, "load": 900 },
      "checks": {
        "P1": { "status": "pass", "evidence": {} },
        "P6": { "status": "fail", "evidence": { "overflow_px": 18, "offenders": [] } }
      },
      "findings": ["SITE-004"]
    }
  ],
  "domain_checks": {
    "S1": { "status": "pass", "evidence": {} },
    "S5": { "status": "warn", "evidence": { "hits": [] } }
  },
  "findings": [
    {
      "id": "SITE-004",
      "check": "P6",
      "severity": "medium",
      "route": "/events",
      "viewport": "phone",
      "summary": "Event card row overflows by 18px",
      "evidence_ref": "P6.overflow_px"
    }
  ],
  "cleanup": { "test_account": "created|removed|not_created", "notes": [] },
  "skipped": [{ "check": "S13", "reason": "no security.txt" }]
}
```

Field conventions, applied everywhere:

- Timestamps ISO 8601 UTC; durations in whole milliseconds; pixel values unitless CSS px.
- `status` is one of `pass`, `fail`, `warn`, `skip`; `warn` covers heuristics and
  `unverified` externals, and never counts as a pass in the summary.
- Selectors are CSS paths rooted at `body`, with `:nth-of-type()` only where needed to be
  unique; text is truncated to 80 characters.
- Secrets are redacted; cookies and storage record **key names and value lengths only**.
- Screenshots are captured on failure only, named
  `docs/site-qa-scan/evidence/<domain>/<route-slug>__<viewport>__<check>.png`.
- Every finding in the JSON has a matching numbered entry in the Markdown report.

### 6.3 Script behaviour

- Command shape: `node scripts/scan-site.mjs --base https://sonus.essentialsedm.com
  --routes all --viewports all --out docs/site-qa-scan/raw`, with `--only P6,S1` for a
  single check during triage.
- Sequential per domain, at most 2 concurrent requests, ≥ 250 ms between requests; no
  parallelism against auth endpoints.
- One retry for a `5xx`/network failure, none for `4xx` or auth attempts.
- Exit codes: `0` all pass, `1` warnings only, `2` any `Blocker`/`High` finding, `3` the scan
  could not complete. The report is written even when the run exits non-zero.
- The script never writes to the site except the single optional test-account registration,
  and refuses to run against a base URL that is not one of the two known hosts unless
  `--allow-host` is passed.

## 7. Severity definitions

| Severity | Meaning | Examples |
| --- | --- | --- |
| Blocker | A visitor cannot complete the page's purpose, or the page is visibly broken | Blank page, JS crash on load, unclickable CTA, form cannot submit, 500 on a linked route |
| High | Works, but a core path is materially damaged or misleading | Wrong artist/event data, broken image used as content, layout overlap hiding content on phone, canonical pointing at the wrong domain |
| Medium | Noticeable defect with a workaround | Misaligned section at one breakpoint, stale date, missing meta description, redirect chain |
| Low | Cosmetic or nits | Typo, inconsistent capitalisation, minor spacing, alt-text wording |

A finding is only listed if it was reproduced twice or captured with concrete evidence
(status code, screenshot, console text, DOM measurement). Security findings follow the
defaults in §5.8; a `Low` header gap is never inflated into a launch blocker.

## 8. Deliverable

A single Markdown document at `docs/site-qa-scan-report.md`, structured as:

1. **Summary** — build/asset reference scanned, date, counts per severity, top 5 issues.
2. **Coverage matrix** — route × viewport × domain, with pass/fail.
3. **Findings** — one entry per issue:
   - ID (`SITE-001`), severity, dimension, affected domain(s) and route(s)
   - Observed behaviour, with evidence (status, console message, measurement)
   - Expected behaviour, citing the repo/docs source
   - Likely source location (page/component/data file)
   - Suggested fix, at the level of "symptom and file location", with exact copy where the
     fix is a string change
   - Suggested quick win vs. larger change
4. **Security posture** — per-domain table of S1–S13 with pass/fail/skip, the header
   baseline actually served, and a short "what an attacker sees" paragraph limited to
   observable facts. No secrets, no exploitation narrative.
5. **Cleanup log** — test account and any state touched, and its disposition.
6. **Out of scope / not verified** — anything the scan could not check, stated plainly,
   including that this was not a penetration test.

No screenshots in the first pass unless a layout finding is not adequately described in
words; if captures are needed they go in `docs/site-qa-scan/` and are referenced from the
report.

## 9. Acceptance criteria

- Every route in §2 loaded on both domains at all three viewports, with the result recorded.
- Every visible link checked and classified.
- The register/login/reset path observed end-to-end with the test account, which is then
  removed.
- Every finding has evidence and a file-level pointer.
- All S-series checks have a recorded result per domain, or a `skip` with a reason.
- No secret value appears anywhere in the report or raw output; any real secret found is
  reported as a rotation action, not a quotation.
- The report states what was not tested, without implying coverage that did not happen.
- No source files changed; only `docs/` additions.

## 10. Risks and constraints

- Production is live: any write is visible to real users briefly. The test account must look
  like QA and be removed promptly.
- Two domains share one bundle — a fix that assumes one brand can break the other. Findings
  must always name which domain and confirm whether the issue is host-specific.
- `TRI-PHAZER` was recently renamed in the database and in the source genre map; the live
  bundle was patched by hand at one point, so the served asset may not exactly match a fresh
  build. The scan should compare live text against the current source and flag any residual
  drift.
- Some content lives in the database, not the repo; a mismatch there may be a data issue
  rather than a code issue, and should be labelled as such.
- Security probing on production can trip WAF/rate limits or alerts. Checks are deliberately
  one-shot and low-volume; if responses start looking like blocking rather than normal
  behaviour, the scan backs off and records `skip` rather than pushing.
- Header findings may be terminated at nginx or a CDN rather than in application code, so a
  fix pointer should name the layer where the header is actually set.
- A secret found in a bundle is handled as an incident: rotate first, then write it up
  redacted. It must not be committed to the repo in the raw evidence either.

## 11. Open questions (to settle before or during the scan)

- Should the fix list include concrete suggested diffs, or stop at symptom + file location?
  (Asked; no answer recorded — default to symptom + file location, with exact copy for text
  fixes.)
- Should external links be opened to verify the destination page, or only checked for a
  successful response? Default: status check only.
- Is there an existing test/QA account and mailbox alias that should be used for the register
  flow instead of creating a new address?
- Should the single-pass findings be split into "launch blockers" and "post-launch polish"
  so the owner can act on the first group immediately?
- Is passive security probing of production authorised as described in §5.8, and is there a
  preferred window (or an alerting contact) so the low-volume requests are not mistaken for
  an attack?
- Which response headers are terminated at nginx versus set in application code, so each
  header finding points at the layer that actually owns the fix?
- Should `/.well-known/security.txt` be created if it is missing, or is a security contact
  already published elsewhere (e.g. in the privacy page) that the check should accept?
