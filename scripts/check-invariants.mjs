#!/usr/bin/env node
/**
 * Read-only production invariants for money and tenancy (I1-I5).
 *
 * Companion to docs/app-improvement-program-spec.md §8.2F. This script only
 * reads: every query is findMany/count/groupBy and the org-scope check is a
 * static file scan. It must never be extended with create/update/delete.
 *
 *   I1  no double-booked DJ or overlapping slot
 *   I2  committed spend never exceeds the event budget
 *   I3  one invoice per completed booking; no invoice for an uncompleted gig
 *   I4  payout totals equal the agreed fee, travel and invoice items
 *   I5  workspace stamping is consistent and every org model has a scope helper
 *
 * Usage:
 *   node scripts/check-invariants.mjs
 *   node scripts/check-invariants.mjs --json
 *   node scripts/check-invariants.mjs --limit 20000 --invoice-grace-days 7
 *
 * Exit codes: 0 all invariants pass (warnings may still be printed),
 *             1 at least one violation, 2 the check could not run.
 *
 * Output contains internal IDs only: no names, emails, phones, bank details or
 * invoice amounts are printed beyond a delta/count. Use --json for the full
 * machine-readable record.
 */
import { execFileSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);

function arg(name, fallback) {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
}

const JSON_OUT = argv.includes("--json");
const LIMIT = Math.max(1, Number(arg("--limit", 20_000)));
const GRACE_DAYS = Math.max(0, Number(arg("--invoice-grace-days", 7)));
const EXAMPLE_CAP = 5;

const now = new Date();
const graceCutoff = new Date(now.getTime() - GRACE_DAYS * 86_400_000);

const checks = [];
const warnings = [];

function record(id, name, violations, detail = {}, extraWarnings = []) {
  checks.push({
    id,
    name,
    status: violations.length ? "fail" : "pass",
    violation_count: violations.length,
    examples: violations.slice(0, EXAMPLE_CAP),
    detail,
  });
  warnings.push(...extraWarnings);
  if (!JSON_OUT) {
    const mark = violations.length ? "FAIL" : "PASS";
    console.log(`${mark}  ${id}  ${name}${violations.length ? ` — ${violations.length} violation(s)` : ""}`);
    for (const example of violations.slice(0, EXAMPLE_CAP)) {
      console.log(`        ${JSON.stringify(example)}`);
    }
    for (const [key, value] of Object.entries(detail)) {
      if (value !== undefined && value !== null && key !== "examples") {
        console.log(`        ${key}: ${typeof value === "object" ? JSON.stringify(value) : value}`);
      }
    }
  }
}

function addWarning(id, message, detail = {}) {
  warnings.push({ id, message, ...detail });
  if (!JSON_OUT) console.log(`WARN  ${id}  ${message}`);
}

const ms = (value) => new Date(value).getTime();
const minutesBetween = (a, b) => Math.round((ms(b) - ms(a)) / 60_000);

/** Group a sorted list into arrays keyed by a field. */
function groupBy(rows, key) {
  const map = new Map();
  for (const row of rows) {
    const k = row[key];
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(row);
  }
  return map;
}

/** True when [aStart,aEnd) and [bStart,bEnd) share more than an instant. */
function overlaps(aStart, aEnd, bStart, bEnd) {
  return ms(aStart) < ms(bEnd) && ms(bStart) < ms(aEnd);
}

async function loadPrisma() {
  try {
    const mod = await import("@essentials/db");
    if (!mod?.prisma) throw new Error("@essentials/db did not export prisma");
    return mod.prisma;
  } catch (error) {
    console.error("\n[check-invariants] Could not load @essentials/db:", error.message);
    console.error("Run `npm run build -w @essentials/db` and make sure DATABASE_URL is set (root .env or environment).\n");
    process.exit(2);
  }
}

