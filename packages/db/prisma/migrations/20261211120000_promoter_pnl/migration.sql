-- Promoter P&L: the money side of one night.
--
-- Until now a night recorded what the DJs were paid but not what the door took
-- or what the promoter spent to fill the room, so net profit could not be
-- answered anywhere in the product. These tables add the three missing inputs:
-- ticket price bands and their sales, non-DJ costs, and the ops checklist that
-- runs alongside them. `Event.venueFixedFee` is the flat venue charge (sound,
-- security, dry hire) that sits on top of the existing door split.
CREATE TYPE "ChecklistPhase" AS ENUM ('venue_and_tech', 'lineup_and_ticketing', 'night_of_execution');

ALTER TABLE "Event" ADD COLUMN "venueFixedFee" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "TicketTier" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "price" INTEGER NOT NULL DEFAULT 0,
    "allocatedQty" INTEGER NOT NULL DEFAULT 0,
    "soldQty" INTEGER NOT NULL DEFAULT 0,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "TicketTier_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ExpenseItem" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "amount" INTEGER NOT NULL DEFAULT 0,
    "paid" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExpenseItem_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ChecklistItem" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "phase" "ChecklistPhase" NOT NULL,
    "task" TEXT NOT NULL,
    "completed" BOOLEAN NOT NULL DEFAULT false,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChecklistItem_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "TicketTier_eventId_sortOrder_idx" ON "TicketTier"("eventId", "sortOrder");
CREATE INDEX "ExpenseItem_eventId_idx" ON "ExpenseItem"("eventId");
CREATE INDEX "ChecklistItem_eventId_phase_sortOrder_idx" ON "ChecklistItem"("eventId", "phase", "sortOrder");

ALTER TABLE "TicketTier" ADD CONSTRAINT "TicketTier_eventId_fkey"
    FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ExpenseItem" ADD CONSTRAINT "ExpenseItem_eventId_fkey"
    FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ChecklistItem" ADD CONSTRAINT "ChecklistItem_eventId_fkey"
    FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Prisma connects as the table owner and bypasses RLS, so the application is
-- unaffected. Matching the rest of the schema keeps the Supabase REST surface
-- default-deny if a grant is ever added.
ALTER TABLE "TicketTier" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ExpenseItem" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ChecklistItem" ENABLE ROW LEVEL SECURITY;
