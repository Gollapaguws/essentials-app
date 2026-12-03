# Implementation Plan: Slots, budget and pay in the mobile app (V1)

Source spec: [`docs/spec-mobile-slots-budget-pay.md`](../docs/spec-mobile-slots-budget-pay.md)

## Overview

Give the Expo app the three operations promoters and DJs currently need a desk for: a DJ sees what a slot pays before applying, a promoter can re-plan a night's slots and set or raise its budget ceiling, and a promoter can see every upcoming night's committed spend and remaining headroom. No API or schema change is expected — every endpoint already exists and is exercised by the web dashboard.

## Architecture decisions

1. **Read plan fields from `/events/manage/list`, not `GET /events/:id`.** The detail endpoint returns no `slots` and strips `budget`/`djFeePerHour` from non-managers. The manage list returns `budget`, `djFeePerHour`, `slotCount`, `slotMinutes`, `slotStartMinute` and the slot array, and is already the dashboard's source.
2. **Money numbers come from `/events/budgets`.** `manage/list.committed` sums confirmed slot *fees*; `budgets.committed` sums actual `performanceFee` plus door fees. They can differ. The plan screen uses `manage/list` for editable fields and `budgets` for `committed`/`remaining`/`overBudget`, keyed by event id, so both screens agree.
3. **New logic lives in plain modules, not components.** `apps/mobile` has no test runner, so fee formatting, UTC `HH:MM` conversion, validation bounds and budget-state derivation go in `apps/mobile/lib/*` where `tsc` can check them.
4. **UTC is the display rule.** `buildSlots` derives times from `Date.UTC` and labels with `getUTCHours`. Slot times render from the server's `label` or via UTC getters; `toLocaleTimeString()` is banned for slot times.
5. **DJ slot detail is expandable in place.** There is no per-slot GET; expanding the existing card avoids a new route or passing a payload through navigation params.
6. **Role gating mirrors the API.** Slot editing is `promoter` + `admin` only (`@Auth` on both PATCH routes). `venue_manager` can read the night and its budget but must not see the editor.

## Task list

### Phase 1: Foundation

- [x] Task 1 — Shared types and pure helpers (`packages/api-client`, `apps/mobile/lib`)
- [x] Task 2 — DJ slot pay detail on the Gigs tab

### Checkpoint: Foundation

- [x] `npx tsc --noEmit -p apps/mobile` and mobile lint pass
- [ ] Gigs tab renders fees, UTC times, roles, BPM and the fee-unconfirmed state on a seeded night
- [ ] Review with human before starting the editor

### Phase 2: Core features

- [x] Task 3 — Promote a night's slot plan screen with save and refusal handling
- [x] Task 4 — Per-night budget ceiling on the same screen
- [x] Task 5 — Upcoming nights budget list

### Checkpoint: Core features

- [ ] Re-planning an event with no applications changes the slot list
- [ ] The frozen-plan `409` and the below-committed `409` both surface verbatim
- [ ] Totals on the nights list equal the sum of its rows
- [ ] Review with human before polish

### Phase 3: Polish

- [ ] Task 6 — Cross-cutting states, accessibility pass, PR verification record

### Checkpoint: Complete

- [ ] All spec acceptance criteria met
- [x] Typecheck and lint green; API suite unchanged and green
- [ ] Manual cases from the spec recorded in the PR

## Sequencing note

Task 2 is independent of Tasks 3–5 and can run in parallel. Tasks 3 and 4 touch the same screen and must be sequential; Task 5 reuses Task 4's helpers and can follow either.

## Risks and mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Local-time formatting shifts every slot (`buildSlots` is UTC) | High — wrong times on every card | Render `label` or UTC getters; add a helper and use it everywhere |
| `manage/list` orders by `date desc` and caps at 200 rows | Medium — a deep-linked old night may not be found | Search pages up to `limit=200`; show a clear "not found" rather than a blank form. Opening the screen from the event card always works. |
| `manage/list.committed` ≠ `budgets.committed` | Medium — two screens disagree on money | Display budget figures only from `/events/budgets`; never recompute committed client-side |
| No mobile test runner | Medium — logic regressions land silently | Keep logic in `lib/*` behind `tsc`; exercise the four manual cases and record them |
| `venue_manager` sees the editor but the PATCH 403s | Medium — dead end | Gate the entry point on role, matching `@Auth` |
| API refusal wording changes and the UI copy drifts | Low | Render `ApiError`'s message verbatim; never restate refusals in local copy |
| Adding a dependency by habit (a date or currency library) | Low | `AGENTS.md` bans it without asking; helpers are small and local |

## Open questions

- If the 200-night cap proves too tight for the plan screen, is a promoter-scoped `GET /events/:id/plan` acceptable? It is an API change and needs approval before build.
- Should the nights list be its own tab or a link from the Events tab? Plan assumes a route reached from the Events header, not a new tab.
- Is `venue_manager` ever meant to re-plan slots on mobile? Today the API says no.

## Definition of done

Mobile typecheck and lint pass, the spec's R1–R4 criteria hold on a seeded night, no API/schema change, no new dependency, and the PR uses `.github/PULL_REQUEST_TEMPLATE.md` with the manual cases recorded under Verification.
