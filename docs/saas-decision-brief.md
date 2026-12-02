# Multi-tenant launch: the decisions we need

*One page for the owners. Engineering can build the separation; these six choices
decide what we sell and who can join. Companion to
[saas-multi-tenant-plan.md](saas-multi-tenant-plan.md) and
[org-onboarding-design.md](org-onboarding-design.md). 30 November 2026.*

The schema already has workspaces and an `orgId` on the main tables; closing the
remaining cross-workspace reads is the Phase 1 fix. The flow to onboard a second
company is designed and not built. Each item below has a recommendation. If
nobody decides, engineering will proceed with the recommendation in the last
column — slowly, because each one changes routes, copy or pricing defaults.

## The six decisions

| # | Decision | Recommendation | What it blocks | If we delay |
| --- | --- | --- | --- | --- |
| 1 | **How does a new company join?** Invite-only, or open signup? | **Invite-only for the first ten customers.** The admin creates the workspace and invites the owner; owners invite their staff. Open signup when billing and support exist. | Workspace creation UI, invite emails, support model, abuse controls | Engineering builds invites first either way; open signup later becomes a second project |
| 2 | **What does a customer's public presence look like?** One shared marketplace, per-company pages, or custom domains? | **Per-company pages at `/p/<company>` first.** A platform discovery page lists only companies that opt in. Custom domains are a paid later phase. | Public site routing, event feed scoping, branding fields, SEO | Public pages stay single-brand; the second customer shares our homepage |
| 3 | **Are roles per company?** Or is one account one role everywhere? | **Per company, now.** A person can promote for one company and work the door for another; the workspace they are in decides what they see. | Invites, member management, every authorisation check | Inviting a colleague as "door" either changes their whole account or fails; the collaboration promise is not real |
| 4 | **Do companies share venues?** | **Keep venues shared.** Rooms are physical; door bookings are per night, not per tenant. Make the cross-company venue list explicit in the UI. | Venue picker copy, venue permissions, event creation | No delay — but someone will eventually ask why another company's room appears in their list |
| 5 | **What does a new customer get before paying?** | **14-day trial on the free plan, then the free plan continues.** Never lock data at expiry; prompt an upgrade. | Subscription defaults at workspace creation, upgrade prompts, billing copy | Workspaces are created with no plan and unlimited use — the current failure |
| 6 | **How does a customer leave, and for how long do we keep their data?** | **Export on request, then a 30-day soft delete before hard delete.** Document retention and revoke access immediately. | Offboarding, POPIA review, security questionnaires, delete tooling | We can onboard companies but not remove one cleanly; that is a sales blocker |

## Already on the table from the pricing work

These were raised in [sonus-decisions.md](sonus-decisions.md) and are still
unanswered. They do not block tenant isolation, but they block the first invoice.

| # | Decision | Recommendation | Blocks |
| --- | --- | --- | --- |
| 7 | **Are the published prices VAT-inclusive?** | Gross prices; show the VAT split once registered | Checkout, receipts, plan data |
| 8 | **What do existing accounts pay, and when?** | A dated 12-month comp, then standard pricing with 60 days' notice | Migration, launch comms |
| 9 | **Does email come back in-platform?** | Not in year one; keep owned-list mail on the existing separate deploy | The R99 module and the "all four modules" bundle cannot be sold until this is settled |

## The two that matter this month

1. **Signup model (#1).** It decides whether the next step is an invite flow or an
   account-and-billing funnel. They are different builds.
2. **Public presence (#2).** It decides whether the second customer gets their own
   page or shares ours. Retrofitting routing after launch is the expensive version.

If a third gets decided, make it **trial and plan defaults (#5)** — it is one
number, and it removes the current "new workspace is unmetered" hole.

## What engineering will assume until told otherwise

- Invite-only onboarding; the admin creates the company and invites the owner.
- `/p/<slug>` public pages; no custom domains in the first release.
- Per-workspace roles ship with invites, not after billing.
- Shared venue directory, labelled as cross-company.
- New workspaces start on a 14-day trial of the free plan, then stay on the free
  plan until upgraded.
- 30-day soft delete and a full export before deletion.

Each assumption is reversible before build and expensive after. A one-line answer
on #1 and #2 is enough to start.
