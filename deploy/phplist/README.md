# phpList deployment — newsletters.essentialsedm.com

phpList 3.7.0 is the newsletter engine for the app. It owns signup (double
opt-in), lists, unsubscribe handling and campaign sending; the app links to its
subscribe page instead of keeping a copy of the audience.

## Layout on the VPS

| What | Where |
| --- | --- |
| Compose stack, `.env`, data | `/opt/phplist` |
| phpList admin | `https://newsletters.essentialsedm.com/lists/admin/` |
| Public subscribe page | `https://newsletters.essentialsedm.com/lists/?p=subscribe` |
| Container | `phplist-phplist-1` on `127.0.0.1:8092` (loopback only) |
| Database | `phplist-db-1` (MariaDB 11, volume `./data/db`) |
| nginx vhost | `nginx-newsletters.conf` (listens 8443; 443 is the stream TLS router) |
| Mail relay | `postfix-relay.cf` (host Postfix, network `172.16.9.0/24`) |
| Bounce mailbox | `bounce@essentialsedm.com` (Dovecot account, `/home/bounce/Maildir`) |

## First install

```bash
install -d /opt/phplist/data
cp deploy/phplist/{docker-compose.yml,config.php,admin-login-alert.php,repermission-confirm.php,signup-header.php,essentials-signup.css,ses-dns-records.sh} /opt/phplist/
cp deploy/phplist/.env.example /opt/phplist/.env
# Fill in the five secrets, then:
cd /opt/phplist
openssl rand -hex 32   # PHPLIST_SECRET
openssl rand -hex 16   # PHPLIST_DATABASE_PASSWORD
openssl rand -hex 16   # PHPLIST_DATABASE_ROOT_PASSWORD
openssl rand -base64 18 # ADMIN_PASSWORD (never commit this one)
docker compose up -d
docker compose logs -f phplist   # wait for "phpList ... READY"
```

The initial admin is login `admin` with `ADMIN_PASSWORD`; the address in
`ADMIN_EMAIL` becomes the campaign From address. Those env vars are only read on
the first boot, when the schema and admin row are created.

## Admin password

The login name is always `admin` — `ADMIN_NAME` is only the display name shown in
the UI and in the From line, and typing it into the login form fails with
`Incorrect password`. phpList stores `hash('sha256', $password)` in
`phplist_admin.password` (unsalted, because `HASH_ALGO` is used for both admin
passwords and link signing), so rotate it with the same hash rather than plain
text:

```bash
cd /opt/phplist && set -a && . ./.env && set +a
read -rsp 'New admin password: ' NEWPASS; echo
HASH=$(printf %s "$NEWPASS" | docker compose exec -T phplist php -r \
  'echo hash("sha256", stream_get_contents(STDIN));')
docker compose exec -T db mariadb -u"$PHPLIST_DATABASE_USER" \
  -p"$PHPLIST_DATABASE_PASSWORD" "$PHPLIST_DATABASE_NAME" \
  -e "UPDATE phplist_admin SET password='$HASH', passwordchanged=CURDATE() WHERE loginname='admin';"
```

Keep `ADMIN_PASSWORD` in `/opt/phplist/.env` in sync (the compose entrypoint
re-runs `-pinitialise` on every start, so a stale value would seed the old
password if the admin table were ever recreated):

```bash
sed -i "s|^ADMIN_PASSWORD=.*|ADMIN_PASSWORD=$NEWPASS|" /opt/phplist/.env
```

That `sed` breaks on passwords containing `|` or `&`; edit the file by hand in
that case. No restart is needed — the hash is read per login. Verify through
nginx, where `1` means the new password worked and anything else means it did
not:

```bash
curl -s --resolve newsletters.essentialsedm.com:8443:127.0.0.1 \
  --data-urlencode 'login=admin' --data-urlencode "password=$NEWPASS" \
  https://newsletters.essentialsedm.com:8443/lists/admin/ | grep -c Logout
```

Failed attempts are recorded in `phplist_eventlog` (`invalid login from …`) and
the login form now shows the reason in a red alert instead of resending the form
silently: `admin-login-alert.php` is mounted over the theme's `pages/login.php`,
which phpList looks up before `admin/login.php`. If an upgrade changes the theme
name, move that mount to the new `admin/ui/<theme>/pages/login.php`.

## Site URLs

