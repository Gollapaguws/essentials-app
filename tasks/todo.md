# Todo — Mobile slots, budget and pay (V1)

Plan: [`tasks/plan.md`](plan.md) · Spec: [`docs/spec-mobile-slots-budget-pay.md`](../docs/spec-mobile-slots-budget-pay.md)

## Task 1 — Shared types and pure helpers

**Description:** Add typed shapes for the manage list, budget overview and open gigs to `@essentials/api-client`, and create pure helpers in `apps/mobile/lib` for currency formatting, UTC `HH:MM` conversion, plan validation bounds and budget-state derivation.

**Acceptance criteria:**
- [x] `ManagedEventRow`, `EventSlotRow`, `BudgetOverview`/`BudgetNight` and `OpenGigEvent` are exported from `packages/api-client/index.ts`
- [x] `formatRand(0)` renders `"Fee to be confirmed"` in the slot context and `R` amounts use separators with no decimals above R1 000
- [x] `hhmmFromMinute` / `minuteFromHhmm` round-trip in UTC, and `parseSlotStart`'s `HH:MM` regex is mirrored
- [x] Validation bounds reference `slotCount` 1–12 and `slotMinutes` 30–480, with a comment pointing at `apps/api/src/events/slots.ts`
- [x] `budgetState()` returns `unbudgeted` vs `remaining` vs `over` without inventing numbers the API did not send

**Verification:**
- [x] `npx tsc --noEmit -p apps/mobile`
- [x] `npm run lint --workspace @essentials/mobile`

**Dependencies:** None

**Files likely touched:**
- `packages/api-client/index.ts`
- `packages/api-client/index.spec.ts`
- `apps/mobile/lib/money.ts` (new)
- `apps/mobile/lib/slotPlan.ts` (new)
- `apps/mobile/lib/budget.ts` (new)

**Estimated scope:** Medium

---

## Task 2 — DJ slot pay detail on the Gigs tab

**Description:** Expand each open slot in `gigs.tsx` in place to show fee, stored time range, role, BPM band, genres and a derived per-hour context, with distinct states for taken and already-applied slots.

**Acceptance criteria:**
- [x] Fees come from `/artists/gig-calendar`; a zero or missing fee reads "Fee to be confirmed", never `R0`
- [x] Times use the server's `label` or UTC getters — no `toLocaleTimeString()` for slot times
- [x] Taken slots and slots the DJ applied to are visually distinct and cannot be applied to twice
- [x] Expanding a card shows event title, date, venue and "R450/h for 1h30" context
- [x] Pull-to-refresh updates applicant counts

**Verification:**
- [x] `npx tsc --noEmit -p apps/mobile`
- [ ] Manual: seeded night with 4 slots, one re-priced and one taken

**Dependencies:** Task 1

**Files likely touched:**
- `apps/mobile/app/(tabs)/gigs.tsx`
- `apps/mobile/lib/money.ts`

**Estimated scope:** Small

---

## Checkpoint: after Tasks 1–2

- [x] Typecheck and lint pass
- [ ] Gigs tab verified by hand on a seeded night
- [ ] Human review before the editor work

## Task 3 — Slot plan screen

**Description:** Add `app/event/[id]/slots.tsx`, reachable from an event card for promoters/admins. Load the row from `/events/manage/list`, pre-fill count/length/start/rate, validate client-side, PATCH, and re-render from the response.

**Acceptance criteria:**
- [x] Pre-fill matches the API row; `slotStartMinute` (minute-of-day) is formatted to `HH:MM`
- [x] Invalid input blocks submit with an inline message and never round-trips a 400
- [x] Success re-renders the slot list from the PATCH response, not local state
- [x] The applications-exist `409` keeps edits visible, shows the API message verbatim, and offers "Review applications"
- [x] A single unpriced-booking slot can be re-priced via `PATCH /events/:id/slots/:slotId/fee`
- [x] `venue_manager` and other roles see no entry point; a deep link shows a permission state

