import { Injectable, ForbiddenException, NotFoundException, ConflictException } from "@nestjs/common";
import { prisma, type Event, type TicketTier, type ExpenseItem, type ChecklistItem } from "@essentials/db";
import type { JwtUser } from "../common/roles.guard";
import type { Response } from "express";
import { DEFAULT_SLOT_COUNT } from "./slots";
import { deleteEventCascade } from "./event-cascade";
import { canManageEvent, eventScope } from "../common/org-scope";

/**
 * A night plus the plan rows a copy inherits. Ticket bands keep their prices and
 * allocation but start unsold, and costs/checklist tasks start unpaid and open,
 * because a new night has not sold, spent or ticked anything off yet.
 */
type CopySource = Event & {
  ticketTiers: Pick<TicketTier, "name" | "price" | "allocatedQty" | "sortOrder">[];
  expenses: Pick<ExpenseItem, "category" | "label" | "amount">[];
  checklist: Pick<ChecklistItem, "phase" | "task" | "sortOrder">[];
};
/** Phase 4.5 promoter QoL: event cloning, guest-list export, capacity pacing. */
@Injectable()
export class EventToolsService {
  /** Clone an event (+7 days, draft status) for the owning promoter. */
  async clone(user: JwtUser, eventId: string) {
    const event = await this.loadCopySource(eventId);
    if (!event) throw new NotFoundException("Event not found");
    if (!this.canEdit(event, user)) throw new ForbiddenException();
    return this.createCopy(event, new Date(event.date.getTime() + 7 * 86_400_000));
  }

  /**
   * A weekly run from one night: N extra drafts at seven-day intervals, each
   * carrying the same venue, fee and budget.
   */
  async repeat(user: JwtUser, eventId: string, weeks: number) {
    const event = await this.loadCopySource(eventId);
    if (!event) throw new NotFoundException("Event not found");
    if (!this.canEdit(event, user)) throw new ForbiddenException();
    if (!Number.isInteger(weeks) || weeks < 1 || weeks > 12) {
      throw new ConflictException("Repeat between 1 and 12 weeks");
    }

    const created = [];
    for (let week = 1; week <= weeks; week++) {
      created.push(await this.createCopy(event, new Date(event.date.getTime() + week * 7 * 86_400_000)));
    }
    return { created: created.length, events: created };
  }

  /** The night and its plan rows, read once so a weekly run does not re-query per copy. */
  private loadCopySource(eventId: string) {
    return prisma.event.findUnique({
      where: { id: eventId },
      include: {
        ticketTiers: { orderBy: { sortOrder: "asc" } },
        expenses: { orderBy: { createdAt: "asc" } },
        checklist: { orderBy: [{ phase: "asc" }, { sortOrder: "asc" }] },
      },
    }) as Promise<CopySource | null>;
  }

  private async createCopy(event: CopySource, date: Date) {
    // The fee and budget are the expensive part of planning a night, so a clone
    // carries them. Times are not planned on the event: every copy opens with
    // the default number of empty slots, filled at confirmation.
    const cloned = await prisma.event.create({
      data: {
        venueId: event.venueId,
        promoterId: event.promoterId,
        orgId: event.orgId,
        // Titles are capped at 50 characters; keep the suffix even when the original fills the cap.
        title: `${event.title.slice(0, 43).trimEnd()} (copy)`,
        description: event.description,
        date,
        lineup: event.lineup ?? [],
        capacity: event.capacity,
        dressCode: event.dressCode,
        ticketUrl: event.ticketUrl,
        status: "draft",
        revenueSplitPromoterPct: event.revenueSplitPromoterPct,
        venueFixedFee: event.venueFixedFee,
        genres: event.genres,
        djFeePerHour: event.djFeePerHour,
        budget: event.budget,
        doorEnabled: event.doorEnabled,
        doorFee: event.doorFee,
        slotCount: DEFAULT_SLOT_COUNT,
        slotMinutes: null,
        slotStartMinute: null,
        // The plan travels, the progress does not.
        ...(event.ticketTiers.length
          ? {
              ticketTiers: {
                create: event.ticketTiers.map((t) => ({
                  name: t.name,
                  price: t.price,
                  allocatedQty: t.allocatedQty,
                  soldQty: 0,
                  sortOrder: t.sortOrder,
                })),
              },
            }
          : {}),
        ...(event.expenses.length
          ? {
              expenses: {
                create: event.expenses.map((e) => ({
                  category: e.category,
                  label: e.label,
                  amount: e.amount,
                  paid: false,
                })),
              },
            }
          : {}),
        ...(event.checklist.length
          ? {
              checklist: {
                create: event.checklist.map((c) => ({
                  phase: c.phase,
                  task: c.task,
                  completed: false,
                  sortOrder: c.sortOrder,
                })),
              },
            }
          : {}),
      },
    });
    if (await prisma.eventGroupChat.findUnique({ where: { eventId: cloned.id } }).then((c) => !c)) {
      await prisma.eventGroupChat.create({ data: { eventId: cloned.id } }).catch(() => null);
    }
    return cloned;
  }

