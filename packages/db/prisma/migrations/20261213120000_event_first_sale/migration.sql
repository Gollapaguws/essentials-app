-- When a night recorded its first ticket sale.
--
-- `TicketTier.soldQty` is a counter the promoter edits by hand, so it cannot say
-- when the sale happened. Phase 3 measures time-to-first-sale per workspace, so
-- the night carries the stamp instead. Nullable: every existing row keeps null
-- until its next write finds a tier above zero.
ALTER TABLE "Event" ADD COLUMN "firstSaleAt" TIMESTAMP(3);
