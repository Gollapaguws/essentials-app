# Multi-tenant SaaS: bringing other promoter companies onto the platform

*Draft for review. Checked against the code at `5d804d2` (30 November 2026), not
against the phase plan. Companion to [organisations.md](organisations.md),
[sonus-platform-plan.md](sonus-platform-plan.md) and
[sonus-decisions.md](sonus-decisions.md). The onboarding flow is designed in
[org-onboarding-design.md](org-onboarding-design.md); the business decisions are
on one page in [saas-decision-brief.md](saas-decision-brief.md).*

This document is about **isolation and onboarding**, not pricing. The commercial
model, the corrected revenue arithmetic and the business decisions live in the
companion docs. The question here is narrower: what has to be true before a
second company can be handed a login and trusted with its own data?

**Terminology:** organisation, workspace and tenant mean the same thing in this
document. The UI should say *workspace*; the schema says `Organisation`.

---

## 1. Definition of done

The platform is a multi-tenant SaaS when all six of these are true:

1. A new company can be created and configured without an engineer running a
   script or a SQL statement.
2. Its people see only its rows — and a person who works for two companies can
   act in one at a time without the other's data following them.
3. Each workspace has a plan, and the features that plan meters are counted and
   refused at the limit.
4. The company's public pages, sender identity and stream are theirs, not
   borrowed from SONUS.
5. A company can add and remove its own people, and roles are per company.
6. A company can leave: export its data, delete the workspace, and have access
   revoked everywhere at once.

Today the first is partly true, the second is not, and the rest are not started.

**Status (1 December 2026):** the isolation half of §3.1 and §3.11 has landed in
the working tree — one `common/org-scope.ts`, a fail-closed auth guard, no
workspace/owner unions, workspace-scoped detail reads, door access limited to
booked nights, a truth-table test and a database-backed two-workspace test. The
schema work in §3.3 is now in place for bookings, invoices, door invoices,
promotions and stream targets, including the backfill migration; notes, night arc
and per-workspace promotion codes remain open.

---

## 2. Where the code is today

| Capability | State | Where |
| --- | --- | --- |
| Workspace model | Built — `Organisation`, `Membership`, `orgId` on `Event`, `Venue`, `SocialPost` (all nullable) | `packages/db/prisma/schema.prisma` |
| Workspace resolution | Built — `x-org-id` when the caller is a member, else the account's own workspace; result is `JwtUser.orgId` | `apps/api/src/platform/platform.service.ts`, `auth/supabase-auth.guard.ts` |
| Authorisation | **Global** — `RolesGuard` reads `User.role`; `Membership.role` is a mirror the API refuses to let diverge | `common/roles.guard.ts`, `platform.service.ts` (`addMember`) |
| Read/write scoping | **Built** — one helper in `common/org-scope.ts`; workspace only, legacy rows by creator | `events`, `venues`, `social`, `analytics`, `insights`, `event-tools`, `platform`, `search` |
| Domain coverage | Partial — bookings, invoices, door invoices, promotions and streams carry `orgId`; artist notes, night arc and payment rows hang off their parents | see §3.3 |
| Billing schema | Built — `Hub`, `Plan`, `Subscription`, `UsageCounter`; seeded plans; comped `pro` for migrated workspaces | `packages/db/prisma/migrations` |
| Billing endpoints | **Read-only** — `GET /billing/plans`, `/billing/me`, `/billing/overview`; no checkout, webhook, plan change or `QuotaOverride` | `apps/api/src/billing` |
| Metering | One metric — `social.publishes`, counted at creation (including scheduled posts) and on manual publish | `social/social.controller.ts` |
| Plan for new workspaces | **None** — `createOrganisation` and `attachNewUser` write name, slug and kind only; no `hubId`, no `Subscription` | `platform.service.ts` |
| Signup | Admin-provisioned only — `POST /users` calls Supabase admin `createUser`; no invite or self-serve path | `users/users.service.ts` |
| Dashboard workspace UX | **None** — the web app never calls `/platform/context` and never sends `x-org-id` | `apps/web/src` |
| Public site | Single brand — global `/site/events`, `/site/content`, `/site/djs`, `/live/*`; one `SiteContent` key | `apps/api/src/site`, `apps/site` |
| Mail | Single domain — `MAILBOX_DOMAIN`, default `essentialsedm.com` | `user-mail/alias-map.service.ts`, `mailbox.provisioner.ts` |
| Live | Global — one `StreamTarget` list for the platform, global chat | `live`, `site/live-chat.service.ts`, `StreamTarget` |
| Background work | In-process — `@Interval(60_000)` post publisher, midnight crons | `social/social-scheduler.service.ts`, `auth/dashboard-session.cron.ts` |
| Lifecycle | Nothing — no org export, delete, retention or audit log | — |

