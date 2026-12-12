# App Improvement Program — Specification

Short name: `app-improvement-program`
Status: Draft for execution
Author: Buffy (interviewed with the project owner, 6 rounds)
Date: 2026-12-12
Request: "I WANT TO IMPROVE THE APP"

---

## 1. Request and interpretation

The literal request is open-ended. After six interview rounds the owner's answers
resolve it to:

> Improve **every surface and every dimension** of the product — dashboard,
> mobile app, public site and API — but deliver it as **one sequenced program**,
> not a single change. Phase 1 is a **two-week reliability and instrumentation
> baseline** that ships to production. Later phases cover public-site
> consolidation, onboarding/activation, money close-out, mobile parity, dashboard
> UX and code health.

"ALL" is therefore read as *coverage*, not *simultaneity*. The program keeps all
workstreams on the roadmap and makes the order explicit.

**No code changes are made in this task.** This document is the deliverable. The
first implementation work begins only after the owner approves Phase 1 and the
POPIA gate in §8.3.

## 2. What exists today

ESSENTIALS is an npm-workspaces monorepo:

| Surface | Stack | State relevant to this program |
| --- | --- | --- |
| `apps/api` | NestJS + Prisma + Redis | Feature modules for events, artists, billing, door, payments, settlements, insights, live, mail, promotions, search, site, social, Telegram, venues, workspaces. `/health` is a readiness probe (DB + Redis, 503 on failure). No error tracking. |
| `apps/web` | Next 15 dashboard | ~35 screens under `(dashboard)`: events, P&L, settlements, go-live, door, invoices, earnings, bookings, artist profiles, social, mail, users, plan, promotions, workspaces, applications, audit, settings. Paper-console visual direction is settled. |
| `apps/mobile` | Expo / React Native | Tabs for events, gigs, door, passes, loyalty, staff, account; event detail, budgets, auth/MFA. Version 0.1.0, Android versionCode 5, EAS build profiles exist. `expo-updates` and Sentry are **not** installed. |
| `apps/site` | Vite + React | Public ESSENTIALS/SONUS bundle. The QA scan (`docs/site-qa-scan-report.md`) found the apex domain still serves a legacy Base44 app and every non-root route there is an in-app 404; sonus serves the current build. |

Known product context:

- Money model: slot-based nights, hourly DJ fee, hard event budget, R4.95/km
  travel, completion-gated invoicing, DJ earnings. Ticket sales are **recorded
  manually** on `TicketTier.soldQty`, not processed by the app.
- Tenancy: `Organisation` + `Membership`, `orgId` on the main tables. Six
  onboarding/commercial decisions are still open (`docs/saas-decision-brief.md`).
- Existing safety nets: `scripts/smoke.mjs`, `scripts/e2e-dashboard.mjs`,
  `scripts/uptime-watch.mjs`, `scripts/check-production-audit.mjs`,
  `scripts/check-contrast.mjs`, `scripts/auth-proof.mjs`.
- Repo rules (`AGENTS.md`): one branch per change, no direct pushes to `main`,
  PR template with intent/verification/rollback, no secrets in the tree, no new
  dependencies without asking, no new email systems.
- The owner chose **High** guidance: explain steps, flag risks, suggest
  alternatives.

## 3. Goals

1. Make production behaviour **observable**: errors, latency, crashes, deploy
   health and the activation funnel measured on every surface.
2. Establish a **baseline** for activation — defined by the owner as a
   workspace's **first recorded ticket sale** — because none exists today.
3. Catch the five money/data-integrity failures that matter before they reach a
   customer.
4. Leave every later improvement with a measured starting point, a rollback and
   an owner-approved order.
5. Consolidate the public site onto one build so a later brand/SEO change is not
   built on two different applications.

## 4. Non-goals

- Not a redesign, rebrand or pricing change; the paper console and
  ESSENTIALS/SONUS identities are fixed.
- Not a multi-tenant build. Workspace isolation and onboarding wait for the six
  decisions in `docs/saas-decision-brief.md`.
