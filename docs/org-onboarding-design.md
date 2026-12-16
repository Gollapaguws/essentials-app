# Organisation onboarding and invite flow

*Design for review. Phase 3 shipped the invite core from this document —
`WorkspaceInvite`, create/list/resend/revoke, public preview, accept and the
`organisation-invite` mail — without `Membership.isOwner`, `OrgAuditEvent`, the
owner-transfer routes or the workspace switcher. See
[phase-3-onboarding-to-first-sale.md](phase-3-onboarding-to-first-sale.md) §3.3
for exactly what landed. Prerequisite: Phase 2 of
[saas-multi-tenant-plan.md](saas-multi-tenant-plan.md) — workspace switching and
membership-role authorisation. Schema and routes below are the implementation
contract; the UI sketches describe behaviour, not final markup.*

---

## 1. What this flow has to do

1. An admin creates a customer workspace and invites its first owner.
2. An owner invites colleagues and chooses their role in that workspace.
3. The invitee opens a link, sees which company invited them, signs in (or
   creates an account), and joins — without an engineer or a temporary password.
4. Owners can resend, revoke, change roles and remove people. The last owner
   cannot be removed or demoted.
5. Every invite and membership change is auditable.

**Not in scope:** billing checkout, public branding, SSO, bulk seat import,
cross-workspace guests. Account creation for platform staff stays on the admin
`POST /users` path.

**Terminology:** organisation = workspace = tenant. UI copy says *workspace*.

---

## 2. Principles

- **The invite is an email claim, not a password.** The token proves the link is
  genuine; the signed-in account's email proves the person may accept it. Both
  must match.
- **Store hashes, never tokens.** The raw token exists only in the email and in
  the one API response that created it, so an admin can copy the link when mail
  is down.
- **No orphan accounts.** Inviting does not create a `User` row. The account is
  created on first sign-in, as it is today.
- **One owner per workspace.** Ownership transfer is explicit; there is no
  "everyone is admin" shortcut.
- **Invites expire.** Seven days, single use, revocable. A new invite is a new
  row, not a resurrected one.
- **No enumeration.** A public preview requires a valid token and masks the
  email. Invalid, expired and revoked tokens all return the same 410 shape.

---

## 3. Schema

### 3.1 New model

```prisma
model OrganisationInvite {
  id          String    @id @default(cuid())
  orgId       String
  /// Normalised to lower case at write time; compared case-insensitively.
  email       String
  role        Role
  /// Only the first-owner invite sets this. Colleagues never receive ownership
  /// through an invite; ownership moves with an explicit transfer.
  isOwner     Boolean   @default(false)
  invitedBy   String
  /// sha256(raw token) as hex. The raw value is never stored.
  tokenHash   String    @unique
  expiresAt   DateTime
  acceptedAt  DateTime?
  acceptedBy  String?
  revokedAt   DateTime?
  createdAt   DateTime  @default(now())
  updatedAt   DateTime  @updatedAt

  organisation Organisation @relation(fields: [orgId], references: [id], onDelete: Cascade)
  inviter      User         @relation("InvitesSent", fields: [invitedBy], references: [id])
  acceptedUser User?        @relation("InvitesAccepted", fields: [acceptedBy], references: [id])

  @@index([orgId, createdAt])
  @@index([email])
  @@index([expiresAt])
}
```

Add to `Organisation`:

```prisma
invites     OrganisationInvite[]
auditEvents OrgAuditEvent[]
```

Add to `User`:

```prisma
invitesSent     OrganisationInvite[] @relation("InvitesSent")
invitesAccepted OrganisationInvite[] @relation("InvitesAccepted")
```

### 3.2 Ownership

```prisma
model Membership {
  // ...existing fields
  /// The person who may manage members and workspace settings. Exactly one per
  /// customer workspace; platform admins bypass the check.
  isOwner Boolean @default(false)

  @@index([orgId, isOwner])
}
```

Do not add an `owner` value to the `Role` enum. `Role` is the platform-wide role
and is read by login routing, MFA and every existing `@Auth` guard; a new enum
value would ripple through all of them. Ownership is a property of the
membership, not a fourth kind of role.

### 3.3 Audit

