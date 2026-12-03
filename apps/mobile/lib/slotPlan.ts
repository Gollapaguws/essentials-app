/**
 * Slot-plan rules for the mobile editor.
 *
 * The bounds mirror `apps/api/src/events/slots.ts` (`SLOT_COUNT_RANGE`,
 * `SLOT_MINUTES_RANGE`) and the defaults mirror the dashboard's `openSlots`, so
 * the phone refuses exactly what the API would refuse and pre-fills what the
 * web pre-fills. The API stays the authority: this only prevents an avoidable
 * round-trip 400.
 */
import type { ManagedEventRow } from "@essentials/api-client";

export const SLOT_COUNT_RANGE = { min: 1, max: 12 } as const;
export const SLOT_MINUTES_RANGE = { min: 30, max: 480 } as const;

export interface SlotPlanForm {
  djFeePerHour: number;
  budget: number;
  slotCount: number;
  slotMinutes: number;
  /** 24-hour HH:MM, as the API's `parseSlotStart` expects. */
  slotStart: string;
}

/** What one slot pays: the per-hour rate times its length. Mirrors the API. */
export const slotFee = (rate: number, minutes: number): number =>
  Math.round((rate * minutes) / 60);

/** Minute-of-day → HH:MM. No Date, so no timezone can shift it. */
export function hhmmFromMinute(minute: number | null | undefined): string {
  if (minute == null) return "20:00";
  const safe = Math.min(Math.max(Math.round(minute), 0), 24 * 60 - 1);
  return `${String(Math.floor(safe / 60)).padStart(2, "0")}:${String(safe % 60).padStart(2, "0")}`;
}

/** HH:MM → minute-of-day, or null when it is not a 24-hour time. */
export function minuteFromHhmm(value: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

/**
 * Pre-fill from the manage-list row. A night with no plan keeps the dashboard's
 * defaults; a free night keeps its deliberate 0 rate.
 */
export function planFromEvent(event: ManagedEventRow): SlotPlanForm {
  return {
    djFeePerHour: event.slotCount ? event.djFeePerHour : 500,
    budget: event.budget,
    slotCount: event.slotCount ?? 4,
    slotMinutes: event.slotMinutes ?? 60,
    slotStart: hhmmFromMinute(event.slotStartMinute),
  };
}

export type PlanErrors = Partial<Record<keyof SlotPlanForm, string>>;

/**
 * A single slot's fee. The API's `SlotFeeDto` requires an integer of at least
 * 1, so 0 is refused there even though an hourly rate may be 0 — a free night is
 * planned with the rate, not per slot.
 */
export function validateSlotFee(fee: number): string | null {
  if (!Number.isFinite(fee) || !Number.isInteger(fee) || fee < 1) {
    return "A slot fee must be a whole number of at least 1. For a free night, set the hourly rate to 0.";
  }
  return null;
}

/** Field errors for a plan, empty when it would pass the API's normalisation. */
export function validatePlan(form: SlotPlanForm): PlanErrors {
  const errors: PlanErrors = {};
  if (!Number.isInteger(form.slotCount) || form.slotCount < SLOT_COUNT_RANGE.min || form.slotCount > SLOT_COUNT_RANGE.max) {
    errors.slotCount = `Slot count must be between ${SLOT_COUNT_RANGE.min} and ${SLOT_COUNT_RANGE.max}.`;
  }
  if (!Number.isInteger(form.slotMinutes) || form.slotMinutes < SLOT_MINUTES_RANGE.min || form.slotMinutes > SLOT_MINUTES_RANGE.max) {
    errors.slotMinutes = `Slot length must be between ${SLOT_MINUTES_RANGE.min} and ${SLOT_MINUTES_RANGE.max} minutes.`;
  }
  if (minuteFromHhmm(form.slotStart) == null) {
    errors.slotStart = "Start time must be a 24-hour time, like 20:00.";
  }
  if (!Number.isFinite(form.djFeePerHour) || form.djFeePerHour < 0) {
    errors.djFeePerHour = "Hourly rate cannot be negative. Use 0 for a free gig.";
  }
  if (!Number.isFinite(form.budget) || form.budget < 0) {
    errors.budget = "Budget cannot be negative.";
  }
  return errors;
}
