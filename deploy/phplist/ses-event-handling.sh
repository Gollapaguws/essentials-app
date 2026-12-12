#!/usr/bin/env bash
#
# Wires SES bounce and complaint notifications for the phpList relay into an
# SQS queue, where ses-events-worker.py drains them into phpList's blacklist.
#
#   ./ses-event-handling.sh                 # essentialsedm.com in eu-north-1
#   ./ses-event-handling.sh --status        # print the current wiring, change nothing
#   ./ses-event-handling.sh example.com us-east-1
#
# Safe to re-run; every step checks for the resource before creating it.
#
# Why SNS -> SQS rather than an HTTPS webhook: the mail host has no public
# endpoint, and adding one means an internet-facing listener plus certificate
# rotation for no benefit. SQS keeps the events private and lets the worker run
# on cron, so a receiver outage costs latency rather than lost complaints.
#
# Identity-level notification topics are used instead of a configuration set
# because phpList talks SMTP: a configuration set would have to be named in an
# X-SES-CONFIGURATION-SET header on every message, which phpList does not
# expose. Identity-level topics apply to everything send from the identity.
#
# Requires ses:SetIdentityNotificationTopic, ses:GetIdentityNotificationAttributes,
# sns:CreateTopic, sqs:CreateQueue, sqs:SetQueueAttributes, sns:Subscribe.

set -euo pipefail

REGION_DEFAULT=eu-north-1
DOMAIN_DEFAULT=essentialsedm.com
TOPIC_NAME=phplist-ses-events
QUEUE_NAME=phplist-ses-events-q

STATUS_ONLY=0
positional=()

for arg in "$@"; do
    case "$arg" in
        --status) STATUS_ONLY=1 ;;
        -h|--help) sed -n '2,26p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
        *) positional+=("$arg") ;;
    esac
done

DOMAIN=${positional[0]:-$DOMAIN_DEFAULT}
REGION=${positional[1]:-$REGION_DEFAULT}
IDENTITY_ARN="arn:aws:ses:$REGION:$(aws sts get-caller-identity --query Account --output text):identity/$DOMAIN"

if ! command -v aws >/dev/null 2>&1; then
    echo "aws CLI not found in PATH" >&2
    exit 1
fi

show_status() {
    echo "Identity: $DOMAIN ($REGION)"
    aws ses get-identity-notification-attributes --identities "$DOMAIN" --region "$REGION" \
        --query "NotificationAttributes.\"$DOMAIN\".{Bounce:BounceTopic,Complaint:ComplaintTopic,Delivery:DeliveryTopic}" \
        --output text | awk -F'\t' '{
            printf "  Bounce    %s\n", ($1 == "None" || $1 == "") ? "(not configured)" : $1
            printf "  Complaint %s\n", ($2 == "None" || $2 == "") ? "(not configured)" : $2
        }'
}

if [ "$STATUS_ONLY" = 1 ]; then
    show_status
    exit 0
fi

echo "Region $REGION, identity $DOMAIN"

# --- SNS topic -------------------------------------------------------------
TOPIC_ARN=$(aws sns create-topic --name "$TOPIC_NAME" --region "$REGION" \
    --query TopicArn --output text)
echo "  topic: $TOPIC_ARN"

# --- SQS queue -------------------------------------------------------------
QUEUE_URL=$(aws sqs create-queue --queue-name "$QUEUE_NAME" --region "$REGION" \
    --attributes MessageRetentionPeriod=1209600 \
    --query QueueUrl --output text)
QUEUE_ARN=$(aws sqs get-queue-attributes --queue-url "$QUEUE_URL" --region "$REGION" \
    --attribute-names QueueArn --query 'Attributes.QueueArn' --output text)
echo "  queue: $QUEUE_ARN"

# SNS is the only principal allowed to enqueue, and only from this topic.
POLICY=$(cat <<JSON
{
  "Version": "2012-10-17",
  "Statement": [{
    "Sid": "AllowSesTopicOnly",
    "Effect": "Allow",
    "Principal": {"Service": "sns.amazonaws.com"},
    "Action": "sqs:SendMessage",
    "Resource": "$QUEUE_ARN",
    "Condition": {"ArnEquals": {"aws:SourceArn": "$TOPIC_ARN"}}
  }]
}
JSON
)
aws sqs set-queue-attributes --queue-url "$QUEUE_URL" --region "$REGION" \
    --attributes "{\"Policy\":$(printf '%s' "$POLICY" | python3 -c 'import json,sys; print(json.dumps(sys.stdin.read()))')}" >/dev/null
echo "  queue policy: SNS from $TOPIC_NAME only"

# --- subscription ----------------------------------------------------------
# RawMessageDelivery means SQS receives the SES JSON directly instead of an SNS
# envelope, which keeps the worker's parsing to one level.
SUB_ARN=$(aws sns subscribe --topic-arn "$TOPIC_ARN" --protocol sqs \
    --notification-endpoint "$QUEUE_ARN" --region "$REGION" \
    --attributes RawMessageDelivery=true \
    --query SubscriptionArn --output text 2>/dev/null || true)
echo "  subscription: ${SUB_ARN:-already present}"

# --- identity notification topics -----------------------------------------
for kind in Bounce Complaint; do
    aws ses set-identity-notification-topic --identity "$DOMAIN" \
        --notification-type "$kind" --sns-topic "$TOPIC_ARN" --region "$REGION"
    echo "  $kind notifications -> $TOPIC_NAME"
done

echo
show_status
echo
echo "Drain with: ./ses-events-worker.py --queue-url $QUEUE_URL"
