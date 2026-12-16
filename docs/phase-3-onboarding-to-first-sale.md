# Phase 3 — onboarding to first recorded sale

Program: `docs/app-improvement-program-spec.md` §10. North-star metric: the share
of new workspaces that record a first ticket sale within 14 days.

Owner decision defaults that this phase uses (from `docs/saas-decision-brief.md`,
taken as settled unless the owner says otherwise):

| # | Decision | Default in force here |
| --- | --- | --- |
| 1 | How a company joins | Invite-only; the admin creates the workspace, the owner invites staff |
| 3 | Roles | Per workspace (`Membership.role`), never account-wide |
| 4 | Venues | Shared across workspaces |
| 5 | Pre-payment | 14-day trial of the free plan; no data locked at expiry |
| 6 | Offboarding | Export on request, 30-day soft delete |

## 1. Where the path stands

Already built and live:

- A promoter gets a workspace on their first authenticated request
  (`PlatformService.personalOrganisation`) and holds `Membership.role` in it.
- An admin creates workspaces, adds members, sets per-workspace roles and deletes
  a workspace (`/platform/organisations…`).
- `GET /platform/onboarding` returns a real-data checklist: venue, night, slots,
  confirmed DJ. `/dashboard` renders it in `PromoterOnboarding` and hides it when
  every step is done.
- Publishing is a status the public site reads: `EventStatus.approved | live`.
- Ticket money is recorded per tier (`TicketTier.soldQty × price`), and the
  night's P&L, budget and settlements all read the same numbers.

## 2. Findings (what keeps a workspace from finishing)

| # | Finding | Severity | Where |
| --- | --- | --- | --- |
| ONB-001 | A ticket sale has no recorded timestamp: `TicketTier.soldQty` is a counter with no `firstSaleAt`. Time-to-first-sale cannot be measured, so the phase's headline metric has no source. | High (blocks the exit measure) | `schema.prisma`, `pnl.service` |
| ONB-002 | The first-run checklist stops at "confirm a DJ" — it never asks for publish, a sale, or a settlement, so a promoter can finish it without ever recording revenue. | High | `platform.service.onboarding` |
| ONB-003 | No invite flow. An owner cannot add staff without an admin, and there is no accept/decline or expiry. | High | `platform` module |
| ONB-004 | Workspace creation is admin-only. A promoter with no workspace gets one silently from their email localpart, so nobody chooses the workspace name. | Medium | `personalOrganisation` |
| ONB-005 | No plan or trial is attached to a new workspace, so every new workspace is unlimited until billing lands. | Medium (decision 5) | `billing` |
| ONB-006 | Publishing a venue-managed night can sit in `pending_venue_approval` with no visible next step for either side. | Medium | `venues.service`, `/events` |
| ONB-007 | Activation events are not shipped anywhere: there is no PostHog or Sentry in the codebase yet (Phase 1 §8.2 C/D). Until then the metric is a database query. | Medium | program-level dependency |
| ONB-008 | Empty states on `/pnl`, `/settlements` and `/events` explain the screen, not the next action, and the help copy is only reachable from `/help`. | Low | `apps/web` |

## 3. Slices

### 3.1 Checklist to the first sale — **shipped in this branch**

- `GET /platform/onboarding` gains `published` (a night the public site lists)
  and `sale` (a ticket tier that has sold at least one). `complete` now means
  "this workspace has recorded revenue", not "this workspace hired a DJ".
- `PromoterOnboarding` shows six steps in the order a promoter actually works,
  and ends with a link to Settlements because opening a report leaves no trace we
  could honestly tick.
- Verification: `platform.service.spec.ts` covers all-true, all-false and the
  legacy-venue case; the dashboard reads the same payload.

### 3.2 First-sale timestamp (ONB-001)

- Add `Event.firstSaleAt` (nullable). Set it once, in the same transaction that
  first moves a tier's `soldQty` above zero, and on `addTier` when a tier is
  created already sold.
- Read-only activation query in `docs/runbooks/` becomes the Phase 3 scorecard:
  workspaces created per week, share with `firstSaleAt`, median days to sale.
- Exit: the query returns non-null `firstSaleAt` for every workspace that has
  sold, and the checklist's `sale` step reads the same column.

### 3.3 Invite flow (ONB-003, ONB-004) — **shipped in this branch**

- `WorkspaceInvite` (orgId, email, role, token hash, expiresAt, acceptedAt,
  acceptedBy, revokedAt, invitedBy) with a partial unique index so one address
  has one live invite per workspace.
- Who may invite: an admin, or a member holding the `promoter` role *in that
  workspace*. Ownership is not a column yet (see
  [org-onboarding-design.md](org-onboarding-design.md) §3.2), so "the owner"
  means the person who runs the workspace.
- Owner UI is `/team` in the dashboard, not `/settings`: members, pending
  invites, `RESEND` (rotates the link) and `CANCEL`. The one-time link is shown
  when mail is not configured.
- The invitee opens `/dashboard/invite/<token>`, which sits outside the
  dashboard's auth guard so the token survives. It shows the workspace, the
  role, the inviter, a masked address and the expiry, then asks for sign-in
  before joining.
- API: `POST|GET /platform/organisations/:id/invites`,
  `POST …/:inviteId/resend`, `DELETE …/:inviteId`;
  `GET /platform/invites/:token` (public), `POST /platform/invites/:id/accept`.
