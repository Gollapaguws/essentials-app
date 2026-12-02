-- Reconcile the drift left by `prisma db push` so `prisma migrate diff` can be a
-- deploy gate (a non-empty diff now means a real, uncommitted schema change).
--
-- 1. Five columns were created as `timestamptz` while schema.prisma maps them to
--    DATETIME, i.e. `timestamp(3)`. `AT TIME ZONE 'UTC'` converts without moving
--    the instant (the server runs with TimeZone=UTC), so stored values are
--    unchanged for the application.
-- 2. SiteContent.updatedAt and SocialPost.updatedAt carried a database default
--    that schema.prisma does not declare (`@updatedAt` fills them in Prisma).
-- 3. SocialPost.results defaulted to jsonb_build_object(); schema declares '{}'.
-- 4. "Invite" existed only in the database (db push), so it is created here for a
--    fresh deploy and declared in schema.prisma.

ALTER TABLE "ArtistBooking"
  ALTER COLUMN "appliedAt" TYPE TIMESTAMP(3) USING ("appliedAt" AT TIME ZONE 'UTC');

ALTER TABLE "Notification"
  ALTER COLUMN "createdAt" TYPE TIMESTAMP(3) USING ("createdAt" AT TIME ZONE 'UTC');

ALTER TABLE "SiteContent"
  ALTER COLUMN "updatedAt" DROP DEFAULT,
  ALTER COLUMN "updatedAt" TYPE TIMESTAMP(3) USING ("updatedAt" AT TIME ZONE 'UTC');

ALTER TABLE "SocialPost"
  ALTER COLUMN "scheduledAt" TYPE TIMESTAMP(3) USING ("scheduledAt" AT TIME ZONE 'UTC'),
  ALTER COLUMN "results" SET DEFAULT '{}',
  ALTER COLUMN "createdAt" TYPE TIMESTAMP(3) USING ("createdAt" AT TIME ZONE 'UTC'),
  ALTER COLUMN "updatedAt" DROP DEFAULT,
  ALTER COLUMN "updatedAt" TYPE TIMESTAMP(3) USING ("updatedAt" AT TIME ZONE 'UTC');

ALTER TABLE "StreamTarget"
  ALTER COLUMN "createdAt" TYPE TIMESTAMP(3) USING ("createdAt" AT TIME ZONE 'UTC');

CREATE TABLE IF NOT EXISTS "Invite" (
  "id" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "role" TEXT NOT NULL,
  "maxUses" INTEGER NOT NULL DEFAULT 1,
  "uses" INTEGER NOT NULL DEFAULT 0,
  "revoked" BOOLEAN NOT NULL DEFAULT false,
  "expiresAt" TIMESTAMP(3),
  "createdBy" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Invite_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "Invite_code_key" ON "Invite"("code");

-- A database where "Invite" already exists keeps its timestamptz columns; bring
-- them in line too so the same schema applies everywhere.
ALTER TABLE "Invite"
  ALTER COLUMN "expiresAt" TYPE TIMESTAMP(3) USING ("expiresAt" AT TIME ZONE 'UTC'),
  ALTER COLUMN "createdAt" TYPE TIMESTAMP(3) USING ("createdAt" AT TIME ZONE 'UTC');
