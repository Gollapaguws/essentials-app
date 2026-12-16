import { ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { prisma, type ChecklistPhase, type Prisma } from "@essentials/db";
import type { JwtUser } from "../common/roles.guard";
import { assertCanManageEvent, eventScope } from "../common/org-scope";
import { calculatePnl, type PnlSummary } from "./pnl";

export interface PnlTermsInput {
  promoterSplitPct?: number;
  venueFixedFee?: number;
  capacity?: number;
}

export interface PnlTierInput {
  name: string;
  price: number;
  allocatedQty: number;
  soldQty?: number;
}

export interface PnlExpenseInput {
  category: string;
  label: string;
  amount: number;
  paid?: boolean;
}

export interface PnlChecklistInput {
  phase: ChecklistPhase;
  task: string;
}

/** Only a promoter (or an admin) sees the P&L: it is their commercial result. */
function assertPnlAccess(user: JwtUser) {
  if (user.role !== "promoter" && user.role !== "admin") {
    throw new ForbiddenException("Promoters only");
  }
}

const clean = (value: string, max: number) => value.trim().slice(0, max);

const nonNegative = (value: number) => Math.max(0, Math.round(Number(value) || 0));

/**
 * Stamp the night's first recorded sale, once.
 *
 * `firstSaleAt: null` in the filter is what makes "exactly once" true: a second
 * writer racing the first matches no row, so the earlier timestamp stands. The
 * caller passes the transaction it writes the tier in, so the stamp and the sale
 * land together or not at all.
 */
async function stampFirstSale(tx: Prisma.TransactionClient, eventId: string) {
  const sold = await tx.ticketTier.count({ where: { eventId, soldQty: { gt: 0 } } });
  if (sold === 0) return;

  await tx.event.updateMany({
    where: { id: eventId, firstSaleAt: null },
    data: { firstSaleAt: new Date() },
  });
}

@Injectable()
export class PnlService {
  /**
   * Every night the caller can price, with the figures the picker needs.
   * `eventScope` keeps a person acting in one workspace out of another's nights.
   */
  async overview(user: JwtUser) {
    assertPnlAccess(user);
    const events = await prisma.event.findMany({
      where: eventScope(user),
      select: {
        id: true,
        title: true,
        date: true,
        status: true,
        capacity: true,
        venueFixedFee: true,
        revenueSplitPromoterPct: true,
        venue: { select: { name: true } },
        ticketTiers: { select: { price: true, allocatedQty: true, soldQty: true } },
        expenses: { select: { amount: true } },
        artistBookings: {
          where: { status: { in: ["confirmed", "completed"] } },
          select: { performanceFee: true },
        },
        doorBookings: {
          where: { status: { in: ["confirmed", "completed"] } },
          select: { fee: true },
        },
      },
      orderBy: { date: "desc" },
    });

    return events.map((event) => ({
      id: event.id,
      title: event.title,
      date: event.date,
      status: event.status,
      capacity: event.capacity,
      venue: event.venue,
      summary: this.summarise(event),
    }));
  }

  /** One night: the inputs to edit, the derived money, and the lineup it pays for. */
  async detail(user: JwtUser, eventId: string) {
    assertPnlAccess(user);
    const event = await prisma.event.findUnique({
      where: { id: eventId },
      include: {
        venue: { select: { id: true, name: true, managerId: true } },
        ticketTiers: { orderBy: [{ sortOrder: "asc" }, { name: "asc" }] },
        expenses: { orderBy: { createdAt: "asc" } },
        checklist: { orderBy: [{ phase: "asc" }, { sortOrder: "asc" }] },
        guestLists: { select: { headcount: true, status: true } },
        artistBookings: {
          where: { status: { in: ["confirmed", "completed"] } },
          select: { performanceFee: true },
        },
        doorBookings: {
          where: { status: { in: ["confirmed", "completed"] } },
          select: { fee: true },
        },
        slots: {
          orderBy: { startsAt: "asc" },
          select: {
            id: true,
            label: true,
            role: true,
            startsAt: true,
            endsAt: true,
            fee: true,
            bookings: {
              where: { status: { not: "cancelled" } },
              select: {
                status: true,
                performanceFee: true,
                artist: { select: { stageName: true } },
              },
            },
          },
        },
      },
    });
    if (!event) throw new NotFoundException("Event not found");
    assertCanManageEvent(user, event);

    // Waitlisted guests are not in the room: they do not count as comps.
    const comps = event.guestLists
      .filter((guest) => guest.status !== "waitlisted")
      .reduce((total, guest) => total + guest.headcount, 0);

    const summary = this.summarise({ ...event, comps });

    return {
      event: {
        id: event.id,
        title: event.title,
        date: event.date,
        status: event.status,
        capacity: event.capacity,
        venue: event.venue,
        promoterSplitPct: event.revenueSplitPromoterPct,
        venueFixedFee: event.venueFixedFee,
        firstSaleAt: event.firstSaleAt,
      },
      tiers: event.ticketTiers,
      expenses: event.expenses,
      checklist: event.checklist,
      // The night's bookable slots as a set list: who holds each one, and what
      // it pays. An empty slot is still shown so the promoter sees the gap.
      lineup: event.slots.map((slot) => {
        const booking = slot.bookings[0] ?? null;
        return {
          id: slot.id,
          label: slot.label,
          role: slot.role,
          startsAt: slot.startsAt,
          endsAt: slot.endsAt,
          fee: booking?.performanceFee ?? slot.fee,
          artist: booking?.artist.stageName ?? null,
          status: booking?.status ?? "open",
          confirmed: booking?.status === "confirmed" || booking?.status === "completed",
        };
      }),
      summary,
    };
  }

  async updateTerms(user: JwtUser, eventId: string, input: PnlTermsInput) {
    assertPnlAccess(user);
    await this.assertOwns(user, eventId);

    const data: { revenueSplitPromoterPct?: number; venueFixedFee?: number; capacity?: number } = {};
    if (input.promoterSplitPct !== undefined) {
      data.revenueSplitPromoterPct = Math.min(100, nonNegative(input.promoterSplitPct));
    }
    if (input.venueFixedFee !== undefined) data.venueFixedFee = nonNegative(input.venueFixedFee);
    if (input.capacity !== undefined) data.capacity = Math.max(1, Math.round(input.capacity));

    if (Object.keys(data).length) {
      await prisma.event.update({ where: { id: eventId }, data });
    }
    return this.detail(user, eventId);
  }

  async addTier(user: JwtUser, eventId: string, input: PnlTierInput) {
    assertPnlAccess(user);
    await this.assertOwns(user, eventId);

    const last = await prisma.ticketTier.findFirst({
      where: { eventId },
      orderBy: { sortOrder: "desc" },
      select: { sortOrder: true },
    });
    const soldQty = nonNegative(input.soldQty ?? 0);

    await prisma.$transaction(async (tx) => {
      await tx.ticketTier.create({
        data: {
          eventId,
          name: clean(input.name, 40) || "Ticket",
          price: nonNegative(input.price),
          allocatedQty: nonNegative(input.allocatedQty),
          soldQty,
          sortOrder: (last?.sortOrder ?? -1) + 1,
        },
      });
      // A tier can be added already sold — door takings entered after the night.
      if (soldQty > 0) await stampFirstSale(tx, eventId);
    });
    return this.detail(user, eventId);
  }

  async updateTier(
    user: JwtUser,
    eventId: string,
    tierId: string,
    input: Partial<PnlTierInput>,
  ) {
    assertPnlAccess(user);
    await this.assertOwns(user, eventId);

    const data: { name?: string; price?: number; allocatedQty?: number; soldQty?: number } = {};
    if (input.name !== undefined) data.name = clean(input.name, 40) || "Ticket";
    if (input.price !== undefined) data.price = nonNegative(input.price);
    if (input.allocatedQty !== undefined) data.allocatedQty = nonNegative(input.allocatedQty);
    if (input.soldQty !== undefined) data.soldQty = nonNegative(input.soldQty);

    await prisma.$transaction(async (tx) => {
      const updated = await tx.ticketTier.updateMany({ where: { id: tierId, eventId }, data });
      if (!updated.count) throw new NotFoundException("Ticket tier not found");
      // Any tier above zero counts, not just this one: the stamp belongs to the
      // night, and a second tier selling later must not move it.
      if (data.soldQty !== undefined) await stampFirstSale(tx, eventId);
    });
    return this.detail(user, eventId);
  }

  async removeTier(user: JwtUser, eventId: string, tierId: string) {
    assertPnlAccess(user);
    await this.assertOwns(user, eventId);

    const removed = await prisma.ticketTier.deleteMany({ where: { id: tierId, eventId } });
    if (!removed.count) throw new NotFoundException("Ticket tier not found");
    return this.detail(user, eventId);
  }

  async addExpense(user: JwtUser, eventId: string, input: PnlExpenseInput) {
    assertPnlAccess(user);
    await this.assertOwns(user, eventId);

    await prisma.expenseItem.create({
      data: {
        eventId,
        category: clean(input.category, 40) || "Other",
        label: clean(input.label, 120) || "Expense",
        amount: nonNegative(input.amount),
        paid: input.paid ?? false,
      },
    });
    return this.detail(user, eventId);
  }

  async updateExpense(
    user: JwtUser,
    eventId: string,
    expenseId: string,
    input: Partial<PnlExpenseInput>,
  ) {
    assertPnlAccess(user);
    await this.assertOwns(user, eventId);

    const data: { category?: string; label?: string; amount?: number; paid?: boolean } = {};
    if (input.category !== undefined) data.category = clean(input.category, 40) || "Other";
    if (input.label !== undefined) data.label = clean(input.label, 120) || "Expense";
    if (input.amount !== undefined) data.amount = nonNegative(input.amount);
    if (input.paid !== undefined) data.paid = input.paid;

    const updated = await prisma.expenseItem.updateMany({ where: { id: expenseId, eventId }, data });
    if (!updated.count) throw new NotFoundException("Expense not found");
    return this.detail(user, eventId);
  }

  async removeExpense(user: JwtUser, eventId: string, expenseId: string) {
    assertPnlAccess(user);
    await this.assertOwns(user, eventId);

    const removed = await prisma.expenseItem.deleteMany({ where: { id: expenseId, eventId } });
    if (!removed.count) throw new NotFoundException("Expense not found");
    return this.detail(user, eventId);
  }

  async addChecklistItem(user: JwtUser, eventId: string, input: PnlChecklistInput) {
    assertPnlAccess(user);
    await this.assertOwns(user, eventId);

    const last = await prisma.checklistItem.findFirst({
      where: { eventId, phase: input.phase },
      orderBy: { sortOrder: "desc" },
      select: { sortOrder: true },
    });
    await prisma.checklistItem.create({
      data: {
        eventId,
        phase: input.phase,
        task: clean(input.task, 200) || "New task",
        sortOrder: (last?.sortOrder ?? -1) + 1,
      },
    });
    return this.detail(user, eventId);
  }

  async updateChecklistItem(
    user: JwtUser,
    eventId: string,
    itemId: string,
    input: { task?: string; completed?: boolean },
  ) {
    assertPnlAccess(user);
    await this.assertOwns(user, eventId);

    const data: { task?: string; completed?: boolean } = {};
    if (input.task !== undefined) data.task = clean(input.task, 200) || "New task";
    if (input.completed !== undefined) data.completed = input.completed;

    const updated = await prisma.checklistItem.updateMany({ where: { id: itemId, eventId }, data });
    if (!updated.count) throw new NotFoundException("Checklist item not found");
    return this.detail(user, eventId);
  }

  async removeChecklistItem(user: JwtUser, eventId: string, itemId: string) {
    assertPnlAccess(user);
    await this.assertOwns(user, eventId);

    const removed = await prisma.checklistItem.deleteMany({ where: { id: itemId, eventId } });
    if (!removed.count) throw new NotFoundException("Checklist item not found");
    return this.detail(user, eventId);
  }

  /** The night must belong to the caller; a missing night is a 404, not a 403. */
  private async assertOwns(user: JwtUser, eventId: string) {
    const event = await prisma.event.findUnique({
      where: { id: eventId },
      select: {
        promoterId: true,
        orgId: true,
        venue: { select: { managerId: true } },
      },
    });
    if (!event) throw new NotFoundException("Event not found");
    assertCanManageEvent(user, event);
  }

  /** The shared arithmetic: one place for every screen and every mutation. */
  private summarise(event: {
    capacity: number;
    revenueSplitPromoterPct: number;
    venueFixedFee: number;
    ticketTiers: { price: number; allocatedQty: number; soldQty: number }[];
    expenses: { amount: number }[];
    artistBookings: { performanceFee: number }[];
    doorBookings: { fee: number }[];
    comps?: number;
  }): PnlSummary {
    return calculatePnl({
      capacity: event.capacity,
      promoterSplitPct: event.revenueSplitPromoterPct,
      venueFixedFee: event.venueFixedFee,
      tiers: event.ticketTiers,
      artistFees: event.artistBookings.reduce((total, booking) => total + booking.performanceFee, 0),
      doorFees: event.doorBookings.reduce((total, booking) => total + booking.fee, 0),
      expenses: event.expenses,
      comps: event.comps ?? 0,
    });
  }
}
