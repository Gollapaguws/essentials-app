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
cp deploy/phplist/{docker-compose.yml,config.php,admin-login-alert.php} /opt/phplist/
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
offenders unconfirmed.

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
