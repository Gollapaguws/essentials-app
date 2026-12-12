# Telemetry Data Map — Sentry and PostHog

Status: **Draft — not approved. No vendor data may be transmitted until the
sign-off in §12 is completed.**
Version: 0.1
Date: 2026-12-12
Owner: project owner (signatory), Buffy (author)
Companion documents:
[`docs/app-improvement-program-spec.md`](../app-improvement-program-spec.md) §8.2B,
[`docs/privacy-compliance.md`](../privacy-compliance.md),
[`docs/auth.md`](../auth.md)

> This is an engineering data map, not legal advice. It records what would leave
> the system, why, to whom and for how long, so the owner/POPIA reviewer can
> approve, restrict or reject each flow. Nothing here authorises collection.

## 1. Scope

| In scope | Out of scope |
| --- | --- |
| Sentry error/performance events from `apps/web`, `apps/api`, `apps/site` | Marketing email (phpList), transactional mail, mailbox provisioning |
| PostHog product events and feature-flag evaluation from web, API, site and JS-only mobile | Payment card data (handled by Stripe/PayFast; never sent to telemetry) |
| Server logs already written by the API/nginx | Supabase auth internals and the dashboard session store |
| Uptime/readiness checks (`/api/health`, `scripts/uptime-watch.mjs`) | Native mobile crash reports (not possible until a Phase 5 store build) |
| Deploy markers and release SHA | Customer-uploaded media contents |

The mobile app cannot carry a native SDK today: the shipped binary has no
`expo-updates` and predates any native Sentry module. Phase 1 mobile telemetry is
therefore **JS-only error events posted through the API**, with the same rules as
everything else in this document.

## 2. Data we may collect

Only the fields below are permitted. Anything not listed is prohibited by
default (§4).

### 2.1 Error and performance events (Sentry)

| Field | Example | Why | Notes |
| --- | --- | --- | --- |
| event id | generated | dedupe/correlation | no personal data |
| timestamp | ISO 8601 | ordering | |
| surface | `web`, `api`, `site`, `mobile` | routing/triage | |
| environment | `production`, `preview` | triage | |
| release | git SHA | attribute a regression | |
| route pattern | `/events/:id` | locate the failure | **not** the raw URL with query string |
| error type / message | `TypeError: …` | diagnose | scrub emails, phones, tokens from messages |
| stack trace (first frames) | file/line | diagnose | source maps uploaded then removed from the served artifact |
| HTTP status | `500` | triage | |
| duration | ms | performance | |
| organisation id | `org_…` (internal cuid) | know which workspace | internal ID, not name |
| user id | `usr_…` (internal cuid) | count affected users | **not** email/name |
| role | `promoter`, `door`, `artist`, `admin` | reproduce permissions | no names |
| device/browser family | `Chrome`, `Android` | reproduce | no full UA string, no IP |
| app version | `0.1.0 (5)` | mobile triage | |
| breadcrumbs | route transitions, API call names | reproduce | no request bodies, no query strings with tokens |
| deploy metadata | build id, host name (`web-1`) | release health | internal hostnames only in server events |

### 2.2 Product events (PostHog)

The event names and properties are fixed in the program spec §8.2D:
`workspace_created`, `member_invited`, `event_created`, `event_published`,
`ticket_tier_configured`, `ticket_sale_recorded`, `ticket_link_clicked`,
`slot_plan_created`, `invoice_sent`, `invoice_paid`, `settlement_viewed`,
`mobile_session_started`, `api_error`.

Permitted properties: internal `org_id`, `event_id`, `invoice_id`, `tier_id`,
`role`, `plan`, `surface`, `route` pattern, `status`, `amount_band` (a band such
as `0-500`, never the exact amount), counts (`slot_count`, `tier_count`),
durations, `days_since_workspace_created`, `app_version`, `error_code`.
Feature-flag evaluation sends the distinct ID and flag key only.

### 2.3 What is deliberately **not** collected

| Category | Examples | Reason |
| --- | --- | --- |
| Direct identifiers | email, name, phone, address, ID number, passport | not needed to fix an error |
| Ticket-buyer data | buyer name, email, phone, payment reference | belongs to the ticket platform, not diagnostics |
| Authentication secrets | passwords, OTPs, session cookies, bearer tokens, refresh tokens, QR tokens | would create an account-takeover risk |
| Request/response bodies | forms, JSON payloads, multipart uploads | routinely contain PII and secrets |
| Free text | notes, bios, decline reasons, support chat messages | unbounded personal data |
| Exact money | invoice totals, fees, bank details | commercially sensitive; use bands/counts |
| IP addresses | client IP, `X-Forwarded-For` | not required; disable IP capture |
| Session replay | DOM recordings, keystrokes | explicitly deferred until a separate approval |
| Special personal information | health, religion, biometrics, political persuasion | never collected |
| Children's data | under-18 identifiers | the product is not directed at children |