- No new email systems, mail providers or mailbox provisioning.
- No penetration testing, load testing or third-party scanners.
- No app-store submission by the agent; a human submits store builds.
- No new customer-facing feature work in Phase 1 beyond what reliability
  requires.

## 5. Interview record (decisions of record)

| Round | Question | Answer |
| --- | --- | --- |
| 1 | Which surface? | **ALL** (custom answer) |
| 1 | Which improvement type? | **ALL** |
| 1 | Primary user? | **ALL** |
| 1 | 30-day success? | **ALL** |
| 1 | Guidance level | **High** |
| 2 | Spec shape | One program spec with phases |
| 2 | Binding constraint | Cannot break live production |
| 2 | Horizon | 2 weeks |
| 2 | First outcome / priority rule | **ALL** |
| 2 | Evidence sources | Tickets, analytics/errors, judgment, interviews, code/docs audit — all |
| 3 | Two-week end state / first slice | **ALL** |
| 3 | Evidence authority, access, prod risk, do-not-touch | *Skipped — defaults in §6.4* |
| 4 | Meaning of ALL | Cover everything, sequenced |
| 4 | Phase 1 default | Reliability + instrumentation baseline |
| 4 | Execution | Agent unattended |
| 4 | Definition of done | Deployed and verified in production |
| 4 | Schema/deps | Both allowed with review |
| 4 | First metric | New-workspace activation |
| 5 | Observability stack | Sentry + PostHog |
| 5 | Reliability scope | API 5xx/latency, dashboard errors, mobile crashes, deploy/rollback, data integrity, public-site uptime — all |
| 5 | Production access | SSH + deploy script |
| 5 | Activation event | First ticket sale |
| 5 | Baseline | None exists |
| 5 | Privacy | Ask legal/POPIA first |
| 5 | Deploy policy | Any time, flags + rollback |
| 6 | Vendor accounts | Create through this tool (requires consent at execution) |
| 6 | Mobile rollout | Via EAS Update |
| 6 | Phase 1 output | Instrument, then publish baseline |
| 6 | Integrity invariants | All five listed |
| 6 | Alerts | Email to owner |
| 6 | Phase 2 | Public site consolidation |
| 6 | Production verification | Immediate smoke only |

### 5.1 Contradictions and how this spec resolves them

| Tension | Resolution |
| --- | --- |
| "Two weeks" vs "ALL surfaces/dimensions" | Two weeks is Phase 1 only; the program is a multi-phase quarter+ roadmap (§7). |
| "Agent unattended" vs POPIA sign-off and "cannot break production" | Autonomy is bounded by the gates in §6.3: no vendor data until sign-off, no deploy while a night is live, rollback rehearsed first. |
| "EAS Update" vs the shipped binary | `expo-updates` is not installed and the installed Android build predates it, so an OTA cannot deliver native Sentry. Phase 1 mobile uses JS-only error capture; native Sentry + OTA arrive with a store build in Phase 5 (§8.2, §8.12). |
| "Any time" deploys vs live events | Default is any time **except** while an event is live or within 30 minutes of doors. This is a safety rule the owner can override. |
| "Immediate smoke" verification vs measuring a baseline | A release is *accepted* on immediate smoke; the baseline is *published* after 7–14 days of data. Phase 1 exits when both the deploy and the baseline report exist. |
| Activation = first ticket sale, but sales are entered manually | Activation is defined as the first `TicketTier.soldQty > 0` on a published night, attributed to the workspace. A leading indicator (`ticket_link_clicked`) is also captured because manual entry can lag. |

## 6. Constraints and operating rules

### 6.1 Hard constraints

- Production is live and must keep serving events. All changes reversible.
- One branch per change; PR via `.github/PULL_REQUEST_TEMPLATE.md`; no direct
  `main` pushes. "Unattended" means no further product decisions, not no PR.
- No secrets in the repository, fixtures, logs or reports. Vendor keys live in
  untracked env files on the deployment.
- No PII leaves the system: no emails, names, phone numbers, free text or buyer
  data in Sentry/PostHog.
