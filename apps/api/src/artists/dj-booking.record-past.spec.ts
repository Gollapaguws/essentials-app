import { ConfigService } from "@nestjs/config";
import { prisma } from "@essentials/db";
import { DjBookingService } from "./dj-booking.service";
import type { NotificationsService } from "../notifications/notifications.service";
import type { JwtUser } from "../common/roles.guard";

jest.mock("@essentials/db", () => ({
  prisma: {
    artistProfile: { findUnique: jest.fn() },
    artistBooking: { findFirst: jest.fn(), create: jest.fn() },
    eventSlot: { findUnique: jest.fn() },
  },
}));

const db = prisma as unknown as {
  artistProfile: { findUnique: jest.Mock };
  artistBooking: { findFirst: jest.Mock; create: jest.Mock };
  eventSlot: { findUnique: jest.Mock };
};

const deliver = jest.fn();
const admin: JwtUser = { sub: "admin-1", email: "admin@example.com", role: "admin" };
const promoter: JwtUser = { sub: "promoter-1", email: "promoter@example.com", role: "promoter" };

const service = () =>
  new DjBookingService(
    { deliver } as unknown as NotificationsService,
    { get: () => undefined } as unknown as ConfigService,
  );

function slot(overrides: Record<string, unknown> = {}) {
  return {
    id: "slot-1",
    eventId: "event-1",
    label: "22:00–23:00",
    startsAt: new Date("2026-12-04T22:00:00.000Z"),
    endsAt: new Date("2026-12-04T23:00:00.000Z"),
    fee: 500,
    event: {
      id: "event-1",
      title: "Maya",
      orgId: "org-essentials",
      venue: { name: "The Venue" },
    },
    ...overrides,
  };
}

beforeEach(() => {
  db.eventSlot.findUnique.mockReset().mockResolvedValue(slot());
  db.artistProfile.findUnique
    .mockReset()
    .mockResolvedValue({ id: "artist-1", stageName: "MONK", user: { id: "artist-user-1" } });
  db.artistBooking.findFirst.mockReset().mockResolvedValue(null);
  db.artistBooking.create
    .mockReset()
    .mockResolvedValue({ id: "booking-1", slot: "22:00–23:00", performanceFee: 500, status: "completed" });
  deliver.mockReset();
});

describe("DjBookingService.recordPastGig", () => {
  it("records a completed booking at the slot's fee and tells the DJ", async () => {
    const result = await service().recordPastGig(admin, {
      eventId: "event-1",
      slotId: "slot-1",
      artistId: "artist-1",
    });

    expect(db.artistBooking.create).toHaveBeenCalledWith({
      data: {
        eventId: "event-1",
        artistId: "artist-1",
        orgId: "org-essentials",
        slot: "22:00–23:00",
        slotId: "slot-1",
        startAt: slot().startsAt,
        endAt: slot().endsAt,
        performanceFee: 500,
        appliedAt: expect.any(Date),
        status: "completed",
        completedAt: expect.any(Date),
      },
    });
    expect(result).toMatchObject({ status: "completed" });
    expect(deliver).toHaveBeenCalledWith(
      ["artist-user-1"],
      expect.objectContaining({
        title: expect.stringContaining("Gig recorded"),
        body: expect.stringContaining("R500"),
        channels: ["inapp"],
      }),
    );
  });

  it("uses an explicit fee when the agreed amount differed from the slot", async () => {
    await service().recordPastGig(admin, {
      eventId: "event-1",
      slotId: "slot-1",
      artistId: "artist-1",
      performanceFee: 350,
    });

    expect(db.artistBooking.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ performanceFee: 350 }),
      }),
    );
    expect(deliver).toHaveBeenCalledWith(
      ["artist-user-1"],
      expect.objectContaining({ body: expect.stringContaining("R350") }),
    );
  });

  it("is admin-only", async () => {
    await expect(
      service().recordPastGig(promoter, { eventId: "event-1", slotId: "slot-1", artistId: "artist-1" }),
    ).rejects.toThrow(/only an admin/i);
    expect(db.artistBooking.create).not.toHaveBeenCalled();
  });

  it("refuses a slot that has not finished", async () => {
    db.eventSlot.findUnique.mockResolvedValue(
      slot({
        startsAt: new Date("2099-03-13T20:00:00.000Z"),
        endsAt: new Date("2099-03-13T21:00:00.000Z"),
      }),
    );

    await expect(
      service().recordPastGig(admin, { eventId: "event-1", slotId: "slot-1", artistId: "artist-1" }),
    ).rejects.toThrow(/has not finished yet/i);
    expect(db.artistBooking.create).not.toHaveBeenCalled();
  });

  it("refuses a slot from another event", async () => {
    db.eventSlot.findUnique.mockResolvedValue(slot({ eventId: "event-2" }));

    await expect(
      service().recordPastGig(admin, { eventId: "event-1", slotId: "slot-1", artistId: "artist-1" }),
    ).rejects.toThrow(/belongs to another event/i);
  });

  it("refuses a slot another DJ already holds", async () => {
    db.artistBooking.findFirst.mockResolvedValueOnce({ id: "other-booking" });

    await expect(
      service().recordPastGig(admin, { eventId: "event-1", slotId: "slot-1", artistId: "artist-1" }),
    ).rejects.toThrow(/already holds that slot/i);
    expect(db.artistBooking.create).not.toHaveBeenCalled();
  });

  it("refuses a DJ who already has a booking on the event", async () => {
    db.artistBooking.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: "existing-booking" });

    await expect(
      service().recordPastGig(admin, { eventId: "event-1", slotId: "slot-1", artistId: "artist-1" }),
    ).rejects.toThrow(/already has a booking on this event/i);
    expect(db.artistBooking.create).not.toHaveBeenCalled();
  });

  it("refuses an unknown DJ profile", async () => {
    db.artistProfile.findUnique.mockResolvedValue(null);

    await expect(
      service().recordPastGig(admin, { eventId: "event-1", slotId: "slot-1", artistId: "missing" }),
    ).rejects.toThrow(/DJ profile not found/i);
  });
});
