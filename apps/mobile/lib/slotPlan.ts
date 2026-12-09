/**
 * Money rules for the mobile promoter screen.
 *
 * A night no longer carries a timed slot plan: it opens with ten empty slots and
 * the promoter writes each set's time when confirming an artist. The phone only
 * edits the hourly DJ rate and the budget ceiling, and mirrors the API's bounds
 * so it refuses exactly what the server would refuse.
 */
import type { ManagedEventRow } from "@essentials/api-client";

export interface SlotPlanForm {
  djFeePerHour: number;
  budget: number;
}

/** What one allocated set pays: the per-hour rate times its length. Mirrors the API. */
export const slotFee = (rate: number, minutes: number): number =>
  Math.round((rate * minutes) / 60);

/** Pre-fill from the manage-list row. */
export function planFromEvent(event: ManagedEventRow): SlotPlanForm {
  return {
    djFeePerHour: event.djFeePerHour,
    budget: event.budget,
  };
}

export type PlanErrors = Partial<Record<keyof SlotPlanForm, string>>;

/** Field errors for the money fields, empty when the API would accept them. */
export function validatePlan(form: SlotPlanForm): PlanErrors {
  const errors: PlanErrors = {};
  if (!Number.isFinite(form.djFeePerHour) || form.djFeePerHour < 0) {
    errors.djFeePerHour = "Hourly rate cannot be negative. Use 0 for a free gig.";
  }
  if (!Number.isFinite(form.budget) || form.budget < 0) {
    errors.budget = "Budget cannot be negative.";
  }
  return errors;
}