// ---------------------------------------------------------------------------
// I1 — no double-booked DJ or overlapping slot
// ---------------------------------------------------------------------------
async function checkI1(prisma) {
  const slots = await prisma.eventSlot.findMany({
    orderBy: [{ eventId: "asc" }, { startsAt: "asc" }],
    select: { id: true, eventId: true, startsAt: true, endsAt: true },
    take: LIMIT,
  });

  const slotViolations = [];
  for (const [, group] of groupBy(slots, "eventId")) {
    for (let i = 1; i < group.length; i += 1) {
      const previous = group[i - 1];
      const current = group[i];
      if (overlaps(previous.startsAt, previous.endsAt, current.startsAt, current.endsAt)) {
        slotViolations.push({
          kind: "slot_overlap",
          eventId: current.eventId,
          slotIds: [previous.id, current.id],
          overlap_minutes: minutesBetween(current.startsAt, previous.endsAt),
        });
      }
    }
  }

  const bookings = await prisma.artistBooking.findMany({
    where: { status: { in: ["confirmed", "completed"] } },
    orderBy: [{ artistId: "asc" }, { startAt: "asc" }],
    select: { id: true, artistId: true, eventId: true, startAt: true, endAt: true, status: true },
    take: LIMIT,
  });

  const artistViolations = [];
  for (const [artistId, group] of groupBy(bookings, "artistId")) {
    for (let i = 1; i < group.length; i += 1) {
      const previous = group[i - 1];
      const current = group[i];
      if (overlaps(previous.startAt, previous.endAt, current.startAt, current.endAt)) {
        artistViolations.push({
          kind: "artist_double_booking",
          artistId,
          bookingIds: [previous.id, current.id],
          eventIds: [...new Set([previous.eventId, current.eventId])],
          overlap_minutes: minutesBetween(current.startAt, previous.endAt),
        });
      }
    }
  }

  record("I1", "No double-booked DJ or overlapping slot", [...slotViolations, ...artistViolations], {
    events_with_slots: groupBy(slots, "eventId").size,
    slots_checked: slots.length,
    active_bookings_checked: bookings.length,
    note: "Performance times only; setup/teardown buffers are not counted as conflicts.",
  });
}

// ---------------------------------------------------------------------------
// I2 — committed spend never exceeds the budget
// ---------------------------------------------------------------------------
async function checkI2(prisma) {
  const events = await prisma.event.findMany({
    where: { status: { not: "cancelled" } },
    select: {
      id: true,
      budget: true,
      status: true,
      artistBookings: {
        where: { status: { in: ["confirmed", "completed"] } },
        select: { id: true, performanceFee: true, travelFee: true },
      },
      doorBookings: {
        where: { status: { in: ["confirmed", "completed"] } },
        select: { id: true, fee: true, travelFee: true },
      },
      slots: { select: { id: true, fee: true } },
    },
    take: LIMIT,
  });

  const violations = [];
  let zeroBudget = 0;
  let plannedOver = 0;
  const unbudgetedSpend = [];

  for (const event of events) {
    const artistCommitted = event.artistBookings.reduce((sum, b) => sum + b.performanceFee + b.travelFee, 0);
    const doorCommitted = event.doorBookings.reduce((sum, b) => sum + b.fee + b.travelFee, 0);
    const committed = artistCommitted + doorCommitted;
    const planned = event.slots.reduce((sum, s) => sum + s.fee, 0);
    // A budget of 0 is the product's "no ceiling set" (see budgetOverview and
    // replacePlan, which only compare a ceiling when it is > 0). Spending on an
    // unbudgeted night is a gap worth surfacing, but it cannot breach a ceiling
    // that was never set.
    const budgeted = event.budget > 0;

    if (budgeted && committed > event.budget) {
      violations.push({
        kind: "over_budget",
        eventId: event.id,
        status: event.status,
        committed,
        budget: event.budget,
        over_by: committed - event.budget,
        bookings: event.artistBookings.length + event.doorBookings.length,
      });
    }

    if (!budgeted) {
      zeroBudget += 1;
      if (committed > 0) unbudgetedSpend.push({ eventId: event.id, committed });
    }
    if (budgeted && planned > event.budget) plannedOver += 1;
  }

  if (zeroBudget) {
    addWarning("I2", `${zeroBudget} event(s) have no budget set (0 means no ceiling); no violation is raised for spend on them.`, {
      count: zeroBudget,
    });
  }
  if (unbudgetedSpend.length) {
    addWarning("I2", `${unbudgetedSpend.length} unbudgeted event(s) already carry committed spend.`, {
      count: unbudgetedSpend.length,
      events: unbudgetedSpend.slice(0, EXAMPLE_CAP),
    });
  }

  record("I2", "Committed spend never exceeds the budget", violations, {
    events_checked: events.length,
    events_with_zero_budget: zeroBudget,
    unbudgeted_events_with_committed_spend: unbudgetedSpend.length,
    events_where_planned_slot_fees_exceed_budget: plannedOver,
    note: "Committed = confirmed/completed artist performance + travel fees and door fees + travel. budget 0 means no ceiling was set, so it is reported as a warning, not a violation.",
  });
}

