import { describe, expect, it } from "vitest";
import type { ManagedEventRow } from "@essentials/api-client";
import { planFromEvent, slotFee, validatePlan, type SlotPlanForm } from "./slotPlan";

const row = (overrides: Partial<ManagedEventRow> = {}): ManagedEventRow => ({
  id: "e1",
  title: "Amapiano Sunrise",
  date: "2026-12-05T00:00:00.000Z",
  status: "approved",
  capacity: 250,
  venueId: "v1",
  venue: { name: "The Warehouse" },
  budget: 10000,
  djFeePerHour: 500,
  slotCount: 10,
  slotMinutes: null,
  slotStartMinute: null,
  slots: [],
  committed: 0,
  ...overrides,
});

const plan = (overrides: Partial<SlotPlanForm> = {}): SlotPlanForm => ({
  djFeePerHour: 500,
  budget: 10000,
  ...overrides,
});

describe("planFromEvent", () => {
  it("seeds the hourly rate and the budget", () => {
    expect(planFromEvent(row())).toEqual(plan());
  });

  it("keeps a deliberate free rate at 0", () => {
    expect(planFromEvent(row({ djFeePerHour: 0 })).djFeePerHour).toBe(0);
  });
});

describe("slotFee", () => {
  it("pays the hourly rate for the set's length", () => {
    expect(slotFee(450, 90)).toBe(675);
    expect(slotFee(500, 60)).toBe(500);
  });

  it("rounds to whole rand, as the API does", () => {
    expect(slotFee(100, 50)).toBe(83);
    expect(slotFee(0, 60)).toBe(0);
  });
});

describe("validatePlan", () => {
  it("accepts a free gig and normal money", () => {
    expect(validatePlan(plan())).toEqual({});
    expect(validatePlan(plan({ djFeePerHour: 0, budget: 0 }))).toEqual({});
  });

  it("rejects negative money", () => {
    expect(validatePlan(plan({ djFeePerHour: -1 })).djFeePerHour).toBeDefined();
    expect(validatePlan(plan({ budget: -1 })).budget).toBeDefined();
  });
});
