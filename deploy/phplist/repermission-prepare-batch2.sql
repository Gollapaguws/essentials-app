-- Re-permission batch 2 — preparation for the addresses batch 1 did not settle.
--
--   docker exec -i phplist-db-1 sh -c \
--     'mariadb -uroot -p"$MARIADB_ROOT_PASSWORD" phplist' < repermission-prepare-batch2.sql
--
-- Run this only after batch 1 has been sent AND `repermission-report.sql` has
-- marked its outcomes, so bounces, complaints and confirmations are known. The
-- gate below enforces that: while any batch 1 row is still `prepared`, the
-- script aborts without creating a list, audit row or message.
--
-- It does NOT send and does NOT touch list 2. It:
--   1. creates the `RP2` list;
--   2. selects a stratified batch from the quarantine list, excluding every
--      address that already has an audit row (batch 1 above all), blacklisted
--      addresses, and the unverifiable SMTP results;
--   3. writes batch 2 audit rows (token hash only);
--   4. clones the batch 1 draft into a separate batch 2 draft targeted only at
--      RP2, so submitting one batch can never mail the other.
--
-- Re-running is safe: the `@already` guard stops a second selection and a
-- second message clone.

SET @batch := 2;
SET @batch_size := 500;

SET @quarantine := (SELECT id FROM phplist_list
                     WHERE name = 'RP quarantine - 26 Nov import' LIMIT 1);
SET @rp1 := (SELECT id FROM phplist_list
              WHERE name = 'RP1 - re-permission batch 1' LIMIT 1);

-- ---------------------------------------------------------------- gate ------
-- Refuse to build batch 2 while batch 1 is unresolved. A row stays `prepared`
-- until the campaign is submitted and repermission-report.sql syncs its status.
DROP PROCEDURE IF EXISTS _rp_batch2_gate;
DELIMITER //
CREATE PROCEDURE _rp_batch2_gate(open_rows INT, msg_rows INT)
BEGIN
  IF open_rows > 0 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT =
      'batch 1 not closed out: send it, then run repermission-report.sql first';
  END IF;
  IF msg_rows = 0 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT =
      'batch 1 message not found: check phplist_listmessage for the RP1 list';
  END IF;
END//
DELIMITER ;

SET @batch1_open := (SELECT COUNT(*) FROM _repermission_20261207
                      WHERE batch_no = 1 AND status = 'prepared');
SET @msg1 := (SELECT messageid FROM phplist_listmessage
               WHERE listid = @rp1 ORDER BY messageid ASC LIMIT 1);

CALL _rp_batch2_gate(@batch1_open, IFNULL(@msg1, 0));
DROP PROCEDURE _rp_batch2_gate;

-- ------------------------------------------------------------- RP2 list -----
INSERT INTO phplist_list (name, description, entered, listorder, active, owner, category)
SELECT CONCAT('RP', @batch, ' - re-permission batch ', @batch),
       CONCAT(@batch_size, '-recipient consent batch; draft only'),
       NOW(), 0, 0, 1, ''
 WHERE NOT EXISTS (SELECT 1 FROM phplist_list
                    WHERE name = CONCAT('RP', @batch, ' - re-permission batch ', @batch));
SET @rp2 := (SELECT id FROM phplist_list
              WHERE name = CONCAT('RP', @batch, ' - re-permission batch ', @batch) LIMIT 1);
SET @already := (SELECT COUNT(*) FROM _repermission_20261207 WHERE batch_no = @batch);

-- --------------------------------------------------------------- pool -------
-- Everyone still in quarantine with no audit row yet: batch 1 members are
-- excluded whatever their outcome (sent, confirmed, bounced, suppressed), and
-- confirmations have already removed themselves from the quarantine list.
DROP TEMPORARY TABLE IF EXISTS _rp2_pool;
CREATE TEMPORARY TABLE _rp2_pool (
  userid INT NOT NULL PRIMARY KEY,
  email VARCHAR(255) NOT NULL,
  bucket VARCHAR(16) NOT NULL
);

INSERT INTO _rp2_pool (userid, email, bucket)
SELECT u.id, u.email,
  CASE
    WHEN d IN ('gmail.com','googlemail.com') THEN 'gmail'
    WHEN d IN ('hotmail.com','outlook.com','live.com','msn.com',
               'hotmail.co.uk','hotmail.co.za','live.co.za') THEN 'microsoft'
    WHEN d LIKE 'yahoo.%' OR d IN ('ymail.com','aol.com') THEN 'yahoo-aol'
    WHEN d LIKE '%ac.za' OR d LIKE '%edu' OR d LIKE '%ac.uk' THEN 'academic'
    ELSE 'other' END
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
  AND NOT EXISTS (SELECT 1 FROM _repermission_20261207 rp WHERE rp.userid = u.id);

