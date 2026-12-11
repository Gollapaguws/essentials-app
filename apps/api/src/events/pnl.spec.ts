import { calculatePnl, type PnlInput } from "./pnl";

function night(over: Partial<PnlInput> = {}): PnlInput {
  return {
    capacity: 250,
    promoterSplitPct: 80,
    venueFixedFee: 3500,
    tiers: [
      { price: 100, allocatedQty: 100, soldQty: 60 },
      { price: 150, allocatedQty: 100, soldQty: 40 },
    ],
    artistFees: 4455,
    doorFees: 0,
    expenses: [{ amount: 1200 }, { amount: 800 }],
    comps: 14,
    ...over,
  };
}

describe("calculatePnl", () => {
  it("splits gross sales with the venue and subtracts every cost", () => {
    // 60 × 100 + 40 × 150 = 12 000; the venue takes 20% = 2 400.
    const pnl = calculatePnl(night());

    expect(pnl.grossTicketSales).toBe(12_000);
    expect(pnl.venueCut).toBe(2_400);
    expect(pnl.promoterGross).toBe(9_600);
    expect(pnl.otherExpenses).toBe(2_000);
    expect(pnl.totalCosts).toBe(3_500 + 4_455 + 2_000);
    expect(pnl.netProfit).toBe(9_600 - 9_955);
    expect(pnl.totalTicketsSold).toBe(100);
    expect(pnl.totalAllocated).toBe(200);
    expect(pnl.capacityFillPct).toBe(40);
    expect(pnl.comps).toBe(14);
  });

  it("prices break-even off the blended ticket and the promoter's share", () => {
    // Blended price 120; the promoter keeps 80% = 96 per ticket.
    const pnl = calculatePnl(night());

    expect(pnl.avgTicketPrice).toBe(120);
    expect(pnl.netYieldPerTicket).toBe(96);
    expect(pnl.breakEvenTickets).toBe(Math.ceil(9_955 / 96));
  });

  it("falls back to the allocation when nothing has sold yet", () => {
    const pnl = calculatePnl(
      night({
        tiers: [
          { price: 100, allocatedQty: 50, soldQty: 0 },
          { price: 200, allocatedQty: 50, soldQty: 0 },
        ],
      }),
    );

    expect(pnl.grossTicketSales).toBe(0);
    expect(pnl.avgTicketPrice).toBe(150);
    expect(pnl.netYieldPerTicket).toBe(120);
    expect(pnl.breakEvenTickets).toBe(Math.ceil(9_955 / 120));
  });

  it("reports no break-even instead of dividing by a zero price", () => {
    const pnl = calculatePnl(
      night({
        tiers: [{ price: 0, allocatedQty: 100, soldQty: 20 }],
        artistFees: 0,
        expenses: [],
        venueFixedFee: 1_000,
      }),
    );

    expect(pnl.avgTicketPrice).toBe(0);
    expect(pnl.netYieldPerTicket).toBe(0);
    expect(pnl.breakEvenTickets).toBe(0);
    expect(pnl.netProfit).toBe(-1_000);
  });

  it("clamps a split outside 0–100 rather than paying out a negative share", () => {
    const pnl = calculatePnl(night({ promoterSplitPct: 140 }));

    expect(pnl.venueCut).toBe(0);
    expect(pnl.promoterGross).toBe(pnl.grossTicketSales);
  });

  it("calls a sold-out night a 100% fill and reports margin", () => {
    const pnl = calculatePnl(
      night({
        tiers: [{ price: 100, allocatedQty: 250, soldQty: 250 }],
        artistFees: 0,
        expenses: [],
        venueFixedFee: 0,
      }),
    );

    expect(pnl.capacityFillPct).toBe(100);
    expect(pnl.netProfit).toBe(20_000);
    expect(pnl.marginPct).toBe(80);
  });

  it("has no margin to report on a night that sold nothing", () => {
    const pnl = calculatePnl(night({ tiers: [{ price: 100, allocatedQty: 100, soldQty: 0 }] }));

    expect(pnl.marginPct).toBe(0);
    expect(pnl.netProfit).toBe(-9_955);
  });
});