`config.php` does not hold the public address. phpList stores it in the database
(`phplist_config`), filled in on first boot from the **container's** `HOSTNAME`
and `PORT`, which produces values like `website = fedccf60c235:` and
`preferencesurl = http://fedccf60c235:/lists/?p=preferences`. Those leak into the
subscribe page and into every campaign's update-preferences and unsubscribe
links, so set them after the first boot — **Config → Settings** and **Config →
Subscription settings**, or in one pass:

```bash
cd /opt/phplist && set -a && . ./.env && set +a
docker compose exec -T db mariadb -u"$PHPLIST_DATABASE_USER" \
  -p"$PHPLIST_DATABASE_PASSWORD" "$PHPLIST_DATABASE_NAME" <<'SQL'
UPDATE phplist_config SET value='newsletters.essentialsedm.com' WHERE item='website';
UPDATE phplist_config SET value='essentialsedm.com'             WHERE item='domain';
UPDATE phplist_config SET value='https://newsletters.essentialsedm.com/lists/?p=subscribe'   WHERE item='subscribeurl';
UPDATE phplist_config SET value='https://newsletters.essentialsedm.com/lists/?p=preferences' WHERE item='preferencesurl';
UPDATE phplist_config SET value='https://newsletters.essentialsedm.com/lists/?p=unsubscribe' WHERE item='unsubscribeurl';
UPDATE phplist_config SET value='https://newsletters.essentialsedm.com/lists/?p=confirm'     WHERE item='confirmationurl';
UPDATE phplist_config SET value='https://newsletters.essentialsedm.com/lists/?p=forward'     WHERE item='forwardurl';
UPDATE phplist_config SET value='https://newsletters.essentialsedm.com/lists/?p=donotsend'   WHERE item='blacklisturl';
UPDATE phplist_config SET value='https://newsletters.essentialsedm.com/lists/?p=vcard'       WHERE item='vcardurl';
SQL
```

`website` takes the host **without** a scheme: the URL rows already carry
`https://`, and a scheme in `website` is what turns them into `http://https://…`.
`domain` is the mail domain (`essentialsedm.com`) — it is the HELO name and the
`listmaster@` domain, not the web host. The stored page header (`pageheader`) also
hard-codes the logo link, so check it after a rebuild.

## Public page theme

The subscribe, confirm, preferences and unsubscribe pages carry the ESSENTIALS
theme: dark `#0b0b0d` background, warm cream text, gold `#d4af35` accent, 2px
radius, Montserrat for UI and Cinzel for the `ESSENTIALS` wordmark — the same
tokens as `apps/site/src/index.css`.

- `essentials-signup.css` is mounted into
  `lists/admin/ui/phplist-ui-bootlist/css/` and loads *after* bootlist, so it
  restyles phpList's own markup instead of replacing it. Layout, the form and
  the js hooks still come from phpList.
- `signup-header.php` is mounted over `frontendheader.php`. **That file only
  supplies the default at install time.** On a live install the header comes
  from the database, so editing the file alone changes nothing:

  | What renders on the page | Where it is stored |
  |---|---|
  | The actual signup page header | `phplist_subscribepage_data`, `id=1`, `name='header'` |
  | Default for a new subscribe page | `phplist_config.pageheader` |

  `phplist_subscribepage_data` is the row that matters and it stores the logo
  URL already resolved (`https://essentialsedm.com`), not `[WEBSITE]`.

To re-apply the theme after changing `signup-header.php` or after a phpList
upgrade that rewrites those rows:

```bash
cd /opt/phplist && docker compose exec -T phplist php -r '
require "/etc/phplist/config.php";
$pdo = new PDO("mysql:host=$database_host;port=3306;dbname=$database_name;charset=utf8mb4",
               $database_user, $database_password);
$h = str_replace("http://[WEBSITE]", "https://essentialsedm.com",
     file_get_contents("/var/www/phpList3/public_html/lists/admin/ui/phplist-ui-bootlist/frontendheader.php"));
$pdo->prepare("UPDATE phplist_config SET value=? WHERE item=\"pageheader\"")->execute([$h]);
$pdo->prepare("UPDATE phplist_subscribepage_data SET data=? WHERE id=1 AND name=\"header\"")->execute([$h]);
'
curl -s https://newsletters.essentialsedm.com/lists/?p=subscribe | grep -c essentials-signup.css
# expect 1
```

