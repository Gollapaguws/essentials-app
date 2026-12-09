-- Activate the re-permission boundary.
--
-- Run immediately before the first marketing campaign after reinstatement:
--   docker exec -i phplist-db-1 sh -c \
--     'mariadb -uroot -p"$MARIADB_ROOT_PASSWORD" phplist' < repermission-activate.sql
--
-- It removes every quarantined (imported) address from list 2 unless the
-- address has a confirmed row in the re-permission audit table. New organic
-- signups are not in the quarantine list, so they are untouched.

SET @quarantine := (SELECT id FROM phplist_list
                     WHERE name = 'RP quarantine - 26 Nov import' LIMIT 1);

START TRANSACTION;

DELETE lu
  FROM phplist_listuser lu
  JOIN phplist_listuser q
    ON q.userid = lu.userid AND q.listid = @quarantine
  LEFT JOIN _repermission_20261207 rp
    ON rp.userid = lu.userid AND rp.status = 'confirmed'
 WHERE lu.listid = 2
   AND rp.userid IS NULL;

COMMIT;

SELECT
  (SELECT COUNT(*) FROM phplist_listuser WHERE listid = 2) AS list2_now,
  (SELECT COUNT(*) FROM _repermission_20261207 WHERE status = 'confirmed') AS confirmed,
  (SELECT COUNT(*) FROM phplist_listuser q
     JOIN _repermission_20261207 rp ON rp.userid = q.userid
    WHERE q.listid = @quarantine AND rp.status = 'confirmed') AS confirmed_in_quarantine;
