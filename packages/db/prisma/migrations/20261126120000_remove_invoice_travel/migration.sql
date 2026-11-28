-- Invoices no longer bill travel. Remove the travel lines already added to past
-- invoices and take their amount off each invoice total. The travel calculation
-- itself stays, so estimates on un-invoiced gigs are unaffected.
UPDATE "Invoice" AS i
SET total = GREATEST(0, i.total - t.amount)
FROM (
  SELECT "invoiceId", SUM(amount) AS amount
  FROM "InvoiceItem"
  WHERE label LIKE 'Travel:%'
  GROUP BY "invoiceId"
) AS t
WHERE t."invoiceId" = i.id;

DELETE FROM "InvoiceItem" WHERE label LIKE 'Travel:%';

UPDATE "DoorInvoice" AS i
SET total = GREATEST(0, i.total - t.amount)
FROM (
  SELECT "invoiceId", SUM(amount) AS amount
  FROM "DoorInvoiceItem"
  WHERE label LIKE 'Travel:%'
  GROUP BY "invoiceId"
) AS t
WHERE t."invoiceId" = i.id;

DELETE FROM "DoorInvoiceItem" WHERE label LIKE 'Travel:%';

-- The booking snapshot used to record travel as billed on the invoice. With
-- travel gone from the invoice, statements must not keep claiming it was billed.
UPDATE "ArtistBooking" SET "travelFee" = 0
WHERE id IN (SELECT "bookingId" FROM "Invoice" WHERE "bookingId" IS NOT NULL);

UPDATE "DoorBooking" SET "travelFee" = 0
WHERE id IN (SELECT "bookingId" FROM "DoorInvoice");