- New dependencies and additive migrations are allowed **with review**; no
  destructive migration without a backup and a tested rollback.
- The brand system (paper console, ESSENTIALS/SONUS) is untouched.
- The existing mail relay/mailbox features are untouched.

### 6.2 Owner-set defaults (from skipped questions)

- **Evidence authority when sources disagree:** money/data-integrity evidence →
  error/uptime data → support tickets → interviews → code audit → opinion.
- **Evidence access:** repository and docs are available; no ticket export,
  analytics history or interview material was supplied. Phase 1 creates the
  first quantitative baseline itself.
- **Production risk:** resolved as "any time, flags + rollback" with the live-
  event exception in §5.1.
- **Do not touch:** brand/visual direction, email systems, pricing and packaging;
  multi-tenant architecture is deferred, not redesigned.

### 6.3 Autonomy gates

The agent may work unattended, but must stop and ask before:

1. Enabling any vendor SDK that transmits production data **before** the POPIA
   sign-off in §8.3 is recorded.
2. Running a destructive migration, deleting data or force-pushing.
3. Deploying while a night is live (doors open through close) or within 30
   minutes of doors.
4. Changing pricing, auth providers, mail systems or tenant isolation.
5. Submitting an app-store build (a human does this).

### 6.4 Access and credentials

- Owner-provided: SSH to the production host, the deploy scripts, and the alert
  mailbox.
- Vendor accounts (Sentry, PostHog) are to be created **at execution time**
  through the provisioning tool, with explicit consent, under the project email.
  Keys go straight into the untracked env file; only key names are documented.
- No accounts were created during this specification task.

## 7. Program at a glance

| Phase | Window | Outcome | Primary measure |
| --- | --- | --- | --- |
| 1. Reliability & measurement baseline | Weeks 1–2 | Sentry + PostHog live, error/uptime/deploy baselines, five integrity checks, activation baseline | Baseline published; zero new regressions |
| 2. Public site consolidation | Weeks 3–4 | One build on apex and sonus; canonical per host; redirects, robots, headers, `whats-new` public | QA P-series and S1/S2/P11/P12 pass on both hosts |
| 3. Onboarding to first sale | Weeks 5–7 | Invite-only workspace onboarding, per-workspace roles, trial defaults, first-night path | Activation rate and time-to-first-sale improve vs baseline |
| 4. Money close-out certainty | Weeks 8–10 | Per-slot headline rate, single travel rate, cross-night budget view, reconciliation | Zero invariant violations; settlement time down |
| 5. Mobile parity | Weeks 11–14 | Slots/budget/pay and door flows on phone; native Sentry, EAS Update and a store build | Crash-free sessions ≥ 99.5%; task parity on 5 core flows |
| 6. Dashboard UX and consistency | Weeks 15–18 | Navigation, role landing pages, empty states, tables, accessibility | Task completion time; zero WCAG AA failures |
| 7. Code health (ongoing) | Continuous | Tests around money and tenancy, contract tests, dependency hygiene | Coverage of money/tenancy paths; audit clean |

The order follows the owner's rule: **anything that can lose money or leak data
first, then activation, then frequency of pain, then presentation.** Phase 2 was
explicitly chosen by the owner ahead of the docs' activation-first suggestion;
Phase 3 is where activation is addressed.

## 8. Phase 1 — Reliability and measurement baseline (weeks 1–2)

### 8.1 Objectives

1. Every production surface reports errors and key events to one place.
2. A new workspace's path to its first recorded ticket sale is measurable.
3. The five money/data invariants have a repeatable read-only check.
4. A deploy is provably healthy in minutes and revertible in one command.
5. A baseline scorecard exists, so Phase 3 can set a real target.

**Scope guard:** Phase 1 fixes only issues that are (a) blocking data collection,
(b) a live security/data leak, or (c) a deploy/rollback hazard. Everything else
is logged as a finding for later phases.

### 8.2 Workstreams and deliverables

#### A. Safety rails, access and release plumbing (days 1–2)

