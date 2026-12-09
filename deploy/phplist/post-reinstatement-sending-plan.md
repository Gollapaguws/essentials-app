# Post-reinstatement sending plan — first campaign under 2% bounce

The bounce spike that paused sending came from an imported segment, not from
the list as a whole. This plan mails the surviving list in four measured stages,
each with a bounce budget that keeps the cumulative hard-bounce rate below the
2% line, and it holds back every address the evidence says cannot be mailed.

Figures below were measured on 2026-12-07 15:30 UTC, after the §3 purge and the
finished RCPT verification pass. Re-run the §2 count before the first send.

## 1. Gate — nothing sends until all of these are true

| Check | Command | Must show |
|---|---|---|
| Enforcement lifted | `aws sesv2 get-account --region eu-north-1 --query 'EnforcementStatus'` | anything other than `SHUTDOWN` |
| Sending enabled | `... --query 'SendingEnabled'` | `true` |
| Quota headroom | `... --query 'SendQuota'` | `14/s`, `50,000/24h` |
| Identity verified | `aws sesv2 get-email-identity --email-identity essentialsedm.com --region eu-north-1 --query 'DkimAttributes.Status'` | `SUCCESS` |
| MAIL FROM verified | `... --query 'MailFromAttributes.MailFromDomainStatus'` | `SUCCESS` |
| No new suppressions | `aws sesv2 list-suppressed-destinations --region eu-north-1` | 1,462, no additions newer than 2026-12-06 |
| Event worker alive | `tail -20 /var/log/phplist-ses-events.log` | drains every 5 min, no `credentials` errors |
| List state | `SELECT COUNT(*) FROM phplist_listuser WHERE listid=2;` | `0` (consent cut-over ran 2026-12-07); quarantine list 5 holds 4,965 |
| No high-bounce domains | per-domain query below | no domain with ≥5 sends and ≥50% hard bounces |

Current state, 2026-12-07 15:30 UTC: `EnforcementStatus: SHUTDOWN`,
`SendingEnabled: true`, `ProductionAccessEnabled: true`, no sends since
2026-12-05 17:00 UTC. List 2 was cut over to consent-only on 2026-12-07 and now
holds 0 members; the 4,965 imported addresses are on quarantine list 5. Sending
is gated on AWS lifting the pause; the appeal text is in
`ses-sending-pause-appeal.md`.

**Consent gate added 2026-12-07.** AWS's follow-up establishes that all 4,965
remaining addresses came from the 26 Nov admin import and that `confirmed=1`
was set on import, not by double opt-in. Do not start stage 1 until the imported
segment has been re-permissioned (or AWS accepts the legacy consent). The reply
and the evidence are in `ses-followup-reply.md`; the prepared 500-address batch
and the list-2 cut-over are in `repermission.md`. The eligibility table below is
a deliverability filter, not a consent check.

Per-domain hard-bounce gate — any row returned is excluded from the stage:

```sql
SELECT d AS domain, sent, bounced, ROUND(100*bounced/sent,1) AS pct
FROM (
  SELECT SUBSTRING_INDEX(u.email,'@',-1) d,
         COUNT(*) AS sent,
         SUM(b.user IS NOT NULL) AS bounced
  FROM phplist_usermessage um
  JOIN phplist_user_user u ON u.id = um.userid
  LEFT JOIN phplist_user_message_bounce b
         ON b.user = um.userid AND b.message = um.messageid
  WHERE um.status = 'sent'
  GROUP BY d
) t
WHERE sent >= 5 AND bounced/sent >= 0.5
ORDER BY pct DESC;
```

## 2. What is actually mailable

Measured 2026-12-07 15:30 UTC, after the §3 purge — **before** the re-permission
cut-over. Treat every count in this section as describing the quarantined
population, not list 2. The query below filters `lu.listid = 2`, which now
returns 0 rows; run it against `lu.listid = 5` to reproduce these figures.

| Segment | Count | In first campaign? |
|---|---|---|
| List 2 total (all `confirmed`) | 4,965 | — |
| — proven non-existent (`550 5.1.1`) | 0 | purged |
| — already blacklisted (send-time excluded) | 7 | excluded automatically |
| — accepts every RCPT (`unverifiable_catchall`) | 89 | **no** — hold, §10 |
| — refuses RCPT probing (`blocked_policy`) | 153 | **no** — hold, §10 |
| **Eligible** | **4,716** | yes, in four stages |