```prisma
model OrgAuditEvent {
  id          String   @id @default(cuid())
  orgId       String
  /// Null for platform actions taken before an actor row exists (e.g. a seed).
  actorUserId String?
  actorEmail  String?
  /// invite_sent | invite_resent | invite_revoked | invite_accepted |
  /// member_role_changed | member_removed | owner_transferred | org_created
  kind        String
  targetEmail String?
  meta        Json     @default("{}")
  ip          String?
  createdAt   DateTime @default(now())

  organisation Organisation @relation(fields: [orgId], references: [id], onDelete: Cascade)

  @@index([orgId, createdAt])
  @@index([kind, createdAt])
}
```

`AuthEvent` stays as the platform security trail. `OrgAuditEvent` is scoped so a
workspace owner can eventually read their own history without seeing another
tenant's.

### 3.4 Constraints Prisma cannot express

Add these to the migration as raw SQL after the backfill:

```sql
-- One live invite per (workspace, email).
CREATE UNIQUE INDEX "OrganisationInvite_pending_email"
  ON "OrganisationInvite" ("orgId", lower("email"))
  WHERE "acceptedAt" IS NULL AND "revokedAt" IS NULL;

-- Exactly one owner per workspace.
CREATE UNIQUE INDEX "Membership_one_owner"
  ON "Membership" ("orgId")
  WHERE "isOwner";
```

Ownership transfer therefore demotes the current owner and promotes the next in
one transaction, in that order.

### 3.5 Backfill

1. For every `kind = 'promoter'` organisation, set `isOwner = true` on the
   earliest membership (by `createdAt`); leave the platform workspace without an
   owner.
2. Verify every customer workspace has exactly one owner before adding the
   unique index.
3. Create the invite and audit tables empty.

No existing route changes behaviour in this migration.

---

## 4. API

All routes live under the existing `/platform` controller. `@Auth(...)` is
platform-role based today, so org-level checks are done in the service with one
helper:

```ts
// platform/organisation-access.ts
async assertManager(user: JwtUser, orgId: string): Promise<void>
// admin → allowed
// member with isOwner → allowed
// otherwise → ForbiddenException("Only a workspace owner can manage members")
```

Every handler still runs behind `SupabaseAuthGuard`.

### 4.1 Create a workspace (admin)

`POST /platform/organisations`

```json
{
  "name": "Nightshift Presents",
  "ownerEmail": "owner@nightshift.example",
  "ownerName": "Thandi"          // optional, used in the email greeting
}
```

Creates, in one transaction:

- `Organisation` (`kind: "promoter"`, `hubId` = the `edm` hub);
- `Subscription` on the `basic` plan with `status: "trialing"`, provider `null`,
  period of 14 days (business decision — see
  [saas-decision-brief.md](saas-decision-brief.md));
- `OrgAuditEvent(kind: "org_created")`;
- if `ownerEmail` is present, an owner invite and its email.

Response `201`:

```json
{
  "organisation": { "id": "...", "name": "...", "slug": "...", "kind": "promoter" },
  "invite": {
    "id": "...",
    "email": "owner@nightshift.example",
    "role": "promoter",
    "expiresAt": "2026-12-07T10:00:00.000Z",
    "emailSent": true,
    "url": "https://…/invite/<raw-token>"
  }
}
```

`url` is returned **once**, only on create and resend, so support can pass it on
when SMTP is failing. It is never returned by a list endpoint.

`GET /platform/organisations/:id` (admin or owner) returns the workspace,
subscription, owner, member count, event count and pending-invite count.

`PATCH /platform/organisations/:id` (admin or owner) currently accepts `name`
only; slug changes are a separate decision because they affect public URLs.

### 4.2 Invite a colleague (admin or owner)

`POST /platform/organisations/:id/invites`

```json
{ "email": "sam@nightshift.example", "role": "door" }
```

Rules:

- `role` must be one of `promoter`, `venue_manager`, `door`. `admin` is platform
  staff and is refused; `guest`/`artist` have no workspace meaning.
- If the email is already a member → `409 ALREADY_MEMBER`.
- If a live invite exists → `409 INVITE_PENDING` (the UI offers Resend).
- If the email belongs to an existing account, the mail says "join the
  workspace"; if not, it says "create your account, then join". Same row, same
  token.
- Rate limit: 20 invites per workspace per hour, 5 per email per hour. Use the
  existing `@nestjs/throttler` setup (Redis-backed) with per-route `@Throttle`
  overrides; no new dependency.
- Audit `invite_sent`.

Response `201` is the invite plus `emailSent` and the one-time `url`.

