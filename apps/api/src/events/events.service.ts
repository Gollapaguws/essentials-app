import { Injectable, ForbiddenException, NotFoundException, BadRequestException, ConflictException } from "@nestjs/common";
import { createHmac } from "crypto";
import { prisma, GuestListStatus, EventStatus } from "@essentials/db";
import type { Prisma } from "@prisma/client";
import type { JwtUser } from "../common/roles.guard";
import { ConfigService } from "@nestjs/config";
import { LoyaltyService } from "../loyalty/loyalty.service";
import { DjBookingService } from "../artists/dj-booking.service";
import { VenuesService } from "../venues/venues.service";
import { buildSlots, DEFAULT_SLOT_PLAN, normalizePlan, SLOT_PHASES } from "./slots";
import { canPlanNightArc, loadNightArc, normalizeNightArc, parseNightArc } from "./night-arc";
import { pageArgs, parsePaging, type Paging } from "../common/paging";
import {
  canManageEvent,
  doorEventScope,
  eventScope,
  isDoorStaffOnEvent,
} from "../common/org-scope";

export interface EventUpdateInput {
  title?: string;
  description?: string;
  dressCode?: string;
  ticketUrl?: string;
  lineup?: unknown[];
  genres?: string[];
  capacity?: number;
  date?: string;
  venueId?: string;
  /** Admin only: the lifecycle moves through the venue decision otherwise. */
  status?: EventStatus;
  revenueSplitPromoterPct?: number;
  djFeePerHour?: number;
  budget?: number;
  doorEnabled?: boolean;
  doorFee?: number;
  slotCount?: number;
  slotMinutes?: number;
  slotStart?: string;
}

/** Minutes after midnight → "HH:MM", matching the slot plan input. */
const minuteToHhmm = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/** A slot label always shows the set time in UTC, like `buildSlots`. */
const utcHhmm = (date: Date) =>
  `${String(date.getUTCHours()).padStart(2, "0")}:${String(date.getUTCMinutes()).padStart(2, "0")}`;

/** Every query is role-scoped: guests see own data, promoters their events, venue managers their venues, admin all. */
@Injectable()
export class EventsService {
  constructor(
    private config: ConfigService,
    private loyalty: LoyaltyService,
    private venues: VenuesService,
    private djBooking: DjBookingService,
  ) {}

  /**
   * Admin: re-send the DJ call for a night that is already approved. Approval is
   * normally what sends it, so this is for a call that went out too early or got
   * lost — never for an unapproved night, which would invite applications for a
   * gig the venue has not agreed to.
   */
  async resendDjCall(eventId: string) {
    const event = await prisma.event.findUnique({
      where: { id: eventId },
      select: { id: true, title: true, status: true },
    });
    if (!event) throw new NotFoundException("Event not found");
    if (event.status !== EventStatus.approved && event.status !== EventStatus.live) {
      throw new BadRequestException("Only an approved event can send a DJ call.");
    }
    const { notified } = await this.djBooking.announceToArtists(event.id);
    return { eventId: event.id, title: event.title, notified };
  }

  /** Door-pass HMAC key — independent of the (removed) session JWT secret. */
  private qrSecret() {
    const secret = this.config.get<string>("QR_SECRET") ?? this.config.get<string>("JWT_SECRET");
    if (secret) return secret;
    if (process.env.NODE_ENV === "production") throw new Error("QR_SECRET is required in production");
    return "dev-secret";
  }

  private signQr(eventId: string, userId: string) {
    return `EL:${eventId}:${userId}:${createHmac("sha256", this.qrSecret()).update(`${eventId}:${userId}`).digest("hex").slice(0, 24)}`;
  }

  private verifyQr(token: string) {
    const parts = token.split(":");
    if (parts.length !== 4 || parts[0] !== "EL") return null;
    const [, eventId, userId, sig] = parts;
    if (this.signQr(eventId, userId).split(":")[3] !== sig) return null;
    return { eventId, userId };
  }

  /** Upcoming approved/live events for the guest feed. */
  async feed() {
    const events = await prisma.event.findMany({
      where: { status: { in: [EventStatus.approved, EventStatus.live] }, date: { gte: new Date() } },
      include: {
        venue: { select: { name: true, lat: true, lng: true, amenities: true } },
        _count: { select: { guestLists: { where: { status: { not: "waitlisted" } } } } },
      },
      orderBy: { date: "asc" },
    });
    return events.map((e) => ({
      id: e.id,
      title: e.title,
      description: e.description,
      date: e.date,
      lineup: e.lineup,
      dressCode: e.dressCode,
      status: e.status,
      venue: e.venue,
      going: e._count.guestLists,
      capacity: e.capacity,
    }));
  }