Re-count before building a stage — this is the authoritative version of the
table above:

```sql
SELECT
  COUNT(*) AS list2,
  SUM(not_exist) AS not_exist,
  SUM(catchall) AS catchall,
  SUM(blocked) AS blocked,
  SUM(blacklisted) AS blacklisted,
  COUNT(*) - SUM(not_exist + catchall + blocked + blacklisted) AS eligible
FROM (
  SELECT u.id,
    EXISTS (SELECT 1 FROM phplist_user_blacklist b WHERE b.email = u.email) AS blacklisted,
    COALESCE(v.smtp_result,'') = 'not_exist' AS not_exist,
    COALESCE(v.smtp_result,'') = 'unverifiable_catchall' AS catchall,
    COALESCE(v.smtp_result,'') = 'blocked_policy' AS blocked
  FROM phplist_listuser lu JOIN phplist_user_user u ON u.id = lu.userid
  LEFT JOIN _smtp_verify_20261206 v ON v.email = u.email
  WHERE lu.listid = 2
) t;
```

That query returns 4,965 total / 0 dead / 89 catch-all / 153 blocked /
7 blacklisted — **eligible 4,716**.

By receiving domain (eligible only): `gmail` 1,533 · other 1,180 ·
`microsoft` 897 · `yahoo`/`aol` 699 · academic (`ac.za`, `.edu`, `ac.uk`) 407.

**These counts are stable.** The verification pass finished on 2026-12-07, and
the §3 purge removed every `not_exist` address from list 2. Re-run the query
after any further cleanup and rebuild the stage quotas if the eligible total
has moved.

**Why the exclusions.** The `not_exist` addresses returned a hard `550` at RCPT
and will bounce every time. The 242 catch-all/blocked addresses gave no usable
answer: they are neither proven good nor proven bad, and 242 sends with
unknown validity is more bounce risk than the campaign can absorb. They are not
dropped, just deferred.

**What "eligible" does not mean.** 2,865 of these addresses sit on MXs with no
IPv6, so they could never be probe-verified from this host, and another 1,524
are unprobed (mostly `gmail`, which accepts any RCPT anyway). They are eligible
because they are the major providers, not because a mailbox was confirmed to
exist. The ramp below is how that residual risk gets measured before it can
grow.

## 3. Prerequisite (done 2026-12-07): purge the proven-dead addresses

Completed: 53 `not_exist` addresses were purged on 2026-12-07, taking list 2
to 4,965 and the audit table to 10,554 rows. The procedure below is the same
one and stays for future passes.

Same reversible procedure as the earlier passes — remove from the list, add to
the blacklist, record in the audit table — so the send cannot include them even
if a stage is built by query rather than from the blacklist.

```sql
-- review first: one row per proven-dead subscriber (0 remaining; kept for future passes)
SELECT u.id, u.email, v.smtp_response
FROM phplist_listuser lu
JOIN phplist_user_user u ON u.id = lu.userid
JOIN _smtp_verify_20261206 v ON v.email = u.email
WHERE lu.listid = 2 AND v.smtp_result = 'not_exist';

-- then, in one transaction (same shape as purge #3)
START TRANSACTION;
CREATE TABLE _v30 (email VARCHAR(255) NOT NULL PRIMARY KEY);
INSERT INTO _v30 (email)
  SELECT v.email FROM _smtp_verify_20261206 v
  JOIN phplist_listuser lu ON lu.listid = 2
  JOIN phplist_user_user u ON u.id = lu.userid AND u.email = v.email
  WHERE v.smtp_result = 'not_exist';

INSERT INTO _purge_audit_20261206
  (userid, email, reason, was_blacklisted, was_bouncecount, removed_from_lists, purged_at)
SELECT u.id, u.email, 'smtp:user-unknown', u.blacklisted, u.bouncecount, '2', NOW()
  FROM phplist_user_user u JOIN _v30 t ON t.email = u.email;

INSERT IGNORE INTO phplist_user_blacklist (email, added)
  SELECT u.email, NOW() FROM phplist_user_user u JOIN _v30 t ON t.email = u.email;

UPDATE phplist_user_user u JOIN _v30 t ON t.email = u.email SET u.blacklisted = 1;

DELETE lu FROM phplist_listuser lu
  JOIN phplist_user_user u ON u.id = lu.userid
  JOIN _v30 t ON t.email = u.email
 WHERE lu.listid = 2;

COMMIT;
DROP TABLE _v30;

-- expect after a future run: no _v30 rows still in list 2
SELECT COUNT(*) AS still_in_list2 FROM phplist_user_user u
  JOIN _purge_audit_20261206 a ON a.userid = u.id
  JOIN phplist_listuser lu ON lu.userid = u.id AND lu.listid = 2
 WHERE a.reason = 'smtp:user-unknown' AND a.purged_at > NOW() - INTERVAL 1 HOUR;
```

