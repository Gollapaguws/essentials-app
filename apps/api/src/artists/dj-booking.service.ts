import { Injectable, NotFoundException, ForbiddenException, BadRequestException, ConflictException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { prisma } from "@essentials/db";
import type { JwtUser } from "../common/roles.guard";
import { canManageEvent, eventScope } from "../common/org-scope";
import { NotificationsService } from "../notifications/notifications.service";
import { parseSlotStart, resolveSetWindow, slotFee, SLOT_MINUTES_RANGE } from "../events/slots";

/**
 * DJ booking flow:
 * 1. event approved → all artists notified (email + notification), event posted to the front-page lineup
 * 2. artist applies for the event (no slot) → pending ArtistBooking
 * 3. promoter notified of the application
 * 4. promoter allocates a time slot, then confirms → booking confirmed, DJ notified
 */
@Injectable()
export class DjBookingService {
  constructor(
    private notifications: NotificationsService,
    private config: ConfigService,
  ) {}

  private appUrl() {
    return this.config.get("APP_URL") ?? "https://sonus.essentialsedm.com";
  }

  /** Step 1 — called when an event gets approved: notify every artist + post to the front-page lineup. */
  async announceToArtists(eventId: string) {
    const event = await prisma.event.findUnique({ where: { id: eventId }, include: { venue: { select: { name: true } } } });
    if (!event) throw new NotFoundException("Event not found");

    const artists = await prisma.user.findMany({ where: { role: "artist" }, select: { id: true } });
    await this.notifications.deliver(
      artists.map((a) => a.id),
      {
        kind: "dj_call",
        title: `DJ CALL: ${event.title}`,
        body: `${event.venue.name} · ${event.date.toDateString()} — ${
          event.slotCount && event.slotMinutes
            ? `${event.slotCount} × ${event.slotMinutes} min slots`
            : "time slots"
        }, allocated by the promoter after you apply. Apply now.`,
        link: `${this.appUrl()}/artist`,
        channels: ["inapp", "telegram"],
      },
    );
    return { notified: artists.length };
  }

  /**
   * Step 2 — artist applies for the event.
   *
   * There is no slot on the application: the promoter allocates the time slot
   * (and with it the set time and fee) when they confirm the artist.
   */
  async apply(user: JwtUser, input: { eventId?: string }) {
    const profile = await prisma.artistProfile.findUnique({ where: { userId: user.sub } });
    if (!profile) throw new BadRequestException("Create your artist profile first");
    if (!input.eventId) throw new BadRequestException("eventId is required");

    const event = await prisma.event.findUnique({ where: { id: input.eventId } });
    if (!event) throw new NotFoundException("Event not found");
    if (event.status !== "approved" && event.status !== "live") {
      throw new BadRequestException("This event is not taking applications");
    }
    if (event.date.getTime() <= Date.now()) throw new BadRequestException("This event has already started");

    // The DJ told us they cannot play this day: don't let them apply for it.
    const dayStart = new Date(event.date);
    dayStart.setHours(0, 0, 0, 0);
    const blackout = await prisma.artistBlackout.findFirst({
      where: {
        artistId: profile.id,
        date: { gte: dayStart, lt: new Date(dayStart.getTime() + 86_400_000) },
      },
    });
    if (blackout) {
      throw new BadRequestException(
        `You marked ${event.date.toDateString()} as unavailable${blackout.reason ? ` (${blackout.reason})` : ""} — remove the blackout to apply.`,
      );
    }

    // One application per event. Extra slots are a promoter decision: the DJ
    // asks, and the promoter extends them deliberately from Applications.
    const existing = await prisma.artistBooking.findFirst({
      where: { eventId: event.id, artistId: profile.id, status: { not: "cancelled" } },
    });
    if (existing) {
      throw new ConflictException(
        "You already have an application for this event. Ask the promoter if you want to be added to another slot.",
      );
    }

    const booking = await prisma.artistBooking.create({
      data: {
        eventId: event.id,
        artistId: profile.id,
        orgId: event.orgId,
        // No slot yet: the promoter allocates it. The event date keeps the
        // booking sortable until then.
        startAt: event.date,
        endAt: new Date(event.date.getTime() + 6 * 60 * 60 * 1000),
        performanceFee: 0,
        appliedAt: new Date(),
        status: "pending",
      },
      include: { artist: { include: { user: { select: { email: true, name: true } } } } },
    });

    // Step 3 — notify the promoter
    await this.notifications.deliver([event.promoterId], {
      kind: "application",
      title: `DJ application: ${booking.artist.stageName}`,
      body: `${booking.artist.stageName} applied for ${event.title}. Allocate a time slot and confirm them in your dashboard.`,
      link: `${this.appUrl()}/applications`,
      channels: ["inapp", "telegram"],
    });
    return booking;
  }

  /**
   * Confirming a slot promises money, so the promoter's budget is a hard ceiling:
   * once a night's confirmed fees would pass it, further confirmations are refused.
   * A budget of 0 means the promoter set no ceiling.
   */
  private async assertBudgetRoom(booking: {
    id?: string;
    eventId: string;
    performanceFee: number;
    event: { budget: number };
  }) {
    const budget = booking.event.budget;
    if (budget <= 0) return;

    // Agreed money: a confirmed gig and a played one both count, and so does a
    // confirmed door host — the same ceiling covers both.
    const [djCommitted, doorCommitted] = await Promise.all([
      prisma.artistBooking.aggregate({
        where: {
          eventId: booking.eventId,
          ...(booking.id ? { id: { not: booking.id } } : {}),
          status: { in: ["confirmed", "completed"] },
        },
        _sum: { performanceFee: true },
      }),
      prisma.doorBooking.aggregate({
        where: { eventId: booking.eventId, status: { in: ["confirmed", "completed"] } },
        _sum: { fee: true },
      }),
    ]);
    const before = (djCommitted._sum.performanceFee ?? 0) + (doorCommitted._sum.fee ?? 0);
    const after = before + booking.performanceFee;
    if (after > budget) {
      throw new ConflictException(
        `Over budget — this slot pays R${booking.performanceFee.toLocaleString()} and the night is already committed to R${before.toLocaleString()} of its R${budget.toLocaleString()} budget. Raise the budget on the event, or decline this DJ.`,
      );
    }
  }

  /** Artist: remove a pending application they no longer want to be considered for. */
  async withdraw(user: JwtUser, bookingId: string) {
    const profile = await prisma.artistProfile.findUnique({
      where: { userId: user.sub },
      select: { id: true, stageName: true },
    });
    if (!profile) throw new BadRequestException("Create your artist profile first");

    const booking = await prisma.artistBooking.findUnique({
      where: { id: bookingId },
      include: {
        event: { select: { id: true, title: true, promoterId: true } },
      },
    });
    if (!booking) throw new NotFoundException("Application not found");
    if (booking.artistId !== profile.id) throw new ForbiddenException("Not your application");
    if (booking.status !== "pending") {
      throw new BadRequestException("Only a pending application can be cancelled");
    }

    const cancelled = await prisma.artistBooking.update({
      where: { id: bookingId },
      data: { status: "cancelled" },
    });

    await this.notifications.deliver([booking.event.promoterId], {
      kind: "application",
      title: `Application cancelled — ${booking.event.title}`,
      body: `${profile.stageName} cancelled their application for ${booking.slot ?? "the slot"}.`,
      link: `${this.appUrl()}/applications`,
      channels: ["inapp"],
    });
    return cancelled;
  }

  /**
   * Admin: cancel an active booking, including one the promoter already confirmed.
   *
   * A confirmed slot is a promise, so this is admin-only. It frees the slot and
   * tells the DJ, the promoter and anyone still waiting on that slot. Completed
   * gigs are left alone because they are already payable.
   */
  async cancelAsAdmin(user: JwtUser, bookingId: string) {
    if (user.role !== "admin") throw new ForbiddenException("Only an admin can cancel a confirmed slot");

    const booking = await prisma.artistBooking.findUnique({
      where: { id: bookingId },
      include: {
        event: { select: { id: true, title: true, promoterId: true } },
        artist: { select: { stageName: true, userId: true } },
      },
    });
    if (!booking) throw new NotFoundException("Booking not found");
    if (booking.status === "completed") {
      throw new BadRequestException("A completed gig cannot be cancelled — it is already payable");
    }
    if (booking.status === "cancelled") return booking;

    const wasConfirmed = booking.status === "confirmed";
    const cancelled = await prisma.artistBooking.update({
      where: { id: bookingId },
      data: { status: "cancelled" },
    });

    await this.notifications.deliver([booking.artist.userId], {
      kind: wasConfirmed ? "declined" : "application",
      title: `SLOT CANCELLED — ${booking.event.title}`,
      body: `A SONUS admin cancelled your ${wasConfirmed ? "confirmed " : ""}${booking.slot ?? "slot"} at ${booking.event.title}.${wasConfirmed ? " The slot is open again." : ""} Contact the promoter if you need details.`,
      link: `${this.appUrl()}/gig-calendar`,
      channels: ["inapp", "telegram"],
    });

    await this.notifications.deliver([booking.event.promoterId], {
      kind: "application",
      title: `Admin cancelled a slot — ${booking.event.title}`,
      body: `${booking.artist.stageName}'s ${booking.slot ?? "slot"} was cancelled by a SONUS admin.${wasConfirmed ? " The slot is open again." : ""}`,
      link: `${this.appUrl()}/applications`,
      channels: ["inapp"],
    });

    if (booking.slotId) {
      const waiting = await prisma.artistBooking.findMany({
        where: { slotId: booking.slotId, id: { not: booking.id }, status: "pending" },
        select: { artist: { select: { userId: true } } },
      });
      const waitingUserIds = waiting.map((w) => w.artist.userId).filter(Boolean);
      if (waitingUserIds.length) {
        await this.notifications.deliver(waitingUserIds, {
          kind: "application",
          title: `Slot open again — ${booking.event.title}`,
          body: `${booking.slot ?? "That slot"} at ${booking.event.title} is open again after an admin cancellation. The promoter is reviewing the other applications.`,
          link: `${this.appUrl()}/gig-calendar`,
          channels: ["inapp"],
        });
      }
    }

    return cancelled;
  }

  /**
   * Step 4 — promoter confirms (or declines) an application.
   *
   * Confirming writes the set's time: `startTime` / `endTime` ("HH:MM" on the
   * event date) create the night's slot and price it. `slotId` remains for
   * events planned before times moved to confirmation, which already have timed
   * slots to choose from.
   */
  async decide(
    user: JwtUser,
    bookingId: string,
    input: { confirm: boolean; reason?: string; slotId?: string; startTime?: string; endTime?: string },
  ) {
    const { confirm, slotId } = input;
    const booking = await prisma.artistBooking.findUnique({
      where: { id: bookingId },
      include: { event: true, artist: { include: { user: { select: { id: true, email: true } } } } },
    });
    if (!booking) throw new NotFoundException("Application not found");
    // A workspace is shared: a colleague acting in it may decide, while a row
    // that belongs to another workspace stays out of reach.
    if (!canManageEvent(user, booking.event)) throw new ForbiddenException("Not your event");

    let allocation: {
      slot: string;
      slotId: string;
      startAt: Date;
      endAt: Date;
      performanceFee: number;
    } | null = null;

    if (confirm && slotId && slotId !== booking.slotId) {
      const slot = await prisma.eventSlot.findUnique({ where: { id: slotId } });
      if (!slot) throw new NotFoundException("Slot not found");
      if (slot.eventId !== booking.eventId) {
        throw new BadRequestException("That slot belongs to another event");
      }
      if (slot.startsAt.getTime() <= Date.now()) {
        throw new BadRequestException("That slot has already started");
      }

      // The same DJ may not end up on two rows for one slot.
      const duplicate = await prisma.artistBooking.findFirst({
        where: {
          eventId: booking.eventId,
          artistId: booking.artistId,
          id: { not: booking.id },
          status: { not: "cancelled" },
          OR: [{ slotId: slot.id }, { startAt: slot.startsAt }],
        },
        select: { id: true },
      });
      if (duplicate) throw new ConflictException("That DJ is already on this slot");

      allocation = {
        slot: slot.label,
        slotId: slot.id,
        startAt: slot.startsAt,
        endAt: slot.endsAt,
        performanceFee: slot.fee,
      };
    } else if (confirm && !booking.slotId && !booking.slot && input.startTime && input.endTime) {
      // The new flow: no planned slots, so confirming creates the set's slot.
      const capacity = booking.event.slotCount;
      if (capacity != null) {
        const held = await prisma.artistBooking.count({
          where: {
            eventId: booking.eventId,
            id: { not: booking.id },
            status: { in: ["confirmed", "completed"] },
          },
        });
        if (held >= capacity) {
          throw new ConflictException(
            `All ${capacity} slots on this night are taken. Decline someone before confirming another artist.`,
          );
        }
      }

      const startMinute = parseSlotStart(input.startTime);
      const endMinute = parseSlotStart(input.endTime);
      const { startsAt, endsAt, minutes, label } = resolveSetWindow(booking.event.date, startMinute, endMinute);
      if (minutes < SLOT_MINUTES_RANGE.min || minutes > SLOT_MINUTES_RANGE.max) {
        throw new BadRequestException(
          `A set must be between ${SLOT_MINUTES_RANGE.min} and ${SLOT_MINUTES_RANGE.max} minutes`,
        );
      }

      // A time that already exists on the night reuses that slot; the same DJ
      // cannot be on it twice, and nobody can replace its confirmed holder.
      const existing = await prisma.eventSlot.findFirst({
        where: { eventId: booking.eventId, startsAt },
      });
      if (existing && existing.endsAt.getTime() !== endsAt.getTime()) {
        throw new ConflictException(
          `That time is already booked as ${existing.label} — pick a set that fits the night.`,
        );
      }
      if (existing) {
        const holder = await prisma.artistBooking.findFirst({
          where: {
            slotId: existing.id,
            id: { not: booking.id },
            status: { in: ["confirmed", "completed"] },
          },
          select: { id: true },
        });
        if (holder) {
          throw new ConflictException("Another DJ already holds that slot — pick another time.");
        }
        allocation = {
          slot: existing.label,
          slotId: existing.id,
          startAt: existing.startsAt,
          endAt: existing.endsAt,
          performanceFee: existing.fee,
        };
      } else {
        // Slots are compared by range, not by start: 22:00–00:00 overlaps
        // 23:00–01:00 even though their starts differ.
        const clash = await prisma.eventSlot.findFirst({
          where: {
            eventId: booking.eventId,
            startsAt: { lt: endsAt },
            endsAt: { gt: startsAt },
          },
          select: { label: true },
        });
        if (clash) {
          throw new ConflictException(
            `That set overlaps ${clash.label} — pick a time that does not clash.`,
          );
        }
        const fee = slotFee(booking.event.djFeePerHour, minutes);
        const created = await prisma.eventSlot.create({
          data: { eventId: booking.eventId, startsAt, endsAt, label, fee },
        });
        allocation = {
          slot: label,
          slotId: created.id,
          startAt: startsAt,
          endAt: endsAt,
          performanceFee: fee,
        };
      }
    }

    const targetSlotId = allocation?.slotId ?? booking.slotId;
    const targetLabel = allocation?.slot ?? booking.slot;
    const fee = allocation?.performanceFee ?? booking.performanceFee;

    // A confirmed gig needs a set time and a fee: write the time, choose an
    // existing slot, or use a legacy day / evening / late-night label.
    if (confirm && !targetSlotId && !targetLabel) {
      throw new BadRequestException("Choose the set's start and end time before confirming this artist.");
    }

    // Only one DJ can hold a slot, even though many may apply for it.
    if (confirm && targetSlotId) {
      const holder = await prisma.artistBooking.findFirst({
        where: {
          slotId: targetSlotId,
          id: { not: booking.id },
          status: { in: ["confirmed", "completed"] },
        },
        select: { id: true },
      });
      if (holder) {
        throw new ConflictException("Another DJ already holds that slot — decline them before confirming someone else.");
      }
    }

    // A decline costs nothing, so only a confirmation has to fit the budget —
    // with the fee of the slot being allocated, not the application's zero.
    if (confirm) await this.assertBudgetRoom({ ...booking, performanceFee: fee });

    const status = confirm ? "confirmed" : "cancelled";
    const note = input.reason?.trim().slice(0, 500) || null;
    await prisma.artistBooking.update({
      where: { id: bookingId },
      data: {
        status,
        ...(confirm ? {} : { declineReason: note }),
        ...(allocation ?? {}),
      },
    });

    // Declining the only applicant leaves the slot unfilled; everyone else who
    // applied for it should know they are back in the running.
    if (!confirm && booking.slotId) {
      const waiting = await prisma.artistBooking.findMany({
        where: { slotId: booking.slotId, id: { not: booking.id }, status: "pending" },
        select: { artist: { select: { userId: true } } },
      });
      const waitingUserIds = waiting.map((w) => w.artist.userId).filter(Boolean);
      if (waitingUserIds.length) {
        await this.notifications.deliver(waitingUserIds, {
          kind: "application",
          title: `Slot open again — ${booking.event.title}`,
          body: `${booking.slot ?? "Your slot"} at ${booking.event.title} is open again. The promoter is reviewing the other applications.`,
          link: `${this.appUrl()}/gig-calendar`,
          channels: ["inapp"],
        });
      }
    }

    const title = confirm ? `CONFIRMED — ${booking.event.title}` : `Application declined`;
    const body = confirm
      ? `You're playing ${booking.event.title} (${targetLabel} slot). ${booking.event.date.toDateString()} — see your gig calendar. ${fee > 0 ? `Fee: ${fee}.` : "This is an unpaid gig."}`
      : `The promoter declined your application for ${booking.event.title}.${note ? ` Reason: ${note}` : ""}`;
    await this.notifications.deliver([booking.artist.userId], {
      kind: confirm ? "confirmed" : "declined",
      title,
      body,
      link: `${this.appUrl()}/artist`,
      // A decline is worth a bell, not a message on every channel.
      channels: confirm ? ["inapp", "telegram"] : ["inapp"],
    });
    return prisma.artistBooking.findUnique({ where: { id: bookingId } });
  }

  /**
   * Promoter: add one confirmed DJ to another open slot on the same event.
   *
   * This is the only way a DJ can hold more than one slot: the DJ cannot apply
   * again, and the promoter has to choose the extra slot explicitly. The extra
   * set is its own confirmed booking, so it keeps its own fee and invoice.
   */
  async extend(user: JwtUser, bookingId: string, slotId: string) {
    const booking = await prisma.artistBooking.findUnique({
      where: { id: bookingId },
      include: {
        event: { include: { venue: { select: { name: true, managerId: true } } } },
        artist: { include: { user: { select: { id: true, email: true } } } },
      },
    });
    if (!booking) throw new NotFoundException("Booking not found");
    if (!canManageEvent(user, booking.event)) {
      throw new ForbiddenException("Not your event");
    }
    if (booking.status !== "confirmed") {
      throw new BadRequestException("Only a confirmed booking can be extended to another slot");
    }

    const slot = await prisma.eventSlot.findUnique({ where: { id: slotId } });
    if (!slot) throw new NotFoundException("Slot not found");
    if (slot.eventId !== booking.eventId) {
      throw new BadRequestException("That slot belongs to another event");
    }
    if (slot.startsAt.getTime() <= Date.now()) {
      throw new BadRequestException("That slot has already started");
    }

    // Never duplicate the DJ in one slot, including an older application for it.
    const duplicate = await prisma.artistBooking.findFirst({
      where: {
        eventId: booking.eventId,
        artistId: booking.artistId,
        status: { not: "cancelled" },
        OR: [{ slotId: slot.id }, { startAt: slot.startsAt }],
      },
      select: { id: true },
    });
    if (duplicate) throw new ConflictException("That DJ is already on this slot");

    // A slot can still have other applicants, but only one confirmed DJ.
    const holder = await prisma.artistBooking.findFirst({
      where: {
        slotId: slot.id,
        id: { not: booking.id },
        status: { in: ["confirmed", "completed"] },
      },
      select: { id: true },
    });
    if (holder) throw new ConflictException("Another DJ already holds that slot");

    await this.assertBudgetRoom({
      eventId: booking.eventId,
      performanceFee: slot.fee,
      event: booking.event,
    });

    const created = await prisma.artistBooking.create({
      data: {
        eventId: booking.eventId,
        artistId: booking.artistId,
        orgId: booking.event.orgId,
        slot: slot.label,
        slotId: slot.id,
        startAt: slot.startsAt,
        endAt: slot.endsAt,
        performanceFee: slot.fee,
        appliedAt: new Date(),
        status: "confirmed",
      },
      include: { artist: { include: { user: { select: { id: true, email: true } } } } },
    });

    await this.notifications.deliver([booking.artist.userId], {
      kind: "confirmed",
      title: `EXTENDED — ${booking.event.title}`,
      body: `The promoter added you to ${slot.label} at ${booking.event.title}. Fee: R${slot.fee.toLocaleString()}.`,
      link: `${this.appUrl()}/artist`,
      channels: ["inapp", "telegram"],
    });
    return created;
  }

  /**
   * Promoter: move an application or a confirmed booking to another slot on the
   * same event. This changes the booking in place, so its fee becomes the target
   * slot's fee and its invoice follows it.
   */
  async move(user: JwtUser, bookingId: string, slotId: string) {
    const booking = await prisma.artistBooking.findUnique({
      where: { id: bookingId },
      include: {
        event: { include: { venue: { select: { name: true, managerId: true } } } },
        artist: { include: { user: { select: { id: true, email: true } } } },
      },
    });
    if (!booking) throw new NotFoundException("Booking not found");
    if (!canManageEvent(user, booking.event)) {
      throw new ForbiddenException("Not your event");
    }
    if (booking.status === "completed") {
      throw new BadRequestException("A completed gig cannot be moved");
    }
    if (booking.status === "cancelled") {
      throw new BadRequestException("A cancelled application cannot be moved");
    }
    if (booking.slotId === slotId) return booking;

    const slot = await prisma.eventSlot.findUnique({ where: { id: slotId } });
    if (!slot) throw new NotFoundException("Slot not found");
    if (slot.eventId !== booking.eventId) {
      throw new BadRequestException("That slot belongs to another event");
    }
    if (slot.startsAt.getTime() <= Date.now()) {
      throw new BadRequestException("That slot has already started");
    }

    // The same DJ may not end up on two rows for one slot, including a pending row.
    const duplicate = await prisma.artistBooking.findFirst({
      where: {
        eventId: booking.eventId,
        artistId: booking.artistId,
        id: { not: booking.id },
        status: { not: "cancelled" },
        OR: [{ slotId: slot.id }, { startAt: slot.startsAt }],
      },
      select: { id: true },
    });
    if (duplicate) throw new ConflictException("That DJ is already on this slot");

    const holder = await prisma.artistBooking.findFirst({
      where: {
        slotId: slot.id,
        id: { not: booking.id },
        status: { in: ["confirmed", "completed"] },
      },
      select: { id: true },
    });
    if (holder) throw new ConflictException("Another DJ already holds that slot");

    // A pending application costs nothing yet; only a confirmed booking has to fit.
    if (booking.status === "confirmed") {
      await this.assertBudgetRoom({
        id: booking.id,
        eventId: booking.eventId,
        performanceFee: slot.fee,
        event: booking.event,
      });
    }

    const previousSlot = booking.slot;
    const moved = await prisma.artistBooking.update({
      where: { id: booking.id },
      data: {
        slot: slot.label,
        slotId: slot.id,
        startAt: slot.startsAt,
        endAt: slot.endsAt,
        performanceFee: slot.fee,
      },
    });

    // Moving a confirmed DJ frees the old slot, so its other applicants are back
    // in the running — the same courtesy a decline gives them.
    if (booking.status === "confirmed" && booking.slotId) {
      const waiting = await prisma.artistBooking.findMany({
        where: { slotId: booking.slotId, id: { not: booking.id }, status: "pending" },
        select: { artist: { select: { userId: true } } },
      });
      const waitingUserIds = waiting.map((w) => w.artist.userId).filter(Boolean);
      if (waitingUserIds.length) {
        await this.notifications.deliver(waitingUserIds, {
          kind: "application",
          title: `Slot open again — ${booking.event.title}`,
          body: `${previousSlot ?? "That slot"} at ${booking.event.title} is open again. The promoter is reviewing the other applications.`,
          link: `${this.appUrl()}/gig-calendar`,
          channels: ["inapp"],
        });
      }
    }

    await this.notifications.deliver([booking.artist.userId], {
      kind: booking.status === "confirmed" ? "confirmed" : "application",
      title: `${previousSlot ? "SLOT CHANGED" : "SLOT ALLOCATED"} — ${booking.event.title}`,
      body: previousSlot
        ? `The promoter moved your ${previousSlot} to ${slot.label} at ${booking.event.title}. Fee: R${slot.fee.toLocaleString()}.`
        : `The promoter allocated ${slot.label} at ${booking.event.title} to you. Fee: R${slot.fee.toLocaleString()}.`,
      link: `${this.appUrl()}/gig-calendar`,
      channels: booking.status === "confirmed" ? ["inapp", "telegram"] : ["inapp"],
    });
    return moved;
  }

  /**
   * Promoter's second confirmation: the gig was actually played.
   *
   * This is the invoice gate — a booking only becomes `completed` here, and only
   * `completed` bookings can be billed to the venue. It also has to be after the
   * set, so nobody confirms a night that has not happened.
   */
  async confirmCompleted(user: JwtUser, bookingId: string) {
    const booking = await prisma.artistBooking.findUnique({
      where: { id: bookingId },
      include: {
        event: { include: { venue: { select: { name: true, managerId: true } } } },
        artist: { select: { userId: true } },
      },
    });
    if (!booking) throw new NotFoundException("Booking not found");

    // The night's workspace promoters and its venue manager may confirm it, in
    // whichever workspace they are currently acting.
    if (!canManageEvent(user, booking.event)) throw new ForbiddenException("Not your event");

    if (booking.status === "completed") return booking;
    if (booking.status !== "confirmed") throw new BadRequestException("Only a confirmed gig can be marked complete");
    if (booking.endAt.getTime() > Date.now()) {
      throw new BadRequestException("That gig has not finished yet — confirm it after the set");
    }

    const completed = await prisma.artistBooking.update({
      where: { id: bookingId },
      data: { status: "completed", completedAt: new Date() },
    });

    await this.notifications.deliver([booking.artist.userId], {
      kind: "generic",
      title: `Gig confirmed: ${booking.event.title}`,
      body:
        booking.performanceFee > 0
          ? `${booking.event.venue.name} confirmed your ${booking.slot ?? "set"}. You can invoice the venue for ${booking.performanceFee} now.`
          : `${booking.event.venue.name} confirmed your ${booking.slot ?? "set"}. This was an unpaid gig, so there is nothing to invoice.`,
      link: `${this.appUrl()}/gig-calendar`,
      channels: ["inapp"],
    });
    return completed;
  }

  /**
   * Admin: record a gig that has already been played, for a DJ who was never
   * booked for it. The row is created `completed` — the set happened, so it is
   * payable immediately — and the DJ is told they can invoice the venue.
   *
   * This bypasses the application queue and the "already started" guard on
   * purpose: it is the correction path for a real night the app missed.
   */
  async recordPastGig(
    user: JwtUser,
    input: { eventId: string; slotId: string; artistId: string; performanceFee?: number },
  ) {
    if (user.role !== "admin") throw new ForbiddenException("Only an admin can record a past gig");

    const slot = await prisma.eventSlot.findUnique({
      where: { id: input.slotId },
      include: { event: { include: { venue: { select: { name: true } } } } },
    });
    if (!slot) throw new NotFoundException("Slot not found");
    if (slot.eventId !== input.eventId) {
      throw new BadRequestException("That slot belongs to another event");
    }
    if (slot.endsAt.getTime() > Date.now()) {
      throw new BadRequestException(
        "That slot has not finished yet — use the normal application and confirmation flow",
      );
    }

    const artist = await prisma.artistProfile.findUnique({
      where: { id: input.artistId },
      include: { user: { select: { id: true } } },
    });
    if (!artist) throw new NotFoundException("DJ profile not found");

    // A past gig can fill a slot nobody was confirmed for, but it can never sit
    // alongside another DJ's confirmed or completed set on the same slot.
    const holder = await prisma.artistBooking.findFirst({
      where: { slotId: slot.id, status: { in: ["confirmed", "completed"] } },
      select: { id: true },
    });
    if (holder) throw new ConflictException("Another DJ already holds that slot");

    const existing = await prisma.artistBooking.findFirst({
      where: { eventId: slot.eventId, artistId: artist.id, status: { not: "cancelled" } },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictException(
        "That DJ already has a booking on this event — move or extend it instead",
      );
    }

    const fee = input.performanceFee ?? slot.fee;
    if (!Number.isInteger(fee) || fee < 0) {
      throw new BadRequestException("The fee must be a whole number of rand, and cannot be negative");
    }

    const now = new Date();
    const booking = await prisma.artistBooking.create({
      data: {
        eventId: slot.eventId,
        artistId: artist.id,
        orgId: slot.event.orgId,
        slot: slot.label,
        slotId: slot.id,
        startAt: slot.startsAt,
        endAt: slot.endsAt,
        performanceFee: fee,
        appliedAt: now,
        status: "completed",
        completedAt: now,
      },
    });

    await this.notifications.deliver([artist.user.id], {
      kind: "generic",
      title: `Gig recorded: ${slot.event.title}`,
      body: `${slot.event.venue.name} — your ${slot.label} set has been recorded as played. You can invoice the venue for R${fee.toLocaleString()} now.`,
      link: `${this.appUrl()}/earnings`,
      channels: ["inapp"],
    });

    return booking;
  }

  /** Promoter: applications for their events, with their own note on each DJ. */
  async applications(user: JwtUser, eventId?: string) {
    const bookings = await prisma.artistBooking.findMany({
      where: {
        ...(eventId ? { eventId } : {}),
        // The active workspace, not personal ownership: a colleague must see the
        // queue, and acting elsewhere must not surface this workspace's rows.
        event: user.role === "admin" ? {} : eventScope(user),
      },
      include: {
        artist: { include: { user: { select: { name: true, email: true } } } },
        event: {
          select: {
            id: true,
            title: true,
            date: true,
            budget: true,
            slotCount: true,
            slots: {
              orderBy: { startsAt: "asc" },
              select: {
                id: true,
                label: true,
                startsAt: true,
                fee: true,
                role: true,
                bpmRange: true,
                genres: true,
                bookings: {
                  where: { status: { not: "cancelled" } },
                  select: { artistId: true, status: true },
                },
              },
            },
          },
        },
      },
      orderBy: { appliedAt: "desc" },
      take: 100,
    });

    // The note the promoter left on a previous application should be in view
    // while deciding this one. Only their own notes are attached.
    const artistIds = [...new Set(bookings.map((b) => b.artistId))];
    const notes = artistIds.length
      ? await prisma.artistNote.findMany({ where: { promoterId: user.sub, artistId: { in: artistIds } } })
      : [];
    const byArtist = new Map(notes.map((n) => [n.artistId, n]));

    // How much of each night's budget is already promised, so the row can say
    // whether confirming this DJ would overspend before they try.
    const eventIds = [...new Set(bookings.map((b) => b.eventId))];
    const committed = eventIds.length
      ? await prisma.artistBooking.groupBy({
          by: ["eventId"],
          where: { eventId: { in: eventIds }, status: { in: ["confirmed", "completed"] } },
          _sum: { performanceFee: true },
        })
      : [];
    const committedByEvent = new Map(committed.map((c) => [c.eventId, c._sum.performanceFee ?? 0]));

    const now = Date.now();
    return bookings.map((b) => {
      const { slots, ...event } = b.event;
      // What the promoter may extend this DJ into: future, not already theirs,
      // and not held by someone else. Pending applicants do not block it.
      const future = (slots ?? []).filter((slot) => slot.startsAt.getTime() > now);
      // What the night still has to give: capacity less the sets already
      // allocated to a confirmed DJ.
      const held = (slots ?? []).filter((slot) =>
        slot.bookings.some((row) => row.status === "confirmed" || row.status === "completed"),
      ).length;
      const capacity = b.event.slotCount ?? (slots ?? []).length;
      const extendableSlots = future
        .filter((slot) => !slot.bookings.some((row) => row.artistId === b.artistId))
        .filter((slot) => !slot.bookings.some((row) => row.status === "confirmed" || row.status === "completed"))
        .map(({ id, label, startsAt, fee, role, bpmRange, genres }) => ({
          id,
          label,
          startsAt,
          fee,
          role,
          bpmRange,
          genres,
        }));

      return {
        ...b,
        event: {
          ...event,
          committed: committedByEvent.get(b.eventId) ?? 0,
          extendableSlots,
          // How much of the night is still free to allocate, so the promoter can
          // see coverage next to the application they are deciding.
          slotsTotal: capacity,
          slotsUnallocated: Math.max(0, capacity - held),
        },
        note: byArtist.get(b.artistId) ?? null,
      };
    });
  }
}