- Confirm SSH, deploy scripts (`scripts/deploy-console.sh`, `scripts/deploy-vps.sh`,
  `scripts/deploy-current.sh`, site rsync) and the production env file location.
- Record the current release SHA and asset hashes for web, api and site.
- Write `docs/runbooks/deploy-and-rollback.md`:
  - pre-flight (build, lint, `npm run smoke`, `npm run e2e:dashboard`);
  - deploy command per surface;
  - post-deploy verification (health, login, events list, door check-in);
  - rollback command and artifact location;
  - live-event guard (how to see whether a night is live).
- Rehearse rollback once on a harmless surface before any Phase 1 deploy.
- Create the Phase 1 branch(es) per repo rules.

**Exit:** runbook exists; rollback rehearsed and timed; release SHA recorded.

#### B. POPIA / data-protection gate (days 1–3, blocking)

- Write `docs/privacy/telemetry-data-map.md`:
  - what is collected, why, lawful basis, recipient, region, retention;
  - explicit list of prohibited fields (email, name, phone, address, ticket
    buyer data, free text, tokens, request bodies, passwords);
  - pseudonymous identifier strategy (internal user/org IDs, hashed; no email);
  - deletion path for a data-subject request;
  - sub-processor list (Sentry, PostHog) and DPA status.
- Obtain the owner/legal sign-off in writing (recorded in the doc).
- Until sign-off: SDK code may be merged behind an env check, but DSNs/keys stay
  unset in production and no data is transmitted.

**Exit:** signed data map. If sign-off is not obtained within Phase 1, Sentry and
PostHog remain disabled and the baseline is built from existing logs/uptime data;
Phase 1 is then marked *partially complete*, not silently passed.

#### C. Sentry — errors and performance (days 3–6)

Targets and configuration:

| Surface | Package | Key settings |
| --- | --- | --- |
| `apps/web` | `@sentry/nextjs` | `instrumentation.ts` + client/server/edge configs; `sendDefaultPii: false`; `tracesSampleRate: 0.1`; release = git SHA; source maps uploaded then removed from `dist`; tunnel route to avoid ad-blockers |
| `apps/api` | `@sentry/nestjs` | init before Nest bootstrap; global exception filter already present — attach Sentry there; no request bodies; scrub `authorization`, `cookie`, `password`, `token`, `email`; `maxBreadcrumbs: 30` |
| `apps/site` | `@sentry/react` | public-site errors and route failures; same scrubbing; low sample rate |
| `apps/mobile` | JS-only | Error boundary + global JS error handler posting a minimal event to the API (or PostHog via the API). **No native SDK yet** — the shipped binary has no `expo-updates` and cannot receive a native module. |

Common rules:

- `beforeSend` drops events containing email/phone patterns and strips query
  strings that carry tokens.
- Environment tags: `production`, `preview`, `development`; surface tag
  `web|api|site|mobile`.
- Release tags match the deployed SHA so a regression is attributable.
- Alerts: new issue, error-rate spike, API p95 latency, deploy health — all to
  the owner's email (§8.2 H).
- Source maps must never be publicly served (the site QA scan already confirms
  none are).

**Exit:** a test error from each instrumented surface appears in Sentry with the
correct release and no PII; source maps are uploaded and deleted from the served
artifacts.

#### D. PostHog — activation analytics and flags (days 4–7)

- Server-side events are authoritative for activation (ad-blockers cannot hide
  them); browser events enrich the journey.
- `apps/api`: PostHog Node SDK, key from env, events emitted from existing
  service boundaries (no new endpoints).
- `apps/web` and `apps/site`: browser SDK, autocapture **off**, explicit events
  only, masked inputs, no session replay in Phase 1 (POPIA gate).
- `apps/mobile`: events sent through the existing API (JS-only).
- Feature flags for Phase 1: `telemetry_enabled`, `deploy_notice`, and any
  user-visible change. Flags must default safe (off) if the vendor is
  unreachable.

Event taxonomy (names are final; properties are additive):