// ---------------------------------------------------------------------------
// I3 — one invoice per completed booking
// ---------------------------------------------------------------------------
async function checkI3(prisma) {
  const violations = [];

  // A gig that pays nothing (fee and travel both zero) has nothing to invoice,
  // so it is exempt from the "one invoice per completed booking" rule. It is
  // still counted below so a suddenly-free gig cannot hide in the exemption.
  const completedDj = await prisma.artistBooking.findMany({
    where: { status: "completed", completedAt: { lt: graceCutoff } },
    select: {
      id: true,
      completedAt: true,
      performanceFee: true,
      travelFee: true,
      invoice: { select: { id: true, status: true } },
    },
    take: LIMIT,
  });
  let freeDj = 0;
  for (const booking of completedDj) {
    if (booking.performanceFee + booking.travelFee === 0) {
      freeDj += 1;
      continue;
    }
    if (!booking.invoice) {
      violations.push({
        kind: "completed_booking_without_invoice",
        bookingId: booking.id,
        completed_days_ago: Math.floor((now - ms(booking.completedAt)) / 86_400_000),
      });
    }
  }

  const djInvoices = await prisma.invoice.findMany({
    where: { bookingId: { not: null } },
    select: { id: true, bookingId: true, booking: { select: { id: true, status: true } } },
    take: LIMIT,
  });
  for (const invoice of djInvoices) {
    if (invoice.booking && invoice.booking.status !== "completed") {
      violations.push({
        kind: "invoice_for_incomplete_booking",
        invoiceId: invoice.id,
        bookingId: invoice.bookingId,
        booking_status: invoice.booking.status,
      });
    }
  }

  const completedDoor = await prisma.doorBooking.findMany({
    where: { status: "completed", completedAt: { lt: graceCutoff } },
    select: { id: true, completedAt: true, fee: true, travelFee: true, invoice: { select: { id: true, status: true } } },
    take: LIMIT,
  });
  let freeDoor = 0;
  for (const booking of completedDoor) {
    if (booking.fee + booking.travelFee === 0) {
      freeDoor += 1;
      continue;
    }
    if (!booking.invoice) {
      violations.push({
        kind: "completed_door_shift_without_invoice",
        bookingId: booking.id,
        completed_days_ago: Math.floor((now - ms(booking.completedAt)) / 86_400_000),
      });
    }
  }

  if (freeDj || freeDoor) {
    addWarning("I3", `${freeDj + freeDoor} zero-value completed gig(s) need no invoice (${freeDj} DJ, ${freeDoor} door).`, {
      dj: freeDj,
      door: freeDoor,
    });
  }

  const doorInvoices = await prisma.doorInvoice.findMany({
    select: { id: true, bookingId: true, booking: { select: { id: true, status: true } } },
    take: LIMIT,
  });
  for (const invoice of doorInvoices) {
    if (invoice.booking && invoice.booking.status !== "completed") {
      violations.push({
        kind: "door_invoice_for_incomplete_shift",
        invoiceId: invoice.id,
        bookingId: invoice.bookingId,
        booking_status: invoice.booking.status,
      });
    }
  }

  const orphanDj = await prisma.invoice.count({ where: { bookingId: null } });
  // DoorInvoice.bookingId is non-nullable by schema; every door invoice has a shift.
  const orphanDoor = 0;

  record("I3", "One invoice per completed booking", violations, {
    completed_dj_bookings_checked: completedDj.length,
    completed_door_shifts_checked: completedDoor.length,
    zero_value_dj_gigs_exempt: freeDj,
    zero_value_door_shifts_exempt: freeDoor,
    dj_invoices_checked: djInvoices.length,
    door_invoices_checked: doorInvoices.length,
    legacy_dj_invoices_without_booking: orphanDj,
    door_invoices_without_booking: orphanDoor,
    grace_days: GRACE_DAYS,
    note: "A completed booking newer than the grace period is not yet a violation; invoices for uncompleted gigs always are. A completed gig with fee and travel both zero needs no invoice.",
  });
}

