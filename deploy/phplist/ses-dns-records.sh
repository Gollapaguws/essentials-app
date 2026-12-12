#!/usr/bin/env bash
#
# Prints the DNS records to add at Hostinger so Amazon SES can send for the
# phpList newsletter relay.
#
#   ./ses-dns-records.sh                    # essentialsedm.com in eu-north-1
#   ./ses-dns-records.sh --create           # create the identity + MAIL FROM too
#   ./ses-dns-records.sh example.com us-east-1
#
# The three DKIM tokens are generated per identity and the CNAME target zone
# differs by Region, so they are read from the API rather than hardcoded.
# Requires the AWS CLI with sesv2:GetEmailIdentity (plus CreateEmailIdentity
# and PutEmailIdentityMailFromAttributes for --create).
#
# Region must match PHPLIST_SMTP_HOST: eu-north-1 ->
# email-smtp.eu-north-1.amazonaws.com.

set -euo pipefail

MAILFROM_HOST=bounce
CREATE=0
positional=()

for arg in "$@"; do
    case "$arg" in
        --create) CREATE=1 ;;
        -h|--help) sed -n '2,16p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
        *) positional+=("$arg") ;;
    esac
done

DOMAIN=${positional[0]:-essentialsedm.com}
REGION=${positional[1]:-eu-north-1}
MAILFROM="$MAILFROM_HOST.$DOMAIN"

if ! command -v aws >/dev/null 2>&1; then
    echo "aws CLI not found in PATH" >&2
    exit 1
fi

if [ "$CREATE" = 1 ]; then
    echo "Creating SES identity $DOMAIN in $REGION (2048-bit Easy DKIM)..."
    if ! out=$(aws sesv2 create-email-identity --email-identity "$DOMAIN" \
            --dkim-signing-attributes NextSigningKeyLength=RSA_2048_BIT \
            --region "$REGION" 2>&1); then
        case "$out" in
            *AlreadyExists*|*already\ exists*) echo "  identity already exists" ;;
            *) printf '%s\n' "$out" >&2; exit 1 ;;
        esac
    fi

    echo "Setting custom MAIL FROM to $MAILFROM..."
    aws sesv2 put-email-identity-mail-from-attributes \
        --email-identity "$DOMAIN" \
        --mail-from-domain "$MAILFROM" \
        --behavior-on-mx-failure USE_DEFAULT_VALUE \
        --region "$REGION" >/dev/null
    echo "  done (SES keeps it disabled until the MX and SPF records below resolve)"
fi

query() {
    aws sesv2 get-email-identity --email-identity "$DOMAIN" --region "$REGION" \
        --query "$1" --output text
}

status=$(query 'DkimAttributes.Status')
zone=$(query 'DkimAttributes.SigningHostedZone')
tokens=$(query 'DkimAttributes.Tokens[]')

if [ -z "$tokens" ] || [ "$tokens" = "None" ]; then
    echo "No DKIM tokens for $DOMAIN. Create the identity first (--create)." >&2
    exit 1
fi

printf '\nAdd these in Hostinger -> Domains -> DNS / Nameservers -> DNS records.\n'
printf 'Hostinger appends the zone name itself, so enter Host exactly as below\n'
printf '(no trailing dot, no %s).\n\n' "$DOMAIN"
printf '%-44s %-6s %-8s %s\n' 'Host' 'Type' 'Priority' 'Value'

for token in $tokens; do
    printf '%-44s %-6s %-8s %s\n' "$token._domainkey" 'CNAME' '-' "$token.$zone"
done
printf '%-44s %-6s %-8s %s\n' "$MAILFROM_HOST" 'MX' '10' "feedback-smtp.$REGION.amazonses.com"
printf '%-44s %-6s %-8s %s\n' "$MAILFROM_HOST" 'TXT' '-' 'v=spf1 include:amazonses.com ~all'

printf '\nCurrent DKIM status: %s (SUCCESS means the CNAMEs are live).\n' "$status"
printf 'Do NOT add include:amazonses.com to the apex SPF: with a custom MAIL FROM,\n'
printf 'SPF is evaluated on %s only.\n\n' "$MAILFROM"
printf 'Verify after adding (DNS may take a few minutes):\n'
for token in $tokens; do
    printf '  dig +short CNAME %s._domainkey.%s\n' "$token" "$DOMAIN"
done
printf '  dig +short MX %s\n' "$MAILFROM"
printf '  dig +short TXT %s\n' "$MAILFROM"
printf '  aws sesv2 get-email-identity --email-identity %s --region %s \\\n' "$DOMAIN" "$REGION"
printf '    --query "DkimAttributes.[Status,MailFromAttributes.MailFromDomainStatus]" --output text\n'
