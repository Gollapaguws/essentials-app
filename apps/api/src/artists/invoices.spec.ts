import { BadRequestException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { prisma } from "@essentials/db";
import { InvoicesService } from "./invoices.service";
import type { NotificationsService } from "../notifications/notifications.service";
import type { AccountMailService } from "../account-mail/account-mail.service";
import type { JwtUser } from "../common/roles.guard";

jest.mock("@essentials/db", () => ({
  prisma: {
    artistProfile: { findUnique: jest.fn() },
    artistBooking: { findMany: jest.fn(), update: jest.fn() },
    invoice: { create: jest.fn(), findUnique: jest.fn() },
    $transaction: jest.fn(),
  },
  InvoiceStatus: { draft: "draft", sent: "sent", paid: "paid", overdue: "overdue" },
  PaymentStatus: { pending: "pending", paid: "paid", failed: "failed" },
}));

const profiles = (prisma as unknown as { artistProfile: { findUnique: jest.Mock } }).artistProfile;
const bookings = (prisma as unknown as {
  artistBooking: { findMany: jest.Mock; update: jest.Mock };
}).artistBooking;
const invoices = (prisma as unknown as { invoice: { create: jest.Mock; findUnique: jest.Mock } }).invoice;
const transaction = (prisma as unknown as { $transaction: jest.Mock }).$transaction;

const artist: JwtUser = { sub: "user-1", email: "dj@example.com", role: "artist" };

function service() {
  return new InvoicesService(
    { get: () => undefined } as unknown as ConfigService,
    { deliver: jest.fn() } as unknown as NotificationsService,
    { sendMessage: jest.fn().mockResolvedValue(true) } as unknown as AccountMailService,
  );
}

function completed(over: Record<string, unknown> = {}) {
  return {
    id: "booking-1",
    performanceFee: 750,
    startAt: new Date("2027-03-13T20:00:00.000Z"),
    endAt: new Date("2027-03-13T21:30:00.000Z"),
    event: {
      venueId: "venue-1",
      title: "Deep End",
      venue: {
        name: "The Vault",
        address: "12 Long Street, Cape Town",
        lat: -33.9321,
        lng: 18.8602,
      },
    },
    ...over,
  };
}

const home = {
  homeAddress: "1 Home Road, Cape Town",
  homeLat: -33.9249,
  homeLng: 18.4241,
};

const bank = {
  bankAccountHolder: "Nandi Mokoena",
  bankName: "Capitec",
  bankAccountNumber: "1234567890",
  bankBranchCode: "470010",
  bankAccountType: "Savings",
};

beforeEach(() => {
  profiles.findUnique.mockReset();
  bookings.findMany.mockReset();
  invoices.create.mockReset();
  invoices.findUnique.mockReset();
  bookings.update.mockReset().mockResolvedValue({});
  transaction.mockReset().mockImplementation(async (ops: Promise<unknown>[]) => Promise.all(ops));
  profiles.findUnique.mockResolvedValue({
    id: "artist-1",
    stageName: "Nandi",
    travelRatePerKm: 4.95,
    ...home,
    ...bank,
  });
  invoices.create.mockImplementation(({ data }) => Promise.resolve({ id: "inv-1", ...data }));
});

describe("InvoicesService.generate", () => {
  it("only bills completed, uninvoiced gigs", async () => {
    bookings.findMany.mockResolvedValue([completed()]);

    await service().generate(artist);

    expect(bookings.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ status: "completed", invoice: { is: null } }),
      }),
    );
  });

  it("invoices only the performance fee, with no travel entry", async () => {
    bookings.findMany.mockResolvedValue([completed()]);

    await service().generate(artist, ["booking-1"]);

    const data = invoices.create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      artistId: "artist-1",
      bookingId: "booking-1",
      venueId: "venue-1",
      total: 750,
      status: "sent",
    });
    expect(data.items.create).toEqual([
      { label: expect.stringContaining("1.5h performance"), amount: 750 },
    ]);
    expect(JSON.stringify(data.items.create)).not.toMatch(/travel/i);
    expect(bookings.update).not.toHaveBeenCalled();
  });

  it("does not need a home base or venue coordinates to invoice", async () => {
    profiles.findUnique.mockResolvedValue({
      id: "artist-1",
      stageName: "Nandi",
      travelRatePerKm: 4.95,
      homeAddress: null,
      homeLat: null,
      homeLng: null,
      ...bank,
    });
    bookings.findMany.mockResolvedValue([
      completed({ event: { ...completed().event, venue: { name: "The Vault", lat: null, lng: null } } }),
    ]);

    await expect(service().generate(artist)).resolves.toBeDefined();
    expect(invoices.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ total: 750 }) }),
    );
  });

  it("refuses to bundle gigs: each venue pays for its own night", async () => {
    await expect(service().generate(artist, ["a", "b"])).rejects.toBeInstanceOf(BadRequestException);
    expect(bookings.findMany).not.toHaveBeenCalled();
  });

  it("explains the completion gate when nothing is billable", async () => {
    bookings.findMany.mockResolvedValue([]);

    await expect(service().generate(artist)).rejects.toThrow(/promoter confirms a gig was played/);
  });

  it("refuses an unpaid (free) gig", async () => {
    bookings.findMany.mockResolvedValue([completed({ performanceFee: 0 })]);

    await expect(service().generate(artist)).rejects.toThrow(/unpaid/);
    expect(invoices.create).not.toHaveBeenCalled();
  });

  it("refuses to invoice until the DJ has a complete bank account", async () => {
    profiles.findUnique.mockResolvedValue({
      id: "artist-1",
      stageName: "Nandi",
      travelRatePerKm: 4.95,
      ...bank,
      bankBranchCode: "  ",
    });

    await expect(service().generate(artist)).rejects.toThrow(/bank account details.*branch code/i);
    expect(bookings.findMany).not.toHaveBeenCalled();
    expect(invoices.create).not.toHaveBeenCalled();
  });
});

describe("InvoicesService.renderHtml", () => {
  it("prints the artist's bank account on the invoice", async () => {
    invoices.findUnique.mockResolvedValue({
      id: "inv-1",
      number: "ESS-2027-ABC123",
      status: "sent",
      total: 750,
      items: [{ label: "Deep End — performance", amount: 750 }],
      venue: { name: "The Vault", address: "12 Long Street, Cape Town" },
      artist: {
        stageName: "Nandi",
        user: { name: "Nandi M", email: "dj@example.com" },
        ...bank,
      },
    });

    const html = await service().renderHtml(artist, "inv-1");

    expect(html).toContain("Payment details");
    expect(html).toContain("Account holder:</strong> Nandi Mokoena");
    expect(html).toContain("Bank:</strong> Capitec");
    expect(html).toContain("Account number:</strong> 1234567890");
    expect(html).toContain("Branch code:</strong> 470010");
    expect(html).toContain("Please quote ESS-2027-ABC123 as the reference");
  });
});