  async detail(eventId: string, user: JwtUser) {
    const event = await prisma.event.findUnique({
      where: { id: eventId },
      include: {
        venue: true,
        promoter: { select: { id: true, name: true } },
        guestLists: { include: { user: { select: { id: true, name: true, avatar: true } } } },
        _count: { select: { guestLists: { where: { status: { not: "waitlisted" } } } } },
      },
    });
    if (!event) throw new NotFoundException("Event not found");

    const going = event._count.guestLists;
    // Event detail is readable by every signed-in account (the mobile feed is
    // visible to DJs and staff too). Only guests and admins can RSVP, and only
    // people who run this night get the guest list and the money.
    const canRsvp = user.role === "guest" || user.role === "admin";
    const myRsvp = canRsvp ? event.guestLists.find((g) => g.userId === user.sub) ?? null : null;
    const canManage = canManageEvent(user, event);
    // An unannounced or cancelled night is not public yet: knowing its id must
    // not reveal the lineup, venue or fees before it is approved.
    if (!canManage && event.status !== EventStatus.approved && event.status !== EventStatus.live) {
      throw new NotFoundException("Event not found");
    }
    // Fees and the budget are another company's commercial data: a DJ or door
    // host at a different workspace must not read them off the event page.
    const { budget, djFeePerHour, doorFee, revenueSplitPromoterPct, ...visible } = event;
    return {
      ...visible,
      ...(canManage ? { budget, djFeePerHour, doorFee, revenueSplitPromoterPct } : {}),
      going,
      headcount: `${going}/${event.capacity} going`,
      spotsLeft: Math.max(0, event.capacity - going),
      canRsvp,
      myRsvp,
      guestLists: canManage ? event.guestLists : undefined,
    };
  }

  /** Upcoming door passes for the signed-in guest, in the same shape as the feed. */
  async mine(user: JwtUser) {
    const rows = await prisma.guestList.findMany({
      where: {
        userId: user.sub,
        status: { in: [GuestListStatus.attending, GuestListStatus.checked_in] },
        event: {
          status: { in: [EventStatus.approved, EventStatus.live] },
          date: { gte: new Date() },
        },
      },
      include: {
        event: {
          include: {
            venue: { select: { name: true, lat: true, lng: true, amenities: true } },
            _count: { select: { guestLists: { where: { status: { not: "waitlisted" } } } } },
          },
        },
      },
      orderBy: { event: { date: "asc" } },
    });
    return rows.map(({ event, status }) => ({
      ...event,
      going: event._count.guestLists,
      myRsvp: { status },
    }));
  }

  /** RSVP with capacity enforcement -> waitlist when full. */
  async rsvp(eventId: string, user: JwtUser, headcount = 1) {
    if (user.role !== "guest" && user.role !== "admin") throw new ForbiddenException("Guests only");
    const event = await prisma.event.findUnique({ where: { id: eventId } });
    if (!event) throw new NotFoundException("Event not found");
    if (event.status !== EventStatus.approved && event.status !== EventStatus.live) {
      throw new BadRequestException("Event is not open for RSVPs");
    }

    const existing = await prisma.guestList.findUnique({
      where: { eventId_userId: { eventId, userId: user.sub } },
    });
    if (existing && existing.status !== "waitlisted") throw new ConflictException("Already on the list");

    const going = await prisma.guestList.count({ where: { eventId, status: { not: "waitlisted" } } });
    const status: GuestListStatus = going + headcount <= event.capacity ? "attending" : "waitlisted";

    const entry = await prisma.guestList.upsert({
      where: { eventId_userId: { eventId, userId: user.sub } },
      update: { status, headcount },
      create: {
        eventId,
        userId: user.sub,
        status,
        headcount,
        qrCode: status === "attending" ? this.signQr(eventId, user.sub) : null,
      },
    });
    return { status: entry.status, going: going + headcount, capacity: event.capacity };
  }

