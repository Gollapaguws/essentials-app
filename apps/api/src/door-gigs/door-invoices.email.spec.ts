import { ForbiddenException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { prisma } from "@essentials/db";
import { DoorGigsService } from "./door-gigs.service";
import type { NotificationsService } from "../notifications/notifications.service";
import type { ArtistsService } from "../artists/artists.service";
import type { AccountMailService } from "../account-mail/account-mail.service";
import type { JwtUser } from "../common/roles.guard";

jest.mock("@essentials/db", () => ({
  prisma: {
    doorInvoice: { findUnique: jest.fn(), update: jest.fn() },
    membership: { findFirst: jest.fn() },
  },
}));

const db = prisma as unknown as {
  doorInvoice: { findUnique: jest.Mock; update: jest.Mock };
  membership: { findFirst: jest.Mock };
};
const sendMessage = jest.fn();
const deliver = jest.fn();
const promoter: JwtUser = { sub: "promoter-1", email: "promoter@example.com", role: "promoter" };

const service = () =>
  new DoorGigsService(
    { deliver } as unknown as NotificationsService,
    {} as unknown as ArtistsService,
    { get: () => undefined } as unknown as ConfigService,
    { sendMessage } as unknown as AccountMailService,
  );

function invoice(over: Record<string, unknown> = {}) {
  return {
    id: "door-inv-1",
    number: "ESS-D-2027-DEF456",
    status: "sent",
    total: 495,
    items: [{ label: "Door shift: Late Shift", amount: 495 }],
    profile: {
      userId: "door-user-1",
      bankAccountHolder: "Nomsa Dlamini",
      bankName: "Capitec",
      bankAccountNumber: "123456789",
      bankBranchCode: "470010",
      bankAccountType: "savings",
      user: { name: "Nomsa", email: "door@example.com" },
    },
    venue: { name: "The Vault", manager: { email: "venue@example.com" } },
    booking: {
      event: {
        title: "Late Shift",
        date: new Date("2027-04-01T20:00:00.000Z"),
        promoterId: "promoter-1",
        promoter: { email: "promoter@example.com", role: "promoter" },
      },
    },
    ...over,
  };
}

beforeEach(() => {
  db.doorInvoice.findUnique.mockReset().mockResolvedValue(invoice());
  db.doorInvoice.update.mockReset().mockResolvedValue({});
  db.membership.findFirst.mockReset().mockResolvedValue(null);
  sendMessage.mockReset().mockResolvedValue(true);
  deliver.mockReset().mockResolvedValue({ delivered: 0, channels: { inapp: 1, telegram: 0 } });
});

describe("DoorGigsService.markInvoicePaid", () => {
  it("records the venue's payment for the promoter's door invoice", async () => {
    const result = await service().markInvoicePaid(promoter, "door-inv-1");

    expect(result).toEqual({ ok: true, status: "paid" });
    expect(db.doorInvoice.update).toHaveBeenCalledWith({
      where: { id: "door-inv-1" },
      data: { status: "paid" },
    });
  });

  it("tells the door host on the bell and Telegram that the invoice is paid", async () => {
    await service().markInvoicePaid(promoter, "door-inv-1");

    expect(deliver).toHaveBeenCalledWith(
      ["door-user-1"],
      expect.objectContaining({
        kind: "invoice",
        title: "Door invoice paid — Late Shift",
        body: expect.stringContaining("ESS-D-2027-DEF456"),
        channels: ["inapp", "telegram"],
      }),
    );
  });

  it("still records the payment when the door host cannot be notified", async () => {
    deliver.mockRejectedValue(new Error("telegram down"));

    await expect(service().markInvoicePaid(promoter, "door-inv-1")).resolves.toEqual({
      ok: true,
      status: "paid",
    });
    expect(db.doorInvoice.update).toHaveBeenCalled();
  });

  it("is a no-op when the door invoice is already paid", async () => {
    db.doorInvoice.findUnique.mockResolvedValue(invoice({ status: "paid" }));

    const result = await service().markInvoicePaid(promoter, "door-inv-1");

    expect(result).toMatchObject({ ok: true, status: "paid", idempotent: true });
    expect(db.doorInvoice.update).not.toHaveBeenCalled();
    expect(deliver).not.toHaveBeenCalled();
  });

  it("keeps a promoter out of another promoter's door invoice", async () => {
    await expect(
      service().markInvoicePaid({ ...promoter, sub: "promoter-2" }, "door-inv-1"),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(db.doorInvoice.update).not.toHaveBeenCalled();
  });
});

describe("DoorGigsService.emailInvoice", () => {
  it("sends the door invoice to the venue manager by default", async () => {
    const result = await service().emailInvoice(promoter, "door-inv-1");

    expect(result).toEqual({ sent: true, to: "promoter@example.com" });
    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "promoter@example.com",
        subject: expect.stringContaining("ESS-D-2027-DEF456"),
        text: expect.stringContaining("Door invoice"),
      }),
    );
  });

  it("uses the address the promoter types", async () => {
    await service().emailInvoice(promoter, "door-inv-1", "books@example.com");

    expect(sendMessage).toHaveBeenCalledWith(expect.objectContaining({ to: "books@example.com" }));
  });

  it("keeps a promoter out of another promoter's door invoice", async () => {
    await expect(
      service().emailInvoice({ ...promoter, sub: "promoter-2" }, "door-inv-1"),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(sendMessage).not.toHaveBeenCalled();
  });
});

describe("DoorGigsService.renderInvoice for promoters", () => {
  it("lets a promoter print a door invoice for their night", async () => {
    const html = await service().renderInvoice(promoter, "door-inv-1");

    expect(html).toContain("ESS-D-2027-DEF456");
    expect(html).toContain("Door invoice");
  });

  it("refuses a promoter who does not run that night", async () => {
    await expect(
      service().renderInvoice({ ...promoter, sub: "promoter-2" }, "door-inv-1"),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