## 3. Data flows

| # | Flow | Trigger | Data | Recipient | Transport | Region | Retention |
| --- | --- | --- | --- | --- | --- | --- | --- |
| F1 | Web error/performance | dashboard exception or sampled trace | §2.1 | Sentry | HTTPS, SDK | EU region if available, else US (decision §11) | 30 days errors, 90 days performance |
| F2 | API error/performance | NestJS exception filter or sampled request | §2.1, scrub list applied | Sentry | HTTPS, SDK | same as F1 | same as F1 |
| F3 | Public-site error | uncaught error on site routes | §2.1, no user ID | Sentry | HTTPS, SDK | same as F1 | same as F1 |
| F4 | Mobile JS error | error boundary/global handler | §2.1, no user ID unless signed in | Sentry via API relay | HTTPS to own API, then SDK | same as F1 | same as F1 |
| F5 | Product events | server-side service boundary (authoritative) | §2.2 | PostHog | HTTPS, Node SDK | EU region if available | 12 months |
| F6 | Browser product events | explicit event calls, autocapture off | §2.2, no free text | PostHog | HTTPS, SDK | EU region | 12 months |
| F7 | Feature flags | flag evaluation | distinct ID + flag key | PostHog | HTTPS | EU region | 12 months |
| F8 | Uptime/health | 60-second probe | status code, latency | Existing uptime watcher / email alert | HTTPS/email | deployment | 30 days in logs |
| F9 | Deploy markers | deploy script | git SHA, timestamp, surface | Sentry release API | HTTPS | same as F1 | 90 days |

No flow sends data to a vendor before the §12 sign-off. The code may be merged
with the DSNs/keys unset; the SDKs must no-op when the key is absent.

## 4. Identifiers and pseudonymisation

- Organisation and user identifiers are the existing internal cuids. They are
  not derived from email addresses and contain no personal data.
- Where a vendor needs a distinct ID, use `org:<cuid>` and `user:<cuid>`.
- If the reviewer requires unlinkability, hash the cuid with a server-side salt
  (`TELEMETRY_ID_SALT`) before sending; store the salt with the deployment
  secrets. This is a configuration option, not a code change to the event
  taxonomy.
- Sentry `user` is `{ id: "<cuid or hash>" }` only. Never set `email`,
  `username`, `ip_address`, or `geo`.
- PostHog `identify()` is called with the internal ID only; `$set` must not
  include email, name or plan price.
- IP capture: **disabled** on both vendors. If a vendor cannot disable it,
  discard the property in `beforeSend` / `sanitize_properties`.

## 5. Lawful basis and purpose (POPIA)

| Purpose | Basis to be confirmed | Default position |
| --- | --- | --- |
| Security, abuse prevention, error diagnosis | Legitimate interest (POPIA s11(1)(f)) | Diagnostics are necessary to keep the service secure and working; balancing test recorded below |
| Product improvement / activation analytics | Legitimate interest or consent | B2B workspace analytics; no direct marketing; opt-out available to workspace owners |
| Feature flags | Necessary for service delivery | No profiling, no advertising |
| Marketing | **Not covered** | No marketing use of telemetry |

Balancing-test notes for the reviewer:

- Data minimisation: no direct identifiers, no bodies, no replay, no IP.
- Reasonable expectation: the product's privacy notice will name diagnostics and
  analytics; staff are told in the workspace settings/help.
- Impact: low; events describe system behaviour and internal IDs, not customer
  behaviour in sensitive categories.
- Safeguards: retention limits, access control, deletion path, vendor DPAs.

If the reviewer rejects legitimate interest for analytics, PostHog stays
disabled and only Sentry diagnostics run; the activation baseline is then built
from internal database counts instead (program spec §8.2I allows this).

## 6. Sub-processors

| Vendor | Service | Data | Location | DPA status | Security review |
| --- | --- | --- | --- | --- | --- |
| Functional Software, Inc. (Sentry) | error/performance | §2.1 | region selected at project creation | **pending** | to complete before enablement |
| PostHog, Inc. | product analytics, flags | §2.2 | EU Cloud preferred | **pending** | to complete before enablement |
| Supabase | auth/database (existing) | account data | existing deployment | existing | unchanged by this map |
| IDrive e2 | encrypted backups (existing) | database/media | eu-west-4 | existing | unchanged |

No other sub-processor may receive telemetry. Adding one requires a new version
of this document and a new sign-off.

## 7. Cross-border transfer

- Prefer the vendors' EU regions. If data is processed outside South Africa,
  record the transfer basis under POPIA s72 (adequate protection, binding
  corporate rules, or data-subject consent where appropriate) in the sign-off.
