# Invariant triage — I1–I5, 12 December 2026

Companion to [`app-improvement-program-spec.md`](./app-improvement-program-spec.md) (§8.2F) and
[`scripts/check-invariants.mjs`](../scripts/check-invariants.mjs). This records what the checker
found, why each violation exists, and where the fix belongs. The triage itself wrote nothing; the
repair and release that followed are recorded under "Repair and release" below.

## Environment

- Command: `node scripts/check-invariants.mjs` (read-only; see its header for exit codes).
- Database: `postgresql://…@localhost:5433/essentials`, which **is production**. This host is
  `srv.lekkerkuier.com`; `essentials-api.service` runs from `/opt/essentials/app/apps/api` with
  `EnvironmentFile=/opt/essentials/app/.env`, and that file points at `localhost:5433`. Five idle
  connections from the host into the `essentials` database confirm the live API is on it. The first
  run in this session was therefore already production; a second run at 13:45 UTC returned
  identical counts (`2/5 pass`, `35 violations`, exit `1`). There is no separate production database
  to compare against — the comparison is identity.
- Result: `2/5 invariants pass; 35 violation(s)`, `1 warning`, exit `1`.
- I4 (payout = agreed fee) and I5 (no cross-workspace reads) pass.

| ID | Verdict | Count | Class | Where the fix belongs |
| --- | --- | --- | --- | --- |
| I1 | Real, live production data | 32 slot overlaps + 1 artist double-booking | Product gap + data | Phase 4 code; production data repair |
| I2 | Policy, resolved: budget 0 = no ceiling | 1 | Product policy | Checker aligned; warning kept |
| I3 | Policy, resolved: zero-value gigs exempt | 1 | Checker spec | Checker narrowed with sign-off |
| I4 | Pass | 0 | — | — |
| I5 | Pass | 0 | — | — |

The checker's I1 count of 33 is 32 `slot_overlap` records plus 1 `artist_double_booking`. Both kinds
are folded into one invariant by design.

## I1 — overlapping slots and a cross-event DJ double-booking

### What is there

32 overlapping slot pairs across 13 approved events, all in the `ESSENTIALS` workspace
(`org-essentials`), all created in the same minute on 2026-12-10 01:43, all future-dated
(2026-12-19 → 2027-01-09). Every overlapping slot holds its own **confirmed** booking by a
different artist.

The common shape is a night with slots at 20:00–22:00, 21:00–23:00, 22:00–00:00 and 23:00–01:00:
four DJs, three overlapping pairs, each slot confirmed. That is not a display artefact — three DJs
are confirmed to play at the same time on the same night.

Separately, one genuine cross-event double-booking:

| Artist | Booking A | Booking B | Overlap |
| --- | --- | --- | --- |
| REM-OD (`cmvzjhfjs00142ciuihzjjr9q`) | Another Gay Disco, 2027-01-05 22:00 → 2027-01-06 02:00 | Endless Summer, 2027-01-06 00:00 → 02:00 | 2 h |

Also noted: 21 slots are labelled `00:00–…` and are dated at **00:00 on the event date** (the
morning), not after midnight following the night. For Dirty Disco the event is 2026-12-19 evening,
so `00:00–02:00` is stored as 2026-12-19 00:00 — roughly 19 h before doors.

### Why it exists

1. **Slot creation does not check time ranges.** Planned slots are always back-to-back
   (`buildSlots`, `apps/api/src/events/slots.ts:138`), so the plan endpoint is safe. But when a
   promoter confirms a DJ with a free-text start/end and no slot exists, the confirm path reuses a
   slot only if `startsAt` matches **exactly**, otherwise it creates a new one
   (`apps/api/src/artists/dj-booking.service.ts:361–391`). `21:00` and `22:00` are different
   `startsAt`s, so both pass, and the stored ranges overlap.
2. **The database constraint does not cover ranges.** `EventSlot` has
   `@@unique([eventId, startsAt])` (`packages/db/prisma/schema.prisma:485`). Uniqueness on the start
   instant cannot express "no overlapping interval".
