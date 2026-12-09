# SES sending-pause appeal — ready-to-paste text

Account `972462359789`, region `eu-north-1`, `EnforcementStatus: SHUTDOWN`
since the bounce spike in the 16:00 UTC hour of 2026-12-05.

**How to submit.** There is no CLI/API path: the Support API returns
`SubscriptionRequiredException` on this account, so no case can be created
programmatically, and the pause cannot be cleared with
`PutAccountSendingAttributes` because `SendingEnabled` is already `true`.
Submit by **replying to the pause notification email AWS sent to the account
contact address**, or through **SES console → Account dashboard → the
"sending paused" banner**. Paste the block below.

> **Post-send correction (2026-12-07 19:15 UTC).** The sentence "4,965
> subscribers, all confirmed in phpList" describes the `confirmed` flag, not
> double opt-in. The 26 Nov import set `confirmed=1` directly and sent no
> confirmation emails; only one address in the database has ever completed a
> double opt-in, and it is the admin address, not list 2. AWS's follow-up asked
> about exactly this. Answer it with `ses-followup-reply.md`; do not repeat
> "all confirmed" as though it meant opt-in.

---

## Appeal text

> Subject: Request to reinstate sending — account 972462359789 (eu-north-1)
>
> Our account was paused on 2026-12-05 after a single campaign-hour produced
> 2,603 sends and 1,530 hard bounces (58.8%), taking `Reputation.BounceRate`
> to a 12.89% peak against the 5% threshold. We have identified the cause,
> removed it from our list, and are asking for the pause to be lifted.
>
> **What caused the spike.** The campaign went to list 2, which held 15,519
> addresses loaded by a single admin import on 2026-11-26; none of them had
> opened an earlier campaign. The bounce volume was concentrated in a few
> domains rather than spread evenly across the list. 8,146 of the list were
> `@uct.ac.za` addresses, and of the 1,242 reached before AWS paused sending,
> 1,215 hard-bounced (97.8%). In the same partial send `gmail.com` — the
> largest unaffected provider — was 489 sends and 20 bounces (4.1%). The
> addresses that failed were unverified imports, not subscribers who had
> engaged with us.
>
> **What we did on 2026-12-06 and 2026-12-07.** We purged every address that
> the evidence showed could not be mailed, and recorded each removal in an
> audit table so the change is reversible and reviewable:
>
> - Removed **10,488** addresses from the list and added them to phpList's
>   blacklist, which excludes them at send time: 1,668 that had hard-bounced,
>   were already on the SES suppression list, or were already blacklisted;
>   8,584 on domains measured at ≥50% bounce with ≥5 sends (uct.ac.za 8,146,
>   mweb.co.za 204, webmail.co.za 130, telkomsa.net 81, vodamail.co.za 23);
>   235 on domains with no MX or A record; and 1 malformed address.
> - Ran an SMTP RCPT validation pass and removed a further **66**: 59 mailboxes
>   the receiving server reported as non-existent (`550 5.1.1`) and 7 on
>   domains that no longer resolve (one publishes a null MX, `0 .`).
> - Reconciled against the SES suppression list, which we now treat as
>   authoritative: 1,462 addresses (1,460 bounce, 2 complaint), all present in
>   the phpList blacklist.
>
> The list is now **4,965 subscribers, all confirmed in phpList**, down from
> 15,519; **10,554 removals** are recorded in the audit table. There have been
> no sends since 2026-12-05 17:00 UTC. Lifetime complaints are **2** — a 0.0%
> complaint rate.
>
> **What we will do to keep this below threshold.** No imported, purchased or
> third-party lists; subscribers arrive only through our signup form. Before
> every campaign we reconcile the list with the SES suppression list, run SMTP
> RCPT validation, and will not send to a domain that shows ≥50% hard bounces
> across ≥5 sends. After every campaign we read the account's
> `Reputation.BounceRate` and `Reputation.ComplaintRate` and stop sending if
> hard bounces exceed 2% or complaints exceed 0.1%. Campaigns are paced in
> batches with phpList's auto-throttle rather than sent in one burst.
>
> Our production-access review (case `179648594700246`) is `GRANTED` and the
> sending domain remains authenticated (DKIM and custom MAIL FROM on
> `bounce.essentialsedm.com`). Bounce and complaint notifications flow through
> SNS to SQS and are applied to the phpList blacklist automatically every five
> minutes.
>
> Please reinstate sending on account `972462359789` in `eu-north-1`. We will
> report the bounce and complaint rate for the first campaign after
> reinstatement.

## Facts to have ready if they ask

| Item | Value |
|---|---|
| Account / region | `972462359789` / `eu-north-1` |
| Enforcement | `SHUTDOWN`, `SendingEnabled: true`, `ProductionAccessEnabled: true` |
| Trigger hour | 2026-12-05 16:00 UTC — 2,603 sends, 1,530 bounces |
| Peak `Reputation.BounceRate` | 12.89% (CloudWatch daily maximum, account-level) |
| Lifetime `Reputation.ComplaintRate` | 0.0% (2 complaints in 1,462 suppressions) |
| List before / after | 15,519 → 4,965 (`confirmed=1`, not double opt-in) |
| Purged / audited | 10,554 rows (10,488 + 66) in `_purge_audit_20261206` |
| SES suppression list | 1,462 (1,460 BOUNCE, 2 COMPLAINT), all blacklisted |
| Campaign 7 sends / bounces | 2,594 sent, 1,627 bounce rows; uct 1,242/1,215, gmail 489/20 |

## Before sending

- [ ] Re-run `aws sesv2 get-account --region eu-north-1` and confirm
      `EnforcementStatus` is still `SHUTDOWN` (otherwise no appeal is needed).
- [ ] Confirm the list count has not drifted from 4,965.
- [ ] Paste from the account contact address so the reply thread matches the
      pause notice.
