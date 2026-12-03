# ADR-001: Workspace isolation lives in one module, with RLS as defence in depth

## Status

Accepted — 2026-12-03. Records a decision already implemented. No prior ADR
exists in this repo; this is the first.

## Date

2026-12-03

## Context

SONUS can host more than one promoter company. Each customer promoter has an
`Organisation` workspace; people act inside a workspace through `Membership`
rows. Customer-owned rows (`Event`, `Venue`, `SocialPost`, and the finance and
distribution rows `ArtistBooking`, `Invoice`, `DoorInvoice`, `Promotion`,
`StreamTarget`) carry an `orgId`.

The first tenancy pass added `orgId` but left filtering to individual services.
That produced the failure this decision exists to prevent: a service composing
`OR: [{ orgId }, { promoterId: user.sub }]` lets a person who belongs to two
companies read company A's rows while acting in company B. The union looks
correct in review and is wrong in production.

Constraints:

- Prisma connects as the table owner, and a table owner bypasses RLS, so RLS
  cannot be the primary enforcement without breaking the application.
- Supabase's PostgREST is reachable through nginx at `/supabase/` and exposes
  `public` to the `anon` and `authenticated` roles. Today neither holds a table
  grant, but that is one `GRANT` away from exposing every customer row.
- Existing rows predate workspaces and have `orgId = null`. Deleting them or
  guessing an owner would lose customer data.
- Venues are physical rooms shared between companies; door staff work nights
  across tenants.
- Per-company roles are required: one person may promote for one company and
  work the door for another (see `docs/saas-decision-brief.md`, decision 3).

## Decision

1. **One module decides isolation.** `apps/api/src/common/org-scope.ts` owns
   every workspace filter (`eventScope`, `venueScope`, `bookingScope`,
   `invoiceScope`, `doorInvoiceScope`, `socialPostScope`) and every
   manage predicate (`canManageEvent`, `canManageVenue`,
   `canManageInvoice`, `canManageSocialPost`). Services call these helpers; they
   do not compose their own `orgId` filters.

2. **The workspace is resolved once per request, and resolution fails closed.**
   `SupabaseAuthGuard` resolves `user.orgId` from an `x-org-id` header (only for
   a member, admins may inspect any workspace) or the account's first
   membership, creating a personal `promoter-<userId>` workspace lazily when a
   promoter has none. If resolution errors or a workspace-requiring role has
   none, the request is refused with `WORKSPACE_REQUIRED` /
   `WORKSPACE_UNAVAILABLE`. It never continues with a null `orgId`.

3. **A row with a workspace belongs to that workspace.** Personal ownership
   grants nothing while acting in a different workspace. A row with
   `orgId = null` stays reachable only by the person who created it
   (`promoterId` / `managerId` / `createdBy`), never by another member and
   never across workspaces.

4. **Admin is the only global reader, and it is explicit.**
   `isPlatformAdmin()` is checked first in every helper. It is never implied by
   membership, and `admin` is not a super-membership.

5. **Door staff are scoped by shift, not by workspace.** `doorEventScope` limits
   them to nights they hold a non-cancelled `DoorBooking` on, for the guest list
   and scan endpoints only.

6. **Venues are shared, with a deliberate exception.** `canManageVenue` lets a
   `venue_manager` keep their room even when it is billed to a customer
   workspace, because the manager runs the room rather than a company.

7. **Refusals are 404-shaped.** `assertCanManageEvent` throws "Not your event"
   rather than confirming that another workspace's row exists.

8. **RLS is enabled as default-deny defence in depth, not as the control.**
   `20261202130000_enable_rls` turns on RLS for every `public` table that lacks
   it, with no policies and no `FORCE`. Prisma (owner) is unaffected; any future
   `GRANT` to `anon`/`authenticated` reads nothing until an explicit policy is
   added.

## Alternatives considered

### Per-service filters (the status quo before this decision)

- Pros: no shared abstraction, each query is visible where it runs.
- Cons: every new query re-implements tenancy; the natural shape is a union of
  workspace and personal ownership, which is exactly the cross-tenant leak.
- Rejected: the failure mode is silent and security-relevant, and review cannot
  reliably catch it.

### RLS as the primary mechanism (no `orgId` filters in Prisma)

- Pros: enforced at the database, impossible to forget in a service.
- Cons: Prisma connects as table owner, so policies would need `FORCE` and then
  apply to the application too; every request would need `SET LOCAL` role/
  session variables inside a transaction; `anon`/`authenticated` are only
  reachable via PostgREST.
- Rejected: large blast radius on every query, and it would still need the
  workspace resolved per request.

### Schema (or database) per tenant

- Pros: strongest physical separation.
- Cons: a migration per tenant, no cross-tenant venue directory, Prisma client
  and connection management per tenant, and admin cross-tenant reads become a
  special case.
- Rejected: operationally too heavy for the current customer count; the shared
  venue directory is a product requirement.

### Union of workspace rows and personal rows

- Pros: "you always see what you created", intuitive.
- Cons: leaks company A's rows to a member acting in company B; breaks the
  per-workspace roles decision.
- Rejected.

### Hard-assigning legacy `orgId = null` rows to a best-guess workspace

- Pros: removes the legacy branch entirely.
- Cons: rows can be attributed to the wrong company, which is unauditable and
  effectively a data-integrity change dressed as a migration.
- Rejected: backfill only where ownership is unambiguous
  (`20261125120000_organisations`, `20261201120000_org_scope_finance`); the rest
  keep the creator-only path.

## Consequences

- A new customer-owned model must: (a) gain an `orgId` column stamped on create,
  (b) gain a scope helper in `org-scope.ts`, and (c) be added to the RLS
  migration pattern. Adding a model without (b) is the bug this ADR exists to
  prevent.
- The `orgId = null` branch is permanent for historical rows and must be covered
  by tests; it cannot be deleted without an explicit, auditable backfill.
- Services that need cross-tenant reads must call `isPlatformAdmin`, and the
  call stays visible at the call site.
- RLS being default-deny means a future Supabase `GRANT` will produce empty
  results rather than a data leak, which makes a misconfiguration loud instead of
  silent.
- Workspace resolution is a request-level dependency: anything that runs outside
  a request (queues, schedulers, scripts) must carry an explicit `orgId` and
  must not assume `user.orgId` exists.
- The venue manager exception in `canManageVenue` is intentional; changing it
  changes who can approve a night.

## References

- `apps/api/src/common/org-scope.ts` — the decision, in code.
- `docs/organisations.md` — models, workspace resolution, admin API.
- `docs/saas-multi-tenant-plan.md`, `docs/saas-decision-brief.md`,
  `docs/org-onboarding-design.md` — the product decisions this supports.
- Migrations: `20261125120000_organisations`,
  `20261125180000_commercial_skeleton`,
  `20261201120000_org_scope_finance`, `20261202130000_enable_rls`.