`GET /platform/organisations/:id/invites` (admin or owner) returns live invites
and the last 30 resolved ones — email, role, inviter, sent, expires, state — with
no token or URL.

`POST /platform/organisations/:id/invites/:inviteId/resend`

- Only a live invite may be resent.
- Rotates the token (the previous link stops working), extends expiry by seven
  days, sends the mail again, audits `invite_resent`, and returns the new URL
  once.
- Refuses when the email is now a member.

`DELETE /platform/organisations/:id/invites/:inviteId`

- Sets `revokedAt`; the link returns 410 immediately. Audits `invite_revoked`.

### 4.3 Public preview

`GET /platform/invites/token/:token` — **no auth**.

```json
{
  "id": "...",
  "state": "pending",
  "organisation": { "name": "Nightshift Presents", "slug": "nightshift-presents" },
  "role": "door",
  "email": "s•••@nightshift.example",
  "invitedBy": "Thandi",
  "expiresAt": "2026-12-07T10:00:00.000Z"
}
```

`state` is derived: `pending | accepted | revoked | expired`. Invalid tokens and
unknown ids both return `410 INVITE_UNAVAILABLE`; the page does not distinguish
so an attacker cannot probe for live invites.

Rate limit: 60 requests per minute per IP. Cache the response for 30 seconds.

### 4.4 Accept

`POST /platform/invites/:id/accept` — authenticated, no platform-role gate.

Checks, in this order:

1. Invite exists, is not revoked, is not expired.
2. Signed-in `user.email` equals `invite.email`, case-insensitively. Otherwise
   `403 INVITE_EMAIL_MISMATCH` with the masked invited address in the body so the
   page can say "This invite is for s•••@… — sign in with that address."
3. Not already accepted by a different account → `409 INVITE_ALREADY_USED`.
4. Already accepted by this account, or already a member → success with
   `alreadyMember: true` (idempotent). If the invite is an owner invite and that
   member is not the owner, ownership is still applied in the transaction below.

Then one transaction:

- conditional `updateMany` on the invite (`acceptedAt IS NULL AND revokedAt IS
  NULL AND expiresAt > now()`). Zero rows means another request won the race:
  re-read the row; if it was accepted by this same account, return the
  idempotent success, otherwise `410 INVITE_UNAVAILABLE`;
- create the membership if absent. Do **not** overwrite the role of an existing
  member from an invite — membership changes go through the members screen;
- if `invite.isOwner`, demote any current owner first, then set `isOwner: true`
  on the accepting member;
- audit `invite_accepted`.

After commit: `platform.invalidate(userId)`, `authUsers.invalidateById(userId)`,
and return the workspace summary plus `activeOrgId` so the client can switch
immediately.

No email is sent on accept in v1. The owner sees the member appear on the
members screen; an "X joined your workspace" notice can be added later without a
schema change.

### 4.5 Members

`GET /platform/organisations/:id/members` — admin or owner (today admin-only).

`PATCH /platform/organisations/:id/members/:userId` `{ role }`

- Admin or owner.
- Role limited to the three org roles.
- The owner may change anyone except the current owner; the owner's own role is
  changed only by transferring ownership.
- Audits `member_role_changed`.

`DELETE /platform/organisations/:id/members/:userId`

- Admin or owner.
- Refuses to remove the only owner (`409 LAST_OWNER`).
- Owner removing themselves must transfer ownership first.
- A non-owner may call it on themselves to leave (`204`), which revokes access on
  the next request after cache invalidation.
- Audits `member_removed`.

`POST /platform/organisations/:id/transfer-owner` `{ userId }`

- Current owner or admin only.
- Target must be a member.
- Transaction: demote current owner, promote target, audit `owner_transferred`.

### 4.6 Context for the signed-in account

Extend `GET /platform/context`:

```json
{
  "active": { "id": "...", "name": "...", "slug": "...", "kind": "promoter", "role": "promoter", "isOwner": true },
  "organisations": [ ... ],
  "pendingInvites": [
    { "id": "...", "organisationName": "Nightshift Presents", "role": "door", "expiresAt": "..." }
  ]
}
```

`pendingInvites` is matched on the signed-in email and lets the dashboard show
an "You've been invited to …" banner. It carries no token; accepting from the
banner uses `POST /platform/invites/:id/accept` with the session email check.

---

## 5. Email

Reuse `AccountMailService` and its transport. Add one notice kind:

```ts
| {
    kind: "organisation-invite";
    organisation: string;
    inviter: string;
    role: string;
    url: string;
    expiresAt: string;
    hasAccount: boolean;
  }
```

Subject: `You're invited to join <Organisation> on SONUS`.

Body:

> <Inviter> invited you to <Organisation> as a <role>.
> Open the link to join. It expires on <date>.
> [Join <Organisation>]
> If you don't have an account yet, the link helps you create one first.
> If you weren't expecting this, you can ignore it — no account is created until
> someone accepts.

Build the URL from `APP_URL` plus the dashboard base path (`/dashboard` in
production), the same way the login page derives its callback path. Serve the
invite page with `Referrer-Policy: no-referrer` so the token is not sent to
third-party assets.

Keep the existing "service message" footer; this is transactional, not a
campaign.

Mail failure must not fail the API call. Return `emailSent: false` and the
one-time URL so the admin can pass it on. This matches how account mail already
behaves.

---

## 6. Dashboard UX

### 6.1 Where things live

| Route | Who | Purpose |
| --- | --- | --- |
| `/invite/[token]` | public | Preview, sign in / create account, accept |
| `/workspace` | any member | Workspace home: name, members, pending invites |
| `/workspace/members` | owner/admin edit; member read | Member list, role change, removal, transfer |
| `/workspaces` | platform admin | Create workspace, invite owner, open any workspace |
| `/login?next=/invite/<token>` | public | Existing sign-in, returns to the invite |

`/invite/[token]` must sit outside the `(dashboard)` route group: that layout
redirects unauthenticated visitors to login and would lose the token.

### 6.2 Admin: create a workspace

`/workspaces` — a table of every workspace (name, slug, kind, plan, members,
owner) with a `NEW WORKSPACE` button. The form asks for:

1. Workspace name (required). Slug is derived live and editable until save;
   collisions get `-2`, `-3` as today.
2. Owner email (optional). Copy: "They'll get a 7-day invite. You can also add
   them later."
3. Plan (default `basic` trial; the select lists active plans).
4. Create.

After create: a result card with the workspace name and, if an invite was made,
the invite status. If `emailSent` is false, show the one-time link with a Copy
button and a warning that mail is not configured.

Opening a workspace as an admin sets `x-org-id` for that session and shows a
persistent "Viewing as admin — <name>" strip so nobody edits the wrong tenant.

### 6.3 Owner: invite and manage

`/workspace/members`:

- Header: workspace name, slug, plan badge, owner.
- `INVITE` opens a panel: email, role select (`Promoter`, `Venue manager`,
  `Door staff`), helper text per role, and `SEND INVITE`.
- Pending invites table: email, role, invited by, expires in N days, `RESEND`,
  `REVOKE`. Resend rotates the link; the UI says so.
- Members table: name, email, role select, `Owner` badge, joined, `REMOVE`.
  The owner row has no role select or remove action; it shows `TRANSFER OWNER`.
- Transfer: choose another member, type the workspace name to confirm, then
  confirm. This is deliberately heavier than a dropdown.
- Empty states: "No one else is here yet. Invite the person who runs the door."

`/workspace` (non-owner member) shows the roster read-only and no invite button.

### 6.4 Workspace switcher

In the sidebar header, under the SONUS mark:

```
WORKSPACE
[ Nightshift Presents        ▾ ]
```

- Renders only when the account has more than one membership; a single-workspace
  user sees the name as a label, not a control.
- Selecting a workspace stores the id in `localStorage` and sends `x-org-id` on
  every API call. No new server session state is needed; the API already accepts
  the header and verifies membership.
- The api-client gains `setOrganisationProvider(() => string | null)` next to the
  token provider, and `send()` attaches `x-org-id` when set. Auth calls in
  `lib/session.ts` bypass it intentionally — they are not workspace-scoped.
- The choice is persisted per browser under
  `sonus.workspace.<userId>`; a stale id the account no longer belongs to falls
  back to the API default and is cleared.
- After accepting an invite, set the new workspace before navigating, so the
  first dashboard render is already scoped.

### 6.5 Accept page

`/invite/[token]` has five states:

1. **Loading** — skeleton, no layout shift.
2. **Valid, signed out** — organisation name, "invited by", role, masked email,
   expiry.
   - Primary: `SIGN IN TO JOIN` → `/login?next=/invite/<token>`.
   - Secondary: `CREATE AN ACCOUNT` → site `/register?next=<dashboard invite>`.
     The site register page must learn to accept and honour `next`; it does not
     today.
   - Copy: "Use the address this invite was sent to."