Two details matter more than the table suggests.

**Scoping is additive, so a person in two companies sees both.** Every list
query is `orgId = active OR ownerId = me`. If a promoter belongs to company A
and company B, acting inside B still returns every event they personally own in
A, because `promoterId` is them. The same is true of venues (`managerId`), social
posts (`createdBy`), analytics and insights. That was the right rule for the
migration window, when rows had no `orgId`; it is the wrong rule as a permanent
access model. It also means "add a colleague to my workspace" does not give that
colleague access to bookings, invoices or door operations, because those are
still keyed to the individual who created them.

**New workspaces are not on a plan, and that fails open.** `EntitlementsService`
reads the workspace's subscription; when there is no subscription the plan's
entitlement map is empty, and a metric the map does not mention is treated as
unmetered. A workspace created through `POST /platform/organisations` therefore
gets unlimited social publishes rather than a trial or an upgrade prompt. The
guard only fails open for `orgId == null`; it is the missing subscription row
that produces unlimited use.

---

## 3. Blockers, in the order they must be fixed

### 3.1 Cross-workspace reads (isolation) — **implemented**

`OR` unions existed in `events.service.ts` (709, 785), `event-tools.service.ts`
(210), `venues.service.ts` (55, 169), `social.controller.ts` (141),
`analytics.service.ts` (14, 75), `insights.service.ts` (20, 60) and
`platform.service.ts` (139–142). Each one widened the active workspace with
personal ownership. They now all call `org-scope.ts`; `service` tests assert the
filter shape, and `org-scope.spec.ts` covers the dual-member case.

**Done:** one scope helper, used everywhere:

- when `user.orgId` is set, the predicate is `{ orgId }` plus `orgId = null`
  rows the person created (never another workspace);
- when it is null (guest, DJ), only the person's own unassigned rows match;
- the guard refuses a request whose workspace cannot be resolved, instead of
  falling back;
- no service composes its own union again.

Then remove the migration fallback once `orgId` is backfilled and non-null: a
zero count of null `orgId` rows across the migrated tables is the gate for that
second commit.

### 3.2 Roles are not per organisation

`RolesGuard` authorises on `User.role`. `Membership.role` is written but never
read, and `addMember` refuses a membership whose role differs from the account's
platform role — so a person cannot be a promoter for one company and door staff
for another. That is the one thing multi-tenancy was supposed to fix.

**Fix:** authorise on the active membership's role; keep `User.role === "admin"`
as the platform-staff flag only. Dual-read behind a short-lived flag, ship the
membership read, then delete the fallback. Add `platformRole` vs `role` to the
`/platform/context` response so the dashboard can explain the difference.

### 3.3 Domain objects

Bookings, invoices, door invoices, promotions and stream targets now carry
`orgId` (backfilled by `20261201120000_org_scope_finance`) and are read through
`org-scope.ts`: a workspace member sees the workspace's rows plus only their own
legacy `orgId = null` rows, and no union across companies. Two areas still key on
the individual:

