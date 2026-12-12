<?php
/**
 * Re-permission confirmation endpoint.
 *
 * Mounted at /var/www/phpList3/public_html/repermission-confirm.php (document
 * root; /lists/ has an .htaccess that denies arbitrary PHP files). The
 * re-permission campaign links here with ?t=[uuid], which phpList substitutes
 * per recipient from phplist_user_user.uuid.
 *
 * Deliberately two-step: the GET only shows a button. Mail scanners and link
 * prefetchers routinely fetch links in email, and a GET that confirmed would
 * record consent nobody gave.
 */

declare(strict_types=1);

require '/etc/phplist/config.php';

header('Content-Type: text/html; charset=utf-8');
header('Cache-Control: no-store, max-age=0');
header('X-Content-Type-Options: nosniff');
header('X-Robots-Tag: noindex, nofollow');
header('Referrer-Policy: no-referrer');

function h(string $s): string
{
    return htmlspecialchars($s, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}

function client_ip(): string
{
    $forwarded = trim((string) ($_SERVER['HTTP_X_FORWARDED_FOR'] ?? ''));
    $ip = $forwarded === '' ? '' : trim(explode(',', $forwarded)[0]);
    if ($ip === '') {
        $ip = (string) ($_SERVER['REMOTE_ADDR'] ?? '');
    }
    return substr($ip, 0, 45);
}

function page(string $title, string $body): void
{
    echo '<!doctype html><html lang="en"><head><meta charset="utf-8">';
    echo '<meta name="viewport" content="width=device-width,initial-scale=1">';
    echo '<title>' . h($title) . '</title>';
    echo '<style>body{font:16px/1.55 system-ui,sans-serif;max-width:34rem;margin:3rem auto;padding:0 1.25rem;color:#1b1b1b}'
       . 'h1{font-size:1.35rem;line-height:1.25}a{color:#0b5cad}button{font:inherit;padding:.7rem 1.1rem;'
       . 'border:0;border-radius:4px;background:#111;color:#fff;cursor:pointer}.muted{color:#666;font-size:.9rem}'
       . '</style></head><body>' . $body . '</body></html>';
}

$token = isset($_GET['t']) ? trim((string) $_GET['t']) : '';
if ($token === '' && isset($_POST['t'])) {
    $token = trim((string) $_POST['t']);
}

if (!preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i', $token)) {
    http_response_code(400);
    page('Link not valid', '<h1>This link is not valid</h1><p>Please use the link from the most recent email we sent you.</p>');
    exit;
}

try {
    $dsn = sprintf(
        'mysql:host=%s;port=%s;dbname=%s;charset=utf8mb4',
        $database_host,
        $database_port ?: '3306',
        $database_name
    );
    $pdo = new PDO($dsn, $database_user, $database_password, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES => false,
    ]);
} catch (Throwable $e) {
    error_log('repermission-confirm: database connection failed');
    http_response_code(503);
    page('Temporarily unavailable', '<h1>Please try again shortly</h1><p>We could not update your preference just now.</p>');
    exit;
}

$stmt = $pdo->prepare(
    'SELECT rp.userid, rp.email, rp.status, u.uuid,
            EXISTS(SELECT 1 FROM phplist_user_blacklist b WHERE b.email = rp.email) AS blacklisted
       FROM _repermission_20261207 rp
       JOIN phplist_user_user u ON u.id = rp.userid
      WHERE u.uuid = ?
      LIMIT 1'
);
$stmt->execute([$token]);
$row = $stmt->fetch();

if (!$row) {
    http_response_code(404);
    page('Link not valid', '<h1>This link is not valid</h1><p>It may have been replaced by a newer email, or the address is no longer on our list.</p>');
    exit;
}

if ($row['status'] === 'confirmed') {
    page('Already confirmed', '<h1>You are already confirmed</h1><p>You will keep receiving the ESSENTIALS newsletter at <strong>' . h($row['email']) . '</strong>.</p>'
        . '<p class="muted">You can change your preferences or unsubscribe at any time from the link in every email.</p>');
    exit;
}

if ($row['status'] === 'suppressed' || $row['status'] === 'bounced' || (int) $row['blacklisted'] === 1) {
    http_response_code(410);
    page('Link no longer active', '<h1>This link is no longer active</h1><p>We are not mailing this address. No further action is needed.</p>');
    exit;
}

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    page('Confirm your subscription', '<h1>Keep receiving ESSENTIALS?</h1>'
        . '<p>We are confirming our newsletter list. Confirm below and we will keep sending event and music news to <strong>' . h($row['email']) . '</strong>.</p>'
        . '<form method="post"><input type="hidden" name="t" value="' . h($token) . '">'
        . '<button type="submit">Yes, keep me subscribed</button></form>'
        . '<p class="muted">If you do nothing, this address will be removed and you will not hear from us again.</p>'
        . '<p class="muted"><a href="https://newsletters.essentialsedm.com/lists/?p=unsubscribe">Unsubscribe instead</a></p>');
    exit;
}

try {
    $pdo->beginTransaction();

    $upd = $pdo->prepare(
        "UPDATE _repermission_20261207
            SET status = 'confirmed', confirmed_at = NOW(), confirm_ip = ?
          WHERE userid = ? AND status IN ('prepared','sent')"
    );
    $upd->execute([client_ip(), $row['userid']]);

    if ($upd->rowCount() !== 1) {
        $pdo->rollBack();
        page('Already confirmed', '<h1>You are already confirmed</h1><p>No further action is needed.</p>');
        exit;
    }

    $pdo->prepare('UPDATE phplist_user_user SET confirmed = 1 WHERE id = ?')->execute([$row['userid']]);

    $pdo->prepare(
        'INSERT IGNORE INTO phplist_listuser (userid, listid, entered) VALUES (?, 2, NOW())'
    )->execute([$row['userid']]);

    // A confirmed address no longer belongs in the quarantine or batch lists.
    $pdo->prepare(
        "DELETE lu FROM phplist_listuser lu
           JOIN phplist_list l ON l.id = lu.listid
          WHERE lu.userid = ?
            AND (l.name = 'RP quarantine - 26 Nov import' OR l.name LIKE 'RP%batch%')"
    )->execute([$row['userid']]);

    $pdo->prepare(
        "INSERT INTO phplist_user_user_history (userid, ip, date, summary, detail)
         VALUES (?, ?, NOW(), 'Re-permission confirmed', 'Confirmed via one-time email link')"
    )->execute([$row['userid'], client_ip()]);

    $pdo->commit();
} catch (Throwable $e) {
    if ($pdo->inTransaction()) {
        $pdo->rollBack();
    }
    error_log('repermission-confirm: confirmation failed for user ' . (int) $row['userid']);
    http_response_code(500);
    page('Please try again', '<h1>We could not save your confirmation</h1><p>Please try again in a few minutes.</p>');
    exit;
}

page('Confirmed', '<h1>You are confirmed</h1><p>Thank you. We will keep sending the ESSENTIALS newsletter to <strong>' . h($row['email']) . '</strong>.</p>'
    . '<p class="muted">You can unsubscribe at any time from the link in every email.</p>');