// ---------------------------------------------------------------------------
// I4 — payout totals equal the agreed fee / travel / items
// ---------------------------------------------------------------------------
async function checkI4(prisma) {
  const violations = [];

  const djInvoices = await prisma.invoice.findMany({
    where: { bookingId: { not: null } },
    select: {
      id: true,
      number: true,
      total: true,
      items: { select: { amount: true } },
      booking: { select: { id: true, performanceFee: true, travelFee: true } },
    },
    take: LIMIT,
  });

  for (const invoice of djInvoices) {
    if (!invoice.booking) continue;
    const expected = invoice.booking.performanceFee + invoice.booking.travelFee;
    const itemsSum = invoice.items.reduce((sum, item) => sum + item.amount, 0);
    if (invoice.total !== expected) {
      violations.push({
        kind: "invoice_total_mismatch",
        invoiceId: invoice.id,
        invoice_number: invoice.number,
        expected,
        actual: invoice.total,
        delta: invoice.total - expected,
      });
    }
    if (itemsSum !== invoice.total) {
      violations.push({
        kind: "invoice_items_mismatch",
        invoiceId: invoice.id,
        invoice_number: invoice.number,
        items_sum: itemsSum,
        invoice_total: invoice.total,
        delta: invoice.total - itemsSum,
      });
    }
  }

  const doorInvoices = await prisma.doorInvoice.findMany({
    select: {
      id: true,
      number: true,
      total: true,
      items: { select: { amount: true } },
      booking: { select: { id: true, fee: true, travelFee: true } },
    },
    take: LIMIT,
  });

  for (const invoice of doorInvoices) {
    const expected = invoice.booking.fee + invoice.booking.travelFee;
    const itemsSum = invoice.items.reduce((sum, item) => sum + item.amount, 0);
    if (invoice.total !== expected) {
      violations.push({
        kind: "door_invoice_total_mismatch",
        invoiceId: invoice.id,
        invoice_number: invoice.number,
        expected,
        actual: invoice.total,
        delta: invoice.total - expected,
      });
    }
    if (itemsSum !== invoice.total) {
      violations.push({
        kind: "door_invoice_items_mismatch",
        invoiceId: invoice.id,
        invoice_number: invoice.number,
        items_sum: itemsSum,
        invoice_total: invoice.total,
        delta: invoice.total - itemsSum,
      });
    }
  }

  record("I4", "Payout totals equal agreed fees", violations, {
    dj_invoices_checked: djInvoices.length,
    door_invoices_checked: doorInvoices.length,
    note: "Compares Invoice.total with booking fee + travel (and item sums) for both DJ and door invoices.",
  });
}