| Area | Scope today | File |
| --- | --- | --- |
| Promoter notes on artists | `promoterId` (`@@unique([promoterId, artistId])`) | `artists/artists.service.ts` |
| Night arc settings | primary key is `promoterId` — one arc per person, shared across their companies | `events/night-arc.ts` |
| Guest lists, door logs, chat | derived through `Event` | — (inherit isolation through the event queries) |

`ArtistProfile` and `DoorProfile` deliberately stay person-level: DJs and door
staff work for several promoters, and putting those rows inside a workspace
would break that. A promotion `code` is still unique platform-wide rather than
per workspace, so a tenant can collide with another tenant's code.

Two people working the same night is the core collaboration promise; it does not
work while every booking and invoice belongs to one login.

### 3.4 No workspace switcher in the dashboard

The API already accepts `x-org-id` and `GET /platform/context` returns every
workspace the caller may use. The web app uses neither. A dual-member therefore
always acts in the default workspace with no way to change it — and because of
§3.1, sees a blend of both.

**Fix:** fetch the context once in the dashboard shell, render a switcher only
when there is more than one workspace, persist the selection, and attach
`x-org-id` to every API call through the existing fetch wrapper. Show the active
workspace name in the chrome so screenshots and support calls are unambiguous.

### 3.5 New workspaces have no plan or hub

`createOrganisation` inserts `{ name, slug, kind }`. `attachNewUser` calls it and
stops. No `hubId`, no `Subscription`, so entitlements are unmetered (§2).

**Fix:** create the organisation and its `basic` subscription in one transaction,
assign the `edm` hub, and let an admin change the plan explicitly. Extend the
commercial migration's comp logic to workspaces created after it ran, or the
first new customer is the only one never charged.

### 3.6 No onboarding path that a customer can complete

Account creation is an admin action against Supabase. There is no invite, no
self-serve signup, no email verification flow owned by the product, and no way
for a workspace owner to add their own staff. Support cost scales linearly with
customers if every new login is an admin task.

**Fix:** invite by email into an existing workspace (Supabase admin invite, or a
signed single-use link), accept the invite to create the membership, and give
workspace owners a members screen. Self-serve signup is a separate decision
(§9); the invite path is needed either way.

### 3.7 No billing

The schema is ready; the routes are read-only. There is no checkout, no provider
webhook, no plan change, no dunning and no `QuotaOverride` for pilots and
negotiated deals.

**Fix:** this is the existing Phase 2 in
[sonus-platform-plan.md](sonus-platform-plan.md), unchanged. The tenancy
prerequisite is §3.5: a subscription must exist before checkout can attach a
provider reference. Do not build checkout against workspaces that have no
subscription row.

### 3.8 The public surface is single-tenant

One site serves `/site/events`, `/site/content`, `/site/djs` and `/live/*` from
global queries. There is one `SiteContent` key, one brand, one event feed, one
live chat and one stream target list. Two companies would share a homepage.

**Fix:** decide the public shape first (§9), then implement routing. The cheap
version is `/p/<org-slug>` pages with an org-scoped event feed and theme; the
expensive version is host-based routing and custom domains. Either way the data
layer needs `orgId` on the queries and theme fields on `Organisation` (logo,
palette, contact details) before any page renders.

### 3.9 Operations are single-tenant

- `MAILBOX_DOMAIN` is one value; every mailbox is on `essentialsedm.com`.
- `SocialSchedulerService` sweeps *all* due posts every 60 seconds with no claim,
  so a second API instance publishes the same post twice. That is a correctness
  bug today, not only a scaling concern.
- The membership cache is per process and 60 seconds, so a removal takes up to a
  minute to apply on other instances.
- There is no per-workspace rate limit, and logs carry no `orgId`.

**Fix:** claim work atomically before publishing (`status = 'publishing'` guarded
by a conditional update, or a queue), move scheduled jobs to one worker, key
caches by workspace with an explicit invalidation channel, add `orgId` to
structured logs and metrics, and decide the mail domain policy (shared sender
with per-org display name is the cheap first step).

### 3.10 No offboarding or audit

