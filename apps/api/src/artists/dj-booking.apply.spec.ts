import { ConfigService } from "@nestjs/config";
import { prisma } from "@essentials/db";
import { DjBookingService } from "./dj-booking.service";
import type { NotificationsService } from "../notifications/notifications.service";
import type { JwtUser } from "../common/roles.guard";

jest.mock("@essentials/db", () => ({
  prisma: {
    artistProfile: { findUnique: jest.fn() },
    artistBooking: { findFirst: jest.fn(), create: jest.fn() },
    artistBlackout: { findFirst: jest.fn() },
    event: { findUnique: jest.fn() },
  },
}));

const db = prisma as unknown as {
  artistProfile: { findUnique: jest.Mock };
  artistBooking: { findFirst: jest.Mock; create: jest.Mock };
  artistBlackout: { findFirst: jest.Mock };
  event: { findUnique: jest.Mock };
};

const deliver = jest.fn();
const artist: JwtUser = { sub: "artist-user-1", email: "dj@example.com", role: "artist" };

const service = () =>
  new DjBookingService(
    { deliver } as unknown as NotificationsService,
    { get: () => undefined } as unknown as ConfigService,
  );

function event(overrides: Record<string, unknown> = {}) {
  return {
    id: "event-1",
    title: "Frequency",
    promoterId: "promoter-1",
    orgId: "org-1",
    status: "approved",
    date: new Date("2099-03-13T18:00:00.000Z"),
    ...overrides,
  };
}

beforeEach(() => {
  db.artistProfile.findUnique.mockReset().mockResolvedValue({ id: "artist-1", stageName: "REFRAKT" });
  db.artistBooking.findFirst.mockReset().mockResolvedValue(null);
  db.artistBooking.create.mockReset().mockResolvedValue({
    id: "booking-1",
    status: "pending",
    artist: { stageName: "REFRAKT" },
  });
  db.artistBlackout.findFirst.mockReset().mockResolvedValue(null);
  db.event.findUnique.mockReset().mockResolvedValue(event());
  deliver.mockReset();
});

describe("DjBookingService.apply — event-level", () => {
  it("applies for the event with no slot, time or fee", async () => {
    const source = event();
    db.event.findUnique.mockResolvedValue(source);

    const result = await service().apply(artist, { eventId: "event-1" });

    expect(db.artistBooking.create).toHaveBeenCalledWith({
      data: {
        eventId: "event-1",
        artistId: "artist-1",
        orgId: "org-1",
        startAt: source.date,
        endAt: new Date(source.date.getTime() + 6 * 60 * 60 * 1000),
        performanceFee: 0,
        appliedAt: expect.any(Date),
        status: "pending",
      },
      include: { artist: { include: { user: { select: { email: true, name: true } } } } },
    });
    expect(result).toMatchObject({ id: "booking-1", status: "pending" });
    expect(deliver).toHaveBeenCalledWith(
      ["promoter-1"],
      expect.objectContaining({
        kind: "application",
        body: expect.stringContaining("Allocate a time slot"),
      }),
    );
  });

  it("does not accept a slot on the application", async () => {
    await service().apply(artist, { eventId: "event-1", slotId: "slot-1" } as { eventId: string });

    const data = db.artistBooking.create.mock.calls[0][0].data;
    expect(data).not.toHaveProperty("slotId");
    expect(data).not.toHaveProperty("slot");
  });

  it("needs an event", async () => {
    await expect(service().apply(artist, {})).rejects.toThrow(/eventId is required/i);
    expect(db.artistBooking.create).not.toHaveBeenCalled();
  });

  it("refuses an event that is not taking applications", async () => {
    db.event.findUnique.mockResolvedValue(event({ status: "pending_venue_approval" }));

    await expect(service().apply(artist, { eventId: "event-1" })).rejects.toThrow(
      /not taking applications/i,
    );
    expect(db.artistBooking.create).not.toHaveBeenCalled();
  });

  it("refuses an event that has already started", async () => {
    db.event.findUnique.mockResolvedValue(event({ date: new Date("2000-01-01T20:00:00.000Z") }));

    await expect(service().apply(artist, { eventId: "event-1" })).rejects.toThrow(
      /already started/i,
    );
    expect(db.artistBooking.create).not.toHaveBeenCalled();
  });

  it("refuses a day the artist has blocked out", async () => {
    db.artistBlackout.findFirst.mockResolvedValue({ id: "blackout-1", reason: "Already booked" });

    await expect(service().apply(artist, { eventId: "event-1" })).rejects.toThrow(
      /unavailable \(Already booked\)/i,
    );
    expect(db.artistBooking.create).not.toHaveBeenCalled();
  });

  it("allows only one application per event", async () => {
    db.artistBooking.findFirst.mockResolvedValue({ id: "existing-booking" });

    await expect(service().apply(artist, { eventId: "event-1" })).rejects.toThrow(
      /already have an application/i,
    );
    expect(db.artistBooking.create).not.toHaveBeenCalled();
  });

  it("needs an artist profile first", async () => {
    db.artistProfile.findUnique.mockResolvedValue(null);

    await expect(service().apply(artist, { eventId: "event-1" })).rejects.toThrow(
      /artist profile first/i,
    );
    expect(db.artistBooking.create).not.toHaveBeenCalled();
  });
});