  async cancelRsvp(eventId: string, user: JwtUser) {
    await prisma.guestList.deleteMany({ where: { eventId, userId: user.sub, status: { not: "checked_in" } } });
    // promote first waitlisted if capacity allows
    const going = await prisma.guestList.count({ where: { eventId, status: { not: "waitlisted" } } });
    const event = await prisma.event.findUnique({ where: { id: eventId } });
    if (event && going < event.capacity) {
      const next = await prisma.guestList.findFirst({
        where: { eventId, status: "waitlisted" },
        orderBy: { createdAt: "asc" },
      });
      if (next) {
        await prisma.guestList.update({
          where: { id: next.id },
          data: { status: "attending", qrCode: this.signQr(eventId, next.userId) },
        });
      }
    }
    return { ok: true };
  }

  /** Door pass: refresh signed QR for an attending guest. */
  async doorPass(eventId: string, user: JwtUser) {
    const entry = await prisma.guestList.findUnique({
      where: { eventId_userId: { eventId, userId: user.sub } },
    });
    if (!entry || entry.status !== "attending") throw new NotFoundException("No door pass — RSVP first");
    const qrCode = this.signQr(eventId, user.sub);
    if (entry.qrCode !== qrCode) {
      await prisma.guestList.update({ where: { id: entry.id }, data: { qrCode } });
    }
    return { eventId, qrToken: qrCode, headcount: entry.headcount };
  }

  /** Promoter/venue door check-in scanner monitor. */
  async checkIn(qrToken: string, user: JwtUser) {
    const decoded = this.verifyQr(qrToken);
    if (!decoded) return { result: "invalid" as const };
    const entry = await prisma.guestList.findUnique({
      where: { eventId_userId: { eventId: decoded.eventId, userId: decoded.userId } },
      include: { event: { include: { venue: true } }, user: { select: { name: true } } },
    });
    if (!entry) return { result: "invalid" as const };
    // Door staff may only scan at a night they hold a shift on; the door role on
    // its own used to unlock every event's guest list on the platform.
    if (
      !canManageEvent(user, entry.event) &&
      !(user.role === "door" && (await isDoorStaffOnEvent(user.sub, entry.eventId)))
    ) {
      throw new ForbiddenException("Not your event");
    }
    if (entry.status === "checked_in") return { result: "duplicate" as const, guest: entry.user.name };
    await prisma.guestList.update({
      where: { id: entry.id },
      data: { status: "checked_in", checkedInAt: new Date() },
    });
    await prisma.doorLog.create({
      data: { venueId: entry.event.venueId, eventId: entry.eventId, scannedBy: user.sub, qrToken, result: "ok" },
    });
    void this.loyalty.recordVisit(decoded.userId, decoded.eventId);
    return { result: "ok" as const, guest: entry.user.name, headcount: entry.headcount };
  }

  /**
   * Door list for one night: who is coming, what they are on, and whether they
   * are already inside. Searching is name or email, so a door host can find a
   * guest without their phone or QR.
   */
  async guestList(user: JwtUser, eventId: string, query?: string) {
    const event = await prisma.event.findUnique({
      where: { id: eventId },
      include: { venue: { select: { managerId: true } } },
    });
    if (!event) throw new NotFoundException("Event not found");
    await this.assertCanManage(event, user);

    const rows = await prisma.guestList.findMany({
      where: {
        eventId,
        ...(query
          ? {
              user: {
                OR: [
                  { name: { contains: query, mode: "insensitive" as const } },
                  { email: { contains: query, mode: "insensitive" as const } },
                ],
              },
            }
          : {}),
      },
      include: { user: { select: { name: true, email: true, avatar: true } } },
      orderBy: [{ status: "asc" }, { createdAt: "asc" }],
      take: 200,
    });

    return rows.map((r) => ({
      id: r.id,
      name: r.user.name,
      email: r.user.email,
      avatar: r.user.avatar,
      headcount: r.headcount,
      status: r.status,
      checkedInAt: r.checkedInAt,
    }));
  }

