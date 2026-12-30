# Runbook: paid alerts

**Code:** `server/services/paidAlerts.ts`. **Trigger:** `.github/workflows/paid-alerts-cron.yml`
(daily at 07:02, 08:02, 18:02 and 19:02 UTC) plus an in-process timer while the app is awake.
Both are safe together: each alert is claimed in `notification_log` before it is sent.

| Tier | Delivery (UTC) | Channels |
|---|---|---|
| Alert Pass | 08:00 | Email, text |
| Starter (legacy) | 18:00 | Email, text |
| Pro, Unlimited, Enterprise | 07:00 and 19:00 | Email, text |
| Free | Friday summary only (`freeWatch.ts`) | Email |

WhatsApp is off (`WHATSAPP_ALERTS_LIVE` in `shared/planTiers.ts`). It needs Twilio, an approved
message template and a sender in `paidAlerts.ts` before the flag may be turned on.

## Switching on (in this order)

1. Run `migrations/0037_paid_alert_claims.sql` on the database. The Replit start command does not
   run migrations. Without it nothing is sent.
2. Set `CRON_SECRET`, `BREVO_API_KEY` (texts, needs SMS credit) and `ALERTS_DRY_RUN=true`, then deploy.
3. Set `ALERTS_START_DATE` to today, for example `2027-01-04`. Older changes are never sent.
4. Dry run: GitHub, Actions, "Paid Alerts – Delivery", Run workflow, keep "dry run" ticked. The log
   shows recipient counts and change IDs only.
5. When the counts look right, remove `ALERTS_DRY_RUN`.

**Stop everything:** pause notifications in the admin panel, or unset `ALERTS_START_DATE`.

## Row status in `notification_log` (rows with a `batch_id`)

| Status | Meaning | Action |
|---|---|---|
| `sent` | Accepted by the provider | None |
| `retry` | Email or text rejected; retried at the next slot, 3 attempts in total | None |
| `failed` | Gave up after 3 attempts | Contact the customer if it matters |
| `unknown` | The app or network died mid-send. Not repeated, to avoid a duplicate | Check the provider log |

## A workflow run is red

- **HTTP 503, `no_start_date`**: `ALERTS_START_DATE` is unset or not a date.
- **HTTP 401 or 503 "not configured"**: `CRON_SECRET` differs or is missing.
- **HTTP 500**: check the app log; most often migration 0037 has not been run.
- **"Some alerts were not delivered"**: see the row statuses above.
- GitHub switches off schedules in a public repository after 60 days without activity. Re-enable it
  in the Actions tab.