3. **Confirmation only checks the exact slot.** The guard at
   `dj-booking.service.ts:410` refuses a second DJ on the *same* `slotId`, never on an *overlapping
   range*.
4. **`00:00` is resolved to the start of the event day.** The confirm path builds
   `dayStart + startMinute × 60_000` with `startMinute = 0` for `00:00`
   (`dj-booking.service.ts:352–359`), so a post-midnight set lands on the morning of the event date.
   That also poisons any later overlap check that compares instants.

Live artist sessions already do this correctly (`live/live-booking.service.ts:74–83` uses
`startsAt < endsAt AND endsAt > startsAt`); event slots simply never got the same treatment.

### Impact

- Operational: multiple DJs are confirmed to play the same window; the promoter has to renegotiate
  on the night. The first affected night, Dirty Disco, is 2026-12-19 — seven days out.
- Financial: overlapping slots can each carry a fee, so committed spend can exceed what the night
  was planned to cost — the money side of that shows up as I2, not here.
- No ticket revenue is at risk yet: none of the 13 events has a `ticketUrl` or a ticket tier, and
  `soldQty` is 0 on all of them. All 13 are `approved`, so they are eligible for public listing; the
  risk is a bad lineup and renegotiation, not lost sales.

### Disposition

- **Phase 4 (code):** reject a confirm that overlaps an existing slot on the same event unless it
  reuses that exact slot; compare ranges, not `startsAt` equality. Add the same guard where a
  free-text set is created, and settle the `00:00`/after-midnight day boundary.
- **Data:** the 13 production events need a repair (re-slot or decline) before their dates. This is
  a production write, so it needs explicit authorisation and a backup first; the triage itself made
  no such write.
- **Not a Phase 1 blocker:** no ticket money is moving on these rows, and no invoice is affected. Do
  not block the Phase 1 exit criteria on them, but the 2026-12-19 date makes the code guard and the
  repair the most time-sensitive item in this document.

## I2 — R500 committed on a night with no budget

### What is there

Event **MOYA** (`cmvzmr3zj0007no41l0pys4eo`, status `approved`, 2026-11-06, past) has `budget = 0`
and `djFeePerHour = 0`. Its bookings:

| Booking | Status | Fee + travel | Slot |
| --- | --- | --- | --- |
| `cmw0kkkaa000twz55j83n3b2x` | confirmed | 0 | none (legacy 20:00) |
| `cmw12ssum001mwz550smjhzu7` | confirmed | 0 | none (legacy 20:00) |
| `cmvzmy8y90015no41x5tzlqds` | completed | 500 | none (legacy 20:00) |

Committed = 500, budget = 0, over by 500. The completed gig was billed: invoice
`ESS-2026-95FFB0`, status `sent`, total 500. So the money trail is complete; what is missing is the
ceiling.

Two events have `budget = 0` overall; only this one has paid commitments, so it is the only I2 hit.

Note the third booking also shows the I1 root cause in legacy form: three bookings all at 20:00 with
no `slotId`.

### Why it exists

`budget` defaults to 0 and is optional (`normalizePlan`, `slots.ts:100–127`). Nothing in the
confirm path requires a budget before a paid booking is accepted, and nothing treats `budget = 0`
as "unset". The spec says committed spend must never exceed the budget, so 0 means "R0 ceiling" and
any paid gig violates it.

### Decision — budget 0 means no ceiling

Decided 12 December 2026: **option 1, budget 0 = no ceiling**, and the checker was changed to match
the product rather than the other way round. Three reasons:

- The API already implements it that way. `budgetOverview` sets `budgeted = e.budget > 0` and
  returns `remaining: null` for an unbudgeted night; `replacePlan` and `updateEvent` only compare a
  ceiling when it is `> 0`. Treating 0 as an R0 ceiling would have meant changing the confirm path,
  the budget overview and the P&L view at once, not just the checker.
- A budget is optional on create (`Event.budget @default(0)`, `normalizePlan` accepts a missing
  value), so 0 is the same input as "not filled in". A hard R0 ceiling would turn every night with
  an untouched budget field into a night where no paid set can be confirmed — a new blocker on
  existing promoter workflows.
