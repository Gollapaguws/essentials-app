import { ForbiddenException } from "@nestjs/common";
import { prisma } from "@essentials/db";
import { PaymentsService } from "./payments.service";

jest.mock("@essentials/db", () => ({
  prisma: { invoice: { findUnique: jest.fn() } },
  PaymentStatus: { pending: "pending", paid: "paid" },
  InvoiceStatus: { paid: "paid", sent: "sent" },
}));

const db = prisma as unknown as { invoice: { findUnique: jest.Mock } };

const config = { get: () => undefined } as never;

beforeEach(() => {
  jest.clearAllMocks();
  db.invoice.findUnique.mockResolvedValue(null);
});

describe("PaymentsService.checkout", () => {
  it("refuses an invoice paid to a different account that shares the email address", async () => {
    // An address can be recycled or re-invited; it is not an identity.
    db.invoice.findUnique.mockResolvedValue({
      id: "inv-1",
      status: "sent",
      total: 1000,
      number: "INV-1",
      artist: { userId: "someone-else", stageName: "DJ", user: { email: "same@example.com" } },
      payments: [],
    });

    await expect(
      new PaymentsService(config).checkout(
        { sub: "me", email: "same@example.com", role: "artist" } as never,
        "inv-1",
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
