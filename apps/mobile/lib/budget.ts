/**
 * Budget state for a night, derived only from what `GET /events/budgets`
 * returned. `committed` is never recomputed here: the budgets endpoint sums
 * actual booking fees while the manage list sums slot fees, and the two differ
 * once a slot is re-priced or a door host is added.
 */
import type { BudgetNight } from "@essentials/api-client";

export type BudgetStateKind = "unbudgeted" | "over" | "within";

export interface BudgetState {
  kind: BudgetStateKind;
  /** Short label for the row; never colour-only. */
  label: string;
  /** True only when the API says the night is over its ceiling. */
  over: boolean;
}

/**
 * `budget = 0` means no ceiling at all, which is different from a ceiling with
 * nothing left. `remaining` is null in that case, so the API's own null decides.
 */
export function budgetState(night: Pick<BudgetNight, "budget" | "remaining" | "overBudget">): BudgetState {
  if (night.budget <= 0) {
    return { kind: "unbudgeted", label: "No ceiling set", over: false };
  }
  if (night.overBudget) {
    return { kind: "over", label: "Over budget", over: true };
  }
  if (night.remaining == null) {
    return { kind: "unbudgeted", label: "No ceiling set", over: false };
  }
  return { kind: "within", label: "Within budget", over: false };
}

/** Confirmed slots out of planned slots, e.g. "2/4 filled". */
export function slotFillLabel(night: Pick<BudgetNight, "slots" | "confirmedSlots">): string {
  return `${night.confirmedSlots}/${night.slots} filled`;
}