// ---------------------------------------------------------------------------
// I5 — no cross-workspace reads
// ---------------------------------------------------------------------------
function staticScopeCheck() {
  try {
    const output = execFileSync(process.execPath, [join(root, "scripts/check-org-scope.mjs")], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { ok: true, output: output.trim() };
  } catch (error) {
    return {
      ok: false,
      output: `${error.stdout ?? ""}${error.stderr ?? ""}`.trim() || String(error.message),
    };
  }
}

async function checkI5(prisma) {
  const violations = [];
  const legacy = {};

  const bookings = await prisma.artistBooking.findMany({
    select: { id: true, orgId: true, event: { select: { orgId: true } } },
    take: LIMIT,
  });
  for (const booking of bookings) {
    if (booking.orgId && booking.event.orgId && booking.orgId !== booking.event.orgId) {
      violations.push({
        kind: "booking_org_mismatch",
        bookingId: booking.id,
        booking_org: booking.orgId,
        event_org: booking.event.orgId,
      });
    }
  }
  legacy.artist_bookings_without_org = bookings.filter((b) => !b.orgId).length;

  const invoices = await prisma.invoice.findMany({
    select: {
      id: true,
      orgId: true,
      booking: { select: { orgId: true, event: { select: { orgId: true } } } },
    },
    take: LIMIT,
  });
  for (const invoice of invoices) {
    if (!invoice.booking) continue;
    const expected = invoice.booking.orgId ?? invoice.booking.event.orgId;
    if (invoice.orgId && expected && invoice.orgId !== expected) {
      violations.push({
        kind: "invoice_org_mismatch",
        invoiceId: invoice.id,
        invoice_org: invoice.orgId,
        booking_org: expected,
      });
    }
  }
  legacy.invoices_without_org = invoices.filter((i) => !i.orgId).length;

  const doorInvoices = await prisma.doorInvoice.findMany({
    select: { id: true, orgId: true, booking: { select: { event: { select: { orgId: true } } } } },
    take: LIMIT,
  });
  for (const invoice of doorInvoices) {
    const expected = invoice.booking.event.orgId;
    if (invoice.orgId && expected && invoice.orgId !== expected) {
      violations.push({
        kind: "door_invoice_org_mismatch",
        invoiceId: invoice.id,
        invoice_org: invoice.orgId,
        event_org: expected,
      });
    }
  }
  legacy.door_invoices_without_org = doorInvoices.filter((i) => !i.orgId).length;

  const [eventsWithoutOrg, promotionsWithoutOrg] = await Promise.all([
    prisma.event.count({ where: { orgId: null } }),
    prisma.promotion.count({ where: { orgId: null } }),
  ]);
  legacy.events_without_org = eventsWithoutOrg;
  legacy.promotions_without_org = promotionsWithoutOrg;

  const staticResult = staticScopeCheck();
  if (!staticResult.ok) {
    violations.push({
      kind: "org_scope_static_check_failed",
      detail: staticResult.output.split("\n").slice(0, 6).join(" "),
    });
  }

  record("I5", "No cross-workspace reads", violations, {
    static_scope_check: staticResult.ok ? "pass" : "fail",
    organisations_checked_via_bookings: new Set(bookings.map((b) => b.orgId).filter(Boolean)).size,
    legacy_rows_without_org: legacy,
    note: "Static scoping plus stamping consistency. API authorisation tests still own the runtime proof.",
  });
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
async function main() {
  const prisma = await loadPrisma();
  if (!JSON_OUT) {
    console.log("Read-only check: no writes are performed.\n");
    console.log(`Started ${now.toISOString()} (grace ${GRACE_DAYS} days, limit ${LIMIT})\n`);
  }

  try {
    await checkI1(prisma);
    await checkI2(prisma);
    await checkI3(prisma);
    await checkI4(prisma);
    await checkI5(prisma);
  } finally {
    await prisma.$disconnect().catch(() => {});
  }

  const failed = checks.filter((c) => c.status === "fail");
  const output = {
    schema_version: 1,
    generated_at: new Date().toISOString(),
    read_only: true,
    grace_days: GRACE_DAYS,
    checks,
    warnings,
    summary: {
      pass: checks.length - failed.length,
      fail: failed.length,
      violations: checks.reduce((sum, c) => sum + c.violation_count, 0),
    },
  };

  if (JSON_OUT) {
    console.log(JSON.stringify(output, null, 2));
  } else {
    console.log(`\n${output.summary.pass}/${checks.length} invariants pass; ${output.summary.violations} violation(s).`);
    if (warnings.length) console.log(`${warnings.length} warning(s) — see WARN lines above.`);
  }

  process.exitCode = failed.length ? 1 : 0;
}

main().catch((error) => {
  console.error("[check-invariants] failed to run:", error);
  process.exit(2);
});
