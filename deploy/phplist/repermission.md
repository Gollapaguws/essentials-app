# Re-permission — 26 Nov import, batch 1

Status: **prepared and cut over, not sent.** SES is still `SHUTDOWN`, so no
re-permission email has been mailed. `repermission-activate.sql` was run on
2026-12-07: list 2 now holds only re-confirmed addresses, which today is zero.
All 4,965 imported addresses are still on the quarantine list, so the cut-over
is reversible until the quarantine list is dropped.

## What exists

| Object | Value |
|---|---|
| Audit table | `_repermission_20261207` (500 rows, all `prepared`) |
| Quarantine list | `RP quarantine - 26 Nov import` (id 5, 4,965 members, `active=0`) |
| Batch 1 list | `RP1 - re-permission batch 1` (id 6, 500 members, `active=0`) |
| Draft message | id 8, "Please confirm you want to keep receiving ESSENTIALS", `status=draft`, `sendformat=text` |
| Confirmation page | `https://newsletters.essentialsedm.com/repermission-confirm.php?t=[uuid]` |

The quarantine list is a copy, not a move. `repermission-prepare.sql` does not
delete anyone from list 2. That keeps the current list intact while the consent
flow is reviewed; `repermission-activate.sql` makes the cut-over.

Batch 1 is 500 addresses selected deterministically by
`MD5(CONCAT('rp1:', email))`, stratified by receiving domain, and excludes
blacklisted addresses and the `not_exist`, `no_mx`, `unverifiable_catchall`, and
`blocked_policy` results from the December RCPT pass. It is a canary, not the
whole list.

## How confirmation works

`repermission-confirm.php` is mounted at the document root, because
`/lists/.htaccess` denies arbitrary PHP files. The campaign link uses phpList's
per-recipient `[uuid]` placeholder; no new user attribute is needed.

- **GET** shows a page and a button. It never changes the list, so mail
  scanners and link prefetchers cannot record consent.
- **POST** checks the UUID, refuses blacklisted/suppressed rows, sets
  `confirmed=1`, inserts the address into list 2, removes it from the
  quarantine and batch lists, and writes `confirmed_at`, `confirm_ip`, and a
  `phplist_user_user_history` row.
- The raw token is not stored in the audit table; only `SHA2(uuid, 256)`.

The page is `noindex`, uses prepared statements, and returns the same generic
response for unknown tokens.

## Sending, after AWS lifts the pause

1. Run the gate in `post-reinstatement-sending-plan.md`; `EnforcementStatus`
   must no longer be `SHUTDOWN`.
2. Review message 8 in **Campaigns**. Send one test to a mailbox you control and
   confirm the link opens the button page, not a confirmation.
3. Submit the campaign. It targets only `RP1 - re-permission batch 1`, not list
   2. Keep the 24-hour hold and the bounce ceiling from the plan.
4. Run `repermission-report.sql` to mark rows `sent` and to close any address
   that reached the phpList blacklist.
5. `repermission-activate.sql` **has already been run** (2026-12-07). It removed
   every quarantined address from list 2 unless its audit row is `confirmed`, so
   list 2 is consent-only from that point and currently holds 0 members.
   Re-running it after later batches is safe and keeps the boundary enforced.

Because the cut-over ran, any document quoting "4,965 on list 2" is describing
pre-cut-over state. The live figures are: list 2 = 0, quarantine = 4,965,
batch 1 = 500.

## Re-running / later batches

`repermission-prepare.sql` is safe to re-run: it reuses the lists and message,
and the `@already` guard stops a second selection into batch 1.

### Batch 2 — `repermission-prepare-batch2.sql`

Batch 2 is written but **not built**: as of 2026-12-07 batch 1 has not been
sent (message 8 is still `draft`, 0 sends), so there are no outcomes to build
a second batch from. The script enforces that with a gate — while any batch 1
audit row is still `prepared` it aborts via `SIGNAL` before creating a list,
message or audit row. Verified: it exits 1 with
`batch 1 not closed out: send it, then run repermission-report.sql first`.

Order, once sending is reinstated:

1. Submit batch 1 (message 8, list 6).
2. `SET @batch := 1;` in `repermission-report.sql` and run it, so bounces and
   complaints are recorded before batch 2 is chosen.
3. Run `repermission-prepare-batch2.sql`. It creates list 7
   (`RP2 - re-permission batch 2`), writes 500 stratified audit rows with
   `batch_no = 2`, and clones message 8 into a *separate* draft linked only to
   RP2 — submitting one batch can never mail the other.
4. Submit the RP2 draft, then report it with `SET @batch := 2;`.

Differences from batch 1 that matter:

- Quotas are proportional to what is left in each bucket, not batch 1's fixed
  163/125/95/74/43, because the pool shrank unevenly.
- Anyone with an audit row at all is excluded, whatever their batch 1 outcome,
  so no address is asked twice.
- Blacklisted addresses and the `not_exist` / `no_mx` / `unverifiable_catchall`
  / `blocked_policy` SMTP results are excluded, as in batch 1.

Measured 2026-12-07 with batch 1 still unsent: eligible pool 4,216
(`gmail` 1,370 · other 1,055 · `microsoft` 802 · `yahoo`/`aol` 625 · academic
364). A dry run of the selection returned exactly 500 with quotas
gmail 162 · other 126 · microsoft 95 · yahoo/aol 74 · academic 43, zero overlap
with batch 1, zero blacklisted, zero missing UUIDs. Re-check these numbers when
batch 1 is actually reported; they will drift.

`repermission-report.sql` is now batch-scoped (`@batch` at the top of the file).
It resolves list and message from the batch number instead of matching on
subject, which would otherwise sync the wrong batch once two messages share the
subject line.

## Verify

```bash
docker exec -i phplist-db-1 sh -c \
  'mariadb -uroot -p"$MARIADB_ROOT_PASSWORD" phplist' < repermission-report.sql

curl -s -o /dev/null -w '%{http_code}\n' \
  'https://newsletters.essentialsedm.com/repermission-confirm.php?t=00000000-0000-0000-0000-000000000000'
# expect 404
```

End-to-end tested on 2026-12-07 with a throwaway subscriber: GET 200 showed the
button, POST 200 confirmed, the audit row moved to `confirmed`, the user landed
in list 2, and the test rows were removed. List 2 returned to 4,965.

## Rendering check — 2026-12-07

Message 8 was composed for two real batch recipients through phpList's own
`precacheMessage()`, `getConfig()`, and `parsePlaceHolders()`, following the
same branch and order as `sendEmail()` for a plain-text campaign. Nothing was
sent and no row changed (500 audit rows stayed `prepared`, list 2 stayed 4,965).

| Recipient | `[uuid]` resolved to | DB `uuid` |
|---|---|---|
| okfernandes@gmail.com | `8525ea42-98a5-4c06-a103-eef85aa22558` | match |
| Justin_11@hotmail.com | `fd00648c-fc55-4d71-8b41-20d8e007e929` | match |

Both copies contained exactly one confirm link, carried that recipient's own
UUID, and had no leftover `[uuid]` or `[UNSUBSCRIBEURL]`. Fetching the first
rendered link returned HTTP 200 with "Keep receiving ESSENTIALS?", the button,
and `okfernandes@gmail.com`; the audit row stayed `prepared`.

Two things the render makes explicit:

- The footer's `[UNSUBSCRIBEURL]` expands to a `uid=<uniqid>` unsubscribe link,
  separate from the UUID used by the re-permission link.
- phpList appends its `-- powered by phpList` signature to text mail unless
  `EMAILTEXTCREDITS` is set. It is cosmetic but visible to recipients.