phpList's `powered by` badge at the foot of the subscribe page is a light PNG on
a dark background; the theme mutes it (`opacity: .45`, grayscale) rather than
removing the attribution.

## Mail

Copy the block from `postfix-relay.cf` into `/etc/postfix/master.cf`, then:

```bash
postfix check && systemctl reload postfix
```

phpList's own cron (inside the container) runs `-pprocessqueue` every minute, so
a campaign starts sending as soon as it is submitted. Its second cron entry runs
`-pprocessbounces` daily at 03:00.

### Bounce mailbox

Bounces go to the envelope address `bounce@essentialsedm.com`, which must be a
real mailbox — not an alias — because phpList logs in over IMAPS to read it.
Create it once on the mail host:

```bash
useradd -m -U -s /usr/sbin/nologin -c "phpList bounce mailbox" bounce
echo "bounce:$PW" | chpasswd
install -d -o bounce -g bounce -m 700 /home/bounce/Maildir{,/{cur,new,tmp}}
sed -i '/^bounce:/d' /etc/aliases && newaliases
doveadm auth test bounce@essentialsedm.com "$PW"
```

Put `$PW` in `/opt/phplist/.env` as `PHPLIST_BOUNCE_IMAP_PASSWORD` and recreate
the container. `config.php` polls `mail.essentialsedm.com:993/imap/ssl` and
purges messages after processing. Compose pins that hostname to `172.16.9.1`
(`extra_hosts`) because the VPS's `/etc/hosts` resolves it to `127.0.1.1`; the
certificate still validates against the real name. Run it by hand with:

```bash
docker compose exec phplist phplist -pprocessbounces
```

Bounces are stored under **System → View bounces** and increase each user's
`bouncecount`; `$bounce_unsubscribe_threshold` (default 5) marks repeat
offenders unconfirmed. This covers fallback traffic only: campaigns sent through
SES have their bounces consumed by SES (see "Bulk sending", step 5).

## Bulk sending (15,000 recipients)

**Do not let this box deliver a 15,000-recipient campaign itself.** phpList is not
the limiting factor — the single VPS IP is. A cold IP sending 15,000 messages
direct-to-MX gets throttled or blocked by Gmail and Microsoft within the first
few thousand, and at the stock pacing in `config.php` (125/hour on the Postfix
fallback) the queue would take *five days* to drain, making every campaign stale.

The fix is a relay that already has sending reputation, plus authentication and
list hygiene on this side. phpList's queue, scheduling, bounce counting and
unsubscribe handling all keep working unchanged; only the next hop changes.

### 1. Verify the domain in SES (region eu-north-1)

SES is the relay: ~$0.10/1,000 messages, and it is the same backbone Resend runs
on. This AWS project is locked to a single Region (`eu-north-1`), so the identity
must live there too — the Region must match `PHPLIST_SMTP_HOST`, so `eu-north-1`
means `email-smtp.eu-north-1.amazonaws.com`. The `send` MX pointing at
`feedback-smtp.eu-west-1` is Resend's bounce domain, not this relay, and stays as
it is.

Create the identity with 2048-bit Easy DKIM and a **custom MAIL FROM** domain.
Run it through the helper, which also prints the DNS rows in step 2:

```bash
cd /opt/phplist                # created in "First install"
export AWS_PROFILE=essentials  # or AWS_ACCESS_KEY_ID/AWS_SECRET_ACCESS_KEY
./ses-dns-records.sh --create essentialsedm.com eu-north-1
```

The equivalent raw calls:

```bash
aws sesv2 create-email-identity --email-identity essentialsedm.com \
  --dkim-signing-attributes NextSigningKeyLength=RSA_2048_BIT --region eu-north-1

aws sesv2 put-email-identity-mail-from-attributes \
  --email-identity essentialsedm.com \
  --mail-from-domain bounce.essentialsedm.com \
  --behavior-on-mx-failure USE_DEFAULT_VALUE --region eu-north-1
```

The MAIL FROM domain is what makes this safe to bolt onto the existing zone: SPF
is then evaluated on `bounce.essentialsedm.com`, so the apex `v=spf1` record is
**not** touched, and DMARC still passes because the policy is relaxed (`aspf=r`)
and SES signs DKIM as `essentialsedm.com`.

