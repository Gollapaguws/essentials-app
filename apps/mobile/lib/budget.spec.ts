import { describe, expect, it } from "vitest";
import type { BudgetNight } from "@essentials/api-client";
import { budgetState, slotFillLabel } from "./budget";

const night = (overrides: Partial<BudgetNight> = {}): Pick<BudgetNight, "budget" | "remaining" | "overBudget"> => ({
  budget: 10000,
  remaining: 5500,
  overBudget: false,
  ...overrides,
});

describe("budgetState", () => {
  it("treats a zero budget as no ceiling at all", () => {
    expect(budgetState(night({ budget: 0, remaining: null })).kind).toBe("unbudgeted");
    expect(budgetState(night({ budget: 0, remaining: null })).label).toBe("No ceiling set");
  });

  it("does not treat a spent ceiling as unbudgeted", () => {
    const state = budgetState(night({ budget: 5000, remaining: 0 }));
    expect(state.kind).toBe("within");
    expect(state.over).toBe(false);
  });

  it("follows the API's overBudget flag rather than recomputing it", () => {
    const state = budgetState(night({ budget: 4000, remaining: -500, overBudget: true }));
    expect(state.kind).toBe("over");
    expect(state.over).toBe(true);
    expect(state.label).toBe("Over budget");
  });

  it("falls back to unbudgeted when the API sends a ceiling without a remaining figure", () => {
    expect(budgetState(night({ budget: 10000, remaining: null })).kind).toBe("unbudgeted");
  });
});

describe("slotFillLabel", () => {
  it("reads confirmed over planned", () => {
    expect(slotFillLabel({ slots: 4, confirmedSlots: 2 })).toBe("2/4 filled");
    expect(slotFillLabel({ slots: 0, confirmedSlots: 0 })).toBe("0/0 filled");
  });
});
