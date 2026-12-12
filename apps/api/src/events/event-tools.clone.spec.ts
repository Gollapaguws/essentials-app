import { EventToolsService } from "./event-tools.service";
import { prisma } from "@essentials/db";
import type { JwtUser } from "../common/roles.guard";

jest.mock("@essentials/db", () => ({
  prisma: {
    event: { findUnique: jest.fn(), create: jest.fn() },
    eventGroupChat: { findUnique: jest.fn(), create: jest.fn() },
    promoterNightArc: { findUnique: jest.fn() },
  },
}));

const db = prisma as unknown as {
  event: { findUnique: jest.Mock; create: jest.Mock };
  eventGroupChat: { findUnique: jest.Mock; create: jest.Mock };
  promoterNightArc: { findUnique: jest.Mock };
};

const promoter: JwtUser = { sub: "promoter-1", email: "p@example.com", role: "promoter" };

function event(over: Record<string, unknown> = {}) {
  return {
    id: "event-1",
    venueId: "venue-1",
    promoterId: "promoter-1",
    title: "Deep End",
    description: "Amapiano until late",
    date: new Date("2027-03-13T00:00:00.000Z"),
    lineup: [],
    capacity: 300,
    dressCode: null,
    ticketUrl: null,
    status: "approved",
    revenueSplitPromoterPct: 50,
    venueFixedFee: 2500,
    genres: [],
    djFeePerHour: 495,
    budget: 1200,
    slotCount: 3,
    slotMinutes: 60,
    slotStartMinute: 1200,
    ticketTiers: [],
    expenses: [],
    checklist: [],
    ...over,
  };
}

beforeEach(() => {
  db.event.findUnique.mockReset().mockResolvedValue(event());
  db.promoterNightArc.findUnique.mockReset().mockResolvedValue(null);
  db.event.create.mockReset().mockImplementation(({ data }) => ({ id: "event-2", ...data }));
  db.eventGroupChat.findUnique.mockReset().mockResolvedValue(null);
  db.eventGroupChat.create.mockReset().mockResolvedValue({ id: "chat-1" });
});

describe("EventToolsService.clone", () => {
  it("carries the hourly fee and budget, and starts with empty slots", async () => {
    await new EventToolsService().clone(promoter, "event-1");

    const data = db.event.create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      djFeePerHour: 495,
      budget: 1200,
      slotCount: 10,
      slotMinutes: null,
      slotStartMinute: null,
    });
    // No timed plan travels with the copy; times are set at confirmation.
    expect(data.slots).toBeUndefined();
    expect(data.date.toISOString()).toBe("2027-03-20T00:00:00.000Z");
  });

  it("turns one night into a weekly run", async () => {
    const result = await new EventToolsService().repeat(promoter, "event-1", 3);

    expect(result.created).toBe(3);
    expect(db.event.create).toHaveBeenCalledTimes(3);
    const dates = db.event.create.mock.calls.map((c) => c[0].data.date.toISOString());
    expect(dates).toEqual([
      "2027-03-20T00:00:00.000Z",
      "2027-03-27T00:00:00.000Z",
      "2027-04-03T00:00:00.000Z",
    ]);
    expect(db.event.create.mock.calls[0][0].data.slotCount).toBe(10);
    expect(db.event.create.mock.calls[0][0].data.slots).toBeUndefined();
  });

  it("refuses a repeat outside 1–12 weeks", async () => {
    await expect(new EventToolsService().repeat(promoter, "event-1", 0)).rejects.toThrow(/1 and 12/);
    await expect(new EventToolsService().repeat(promoter, "event-1", 13)).rejects.toThrow(/1 and 12/);
    expect(db.event.create).not.toHaveBeenCalled();
  });

  it("carries the ticket bands at their prices but with nothing sold", async () => {
    db.event.findUnique.mockResolvedValue(
      event({
        ticketTiers: [
          { name: "Early", price: 80, allocatedQty: 100, soldQty: 100, sortOrder: 0 },
          { name: "Door", price: 120, allocatedQty: 200, soldQty: 140, sortOrder: 1 },
        ],
      }),
    );

    await new EventToolsService().clone(promoter, "event-1");

    const data = db.event.create.mock.calls[0][0].data;
    expect(data.ticketTiers.create).toEqual([
      { name: "Early", price: 80, allocatedQty: 100, soldQty: 0, sortOrder: 0 },
      { name: "Door", price: 120, allocatedQty: 200, soldQty: 0, sortOrder: 1 },
    ]);
  });

  it("carries the itemised costs and checklist as still open", async () => {
    db.event.findUnique.mockResolvedValue(
      event({
        expenses: [
          { category: "Marketing & Ads", label: "Flyers", amount: 1200 },
          { category: "Sound", label: "Extra sub", amount: 800 },
        ],
        checklist: [
          { phase: "venue_and_tech", task: "Confirm sound check", sortOrder: 0 },
          { phase: "night_of_execution", task: "Brief door staff", sortOrder: 0 },
        ],
      }),
    );

    await new EventToolsService().clone(promoter, "event-1");

    const data = db.event.create.mock.calls[0][0].data;
    expect(data.expenses.create).toEqual([
      { category: "Marketing & Ads", label: "Flyers", amount: 1200, paid: false },
      { category: "Sound", label: "Extra sub", amount: 800, paid: false },
    ]);
    expect(data.checklist.create).toEqual([
      { phase: "venue_and_tech", task: "Confirm sound check", completed: false, sortOrder: 0 },
      { phase: "night_of_execution", task: "Brief door staff", completed: false, sortOrder: 0 },
    ]);
  });

  it("gives every night of a weekly run the same plan", async () => {
    db.event.findUnique.mockResolvedValue(
      event({
        ticketTiers: [{ name: "Door", price: 120, allocatedQty: 200, soldQty: 140, sortOrder: 0 }],
        checklist: [{ phase: "venue_and_tech", task: "Confirm sound check", sortOrder: 0 }],
      }),
    );

    await new EventToolsService().repeat(promoter, "event-1", 3);

    // The source is read once, not once per copy.
    expect(db.event.findUnique).toHaveBeenCalledTimes(1);
    for (const call of db.event.create.mock.calls) {
      expect(call[0].data.ticketTiers.create).toHaveLength(1);
      expect(call[0].data.checklist.create).toHaveLength(1);
    }
  });

  it("leaves the copy without plan rows when the source has none", async () => {
    await new EventToolsService().clone(promoter, "event-1");

    const data = db.event.create.mock.calls[0][0].data;
    expect(data.ticketTiers).toBeUndefined();
    expect(data.expenses).toBeUndefined();
    expect(data.checklist).toBeUndefined();
  });

  it("does not copy a legacy timed plan either", async () => {
    db.event.findUnique.mockResolvedValue(
      event({ slotCount: null, slotMinutes: null, slotStartMinute: null }),
    );

    await new EventToolsService().clone(promoter, "event-1");

    const data = db.event.create.mock.calls[0][0].data;
    expect(data.slotCount).toBe(10);
    expect(data.slots).toBeUndefined();
  });
});
