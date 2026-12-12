# Public Site QA Scan — Report

> Template for `docs/site-qa-scan-report.md`. Replace every `{{…}}` placeholder and
> delete this note before publishing. Findings must match `docs/site-qa-scan/raw/*.json`;
> no secret value, cookie value or storage value may appear anywhere in this file.

- **Scan date:** {{YYYY-MM-DD}} ({{start}}–{{end}} UTC)
- **Spec:** [`docs/site-qa-scan-spec.md`](./site-qa-scan-spec.md)
- **Raw evidence:** `docs/site-qa-scan/raw/{{domain}}.json`, screenshots in
  `docs/site-qa-scan/evidence/{{domain}}/`
- **Domains:** `essentialsedm.com`, `sonus.essentialsedm.com`
- **Build reference:** {{entry asset hashes from index.html}}
- **Method:** Playwright/Chromium, routes × viewports (390×844, 768×1024, 1440×900),
  passive security checks only. Not a penetration test.

## 1. Summary

{{Two or three sentences: what was scanned, overall state, and whether anything blocks
launch.}}

| Severity | Count |
| --- | --- |
| Blocker | {{n}} |
| High | {{n}} |
| Medium | {{n}} |
| Low | {{n}} |
| **Total** | **{{n}}** |

**Top 5 issues**

1. {{SITE-00X — one line, domain/route, severity}}
2. {{…}}
3. {{…}}
4. {{…}}
5. {{…}}

**Result by domain**

| Domain | Pass | Fail | Warn | Skip | Blocker/High |
| --- | --- | --- | --- | --- | --- |
| `essentialsedm.com` | {{n}} | {{n}} | {{n}} | {{n}} | {{n}} |
| `sonus.essentialsedm.com` | {{n}} | {{n}} | {{n}} | {{n}} | {{n}} |

## 2. Coverage matrix

`✔` pass · `✘` fail · `–` skip/not applicable. One cell per route × viewport, with a
separate column per domain when behaviour differs.

| Route | Domain | Phone | Tablet | Desktop | Notes |
| --- | --- | --- | --- | --- | --- |
| `/` | essentialsedm.com | {{✔}} | {{✔}} | {{✔}} | {{landing variant}} |
| `/` | sonus.essentialsedm.com | {{✔}} | {{✔}} | {{✔}} | {{SONUS landing}} |
| `/events` | both | {{✔}} | {{✔}} | {{✔}} | |
| `/events/:id` | both | {{✔}} | {{✔}} | {{✔}} | {{ids scanned}} |
| `/djs/:id` | both | {{✔}} | {{✔}} | {{✔}} | {{ids scanned}} |
| `/login` | both | {{✔}} | {{✔}} | {{✔}} | |
| `/register` | both | {{✔}} | {{✔}} | {{✔}} | |
| `/forgot-password` | both | {{✔}} | {{✔}} | {{✔}} | |
| `/reset-password` | both | {{✔}} | {{✔}} | {{✔}} | |
| `/auth/callback` | both | {{✔}} | {{✔}} | {{✔}} | |
| `/privacy` | both | {{✔}} | {{✔}} | {{✔}} | |
| `/whats-new` | both | {{✔}} | {{✔}} | {{✔}} | |
| `/partner` | both | {{✔}} | {{✔}} | {{✔}} | |
| unknown path | both | {{✔}} | {{✔}} | {{✔}} | expects landing + `noindex`; alias redirects under P11 |

**Check coverage**

| Check group | Result | Exception |
| --- | --- | --- |
| P1–P9 (per page) | {{n}} page runs | {{skips}} |
| P10 link integrity | {{n}} links checked | {{unverified externals}} |
| P11 redirects/aliases | {{n}} cases | |
| P12 robots/sitemap | {{result}} | |
| S1–S13 | {{n}} per domain | {{S10 skipped: no session}} |

## 3. Findings

One entry per issue, ordered by severity then route. Every entry cites evidence from the
raw JSON and the repo/docs source for expected behaviour.

### SITE-001 — {{short title}}

- **Severity:** {{Blocker | High | Medium | Low}}
- **Dimension:** {{links/routes | forms/auth | responsive | content | SEO/metadata | security}}
- **Domain(s):** {{essentialsedm.com / sonus.essentialsedm.com / both}}
- **Route(s) / viewport(s):** {{/events at phone, tablet, desktop}}
- **Check:** {{P6}} — `{{evidence_ref}}`
- **Observed:** {{What the scan measured or saw. Include status code, console text or px.}}
- **Evidence:** `docs/site-qa-scan/raw/{{domain}}.json` → `{{json path}}`;
  {{screenshot filename if one was captured}}
