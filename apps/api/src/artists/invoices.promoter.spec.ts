import { ForbiddenException, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import type { Response } from "express";
import { ConfigService } from "@nestjs/config";
import { prisma } from "@essentials/db";
import { InvoicesService } from "./invoices.service";
import type { NotificationsService } from "../notifications/notifications.service";
import type { AccountMailService } from "../account-mail/account-mail.service";
import type { JwtUser } from "../common/roles.guard";

jest.mock("@essentials/db", () => ({
  prisma: {
    invoice: { findMany: jest.fn(), findUnique: jest.fn(), update: jest.fn() },
    doorInvoice: { findMany: jest.fn() },
    membership: { findMany: jest.fn() },
  },
  InvoiceStatus: {},
  PaymentStatus: {},
}));

const db = prisma as unknown as {
  invoice: { findMany: jest.Mock; findUnique: jest.Mock; update: jest.Mock };
  doorInvoice: { findMany: jest.Mock };
  membership: { findMany: jest.Mock };
};
const sendMessage = jest.fn();
const deliver = jest.fn();
const promoter: JwtUser = { sub: "promoter-1", email: "promoter@example.com", role: "promoter" };

const service = () =>
  new InvoicesService(
    { get: () => undefined } as unknown as ConfigService,
    { deliver } as unknown as NotificationsService,
    { sendMessage } as unknown as AccountMailService,
  );

const bank = {
  bankAccountHolder: "Nandi Mokoena",
  bankName: "Capitec",
  bankAccountNumber: "1234567890",
  bankBranchCode: "470010",
  bankAccountType: "Savings",
};

function artistInvoice(over: Record<string, unknown> = {}) {
  return {
    id: "inv-1",
    number: "ESS-2027-ABC123",
    status: "sent",
    total: 750,
    items: [{ label: "Deep End — 1.5h performance", amount: 750 }],
    artist: { userId: "dj-user-1", stageName: "Nandi", user: { email: "dj@example.com" }, ...bank },
    venue: { name: "The Vault", manager: { email: "venue@example.com" } },
    booking: {
      startAt: new Date("2027-03-13T20:00:00.000Z"),
      event: {
        id: "event-deep",
        title: "Deep End",
        date: new Date("2027-03-13T20:00:00.000Z"),
        promoterId: "promoter-1",
        promoter: { email: "promoter@example.com", role: "promoter" },
      },
    },
    ...over,
  };
}

function doorInvoice(over: Record<string, unknown> = {}) {
  return {
    id: "door-inv-1",
    number: "ESS-D-2027-DEF456",
    status: "sent",
    total: 495,
    items: [{ label: "Door shift: Late Shift", amount: 495 }],
    profile: { user: { name: "Nomsa", email: "door@example.com" } },
    venue: { name: "The Vault", manager: { email: "venue@example.com" } },
    booking: {
      event: {
        id: "event-late",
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
  db.invoice.findMany.mockReset().mockResolvedValue([]);
  db.invoice.findUnique.mockReset();
  db.invoice.update.mockReset().mockResolvedValue({});
  db.doorInvoice.findMany.mockReset().mockResolvedValue([]);
  db.membership.findMany.mockReset().mockResolvedValue([]);
  sendMessage.mockReset().mockResolvedValue(true);
  deliver.mockReset().mockResolvedValue({ delivered: 0, channels: { inapp: 1, telegram: 0 } });
});

describe("InvoicesService.received", () => {
  it("lists DJ and door invoices for the promoter's own nights, newest night first", async () => {
    db.invoice.findMany.mockResolvedValue([artistInvoice()]);
    db.doorInvoice.findMany.mockResolvedValue([doorInvoice()]);

    const rows = await service().received(promoter);

    expect(db.invoice.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { orgId: null, booking: { event: { promoterId: "promoter-1" } } },
      }),
    );
    expect(db.doorInvoice.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { orgId: null, booking: { event: { promoterId: "promoter-1" } } },
      }),
    );
    expect(rows.map((row) => row.kind)).toEqual(["door", "artist"]);
    expect(rows[0]).toMatchObject({
      number: "ESS-D-2027-DEF456",
      from: "Nomsa",
      eventTitle: "Late Shift",
      payerEmail: "venue@example.com",
    });
    expect(rows[1]).toMatchObject({
      number: "ESS-2027-ABC123",
      from: "Nandi",
      total: 750,
      items: [{ label: "Deep End — 1.5h performance", amount: 750 }],
    });
  });

  it("scopes a workspace member to that workspace's invoices", async () => {
    await service().received({ ...promoter, orgId: "org-a" });

    expect(db.invoice.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          OR: [
            { orgId: "org-a" },
            { orgId: null, booking: { event: { promoterId: "promoter-1" } } },
          ],
        },
      }),
    );
  });

  it("gives an admin every invoice on the platform", async () => {
    await service().received({ ...promoter, role: "admin" });

    expect(db.invoice.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: {} }));
    expect(db.doorInvoice.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: {} }));
  });
});

