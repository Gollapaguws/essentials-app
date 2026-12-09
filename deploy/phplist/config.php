<?php

/**
 * phpList configuration for newsletters.essentialsedm.com.
 *
 * Mounted at /etc/phplist/config.php, which both the image's Apache vhost
 * (`SetEnv ConfigFile`) and its `phplist` CLI wrapper read. Every secret is
 * read from the environment so this file can stay in git.
 */

$database_host = getenv('PHPLIST_DATABASE_HOST') ?: 'db';
$database_port = getenv('PHPLIST_DATABASE_PORT') ?: '3306';
$database_name = getenv('PHPLIST_DATABASE_NAME');
$database_user = getenv('PHPLIST_DATABASE_USER');
$database_password = getenv('PHPLIST_DATABASE_PASSWORD');
$phplist_secret = getenv('PHPLIST_SECRET');

// Never suppress mail: a campaign marked sent must actually have left the box.
define('TEST', 0);
define('HASH_ALGO', 'sha256');

$installation_name = 'ESSENTIALS Newsletter';
$pageroot = '/lists';
$default_system_language = 'en';

// Uploaded images live on a volume; lists/images holds phpList's own artwork.
define('UPLOADIMAGES_DIR', 'uploadimages');

/*
 * Relay. Two modes, chosen by whether an SMTP username is present:
 *
 * 1. ESP relay (what bulk campaigns must use). PHPLIST_SMTP_HOST/PORT point at
 *    the provider's submission endpoint and PHPMAILER_SECURE negotiates TLS.
 *    A single VPS IP sending 15,000 messages itself is blocked or throttled by
 *    Gmail/Yahoo long before the queue drains; the provider carries the
 *    reputation and the retry/feedback loop instead. See README, "Bulk
 *    sending".
 * 2. Host Postfix fallback (no credentials). The listener on the compose
 *    bridge accepts only 172.16.9.0/24 and relays as mail.essentialsedm.com,
 *    which the domain's SPF and DKIM cover. Fine for test messages and a few
 *    hundred recipients; not for a 15,000-recipient campaign.
 */
$smtp_user = getenv('PHPLIST_SMTP_USER') ?: '';
$using_esp = $smtp_user !== '';

define('PHPMAILERHOST', getenv('PHPLIST_SMTP_HOST') ?: '172.16.9.1');
define('PHPMAILERPORT', (int) (getenv('PHPLIST_SMTP_PORT') ?: ($using_esp ? 587 : 2525)));
// 'tls' = STARTTLS on 587, 'ssl' = implicit TLS on 465, false = plaintext.
define('PHPMAILER_SECURE', getenv('PHPLIST_SMTP_SECURE') ?: ($using_esp ? 'tls' : false));

if ($using_esp) {
    // phpList reads these as plain variables, not constants.
    $phpmailer_smtpuser = $smtp_user;
    $phpmailer_smtppassword = getenv('PHPLIST_SMTP_PASSWORD') ?: '';
}

/*
 * Sending rate. phpList's stock values (1000 messages per 30 s, no per-message
 * delay) are effectively unlimited and get a sender throttled or blocked, so
 * the queue is always paced.
 *
 * On the SES relay we now have production access (14/second, 50,000/24h), so
 * the ESP defaults target 18,000 per hour = 5/second: fast enough to drain a
 * 15,000-recipient campaign in about an hour, and comfortably under SES's
 * allowance. That rate is produced by MAILQUEUE_AUTOTHROTTLE, which sleeps a
 * fractional delay per message; MAILQUEUE_THROTTLE must stay 0 because it is
 * an integer second count (1 = 1/second = a four-hour drain).
 *
 * The per-domain cap also stays on: 9,000+ of the subscribers are one
 * university domain, and a single domain is where blocks land. Raise
 * PHPLIST_BATCH_SIZE only after a campaign finishes with bounces under 2% and
 * complaints under 0.1%, and never above the provider's documented send rate.
 */
define('MAILQUEUE_BATCH_SIZE', (int) (getenv('PHPLIST_BATCH_SIZE') ?: ($using_esp ? 18000 : 125)));
define('MAILQUEUE_BATCH_PERIOD', (int) (getenv('PHPLIST_BATCH_PERIOD') ?: 3600));
define('MAILQUEUE_THROTTLE', (int) (getenv('PHPLIST_THROTTLE') ?: ($using_esp ? 0 : 7))); // seconds between messages
define('MAILQUEUE_AUTOTHROTTLE', (int) (getenv('PHPLIST_AUTOTHROTTLE') ?: ($using_esp ? 1 : 0))); // pace to BATCH_SIZE/BATCH_PERIOD

/*
 * One phpList process sends about 1.3 messages/second, because every message
 * opens its own SMTP connection (DNS + TCP + TLS to SES). That is a hard
 * sequential ceiling, so the ESP path runs several queue workers instead of
 * trying to make one faster. phpList switches on its queue-prepare mechanism
 * automatically above 1 and claims subscribers before sending, so workers do
 * not overlap; the sendprocess table caps how many may run at once.
 *
 * Keep DOMAIN_BATCH_SIZE low here: every worker keeps its own in-memory
 * per-domain counter, so the effective per-domain rate is workers x size.
 */
define('MAX_SENDPROCESSES', (int) (getenv('PHPLIST_MAX_SENDPROCESSES') ?: ($using_esp ? 3 : 1)));

define('USE_DOMAIN_THROTTLE', 1);
define('DOMAIN_BATCH_SIZE', (int) (getenv('PHPLIST_DOMAIN_BATCH_SIZE') ?: ($using_esp ? 3000 : 300)));
define('DOMAIN_BATCH_PERIOD', 3600);

// Bounces are collected by Postfix at the envelope address. Turning the admin
// page into the only place the queue can run would need a logged-in browser;
// the image's cron already runs it every minute.
define('MANUALLY_PROCESS_QUEUE', 0);
define('MANUALLY_PROCESS_BOUNCES', 0);

// Envelope used by the Postfix fallback. On the SES relay the provider rewrites
// the Return-Path to bounce.essentialsedm.com and keeps the bounces, so this
// address only collects fallback traffic.
$message_envelope = getenv('PHPLIST_BOUNCE_ADDRESS') ?: 'bounce@essentialsedm.com';

// Bounces land in the dedicated bounce@ mailbox, a normal Dovecot account on
// this host, and are collected over IMAPS by the image's cron and by hand.
$bounce_mailbox_host = getenv('PHPLIST_BOUNCE_IMAP_HOST') ?: 'mail.essentialsedm.com';
$bounce_mailbox_user = getenv('PHPLIST_BOUNCE_IMAP_USER') ?: 'bounce@essentialsedm.com';
$bounce_mailbox_password = getenv('PHPLIST_BOUNCE_IMAP_PASSWORD');
$bounce_mailbox_port = getenv('PHPLIST_BOUNCE_IMAP_PORT') ?: '993/imap/ssl';
$bounce_mailbox_purge = 1;
$bounce_mailbox_purge_unprocessed = 1;

// The add-on and core updaters are not used; keep them off the web root.
$addonsUpdater = [
    'work' => '/var/tmp/phplistupdate',
];
$updaterConfig = [
    'work' => '/var/tmp/phplistupdate',
];
