# Spec: Slots, budget and pay in the mobile app — V1

Status: proposed (awaiting review)
Source: `docs/whats-next.md`, row 1 — *"Promoters can build and cap a night, and DJs can check what a slot pays, from a phone instead of the web dashboard."*

## Assumptions

1. **This is the next item** because it is listed first and the doc's own rule ("anything that stops money going wrong first") puts slot pay and the budget ceiling above presentation work. The travel-rate migration also calls itself a "next step"; if that is the real priority, say so and this spec becomes the following one.
2. Mobile parity, not a new capability. Every endpoint in scope already exists and is used by the web dashboard; no schema change is planned.
3. "Pay" means the fee a slot advertises (`EventSlot.fee`, derived from the event's hourly rate) and what a confirmed booking will earn — not a payout feature. Payments stay on the web.
4. The mobile app is Expo Router, role-gated by the same `JwtUser` roles as the API (`promoter`, `venue_manager`, `admin`, `artist`/DJ).
5. Offline support is out of scope: reads require connectivity, writes fail loudly.

## Objective

Promoters currently have to be at a desk to plan a night's slots, set a budget ceiling, or change one slot's fee, and DJs have to be at a desk to see what a slot pays. This ships the same three operations in the mobile app so a promoter can re-plan at the venue and a DJ can judge a gig from their phone.

Success: a promoter on a phone can build a night, set a ceiling, re-price the headline slot, and see the ceiling refuse an over-budget confirmation — with the same refusals and wording as the web dashboard. A DJ on a phone can see a slot's fee, hours, role and BPM band before applying.

## Scope check (capability map)

The row bundles three independently verifiable capabilities. No new module boundaries — each maps onto existing API surface.

| Module id | Responsibility | Depends on | API |
|---|---|---|---|
| `mobile-slot-plan` | Build/re-plan slots; hourly rate; per-slot fee override | — | `GET /events/:id`, `PATCH /events/:id/slots`, `PATCH /events/:id/slots/:slotId/fee` |
| `mobile-budget` | Per-night ceiling, committed, remaining, over-budget states | `mobile-slot-plan` (same event data) | `GET /events/budgets` (and event detail fields) |
| `mobile-slot-pay` | DJ-facing slot pay card on an open event | — | existing open-slot read used by `app/(tabs)/gigs.tsx` |

Build order: `mobile-slot-pay` (read-only, unblocks the DJ side) → `mobile-slot-plan` → `mobile-budget` (needs the plan editor's event screen).

## Current behavior

- `apps/mobile/app/(tabs)/gigs.tsx` already lists open slots with `fee`, `role`, `bpmRange` and `taken`/`applicants`, and a DJ's earnings totals. The pay information exists but is not presented as a decision aid (no hours, no budget context, no per-slot detail view).
- `app/(tabs)/events.tsx` lists upcoming events with headcount only; `app/event/[id].tsx` shows no slot or budget surface.
- The web dashboard owns all editing: `PATCH /events/:id/slots` (slot count, minutes, start, hourly rate, budget), `PATCH /events/:id/slots/:slotId/fee` (headline override), `GET /events/budgets` (all upcoming nights).
- API rules that the mobile UI must reproduce rather than re-implement:
  - A budget below money already committed to confirmed DJs/door hosts is refused (`409`, message names the committed amount).
  - Once any non-cancelled application exists, the plan (count, length, start, hourly rate) is frozen; only the budget may change (`409`).
  - The budget is a spending ceiling: confirmations stop when remaining < the next fee.

## Requirements and acceptance criteria

### R1 — DJ sees what a slot pays (`mobile-slot-pay`)

- R1.1 The Gigs tab shows, for each open slot: label, fee in `R` with thousands separators, start–end time as stored (UTC), slot role (e.g. headline) when set, and BPM band when set.
- R1.2 Each open slot expands in place to show the same figures plus the event title, date, venue, genres when set, and the derived per-hour context ("R450/h for 1h30").
- R1.3 A slot with `fee = 0` or a missing rate renders "Fee to be confirmed", never `R0`.
- R1.4 Taken slots and slots the DJ already applied to are visually distinct from open ones and cannot be applied to twice.
- R1.5 The applicant count shown is the API's count at fetch time; pull-to-refresh updates it.

**Acceptance:** with a seeded event of 4 slots, one priced differently, the Gigs tab and slot detail show 4 fees that match `GET /events/:id` to the cent; a `0` fee renders the unconfirmed copy; a second tap on an applied slot does not produce a second application.

### R2 — Promoter builds and re-plans a night (`mobile-slot-plan`)

- R2.1 From an event the promoter manages, a "Slots & budget" screen shows slot count, slot length, start time and hourly rate, pre-filled from `/events/manage/list` (the same source the table uses). `GET /events/:id` cannot serve this: it returns no `slots` and strips `budget`/`djFeePerHour` from non-managers.
- R2.2 Saving sends `PATCH /events/:id/slots` with `slotCount`, `slotMinutes`, `slotStart` (HH:MM) and `djFeePerHour`; the screen re-renders from the response, not from local state.
- R2.3 Client-side validation mirrors the API: slot count 1–12 (`SLOT_COUNT_RANGE`), length 30–480 minutes (`SLOT_MINUTES_RANGE`), rate ≥ 0 (0 means a free night, offered as a Free toggle as on the web), start a valid 24-hour `HH:MM`. Invalid input blocks submit with an inline message; it never round-trips a 400.
- R2.4 If the API refuses because applications exist (`409`), the screen keeps the promoter's edits visible, shows the API's message verbatim, and offers a "Review applications" action that opens the event's slot list.
- R2.5 A single slot can be re-priced via `PATCH /events/:id/slots/:slotId/fee` while it has no confirmed booking; a confirmed slot shows "fee locked" and offers no editor (as the web does). The fee is a whole number ≥ 1 (`SlotFeeDto`), because a free night is set through the hourly rate. The endpoint's refusal is surfaced the same way as R2.4.
- R2.6 The screen is reachable only by `promoter` and `admin`, matching `@Auth("promoter", "admin")` on both slot endpoints. `venue_manager` can read the night and its budget but cannot re-plan it; the entry point is hidden for that role and a direct deep link shows a permission message rather than a form that will 403.

**Acceptance:** re-planning an event with no applications changes slot count/length/start/rate and the slot list re-renders with the new times; the same request against an event with one pending application returns the frozen-plan message and no field changes; a DJ hitting the route directly gets the permission state, not an empty form.

### R3 — Promoter sees and sets the ceiling (`mobile-budget`)

- R3.1 The Slots & budget screen shows `budget`, `committed`, `remaining`, and whether the night is over budget, using the same definitions as `GET /events/budgets` (committed = confirmed/completed DJ `performanceFee` + door-host fees; `remaining` is null when `budget = 0`).
- R3.2 The budget field accepts a new ceiling, including raising it to unblock a refused confirmation. A value below `committed` is blocked client-side *and* the API's `409` is shown verbatim if it still occurs.
- R3.3 A "Upcoming nights" screen lists every upcoming night the user can see with budget, committed, remaining and a count of confirmed/total slots, ordered by date, plus totals. Over-budget nights are flagged with text, not colour alone.
- R3.4 The screen distinguishes "unbudgeted" (`budget = 0`, no ceiling, `remaining` null) from "R0 remaining"; these are different states and both must be readable.
- R3.5 Amounts over R1 000 render with separators and no decimals, matching the web dashboard; a currency symbol is never omitted.

**Acceptance:** for an event with budget 10 000 and 4 500 committed, the screen reads remaining 5 500; lowering the budget to 4 000 is refused with the committed figure in the message; an unbudgeted night shows "No ceiling set" rather than "R0 remaining"; totals equal the sum of the listed nights.

### Cross-cutting

- R4.1 Loading, empty, and error states exist for every new screen, with a retry that re-runs the fetch.
- R4.2 Every money figure comes from the API; no client-side arithmetic decides whether a confirmation is allowed, and no rounding is introduced.
- R4.3 Touch targets are ≥ 44×44 pt, labels are not colour-only, and dynamic type does not clip the money figures or slot times.
- R4.4 No new dependency is added without asking first (`AGENTS.md`).

## Technical notes

- Reuse `@essentials/api-client` `api.get` / `api.patch`; add typed request/response shapes there if the mobile app currently declares local interfaces (as `gigs.tsx` does) — do not fork a second client.
- `PATCH /events/:id/slots` takes `slotStart` as 24-hour `HH:MM` (`parseSlotStart` rejects anything else) and stores minutes after midnight. The bounds live in `apps/api/src/events/slots.ts` (`SLOT_COUNT_RANGE`, `SLOT_MINUTES_RANGE`); import or mirror those constants rather than re-typing the numbers.
- **Slot times are UTC.** `buildSlots` builds from `Date.UTC(...)` and labels them with `getUTCHours()`, so `startsAt` must be rendered with UTC getters or the server's own `label` string. `toLocaleTimeString()` on a non-UTC device silently shifts every slot.
- The plan fields (`slotCount`, `slotMinutes`, `slotStartMinute`) live on the `/events/manage/list` row. `slotStartMinute` is a minute-of-day, not a Date, so `HH:MM` is plain division with no timezone involved — unlike `startsAt`/`endsAt`.
- The API is the only place that decides "may this be confirmed". Mobile renders the answer; it does not pre-empt it with its own budget maths.
- `apps/mobile` has no test runner configured. New logic that can be extracted (fee formatting, remaining/over-budget derivation, validation bounds) should live in plain modules that `npx tsc --noEmit -p apps/mobile` checks, with Jest-style tests only if a runner is approved.

## Commands

```bash
npx tsc --noEmit -p apps/mobile          # mobile typechecks
npm run lint --workspace @essentials/mobile
npm test --workspace @essentials/api     # when API behaviour changes (it should not)
npm run build --workspace @essentials/web
```

## Testing strategy

- **Primary gate:** TypeScript + lint, since the mobile app has no test runner today.
- **Pure logic:** unit-test fee formatting, `remaining`/`overBudget` derivation and the validation bounds if a runner is approved; do not invent one as part of this feature.
- **Manual:** seeded night with no applications (re-plan), one pending application (frozen plan), a budget below committed (refusal), and a DJ account viewing the same night. Record which cases were actually exercised in the PR's Verification section.
- **API:** existing specs already cover `setSlots`, `setSlotFee` and `budgetOverview`; no API changes are expected, so a green `npm test --workspace @essentials/api` is a regression gate, not new coverage.

## Boundaries

- **Always:** run the mobile typecheck and lint before opening a PR; show API refusal messages verbatim; keep money formatting in one shared helper.
- **Ask first:** any API contract change, any new dependency, any change to `docs/whats-next.md` ordering.
- **Never:** compute a confirmation decision client-side, change budget/plan rules, add payments or payouts to the mobile app, or "fix" the web dashboard in the same branch.

## Out of scope (deferred)

- **A different fee per slot** — the *headline* fee override (`PATCH .../slots/:slotId/fee`) is already shipped and is exposed here, but broader per-slot rate rules are `whats-next` row 3.
- **One travel rate for every DJ** — separate migration, `whats-next` row 2.
- **Budget across all nights in analytics** — row 4; R3.3 shows a list and totals, not analytics charts.
- **Payments/payouts on mobile** — web only.
- **Offline editing / optimistic writes** — reads only, writes fail loudly.
- **Push notification when a confirmation is blocked by the ceiling** — not in this version.

## Open questions

1. Which `whats-next` row is actually next — this one, or the travel-rate migration that calls itself "next step"?
2. Does the DJ's slot detail need an "Apply" action in this version, or is it read-only and applying stays in Gigs? (Spec assumes read-only; the Gigs tab already owns applying.)
3. Is the mobile app meant for `venue_manager` too, or promoter/admin only? R2.6 assumes it inherits API roles.

## Success criteria

- All R1–R4 acceptance criteria hold on a real device against a seeded night.
- Mobile typecheck and lint pass; API suite unchanged and green.
- At least the four manual cases above are recorded in the PR.
- No new dependency, no API change, no schema change.