**Verification:**
- [x] `npx tsc --noEmit -p apps/mobile`
- [ ] Manual: re-plan a night with no applications; repeat on one with a pending application

**Dependencies:** Task 1

**Files likely touched:**
- `apps/mobile/app/event/[id]/slots.tsx` (new)
- `apps/mobile/app/event/[id].tsx`
- `apps/mobile/lib/slotPlan.ts`
- `apps/mobile/lib/money.ts`

**Estimated scope:** Medium

---

## Task 4 — Per-night budget ceiling

**Description:** Add the budget section to the same screen: show `budget`, `committed`, `remaining` and over-budget from `/events/budgets`, allow setting or raising the ceiling, and surface the below-committed refusal.

**Acceptance criteria:**
- [x] Figures match `/events/budgets` exactly; `committed` is never recomputed from slot fees
- [x] `budget = 0` reads "No ceiling set", distinct from "R0 remaining"
- [x] A value below `committed` is blocked client-side and the API `409` is shown verbatim if it occurs
- [x] Raising the ceiling succeeds after a refused confirmation state
- [x] Amounts use separators and no decimals above R1 000

**Verification:**
- [x] `npx tsc --noEmit -p apps/mobile`
- [ ] Manual: budget 10 000 with 4 500 committed → remaining 5 500; lower to 4 000 → refused with the committed figure

**Dependencies:** Task 3

**Files likely touched:**
- `apps/mobile/app/event/[id]/slots.tsx`
- `apps/mobile/lib/budget.ts`

**Estimated scope:** Small

---

## Task 5 — Upcoming nights budget list

**Description:** Add a nights screen listing every upcoming night the user can see, with budget, committed, remaining, confirmed/total slots and totals, reached from the Events header.

**Acceptance criteria:**
- [x] Rows ordered by date; totals equal the sum of listed rows
- [x] Over-budget nights are flagged with text, not colour alone
- [x] Unbudgeted nights are counted separately, as the API's `unbudgetedNights` does
- [x] Empty and error states offer a retry

**Verification:**
- [x] `npx tsc --noEmit -p apps/mobile`
- [ ] Manual: compare two rows against the dashboard's budget table

**Dependencies:** Task 4

**Files likely touched:**
- `apps/mobile/app/budgets.tsx` (new)
- `apps/mobile/app/(tabs)/events.tsx`
- `apps/mobile/lib/budget.ts`
- `apps/mobile/lib/money.ts`

**Estimated scope:** Medium

---

## Checkpoint: after Tasks 3–5

- [ ] Both refusals verified against the seeded data
- [ ] Totals verified against the web dashboard
- [ ] Human review before polish

## Task 6 — States, accessibility and PR record (partially done: bundles, but no device pass or PR)

**Description:** Sweep the new screens for loading/empty/error states, touch targets, dynamic type and colour-only meaning, then complete the PR template with the manual verification record.

**Acceptance criteria:**
- [x] Every new screen has loading, empty, error and retry states
- [x] Touch targets ≥ 44×44 pt, no colour-only meaning, money figures and times survive large dynamic type
- [ ] PR body answers all six template sections, with the four manual cases listed under Verification

**Verification:**
- [x] `npx tsc --noEmit -p apps/mobile`
- [x] `npm run lint --workspace @essentials/mobile`
- [x] `npm test --workspace @essentials/api` (regression only — no API changes expected)
- [x] Metro bundle: `expo export --platform android` succeeds with the new routes (3745 modules)
- [x] Parity audit vs the web slot editor: Free toggle, over-ceiling warning, confirmed-fee lock, slot fee ≥ 1
- [x] `npm test --workspace @essentials/mobile` — 33 tests across the three helpers
- [ ] Device/emulator pass: render the four screens and the four manual cases

**Dependencies:** Tasks 2, 3, 4, 5

**Files likely touched:**
- `apps/mobile/app/event/[id]/slots.tsx`
- `apps/mobile/app/budgets.tsx`
- `apps/mobile/app/(tabs)/gigs.tsx`

**Estimated scope:** Small