| Event | Fired when | Required properties |
| --- | --- | --- |
| `workspace_created` | Organisation created | `org_id` (pseudonymous), `plan`, `surface` |
| `member_invited` | Invite created | `org_id`, `role`, `surface` |
| `event_created` | Draft night created | `org_id`, `event_id`, `surface` |
| `event_published` | Night becomes public | `org_id`, `event_id`, `hours_since_workspace_created` |
| `ticket_tier_configured` | Any tier saved with price/allocation | `org_id`, `event_id`, `tier_count` |
| `ticket_sale_recorded` | First `soldQty > 0` for a workspace | `org_id`, `event_id`, `tier_id`, `days_since_workspace_created` |
| `ticket_link_clicked` | Public ticket link clicked (leading indicator) | `org_id`, `event_id` |
| `slot_plan_created` | Slots generated/saved | `org_id`, `event_id`, `slot_count` |
| `invoice_sent` / `invoice_paid` | Invoice lifecycle | `org_id`, `event_id`, `invoice_id`, `amount_band` (not exact amount) |
| `settlement_viewed` | Night P&L opened | `org_id`, `event_id` |
| `mobile_session_started` | App foregrounded | `surface=mobile`, `app_version` |
| `api_error` | 5xx from the API | `route` (pattern, not raw path), `status`, `surface` |

Prohibited properties: email, name, phone, address, ticket buyer identity, free
text, exact monetary values, tokens, IP addresses (disable IP capture).

**Exit:** events visible in PostHog for a synthetic workspace walkthrough;
activation event defined and queryable; flags evaluate safely offline.

#### E. Reliability baselines (days 5–9)

Capture and publish, per surface:

| Surface | Baseline metrics |
| --- | --- |
| API | 5xx rate, p50/p95 latency for the top 10 routes, DB/Redis probe failures, error count by module |
| Dashboard | Client exceptions per session, failed chunk loads, blank-screen events, slowest routes |
| Mobile | JS error rate, failed API calls, session starts (native crash-free deferred) |
| Deploys | Time to detect a bad release, time to roll back, failed deploy count |
| Public site | Apex + sonus uptime, TLS expiry, route health, apex 404 state |

Public-site checks reuse the existing QA scan (`scripts/scan-site.mjs`) in a
read-only mode where possible. The apex legacy-app finding is a Phase 2 input,
not a Phase 1 fix.

#### F. Data-integrity checks — read-only (days 6–9)

Implement as a script under `scripts/checks/` (or extend `scripts/`), read-only,
runnable locally and from the deploy host. It must never write. Each check
returns `pass|fail`, counts, and up to five redacted example IDs.

| # | Invariant | Definition | Initial query shape |
| --- | --- | --- | --- |
| I1 | No double-booked DJ or slot | No two `EventSlot`s overlap for one event (`@@unique([eventId, startsAt])` already helps); no artist holds overlapping accepted bookings on the same date | Group slots/bookings by event/artist and compare intervals |
| I2 | Committed spend ≤ budget | Sum of accepted `ArtistBooking` fees + `doorFee` ≤ `Event.budget` for every non-cancelled event | Aggregate per event, compare to budget |
| I3 | One invoice per completed booking | At most one `Invoice` per `bookingId` (`bookingId` is `@unique`); no invoice without a completed booking; no completed booking missing an expected invoice | Left/right join bookings ↔ invoices |
| I4 | Payout totals equal agreed fees | Invoice totals reconcile to booked fee + travel at R4.95/km per completed booking | Compare invoice items to booking fee/travel |
| I5 | No cross-workspace reads | Every org-scoped query filters `orgId`; API requests cannot read another workspace's rows | Static query review + integration test matrix across two workspaces |

The first run is diagnostic only: report violations, do not fix them. Fixes
become Phase 4 work unless a violation is actively losing money, in which case
it becomes a Phase 1 hotfix candidate and is flagged to the owner first.

#### G. Deploy safety (days 7–9)

- Release marker written before deploy and checked after (health + Sentry
  release + dashboard build ID).
- Post-deploy smoke: `/health` 200, login page hydrates, events list loads, door
  check-in query works, public site `/` and `/events` 200.
