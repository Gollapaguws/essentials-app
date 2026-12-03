Promoters have to be at a desk to plan a night's slots, cap its spend, or re-price the headline set, and DJs have to be at a desk to see what a slot actually pays. This puts the three existing dashboard operations on the phone, with the same refusals and the same numbers.

## Intent

A promoter can build or re-plan a night, set or raise its budget ceiling, and re-price a single slot from the venue, and a DJ can judge a gig from their phone before applying. No new capability: every endpoint already exists and is exercised by the web dashboard.

## What changed

- `packages/api-client/index.ts` — types for the manage-list row (`ManagedEventRow`, `EventSlotRow`), budgets (`BudgetOverview`, `BudgetNight`) and open gigs (`OpenGigEvent`, `OpenGigSlot`), so the screens stop declaring parallel local interfaces.
- `apps/mobile/lib/money.ts` — `formatRand`, `formatSlotFee` (0 reads "Fee to be confirmed"), `formatRemaining`, `formatDuration`, `minutesBetween`, `feeContext`.
- `apps/mobile/lib/slotPlan.ts` — API bounds (`1–12` slots, `30–480` minutes), `HH:MM` parsing, the dashboard's pre-fill defaults, `validatePlan`, `validateSlotFee`.
- `apps/mobile/lib/budget.ts` — `budgetState` distinguishing "no ceiling" from "spent", `slotFillLabel`.
- `apps/mobile/app/(tabs)/gigs.tsx` — open slots expand in place to show fee, time, role, BPM, genres and a derived hourly context. **Applying moved from a tap on the slot to an explicit button inside the expanded card.** Taken slots read as taken.
- `apps/mobile/app/event/[id]/slots.tsx` (new) — plan editor: rate (with a Free toggle), slot count, length, start, budget ceiling, per-slot fee override, save with API refusals shown verbatim, inline application queue behind "Review applications".
- `apps/mobile/app/budgets.tsx` (new) — every upcoming night with budget, committed, remaining, fill count and totals; over-budget nights flagged in text.
- `apps/mobile/app/event/[id].tsx` — "Slots & budget" entry point, promoter/admin only, matching what the API authorises.
- `apps/mobile/app/(tabs)/events.tsx` — a Budgets button in the feed header.
- `apps/mobile/package.json` + `package-lock.json` — `test` script and the Vitest devDependency.
- `apps/mobile/lib/*.spec.ts` (new) — 33 Vitest cases for the three helpers; `test` script added to the mobile workspace and Vitest pinned as a devDependency (deduped to the 4.1.12 copy web/api-client already use), run in CI.
- `CHANGELOG.md` — a Mobile entry under Unreleased.
- `docs/spec-mobile-slots-budget-pay.md`, `tasks/plan.md`, `tasks/todo.md` — the spec and the plan this was built from.

Reviewer notes: the mobile app has no component test runner, so the rules live in `lib/*` where Vitest can hold them and where `tsc` checks them. Slot times are rendered from the server's UTC `label`; `buildSlots` derives them from `Date.UTC`, so a local formatter would shift every card.

## Affected surface

- **Mobile, DJ role:** Gigs tab (open slots, expand, apply).
- **Mobile, promoter/admin:** Events feed → Budgets; Event detail → Slots & budget (save plan, set ceiling, set one slot's fee).
- **Mobile, venue manager:** sees the night and its budget, no slot editor (the API refuses `PATCH /events/:id/slots` for that role).
- **API:** read-only use of `GET /auth/me`, `GET /events/manage/list`, `GET /events/budgets`, `GET /artists/gig-calendar`, `GET /artists/applications`, plus `PATCH /events/:id/slots` and `PATCH /events/:id/slots/:slotId/fee`. No route, DTO, schema or migration change.
- **Web dashboard:** untouched.

## Acceptance criteria

- [x] A DJ sees each open slot's fee, time, role, BPM and genres, with a zero fee reading "Fee to be confirmed" and taken slots unapplyable.
- [x] A promoter can pre-fill, validate and save a night's plan; the screen re-reads the manage row rather than trusting local state.
- [x] The frozen-plan and below-committed refusals render the API's message verbatim with the promoter's edits intact.
- [x] Budget, committed and remaining come from `/events/budgets`; committed is never recomputed from slot fees.
- [x] An unbudgeted night reads "No ceiling set", distinct from "R0 left", and an over-budget night is flagged in text.
- [x] A confirmed slot shows "fee locked"; a slot fee below R1 is refused inline rather than as a 400.
- [x] Mobile typecheck, lint, unit tests and Metro bundle pass; no API or schema change.

## Verification

```bash
npx tsc --noEmit -p apps/mobile          # clean
npm run lint --workspace @essentials/mobile   # clean
npm test --workspace @essentials/mobile       # 33 tests, 3 files
npm test --workspace @essentials/api          # 67 suites, 569 tests (regression only)
npm test --workspace @essentials/api-client   # 8 tests
npx expo export --platform android --output-dir /tmp/expo-export-check   # 3745 modules, success
```

Checked by hand: **nothing rendered.** There is no emulator or device in this environment, so no screen has been seen and the two `409` paths were not exercised against seeded data. Still to do before merge: the four manual cases in `tasks/todo.md` (re-plan with no applications; re-plan with a pending application; budget below committed; compare two budget rows against the dashboard).

## Rollback

Revert the commit. The change is additive on mobile — two new routes, three new `lib` modules, and small edits to three existing screens — with no API, DTO, Prisma or migration changes, so nothing server-side needs restoring. If only the gigs-tab behaviour is unwanted, revert `apps/mobile/app/(tabs)/gigs.tsx` alone; the other screens do not depend on it.
