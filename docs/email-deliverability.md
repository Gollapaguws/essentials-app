# Email — the mail host and its DNS

The VPS runs the domain's mail itself: Postfix on `25` (inbound) and `587`
(submission), Dovecot on `143`/`993`, mailboxes in `/home/<localpart>/Maildir`.
The console reads that store through `doveadm`, so the same mailbox password works
in any IMAP client.

`essentialsedm.com` DNS lives at **Hostinger**, delegated from the `.com` zone to
`aurora.dns-parking.com` and `nebula.dns-parking.com`. Records are edited in
hPanel → *Domains → DNS / Nameservers → DNS records*; there is no API. The old
Bluehost zone (`ns1/ns2.bluehost.com`) still answers if queried directly but is no
longer authoritative — ignore it.

## How mail moves

**Inbound.** External MTA → `MX 10 mail.essentialsedm.com` → `72.62.211.31:25`
(Postfix) → `relay=local … delivered to maildir` → Dovecot. Verified end to end on
2026-11-24 with a live message from Amazon SES: accepted, delivered, readable over
IMAP and visible in the console.

**Outbound.** Console and account mail submit through **Resend** when
`RESEND_API_KEY` is set in `/opt/essentials/app/.env`; `relay()` in
`apps/api/src/mail/mail.service.ts` picks `smtp.resend.com` in that case and falls
back to `SMTP_HOST` (`127.0.0.1:25`, local Postfix) otherwise.

Resend's DNS is **incomplete today**: the `resend._domainkey` TXT and the `send`
SPF TXT are absent from the zone (the `send` MX and `rsend` CNAME are present). As
it stands, Resend mail carries a DKIM signature the zone cannot verify, and the
bounce domain has no SPF. Both values are under *Outstanding* below.

The local-Postfix fallback is authenticated now that `default._domainkey` is
published and the apex SPF lists this host: Postfix's milter signs with selector
`default`, and `72.62.211.31` (plus the VPS IPv6) is authorised to send.

**Newsletters** do not leave through Postfix at campaign volume. phpList relays
campaigns through **Amazon SES** (`eu-north-1`), so SES's sending IPs and feedback
loop carry the reputation; the host Postfix listener stays as the fallback for
test messages. Two DNS details follow from that choice and are covered under
*Newsletter relay* below: the apex SPF is deliberately left alone because SES
uses a custom MAIL FROM subdomain, and `send` is Resend's bounce domain, not
SES's.

## The zone as it stands

All of these are live at `aurora.dns-parking.com` (serial `2026120503`).

| Record | Host | Value | Purpose |
|---|---|---|---|
| A | `@` | `216.24.57.1` | Base44/Render site — **not** the VPS any more |
| CNAME | `www` | `base44.onrender.com.` | site |
| A | `sonus` | `72.62.211.31` | console host |
| A | `mail` | `72.62.211.31` | the MX target |
| A | `newsletters` | `72.62.211.31` | phpList (newsletter engine) |
| MX | `@` | `10 mail.essentialsedm.com.` | inbound mail |
| TXT | `@` | `v=spf1 ip4:72.62.211.31 ip6:2a02:4780:f:b104::1 include:_spf.mail.hostinger.com ~all` | SPF |
| TXT | `_dmarc` | `v=DMARC1; p=none; rua=mailto:admin@essentialsedm.com; ruf=mailto:admin@essentialsedm.com; fo=1; adkim=r; aspf=r; pct=100` | DMARC (monitor only) |
| TXT | `default._domainkey` | `v=DKIM1; h=sha256; k=rsa; p=MIIBIjAN…` | local Postfix DKIM |
| MX | `send` | `10 feedback-smtp.eu-west-1.amazonses.com.` | Resend bounce domain |
| CNAME | `rsend` | `send.forge.rmta.net.` | Resend return-path |
| CNAME | `lnyi2ofp67qbbtvxzgynmkcjzb4kzkxx._domainkey` | `lnyi2ofp67qbbtvxzgynmkcjzb4kzkxx.dkim.amazonses.com.` | SES DKIM |
| CNAME | `3ynvzj5kkgapqp3zrepfoe2bbgf2i25p._domainkey` | `3ynvzj5kkgapqp3zrepfoe2bbgf2i25p.dkim.amazonses.com.` | SES DKIM |
| CNAME | `ijqzdwfnmvkau4wenjyahfzsng5ksbgr._domainkey` | `ijqzdwfnmvkau4wenjyahfzsng5ksbgr.dkim.amazonses.com.` | SES DKIM |
| MX | `bounce` | `10 feedback-smtp.eu-north-1.amazonses.com.` | SES custom MAIL FROM |
| TXT | `bounce` | `v=spf1 include:amazonses.com ~all` | SES MAIL FROM SPF |