- Rollback: previous artifact + previous env, one command, rehearsed in A.
- DB migrations: additive only; backup before; rollback script documented.
- Live-event guard: abort deploy if an event is live or doors are within 30
  minutes.
- Owner can pause deploys at any time with `deploy_notice` flag.

#### H. Alerting and ownership (days 8–9)

- Destination: owner email (no Slack/webhook in Phase 1).
- Alerts: new error issue, error-rate spike above the Phase 1 baseline, API p95
  above 1.5× baseline, deploy health failure, public-site downtime or TLS
  expiry < 21 days, any invariant failure.
- One alert per condition per hour (dedupe); no paging/on-call in Phase 1.
- Each alert names the surface, release, first-seen time and the runbook link.

#### I. Baseline report and scorecard (days 10–14)

Publish `docs/app-improvement-baseline.md` with:

1. Release SHA and date per surface.
2. Activation: workspaces created, workspaces with a recorded sale, time to
   first sale, drop-off by step (`created → event_created → published →
   tier configured → sale recorded`).
3. Reliability: API 5xx/p95, dashboard exceptions, mobile JS errors, site uptime,
   deploy/rollback times.
4. Integrity: results of I1–I5, with counts and redacted examples.
5. Top three failure paths, each with evidence and a proposed owner/phase.
6. What could not be measured and why (e.g. POPIA gate, native crashes).

No target percentage is invented: the baseline *is* the target-setting input.
Phase 3 will set the activation goal after this report.

### 8.3 Phase 1 exit criteria

- [ ] POPIA data map signed; or instrumentation explicitly disabled and the
      limitation recorded.
- [ ] Sentry receiving events from web, API, site and JS-only mobile, with no PII
      and correct release tags.
- [ ] PostHog receiving the full event taxonomy, including a synthetic
      `ticket_sale_recorded`; activation query saved.
- [ ] `docs/app-improvement-baseline.md` published with all six sections.
- [ ] I1–I5 run and reported; no writes performed.
- [ ] Deploy runbook written and rollback rehearsed with a measured time.
- [ ] Alerts delivered to the owner's email and deduped.
- [ ] `npm run smoke`, `npm run e2e:dashboard`, API tests, web build/lint and
      site build pass; no new console errors on the scanned public routes.
- [ ] PR(s) merged through the normal review path with rollback notes.

### 8.4 Phase 1 risks

| Risk | Likelihood | Impact | Mitigation |
| --- | --- | --- | --- |
| POPIA sign-off delayed | Medium | Instrumentation blocked | Build behind env flags; baseline from logs; owner escalation |
| Native Sentry unavailable on installed app | High | Mobile crashes not captured | JS-only capture in Phase 1; native + OTA with Phase 5 store build |
| Manual ticket entry makes activation look lower than reality | High | Misleading baseline | Capture `ticket_link_clicked`; document the measurement limitation |
| Vendor free-tier limits | Medium | Data gaps | Sample traces at 10%; cap events; review usage weekly |
| Unattended deploy causes an incident | Low–Medium | Production outage | Rehearsed rollback, live-event guard, smoke gate, flags |
| Sensitive data in error payloads | Medium | POPIA breach | `sendDefaultPii: false`, scrub list, tests that assert no email/token in payloads |
| Source maps leak | Low | IP exposure | Upload then delete; verify with the scan's S4 check |

## 9. Phase 2 — Public site consolidation (weeks 3–4)

Driven by `docs/site-qa-scan-report.md`, findings SITE-001 to SITE-007, 009 to 015.

Scope:

1. Deploy the current `apps/site` build to `essentialsedm.com` (the apex
   currently serves a legacy Base44 app; every non-root route is an in-app 404).
2. Make canonical/`og:url`/brand derive from the request host, not the build-time
   `VITE_SITE_URL`, so apex routes do not claim sonus canonicals.
3. HTTP 301s for `/signup`, `/sign-up`, `/events/`; decide `/dashboard`'s
   canonical destination with the owner.
4. Serve `robots.txt` and `sitemap.xml` on both hosts with the correct host in
   each URL.
