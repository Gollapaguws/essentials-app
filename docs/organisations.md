# Organisations (promoter workspaces)

The platform can now host more than one promoter. Each customer promoter has an
**organisation**; the people who work on it have **memberships**. Data that used
to belong only to the one operator — events, venues and social posts — carries an
`orgId`, so a second promoter's console cannot see the first's.

This is the tenancy foundation from `docs/sonus-platform-plan.md`. Billing, plans,
usage counters and white-label themes are deliberately not included yet.

## Data model

| Model | Purpose |
| --- | --- |
| `Organisation` | A workspace: `name`, unique `slug`, `kind` (`promoter` or `platform`). |
| `Membership` | `(orgId, userId, role)` — who may act in a workspace. |
| `Event.orgId`, `Venue.orgId`, `SocialPost.orgId` | Nullable owner workspace. Null means a legacy row, which stays visible to its original owner. |
| `ArtistBooking.orgId`, `Invoice.orgId`, `DoorInvoice.orgId`, `Promotion.orgId`, `StreamTarget.orgId` | Same rule for money and distribution rows. Stamped from the night on create; `20261201120000_org_scope_finance` backfills existing rows. |

The migration `20261125120000_organisations` backfills every existing promoter
into `promoter-<userId>`, creates the `sonus` platform workspace for admins and
staff, and copies memberships for existing `orgId`-less rows.

## How a request gets a workspace

`SupabaseAuthGuard` resolves the active workspace for every authenticated request:

1. An `x-org-id` header is accepted only when the signed-in account is a member
   (admins may inspect any workspace).
2. Otherwise the account's first membership is used.
3. A promoter with no membership gets a personal workspace created lazily
   (`promoter-<userId>`, named `"<email localpart> Presents"`).
4. An admin with no membership gets the `sonus` platform workspace.

The resolved id is available as `user.orgId`. Membership lists are cached for 60
seconds per process and invalidated when an admin changes membership.

Workspace resolution **fails closed**. If the membership lookup errors, or an
account that needs a workspace has none, the request is refused with
`WORKSPACE_REQUIRED` / `WORKSPACE_UNAVAILABLE` instead of continuing with a null
`orgId`.

## Scoping rules

Isolation lives in one module, `apps/api/src/common/org-scope.ts`. Services do
not compose their own filters:

- a member's rows are `orgId = active workspace` — not a union with personal
  ownership;
- rows that predate workspaces (`orgId = null`) stay reachable only by the person
  who created them (`promoterId` / `managerId` / `createdBy`), never by another
  workspace;
- a row that belongs to a workspace cannot be reached through personal ownership
  while acting in a different workspace;
- `admin` is the only global reader, and that is explicit;
- door staff see only nights they hold a `DoorBooking` on, and can read the guest
  list and scan only for those nights;
- event detail hides budget, DJ fee, door fee and revenue split from anyone who
  does not manage the night;
- the venue picker still lists every venue: rooms are shared physical places and
  the venue manager, not workspace membership, approves each night

## Admin API

All routes require an admin except `GET /platform/context`.

| Route | Use |
| --- | --- |
| `GET /platform/context` | Active workspace plus every workspace the caller may use. |
| `GET /platform/organisations` | Every workspace, with member and event counts. |
| `POST /platform/organisations` | Create a workspace by name (slug is derived, collisions get `-2`, `-3`…). |
| `GET /platform/organisations/:id/members` | Members and their workspace/platform roles. |
| `POST /platform/organisations/:id/members` | Add an existing account with the role it holds in this workspace; `admin` cannot be granted here. |
| `PATCH /platform/organisations/:id/members/:userId` | Change one person's role in this workspace; their account role and other memberships are untouched. |
| `DELETE /platform/organisations/:id/members/:userId` | Remove a membership. |

The dashboard's **Workspaces** screen (admin only, `/workspaces`) creates a
workspace by name (the `POST` route above), lists every workspace and its
members, adds an existing account, changes a role (the `PATCH` route above) and
removes a membership. A new workspace starts empty, so creating one is followed
by adding the owner's existing account from the same screen; a promoter account
provisioned on the Users screen arrives with its own workspace already. A change
applies on that person's next request because the membership cache is
invalidated. An account whose platform role is `admin` stays admin everywhere,
so its workspace role is shown read-only and its membership cannot be removed
from here.

Onboarding is part of account creation: `POST /users` accepts an optional
`organisationName` for a `promoter`, and the same field works with
`PATCH /users/:id/role`. Omitting it derives "<localpart> Presents". Promoted
admins, venue managers and door staff join the platform workspace. Guests and DJs
need no workspace.

Strangers arrive through the public **Partner with us** questionnaire
(`POST /site/partner-applications`, throttled, linked from the site menu, front
page, footer and dashboard sign-in). Each answer is stored as a
`PartnerApplication` (brand, contact, email, phone, location, links, what they
run) with a `pending` status. An admin reviews the queue on the **Workspaces**
screen: YES approves (creates the workspace, attaches the applicant's existing
promoter account or provisions a promoter login for them) and NO rejects; both
record who decided and when. The temporary password of a provisioned login is
shown once on the screen, like a manually created account.

## First-run checklist

A promoter whose workspace is not fully set up sees a **welcome checklist** at
the top of the dashboard. It has four steps — set up a venue, create the first
night, open the DJ slots, confirm the first DJ — each linking to the screen that
completes it. The progress is calculated from the workspace's live rows, not
stored separately: creating a night at an existing room ticks both the venue and
night steps, and the card disappears once a DJ is confirmed.
`GET /platform/onboarding` returns the state; it is promoter-only.

## Known limits (next steps)

- Bookings, invoices, door invoices, promotions and stream targets now carry
  `orgId` and are read through the workspace (with legacy rows still reachable by
  their creator). Promoter notes on artists and the night arc remain keyed to the
  individual, so a colleague does not see them yet.
- A promotion `code` is still unique platform-wide rather than per workspace.
- Authorisation uses the membership's role for the workspace the request acts
  in (`x-org-id` or the account's default), falling back to `User.role` when
  there is no membership. `admin` always comes from the platform role and can
  never be granted by a membership. A platform role change realigns every
  membership (`syncRole`); per-workspace variation is set afterwards on the
  **Workspaces** screen or with `PATCH /platform/organisations/:id/members/:userId`.
- An allowance can be overridden per workspace without inventing a plan: see
  `docs/billing-allowances.md`.
- `orgId` is nullable for legacy rows. A follow-up can backfill and make it
  `NOT NULL` at the Prisma access layer.
- There is no workspace switcher in the dashboard yet; the API already accepts
  `x-org-id` and `GET /platform/context` returns the choices.
- Checkout, payment providers and white-label themes remain later phases in
  `docs/sonus-platform-plan.md`; the plan, subscription, usage and allowance
  skeleton is in place.