### 2. DNS records at Hostinger

The three DKIM tokens are generated per identity and the CNAME target zone
depends on the Region (`dkim.<region>.amazonses.com`, but read it from
`SigningHostedZone`), so copy the values the script prints rather than guessing:

| Host | Type | Priority | Value |
| --- | --- | --- | --- |
| `<token>._domainkey` ×3 | CNAME | — | `<token>.<SigningHostedZone>` |
| `bounce` | MX | 10 | `feedback-smtp.eu-north-1.amazonses.com` |
| `bounce` | TXT | — | `v=spf1 include:amazonses.com ~all` |

Rules that matter:

- Enter the **Host** without the zone name — Hostinger appends
  `essentialsedm.com`. No leading underscore beyond the `_domainkey` label.
- Do **not** reuse `send`: that MX/TXT pair belongs to Resend's bounce domain.
- Do **not** add `include:amazonses.com` to the apex SPF. With a custom MAIL
  FROM, SES never uses it, and every extra term eats the 10-lookup budget.
- Keep the apex SPF as one record; a second `v=spf1` record fails SPF outright.

SES polls for up to 72 hours, usually minutes. Confirm both halves:

```bash
./ses-dns-records.sh essentialsedm.com eu-north-1 | tail -6   # prints the dig/aws checks
aws sesv2 get-email-identity --email-identity essentialsedm.com --region eu-north-1 \
  --query 'DkimAttributes.[Status,SigningHostedZone,MailFromAttributes.MailFromDomainStatus]' \
  --output text
```

`SUCCESS` + `SUCCESS` means DKIM is live and the MAIL FROM domain is accepted.
Until then phpList must not send: SES will reject or fail SPF.

### 3. SMTP credentials

SES SMTP credentials are not IAM access keys. In the SES console → **SMTP
settings → Create SMTP credentials**, create an IAM user; the **username is the
access key ID** and the **password is the generated SMTP password**. The user
needs only one permission, on this identity:

```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Action": ["ses:SendRawEmail"],
    "Resource": [
      "arn:aws:ses:eu-north-1:ACCOUNT_ID:identity/essentialsedm.com",
      "arn:aws:ses:eu-north-1:ACCOUNT_ID:identity/newsletters@essentialsedm.com",
      "arn:aws:ses:eu-north-1:ACCOUNT_ID:identity/bounce@essentialsedm.com"
    ]
  }]
}
```

All three resources are needed. SES authorises a send against the identity matching
the From address, and until the domain's DKIM is verified that resolves to the
*email* identity `newsletters@essentialsedm.com`, not the domain. With only the
domain ARN, AUTH succeeds and the send fails with `554 Access denied: ... not
authorized to perform 'ses:SendRawEmail' on resource
...identity/newsletters@essentialsedm.com`.

