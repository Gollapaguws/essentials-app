#!/usr/bin/env python3
"""
Drain SES bounce and complaint events from SQS into phpList's blacklist.

SES publishes the events to the SNS topic created by ses-event-handling.sh,
which delivers them raw to the phplist-ses-events-q queue. This worker reads
that queue, adds hard-bounced and complaining addresses to phpList's
`user_blacklist` table, and deletes each message only once the write succeeded.

    ./ses-events-worker.py                     # drain once, then exit
    ./ses-events-worker.py --loop              # keep polling (for a service)
    ./ses-events-worker.py --dry-run           # log what it would blacklist
    ./ses-events-worker.py --queue-url URL     # override queue discovery

Cron (as root, every 5 minutes) sources a static, queue-scoped access key rather
than relying on an interactive `aws login` session:

    */5 * * * * root set -a; . /etc/phplist-ses-events.env; set +a; \
        /opt/essentials/app/deploy/phplist/ses-events-worker.py \
        >> /var/log/phplist-ses-events.log 2>&1

Only Permanent bounces are blacklisted. Transient bounces are left alone: SES
retries them, and blacklisting on a full mailbox or a greylist would silently
drop deliverable subscribers. Complaints are always blacklisted — someone who
pressed "report spam" is a deliverability liability from that moment, and
phpList's own bounce processing never sees these because SES consumes the
feedback loop before it reaches the bounce@ mailbox.

The SQS calls go through the AWS CLI and inherit credentials from the
environment. The key belongs to the IAM user `phplist-ses-events-worker` and is
allowed only to receive and delete from this queue (see
`ses-events-worker-policy.json`), so the worst case if this host leaks is an
attacker reading bounce notifications, not sending mail.

Environment:
    PHPLIST_COMPOSE_DIR   compose project holding the db service (default /opt/phplist)
    PHPLIST_TABLE_PREFIX  phpList table prefix (default phplist_)
    AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY   required; set by the cron env file
    AWS_REGION            defaults to eu-north-1
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from datetime import datetime, timezone

COMPOSE_DIR = os.environ.get("PHPLIST_COMPOSE_DIR", "/opt/phplist")
TABLE_PREFIX = os.environ.get("PHPLIST_TABLE_PREFIX", "phplist_")
QUEUE_NAME = "phplist-ses-events-q"
REGION = os.environ.get("AWS_REGION") or os.environ.get("AWS_DEFAULT_REGION") or "eu-north-1"


def log(message: str) -> None:
    stamp = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    print(f"{stamp} {message}", flush=True)


def sql_quote(value: str) -> str:
    return value.replace("\\", "\\\\").replace("'", "''")


def aws(*args: str, check: bool = True) -> str:
    """Run the AWS CLI and return stdout. Raises on failure when check=True."""
    result = subprocess.run(
        ["aws", *args, "--region", REGION, "--output", "json"],
        text=True, capture_output=True,
    )
    if check and result.returncode != 0:
        raise RuntimeError((result.stderr or result.stdout).strip()[:500])
    return result.stdout


def blacklist(emails: set[str], dry_run: bool) -> bool:
    """Insert addresses into phpList's blacklist. Returns True on success."""
    if not emails:
        return True

    table = f"{TABLE_PREFIX}user_blacklist"
    values = ", ".join(f"(LOWER('{sql_quote(e)}'), NOW())" for e in sorted(emails))
    statement = f"INSERT IGNORE INTO `{table}` (`email`, `added`) VALUES {values};\n"

    if dry_run:
        log(f"DRY RUN would blacklist {len(emails)}: {', '.join(sorted(emails))}")
        return True

    # The root password lives in the db container's environment, so the client
    # runs inside the container instead of putting a secret on the host command
    # line, where it would be visible in `ps`.
    inner = ('exec mariadb --batch --skip-column-names '
             '-uroot -p"${MARIADB_ROOT_PASSWORD:-$MYSQL_ROOT_PASSWORD}" '
             '"${MARIADB_DATABASE:-$MYSQL_DATABASE}"')
    result = subprocess.run(
        ["docker", "compose", "exec", "-T", "db", "sh", "-c", inner],
        cwd=COMPOSE_DIR, input=statement, text=True, capture_output=True,
    )
    if result.returncode != 0:
        log(f"ERROR blacklisting failed (rc={result.returncode}): "
            f"{(result.stderr or result.stdout).strip()[:400]}")
        return False

    log(f"blacklisted {len(emails)}: {', '.join(sorted(emails))}")
    return True


