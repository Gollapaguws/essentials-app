# Allowances and overrides

A plan's `entitlements` map a metric to a limit per billing period, e.g.
`{ "social.publishes": 60 }`. A metric the plan does not mention is not metered
and is always allowed. `EntitlementsService` is the only reader the gates use, so
a screen and an enforcement point cannot disagree if both read it.

## Per-workspace overrides

`QuotaOverride` is one row per `(orgId, metric)` and replaces the plan's limit for
that workspace in every period. It exists so a launch deal, a support fix or a
temporary pause does not require cloning a plan:

- `limit` above the plan's raises the allowance,
- `limit` of `0` blocks the feature outright (the gate answers **402** with
  `code: "payment_required"`),
- a metric the plan ignores becomes metered once an override sets a limit,
- deleting the row restores exactly the plan's limit, because the plan was never
  edited.

Overrides are not scoped to a period: they apply until an administrator clears
them. There is no metering of *usage* here — `UsageCounter` remains the only
usage row, written by `BillingService.record` after a feature succeeds.

## API

Admin only (`@Auth("admin")`), so both require an aal2 session.

| Route | Use |
| --- | --- |
| `GET /billing/overview` | Every workspace's plan, period, usage and overrides. |
| `POST /billing/overrides` | `{ orgId, metric, limit, note? }` — create or replace one override. |
| `DELETE /billing/overrides/:orgId/:metric` | Clear it; the plan's limit applies again. |

`metric` must be namespaced (`social.publishes`), `limit` a whole number `>= 0`.
A typo is refused rather than stored, because an override on a metric nobody
reads is a silent no-op.

The dashboard's **Plan & usage** screen lists every override and lets an
administrator set or clear one. `BillingService.summaryFor` and `overview` report
the effective limit and an `overridden` flag on each usage row, so the screen
shows what the gate will enforce on the next request.

## What this is not

- Not a plan change: the subscription still points at the same plan, and the
  price does not move.
- Not checkout: nothing here charges anyone. Phase 2 adds providers and
  webhooks; the override table does not depend on them.