describe("InvoicesService.markPaid", () => {
  it("records the venue's payment for the promoter's invoice", async () => {
    db.invoice.findUnique.mockResolvedValue(artistInvoice());

    const result = await service().markPaid(promoter, "inv-1");

    expect(result).toEqual({ ok: true, status: "paid" });
    expect(db.invoice.update).toHaveBeenCalledWith({
      where: { id: "inv-1" },
      data: { status: "paid" },
    });
  });

  it("tells the DJ on the bell and Telegram that the invoice is paid", async () => {
    db.invoice.findUnique.mockResolvedValue(artistInvoice());

    await service().markPaid(promoter, "inv-1");

    expect(deliver).toHaveBeenCalledWith(
      ["dj-user-1"],
      expect.objectContaining({
        kind: "invoice",
        title: "Invoice paid — Deep End",
        body: expect.stringContaining("ESS-2027-ABC123"),
        channels: ["inapp", "telegram"],
      }),
    );
  });

  it("still records the payment when the DJ cannot be notified", async () => {
    db.invoice.findUnique.mockResolvedValue(artistInvoice());
    deliver.mockRejectedValue(new Error("telegram down"));

    await expect(service().markPaid(promoter, "inv-1")).resolves.toEqual({ ok: true, status: "paid" });
    expect(db.invoice.update).toHaveBeenCalled();
  });

  it("is a no-op when the invoice is already paid", async () => {
    db.invoice.findUnique.mockResolvedValue(artistInvoice({ status: "paid" }));

    const result = await service().markPaid(promoter, "inv-1");

    expect(result).toMatchObject({ ok: true, status: "paid", idempotent: true });
    expect(db.invoice.update).not.toHaveBeenCalled();
    expect(deliver).not.toHaveBeenCalled();
  });

  it("keeps a promoter out of another promoter's invoice", async () => {
    db.invoice.findUnique.mockResolvedValue(artistInvoice());

    await expect(service().markPaid({ ...promoter, sub: "promoter-2" }, "inv-1")).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(db.invoice.update).not.toHaveBeenCalled();
  });
});

