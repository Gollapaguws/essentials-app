import { ConfigService } from "@nestjs/config";
import { prisma } from "@essentials/db";
import { EventsService } from "./events.service";
import type { JwtUser } from "../common/roles.guard";
import type { LoyaltyService } from "../loyalty/loyalty.service";
import type { VenuesService } from "../venues/venues.service";
import type { DjBookingService } from "../artists/dj-booking.service";

jest.mock("@essentials/db", () => ({
  prisma: {
    event: { findUnique: jest.fn(), update: jest.fn() },
    eventSlot: { findMany: jest.fn(), update: jest.fn() },
    artistBooking: { findMany: jest.fn(), update: jest.fn() },
    $transaction: jest.fn(),
  },
  EventStatus: {
    draft: "draft",
    pending_venue_approval: "pending_venue_approval",
    approved: "approved",
    live: "live",
    completed: "completed",
    cancelled: "cancelled",
  },
  GuestListStatus: { attending: "attending", waitlisted: "waitlisted", checked_in: "checked_in" },
}));

const db = prisma as unknown as {
  event: { findUnique: jest.Mock; update: jest.Mock };
  eventSlot: { findMany: jest.Mock; update: jest.Mock };
  artistBooking: { findMany: jest.Mock; update: jest.Mock };
  $transaction: jest.Mock;
};

const promoter: JwtUser = { sub: "promoter-1", email: "p@example.com", role: "promoter" };

// 23:00–00:00 on the Cape Town clock (UTC+2).
const oldStart = new Date("2026-12-27T21:00:00.000Z");
const oldEnd = new Date("2026-12-27T22:00:00.000Z");
const newStart = new Date("2026-11-27T21:00:00.000Z");
const newEnd = new Date("2026-11-27T22:00:00.000Z");

const event = {
  id: "event-1",
  promoterId: "promoter-1",
  orgId: null,
  venueId: "venue-1",
  venue: { managerId: null, capacity: 100 },
  title: "MOYA",
  capacity: 100,
  date: oldStart,
  status: "approved",
  slotCount: null,
  slotMinutes: null,
  slotStartMinute: null,
  djFeePerHour: 0,
  budget: 0,
  doorFee: 0,
};

function service() {
  return new EventsService(
    { get: () => undefined } as unknown as ConfigService,
    {} as LoyaltyService,
    {} as VenuesService,
    {} as DjBookingService,
  );
}

beforeEach(() => {
  db.event.findUnique.mockReset();
  db.event.update.mockReset().mockResolvedValue({ ...event, date: newStart });
  db.eventSlot.findMany.mockReset().mockResolvedValue([
    { id: "slot-1", startsAt: oldStart, endsAt: oldEnd },
  ]);
  db.eventSlot.update.mockReset().mockResolvedValue({});
  db.artistBooking.findMany.mockReset().mockResolvedValue([
    { id: "booking-1", slotId: "slot-1", startAt: oldStart, endAt: oldEnd },
    { id: "booking-legacy", slotId: null, startAt: oldStart, endAt: oldEnd },
  ]);
  db.artistBooking.update.mockReset().mockResolvedValue({});
  db.$transaction.mockReset().mockImplementation((ops: unknown[]) => Promise.all(ops));
});

describe("EventsService.update", () => {
  it("moves confirmed artist bookings with the event's new day", async () => {
    db.event.findUnique
      .mockResolvedValueOnce(event)
      .mockResolvedValueOnce({ ...event, date: newStart, slots: [] });

    await service().update(promoter, "event-1", { date: newStart.toISOString() });

    expect(db.artistBooking.update).toHaveBeenCalledWith({
      where: { id: "booking-1" },
      data: { startAt: newStart, endAt: newEnd },
    });
    expect(db.artistBooking.update).toHaveBeenCalledWith({
      where: { id: "booking-legacy" },
      data: { startAt: newStart, endAt: newEnd },
    });
    expect(db.eventSlot.update).toHaveBeenCalledWith({
      where: { id: "slot-1" },
      data: { startsAt: newStart, endsAt: newEnd, label: "23:00–00:00" },
    });
  });
});
