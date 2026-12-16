# Admin email audit

Admin email is reserved for payment audits, customer work waiting on a person, and incidents that need intervention. Provider acceptance means the sender accepted a request; it does not prove inbox delivery.

| Trigger | Action required? | Admin email rule |
| --- | --- | --- |
| Paid purchase processed | Yes: audit the charge and access grant | Keep the purchase audit email. The payment record's separate admin/customer email flags remain unchanged. |
| New CoS result enters human review | Yes: review the customer's result | Keep one email per review item. Use that review item's stable idempotency key. |
| CoS review remains pending for 2+ hours | Yes: work the overdue queue | Keep one reminder per item after the email provider accepts it. If no admin address exists or the provider rejects the message, release the claim so a later sweep can retry. |
| Sponsor Monitor completes successfully, with or without register changes | No: the job and subscriber notification flows run automatically | Do not email a routine completion summary. Keep the run details in the job log/history. |
| Startup or periodic check detects a missed run and starts automatic catch-up | No: the scheduler starts recovery without admin action | Log the missed date and run the catch-up; only send an admin email if the run itself fails. |
| Sponsor Monitor or email delivery has a recoverable fallback | No, unless the overall operation fails | Log the fallback. Do not email just because the fallback activated. |
| Sponsor Monitor fails or notification failure rate exceeds its threshold | Yes: investigate and restore the job or delivery flow | Keep the actionable incident email and coalesce repeats of the same category during the cooldown. |
| Sponsor sync skips cleanup because the register file looks too small | Yes: check the download or CSV format | Send one email per day for this condition, however many catch-up or retry runs see it. The warning stays in the logs on every run. |
| Customer email provider is unavailable or repeatedly rejects delivery | Yes: restore provider delivery and arrange any needed resend | Send one generic alert per message context during the cooldown; do not include customer addresses or message-specific error details. |
| Admin changes a customer's plan, access, or verification outcome | The customer needs the update; no separate admin audit is implied | Preserve customer-facing emails; do not add admin success notices. |

The notification history and application logs remain the source for individual delivery outcomes. A suppressed repeat does not mark a customer email, payment notice, or review reminder as delivered.