Missing from the zone, although Resend needs them: the `resend._domainkey` TXT
(DKIM) and the `send` TXT (`v=spf1 include:amazonses.com ~all`).

PTR for `72.62.211.31` is `mail.essentialsedm.com.` — keep it, most receivers
require forward-confirmed reverse DNS from a sending host.

Keep the apex TXT as one SPF record. A second `v=spf1` record makes SPF
permanently fail, and stay inside the 10-DNS-lookup limit when adding includes.
The apex `A` pointing at the Base44 site does not affect mail; MX and SPF are what
delivery follows.

## Outstanding — apply at Hostinger

**1. Re-add Resend's two records.** Copy them verbatim from Resend →
Domains → `essentialsedm.com` → DNS records:

| Record | Host | Value |
|---|---|---|
| TXT | `resend._domainkey` | the `p=…` DKIM value Resend shows |
| TXT | `send` | `v=spf1 include:amazonses.com ~all` |

Until they exist, anything sent through Resend fails DKIM and its bounces are not
SPF-authorised; the `send` MX and `rsend` CNAME alone are not a verified domain.

### Newsletter relay (Amazon SES)

phpList sends through SES in `eu-north-1`, with the identity verified by Easy DKIM
and a custom MAIL FROM on a dedicated `bounce` subdomain.

The identity `essentialsedm.com` exists in the project (account `972462359789`).
All five records below are **live and verified** — DKIM `SUCCESS`, MAIL FROM
`SUCCESS`, confirmed 2026-12-05 and proven by a relayed test message that Postfix
accepted and `opendkim` verified as
`s=lnyi2ofp67qbbtvxzgynmkcjzb4kzkxx d=essentialsedm.com`:

| Record | Host | Value |
| --- | --- | --- |
| CNAME | `lnyi2ofp67qbbtvxzgynmkcjzb4kzkxx._domainkey` | `lnyi2ofp67qbbtvxzgynmkcjzb4kzkxx.dkim.amazonses.com` |
| CNAME | `3ynvzj5kkgapqp3zrepfoe2bbgf2i25p._domainkey` | `3ynvzj5kkgapqp3zrepfoe2bbgf2i25p.dkim.amazonses.com` |
| CNAME | `ijqzdwfnmvkau4wenjyahfzsng5ksbgr._domainkey` | `ijqzdwfnmvkau4wenjyahfzsng5ksbgr.dkim.amazonses.com` |
| MX | `bounce` | `10 feedback-smtp.eu-north-1.amazonses.com` |
| TXT | `bounce` | `v=spf1 include:amazonses.com ~all` |

These tokens are specific to this identity; re-creating it issues different ones.

Print the exact rows with `deploy/phplist/ses-dns-records.sh` (add `--create` to
create the identity and MAIL FROM at the same time). `SigningHostedZone` varies
by Region, so the script reads the CNAME targets instead of assuming
`dkim.eu-north-1.amazonses.com`.

The apex SPF is **not** changed: with a custom MAIL FROM, SPF is evaluated on
`bounce.essentialsedm.com` only, and DMARC still passes because the policy is
relaxed (`aspf=r`) and SES signs DKIM as `essentialsedm.com`. Adding
`include:amazonses.com` at the apex would spend lookup budget for nothing. Keep
the `send` MX/TXT pair for Resend — reusing that host name would break its bounce
domain.

Verify both halves of the identity before any campaign:

```bash
aws sesv2 get-email-identity --email-identity essentialsedm.com --region eu-north-1 \
  --query 'DkimAttributes.[Status,SigningHostedZone,MailFromAttributes.MailFromDomainStatus]' \
  --output text
dig +short MX bounce.essentialsedm.com
dig +short TXT bounce.essentialsedm.com
```

`SUCCESS` for DKIM and `SUCCESS` for the MAIL FROM domain means SES will sign and
accept the mail. SES consumes bounces for this path, so `bounce@` (the Dovecot
mailbox phpList polls) only sees Postfix fallback traffic.

### Bounce and complaint handling

phpList's own bounce processing polls the `bounce@` IMAP mailbox, which never
sees SES traffic — SES terminates the feedback loop itself. Bounces and
complaints therefore arrive out of band, and without a consumer they are lost:
the address keeps getting mailed, and a spam complaint goes unnoticed until the
complaint rate trips SES's enforcement thresholds.

Wired up with `deploy/phplist/ses-event-handling.sh` (idempotent; `--status`
prints the current wiring):

```
SES identity ──Bounce/Complaint──▶ SNS phplist-ses-events ──▶ SQS phplist-ses-events-q
                                                                    │
                                          ses-events-worker.py ◀────┘  (cron, every 5 min)
                                                    │
                                          phplist_user_blacklist
```

Identity-level notification topics are used rather than a configuration set:
phpList speaks SMTP and offers no way to attach an `X-SES-CONFIGURATION-SET`
header to every message, and identity-level topics cover all mail sent as the
identity without that header. SNS delivers raw to SQS, so the worker parses the
SES payload directly.

`deploy/phplist/ses-events-worker.py` then applies the events:

| Event | Action | Why |
| --- | --- | --- |
| Permanent bounce | blacklist | Hard failure; SES will not retry. |
| Transient bounce | log only | Mailbox full or greylisted — SES retries, and blacklisting here silently drops deliverable subscribers. |
| Complaint | blacklist | A "report spam" hit is a reputation liability the moment it lands. |

A message is deleted from the queue only after the database write succeeds, so a
database outage delays processing instead of losing events.

Inspect it:

```bash
# what is queued / how the identity is wired
AWS_PROFILE=essentials aws ses get-identity-notification-attributes \
  --identities essentialsedm.com --region eu-north-1 \
  --query "NotificationAttributes.\"essentialsedm.com\".{Bounce:BounceTopic,Complaint:ComplaintTopic}"

# drain by hand (safe to run alongside cron) and see what it decided
set -a; . /etc/phplist-ses-events.env; set +a
./deploy/phplist/ses-events-worker.py --dry-run

# what has been blacklisted recently
docker compose -f /opt/phplist/docker-compose.yml exec db \
  mariadb -uroot -p"$MARIADB_ROOT_PASSWORD" phplist \
  -e "SELECT email, added FROM phplist_user_blacklist ORDER BY added DESC LIMIT 20;"

tail -f /var/log/phplist-ses-events.log
```

The cron entry is `/etc/cron.d/phplist-ses-events` and reads credentials from
`/etc/phplist-ses-events.env` (mode 0600), an access key for the IAM user
`phplist-ses-events-worker` that is scoped to that one queue. It therefore does
not depend on an interactive `aws login` session staying alive; if the key is
revoked the worker logs `Unable to locate credentials` and events accumulate in
SQS (14-day retention) rather than being lost. Re-running `ses-event-handling.sh`
is always safe.

**2. Tighten DMARC last** (optional), once the records above are back and a week
of reports is clean:

```
v=DMARC1; p=quarantine; rua=mailto:dmarc@essentialsedm.com
```

For reference, the published `default._domainkey` record (selector `default`,
signed by the local milter, one string `v=DKIM1; h=sha256; k=rsa; p=…`):