There is no export, no delete, no retention rule and no audit trail. Deleting a
workspace today would orphan or cascade rows with no record of who did it. POPIA
and any serious customer security review will ask for all four.

**Fix:** an admin-triggered export (JSON plus CSV of events, guests, bookings,
invoices), a soft-delete with a grace period, a documented retention window, and
an `OrgAuditEvent` table for membership and billing changes. This is last because
it depends on §3.3 being complete — exporting half-scoped data is worse than not
exporting.

### 3.11 Door staff see every event — **implemented**

`listForPromoter` deliberately returns every approved/live/completed event to the
`door` role (`events.service.ts:700–705`). That is correct for one operator with
one door team and wrong for a platform: a door login at company A must not list
company B's nights.

**Done:** the door list is scoped to events where the person holds a
non-cancelled `DoorBooking`, and the same check gates the guest list, check-in
and QR scan. Door staff work across promoters' nights, so membership was the
wrong key.

---

## 4. Target model

```
request
  → SupabaseAuthGuard: identity from Prisma (not the token claim)
  → PlatformService.activeOrgId: membership-scoped, x-org-id only if a member
  → Membership.role for feature authorisation; User.role === admin for platform staff
  → service query: orgId = active workspace (no owner union)
  → entitlement check: subscription for the active workspace
  → usage recorded against orgId
```

Rules that follow from it:

- **One active workspace per request.** A person may hold several memberships;
  a request acts in exactly one.
- **`orgId` is required on every workspace-owned row.** Nullable only during
  the migration window, with a scheduled removal of the fallback. Person-level
  rows (artist and door profiles) are deliberately outside a workspace.
- **Platform staff are the only global readers.** Admin access is explicit,
  logged, and never implied by workspace membership.
- **A workspace is the billing and branding unit.** One subscription, one hub,
  one theme, one public identity.
- **Shared physical venues stay shared.** The global venue picker is deliberate
  ([organisations.md](organisations.md)); venue managers approve nights, not
  workspace membership. Keep that, but make the venue list explicitly
  cross-workspace rather than accidentally global.

---

## 5. Phases

Each phase is shippable on its own. Do not start Phase 3 before Phase 1 is in
production: charging a customer whose data is not isolated is the one mistake
that cannot be rolled back.

### Phase 0 — Decisions (business)

The minimum set is in §9. The two that gate engineering are the public shape
(isolated storefront or shared marketplace) and the signup model (invite-only or
self-serve). Both change the routes and the schema, so they are cheaper to decide
than to reverse.

### Phase 1 — Fail-closed isolation

**Scope**

1. `apps/api/src/common/org-scope.ts`: one predicate builder; unit tests for
   member, dual-member, guest, DJ and admin.
2. Replace every `OR: [{ orgId }, …]` with it; delete the per-service copies.
3. Migration: add `orgId` to `Invoice`, `Payment`, `Promotion`, `DoorInvoice`
   and `StreamTarget`; key `PromoterNightArc` by workspace; make promotion codes
   unique per workspace; scope bookings and notes through their event/artist
   relations. Backfill from the owning event/account, add indexes, then `NOT
   NULL` per table. Do not add `orgId` to `ArtistProfile` or `DoorProfile` — they
   are person-level by design.
4. Door list rule (§3.11).
5. Isolation test fixture: two workspaces, three accounts (owner A, owner B,
   dual member). Assert 403/404 on every cross-workspace read and write.

**Exit criteria:** with the dual member acting in workspace A, no endpoint
returns a row from workspace B, including lists, detail pages, exports and
analytics. An admin still sees everything, and the bypass is tested.

**Out of scope:** UI, billing, public pages, roles.

### Phase 2 — Workspaces and roles in the product

Designed in [org-onboarding-design.md](org-onboarding-design.md): schema, API and
dashboard UX for invites, acceptance, membership roles and ownership transfer.

**Scope**

1. Dashboard context fetch, active-workspace chrome and switcher; `x-org-id` on
   every API call; a sensible default when a dual member signs in.
