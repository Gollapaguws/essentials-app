-- Move the money and distribution rows onto the workspace that owns them.
-- Bookings and promotions inherit their night's workspace; an invoice inherits
-- the night it bills (falling back to the paying venue's workspace); a stream
-- target inherits its creator's first workspace. Rows that cannot be attributed
-- stay on the platform workspace so nothing is lost or orphaned.

ALTER TABLE "ArtistBooking" ADD COLUMN "orgId" TEXT;
ALTER TABLE "Invoice" ADD COLUMN "orgId" TEXT;
ALTER TABLE "DoorInvoice" ADD COLUMN "orgId" TEXT;
ALTER TABLE "Promotion" ADD COLUMN "orgId" TEXT;
ALTER TABLE "StreamTarget" ADD COLUMN "orgId" TEXT;

UPDATE "ArtistBooking" b
SET "orgId" = COALESCE(e."orgId", 'org-sonus')
FROM "Event" e
WHERE b."eventId" = e."id";

UPDATE "Promotion" p
SET "orgId" = COALESCE(e."orgId", 'org-sonus')
FROM "Event" e
WHERE p."eventId" = e."id";

UPDATE "Invoice" i
SET "orgId" = COALESCE(
  e."orgId",
  (SELECT v."orgId" FROM "Venue" v WHERE v."id" = i."venueId"),
  'org-sonus'
)
FROM "ArtistBooking" b
JOIN "Event" e ON e."id" = b."eventId"
WHERE i."bookingId" = b."id";

UPDATE "Invoice" i
SET "orgId" = COALESCE(
  (SELECT v."orgId" FROM "Venue" v WHERE v."id" = i."venueId"),
  'org-sonus'
)
WHERE i."orgId" IS NULL;

UPDATE "DoorInvoice" d
SET "orgId" = COALESCE(
  e."orgId",
  (SELECT v."orgId" FROM "Venue" v WHERE v."id" = d."venueId"),
  'org-sonus'
)
FROM "DoorBooking" b
JOIN "Event" e ON e."id" = b."eventId"
WHERE d."bookingId" = b."id";

UPDATE "DoorInvoice" d
SET "orgId" = COALESCE(
  (SELECT v."orgId" FROM "Venue" v WHERE v."id" = d."venueId"),
  'org-sonus'
)
WHERE d."orgId" IS NULL;

UPDATE "StreamTarget" t
SET "orgId" = COALESCE(
  (
    SELECT m."orgId"
    FROM "Membership" m
    WHERE m."userId" = t."createdBy"
    ORDER BY m."createdAt" ASC
    LIMIT 1
  ),
  'org-sonus'
);

CREATE INDEX "ArtistBooking_orgId_idx" ON "ArtistBooking"("orgId");
CREATE INDEX "Invoice_orgId_idx" ON "Invoice"("orgId");
CREATE INDEX "DoorInvoice_orgId_idx" ON "DoorInvoice"("orgId");
CREATE INDEX "Promotion_orgId_idx" ON "Promotion"("orgId");
CREATE INDEX "StreamTarget_orgId_idx" ON "StreamTarget"("orgId");

ALTER TABLE "ArtistBooking"
  ADD CONSTRAINT "ArtistBooking_orgId_fkey"
  FOREIGN KEY ("orgId") REFERENCES "Organisation"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Invoice"
  ADD CONSTRAINT "Invoice_orgId_fkey"
  FOREIGN KEY ("orgId") REFERENCES "Organisation"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "DoorInvoice"
  ADD CONSTRAINT "DoorInvoice_orgId_fkey"
  FOREIGN KEY ("orgId") REFERENCES "Organisation"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Promotion"
  ADD CONSTRAINT "Promotion_orgId_fkey"
  FOREIGN KEY ("orgId") REFERENCES "Organisation"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "StreamTarget"
  ADD CONSTRAINT "StreamTarget_orgId_fkey"
  FOREIGN KEY ("orgId") REFERENCES "Organisation"("id") ON DELETE SET NULL ON UPDATE CASCADE;