5. Match sonus's header and cache baseline at the apex: HSTS with
   `includeSubDomains`, CSP, `Permissions-Policy`, immutable hashed assets.
6. Make `/whats-new` public (remove the auth gate) or remove it from public
   navigation and the sitemap — owner's choice, default public.
7. Add `noindex` to `/auth/callback`; fix its missing `h1` and 20 px link.
8. Add `/.well-known/security.txt` with a monitored contact and expiry.
9. Re-run `scripts/scan-site.mjs` as the acceptance gate.

Exit: the P-series and S1/S2/P11/P12 pass on both domains; no new severity
Blocker/High; the apex and sonus serve the same asset hashes.

## 10. Phase 3 — Onboarding to first recorded sale (weeks 5–7)

Depends on the six decisions in `docs/saas-decision-brief.md`; defaults if still
undecided: invite-only, per-workspace roles, shared venues, 14-day trial of the
free plan, 30-day soft delete.

Scope:

- Invite flow: owner creates workspace and invites staff; roles scoped to the
  workspace; accept/decline and expiry.
- First-run checklist: create venue → create night → configure slots/budget →
  publish → record first sale → view settlement.
- Empty states and guidance on every step, using the existing help content
  (`apps/web/src/lib/help.ts`).
- Activation instrumentation wired to the §8.2 D phases; target set from the
  baseline.
- Remove dead ends that keep a workspace from publishing (audit of validation
  errors and permission checks).

Exit: a synthetic new workspace completes the path without support; activation
rate and time-to-first-sale reported against baseline; no cross-workspace leak.

## 11. Phase 4 — Money close-out certainty (weeks 8–10)

Scope (aligns with `docs/whats-next.md`):

- One travel rate (R4.95/km) for every DJ profile; remove the mixed-rate state.
- Per-slot headline rate without changing the rest of the plan.
- Cross-night committed-spend view for all upcoming events.
- Turn I1–I5 into permanent tests and a scheduled report; fix violations found
  in Phase 1.
- Invoice completion gate and payout reconciliation surfaced before send.

Exit: zero invariant violations for a full week; settlement close-out time
measured and reduced; invoice duplication impossible by constraint and test.

## 12. Phase 5 — Mobile parity and native telemetry (weeks 11–14)

- Slots/budget/pay and door flows on phone, matching the web semantics.
- Add `expo-updates`, native Sentry and a new store build; a human submits it.
- Crash-free sessions, failed API calls and app version tagged in Sentry.
- Offline/poor-network behaviour for door and lineup.
- Push notifications only if already supported; no new email systems.

Exit: five core promoter/DJ flows verified on device; crash-free ≥ 99.5% over a
week; no regression in web-only flows.

## 13. Phase 6 — Dashboard UX and consistency (weeks 15–18)

- Role-based landing and clearer primary navigation (owner, promoter, door,
  artist).
- Empty/loading/error states for every table and panel.
- Table density and mobile-width behaviour; 44 px controls on touch screens.
- WCAG AA remains enforced by `npm run check:contrast`; add focus-order and
  keyboard checks for the top flows.
- Remove duplicated screens and dead routes found by the Phase 1 audit.

Exit: task-completion time down for the top five dashboard tasks; zero WCAG AA
failures; no orphaned routes.

## 14. Phase 7 — Code health (continuous)

- Tests around money math, slot generation, tenancy and auth; contract tests for
  public API responses.
- Shared validation/types between web, mobile and API where duplication causes
  drift.
- Dependency and audit hygiene (`npm run audit:prod`), dead-code removal.
- Performance budgets for the dashboard and public site.

Exit: money/tenancy paths covered; audit clean; no new duplicated business rule
without a shared module.

## 15. Measurement framework

**North-star metric:** percentage of new workspaces that record a first ticket
sale within 14 days of creation.

**Guardrail metrics (must not regress):**