def handle(event: dict, dry_run: bool) -> bool:
    """Apply one SES notification. Returns False if it should be retried."""
    kind = event.get("notificationType") or event.get("eventType")
    message_id = (event.get("mail") or {}).get("messageId", "?")

    if kind == "Bounce":
        bounce = event.get("bounce") or {}
        bounce_type = bounce.get("bounceType", "?")
        recipients = {r.get("emailAddress", "").lower()
                      for r in bounce.get("bouncedRecipients") or []}
        recipients.discard("")
        if bounce_type != "Permanent":
            log(f"bounce {bounce_type} ({bounce.get('bounceSubType', '?')}) for "
                f"{', '.join(sorted(recipients)) or 'no recipients'} "
                f"[{message_id}] — left for SES to retry")
            return True
        log(f"permanent bounce ({bounce.get('bounceSubType', '?')}) [{message_id}]")
        return blacklist(recipients, dry_run)

    if kind == "Complaint":
        complaint = event.get("complaint") or {}
        recipients = {r.get("emailAddress", "").lower()
                      for r in complaint.get("complainedRecipients") or []}
        recipients.discard("")
        log(f"complaint ({complaint.get('complaintFeedbackType', '?')}) [{message_id}]")
        return blacklist(recipients, dry_run)

    # Delivery notifications are not subscribed, but tolerate them if the
    # identity later gains a Delivery topic.
    log(f"ignoring {kind or 'unknown'} notification [{message_id}]")
    return True


def resolve_queue_url(explicit: str | None) -> str:
    if explicit:
        return explicit
    try:
        return json.loads(aws("sqs", "get-queue-url", "--queue-name", QUEUE_NAME))["QueueUrl"]
    except (RuntimeError, KeyError) as exc:
        log(f"ERROR queue {QUEUE_NAME} not found in {REGION}: {exc}")
        log("run ses-event-handling.sh to create it")
        raise SystemExit(1)


def drain(queue_url: str, dry_run: bool, loop: bool, max_messages: int) -> int:
    handled = 0
    while True:
        remaining = max_messages - handled if max_messages else 10
        body = aws("sqs", "receive-message", "--queue-url", queue_url,
                   "--max-number-of-messages", str(min(10, remaining)),
                   "--wait-time-seconds", "20" if loop else "0",
                   "--visibility-timeout", "60",
                   check=False)
        messages = json.loads(body or "{}").get("Messages", [])
        if not messages:
            if loop:
                continue
            return handled

        for message in messages:
            try:
                event = json.loads(message.get("Body", ""))
            except json.JSONDecodeError:
                log(f"WARNING unparseable message {message['MessageId']}, discarding")
                if not dry_run:
                    aws("sqs", "delete-message", "--queue-url", queue_url,
                        "--receipt-handle", message["ReceiptHandle"])
                continue

            if not handle(event, dry_run):
                # Leave it invisible; SQS redelivers after the visibility timeout.
                log(f"retry later: {message['MessageId']}")
                continue

            if not dry_run:
                aws("sqs", "delete-message", "--queue-url", queue_url,
                    "--receipt-handle", message["ReceiptHandle"])
            handled += 1
            if max_messages and handled >= max_messages:
                return handled


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[1])
    parser.add_argument("--queue-url", help="SQS queue URL (default: look up by name)")
    parser.add_argument("--loop", action="store_true", help="poll continuously")
    parser.add_argument("--dry-run", action="store_true", help="log, do not write or delete")
    parser.add_argument("--max-messages", type=int, default=0, help="stop after N events")
    args = parser.parse_args()

    if subprocess.run(["which", "aws"], capture_output=True).returncode != 0:
        log("ERROR aws CLI not found in PATH")
        return 1

    queue_url = resolve_queue_url(args.queue_url)
    log(f"draining {QUEUE_NAME} in {REGION}")
    handled = drain(queue_url, args.dry_run, args.loop, args.max_messages)
    log(f"done, {handled} event(s) processed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