The 2026-12-07 run removed 53: list 2 went 5,018 → 4,965 and the audit table
10,501 → 10,554. The `not_exist` rows stay in `_smtp_verify_20261206` as the
evidence trail.

## 4. The arithmetic the plan has to respect

- **The pause came 2,594 sends into the campaign.** `id=7` queued 30,860 and
  recorded 1,627 bounce rows: `uct.ac.za` was 1,242 sends and 1,215 bounces
  (97.8%), while `gmail.com` was 489 sends and 20 bounces (4.1%). The other
  bounces were concentrated in the `.co.za` domains purged above, not spread
  across the surviving list.
- **The known-bad population is gone.** Exactly one list-2 subscriber has a
  bounce record for campaign 7, and the SES suppression list (1,462) is
  reconciled into the blacklist.
- **2% of a stage is the hard ceiling**, and the plan holds at 1.5% so a single
  late-arriving async bounce cannot push the stage over the line.

Because SES scores bounce rate against the sending volume in the rolling
window, the budget is cumulative, not per stage: a clean 500-send canary buys
headroom for the next 900.

| Stage | Sends | Cumulative | Stage bounce cap (2%) | Cumulative cap | Stop line (1.5% cum.) |
|---|---|---|---|---|---|
| 1 — canary | 500 | 500 | 10 | 10 | 7 |
| 2 | 900 | 1,400 | 18 | 28 | 21 |
| 3 | 1,600 | 3,000 | 32 | 60 | 45 |
| 4 — remainder | 1,716 | 4,716 | 34 | 94 | 70 |

Stage 4 is always "whatever is left", so if the eligible pool has moved, keep
stages 1–3 at the fixed sizes above and resize only stage 4 — with eligible
4,716 that makes stage 4 1,716 and the cumulative budget 94.

Hold 24 h between stages. Bounces arrive within minutes for the big providers
and within a few hours for the small `.co.za` hosts; 24 h covers both, and SES
publishes reputation metrics daily, so the second read is the authoritative one.

## 5. Building each stage's cohort

Each stage gets its own phpList list so the audience is frozen and auditable,
stratified by receiving domain so no single provider carries a stage on its own.
Stage 1, tested on the current data and selecting exactly 500:

```sql
-- 1. the stage list (active=0: not shown on the public subscribe page)
INSERT INTO phplist_list (name, description, entered, listorder, active, owner, category)
VALUES ('S1 canary', 'Post-reinstatement stage 1 — 500-recipient stratified sample', NOW(), 0, 0, 1, '');
SET @stage := LAST_INSERT_ID();

-- 2. stratified, reproducible selection
INSERT INTO phplist_listuser (userid, listid, entered)
SELECT r.id, @stage, NOW()
FROM (
  SELECT id, email, bucket,
         ROW_NUMBER() OVER (PARTITION BY bucket ORDER BY MD5(CONCAT('s1:', email))) rn
  FROM (
    SELECT u.id, u.email,
      CASE
        WHEN d IN ('gmail.com','googlemail.com') THEN 'gmail'
        WHEN d IN ('hotmail.com','outlook.com','live.com','msn.com',
                   'hotmail.co.uk','hotmail.co.za','live.co.za') THEN 'microsoft'
        WHEN d LIKE 'yahoo.%' OR d IN ('ymail.com','aol.com') THEN 'yahoo-aol'
        WHEN d LIKE '%ac.za' OR d LIKE '%edu' OR d LIKE '%ac.uk' THEN 'academic'
        ELSE 'other' END AS bucket
    FROM phplist_listuser lu
    JOIN phplist_user_user u ON u.id = lu.userid
    JOIN (SELECT email, SUBSTRING_INDEX(email,'@',-1) d FROM phplist_user_user) x
      ON x.email = u.email
    LEFT JOIN _smtp_verify_20261206 v ON v.email = u.email
    WHERE lu.listid = 2
      AND NOT EXISTS (SELECT 1 FROM phplist_user_blacklist b WHERE b.email = u.email)
      AND COALESCE(v.smtp_result,'') NOT IN
          ('not_exist','no_mx','unverifiable_catchall','blocked_policy')
  ) e
) r
JOIN (
  SELECT 'gmail' b, 163 q UNION ALL SELECT 'other', 125
  UNION ALL SELECT 'microsoft', 95 UNION ALL SELECT 'yahoo-aol', 74
  UNION ALL SELECT 'academic', 43
) quota ON quota.b = r.bucket AND r.rn <= quota.q;
```