2. Authorise on `Membership.role`; keep `User.role === admin` as platform staff.
   Remove the `addMember` role-equality restriction.
3. Workspace settings: name, slug, members list, role change, removal, leave.
4. Invite by email into a workspace; accept-invite creates the membership.
5. Workspace creation from the admin console with hub + `basic` subscription
   (§3.5).

**Exit criteria:** an admin creates a company, invites its owner, the owner
invites a colleague, the colleague sees the company's nights but not another
company's; a person in two companies switches between them without cross-over.

### Phase 3 — Commercial onboarding

**Scope**

1. Trial state on the subscription; trial expiry prompts upgrade rather than
   locking data.
2. Checkout through the existing provider abstraction; webhooks idempotent on
   provider event id; plan change at period boundary.
3. `QuotaOverride` for comps and negotiated deals; admin usage screen per
   workspace.
4. Dunning and the past-due grace window; cancellation with access to period end.
5. The migration comp from [sonus-decisions.md](sonus-decisions.md) item 6.

**Depends on:** VAT decision (item 2), the existing comp policy (item 6), and
Phase 1.

**Exit criteria:** a new customer can go from invited to paying without an
engineer, and a failed payment degrades to the free plan without deleting data.

### Phase 4 — Per-company public presence

**Scope**

1. Theme fields on `Organisation` (logo, palette, contact, social handles) and an
   editor in workspace settings.
2. Org-scoped public event feed and event detail; org-scoped `/live` page and
   stream keys.
3. Routing decision implemented: either `/p/<slug>` or host-based subdomains.
4. A platform discovery page that aggregates only workspaces that opt in.
5. Sender identity: per-workspace display name on the shared domain first;
   per-domain mailboxes only if the business requires it.

**Depends on:** §9 public-shape decision; stably scoped public queries (Phase 1).

**Exit criteria:** two companies' public pages show only their own events,
branding and stream; the platform homepage does not accidentally leak either.

### Phase 5 — Operations at scale

**Scope**

1. Scheduled publishing claimed atomically; one worker or a queue; no duplicate
   posts on multiple API instances.
2. Membership cache invalidation across instances (shared pub/sub or short TTL
   with a version check).
3. `orgId` in structured logs, error reports and metrics; per-workspace rate
   limits.
4. Streaming sessions and viewer caps metered per workspace, before any paid
   Viewing Room launch.
5. Backup/restore rehearsed with a real workspace export.

**Exit criteria:** two API instances can run together without duplicate work, and
a support question can be traced to one workspace from the logs.

### Phase 6 — Lifecycle and compliance

**Scope**

1. Workspace export (JSON + CSV) generated asynchronously and downloadable.
2. Soft-delete with a grace period, then hard delete; membership and session
   revocation on both.
3. `OrgAuditEvent` for membership, plan and data-access changes.
4. Retention policy, DPA/subprocessor list, POPIA review of what a workspace
   owner can see about attendees.

**Exit criteria:** a customer can leave completely, and the platform can prove
who accessed what.

---

## 6. Verification

Minimum per phase, in the repo's existing shape:

- **Unit:** the scope helper's truth table (member, dual member, null org, admin,
  guest/DJ). This is the highest-value test in the change.
- **API e2e:** the two-workspace fixture from Phase 1, run against every module
  that lists or fetches customer data. Cross-workspace requests must be 403/404,
  not an empty list that hides the bug.
- **Migration:** run against a copy of production-like data; record the count of
  null `orgId` rows before every `NOT NULL`; verify the backfill maps each row to
  the correct workspace, not just a non-null one.
- **Billing:** creating a workspace creates a subscription and hub; a plan limit
  denies with 402; an unmetered metric still passes; a scheduled post is counted
  once.
- **Manual:** switch workspaces, create an event in each, confirm the lists and
  the public page. The switcher is a visual feature; it needs to be looked at,
  not only typed.

Commands per `app/AGENTS.md`: API jest and `tsc`, web build, lint and contrast
check. No new dependencies for this work.

---