  /** Door host confirms a guest by name, without scanning their QR. */
  async checkInGuest(user: JwtUser, eventId: string, guestListId: string) {
    const entry = await prisma.guestList.findFirst({
      where: { id: guestListId, eventId },
      include: {
        event: { include: { venue: { select: { managerId: true } } } },
        user: { select: { name: true } },
      },
    });
    if (!entry) throw new NotFoundException("Guest not on this list");
    await this.assertCanManage(entry.event, user);

    if (entry.status === "checked_in") return { result: "duplicate" as const, guest: entry.user.name };
    await prisma.guestList.update({
      where: { id: entry.id },
      data: { status: "checked_in", checkedInAt: new Date() },
    });
    await prisma.doorLog.create({
      data: {
        venueId: entry.event.venueId,
        eventId,
        scannedBy: user.sub,
        qrToken: entry.qrCode ?? entry.id,
        result: "ok",
      },
    });
    void this.loyalty.recordVisit(entry.userId, eventId);
    return { result: "ok" as const, guest: entry.user.name, headcount: entry.headcount };
  }

  /** CRUD for promoters. */
  async create(user: JwtUser, data: {
    venueId: string; title: string; description?: string; date: string | Date;
    lineup?: unknown; capacity: number; dressCode?: string; ticketUrl?: string; revenueSplitPromoterPct?: number;
    djFeePerHour?: number; budget?: number; slotCount?: number; slotMinutes?: number; slotStart?: string;
    doorEnabled?: boolean; doorFee?: number;
  }) {
    const venue = await prisma.venue.findUnique({ where: { id: data.venueId } });
    if (!venue) throw new NotFoundException("Venue not found");
    if (data.capacity > venue.capacity) throw new BadRequestException(`Capacity exceeds venue max (${venue.capacity})`);

    // Validate the promoter's slot plan before anything is written: a bad plan
    // must not leave a half-created night behind. A night created without one
    // still gets slots the promoter can allocate — ten by default.
    const plan =
      normalizePlan(data) ?? {
        ...DEFAULT_SLOT_PLAN,
        djFeePerHour: Math.max(0, Math.trunc(Number(data.djFeePerHour ?? 0))),
        budget: Math.max(0, Math.trunc(Number(data.budget ?? 0))),
      };
    const { djFeePerHour, budget, slotCount, slotMinutes, slotStart, doorEnabled, doorFee, ...eventData } = data;
    // A disabled door option never carries a fee: the money must not count
    // against the budget for a host nobody is booking.
    const wantsDoor = Boolean(doorEnabled);
    const doorCost = wantsDoor ? Math.max(0, Math.trunc(doorFee ?? 0)) : 0;
    const date = new Date(data.date);

    // A promoter who manages the venue *is* the venue: there is nobody left to
    // approve the night, so it goes live on creation — DJ call out, on the front page.
    // A venue with no manager is the same dead end: leaving the event pending
    // hides it from the artist gig calendar forever, because only a venue manager
    // can approve it.
    const selfManaged = !venue.managerId || venue.managerId === user.sub;
    const created = await prisma.event.create({
      data: {
        ...eventData,
        title: data.title.trim(),
        date,
        promoterId: user.sub,
        orgId: user.orgId ?? null,
        lineup: (data.lineup ?? []) as object,
        status: selfManaged ? EventStatus.approved : EventStatus.pending_venue_approval,
        djFeePerHour: plan.djFeePerHour,
        budget: plan.budget,
        doorEnabled: wantsDoor,
        doorFee: doorCost,
        slotCount: plan.slotCount,
        slotMinutes: plan.slotMinutes,
        slotStartMinute: plan.slotStartMinute,
        slots: { create: buildSlots(date, plan, await loadNightArc(user.sub)) },
      },
      include: { slots: { orderBy: { startsAt: "asc" } } },
    });
    await prisma.eventGroupChat.create({ data: { eventId: created.id } });
    if (selfManaged) this.venues.announceApproval(created);
    return created;
  }

  /** The promoter's own night arc, or the platform default until they save one. */
  async nightArc(user: JwtUser) {
    if (!canPlanNightArc(user)) {
      throw new ForbiddenException("Night arc settings are limited to the SONUS promoter and admins");
    }
    const arc = await prisma.promoterNightArc.findUnique({ where: { promoterId: user.sub } });
    return {
      phases: arc ? parseNightArc(arc.phases) : SLOT_PHASES,
      custom: !!arc,
      defaults: SLOT_PHASES,
    };
  }