Change the `MD5(CONCAT('s1:', …))` prefix and the quota block per stage, and
raise the quotas to that stage's size. Quotas are the stage total split by the
eligible mix (500 × 1533/4716 = 163, etc.), so recompute them from the §2 query
if the pool has moved — they must add up to the stage size exactly.
`ROW_NUMBER`/CTEs need MariaDB ≥10.2; the server is 11.8, and this exact query
was run against it, selecting exactly 500 with the split above.

The message for a stage goes to **that stage's list only**. Mailing it to list 2
as well would send twice to everyone already in a stage.

## 6. Sending mechanics

phpList submits to SES over SMTP: `PHPLIST_SMTP_HOST=
email-smtp.eu-north-1.amazonaws.com`, port `587`, STARTTLS, with an IAM SMTP
user — that is the `$using_esp` path in `config.php`, so these defaults apply:

| Setting | Effective value | Notes |
|---|---|---|
| `MAILQUEUE_BATCH_SIZE` / `PERIOD` | 18,000 / 3,600 s | `AUTOTHROTTLE` paces to 5/s |
| `MAILQUEUE_THROTTLE` | 0 | must stay 0; it is integer seconds |
| `MAX_SENDPROCESSES` | 3 | ~1.3 msg/s per worker |
| `DOMAIN_BATCH_SIZE` / `PERIOD` | 3,000 / 3,600 s | per-domain cap, 3 workers each |
| Queue cron | every 1 min | `/etc/cron.d/phplist-crontab` |

**Leave `config.php` alone.** 4,716 messages at 5/s drains in about 16 minutes
and stays far inside 14/s and 50,000/24h; nothing here needs a faster rate, and
the file's own note says to raise `PHPLIST_BATCH_SIZE` only after a campaign
finishes clean — which is exactly what this plan is trying to establish.

## 7. Watch, and how to stop

Measure on own data first — SES reputation metrics are daily and lag:

```sql
-- hard bounces for the stage message
SELECT COUNT(DISTINCT b.user)
FROM phplist_user_message_bounce b WHERE b.message = <stage message id>;

-- sent so far
SELECT processed, bouncecount, viewed FROM phplist_message WHERE id = <stage message id>;
```

```bash
# SES-side corroboration (account-level; the reputation metric has no dimensions)
AWS_PROFILE=essentials aws cloudwatch get-metric-statistics --namespace AWS/SES \
  --metric-name Reputation.BounceRate \
  --start-time "$(date -u -d '-2 days' +%FT%TZ)" --end-time "$(date -u +%FT%TZ)" \
  --period 86400 --statistics Average --region eu-north-1 --query 'Datapoints[-3:]'

# did the event worker turn the bounces into blacklist rows?
docker compose -f /opt/essentials/app/deploy/phplist/docker-compose.yml exec db \
  mariadb -uroot -p"$MARIADB_ROOT_PASSWORD" phplist \
  -e "SELECT email, added FROM phplist_user_blacklist ORDER BY added DESC LIMIT 20;"
```

**Abort** (any stage, any reason):

