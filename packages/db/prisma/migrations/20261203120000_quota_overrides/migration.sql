-- Per-workspace allowance overrides.
--
-- A plan's entitlements describe the standard package. This table is the
-- exception: one metric with its own limit for one workspace, so a deal or a
-- support fix does not require cloning a plan. 0 blocks the feature; deleting
-- the row restores the plan's limit.
CREATE TABLE "QuotaOverride" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "metric" TEXT NOT NULL,
    "limit" INTEGER NOT NULL,
    "note" TEXT,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "QuotaOverride_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "QuotaOverride_orgId_metric_key" ON "QuotaOverride"("orgId", "metric");
CREATE INDEX "QuotaOverride_orgId_idx" ON "QuotaOverride"("orgId");

ALTER TABLE "QuotaOverride" ADD CONSTRAINT "QuotaOverride_orgId_fkey"
    FOREIGN KEY ("orgId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Prisma connects as the table owner and bypasses RLS, so the application is
-- unaffected. Matching the rest of the schema keeps the Supabase REST surface
-- default-deny if a grant is ever added.
ALTER TABLE "QuotaOverride" ENABLE ROW LEVEL SECURITY;