```
v=DKIM1; h=sha256; k=rsa; p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAtD5rd3hd5Gtg2uZ23Kr7mHBcM1AxlLXY7Hgp/IhoSOjLCSeTEndFiWC2GPXZDnad9q8lGfBQWsYKPigFRu45ug+o/tfIbWlGp8xl8xirkESrQAViMyj/d7i96zGSo72g0q13z/jHn6FatjXRq8bed+N4WiWjWZ0VYzt2BqLcbtzK0in06VElvx2iFlHcBqb8O6FPYY/VFiXB2emeefpFcpi5OKbLUnuezVudWCFjZXEnfN9/9dqeRfw6aBsFXEWJSsbo7GwN99dTzTNU7q3l9/C0ofZbmido7PSyDw/chbzwo2JpL+Y9l0iYMMb5EyLhz+/0G92WTPFutmCxoq196wIDAQAB
```

`opendkim-testkey -d essentialsedm.com -s default -vvv` reports `key OK` against
the local key even when DNS is empty or stale — compare with `dig` before believing
it.

## Mailbox client settings

| | Value |
|---|---|
| IMAP | `mail.essentialsedm.com`, port `993`, SSL/TLS |
| SMTP | `mail.essentialsedm.com`, port `587`, STARTTLS, authentication required |
| Username | the full address, e.g. `refrakt@essentialsedm.com` |
| Password | issued at provisioning; reset from Account → Mailbox |

Port 25 is inbound only — never offer it as a submission port to clients.

## Verifying

```bash
dig +short MX essentialsedm.com                    # 10 mail.essentialsedm.com.
dig +short A mail.essentialsedm.com                # 72.62.211.31
dig +short TXT essentialsedm.com                   # one SPF record, with ip4: and ip6:
dig +short TXT default._domainkey.essentialsedm.com  # the published selector
dig +short TXT resend._domainkey.essentialsedm.com   # empty = Resend DKIM outstanding
dig +short TXT send.essentialsedm.com              # empty = Resend bounce SPF outstanding
opendkim-testkey -d essentialsedm.com -s default -vvv
```

Inbound, in one pass: send from an outside account, then

```bash
journalctl -u postfix --since '-5 min' | grep -E 'connect from|status=sent'
doveadm search -u refrakt mailbox INBOX ALL
doveadm mailbox status -u refrakt "messages unseen" INBOX
```

The status command takes its field list as a single argument — split fields make
Dovecot silently omit `unseen`, which is how the console once showed zero unread
everywhere.

## Gotchas worth remembering

- **Reachability, not `ufw`, is the usual cause of "mail does not arrive".** On
  2026-11-24 every mail port was filtered upstream at the provider while 443
  worked: `ss` showed listeners, `ufw` allowed them, and only a packet capture
  proved no SYN ever arrived. Test with `tcpdump -i eth0 -n 'tcp port 25'` during a
  probe from outside; port scanners frequently report false negatives because they
  block outbound 25 themselves.
- **A milter in `Mode v` signs nothing.** The host's opendkim was left in
  verify-only mode on 2026-12-05, so every message went out unsigned even with
  `default._domainkey` published — the delivered mail simply has no
  `DKIM-Signature` header. It must be `Mode sv`. Confirm with
  `grep '^Mode' /etc/opendkim.conf`, and prove a signature with
  `opendkim-testmsg < delivered-message` (exit `0` = verified against DNS).
- **The phpList relay on `172.16.9.1:2525` only accepts `172.16.9.0/24`.** A test
  from the host itself arrives with the public source address and gets
  `554 5.7.1 Client host rejected`; run test sends from inside the container.
- **Resend suppressions persist.** A bounced test recipient stays suppressed and
  later sends return `suppressed` rather than delivering. Clear one with
  `DELETE https://api.resend.com/suppressions/<address>`.
- **Cached MX outlives the change.** Resolvers holding the old answer keep sending
  to it until their TTL expires; Google and Cloudflare moved within the hour,
  Quad9 and OpenDNS took hours. Check with
  `dig +short MX essentialsedm.com @9.9.9.9`.
- **Unknown recipients are rejected on purpose** — there is no catch-all; pointing
  MX here for an address with no mailbox produces a legitimate `550`.
- **Apex `A` is not the mail host.** `essentialsedm.com` resolves to the Base44
  site on Render (`216.24.57.1`); only `mail` and `sonus` point at the VPS.
