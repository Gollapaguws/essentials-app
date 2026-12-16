# Activation scorecard (Phase 3)

Read-only. Answers the Phase 3 question — do new workspaces reach a recorded
ticket sale, and how long does it take — from the columns the product already
writes. No percentage target is set until this query has a baseline.

Run against production with a read-only role:

```sql
-- Workspace activation: created per week, share with a sale, median days to sale.
WITH workspace AS (
  SELECT
    o.id,
    o."createdAt",
    MIN(e."firstSaleAt") AS "firstSaleAt"
  FROM "Organisation" o
  LEFT JOIN "Event" e ON e."orgId" = o.id
  WHERE o.kind <> 'platform'
  GROUP BY o.id, o."createdAt"
)
SELECT
  date_trunc('week', "createdAt")                                        AS week,
  COUNT(*)                                                               AS workspaces,
  COUNT("firstSaleAt")                                                   AS with_first_sale,
  ROUND(100.0 * COUNT("firstSaleAt") / COUNT(*), 1)                      AS activation_pct,
  ROUND(
    PERCENTILE_CONT(0.5) WITHIN GROUP (
      ORDER BY EXTRACT(EPOCH FROM ("firstSaleAt" - "createdAt")) / 86400
    )::numeric,
    1
  )                                                                      AS median_days_to_sale
FROM workspace
GROUP BY 1
ORDER BY 1 DESC;
```

The north-star metric is the share of workspaces that record a first sale within
14 days of creation:

```sql
SELECT
  COUNT(*) FILTER (
    WHERE "firstSaleAt" IS NOT NULL
      AND "firstSaleAt" <= "createdAt" + INTERVAL '14 days'
  ) AS sold_within_14_days,
  COUNT(*) AS workspaces_older_than_14_days
FROM "Organisation" o
LEFT JOIN LATERAL (
  SELECT MIN(e."firstSaleAt") AS "firstSaleAt" FROM "Event" e WHERE e."orgId" = o.id
) s ON TRUE
WHERE o.kind <> 'platform'
  AND o."createdAt" <= now() - INTERVAL '14 days';
```

## What counts as a sale

`Event."firstSaleAt"`, stamped by `PnlService` in the same transaction that takes
a tier's `soldQty` above zero. Sales are entered by hand, so the stamp is the
first time the promoter recorded takings — not when a ticket was bought. It is
set once and never rewritten, so re-editing a night does not move the date.

The dashboard checklist's `sale` step reads the same column, so a workspace that
ticks the step is counted here.

Rows that predate the column stay null until their next tier edit. Treat the
first weeks after the migration as a lower bound.
