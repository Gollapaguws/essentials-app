# SES follow-up reply — import count, consent, and live safeguards

Reply to the 2026-12-07 17:21 UTC message on the sending-pause case for account
`972462359789` (`eu-north-1`). The appeal itself is in
`ses-sending-pause-appeal.md`; this file answers the five questions AWS asked
and corrects one claim in the original appeal.

**The correction matters.** The appeal said "4,965 subscribers, all confirmed in
phpList." That is true of the `confirmed` flag and false as a description of
double opt-in. The 26 Nov import set `confirmed=1` directly; it did not send
confirmation emails. Do not repeat "all confirmed" without that distinction.

## What the database shows (measured 2026-12-07 19:15 UTC)

| Fact | Value |
|---|---|
| List 2 members now | 0 (cut over; 4,965 imported addresses held in quarantine) |
| Members whose `entered` date is 2026-11-26 | 4,965 (all of them) |
| Quarantine list `entered` range | 2026-11-26 00:32:29 – 00:37:36 |
| Imported on 2026-11-26 | 15,519 addresses |
| Removed and audited | 10,554 (10,488 + 66; includes the 53 purged on 7 Dec) |
| At the time of AWS's 5,018 figure | 5,018, then 53 proven-dead removed |
| `confirmed=1` | 4,965 |
| `optedin=1` / `subscribepage` set | 0 / 0 |
| `Import by admin` history rows | 23,278 |
| `Subscription` / `Confirmation` history rows in the whole database | 1 / 1, both 2026-11-23, user `root@essentialsedm.com` (not on list 2) |
| SES suppression list | 1,462 (1,460 BOUNCE, 2 COMPLAINT), newest 2026-12-06 06:56:59 UTC |
| Enforcement | `SHUTDOWN`, `SendingEnabled: true`, `ProductionAccessEnabled: true` |
| Sends since 2026-12-05 17:00 UTC | none |

So the answer to "how many of the 5,018 came from the import" is **all of
them**. There is no organic signup on this list to offset the number. Every
address on it was loaded by the 26 Nov admin import.

## Paste this as the reply

