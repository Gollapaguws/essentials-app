-- Re-permission preparation for the 26 Nov 2026 import.
--
-- Run inside the phpList database:
--   docker exec -i phplist-db-1 sh -c \
--     'mariadb -uroot -p"$MARIADB_ROOT_PASSWORD" phplist' < repermission-prepare.sql
--
-- This does NOT send and does NOT remove anyone from list 2. It:
--   1. creates the audit table;
--   2. copies list 2 into a private quarantine list;
--   3. creates batch 1 (500 stratified addresses) and its audit rows;
--   4. creates a plain-text draft targeted only at the batch list.
--
-- The draft stays 'draft'. Submitting it is a separate, gated action after AWS
-- lifts the pause. Run repermission-activate.sql immediately before the first
-- marketing send so list 2 contains only re-permissioned addresses.

CREATE TABLE IF NOT EXISTS _repermission_20261207 (
  userid INT NOT NULL PRIMARY KEY,
  email VARCHAR(255) NOT NULL,
  token_hash CHAR(64) NOT NULL,
  batch_no INT NOT NULL DEFAULT 1,
  status ENUM('prepared','sent','confirmed','suppressed','bounced') NOT NULL DEFAULT 'prepared',
  prepared_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  sent_at DATETIME NULL,
  confirmed_at DATETIME NULL,
  confirm_ip VARCHAR(45) NULL,
  note VARCHAR(255) NULL,
  KEY batch_no (batch_no),
  KEY status (status),
  KEY email (email)
) ENGINE=InnoDB;

-- 1. quarantine list (active=0: never shown on the public subscribe page)
INSERT INTO phplist_list (name, description, entered, listorder, active, owner, category)
SELECT 'RP quarantine - 26 Nov import',
       'Private re-permission source list; not for campaigns',
       NOW(), 0, 0, 1, ''
 WHERE NOT EXISTS (SELECT 1 FROM phplist_list WHERE name = 'RP quarantine - 26 Nov import');
SET @quarantine := (SELECT id FROM phplist_list WHERE name = 'RP quarantine - 26 Nov import' LIMIT 1);

-- 2. copy current list 2 into quarantine without touching list 2 yet
INSERT IGNORE INTO phplist_listuser (userid, listid, entered)
SELECT userid, @quarantine, NOW() FROM phplist_listuser WHERE listid = 2;

-- 3. batch 1 list
INSERT INTO phplist_list (name, description, entered, listorder, active, owner, category)
SELECT 'RP1 - re-permission batch 1',
       '500-recipient consent batch; draft only',
       NOW(), 0, 0, 1, ''
 WHERE NOT EXISTS (SELECT 1 FROM phplist_list WHERE name = 'RP1 - re-permission batch 1');
SET @rp1 := (SELECT id FROM phplist_list WHERE name = 'RP1 - re-permission batch 1' LIMIT 1);
-- Audit rows, not current batch membership: confirmations remove members from
-- the batch list, and a re-run must not select a second batch 1 after that.
SET @already := (SELECT COUNT(*) FROM _repermission_20261207 WHERE batch_no = 1);

-- 4. stratified, reproducible 500-address selection
DROP TEMPORARY TABLE IF EXISTS _rp1_selected;
CREATE TEMPORARY TABLE _rp1_selected (userid INT NOT NULL PRIMARY KEY);