## 7. Risks

| Risk | Why it matters | Mitigation |
| --- | --- | --- |
| A missed query leaks another company's data | One forgotten filter is a breach and a support incident | Single scope helper; isolation e2e per module; admin bypass tested separately |
| Role migration breaks existing logins | Every guard changes at once | Dual-read flag, one release, then remove the fallback in one commit |
| Duplicate scheduled publishes | Two API instances double-post to a customer's social accounts | Atomic claim before publish; single worker |
| Charging before isolation | Refunds do not undo a data leak | Phase 1 exit criteria enforced before Phase 3 |
| Public pages blend brands | SEO and brand damage that outlives the bug | Org-scoped public queries; opt-in discovery only |
| Streaming cost per workspace | The only unbounded variable cost | Session/viewer caps and usage counted before launch |
| Self-serve support load | Every new tenant is a support queue entry | Invite flow and workspace-owner admin before open signup |
| Existing comps become permanent | The paid tiers never convert | Dated comp with notice, per [sonus-decisions.md](sonus-decisions.md) item 6 |

---

## 8. Recommended first slice

**Phase 1 only.** It is the product promise, it has no business decisions in it,
and everything else gets more expensive if it lands later.

One PR per step:

1. `org-scope.ts` plus tests; swap every union site; keep behaviour identical
   for single-workspace accounts.
2. Migration adding `orgId` where finance and collaboration need it directly
   (`Invoice`, `Payment`, `Promotion`, `DoorInvoice`, `StreamTarget`), moving
   `PromoterNightArc` onto the workspace key, and making promotion codes unique
   per workspace. Backfill from the owning event or account, add indexes, then
   `NOT NULL` per table. `ArtistProfile`, `DoorProfile` and `ArtistBlackout` stay
   person-level.
3. Door list rule and its tests.
4. Two-workspace e2e fixture wired into the existing API test command.

No UI, no billing, no public pages, no renames. The existing customer should not
notice the release; the next customer is only possible after it.

Phase 2 (switcher plus membership roles) follows immediately, because Phase 1
makes dual membership safe but not usable.

---

## 9. Decisions needed before the phases that depend on them

*One-page brief for the business owners:
[saas-decision-brief.md](saas-decision-brief.md).*

| Decision | Blocks | Recommendation |
| --- | --- | --- |
| Invite-only or self-serve signup | Phase 2/3 scope | Invite-only first; open signup when billing and support exist |
| One public marketplace, per-company pages, or custom domains | Phase 4 | `/p/<slug>` pages first; host routing only when a customer pays for it |
| Per-workspace roles now or after billing | Phase 2 | Now — it is cheap once the switcher exists and expensive to retrofit |
| Shared venues across companies | Phase 1 wording | Keep shared; make the cross-workspace list explicit in the UI |
| Trial length and what happens at expiry | Phase 3 | Time-limited trial, then `basic`; never lock data |
| Existing accounts: permanent free or dated comp | Phase 3 | Dated comp, per [sonus-decisions.md](sonus-decisions.md) item 6 |
| VAT inclusive or exclusive | Phase 3 | Gross pricing, per item 2 there |
| Retention and offboarding window | Phase 6 | 30-day soft delete, export before delete |
| Whether email returns in-platform | The paid email product | Not a tenancy blocker; see item 7 in [sonus-platform-plan.md](sonus-platform-plan.md) |

---

## 10. What this document does not cover

- Pricing, packaging and the corrected revenue arithmetic —
  [sonus-platform-plan.md](sonus-platform-plan.md) §8.
- Ticketing, staffing marketplaces, reviews, bookkeeping and forecasting —
  later phases there.
- Music rights for the Viewing Room — a hard gate, not an engineering task.
- The public copy change that paid subscriptions require (the homepage currently
  says the platform takes no cut; subscriptions mean it handles money).
- The existing email decision: bulk mail runs outside the product today, so the
  R99 module has no implementation.

Those are tracked in the companion documents and should not be re-litigated
inside this plan.
