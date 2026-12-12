#!/usr/bin/env node
/**
 * One-off data repair for overlapping event slots and misdated after-midnight sets.
 *
 * Dry run by default; pass --apply to write. Companion to docs/invariant-triage.md.
 *
 * What it does, per event:
 *   1. Reads each slot's intended time. A set starting more than twelve hours
 *      before the doors (00:00 on a 19:00 night) is read as the following
 *      morning, matching resolveSetWindow() in apps/api/src/events/slots.ts.
 *   2. If the intended windows still overlap, lays the night out back-to-back
 *      from its earliest slot, keeping each set's length, fee and artist.
 *   3. Writes the moved times to the slots and to the bookings that hold them,
 *      and refreshes the "HH:MM–HH:MM" labels.
 *
 * It never deletes a slot, booking or invoice, and never changes a fee, status
 * or artist. Events without slots, and bookings with no slot, are untouched.
 *
 *   node scripts/repair-slot-overlaps.mjs           # report only
 *   node scripts/repair-slot-overlaps.mjs --apply   # write
 */
import { prisma } from "@essentials/db";

const APPLY = process.argv.includes("--apply");
const DAY = 86_400_000;
const NEXT_DAY_LEAD_MINUTES = 12 * 60;
/** SAST, fixed UTC+2: the clock every slot label is cut from. */
const CAPE_TOWN_OFFSET_MS = 2 * 60 * 60 * 1000;

const capeTownClock = (date) => new Date(date.getTime() + CAPE_TOWN_OFFSET_MS);
/** Midnight Cape Town of the day `date` falls on. */
const dayStart = (date) => {
  const clock = capeTownClock(date);
  return Date.UTC(clock.getUTCFullYear(), clock.getUTCMonth(), clock.getUTCDate()) - CAPE_TOWN_OFFSET_MS;
};
const minuteOfDay = (date) => {
  const clock = capeTownClock(date);
  return clock.getUTCHours() * 60 + clock.getUTCMinutes();
};
const hhmm = (date) => {
  const clock = capeTownClock(date);
  return `${String(clock.getUTCHours()).padStart(2, "0")}:${String(clock.getUTCMinutes()).padStart(2, "0")}`;
};
const rangeLabel = (start, end) => `${hhmm(start)}–${hhmm(end)}`;
const fmt = (date) =>
  `${capeTownClock(date).toISOString().slice(0, 10)} ${hhmm(date)} SAST`;

/** Where the set really sits once after-midnight times are read properly. */
function intendedStart(event, slot) {
  const day = dayStart(event.date);
  const onEventDay = slot.startsAt.getTime() >= day && slot.startsAt.getTime() < day + DAY;
  const afterMidnight = minuteOfDay(event.date) - minuteOfDay(slot.startsAt) > NEXT_DAY_LEAD_MINUTES;
  return onEventDay && afterMidnight ? new Date(slot.startsAt.getTime() + DAY) : slot.startsAt;
}

function planEvent(event) {
  const items = event.slots.map((slot) => ({
    slot,
    start: intendedStart(event, slot),
    durationMs: slot.endsAt.getTime() - slot.startsAt.getTime(),
  }));
  items.sort((a, b) => a.start - b.start);

  const overlapping = items.some((item, i) => i > 0 && item.start < items[i - 1].start.getTime() + items[i - 1].durationMs);

  if (overlapping) {
    let cursor = items[0].start.getTime();
    for (const item of items) {
      item.newStart = new Date(cursor);
      item.newEnd = new Date(cursor + item.durationMs);
      cursor += item.durationMs;
    }
  } else {
    for (const item of items) {
      item.newStart = item.start;
      item.newEnd = new Date(item.start.getTime() + item.durationMs);
    }
  }

  return items.map((item) => ({
    slot: item.slot,
    overlapping,
    newStartsAt: item.newStart,
    newEndsAt: item.newEnd,
    moved:
      item.newStart.getTime() !== item.slot.startsAt.getTime() ||
      item.newEnd.getTime() !== item.slot.endsAt.getTime(),
  }));
}

async function main() {
  const events = await prisma.event.findMany({
    where: { slots: { some: {} } },
    include: {
      slots: { include: { bookings: { select: { id: true, startAt: true, endAt: true, slot: true, status: true } } } },
    },
    orderBy: { date: "asc" },
  });

  const changes = [];
  const updates = { slots: [], bookings: [] };

  for (const event of events) {
    const plan = planEvent(event);
    const moved = plan.filter((p) => p.moved);
    if (!moved.length) continue;

    for (const item of moved) {
      const oldLabel = item.slot.label;
      const newLabel = rangeLabel(item.newStartsAt, item.newEndsAt);
      changes.push({
        event: event.title,
        date: event.date.toISOString().slice(0, 10),
        overlapping: item.overlapping,
        slotId: item.slot.id,
        from: `${fmt(item.slot.startsAt)}–${hhmm(item.slot.endsAt)}`,
        to: `${fmt(item.newStartsAt)}–${hhmm(item.newEndsAt)}`,
        bookings: item.slot.bookings.length,
      });

      updates.slots.push({
        id: item.slot.id,
        data: { startsAt: item.newStartsAt, endsAt: item.newEndsAt, label: newLabel },
      });

      for (const booking of item.slot.bookings) {
        updates.bookings.push({
          id: booking.id,
          data: {
            startAt: item.newStartsAt,
            endAt: item.newEndsAt,
            ...(booking.slot === oldLabel ? { slot: newLabel } : {}),
          },
        });
      }
    }
  }

  if (!changes.length) {
    console.log("Nothing to repair: no overlapping or misdated slots.");
    return;
  }

  for (const change of changes) {
    console.log(
      `${change.overlapping ? "restack" : "redate "}  ${change.date}  ${change.event.padEnd(20)}  ` +
        `${change.from}  →  ${change.to}  (${change.bookings} booking${change.bookings === 1 ? "" : "s"})`,
    );
  }
  console.log(
    `\n${updates.slots.length} slot(s) and ${updates.bookings.length} booking(s) to update across ` +
      `${new Set(changes.map((c) => c.event)).size} event(s).`,
  );

  if (!APPLY) {
    console.log("\nDry run. Re-run with --apply to write.");
    return;
  }

  // EventSlot has @@unique([eventId, startsAt]), and a slot can move onto a time
  // another slot still holds (21:00 → 22:00 while 22:00 is unmoved). Park every
  // moved slot in the far future first, then write the real times.
  const parked = updates.slots.map((u) => ({
    id: u.id,
    startsAt: new Date(u.data.startsAt.getTime() + 3650 * DAY),
  }));

  await prisma.$transaction([
    ...parked.map((slot) =>
      prisma.eventSlot.update({ where: { id: slot.id }, data: { startsAt: slot.startsAt } }),
    ),
    ...updates.slots.map((u) => prisma.eventSlot.update({ where: { id: u.id }, data: u.data })),
    ...updates.bookings.map((u) => prisma.artistBooking.update({ where: { id: u.id }, data: u.data })),
  ]);
  console.log("\nApplied.");
}

main()
  .catch((error) => {
    console.error("\n[repair-slot-overlaps]", error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
