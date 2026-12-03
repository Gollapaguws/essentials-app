import type { Prisma } from "@essentials/db";

/**
 * Remove one event and every row that depends on it.
 *
 * Shared by the event delete route and workspace deletion: an event's children
 * are `RESTRICT`ed rather than cascaded, so the order below (chat, promos,
 * bookings, door invoices, guest lists, matches, door log) is the only thing
 * standing between a delete and a foreign-key error. Keeping it in one place
 * stops the two callers from drifting apart.
 */
export async function deleteEventCascade(tx: Prisma.TransactionClient, eventId: string) {
  const chat = await tx.eventGroupChat.findUnique({
    where: { eventId },
    select: { id: true },
  });
  if (chat) {
    await tx.groupMessage.deleteMany({ where: { chatId: chat.id } });
    await tx.eventGroupChat.delete({ where: { id: chat.id } });
  }

  const promotions = await tx.promotion.findMany({ where: { eventId }, select: { id: true } });
  await tx.promotionRedemption.deleteMany({
    where: { promotionId: { in: promotions.map((p) => p.id) } },
  });
  await tx.promotion.deleteMany({ where: { eventId } });

  const bookings = await tx.artistBooking.findMany({ where: { eventId }, select: { id: true } });
  await tx.bookingRouteLeg.deleteMany({
    where: { bookingId: { in: bookings.map((b) => b.id) } },
  });
  await tx.artistBooking.deleteMany({ where: { eventId } });

  // Door invoices point at door bookings, so they have to go first.
  const doorInvoices = await tx.doorInvoice.findMany({
    where: { booking: { eventId } },
    select: { id: true },
  });
  await tx.doorInvoiceItem.deleteMany({
    where: { invoiceId: { in: doorInvoices.map((i) => i.id) } },
  });
  await tx.doorInvoice.deleteMany({ where: { booking: { eventId } } });
  await tx.doorBooking.deleteMany({ where: { eventId } });

  await tx.guestList.deleteMany({ where: { eventId } });
  await tx.match.deleteMany({ where: { eventId } });
  await tx.doorLog.deleteMany({ where: { eventId } });

  await tx.event.delete({ where: { id: eventId } });
}