Equivalent from the CLI, already done for this project: create the service user
`phplist-ses-smtp`, attach `ses:SendRawEmail` on
`arn:aws:ses:eu-north-1:972462359789:identity/essentialsedm.com`, make one access
key, and derive the password with the region-scoped SigV4 chain from
[AWS's SMTP credential docs](https://docs.aws.amazon.com/ses/latest/dg/smtp-credentials.html):
`kDate=HMAC("AWS4"+secret, "11111111")`, `kRegion=HMAC(kDate, region)`,
`kService=HMAC(kRegion, "ses")`, `kTerminal=HMAC(kService, "aws4_request")`,
`kMessage=HMAC(kTerminal, "SendRawEmail")`, then
`base64(0x04 || kMessage)`. The shortcut one-liner
`hmac_sha256("AWS4"+secret, "ses")` — with the arguments that way round — returns a
password SES rejects with `535 Authentication Credentials Invalid`. Because the
chain is region-scoped, the password is only valid for the Region it was derived
for. The finished block is kept at `/root/ses-smtp-credentials.txt` (mode 0600).

Set them in `/opt/phplist/.env`, then recreate the container:

```
PHPLIST_SMTP_HOST=email-smtp.eu-north-1.amazonaws.com
PHPLIST_SMTP_PORT=587
PHPLIST_SMTP_SECURE=tls
PHPLIST_SMTP_USER=AKIA...            # IAM access key ID
PHPLIST_SMTP_PASSWORD=...            # generated SMTP password, not the secret key
```

```bash
docker compose up -d --force-recreate phplist
```

`--force-recreate` is required: plain `docker compose up -d` leaves the container
running with the environment it started with, so the new credentials are ignored.

To rotate the key later, create a second access key on the same user, re-derive
the SMTP password for it, update both values in `.env`, recreate, confirm a send,
and only then delete the old key. Two active keys coexist, so the swap has no
outage window.

With a username present `config.php` switches to authenticated TLS and the SES
pacing defaults (3,600/hour overall, 1,200/hour per domain, no per-message
delay): a 15,000 campaign drains in roughly four to eight hours, longer when most
of the list is Gmail. Leave `PHPLIST_SMTP_USER` empty to keep the host-Postfix
fallback for test sends. **System → Send a test message** must arrive, DKIM-signed,
before any campaign is submitted.

If port 587 is filtered upstream (this host has lost mail ports before — see
`docs/email-deliverability.md`), use 465 with `PHPLIST_SMTP_SECURE=ssl`. Test the
path from inside the container, which is where the connection originates:

```bash
docker compose exec phplist bash -lc \
  'openssl s_client -starttls smtp -connect email-smtp.eu-north-1.amazonaws.com:587'
```

### 4. Leave the sandbox and size the quota

SES starts in the **sandbox** — 200 messages/day, 1/second, verified addresses
only — so a campaign would be rejected and its remaining queue retried against a
quota it cannot meet. Request production access in the console (describe the
list: double opt-in, bounces handled, unsubscribe present) and ask for a
daily quota above the largest campaign, not just above the list size. Check it
with:

```bash
aws ses get-send-quota --region eu-north-1
```

### 5. Bounces now belong to SES

With a custom MAIL FROM, SES rewrites the envelope and consumes the bounces
itself, so the `bounce@essentialsedm.com` IMAP mailbox only sees mail that still
goes through the host Postfix. phpList's `-pprocessbounces` job is therefore no
longer the source of truth — leave it enabled for fallback traffic, but do not
expect `bouncecount` to track SES bounces.

SES maintains its own suppression list and stops sending to an address after a
hard bounce or complaint, which is the behaviour you want. To see it, and to keep
phpList from counting suppressed addresses as deliverable:

```bash
aws sesv2 list-suppressed-destinations --region eu-north-1 \
  --query 'SuppressedDestinationSummaries[].[EmailAddress,Reason]' --output text
```

For per-recipient feedback, identity-level notification topics are already wired:

```bash
./ses-event-handling.sh --status     # topic + queue + identity topics
./ses-event-handling.sh              # create/repair anything missing (idempotent)
```

`ses-event-handling.sh` creates the `phplist-ses-events` SNS topic and the
`phplist-ses-events-q` SQS queue and points the identity's `Bounce` and
`Complaint` notifications at them. `ses-events-worker.py` drains that queue into
`phplist_user_blacklist`: permanent bounces and complaints are blacklisted,
transient bounces are logged and left for SES to retry. It runs from
`/etc/cron.d/phplist-ses-events` every five minutes and logs to
`/var/log/phplist-ses-events.log`.

```bash
# run by hand with the same credentials cron uses
set -a; . /etc/phplist-ses-events.env; set +a
./ses-events-worker.py --dry-run   # preview
./ses-events-worker.py            # drain now
tail -f /var/log/phplist-ses-events.log
```

Cron does not use `aws login`. It sources `/etc/phplist-ses-events.env` (mode
0600), which holds an access key for the dedicated IAM user
`phplist-ses-events-worker`. That user can only `GetQueueUrl`, `ReceiveMessage`,
`ChangeMessageVisibility` and `DeleteMessage` on `phplist-ses-events-q` — the
policy is in `ses-events-worker-policy.json`. Because the credentials are static
and scoped to the queue, the job keeps draining after an interactive session
expires; if the key is ever revoked the worker logs `Unable to locate
credentials` and events wait in SQS (14-day retention) instead of being lost.

Do not rely on phpList's admin page for SES bounces — it polls the IMAP mailbox,
which this traffic never reaches.

> Check the local milter before blaming SES on fallback mail: `opendkim` left in
> `Mode v` signs nothing, and `default._domainkey` only covers the Postfix path.
> Verify with `grep '^Mode' /etc/opendkim.conf` and `opendkim-testmsg`.

### 6. Warm the sending domain

A verified domain is not a trusted one. Send in increasing batches and stop if
anything degrades:

| Day | Recipients | Watch |
| --- | --- | --- |
| 1 | 500 (most engaged first) | spam placement, bounce rate |
| 2–3 | 1,500/day | complaints in the ESP dashboard |
| 4–7 | 4,000/day | Gmail Postmaster Tools reputation |
| 8+ | 15,000 in one campaign | bounces <2%, complaints <0.1% |

If the list is only 15,000 in total rather than 15,000 per campaign, a single
paced campaign is enough — but still start with the engaged segment and only
mail the rest after 24 hours.

### 7. Keep the list worth delivering to

The IP is only half the reputation. Before the first campaign:

- Keep double opt-in on the subscribe page (it is); never import a purchased or
  scraped list.
- Remove hard bounces — the ESP suppresses them, and phpList marks repeat
  offenders unconfirmed after `$bounce_unsubscribe_threshold` (5).
- Sunset subscribers with no opens over 6–12 months; mailing them is what turns a
  0.1% complaint rate into a block.
- Honour unsubscribes immediately (phpList does) and never mail an unconfirmed
  address.

### 8. When a send is blocked anyway

Read the SMTP response, not the phpList UI. `4xx` is a temporary throttle — let
phpList retry; `5xx` (550/554) means the recipient domain has rejected this
sender, so lower the domain batch size and check authentication before
retrying. In the ESP dashboard, a spike in bounces or complaints is the usual
cause, and continuing to send makes it worse: pause the campaign, purge the
suppressed addresses, then resume at the previous warm-up volume.

Monitor from the outside too: Google Postmaster Tools, the DMARC aggregate
reports to `admin@essentialsedm.com`, and a seed-mailbox check per campaign
(Gmail, Outlook, Yahoo) to see folder placement rather than trusting "sent".

## Public hostname and TLS

1. Add a DNS `A` record for `newsletters.essentialsedm.com` → `72.62.211.31` at
   the domain's DNS provider (Hostinger, hPanel → DNS / Nameservers). **This is
   the one step that cannot be done from the VPS** — the Cloudflare token on this
   host has no access to the `essentialsedm.com` zone.
2. Port 443 on this host is a stream-level TLS router
   (`/etc/nginx/stream-conf.d/essentials.conf`) that forwards to
   `127.0.0.1:8443`, so the vhost listens on **8443**, like every other HTTPS
   site here.
3. Issue the certificate with a temporary HTTP block, then install the vhost:

```bash
mkdir -p /var/www/letsencrypt
# HTTP-only server_name block serving /.well-known/acme-challenge from that root
certbot certonly --webroot -w /var/www/letsencrypt \
  -d newsletters.essentialsedm.com
ln -sf /etc/nginx/sites-available/newsletters.essentialsedm.com \
  /etc/nginx/sites-enabled/newsletters.essentialsedm.com
nginx -t && systemctl reload nginx
```

Until the certificate exists the TLS block will not load (nginx rejects missing
certificate files), so install `nginx-newsletters.conf` only after `certbot
certonly` succeeds. Certbot's renewal task renews this certificate automatically.

## Verify

```bash
curl -sI http://127.0.0.1:8092/lists/ | head -1             # 200 from phpList
curl -sI https://newsletters.essentialsedm.com/lists/ | head -1  # 200 via nginx
curl -sI http://newsletters.essentialsedm.com/lists/ | head -1   # 301 to https
curl -s https://newsletters.essentialsedm.com/lists/ | grep 'p=preferences'  # public URL, not the container
curl -s https://newsletters.essentialsedm.com/lists/ | grep 'http://https://' # no output
docker compose exec phplist phplist -pprocessbounces         # no connection errors
```

Then in the admin: **Config → Settings** should show `newsletters@essentialsedm.com`
as the From address and **System → Send a test message** should arrive signed by
the domain's DKIM key.

## Upgrades

```bash
cd /opt/phplist
docker compose pull
docker compose up -d
```

The schema upgrade pages are at `/lists/admin/?page=upgrade` after a pull; the
data volume keeps subscribers, lists and campaigns across container recreation.
Check that the `admin-login-alert.php` mount still lands in the image's theme
directory (`admin/ui/phplist-ui-bootlist/pages/`) after a major version bump.
