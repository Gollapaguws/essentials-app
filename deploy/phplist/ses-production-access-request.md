# SES production access request — ready-to-paste text

Fill the `[bracketed]` fields before submitting. Everything not bracketed is
already true of this deployment and can be left as written.

Submitting: SES console → **Account dashboard** → **Request production access**
(region `eu-north-1`). There is no CLI or API path; the form is the only route.

---

## Mail type

> Transactional and marketing — a newsletter.

## Website URL

> https://newsletters.essentialsedm.com [and the public signup page, e.g.
> https://essentialsedm.com/newsletter]

## Use case description

> We send a periodic newsletter for [ORGANISATION], a [describe: music/events
> platform]. The list is [15,000] recipients who signed up themselves through
> [the form at URL], confirmed by a double opt-in email, and can unsubscribe
> from every message with a one-click link that phpList processes immediately.
> We do not buy, rent, scrape or share lists, and we do not email addresses
> imported from any third party.
>
> Messages are sent from newsletters@essentialsedm.com with phpList 3.7 on our
> own server, using SES as the SMTP relay. The domain essentialsedm.com is
> verified with DKIM and a custom MAIL FROM on bounce.essentialsedm.com, both
> showing SUCCESS.
>
> Volume: [one campaign of up to 15,000 messages per week], sent in batches of
> about [4,000] spread over several hours rather than all at once. Transactional
> mail (signup confirmations, password resets) is roughly [200] messages per day.
>
> Bounce and complaint handling: SES identity-level notifications for Bounce and
> Complaint publish to an SNS topic, which delivers to an SQS queue drained every
> five minutes by our worker. Permanent bounces and complaints are written to
> phpList's blacklist and are not mailed again; transient bounces are left to SES
> retry. We also read the SES suppression list. In the sandbox we tested the path
> end to end: a deliberate hard bounce reached the queue and was blacklisted
> automatically, in under two minutes.
>
> We check bounce and complaint rates after every campaign and pause sending if
> hard bounces exceed 2% or complaints exceed 0.1%.

## How you handle bounces and complaints

(If the form gives a separate box for this, use the last three paragraphs above
on their own.)

## Additional contacts

> [ops@essentialsedm.com]

## Compliance acknowledgement

> I confirm these emails are opt-in, that every message carries a working
> unsubscribe link, and that I will process bounces and complaints as described.

---

## Before you submit

- [ ] SES quota is still `Max24HourSend 200` — confirm with `aws ses get-send-quota --region eu-north-1`.
- [ ] The bounce worker has run at least once from cron (`tail /var/log/phplist-ses-events.log`).
- [ ] The signup page you name in the form actually exists and collects consent.
- [ ] phpList's unsubscribe link is one click, not a login form.
- [ ] The sending domain has been warmed in batches (README step 6), so the first
      campaign after approval does not arrive at 15,000 cold.