> Subject: Re: SES sending pause — account 972462359789 (eu-north-1)
>
> Thank you for the detailed follow-up. Direct answers below, including one
> correction to our earlier message.
>
> **1. How many of the remaining subscribers came from the 26 November import?**
>
> All of them. At the time of your message the list held 5,018; all 5,018 were
> loaded by the single admin import on 26 November. On 7 December we removed 53
> addresses that the RCPT pass proved non-existent, leaving 4,965. Those 4,965
> imported addresses are now on a quarantine list, not on the newsletter list:
> as of 7 December the newsletter list holds only addresses that have
> re-confirmed, which is currently none. All 4,965 have an `entered` timestamp
> of 26 November 2026 (00:32–00:37 UTC). There are no organic subscribers on
> this list.
>
> The import held 15,519 addresses. We have removed and audited 10,554 of them;
> 4,965 remain. The database records 23,278 `Import by admin` history entries,
> and exactly one `Subscription` and one `Confirmation` event in the entire
> database — both on 23 November for `root@essentialsedm.com`, our own admin
> address, which is not on the list.
>
> **2. What "confirmed" means in phpList, and whether these were double opt-in**
>
> `confirmed=1` is a flag, not proof that the address owner clicked a
> confirmation link. An admin import can set it directly, and ours did. The
> public signup form does use double opt-in — it sends a "Request for
> confirmation" email and only sets `confirmed` when the recipient follows the
> `?p=confirm` link — but the 26 November migration bypassed that flow and sent
> no confirmation emails. We are not claiming the imported segment is double
> opt-in.
>
> Our earlier production-access note described the list as double opt-in. That
> was accurate for the public form but not for this imported segment, and we are
> correcting it here.
>
> **3. Where the list came from and how consent was obtained**
>
> The addresses are from our own legacy newsletter list, collected through our
> signup forms over many years. They were not purchased, rented, scraped or
> shared with anyone. The limitation is evidential: only the addresses were
> migrated into phpList, not the legacy opt-in records, so we cannot produce a
> per-address opt-in record for them from the current system. If you require
> documentary evidence of the original opt-ins, tell us what form you will accept
> and we will search the legacy archives. We will not assert consent we cannot
> evidence.
>
> **4. How we will get consent before mailing**
>
> We will treat every imported address as unconfirmed until it re-confirms:
>
> - One re-permission email per address, plain text, no marketing content, a
>   single confirm link, sent once only.
> - Only addresses that click confirm enter the newsletter list. Non-responders
>   are suppressed and not mailed again.
> - Re-permission runs in small batches under the same bounce ceiling, with the
>   SES suppression list applied first.
> - New subscribers continue to use the double opt-in form.
>
> Because sending is paused, this cannot start yet. Batch 1 is prepared as a
> 500-address plain-text draft; it stays a draft until sending is reinstated. We
> propose it as the first post-reinstatement send, unless you prefer a different
> sequence. If you would rather we not send a re-permission request at all, we
> will suppress the imported list and rebuild from the public form only.
>
> **5. Signup form and how people unsubscribe**
>
> - Signup: `https://newsletters.essentialsedm.com/lists/?p=subscribe` (list
>   "ESSENTIALS Newsletter"). Double opt-in: the form emails a per-subscriber
>   link to `https://newsletters.essentialsedm.com/lists/?p=confirm&uid=<one-time
>   hash>`, and `confirmed` is not set until that link is opened.
> - Unsubscribe: every campaign carries the `List-Unsubscribe` and
>   `List-Unsubscribe-Post: List-Unsubscribe=One-Click` headers (RFC 8058),
>   pointing at `https://newsletters.essentialsedm.com/lists/?p=unsubscribe`.
>   phpList processes it immediately. `?p=donotsend` is also honored as a
>   blacklist. The stored campaign footer also carries a visible "opt-out
>   completely" link built from the per-recipient `[UNSUBSCRIBEURL]`; campaign 7
>   carried that footer.
>
> **6. Which of the three safeguards are live today**
>
> | Safeguard | Status |
> |---|---|
> | Reconcile against the SES suppression list | Partially live. The 1,462-entry suppression list was reconciled into the phpList blacklist. Bounce and complaint events are blacklisted automatically every five minutes (SNS → SQS → worker; last run today 19:15 UTC, 0 events). A full pre-campaign re-sync is documented but manual — it is not scheduled. |
> | SMTP RCPT validation | Not live as a recurring control. One pass completed 6–7 December over 5,031 addresses: 59 non-existent, 7 no-MX, 153 policy-blocked, 89 catch-all, 2,866 unreachable over IPv4-only, 1,530 not probed. Results are kept in `_smtp_verify_20261206`. No schedule. |
> | Domain hard-bounce gate (≥50% over ≥5 sends) | Not live. The query exists in the sending plan but has no cron or automation; it is a manual pre-send check. |
>
> The only automated hygiene control running today is the bounce/complaint
> worker. The staged ramp (500 / 900 / 1,600 / 1,716) is prepared but not
> started; sending remains `SHUTDOWN`.
>
> Current state: `SHUTDOWN`, `SendingEnabled: true`, 1,462 suppressions (1,460
> bounce, 2 complaint; newest 6 December), no sends since 5 December 17:00 UTC,
> newsletter list at 0 members, 4,965 imported addresses quarantined pending
> re-confirmation.
>
> We are asking for the pause to be lifted so the re-permission send can run at
> canary volume. No marketing mail will go to any imported address until it
> re-confirms, and we will report the bounce and complaint rate for that send.

## Before sending

- [ ] Decide the consent route: re-permission (first send at canary volume) or
      suppress the imported list and rebuild. Do not promise re-permission if
      the account holder will not approve sending to the old list.
- [ ] Search the legacy archives for opt-in records. If any exist, offer a
      sample before AWS asks again. Do not describe them as double opt-in unless
      they are.
- [x] Visible unsubscribe link confirmed in the stored campaign footer
      (`phplist_message.footer`, message 7). No change needed; the earlier claim
      that it was missing was based on the body tail and was wrong.
- [ ] Re-run the list count and suppression count immediately before sending;
      the figures above are from 2026-12-07 19:15 UTC.
