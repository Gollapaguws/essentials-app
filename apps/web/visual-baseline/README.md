# Visual baseline

Committed renders of the light console, one per route and width. Written by
`npm run check:visual -- --update` after `npm run render:console`.

These exist because nothing on the light-theme branch was ever rendered: a token
or font change can pass every other check and still wreck a screen.

`npm run check:visual` compares the current renders in `artifacts/console`
against these and fails when more than 0.2% of a screen's pixels move.

Regenerate rather than committing stale images — a render needs a running
dashboard and a signed-in account:

```bash
CONSOLE_EMAIL=… CONSOLE_PASSWORD=… npm run render:console
npm run check:visual -- --update
```

Without renders, `npm run check:visual` prints `SKIP` and exits 0. That is a
skipped check, not a passing screen.
