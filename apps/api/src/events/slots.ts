import { BadRequestException } from "@nestjs/common";

export interface SlotPlan {
  /** What the promoter pays a DJ per hour; every slot is priced off it. */
  djFeePerHour: number;
  /** Planning ceiling for the night's DJ spend. */
  budget: number;
  slotCount: number;
  slotMinutes: number;
  /** Minutes after midnight, on the event's date, when the first slot starts. */
  slotStartMinute: number;
}

/**
 * The arc of an eight-hour night, in order. Each slot is tagged with the phase
 * its start time falls in (offsets run from the first slot), so the promoter and
 * the DJ both see what the set is for: a warm-up is not a closing set.
 */
export interface SlotPhase {
  /** How long the phase runs before the next one starts. */
  minutes: number;
  readonly role: string;
  readonly bpmRange: string;
  readonly genres: string;
}

export const SLOT_PHASES: readonly SlotPhase[] = [
  {
    minutes: 100,
    role: "The Setter (Warm-Up)",
    bpmRange: "124–128",
    genres: "Minimal · Deep Progressive · Understated Tech House",
  },
  {
    minutes: 100,
    role: "The Deep Bridge",
    bpmRange: "128–133",
    genres: "Progressive · Rolling Tech House · Minimal",
  },
  {
    minutes: 100,
    role: "The Rising Builder",
    bpmRange: "133–139",
    genres: "Tech House · Progressive · Psy Tech · Techno",
  },
  {
    minutes: 100,
    role: "The Peak Architect",
    bpmRange: "139–148",
    genres: "Techno · Psy Tech · Peak Tech House",
  },
  {
    minutes: 80,
    role: "The Closer (Euphoric)",
    bpmRange: "145 → 140 → 132",
    genres: "Melodic · Trance · Progressive",
  },
];

/** The phase covering `offsetMinutes` after the first slot. A night longer than
 * the whole arc stays in the closing phase rather than falling off the table. */
export function phaseForOffset(
  offsetMinutes: number,
  phases: readonly SlotPhase[] = SLOT_PHASES,
): SlotPhase {
  let remaining = Math.max(0, offsetMinutes);
  for (const phase of phases) {
    if (remaining < phase.minutes) return phase;
    remaining -= phase.minutes;
  }
  return phases[phases.length - 1] ?? SLOT_PHASES[SLOT_PHASES.length - 1];
}

/** What one slot pays: the hourly rate times its length in hours. */
export function slotFee(djFeePerHour: number, slotMinutes: number) {
  return Math.round((djFeePerHour * slotMinutes) / 60);
}

export const SLOT_COUNT_RANGE = { min: 1, max: 12 } as const;
export const SLOT_MINUTES_RANGE = { min: 30, max: 480 } as const;

/**
 * How many sets a night can hold. Times are not planned on the event: the
 * promoter writes each set's time when confirming an artist.
 */
export const DEFAULT_SLOT_COUNT = 10;

/** "HH:MM" (24-hour) → minutes after midnight. */
export function parseSlotStart(value: string | undefined): number {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec((value ?? "").trim());
  if (!match) throw new BadRequestException("slotStart must be HH:MM (24-hour)");
  return Number(match[1]) * 60 + Number(match[2]);
}

/**
 * The product runs one time zone: South African Standard Time, a fixed UTC+2
 * with no daylight saving. Instants are stored as true UTC and are shown to
 * promoters, DJs and guests as the Cape Town clock, which is what every
 * "HH:MM" a promoter types means. Before this, slot labels were cut from the
 * UTC parts of the timestamp, so a 20:00 set read as 22:00 on the artist page.
 */
const CAPE_TOWN_OFFSET_MINUTES = 2 * 60;

/** The Cape Town wall clock for an instant: use its UTC parts, add the offset. */
const capeTownClock = (instant: Date) =>
  new Date(instant.getTime() + CAPE_TOWN_OFFSET_MINUTES * 60_000);

/** "HH:MM" on the Cape Town clock. */
export const capeTownHhmm = (instant: Date) => {
  const clock = capeTownClock(instant);
  return `${String(clock.getUTCHours()).padStart(2, "0")}:${String(clock.getUTCMinutes()).padStart(2, "0")}`;
};

/** The instant at which the Cape Town day containing `instant` begins. */
export function capeTownMidnight(instant: Date) {
  const clock = capeTownClock(instant);
  return new Date(
    Date.UTC(clock.getUTCFullYear(), clock.getUTCMonth(), clock.getUTCDate()) -
      CAPE_TOWN_OFFSET_MINUTES * 60_000,
  );
}