- **Expected:** {{Behaviour, citing `docs/…` or `apps/site/src/…`.}}
- **Likely source:** `{{apps/site/src/pages/… | apps/site/src/components/… | data file | nginx config}}`
- **Suggested fix:** {{Symptom + file location. Exact copy for string changes.
  State quick win vs. larger change.}}

{{Repeat SITE-00n. Remove this comment when done.}}

## 4. Security posture

Passive, defensive observation only. Not a penetration test, not a vulnerability
assessment, and no exploitation was attempted. Header values below are what the origin
actually served during the scan.

### 4.1 Per-domain check results

| ID | Check | essentialsedm.com | sonus.essentialsedm.com | Evidence / note |
| --- | --- | --- | --- | --- |
| S1 | Document headers | {{pass}} | {{pass}} | {{HSTS max-age, CSP directives, nosniff, frame protection, referrer policy}} |
| S2 | Asset headers | {{pass}} | {{pass}} | {{Cache-Control on hashed JS/CSS, Set-Cookie}} |
| S3 | Transport & hosts | {{pass}} | {{pass}} | {{HTTP→HTTPS hops, TLS issuer, days left, www/apex canonical}} |
| S4 | Source maps | {{pass}} | {{pass}} | {{map statuses}} |
| S5 | Bundle secrets | {{warn}} | {{warn}} | {{pattern IDs and triage; public anon key expected}} |
| S6 | Build/file leakage | {{pass}} | {{pass}} | {{probe statuses; note SPA HTML fallback}} |
| S7 | Third-party scripts | {{pass}} | {{pass}} | {{origins, SRI}} |
| S8 | CORS | {{pass}} | {{pass}} | {{Allow-Origin / credentials / Origin echo}} |
| S9 | Unauth API | {{pass}} | {{pass}} | {{`/api/auth/me` status; field audit}} |
| S10 | Session storage | {{skip}} | {{skip}} | {{reason: no QA session supplied}} |
| S11 | Redirect safety | {{pass}} | {{pass}} | {{`next`/`//host`/bogus code outcomes}} |
| S12 | Abuse controls | {{warn}} | {{warn}} | {{RateLimit headers on public POST}} |
| S13 | security.txt | {{warn}} | {{warn}} | {{404 or fields}} |

### 4.2 Header baseline served

| Header | essentialsedm.com | sonus.essentialsedm.com | Assessment |
| --- | --- | --- | --- |
| `Strict-Transport-Security` | {{value}} | {{value}} | {{ok / gap}} |
| `Content-Security-Policy` | {{value}} | {{value}} | {{directives present; script-src coverage}} |
| `X-Content-Type-Options` | {{value}} | {{value}} | |
| `X-Frame-Options` / `frame-ancestors` | {{value}} | {{value}} | |
| `Referrer-Policy` | {{value}} | {{value}} | |
| `Permissions-Policy` | {{value}} | {{value}} | |
| `Cache-Control` (HTML) | {{value}} | {{value}} | {{revalidates?}} |
| `Cache-Control` (hashed asset) | {{value}} | {{value}} | {{immutable?}} |
| `Server` / `X-Powered-By` | {{value}} | {{value}} | {{version leakage}} |

### 4.3 What an observer sees

{{Short paragraph limited to observable facts: what a normal visitor or automated client
can learn about the stack, accounts, and endpoints from responses and bundles. No attack
narrative, no exploitation steps, no secret values.}}

{{If any real secret was found: state only which credential must be rotated and that the
value is deliberately not recorded. Treat it as an incident, not a finding quotation.}}

## 5. Cleanup log

| Item | Action | Disposition |
| --- | --- | --- |
| Test account (`{{address}}`) | {{created / not created}} | {{removed / disabled / not needed}} |
| State touched (visit beacon, reset request) | {{…}} | {{none persisted / reverted}} |
| Other | {{…}} | {{…}} |

{{State plainly anything that could not be cleaned up and who needs to finish it.}}

## 6. Out of scope / not verified

- Not a penetration test; no exploitation, fuzzing, brute force or load testing.
- Dashboard (`/dashboard`), mobile app, API internals and database were not audited.
- Authenticated session behaviour (S10) was {{checked with the QA account / not checked
  because no QA account was supplied}}.
- External link destinations were checked for a successful response only ({{n}}
  unverified due to bot blocking).
- Interaction depth was "loads and links": tabs, filters, carousels, modals and media
  playback were not exercised; live-stream playback was not tested.
- Performance / Core Web Vitals were not measured.
- Dependency vulnerabilities are covered separately by
  `node scripts/check-production-audit.mjs`.
- {{Anything else the scan could not check, with the reason.}}

## Appendix A — Raw check results (optional)

{{Per-domain table of every P and S check with pass/fail/warn/skip and the one-line
evidence summary, for readers who want the full matrix without opening the JSON.}}