3. **Valid, signed in with the matching email** — `JOIN <ORG>` button; on
   success, "You're in" with `OPEN WORKSPACE`.
4. **Valid, signed in with a different email** — explains the mismatch and
   offers `SIGN OUT` and `USE A DIFFERENT ACCOUNT`, plus the masked address.
5. **Unavailable** — one message for expired, revoked, used and invalid: "This
   invite is no longer available. Ask the workspace owner for a new one."

The page never shows the invited email in full, and never reveals whether an
account exists.

### 6.6 First-run after joining

Acceptance lands on `/` with the new workspace active and the existing
`GET /platform/onboarding` checklist visible. A non-owner member sees the same
checklist only if their role is `promoter`; door staff land on `/door`.

---

## 7. Authorization summary

| Action | Platform admin | Workspace owner | Member |
| --- | --- | --- | --- |
| Create workspace | yes | no | no |
| Edit workspace name | yes | yes | no |
| Invite / resend / revoke | yes | yes | no |
| Accept own invite | yes (email must match) | yes | yes |
| Change member role | yes | yes, not owner | no |
| Remove member | yes | yes, not owner | self only (leave) |
| Transfer ownership | yes | yes | no |
| Read members | yes | yes | yes |

The guard still enforces the platform role first. A promoter who is not the
owner of their workspace cannot manage it, even though `@Auth("promoter")`
would let them reach the controller; the service check is what matters.

---

## 8. Edge cases and rules

| Case | Behaviour |
| --- | --- |
| Invite an existing member | 409 `ALREADY_MEMBER`; UI points at the member row |
| Invite while another invite is live | 409 `INVITE_PENDING`; UI offers Resend |
| Two admins invite the same email at once | Partial unique index makes one fail; return 409, not 500 |
| Invitee signs up with a different email | 403 `INVITE_EMAIL_MISMATCH`; no membership created |
| Two tabs accept at once | Conditional update means one wins; the other gets the idempotent success if same user |
| Invite accepted, then email changed in Supabase | The membership is already tied to `userId`; changing email later does not revoke it |
| Owner leaves | Must transfer first; `409 LAST_OWNER` |
| Workspace deleted | Invites cascade; audit rows cascade with the workspace |
| Account is an artist and is invited as door | Membership role is stored, but the login/nav still follows `User.role` until Phase 2 lands. Do not invite artists into workspace roles before Phase 2 |
| Mail is down | Invite row is created, `emailSent: false`, one-time URL returned |
| Token leaked | Resend rotates it; revoke kills it immediately |
| Admin views a workspace | `x-org-id` is set, and the UI shows an explicit "viewing as admin" strip |

---

## 9. Sequence

1. **Schema:** `OrganisationInvite`, `Membership.isOwner`, `OrgAuditEvent`,
   backfill, partial indexes.
2. **Service:** token generation/hash, invite state derivation, create/resend/
   revoke/preview/accept, member role/remove/transfer, `assertManager`.
3. **Routes:** the endpoints above; extend `/platform/context`.
4. **Mail:** `organisation-invite` notice and tests for rendered subject/link.
5. **Web:** `/invite/[token]`, `/workspace`, `/workspaces`, switcher, api-client
   header provider.
6. **Tests:** state-machine unit tests, two-workspace e2e including a wrong-email
   accept and a concurrent accept, owner invariant tests.
7. **Docs:** update `organisations.md` and the plan's Phase 2 status.

Ship steps 1–4 behind the API first; the dashboard can follow without a second
migration. Existing admin provisioning (`POST /users`) keeps working throughout.

---

## 10. Tests that must exist before this is called done

- Creating a workspace creates the organisation, hub, subscription and audit row
  in one transaction; a failure leaves none of them.
- Invite preview masks the email and returns the same 410 for expired, revoked,
  accepted and invented tokens.
- Accept refuses a signed-in account whose email differs, and creates no
  membership.
- Accept is single use under two concurrent requests.
- Resend invalidates the previous token and the old link returns 410.
- Revoke invalidates immediately.
- The last owner cannot be removed, demoted or replaced by an invite.
- Transfer demotes and promotes in one transaction; two owners never exist.
- A removed member's next request is scoped to nothing (or falls back to their
  personal workspace), not to the workspace they left.
- Mail failure still returns a usable one-time URL and `emailSent: false`.