- API 5xx < 0.5% of requests; p95 within 1.5× the Phase 1 baseline.
- Dashboard: zero blank-screen sessions; exception rate not rising.
- Mobile: JS error rate not rising; native crash-free target set in Phase 5.
- Public site: both domains 200; TLS > 21 days; no Blocker/High scan finding.
- Zero invariant violations (I1–I5) in production.
- Zero PII events in Sentry/PostHog (sampled audit weekly).

**Reporting cadence:** weekly scorecard during Phases 1–4; per-release for
Phases 5–6; monthly after that.

**Target-setting rule:** no percentage is invented before the baseline exists.
Phase 1 publishes the baseline; Phase 3 sets the activation target; each later
phase sets its own target from its first measurement.

## 16. Acceptance criteria

### Program-level

- Every surface (web, mobile, site, API) appears in at least one phase with an
  owner, outcome and measure.
- Every improvement type named in the interview (UX, reliability, missing
  features, onboarding, revenue, code health) maps to a phase.
- Each phase has explicit exit criteria, rollback and verification commands.
- No phase depends on an undecided commercial question without naming the
  default it will use.

### Phase 1-specific

- The nine exit criteria in §8.3 are met and evidenced in the PR/runbook.
- A reviewer can reproduce the baseline from the published commands.
- No secret or PII appears in the repository, logs, Sentry or PostHog.
- The deploy can be reverted in one command by someone who did not write it.

## 17. Risks and open questions

| # | Open question | Default if unanswered |
| --- | --- | --- |
| 1 | Which email/org owns the Sentry and PostHog accounts, and is paid usage approved? | Project email, free tiers, provision at execution with consent |
| 2 | Who signs the POPIA data map, and by when? | Owner; instrumentation stays disabled until signed |
| 3 | Is "first recorded ticket sale" acceptable activation, given manual entry? | Yes, plus `ticket_link_clicked` as a leading indicator |
| 4 | Does EAS Update reach installed builds, or is a new store build required first? | New build in Phase 5; JS-only telemetry in Phase 1 |
| 5 | Which mailbox receives alerts? | Owner's account email |
| 6 | May deploys run while a night is live? | No — blocked from doors open to close |
| 7 | Are analytics cookies/consent required for the public site? | No browser analytics on the public site until legal confirms |
| 8 | Which of the six SaaS decisions are settled for Phase 3? | Invite-only, per-workspace roles, shared venues, 14-day trial, 30-day soft delete |
| 9 | Who reviews agent PRs if execution is unattended? | Owner reviews before merge; agent may prepare and verify |
| 10 | What is the paid budget for Sentry/PostHog if free tiers are exceeded? | Stay within free tiers; stop and ask before upgrading |

## 18. Out of scope

- Dashboard and mobile redesign beyond Phase 6's consistency work.
- Pricing, packaging, plan names and VAT decisions.
- Multi-tenant isolation implementation until the six owner decisions are made.
- New email systems, mailbox provisioning or a second mail provider.
- App-store submission, paid acquisition and marketing.
- Penetration testing, load testing and third-party security scanning.
- Data migration off the legacy apex app beyond deploying the current build.

## 19. Verification commands (for implementation phases)

```bash
# API
npm test --workspace @essentials/api
npx tsc --noEmit -p apps/api

# Dashboard
npm run build --workspace @essentials/web
npm run lint  --workspace @essentials/web
npm run check:contrast

# Public site
npm run build --workspace @essentials/site
node scripts/scan-site.mjs --base https://essentialsedm.com,https://sonus.essentialsedm.com \
  --routes all --viewports all --out docs/site-qa-scan/raw

# Mobile
npx tsc --noEmit -p apps/mobile

# Production smoke after deploy
npm run smoke
npm run e2e:dashboard
curl -fsS https://sonus.essentialsedm.com/api/health
```

## 20. Approval

Phase 1 starts when the owner confirms:

1. the Phase 1 scope in §8 and its two-week window;
2. the POPIA gate and who signs it;
3. vendor provisioning consent (Sentry + PostHog, free tier);
4. the live-event deploy guard and alert mailbox;
5. that a human reviews and merges the PRs even though execution is unattended.

Until then, this document is the complete deliverable and no code, account or
deployment is created.