/** Minutes after Cape Town midnight that `instant` sits at. */
export function capeTownMinuteOfDay(instant: Date) {
  const clock = capeTownClock(instant);
  return clock.getUTCHours() * 60 + clock.getUTCMinutes();
}

/**
 * A time more than twelve hours before the doors open is the small hours of the
 * following morning, not the morning of the event: "00:00" on a night that opens
 * at 19:00 is midnight after the night, while 20:00 stays on the event's date.
 */
const NEXT_DAY_LEAD_MINUTES = 12 * 60;

/** Resolve a set's "HH:MM" start and end on the night, including past midnight. */
export function resolveSetWindow(eventDate: Date, startMinute: number, endMinute: number) {
  const minutes = endMinute > startMinute ? endMinute - startMinute : endMinute + 24 * 60 - startMinute;
  const dayStart = capeTownMidnight(eventDate).getTime();
  const doorsMinute = capeTownMinuteOfDay(eventDate);
  const afterMidnight = doorsMinute - startMinute > NEXT_DAY_LEAD_MINUTES;
  const startsAt = new Date(dayStart + (afterMidnight ? 24 * 60 : 0) * 60_000 + startMinute * 60_000);
  const endsAt = new Date(startsAt.getTime() + minutes * 60_000);
  return { startsAt, endsAt, minutes, label: `${capeTownHhmm(startsAt)}–${capeTownHhmm(endsAt)}` };
}

/**
 * Normalise the promoter's slot plan. Returns null when no plan was sent at all,
 * which keeps events without slots (and their legacy day/evening/late-night flow)
 * working.
 */
export function normalizePlan(input: {
  djFeePerHour?: number | null;
  budget?: number | null;
  slotCount?: number | null;
  slotMinutes?: number | null;
  slotStart?: string | null;
}): SlotPlan | null {
  const given = input.slotCount != null || input.slotMinutes != null || input.slotStart != null;
  if (!given) return null;

  const djFeePerHour = Math.round(Number(input.djFeePerHour ?? 0));
  const budget = Math.round(Number(input.budget ?? 0));
  const slotCount = Math.round(Number(input.slotCount ?? 0));
  const slotMinutes = Math.round(Number(input.slotMinutes ?? 0));

  // Zero is a deliberate choice: a free (unpaid) night. Negative rates are not.
  if (!Number.isFinite(djFeePerHour) || djFeePerHour < 0) {
    throw new BadRequestException("DJ fee per hour cannot be negative (set 0 for a free gig)");
  }
  if (!Number.isFinite(budget) || budget < 0) throw new BadRequestException("Budget cannot be negative");
  if (slotCount < SLOT_COUNT_RANGE.min || slotCount > SLOT_COUNT_RANGE.max) {
    throw new BadRequestException(`Slot count must be between ${SLOT_COUNT_RANGE.min} and ${SLOT_COUNT_RANGE.max}`);
  }
  if (slotMinutes < SLOT_MINUTES_RANGE.min || slotMinutes > SLOT_MINUTES_RANGE.max) {
    throw new BadRequestException(`Slot length must be between ${SLOT_MINUTES_RANGE.min} and ${SLOT_MINUTES_RANGE.max} minutes`);
  }

  return { djFeePerHour, budget, slotCount, slotMinutes, slotStartMinute: parseSlotStart(input.slotStart ?? undefined) };
}

/**
 * Cut the night into `slotCount` back-to-back slots of `slotMinutes` from
 * `slotStartMinute`. Every slot pays the same hourly rate for its length, so the
 * promoter's budget is a ceiling to compare against, not a pot to divide.
 */
export function buildSlots(
  eventDate: Date,
  plan: SlotPlan,
  phases: readonly SlotPhase[] = SLOT_PHASES,
) {
  const dayStart = capeTownMidnight(eventDate).getTime();
  const firstStart = dayStart + plan.slotStartMinute * 60_000;
  const fee = slotFee(plan.djFeePerHour, plan.slotMinutes);

  return Array.from({ length: plan.slotCount }, (_, index) => {
    const startsAt = new Date(firstStart + index * plan.slotMinutes * 60_000);
    const endsAt = new Date(startsAt.getTime() + plan.slotMinutes * 60_000);
    const phase = phaseForOffset(index * plan.slotMinutes, phases);
    return {
      startsAt,
      endsAt,
      label: `${capeTownHhmm(startsAt)}–${capeTownHhmm(endsAt)}`,
      role: phase.role,
      bpmRange: phase.bpmRange,
      genres: phase.genres,
      fee,
    };
  });
}
