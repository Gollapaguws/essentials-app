#!/usr/bin/env node
/**
 * Move every night's stored times onto the Cape Town clock.
 *
 * The product has one time zone (SAST, fixed UTC+2). Slot labels were always cut
 * from the clock a promoter typed, but the timestamps behind them were written
 * as if they were UTC, and the public site and the artist portal then showed
 * them two hours apart from each other and from their own labels.
 *
 * This shifts each event, its slots and its artist bookings two hours earlier so
 * the instants are true UTC and every surface rendering in Africa/Johannesburg
 * shows the times the promoter typed. Labels do not change: they were already
 * Cape Town wall clock.
 *
 * Two steps on purpose:
 *   1. `node scripts/migrate-night-times.mjs` writes a plan to backups/ and
 *      prints the before/after for review. It changes nothing.
 *   2. `node scripts/migrate-night-times.mjs --apply <plan.json>` applies that
 *      exact plan. Because the plan holds absolute timestamps rather than a
 *      delta, applying it twice is harmless.
 *
 * Run the release that renders in Cape Town time at the same time: the old build
 * would read the shifted instants as UTC and show every night two hours early.
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { prisma } from "@essentials/db";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const applyIndex = argv.indexOf("--apply");
const PLAN_PATH = applyIndex >= 0 ? argv[applyIndex + 1] : null;

/** South African Standard Time: fixed UTC+2, no daylight saving. */
const OFFSET_MS = 2 * 60 * 60 * 1000;
const SHIFT_MS = -OFFSET_MS;

const capeTown = (date) => new Date(date.getTime() + OFFSET_MS);
const hhmm = (date) => {
  const clock = capeTown(date);
  return `${String(clock.getUTCHours()).padStart(2, "0")}:${String(clock.getUTCMinutes()).padStart(2, "0")}`;
};
const day = (date) =>
  capeTown(date).toISOString().slice(0, 10);
const fmt = (date) => `${day(date)} ${hhmm(date)} SAST`;

async function buildPlan() {
  const events = await prisma.event.findMany({
    select: {
      id: true,
      title: true,
      date: true,
      slots: { select: { id: true, label: true, startsAt: true, endsAt: true } },
      artistBookings: { select: { id: true, startAt: true, endAt: true, slotId: true } },
    },
    orderBy: { date: "asc" },
  });

  return {
    created_at: new Date().toISOString(),
    shift_minutes: SHIFT_MS / 60_000,
    note: "Absolute target times; re-applying is safe. Labels are already Cape Town wall clock.",
    events: events.map((event) => ({
      id: event.id,
      title: event.title,
      from: event.date.toISOString(),
      to: new Date(event.date.getTime() + SHIFT_MS).toISOString(),
      slots: event.slots.map((slot) => {
        const startsAt = new Date(slot.startsAt.getTime() + SHIFT_MS);
        const endsAt = new Date(slot.endsAt.getTime() + SHIFT_MS);
        const label = `${hhmm(startsAt)}–${hhmm(endsAt)}`;
        return {
          id: slot.id,
          label: slot.label,
          new_label: label,
          label_changed: label !== slot.label,
          from: `${slot.startsAt.toISOString()} .. ${slot.endsAt.toISOString()}`,
          to: `${startsAt.toISOString()} .. ${endsAt.toISOString()}`,
        };
      }),
      bookings: event.artistBookings.map((booking) => ({
        id: booking.id,
        from: `${booking.startAt.toISOString()} .. ${booking.endAt.toISOString()}`,
        to: `${new Date(booking.startAt.getTime() + SHIFT_MS).toISOString()} .. ${new Date(
          booking.endAt.getTime() + SHIFT_MS,
        ).toISOString()}`,
      })),
    })),
  };
}

async function main() {
  if (!PLAN_PATH) {
    const plan = await buildPlan();
    const slots = plan.events.reduce((sum, e) => sum + e.slots.length, 0);
    const bookings = plan.events.reduce((sum, e) => sum + e.bookings.length, 0);

    for (const event of plan.events) {
      const from = new Date(event.from);
      const to = new Date(event.to);
      console.log(
        `${day(from) === day(to) ? "shift" : "shift"}  ${event.title.padEnd(24)}  ` +
          `${fmt(from)}  →  ${fmt(to)}  (${event.slots.length} slot(s), ${event.bookings.length} booking(s))`,
      );
      for (const slot of event.slots.filter((s) => s.label_changed)) {
        console.log(`        label would change: ${slot.label} → ${slot.new_label}`);
      }
    }

    mkdirSync(resolve(root, "backups"), { recursive: true });
    const file = resolve(root, "backups", `night-time-shift-${plan.created_at.replace(/[:.]/g, "")}.json`);
    writeFileSync(file, `${JSON.stringify(plan, null, 2)}\n`);

    console.log(
      `\n${plan.events.length} event(s), ${slots} slot(s), ${bookings} booking(s) to shift by ` +
        `${plan.shift_minutes} minutes.`,
    );
    console.log(`Plan written to ${file}`);
    console.log("\nDry run. Back up the database, then apply with:");
    console.log(`  node scripts/migrate-night-times.mjs --apply ${file}`);
    return;
  }

  const plan = JSON.parse(readFileSync(resolve(root, PLAN_PATH), "utf8"));
  const slots = plan.events.flatMap((event) => event.slots);
  const PARK_MS = 3650 * 86_400_000;

  // EventSlot has @@unique([eventId, startsAt]) and the shift slides a slot onto
  // a time another slot on the same night still holds (22:00 → 20:00 while 20:00
  // is unmoved). Park every moved slot in the far future first, then write the
  // real times. One transaction, so a failure leaves every night on one clock.
  await prisma.$transaction(async (tx) => {
    for (const event of plan.events) {
      await tx.event.update({ where: { id: event.id }, data: { date: new Date(event.to) } });
    }
    for (const slot of slots) {
      await tx.eventSlot.update({
        where: { id: slot.id },
        data: { startsAt: new Date(new Date(slot.to.split(" .. ")[0]).getTime() + PARK_MS) },
      });
    }
    for (const slot of slots) {
      const [startsAt, endsAt] = slot.to.split(" .. ").map((value) => new Date(value));
      await tx.eventSlot.update({
        where: { id: slot.id },
        data: { startsAt, endsAt, label: slot.new_label },
      });
    }
    for (const event of plan.events) {
      for (const booking of event.bookings) {
        const [startAt, endAt] = booking.to.split(" .. ").map((value) => new Date(value));
        await tx.artistBooking.update({ where: { id: booking.id }, data: { startAt, endAt } });
      }
    }
  });
  console.log(
    `Applied plan from ${PLAN_PATH}: ${plan.events.length} event(s), ${slots.length} slot(s), ` +
      `${plan.events.reduce((sum, e) => sum + e.bookings.length, 0)} booking(s) updated.`,
  );
}

main()
  .catch((error) => {
    console.error("\n[migrate-night-times]", error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