INSERT INTO _rp1_selected (userid)
SELECT r.id
FROM (
  SELECT id, email, bucket,
         ROW_NUMBER() OVER (PARTITION BY bucket ORDER BY MD5(CONCAT('rp1:', email))) rn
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
    JOIN (SELECT email, SUBSTRING_INDEX(email, '@', -1) d FROM phplist_user_user) x
      ON x.email = u.email
    LEFT JOIN _smtp_verify_20261206 v ON v.email = u.email
    WHERE lu.listid = @quarantine
      AND @already = 0
      AND NOT EXISTS (SELECT 1 FROM phplist_user_blacklist b WHERE b.email = u.email)
      AND COALESCE(v.smtp_result, '') NOT IN
          ('not_exist','no_mx','unverifiable_catchall','blocked_policy')
      AND NOT EXISTS (SELECT 1 FROM _repermission_20261207 rp WHERE rp.userid = u.id)
  ) e
) r
JOIN (
  SELECT 'gmail' b, 163 q UNION ALL SELECT 'other', 125
  UNION ALL SELECT 'microsoft', 95 UNION ALL SELECT 'yahoo-aol', 74
  UNION ALL SELECT 'academic', 43
) quota ON quota.b = r.bucket AND r.rn <= quota.q;

-- 5. every selected address needs a stable token in uuid before hashing it
UPDATE phplist_user_user u
  JOIN _rp1_selected s ON s.userid = u.id
   SET u.uuid = UUID()
 WHERE u.uuid IS NULL OR u.uuid = '';

-- 6. audit rows (token itself is not stored; only its SHA-256)
INSERT INTO _repermission_20261207 (userid, email, token_hash, batch_no, status)
SELECT u.id, u.email, SHA2(u.uuid, 256), 1, 'prepared'
  FROM _rp1_selected s
  JOIN phplist_user_user u ON u.id = s.userid
ON DUPLICATE KEY UPDATE
  email = VALUES(email),
  token_hash = VALUES(token_hash),
  batch_no = VALUES(batch_no);

-- 7. batch list membership
INSERT IGNORE INTO phplist_listuser (userid, listid, entered)
SELECT userid, @rp1, NOW() FROM _rp1_selected;

-- 8. plain-text draft, targeted only at the batch list
INSERT INTO phplist_message
  (subject, fromfield, tofield, replyto, message, textmessage, footer,
   entered, status, htmlformatted, sendformat, astext, owner)
SELECT
  'Please confirm you want to keep receiving ESSENTIALS',
  'newsletters@essentialsedm.com ESSENTIALS',
  '',
  'newsletters@essentialsedm.com',
  'Hello,

We are updating our newsletter records and need to confirm that you still want to hear from ESSENTIALS.

This address was part of our old newsletter list. To keep receiving event and music news, please confirm once:

https://newsletters.essentialsedm.com/repermission-confirm.php?t=[uuid]

If you do nothing, this address will be removed and you will not hear from us again.

If you would rather not hear from us, unsubscribe here:
[UNSUBSCRIBEURL]

ESSENTIALS
Cape Town, South Africa',
  'Hello,

We are updating our newsletter records and need to confirm that you still want to hear from ESSENTIALS.

This address was part of our old newsletter list. To keep receiving event and music news, please confirm once:

https://newsletters.essentialsedm.com/repermission-confirm.php?t=[uuid]

If you do nothing, this address will be removed and you will not hear from us again.

If you would rather not hear from us, unsubscribe here:
[UNSUBSCRIBEURL]

ESSENTIALS
Cape Town, South Africa',
  (SELECT value FROM phplist_config WHERE item = 'messagefooter'),
  NOW(), 'draft', 0, 'text', 1, 1
 WHERE NOT EXISTS (
   SELECT 1 FROM phplist_message
    WHERE subject = 'Please confirm you want to keep receiving ESSENTIALS'
 );

SET @msg := (SELECT id FROM phplist_message
              WHERE subject = 'Please confirm you want to keep receiving ESSENTIALS'
              ORDER BY id DESC LIMIT 1);

INSERT IGNORE INTO phplist_listmessage (messageid, listid, entered)
VALUES (@msg, @rp1, NOW());

SELECT @quarantine AS quarantine_list, @rp1 AS batch1_list, @msg AS draft_message,
       (SELECT COUNT(*) FROM _rp1_selected) AS batch1_size,
       (SELECT COUNT(*) FROM _repermission_20261207) AS audit_rows;

DROP TEMPORARY TABLE IF EXISTS _rp1_selected;