  /** Save the arc future slot plans are tagged with. Existing slots keep their tags. */
  async saveNightArc(user: JwtUser, phases: unknown) {
    if (!canPlanNightArc(user)) {
      throw new ForbiddenException("Night arc settings are limited to the SONUS promoter and admins");
    }
    const normalized = normalizeNightArc(phases);
    await prisma.promoterNightArc.upsert({
      where: { promoterId: user.sub },
      create: { promoterId: user.sub, phases: normalized as unknown as Prisma.InputJsonValue },
      update: { phases: normalized as unknown as Prisma.InputJsonValue },
    });
    return { phases: normalized, custom: true, defaults: SLOT_PHASES };
  }

  /**
   * Replace an event's slot plan and budget. Refused once anyone has applied:
   * the slots they are holding must be resolved (declined/cancelled) first.
   */
  async setSlots(user: JwtUser, eventId: string, data: {
    djFeePerHour?: number; budget?: number; slotCount?: number; slotMinutes?: number; slotStart?: string;
  }) {
    const event = await prisma.event.findUnique({ where: { id: eventId }, include: { venue: true } });
    if (!event) throw new NotFoundException("Event not found");
    await this.assertCanManage(event, user);

    const plan = normalizePlan(data);
    if (!plan) throw new BadRequestException("Slot count, slot length and start time are required");

    // A ceiling under money already promised can never be honoured, and would
    // strand the night permanently over budget with no confirmation possible.
    if (plan.budget > 0) {
      const [djCommitted, doorCommitted] = await Promise.all([
        prisma.artistBooking.aggregate({
          where: { eventId, status: { in: ["confirmed", "completed"] } },
          _sum: { performanceFee: true },
        }),
        prisma.doorBooking.aggregate({
          where: { eventId, status: { in: ["confirmed", "completed"] } },
          _sum: { fee: true },
        }),
      ]);
      const spent = (djCommitted._sum.performanceFee ?? 0) + (doorCommitted._sum.fee ?? 0);
      if (plan.budget < spent) {
        throw new ConflictException(
          `Budget can't go below the R${spent.toLocaleString()} already committed to confirmed DJs and door hosts. Raise it, or decline someone first.`,
        );
      }
    }

    const applications = await prisma.artistBooking.count({
      where: { eventId, status: { not: "cancelled" } },
    });
    if (applications > 0) {
      // DJs holding slots pin the plan, but not the ceiling: the budget is a
      // spending limit, and raising it is the way out of a refused confirmation.
      const samePlan =
        plan.slotCount === event.slotCount &&
        plan.slotMinutes === event.slotMinutes &&
        plan.slotStartMinute === event.slotStartMinute &&
        plan.djFeePerHour === event.djFeePerHour;
      if (!samePlan) {
        throw new ConflictException(
          "Slots already have DJ applications. Decline or cancel them before re-planning the night.",
        );
      }
      await prisma.event.update({ where: { id: eventId }, data: { budget: plan.budget } });
      return prisma.event.findUnique({
        where: { id: eventId },
        include: { slots: { orderBy: { startsAt: "asc" } } },
      });
    }

    await prisma.$transaction([
      prisma.eventSlot.deleteMany({ where: { eventId } }),
      prisma.eventSlot.createMany({
        data: buildSlots(event.date, plan, await loadNightArc(event.promoterId)).map((s) => ({
          ...s,
          eventId,
        })),
      }),
      prisma.event.update({
        where: { id: eventId },
        data: {
          djFeePerHour: plan.djFeePerHour,
          budget: plan.budget,
          slotCount: plan.slotCount,
          slotMinutes: plan.slotMinutes,
          slotStartMinute: plan.slotStartMinute,
        },
      }),
    ]);
    return prisma.event.findUnique({ where: { id: eventId }, include: { slots: { orderBy: { startsAt: "asc" } } } });
  }

  /**
   * Price one slot differently from the plan — a headline set, say. Allowed only
   * while nobody holds it: the fee a confirmed DJ agreed to cannot move.
   */
  async setSlotFee(user: JwtUser, eventId: string, slotId: string, fee: number) {
    const event = await prisma.event.findUnique({ where: { id: eventId }, include: { venue: true } });
    if (!event) throw new NotFoundException("Event not found");
    await this.assertCanManage(event, user);
    if (!Number.isInteger(fee) || fee <= 0) throw new BadRequestException("A slot fee must be a positive amount");

    const slot = await prisma.eventSlot.findUnique({ where: { id: slotId } });
    if (!slot || slot.eventId !== eventId) throw new NotFoundException("Slot not found on this event");

    const holder = await prisma.artistBooking.findFirst({
      where: { slotId, status: { in: ["confirmed", "completed"] } },
      select: { id: true },
    });
    if (holder) {
      throw new ConflictException("That slot is already confirmed — the agreed fee cannot change. Decline the DJ first.");
    }

    return prisma.eventSlot.update({ where: { id: slotId }, data: { fee } });
  }