SET @pool := (SELECT COUNT(*) FROM _rp2_pool);

-- -------------------------------------------------------------- quotas ------
-- Proportional to what is left in each bucket, not batch 1's fixed quotas,
-- because batch 1 and the earlier clean-up shrank the pool unevenly.
DROP TEMPORARY TABLE IF EXISTS _rp2_quota;
CREATE TEMPORARY TABLE _rp2_quota (bucket VARCHAR(16) NOT NULL PRIMARY KEY, q INT NOT NULL);

INSERT INTO _rp2_quota (bucket, q)
SELECT bucket, FLOOR(@batch_size * COUNT(*) / @pool)
  FROM _rp2_pool GROUP BY bucket;

SET @assigned := (SELECT SUM(q) FROM _rp2_quota);
UPDATE _rp2_quota SET q = q + (@batch_size - @assigned) WHERE bucket = 'other';

-- ----------------------------------------------------------- selection ------
DROP TEMPORARY TABLE IF EXISTS _rp2_selected;
CREATE TEMPORARY TABLE _rp2_selected (userid INT NOT NULL PRIMARY KEY);

INSERT INTO _rp2_selected (userid)
SELECT s.userid
  FROM (
    SELECT p.userid, p.bucket,
           ROW_NUMBER() OVER (PARTITION BY p.bucket ORDER BY MD5(CONCAT('rp2:', p.email))) rn
      FROM _rp2_pool p
  ) s
  JOIN _rp2_quota q ON q.bucket = s.bucket AND s.rn <= q.q;

-- Every token lives in uuid; the page matches on it.
UPDATE phplist_user_user u
  JOIN _rp2_selected s ON s.userid = u.id
   SET u.uuid = UUID()
 WHERE u.uuid IS NULL OR u.uuid = '';

-- --------------------------------------------------------------- audit ------
INSERT INTO _repermission_20261207 (userid, email, token_hash, batch_no, status)
SELECT u.id, u.email, SHA2(u.uuid, 256), @batch, 'prepared'
  FROM _rp2_selected s
  JOIN phplist_user_user u ON u.id = s.userid
ON DUPLICATE KEY UPDATE
  email = VALUES(email),
  token_hash = VALUES(token_hash),
  batch_no = VALUES(batch_no);

INSERT IGNORE INTO phplist_listuser (userid, listid, entered)
SELECT userid, @rp2, NOW() FROM _rp2_selected;

-- ------------------------------------------------------------- message ------
-- A separate message id keeps each batch's send counters and bounce rows
-- distinct; the copy is identical to batch 1.
INSERT INTO phplist_message
  (subject, fromfield, tofield, replyto, message, textmessage, footer,
   entered, status, htmlformatted, sendformat, astext, owner, template)
SELECT m.subject, m.fromfield, m.tofield, m.replyto, m.message, m.textmessage, m.footer,
       NOW(), 'draft', m.htmlformatted, m.sendformat, m.astext, m.owner, m.template
  FROM phplist_message m
 WHERE m.id = @msg1
   AND @already = 0
   AND NOT EXISTS (SELECT 1 FROM phplist_listmessage lm WHERE lm.listid = @rp2);

SET @msg2 := COALESCE(
  (SELECT messageid FROM phplist_listmessage WHERE listid = @rp2 ORDER BY messageid ASC LIMIT 1),
  NULLIF(LAST_INSERT_ID(), 0)
);

INSERT IGNORE INTO phplist_listmessage (messageid, listid, entered)
SELECT @msg2, @rp2, NOW() WHERE @msg2 IS NOT NULL;

-- ---------------------------------------------------------------- report ----
SELECT @quarantine AS quarantine_list, @rp2 AS batch2_list, @msg2 AS draft_message,
       @pool AS pool_eligible, (SELECT COUNT(*) FROM _rp2_selected) AS batch2_size,
       (SELECT COUNT(*) FROM _repermission_20261207 WHERE batch_no = @batch) AS batch2_audit_rows;

SELECT q.bucket, q.q AS quota,
       (SELECT COUNT(*) FROM _rp2_selected s JOIN _rp2_pool p ON p.userid = s.userid
         WHERE p.bucket = q.bucket) AS selected
  FROM _rp2_quota q ORDER BY q.q DESC;

SELECT id, subject, status, processed, sent FROM phplist_message WHERE id = @msg2;

DROP TEMPORARY TABLE IF EXISTS _rp2_selected;
DROP TEMPORARY TABLE IF EXISTS _rp2_quota;
DROP TEMPORARY TABLE IF EXISTS _rp2_pool;