describe("InvoicesService.email", () => {
  it("emails the invoice to the promoter by default", async () => {
    db.invoice.findUnique.mockResolvedValue(artistInvoice());

    const result = await service().email(promoter, "inv-1");

    expect(result).toEqual({ sent: true, to: "promoter@example.com" });
    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "promoter@example.com",
        subject: expect.stringContaining("ESS-2027-ABC123"),
        text: expect.stringContaining("Total: R750"),
      }),
    );
  });

  it("uses the workspace promoter when an admin created the night", async () => {
    db.invoice.findUnique.mockResolvedValue(
      artistInvoice({
        orgId: "org-essentials",
        booking: {
          startAt: new Date("2027-03-13T20:00:00.000Z"),
          event: {
            id: "event-deep",
            title: "Deep End",
            date: new Date("2027-03-13T20:00:00.000Z"),
            promoterId: "admin-1",
            promoter: { email: "admin@example.com", role: "admin" },
          },
        },
      }),
    );
    db.membership.findMany.mockResolvedValue([
      { orgId: "org-essentials", user: { email: "curator@essentialsedm.com" } },
    ]);

    const result = await service().email({ ...promoter, orgId: "org-essentials" }, "inv-1");

    expect(result).toEqual({ sent: true, to: "curator@essentialsedm.com" });
  });

  it("sends to an address the promoter types instead", async () => {
    db.invoice.findUnique.mockResolvedValue(artistInvoice());

    await service().email(promoter, "inv-1", "books@example.com");

    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ to: "books@example.com" }),
    );
  });

  it("keeps a promoter out of another promoter's invoice", async () => {
    db.invoice.findUnique.mockResolvedValue(artistInvoice());

    await expect(service().email({ ...promoter, sub: "promoter-2" }, "inv-1")).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it("says so when the mail relay is down", async () => {
    db.invoice.findUnique.mockResolvedValue(artistInvoice());
    sendMessage.mockResolvedValue(false);

    await expect(service().email(promoter, "inv-1")).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});

describe("InvoicesService statement", () => {
  function response() {
    return { setHeader: jest.fn(), send: jest.fn() } as unknown as Response;
  }

  it("prints one statement with every invoice and the grand total", async () => {
    db.invoice.findMany.mockResolvedValue([artistInvoice()]);
    db.doorInvoice.findMany.mockResolvedValue([doorInvoice()]);

    const html = await service().renderStatement(promoter);

    expect(html).toContain("STATEMENT OF INVOICES");
    expect(html).toContain("ESS-2027-ABC123");
    expect(html).toContain("ESS-D-2027-DEF456");
    expect(html).toContain("Deep End — 1.5h performance");
    expect(html).toContain("STATEMENT TOTAL");
    expect(html).toContain("R1,245");
  });

  it("downloads the statement as a CSV with one row per invoice line", async () => {
    db.invoice.findMany.mockResolvedValue([artistInvoice()]);
    db.doorInvoice.findMany.mockResolvedValue([doorInvoice()]);
    const res = response();

    await service().statementCsv(promoter, res);

    expect(res.setHeader).toHaveBeenCalledWith("Content-Type", "text/csv; charset=utf-8");
    const body = (res.send as jest.Mock).mock.calls[0][0] as string;
    expect(body.split("\n")[0]).toBe(
      "date,invoice,type,from,from_email,event,venue,status,item,amount,invoice_total",
    );
    expect(body).toContain("ESS-2027-ABC123");
    expect(body).toContain("Deep End — 1.5h performance");
    expect(body).toContain("750");
  });

  it("emails the whole statement to the promoter by default", async () => {
    db.invoice.findMany.mockResolvedValue([artistInvoice()]);
    db.doorInvoice.findMany.mockResolvedValue([doorInvoice()]);

    const result = await service().emailStatement(promoter);

    expect(result).toMatchObject({ sent: true, to: "promoter@example.com", invoices: 2 });
    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "promoter@example.com",
        subject: expect.stringContaining("2 invoices"),
        text: expect.stringContaining("Statement total R1,245"),
        html: expect.stringContaining("STATEMENT OF INVOICES"),
      }),
    );
  });

  it("emails the statement to an address the promoter types", async () => {
    db.invoice.findMany.mockResolvedValue([artistInvoice()]);

    await service().emailStatement(promoter, "books@example.com");

    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ to: "books@example.com" }),
    );
  });

  it("prints a statement for one event only", async () => {
    db.invoice.findMany.mockResolvedValue([artistInvoice()]);
    db.doorInvoice.findMany.mockResolvedValue([doorInvoice()]);

    const html = await service().renderStatement(promoter, "event-deep");

    expect(html).toContain("Deep End");
    expect(html).toContain("ESS-2027-ABC123");
    expect(html).not.toContain("ESS-D-2027-DEF456");
    expect(html).toContain("R750");
    expect(html).not.toContain("R1,245");
  });

  it("refuses a statement for an event without invoices", async () => {
    db.invoice.findMany.mockResolvedValue([artistInvoice()]);

    await expect(service().renderStatement(promoter, "event-other")).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it("names the event in the CSV downloaded for it", async () => {
    db.invoice.findMany.mockResolvedValue([artistInvoice()]);
    db.doorInvoice.findMany.mockResolvedValue([doorInvoice()]);
    const res = response();

    await service().statementCsv(promoter, res, "event-deep");

    expect(res.setHeader).toHaveBeenCalledWith(
      "Content-Disposition",
      expect.stringContaining("statement-deep-end-"),
    );
    const body = (res.send as jest.Mock).mock.calls[0][0] as string;
    expect(body).toContain("ESS-2027-ABC123");
    expect(body).not.toContain("ESS-D-2027-DEF456");
  });

  it("emails one event's statement with that night's total", async () => {
    db.invoice.findMany.mockResolvedValue([artistInvoice()]);
    db.doorInvoice.findMany.mockResolvedValue([doorInvoice()]);

    const result = await service().emailStatement(promoter, undefined, "event-deep");

    expect(result).toMatchObject({ sent: true, invoices: 1, invoiced: 750 });
    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        subject: expect.stringContaining("Deep End"),
        text: expect.stringContaining("Statement total R750"),
      }),
    );
    const sent = sendMessage.mock.calls[0][0] as { text: string };
    expect(sent.text).not.toContain("ESS-D-2027-DEF456");
  });
});

describe("InvoicesService.renderHtml for promoters", () => {
  it("lets a promoter print an invoice for their night", async () => {
    db.invoice.findUnique.mockResolvedValue(artistInvoice());

    const html = await service().renderHtml(promoter, "inv-1");

    expect(html).toContain("ESS-2027-ABC123");
  });

  it("refuses a promoter who does not run that night", async () => {
    db.invoice.findUnique.mockResolvedValue(artistInvoice());

    await expect(
      service().renderHtml({ ...promoter, sub: "promoter-2" }, "inv-1"),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
