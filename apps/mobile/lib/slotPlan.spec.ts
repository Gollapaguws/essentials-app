import { describe, expect, it } from "vitest";
import type { ManagedEventRow } from "@essentials/api-client";
import {
  hhmmFromMinute,
  minuteFromHhmm,
  planFromEvent,
  slotFee,
  validatePlan,
  validateSlotFee,
  type SlotPlanForm,
} from "./slotPlan";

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
  slotCount: 4,
  slotMinutes: 60,
  slotStartMinute: 1200,
  slots: [],
  committed: 0,
  ...overrides,
});

const plan = (overrides: Partial<SlotPlanForm> = {}): SlotPlanForm => ({
  djFeePerHour: 500,
  budget: 10000,
  slotCount: 4,
  slotMinutes: 60,
  slotStart: "20:00",
  ...overrides,
});

describe("hhmmFromMinute", () => {
  it("formats a minute-of-day without a timezone", () => {
    expect(hhmmFromMinute(1200)).toBe("20:00");
    expect(hhmmFromMinute(75)).toBe("01:15");
    expect(hhmmFromMinute(0)).toBe("00:00");
  });

  it("defaults to 20:00 when the night has no plan", () => {
    expect(hhmmFromMinute(null)).toBe("20:00");
    expect(hhmmFromMinute(undefined)).toBe("20:00");
  });

  it("clamps instead of rendering a 24h+ clock", () => {
    expect(hhmmFromMinute(1500)).toBe("23:59");
    expect(hhmmFromMinute(-5)).toBe("00:00");
  });
});

describe("minuteFromHhmm", () => {
  it("parses 24-hour times", () => {
    expect(minuteFromHhmm("20:00")).toBe(1200);
    expect(minuteFromHhmm("00:00")).toBe(0);
    expect(minuteFromHhmm(" 23:59 ")).toBe(1439);
  });

  it("rejects the forms the API rejects", () => {
    expect(minuteFromHhmm("7:00")).toBeNull();
    expect(minuteFromHhmm("24:00")).toBeNull();
    expect(minuteFromHhmm("20:60")).toBeNull();
    expect(minuteFromHhmm("8pm")).toBeNull();
  });
});

describe("planFromEvent", () => {
  it("keeps a planned night's own figures", () => {
    expect(planFromEvent(row())).toEqual(plan());
  });

  it("uses the dashboard defaults for a night with no plan", () => {
    expect(
      planFromEvent(row({ slotCount: null, slotMinutes: null, slotStartMinute: null, djFeePerHour: 0, budget: 0 })),
    ).toEqual(plan({ slotCount: 4, slotMinutes: 60, slotStart: "20:00", djFeePerHour: 500, budget: 0 }));
  });

  it("keeps a deliberate free rate at 0", () => {
    expect(planFromEvent(row({ djFeePerHour: 0 })).djFeePerHour).toBe(0);
  });
});

describe("slotFee", () => {
  it("pays the hourly rate for the slot's length", () => {
    expect(slotFee(450, 90)).toBe(675);
    expect(slotFee(500, 60)).toBe(500);
  });

  it("rounds to whole rand, as the API does", () => {
    expect(slotFee(100, 50)).toBe(83);
    expect(slotFee(0, 60)).toBe(0);
  });
});

describe("validatePlan", () => {
  it("accepts a plan inside every bound", () => {
    expect(validatePlan(plan())).toEqual({});
    expect(validatePlan(plan({ slotCount: 1, slotMinutes: 30, slotStart: "00:00" }))).toEqual({});
    expect(validatePlan(plan({ slotCount: 12, slotMinutes: 480, slotStart: "23:59" }))).toEqual({});
  });

  it("rejects the bounds the API rejects", () => {
    expect(validatePlan(plan({ slotCount: 0 })).slotCount).toBeDefined();
    expect(validatePlan(plan({ slotCount: 13 })).slotCount).toBeDefined();
    expect(validatePlan(plan({ slotMinutes: 29 })).slotMinutes).toBeDefined();
    expect(validatePlan(plan({ slotMinutes: 481 })).slotMinutes).toBeDefined();
    expect(validatePlan(plan({ slotStart: "8pm" })).slotStart).toBeDefined();
  });

  it("rejects negative money and accepts a free night", () => {
    expect(validatePlan(plan({ djFeePerHour: -1 })).djFeePerHour).toBeDefined();
    expect(validatePlan(plan({ budget: -1 })).budget).toBeDefined();
    expect(validatePlan(plan({ djFeePerHour: 0, budget: 0 }))).toEqual({});
  });

  it("rejects fractional counts the API would round", () => {
    expect(validatePlan(plan({ slotCount: 2.5 })).slotCount).toBeDefined();
    expect(validatePlan(plan({ slotMinutes: 60.5 })).slotMinutes).toBeDefined();
  });
});

describe("validateSlotFee", () => {
  it("accepts the smallest fee the API allows", () => {
    expect(validateSlotFee(1)).toBeNull();
    expect(validateSlotFee(450)).toBeNull();
  });

  it("rejects 0, negatives and fractions", () => {
    expect(validateSlotFee(0)).not.toBeNull();
    expect(validateSlotFee(-100)).not.toBeNull();
    expect(validateSlotFee(12.5)).not.toBeNull();
    expect(validateSlotFee(Number.NaN)).not.toBeNull();
  });
});