- Nothing is silently dropped. The checker raises a warning for every unbudgeted event and a second
  warning listing how many of them already carry committed spend, so the gap stays visible.

MOYA's budget was not retro-fixed: it is a past night whose invoice is already sent.

## I3 — completed booking with no invoice

### What is there

Booking `cmvzmy74m0012no41akmqneea` ("ART AFTERS BAR AND BASS", 2026-11-05, completed 2026-11-07,
34 days ago) has `performanceFee = 0` and `travelFee = 0`. It has no invoice. The artist has ten
invoices; none matches this booking.

There are **2** completed zero-value bookings with no invoice. Only this one is past the 7-day grace,
which is why the count is 1.

### Why it is not a money problem

A R0 invoice bills nobody. Requiring one would create a sent invoice for R0, which is noise for the
venue and for the DJ. The invariant's purpose — "a completed and *paid* gig cannot go unbilled" — is
not violated: there is nothing to bill.

### Decision — zero-value completions are exempt

Decided 12 December 2026, signed off explicitly: a completed gig whose `performanceFee + travelFee`
sums to 0 needs no invoice. Applied to both DJ bookings and door shifts, since the reasoning is
identical and exempting only one would leave the same false positive on the other side.

- The reverse branch stays strict: an invoice against an uncompleted gig is still a violation.
- The exemption is counted and reported (`zero_value_dj_gigs_exempt`, `zero_value_door_shifts_exempt`
  plus a warning), so a gig whose fee is silently zeroed still shows up in the output.
- No exemption was added anywhere else — I4 still reconciles totals for every invoice that exists.

## Repair and release — done 12 December 2026

**Backup.** `backups/pre-invariant-repair-20261212T140835Z.dump` — custom format, 1.29 MB,
52 table-data entries, TOC verified with `pg_restore -l`. Restore with
`pg_restore -U essentials -d essentials --clean <file>` against a stopped API.

**Data repair.** `scripts/repair-slot-overlaps.mjs`, dry-run by default, applied in one
`$transaction`. It updated 49 slots and 49 linked bookings across 19 events:

- The 13 overlapping events were re-stacked back-to-back from each night's earliest set, keeping
  every set's length, fee, status and artist. Nights now end later: Dirty Disco runs 20:00–06:00,
  Glitter Fest and Fireman's Ball 20:00–06:00.
- The 7 remaining misdated `00:00` sets outside those 13 were moved forward a day. One of them is
  Endless Summer, and correcting it cleared the REM-OD cross-event double-booking without
  cancelling or moving that artist's other set.
- Nothing was deleted. No fee, status, artist, invoice or budget changed. Legacy zero-fee `pending`
  bookings with no slot were left alone.
- The `@@unique([eventId, startsAt])` index forces a two-phase write (park in the far future, then
  set the real time); a single-pass update would fail when a slot moves onto a time another slot
  still holds.
- Re-running the script reports "Nothing to repair", so it is idempotent.

**Verification.** After the I2 and I3 decisions above, the checker reports `5/5 invariants pass;
0 violation(s)` with 3 warnings (2 events with no budget, 1 of them already carrying committed
spend; 1 zero-value completed gig exempt from invoicing). Integrity queries after the repair: 0 slots or bookings with non-positive
duration, 0 bookings misaligned from their slot, 0 stale labels, total event budget unchanged at
145,000.

**Release.** The guard and the after-midnight fix shipped through `scripts/deploy-current.sh` —
`deploy-vps.sh` would have reset the checkout to `origin/main` and discarded the uncommitted fix.
All gates passed: `smoke`, `smoke:mfa` (15 checks), `e2e:dashboard` (10 checks). `essentials-api`
and `essentials-web` are active; the new conflict message is present in
`apps/api/dist/artists/dj-booking.service.js`. The change is still uncommitted on branch
`fix/simulcast-stream-copy`.

## Still open

- Merge the fix: committed as `83c61a8` on `fix/slot-overlap-guard`, live from the working tree,
  but not on `main` yet, so `deploy-vps.sh` would still revert it.
- Optionally decide whether an unbudgeted night with committed spend should nudge the promoter at
  confirm time (I2 warning only today).