- Rules: membership is created on accept, never on create; the signed-in email
  must match the invited address; a second account gets `409`; the same account
  reopening the link succeeds and restores the membership if it was removed;
  expiry is 7 days; invalid, expired, revoked and used links all answer the same
  `410 INVITE_UNAVAILABLE` so nobody can probe which invites exist.
- Sign-in comes back to the invite: the page links to
  `/login?next=/invite/<token>`, and `lib/nextPath.ts` is the only place that
  decides whether a `next` value is safe (a local path only, never another host,
  never the sign-in page and never a sign-in step). It also carries that path
  through the two-step and first-password screens
  (`/auth/mfa?next=…`, `/auth/password?next=…`), so an invitee who must verify
  or choose a password still lands back on the invite.
- Verification: `invite.service.spec.ts` covers masking, the four unavailable
  states, email mismatch, single use, the concurrent-accept race, resend
  rotation, revoke, already-member, pending-invite, mail failure and the
  manager check. `invite.db.spec.ts` runs the accept path against a real
  `*_test` database: the membership lands in the named workspace only, another
  account cannot take the link, a second workspace's role leaves the first
  alone, an owner of B cannot invite into A, and one address has one live link.
  `nextPath.spec.ts` covers the safe-path rule and the carry through a step.

Still open from this slice: a decline action (the doc above asked for one; a
link that is not accepted simply expires, and `CANCEL` lets the owner withdraw
it) and a workspace switcher on the client.

### 3.4 Publish dead ends and empty states (ONB-006, ONB-008) — **shipped in this branch**

- `apps/web/src/lib/publishStatus.ts` gives every event status a plain label and
  the next action. `pending_venue_approval` now reads "waiting for venue
  approval" with "The venue manager approves this night in the Venue Portal.
  Nobody can publish it before that." under it on `/events`.
- The venue side says who is waiting on them: the Pending event approvals panel
  on `/venue` explains that approving publishes the night and calls the DJs, and
  its empty state names the promoter's view of the same wait.
- Empty states name the next action and link to it: `/events` (create a night,
  then send it to the venue), `/pnl` (create a night on Events), `/settlements`
  (open applications, plus a per-night "confirm one on this night").
- Help deep links: `helpHref(role, topic)` in `apps/web/src/lib/help.ts` builds
  `/help#<topic>` from the manual, and each Help topic now carries that anchor.
- Verification: `tsc --noEmit` and ESLint on the changed web files. The screens
  were not opened in a browser.

### 3.5 Activation reporting (ONB-007)

- When Phase 1 telemetry lands, emit `workspace_created`, `event_published`,
  `ticket_sale_recorded` with the workspace id only; until then the scorecard is
  the SQL from 3.2, and no percentage target is invented.

### 3.6 The whole path, proved on a database — **shipped in this branch**

- `apps/api/src/platform/activation.db.spec.ts` takes a fresh workspace from an
  empty database to a recorded sale with the services the API calls, so the
  Phase 3 exit path is a test and not a hope:
  room → night (approved because the promoter manages the room) → slot plan →
  DJ applies and is confirmed → ticket takings.
- After each step it reads `GET /platform/onboarding` and asserts exactly the
  steps that should be ticked, so a step that ticks too early fails here.
- It also proves the stamp is written once (later edits and a second sold tier
  leave it alone) and runs the activation scorecard query from the runbook,
  narrowed to that workspace.
- `npm test` skips it without `TEST_DATABASE_URL`; the deploy gate is unchanged.

## 4. Exit criteria (§10, restated so they can be checked)

- [x] A synthetic workspace reaches a recorded sale from an empty database
      without operator help; the checklist ticks every step on the way.
      `activation.db.spec.ts` drives one workspace through the API services
      (room, night, slot plan, DJ application and confirmation, ticket takings)
      and checks the checklist after each step: each action ticks its own step
      and no step before it is done. Run it with
      `TEST_DATABASE_URL=…/<name>_test npm test -w @essentials/api`.
- [x] `firstSaleAt` is set exactly once per workspace with a sale.
      `activation.db.spec.ts` re-edits the sold count and adds a second,
      already-sold tier, and the stamp does not move.
- [x] An owner invites staff; roles are per workspace and a second workspace
      never leaks rows into the first (`org-isolation.db.spec.ts` covers it).
      Invite creation and accept are covered by `invite.service.spec.ts`, and
      the two-workspace accept path by `invite.db.spec.ts` against a real
      `*_test` database.
      Run it with `TEST_DATABASE_URL=…/<name>_test npm test -w @essentials/api`.
- [x] Activation rate and median time-to-first-sale are reported from one query.
      The runbook query in `docs/runbooks/activation-scorecard.md` is the one
      source; `activation.db.spec.ts` runs the same shape narrowed to one
      workspace and gets 100% and a median under a day. There is still no
      production baseline, so no target is set.
- [ ] `npm run smoke`, `npm run smoke:mfa`, `npm run e2e:dashboard`, the API
      tests and the web build pass; the deploy gate is unchanged.

## 5. Out of scope

Billing enforcement and plan limits (decision 5 needs a price), custom domains
and per-company public pages (decision 2), and mobile parity of the checklist
(Phase 5).
