import { NotFoundException } from "@nestjs/common";
import { prisma } from "@essentials/db";
import { PnlService } from "./pnl.service";

jest.mock("@essentials/db", () => ({
  prisma: {
    $transaction: jest.fn(),
    event: { findUnique: jest.fn(), updateMany: jest.fn() },
    ticketTier: {
      findFirst: jest.fn(),
      create: jest.fn(),
      updateMany: jest.fn(),
      count: jest.fn(),
    },
  },
}));

const db = prisma as unknown as {
  $transaction: jest.Mock;
  event: { findUnique: jest.Mock; updateMany: jest.Mock };
  ticketTier: {
    findFirst: jest.Mock;
    create: jest.Mock;
    updateMany: jest.Mock;
    count: jest.Mock;
  };
};

const promoter = {
  sub: "user-1",
  email: "promoter@example.com",
  role: "promoter" as const,
  orgId: "org-1",
};

/**
 * `firstSaleAt` is the Phase 3 activation stamp: a night records when it first
 * sold, once, and later edits never move it.
 */
describe("PnlService first-sale stamp", () => {
  let service: PnlService;

  beforeEach(() => {
    jest.clearAllMocks();
    db.$transaction.mockImplementation((run: (tx: typeof db) => unknown) => run(db));
    db.event.findUnique.mockResolvedValue({
      promoterId: "user-1",
      orgId: "org-1",
      venue: { managerId: null },
    });
    db.ticketTier.findFirst.mockResolvedValue({ sortOrder: 0 });
    db.ticketTier.create.mockResolvedValue({ id: "tier-1" });
    db.ticketTier.updateMany.mockResolvedValue({ count: 1 });
    db.event.updateMany.mockResolvedValue({ count: 1 });

    service = new PnlService();
    jest.spyOn(service, "detail").mockResolvedValue({} as never);
  });

  it("does not stamp a night whose added tier has not sold", async () => {
    db.ticketTier.count.mockResolvedValue(0);

    await service.addTier(promoter, "event-1", { name: "Early", price: 100, allocatedQty: 50 });

    expect(db.ticketTier.create).toHaveBeenCalled();
    expect(db.event.updateMany).not.toHaveBeenCalled();
  });

  it("stamps a night whose added tier arrives already sold", async () => {
    db.ticketTier.count.mockResolvedValue(1);

    await service.addTier(promoter, "event-1", {
      name: "Door",
      price: 120,
      allocatedQty: 50,
      soldQty: 12,
    });

    expect(db.event.updateMany).toHaveBeenCalledWith({
      where: { id: "event-1", firstSaleAt: null },
      data: { firstSaleAt: expect.any(Date) },
    });
  });

  it("stamps when an edit takes a tier above zero", async () => {
    db.ticketTier.count.mockResolvedValue(3);

    await service.updateTier(promoter, "event-1", "tier-1", { soldQty: 3 });

    expect(db.event.updateMany).toHaveBeenCalledWith({
      where: { id: "event-1", firstSaleAt: null },
      data: { firstSaleAt: expect.any(Date) },
    });
  });

  it("keeps the first timestamp when a later edit sells more", async () => {
    db.ticketTier.count.mockResolvedValue(40);

    await service.updateTier(promoter, "event-1", "tier-1", { soldQty: 40 });

    // The null filter is the guarantee: an already-stamped night matches no row,
    // so the second write cannot move the date.
    const [{ where }] = db.event.updateMany.mock.calls[0];
    expect(where).toEqual({ id: "event-1", firstSaleAt: null });
  });

  it("does not stamp when the edit sets no quantity", async () => {
    await service.updateTier(promoter, "event-1", "tier-1", { price: 150 });

    expect(db.ticketTier.count).not.toHaveBeenCalled();
    expect(db.event.updateMany).not.toHaveBeenCalled();
  });

  it("does not stamp an edit that matches no tier", async () => {
    db.ticketTier.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      service.updateTier(promoter, "event-1", "missing", { soldQty: 5 }),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(db.ticketTier.count).not.toHaveBeenCalled();
    expect(db.event.updateMany).not.toHaveBeenCalled();
  });
});