```bash
# 1. stop new queue runs
docker exec phplist-phplist-1 mv /etc/cron.d/phplist-crontab /tmp/phplist-crontab.paused

# 2. stop the run in flight (bracket stops pkill matching the calling shell)
docker exec phplist-phplist-1 pkill -f '[p]rocessqueue' || true

# 3. take the message out of the queue
U=$(docker exec phplist-phplist-1 printenv PHPLIST_DATABASE_USER)
P=$(docker exec phplist-phplist-1 printenv PHPLIST_DATABASE_PASSWORD)
N=$(docker exec phplist-phplist-1 printenv PHPLIST_DATABASE_NAME)
docker exec -i -e U="$U" -e P="$P" -e N="$N" phplist-db-1 sh -c 'mariadb -u"$U" -p"$P" "$N"' \
  <<'SQL'
UPDATE phplist_message SET status = 'draft' WHERE id = <stage message id>;
SQL

# 4. restore when the numbers are understood
docker exec phplist-phplist-1 mv /tmp/phplist-crontab.paused /etc/cron.d/phplist-crontab
```

Exercised on 2026-12-07: the pause/restore moves the cron file and back with no
loss, the status flip `sent → draft` commits (and rolls back cleanly, so it cannot
half-apply while testing), and `pkill`/`pgrep` exist in the image. The `pkill`
half has not been fired at a live queue run, because there was none to stop.

## 8. Decision rule per stage

| Observation after a stage | Action |
|---|---|
| cumulative hard bounce ≤ 1.5%, complaints 0 | advance to the next stage size |
| cumulative 1.5–2.0% | repeat the same size, do not grow; stop if it rises again |
| cumulative > 2.0% | abort, re-run RCPT verification on the stage's cohort, do not send stage N+1 until the cause is identified and removed |
| any complaint | abort and hold 48 h; complaints weigh more than bounces in SES enforcement |
| one domain > 5% of that stage's sends and > 5% bounce | drop that domain from the remaining stages and re-verify it before any later send |
| SES returns `EnforcementStatus: SHUTDOWN` again | stop everything; the appeal process restarts and no further sends go out until it is lifted |

## 9. First-campaign content constraints

Transactional-grade hygiene, because the first campaign after reinstatement is
the one AWS and the receivers will judge:

- One clear purpose, plain-text plus HTML, no image-only body, no URL shorteners,
  no `Re:`/`Fwd:` prefixes, no all-caps or `FREE`/`ACT NOW` in the subject.
- A working one-click unsubscribe link and the physical sender address in the
  footer.
- Send on a Tuesday–Thursday, 09:00–11:00 SAST, not a weekend and not at
  midnight (the paused campaign went out at 22:00 UTC).
- No re-permission/`confirm your subscription` blast: that reads as list-buying
  to spam filters and invites complaints from people who never asked again.
  **Exception:** if AWS requires consent evidence, the one-time re-permission
  send is a separate consent operation, not a campaign — one plain-text message,
  no marketing content, only confirmations retained. It is the gate in §1, not
  stage 1.

## 10. The 242 held-back addresses

The 89 catch-all and 153 policy-blocked addresses are neither proven nor
disproven. They get their own list after stage 4 completes clean, mailed in
batches of 50 under the same 2% rule: a catch-all domain that hard-bounces
reveals itself in the first 50, and 50 sends at 2% is one permitted bounce.
Any batch that produces two bounces closes that domain for good.

## 11. What this plan cannot promise

- **4,632 of the 4,716 eligible addresses were never verified**: 2,865 sit on
  MXs with no IPv6, 1,524 were unprobed, and the rest failed the probe or were
  rate-limited. Their inclusion is justified by provider mix and by the 4.1%
  measured on `gmail` in campaign 7, not by per-mailbox proof.
- **No pre-campaign engagement signal.** The list was imported on 2026-11-26
  and no subscriber had opened an earlier campaign. Campaign 7's own opens (556
  of the 2,594 recipients) only measure the send that was paused, and there are
  no tracked clicks. The domain stratification is the substitute.
- **Bounces are asynchronous.** A stage can look clean at T+1 h and gain
  bounces at T+6 h; that is why the hold is 24 h and the stop line is 1.5%, not
  2%.

## Results log

Fill in after each stage; this is what the next stage's decision is based on.

| Stage | Date sent | Message id | Sends | Hard bounces | Rate | Complaints | Decision |
|---|---|---|---|---|---|---|---|
| 1 — canary | | | 500 | | | | |
| 2 | | | 900 | | | | |
| 3 | | | 1,600 | | | | |
| 4 — remainder | | | 1,716 | | | | |