  /**
   * Edit a night. Everything that describes it is editable: name, venue, date,
   * capacity, copy, ticket link, genres, money and the slot plan. Ownership
   * (`promoterId`) and the workspace stay fixed, and only an admin may set the
   * lifecycle status — approval belongs to the venue manager. Slot and budget
   * changes go through the same rules as the dedicated slots endpoint, so a
   * night with DJ applications cannot be silently re-planned.
   */
  async update(user: JwtUser, eventId: string, input: EventUpdateInput) {
    const event = await prisma.event.findUnique({ where: { id: eventId }, include: { venue: true } });
    if (!event) throw new NotFoundException("Event not found");
    await this.assertCanManage(event, user);

    if (input.status !== undefined && user.role !== "admin") {
      throw new ForbiddenException("Only an admin can set an event's status directly");
    }

    // Moving the night to another venue must respect that venue's cap, even when
    // the capacity itself is not part of this edit.
    let venue = event.venue;
    const venueChanged = input.venueId !== undefined && input.venueId !== event.venueId;
    if (venueChanged) {
      const next = await prisma.venue.findUnique({ where: { id: input.venueId } });
      if (!next) throw new NotFoundException("Venue not found");
      venue = next;
    }
    const capacity = input.capacity ?? event.capacity;
    if (capacity > venue.capacity) {
      throw new BadRequestException(`Capacity exceeds venue max (${venue.capacity})`);
    }

    // Apply the slot plan first: its rules can refuse the edit, and nothing may
    // be written before that answer is known. setSlots then owns the plan fields.
    const planGiven =
      input.slotCount !== undefined || input.slotMinutes !== undefined || input.slotStart !== undefined;
    const hasPlan = event.slotCount != null && event.slotMinutes != null && event.slotStartMinute != null;
    let planApplied = false;
    if (planGiven || (hasPlan && (input.djFeePerHour !== undefined || input.budget !== undefined))) {
      const plan = normalizePlan({
        djFeePerHour: input.djFeePerHour ?? event.djFeePerHour,
        budget: input.budget ?? event.budget,
        slotCount: input.slotCount ?? event.slotCount,
        slotMinutes: input.slotMinutes ?? event.slotMinutes,
        slotStart: input.slotStart ?? (hasPlan ? minuteToHhmm(event.slotStartMinute!) : null),
      });
      const changed =
        plan !== null &&
        (plan.djFeePerHour !== event.djFeePerHour ||
          plan.budget !== event.budget ||
          plan.slotCount !== event.slotCount ||
          plan.slotMinutes !== event.slotMinutes ||
          plan.slotStartMinute !== event.slotStartMinute);
      if (changed) {
        await this.setSlots(user, eventId, {
          djFeePerHour: plan.djFeePerHour,
          budget: plan.budget,
          slotCount: plan.slotCount,
          slotMinutes: plan.slotMinutes,
          slotStart: minuteToHhmm(plan.slotStartMinute),
        });
        planApplied = true;
      }
    }

    const data: Prisma.EventUpdateInput = {};
    if (input.title !== undefined) data.title = input.title.trim();
    if (input.description !== undefined) data.description = input.description;
    if (input.dressCode !== undefined) data.dressCode = input.dressCode;
    if (input.ticketUrl !== undefined) data.ticketUrl = input.ticketUrl;
    if (input.lineup !== undefined) data.lineup = input.lineup as Prisma.InputJsonValue;
    if (input.genres !== undefined) data.genres = input.genres;
    if (input.capacity !== undefined) data.capacity = capacity;
    if (venueChanged) {
      data.venue = { connect: { id: venue.id } };
      // The venue that takes the booking is the one that approves it: moving to
      // someone else's room puts the night back in their queue.
      if (user.role !== "admin") {
        const selfManaged = !venue.managerId || venue.managerId === user.sub;
        if (selfManaged && event.status === EventStatus.pending_venue_approval) {
          data.status = EventStatus.approved;
        } else if (
          !selfManaged &&
          (event.status === EventStatus.approved || event.status === EventStatus.live)
        ) {
          data.status = EventStatus.pending_venue_approval;
        }
      }
    }
    if (input.status !== undefined) data.status = input.status;
    if (input.revenueSplitPromoterPct !== undefined) {
      data.revenueSplitPromoterPct = input.revenueSplitPromoterPct;
    }
    if (!planApplied && input.djFeePerHour !== undefined) data.djFeePerHour = input.djFeePerHour;
    if (!planApplied && input.budget !== undefined) data.budget = input.budget;
    if (input.doorEnabled !== undefined) data.doorEnabled = input.doorEnabled;
    if (input.doorFee !== undefined) data.doorFee = input.doorFee;
    // A disabled door host never carries a fee that counts against the budget.
    if (input.doorEnabled === false) data.doorFee = 0;

    let date: Date | null = null;
    if (input.date !== undefined) {
      date = new Date(input.date);
      if (Number.isNaN(date.getTime())) throw new BadRequestException("Invalid event date");
      data.date = date;
    }

    const oldDay = Date.UTC(event.date.getUTCFullYear(), event.date.getUTCMonth(), event.date.getUTCDate());
    const newDay = date
      ? Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())
      : oldDay;

