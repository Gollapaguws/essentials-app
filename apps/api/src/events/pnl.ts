/**
 * The promoter's profit and loss for one night.
 *
 * The door and the costs are recorded in different places — ticket tiers and
 * guest lists on the event, DJ fees on bookings, expenses in their own table —
 * so the arithmetic lives here, in a pure function both the API and its tests
 * can call. Money is whole currency units, like every other amount in the
 * schema; percentages are whole numbers where the input is whole (the venue
 * split) and derived figures are rounded once, at the end.
 */

export interface PnlTierInput {
  price: number;
  allocatedQty: number;
  soldQty: number;
}

export interface PnlInput {
  /** The room's capacity, for the fill percentage. */
  capacity: number;
  /** `Event.revenueSplitPromoterPct` — the promoter's share of gross ticket sales. */
  promoterSplitPct: number;
  /** Flat venue charge (sound, security, dry hire) on top of the door split. */
  venueFixedFee: number;
  tiers: PnlTierInput[];
  /** Confirmed and completed DJ fees. */
  artistFees: number;
  /** Confirmed and completed door hosts. */
  doorFees: number;
  expenses: { amount: number }[];
  /** Guest-list heads, the night's comps. */
  comps: number;
}

export interface PnlSummary {
  totalTicketsSold: number;
  totalAllocated: number;
  capacityFillPct: number;
  grossTicketSales: number;
  /** The venue's share: gross minus the promoter's cut. */
  venueCut: number;
  promoterGross: number;
  artistFees: number;
  doorFees: number;
  venueFixedFee: number;
  otherExpenses: number;
  totalCosts: number;
  netProfit: number;
  /** Blended price of a ticket, sold price first, allocation second. */
  avgTicketPrice: number;
  /** What one ticket keeps for the promoter after the venue's cut. */
  netYieldPerTicket: number;
  /** Tickets that must sell at the blended price to cover every cost. */
  breakEvenTickets: number;
  /** Gross margin: net profit as a percentage of gross ticket sales. */
  marginPct: number;
  comps: number;
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

const money = (value: number) => Math.round(value);

const clampSplit = (pct: number) => Math.min(100, Math.max(0, Number.isFinite(pct) ? pct : 0));

/**
 * Cost, revenue and break-even for one night.
 *
 * Break-even uses the blended ticket price and the promoter's share of it, so
 * a night with a 20% door split and a R100 average ticket needs R80 of each
 * sale to go against its costs. A price of zero (a free night, or tiers that
 * have not been priced yet) yields zero break-even tickets rather than a
 * division by zero: there is no ticket sale that can cover the cost, and
 * reporting `Infinity` would be a worse lie than reporting nothing.
 */
export function calculatePnl(input: PnlInput): PnlSummary {
  const totalTicketsSold = sum(input.tiers.map((tier) => tier.soldQty));
  const totalAllocated = sum(input.tiers.map((tier) => tier.allocatedQty));
  const grossTicketSales = money(sum(input.tiers.map((tier) => tier.soldQty * tier.price)));

  const promoterSplitPct = clampSplit(input.promoterSplitPct);
  const venueCut = money((grossTicketSales * (100 - promoterSplitPct)) / 100);
  const promoterGross = grossTicketSales - venueCut;

  const artistFees = money(input.artistFees);
  const doorFees = money(input.doorFees);
  const venueFixedFee = money(input.venueFixedFee);
  const otherExpenses = money(sum(input.expenses.map((expense) => expense.amount)));
  const totalCosts = artistFees + doorFees + venueFixedFee + otherExpenses;
  const netProfit = promoterGross - totalCosts;

  // A sold-out night knows its real average; before the first sale, the tiers'
  // allocation is the best estimate of where the price will land.
  const allocatedValue = sum(input.tiers.map((tier) => tier.allocatedQty * tier.price));
  const avgTicketPrice =
    totalTicketsSold > 0
      ? grossTicketSales / totalTicketsSold
      : totalAllocated > 0
        ? allocatedValue / totalAllocated
        : 0;

  const netYieldPerTicket = (avgTicketPrice * promoterSplitPct) / 100;
  const breakEvenTickets =
    netYieldPerTicket > 0 ? Math.ceil(totalCosts / netYieldPerTicket) : 0;

  return {
    totalTicketsSold,
    totalAllocated,
    capacityFillPct:
      input.capacity > 0 ? Math.round((totalTicketsSold / input.capacity) * 100) : 0,
    grossTicketSales,
    venueCut,
    promoterGross,
    artistFees,
    doorFees,
    venueFixedFee,
    otherExpenses,
    totalCosts,
    netProfit,
    avgTicketPrice: Math.round(avgTicketPrice * 100) / 100,
    netYieldPerTicket: Math.round(netYieldPerTicket * 100) / 100,
    breakEvenTickets,
    marginPct:
      grossTicketSales > 0 ? Math.round((netProfit / grossTicketSales) * 100) : 0,
    comps: Math.max(0, Math.round(input.comps)),
  };
}