- The reviewer must confirm whether the selected region satisfies the
  organisation's transfer position; "EU" is a proposal, not an approval.
- Store the chosen region in the vendor project settings and in this document.

## 8. Security controls

| Control | Requirement |
| --- | --- |
| Transport | TLS 1.2+ only; no telemetry over plaintext |
| Keys | DSNs/API keys in the untracked `.env` on the deployment, injected as `SENTRY_DSN`, `SENTRY_AUTH_TOKEN`, `POSTHOG_KEY`, `POSTHOG_HOST`; never in the repo, logs or client bundles other than the public write key |
| Client keys | Sentry DSN and PostHog project key are public by design; they may only ingest, never read data |
| Access | Vendor accounts use the project owner's email, MFA enabled, least-privilege members; no shared logins |
| Scrubbing | `sendDefaultPii: false`; `beforeSend` removes `authorization`, `cookie`, `set-cookie`, `password`, `token`, `secret`, `email`, `phone`; URL query strings stripped |
| Sampling | Traces 10% in production; errors 100% |
| Source maps | uploaded with an auth token, then deleted from the served artifact; never public |
| Replay | disabled |
| IP | disabled |
| Alerts | email only, no PII in subject/body |
| Audit | quarterly review of projects, members, retention and a sample of events |

## 9. Retention and deletion

| Data | Retention | Deletion mechanism |
| --- | --- | --- |
| Sentry error events | 30 days | vendor retention setting; delete-on-request |
| Sentry performance/traces | 90 days | vendor retention setting |
| PostHog events | 12 months | vendor retention + delete person by distinct ID |
| Feature-flag evaluations | 12 months | same as events |
| Deploy markers | 90 days | vendor retention |
| Internal logs | 30 days | existing log rotation |

Data-subject request procedure:

1. Resolve the person to internal `user:<cuid>` (never search the vendor by
   email, because email was never sent).
2. Delete the person/events in Sentry and PostHog by that ID.
3. Record the request, date, systems and outcome in the privacy register.
4. Vendor backups: confirm the vendor's deletion SLA covers backups; if not,
   document the residual period.

## 10. Notice and consent

- Update the privacy notice (`apps/site/src/pages/Privacy.jsx` and the served
  legal copy) to name diagnostics and product analytics, the vendors, the
  purpose, retention and the contact for requests.
- Tell workspace members in the dashboard/help content that diagnostics and
  aggregate activation analytics are collected; provide an opt-out for
  analytics if the reviewer requires one.
- Do not enable browser analytics on the public site until the reviewer decides
  whether a consent banner is needed (§11 Q5).

## 11. Open questions for the reviewer

| # | Question | Default if unanswered |
| --- | --- | --- |
| Q1 | Is legitimate interest acceptable for diagnostics and B2B activation analytics, or is consent required? | Diagnostics yes; analytics disabled |
| Q2 | Which vendor region: EU or US? | EU if available, otherwise do not enable until decided |
| Q3 | Is 30/90-day Sentry retention and 12-month PostHog retention acceptable? | Yes |
| Q4 | Must identifiers be hashed with `TELEMETRY_ID_SALT`? | No; internal cuids are sufficient |
| Q5 | Does public-site browser analytics need a consent banner? | No browser analytics on the public site in Phase 1 |
| Q6 | Is session replay ever permitted? | No |
| Q7 | Who is the data-subject contact for telemetry requests? | The address already published in the privacy notice |

## 12. Sign-off

Enablement is blocked until all rows are complete. Record the decision, any
conditions, and the reviewer's name and date. A conditional approval must list
the exact conditions (for example "EU region only", "no analytics until notice
is updated").

| Item | Decision | Conditions | Name | Date |
| --- | --- | --- | --- | --- |
| Purpose and lawful basis | ☐ approved ☐ rejected | | | |
| Data fields in §2 | ☐ approved ☐ restricted | | | |
| Prohibited fields in §4 | ☐ approved ☐ amended | | | |
| Vendor region / transfer basis | ☐ approved ☐ rejected | | | |
| Retention in §9 | ☐ approved ☐ amended | | | |
| Notice/consent approach | ☐ approved ☐ amended | | | |
| Overall enablement | ☐ approved ☐ rejected | | | |

**Until this table is signed, `SENTRY_DSN`, `SENTRY_AUTH_TOKEN`, `POSTHOG_KEY`
and `POSTHOG_HOST` stay unset in production and no telemetry leaves the
deployment.**

## 13. Review triggers

Re-review this map when any of the following happens:

- a new vendor, SDK or event property is added;
- session replay, IP capture or a new region is proposed;
- the privacy notice or a customer contract changes;
- a data-subject request reveals a gap;
- annually, or after a security incident involving telemetry.