  /** Cancel an event: nothing is deleted, it just leaves guest feeds and reminders. */
  async cancel(user: JwtUser, eventId: string) {
    const event = await prisma.event.findUnique({ where: { id: eventId } });
    if (!event) throw new NotFoundException("Event not found");
    if (!this.canEdit(event, user)) throw new ForbiddenException();
    if (event.status === "cancelled") throw new ConflictException("Event is already cancelled");
    return prisma.event.update({ where: { id: eventId }, data: { status: "cancelled" } });
  }

  /** Bring a cancelled event back: guest lists intact, back in the venue's approval queue. */
  async reopen(user: JwtUser, eventId: string) {
    const event = await prisma.event.findUnique({ where: { id: eventId } });
    if (!event) throw new NotFoundException("Event not found");
    if (!this.canEdit(event, user)) throw new ForbiddenException();
    if (event.status !== "cancelled") throw new ConflictException("Event is not cancelled");
    return prisma.event.update({ where: { id: eventId }, data: { status: "pending_venue_approval" } });
  }

  /** Delete an event and its dependent rows (guest lists, bookings, chat, promos). */
  async remove(user: JwtUser, eventId: string) {
    const event = await prisma.event.findUnique({
      where: { id: eventId },
      include: { groupChat: { select: { id: true } } },
    });
    if (!event) throw new NotFoundException("Event not found");
    if (!this.canEdit(event, user)) throw new ForbiddenException();

    await prisma.$transaction((tx) => deleteEventCascade(tx, eventId));
    return { ok: true, id: eventId };
  }

  /** Guest-list CSV export for door teams. */
  async exportCsv(user: JwtUser, eventId: string, res: Response) {
    const event = await prisma.event.findUnique({ where: { id: eventId } });
    if (!event) throw new NotFoundException("Event not found");
    if (!this.canEdit(event, user)) throw new ForbiddenException();

    const rows = await prisma.guestList.findMany({
      where: { eventId },
      include: { user: { select: { name: true, email: true } } },
      orderBy: { createdAt: "asc" },
    });
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const lines = [
      "name,email,headcount,status,checked_in_at",
      ...rows.map((r) =>
        [esc(r.user.name), esc(r.user.email), r.headcount, r.status, r.checkedInAt?.toISOString() ?? ""].join(","),
      ),
    ];
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="guestlist-${eventId}.csv"`);
    res.send(lines.join("\n"));
  }

  /**
   * Per-event DJ spend for the promoter's books: every slot, who holds it, the fee
   * agreed and where each invoice stands. Cancelled applications are left out.
   */
  async exportSpendCsv(user: JwtUser, eventId: string, res: Response) {
    const event = await prisma.event.findUnique({ where: { id: eventId }, include: { venue: { select: { name: true } } } });
    if (!event) throw new NotFoundException("Event not found");
    if (!this.canEdit(event, user)) throw new ForbiddenException();

    const bookings = await prisma.artistBooking.findMany({
      where: { eventId, status: { not: "cancelled" } },
      include: {
        artist: { include: { user: { select: { email: true } } } },
        invoice: { select: { number: true, status: true, total: true } },
      },
      orderBy: { startAt: "asc" },
    });

    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const lines = [
      "slot,starts_at,dj,email,fee,status,completed_at,invoice_number,invoice_status,invoice_total",
      ...bookings.map((b) =>
        [
          esc(b.slot),
          esc(b.startAt.toISOString()),
          esc(b.artist.stageName),
          esc(b.artist.user.email),
          b.performanceFee,
          b.status,
          esc(b.completedAt?.toISOString() ?? ""),
          esc(b.invoice?.number ?? ""),
          esc(b.invoice?.status ?? ""),
          b.invoice?.total ?? "",
        ].join(","),
      ),
    ];
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="dj-spend-${eventId}.csv"`);
    res.send(lines.join("\n"));
  }

  /** Capacity pacing: upcoming events vs the rsvps their predecessor had at the same point. */
  async pacing(user: JwtUser) {
    const events = await prisma.event.findMany({
      where: {
        status: { in: ["approved", "live"] },
        date: { gte: new Date() },
        ...(user.role === "admin" ? {} : eventScope(user)),
      },
      include: { _count: { select: { guestLists: true } } },
      orderBy: { date: "asc" },
    });
    const results = [];
    for (const e of events) {
      const previous = await prisma.event.findFirst({
        where: {
          date: { lt: e.date },
          ...(e.orgId ? { orgId: e.orgId } : { promoterId: e.promoterId }),
        },
        include: { _count: { select: { guestLists: true } } },
        orderBy: { date: "desc" },
      });
      const rsvps = e._count.guestLists;
      const previousRsvps = previous?._count.guestLists ?? null;
      results.push({
        eventId: e.id,
        title: e.title,
        date: e.date,
        rsvps,
        previousRsvps,
        ratio: previousRsvps ? +(rsvps / previousRsvps).toFixed(2) : null,
        alert: previousRsvps ? rsvps >= previousRsvps * 2 : false,
      });
    }
    return results;
  }

  /** A workspace is shared; a legacy row is still editable by its creator. */
  private canEdit(event: Pick<Event, "promoterId" | "orgId">, user: JwtUser) {
    return canManageEvent(user, event);
  }
}