    if (newDay === oldDay) return prisma.event.update({ where: { id: eventId }, data });

    // Set times belong to the night: moving it to another day moves every slot
    // and every DJ booking with it, keeping each set's time of day and its label
    // in sync. Bookings carry their own start/end copy for the artist portal, so
    // moving only the slots leaves confirmed gigs on the old date.
    const shift = newDay - oldDay;
    const [slots, bookings] = await Promise.all([
      prisma.eventSlot.findMany({
        where: { eventId },
        select: { id: true, startsAt: true, endsAt: true },
      }),
      prisma.artistBooking.findMany({
        where: { eventId },
        select: { id: true, slotId: true, startAt: true, endAt: true },
      }),
    ]);
    const movedSlots = new Map(
      slots.map((slot) => [
        slot.id,
        {
          startsAt: new Date(slot.startsAt.getTime() + shift),
          endsAt: new Date(slot.endsAt.getTime() + shift),
        },
      ]),
    );
    await prisma.$transaction([
      prisma.event.update({ where: { id: eventId }, data }),
      ...slots.map((slot) => {
        const times = movedSlots.get(slot.id)!;
        return prisma.eventSlot.update({
          where: { id: slot.id },
          data: { ...times, label: `${utcHhmm(times.startsAt)}–${utcHhmm(times.endsAt)}` },
        });
      }),
      ...bookings.map((booking) => {
        // A slot-linked booking follows its slot exactly; a legacy booking has
        // no slot to read, so shift its own copy of the times.
        const times = booking.slotId ? movedSlots.get(booking.slotId) : undefined;
        return prisma.artistBooking.update({
          where: { id: booking.id },
          data: {
            startAt: times?.startsAt ?? new Date(booking.startAt.getTime() + shift),
            endAt: times?.endsAt ?? new Date(booking.endAt.getTime() + shift),
          },
        });
      }),
    ]);
    return prisma.event.findUnique({
      where: { id: eventId },
      include: { slots: { orderBy: { startsAt: "asc" } } },
    });
  }

  async listForPromoter(user: JwtUser, paging: Paging = parsePaging()) {
    if (
      user.role !== "promoter" &&
      user.role !== "venue_manager" &&
      user.role !== "admin" &&
      user.role !== "door"
    ) {
      throw new ForbiddenException("Promoters only");
    }
    // Door staff see only the nights they are working: a door login at one
    // company must never list another company's catalogue, fees or guest lists.
    const where: Prisma.EventWhereInput =
      user.role === "admin"
        ? {}
        : user.role === "door"
          ? {
              AND: [
                doorEventScope(user),
                { status: { in: [EventStatus.approved, EventStatus.live, EventStatus.completed] } },
              ],
            }
          : user.role === "venue_manager"
            ? { venue: { managerId: user.sub } }
            : eventScope(user);
    const events = await prisma.event.findMany({
      where,
      include: {
        venue: { select: { name: true } },
        _count: { select: { guestLists: true, artistBookings: true, doorBookings: true } },
        doorBookings: {
          where: { status: { in: ["confirmed", "completed"] } },
          select: { fee: true },
        },
        slots: {
          orderBy: { startsAt: "asc" },
          select: {
            id: true,
            label: true,
            fee: true,
            startsAt: true,
            role: true,
            bpmRange: true,
            genres: true,
            bookings: { where: { status: { not: "cancelled" } }, select: { status: true } },
          },
        },
      },
      orderBy: { date: "desc" },
      ...pageArgs(paging),
    });

    // The budget view: what each slot pays, which are taken, and how much of the
    // budget is already committed to confirmed DJs.
    return events.map((e) => {
      const slots = e.slots.map((s) => ({
        id: s.id,
        label: s.label,
        fee: s.fee,
        startsAt: s.startsAt,
        role: s.role,
        bpmRange: s.bpmRange,
        genres: s.genres,
        taken: s.bookings.length > 0,
        // Committed spend is anything the promoter has agreed to pay: confirmed
        // gigs and completed ones (completed is the stricter state).
        confirmed: s.bookings.some((b) => b.status === "confirmed" || b.status === "completed"),
      }));
      const doorCommitted = e.doorBookings.reduce((sum, booking) => sum + booking.fee, 0);
      return {
        ...e,
        slots,
        doorCommitted,
        committed:
          slots.filter((s) => s.confirmed).reduce((sum, s) => sum + s.fee, 0) + doorCommitted,
      };
    });
  }

  /**
   * Every upcoming night's DJ budget in one place: what is promised, what is
   * left, and which nights are already over the ceiling. Promoters plan several
   * weeks ahead, and the per-event view cannot answer "how much room do I have
   * left across the month".
   */
  async budgetOverview(user: JwtUser) {
    if (user.role !== "promoter" && user.role !== "venue_manager" && user.role !== "admin") {
      throw new ForbiddenException("Promoters only");
    }
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const where: Prisma.EventWhereInput = {
      date: { gte: today },
      status: { in: [EventStatus.approved, EventStatus.live, EventStatus.pending_venue_approval] },
      ...(user.role === "admin"
        ? {}
        : user.role === "venue_manager"
          ? { venue: { managerId: user.sub } }
          : eventScope(user)),
    };
    const events = await prisma.event.findMany({
      where,
      select: {
        id: true,
        title: true,
        date: true,
        budget: true,
        doorEnabled: true,
        doorFee: true,
        venue: { select: { name: true } },
        doorBookings: {
          where: { status: { in: ["confirmed", "completed"] } },
          select: { fee: true },
        },
        slots: {
          select: {
            id: true,
            fee: true,
            bookings: {
              where: { status: { in: ["confirmed", "completed"] } },
              select: { performanceFee: true },
            },
          },
        },
      },
      orderBy: { date: "asc" },
    });

    const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
    const nights = events.map((e) => {
      const doorCommitted = sum(e.doorBookings.map((booking) => booking.fee));
      const committed =
        sum(e.slots.flatMap((s) => s.bookings.map((b) => b.performanceFee))) + doorCommitted;
      const budgeted = e.budget > 0;
      return {
        id: e.id,
        title: e.title,
        date: e.date,
        venue: e.venue.name,
        budget: e.budget,
        doorFee: e.doorFee,
        doorCommitted,
        committed,
        // Null rather than zero: an unbudgeted night has no ceiling to be under.
        remaining: budgeted ? e.budget - committed : null,
        overBudget: budgeted && committed > e.budget,
        slots: e.slots.length,
        confirmedSlots: e.slots.filter((s) => s.bookings.length > 0).length,
      };
    });

    const budgeted = nights.filter((n) => n.budget > 0);
    return {
      nights,
      totals: {
        nights: nights.length,
        budget: sum(budgeted.map((n) => n.budget)),
        committed: sum(nights.map((n) => n.committed)),
        remaining: sum(budgeted.map((n) => n.budget - n.committed)),
        overBudgetNights: nights.filter((n) => n.overBudget).length,
        unbudgetedNights: nights.length - budgeted.length,
      },
    };
  }

  private async assertCanManage(
    event: {
      id: string;
      promoterId: string;
      orgId: string | null;
      venue?: { managerId: string | null } | null;
    },
    user: JwtUser,
  ) {
    if (canManageEvent(user, event)) return;
    if (user.role === "door" && (await isDoorStaffOnEvent(user.sub, event.id))) return;
    throw new ForbiddenException("Not your event");
  }
}
