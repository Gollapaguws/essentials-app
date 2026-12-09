-- Re-permission audit report and status sync.
--
--   docker exec -i phplist-db-1 sh -c \
--     'mariadb -uroot -p"$MARIADB_ROOT_PASSWORD" phplist' < repermission-report.sql
--
-- Set @batch to the batch being reported. Each batch has its own list and its
-- own draft message, so the sync is scoped to that message's sends only.

SET @batch := 1;   -- 1 for the first batch, 2 for the second, and so on

SET @listid := (SELECT id FROM phplist_list
                 WHERE name = CONCAT('RP', @batch, ' - re-permission batch ', @batch)
                 LIMIT 1);
SET @msg := (SELECT messageid FROM phplist_listmessage
              WHERE listid = @listid ORDER BY messageid ASC LIMIT 1);

SELECT @batch AS batch, @listid AS list_id, @msg AS message_id;

-- Mark prepared rows sent once phpList has actually sent this batch's message.
UPDATE _repermission_20261207 rp
  JOIN phplist_usermessage um
    ON um.userid = rp.userid AND um.messageid = @msg
   SET rp.status = 'sent', rp.sent_at = COALESCE(rp.sent_at, NOW())
 WHERE rp.status = 'prepared'
   AND rp.batch_no = @batch
   AND um.status = 'sent';

-- A bounce, complaint, or manual blacklist closes the consent row.
UPDATE _repermission_20261207 rp
  JOIN phplist_user_blacklist b ON b.email = rp.email
   SET rp.status = 'suppressed', rp.note = COALESCE(rp.note, 'blacklist')
 WHERE rp.status IN ('prepared','sent')
   AND rp.batch_no = @batch;

SELECT @batch AS batch, status, COUNT(*) AS n
  FROM _repermission_20261207
 WHERE batch_no = @batch
 GROUP BY status
 ORDER BY status;

SELECT COUNT(*) AS batch_members
  FROM phplist_listuser lu
 WHERE lu.listid = @listid;

SELECT id, subject, status, processed, sent
  FROM phplist_message
 WHERE id = @msg;
