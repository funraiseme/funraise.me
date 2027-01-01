# Payment recovery

A committed claim prevents two workers from charging the same pledge. The worker looks up
submitted sandbox transactions by reference and checks the order ID, amount and currency.
It retries failed lookups. Never requeue an uncertain or declined payment as a fresh sale. Distinguish a provider submission
from a settled credit when comparing [public totals](../backend/services/payments/accounting.mts)
with gateway reports. Adjustments are recorded through trusted internal ledger functions.
Fees, disputes and payouts still require verified imports.

## Replace a declined payment

In **Account**, save a different default card. Under **My pledges → Payment issues**,
authorize the amount and charity for one declined order. The petition must be visible
and the charity verified. Each new decline requires fresh consent and another card.
An uncertain, submitted or settled order cannot be replaced.

The old decline becomes `replaced` and keeps its notices. A new order and consent
commit together. After restart the dispatcher picks up the new order. Public totals
count the current attempt once. Stop pre-0450 API and worker tasks before migration
0454 removes the old unique constraint. Only roll back to builds that understand
replaced orders and the partial unique index. Rehearse on a disposable database.

## Investigate a payment alert

Open **Staff → Payments → Review queue** with an administrator account. The queue includes
uncertain attempts older than 15 minutes, submissions claimed over three days ago, unconfirmed
email deliveries claimed over 15 minutes ago, refund reviews and dispute holds. A charge with
several signals appears once. Use the separate **Disputes** filter to see held donations.

- Each minute the sandbox worker searches up to four uncertain orders claimed at least five
  minutes ago. It checks the exact order ID and accepts only a complete search with one
  matching USD sale, expected amount, recognized status and any previously recorded reference.
  The search must list exactly one transaction ID and return that same sale.
  Searches time out after ten seconds. Duplicate gateway rejections, multiple results, missing
  sales and conflicting evidence stay uncertain. Check the original order in the gateway
  and escalate discrepancies to the processor. Never initiate a replacement transaction.
- A match restores tracking as `submitted`. The independent settlement lookup must verify
  the transaction by reference before posting a settlement or sending a decline notice.
  A late sale response cannot replace a previously attached reference.
- A verified settled sale with dispute evidence places a hold on all new grant requests,
  approvals and payout imports for that charge. The worker still records verified refunds.
  The hold retains its first observation even if later responses omit the dispute.
  Review the case in the processor portal. Import only a confirmed debit using a stable
  allocation reference. A hold does not reduce the public balance. Neither an import nor
  an empty dispute list releases it automatically.
- In **Disputes**, wait for the worker to verify an explicit empty dispute list and
  reconcile refunds. Missing or nonempty lists cannot establish clearance. Compare the
  case with the ledger, record confirmed debits and submit a private case reference only.
  A different administrator must independently verify the case and approve the release.
  Any administrator can cancel a pending request. Renewed evidence invalidates a proposal
  even if a later search clears it again. Cancel and start a new review in that case.
  Release removes only the dispute hold. Refund reviews and grant checks still apply.
  The private dispute_releases audit retains the evidence times, reference and both decisions.
- Check SES acceptance records before considering a missing email. Check the worker and
  provider connectivity for repeated sweep failures. For a missing recovery heartbeat,
  check task health and CloudWatch log ingestion before investigating individual orders.

The staging alarms notify the configured SNS topic when reviews
persist or the recovery sweep fails in three of five one-minute periods. Five silent
periods with running workers trigger a separate alarm. Ensure an operator subscribes to
that topic. Alert messages carry no card details or transaction references.

## Donation and grant approval

Funraise plans to accept a donation after verified completion. The supporter
chooses one charity per pledge. An expired, unapproved pledge results in no charge.
A settled charge credits the selected charity’s balance in Funraise’s ledger.
Only a separate, verified grant payment reduces that balance as a `payout`.
The importer records evidence of payment and cannot send money. Sandbox emails
document simulated payment outcomes and do not acknowledge tax-deductible gifts.

Before launch, send the following description to the processor for written review.

> We plan to vault a card with consent for a specific amount and charity. We may
> charge it later, only after staff verify a petition condition and an administrator
> requests collection. Funraise would receive the donation and later make a grant
> to the selected charity. We do not offer donor withdrawals. Can you approve this
> model, including pledges without a fixed collection date? What consent, renewal,
> statement descriptor, authentication and dispute requirements apply?

Have nonprofit counsel review restrictions on gifts, who controls grants, the
treatment of a charity that becomes ineligible and any
[donor-advised fund implications](https://www.irs.gov/charities-non-profits/charitable-organizations/donor-advised-funds).
Confirm the legal name, recognition status and
[donation acknowledgment requirements](https://www.irs.gov/charities-non-profits/charitable-organizations/charitable-contributions-written-acknowledgments)
before issuing live receipts. Record charity and bank verification independently
of topic moderation. Direct-to-charity processing would need separate approval,
onboarding and reconciliation.

## Worker checkpoints

The worker resumes statement, settlement, refund and uncertain payment scans from
`payment_sweep_cursors`. Each scan has one row. When a pass starts, the worker
captures the highest post or charge ID. After each successful page it records
the last ID examined and that upper bound. The next pass begins at the start,
including new records and previously unsuccessful individual lookups.

A failed page or interrupted process can repeat work. A worker finishing late
cannot overwrite newer progress. No database lock spans a gateway request.
These checks do not initiate sales. Card collection remains a separate job per
charge. Restore the checkpoints with the rest of PostgreSQL.

**Staff → Overview → Payment scan activity** shows whether each scan has a
saved page to continue and how old that checkpoint is. A pending page means the
previous page filled and the worker must check for more records. It does not
measure unpaid pledges. The queue counts above it show submitted and overdue
unconfirmed payments, capped at 100+.

The worker reports a completed page to Valkey even when it finds nothing to do.
Three missed intervals make the scan overdue (45 seconds for settlements, three
minutes for recovery and refunds, 45 minutes for statements). No signal means
the worker has not reported, its 24-hour record expired or Valkey lost that record.
A recent scan confirms activity only. Check individual lookup failures and
statement discrepancies separately.

## Sandbox refund reconciliation

On startup and every minute the worker scans up to two settled Braintree sandbox sales
in charge ID order, wrapping around at the end of the list. Each pass reads up to eight
credits per sale. PostgreSQL stores the [scan position](#worker-checkpoints). This polling
rate is for sandbox volumes. Preview charges are excluded. The worker only uses
[Braintree transaction lookup](https://developer.paypal.com/braintree/docs/reference/request/transaction/find/node)
for reconciliation and never requests a refund.

The [transaction response](https://developer.paypal.com/braintree/docs/reference/response/transaction/node)
links a sale to its refund transactions through `refundIds`. The worker rechecks the
settled sale against the recorded provider reference, charge ID, USD currency and pledge
amount. Each credit must point back to the sale via `refundedTransactionId`, match its
own transaction ID and contain a positive USD amount with two decimal places. Only
settled credits count. A pending or failed credit never lowers the balance. Combined
settled credits cannot exceed the original sale. Concurrent scans and CLI imports use
the same charge lock and unique ledger reference. A credit whose ID is reserved for a
manual grant transfer leaves the sale on hold. Verify both references before attempting
a release. Approval checks the reservation again before committing any credits.

Connection failures are retried on the next visit. Missing transactions, mismatched
evidence, duplicate IDs, more than eight credits, unsupported statuses or conflicting
ledger entries put the charge in `payment_refund_reviews`. The worker skips these sales
and the CLI blocks further refund imports for them.

### Release a refund hold

1. In **Staff → Payments → Refund review**, compare the sale, credits and ledger.
   Enter only the private verification record ID. The API checks the original sale and
   requires an explicit list of up to eight refunds, all settled. Missing or conflicting
   records keep the charge on hold. Preview uses only synthetic sales with no refunds.
2. A different administrator checks the verified total, including credits already in the
   ledger, against the processor report and approves. The API repeats the lookups and
   checks the same sale, refund identities and amounts. If evidence changed, cancel the
   proposal and repeat the review. Cancellation requires no processor access.
3. Approval records missing settled credits and releases only the refund hold in one
   transaction. A conflict rolls back both changes. Dispute holds still block grants.
   The private audit keeps the reason, reference, amount, evidence digest and decisions.

This process cannot issue a refund or replace a ledger entry. An older manual reference
that differs from the processor ID requires separate investigation and an audited
correction. Never enter a second allocation to force the totals to agree.

## Card reminders and private updates

New sandbox cards with valid expiry metadata prompt replacement from the first UTC day of the preceding month.
Check Account and Notifications. Each open pledge keeps its own card until the donor confirms a change.
Closure clears reminders. Staff see separate counts of ready and in-progress or delayed removals, each capped at 100+.

The inbox pages through private pledge activity independently of email and social notifications.
Submitted and uncertain orders show current status. Settlements, refunds and grant payments use posted ledger entries.

## Payment receipts and declines

A new settlement or decline writes one row to `payment_notification_deliveries` in the same
statement that records the outcome. Submitted and uncertain charges have no receipt.
Historical outcomes recorded before migration 0170 do not trigger mail. A replay cannot
create a second notice for the same charge.

Every five seconds the worker claims up to four eligible Braintree sandbox notices. It
uses the account’s verified address and current English or Spanish preference, then
sends through SES. The message includes the per-charity amount, date recorded in UTC
and internal charge reference. This is a simulated payment and carries no tax receipt.
The sandbox can send actual email. Use approved test recipients. Preview workers
never send these messages, and preview payment methods are always excluded. Missing
`EMAIL_FROM` or a missing verified address leaves a notice pending.

## Resolve an unconfirmed notice

In **Staff → Payments → Review queue**, investigate a claim older than 15 minutes
against SES records. Acceptance means SES accepted the request. It does not prove
inbox delivery. For an unknown outcome leave the claim in place. Never replay a charge
to recover a message.

- For confirmed acceptance, record the outcome and the private verification record ID.
  The delivery timestamp reflects when the administrator recorded the confirmation.
- Only after confirming nonacceptance, authorize one retry. The worker handles delivery
  on its next pass. No second manual retry is allowed. Attempt five exhausts the budget.
  An administrator may still confirm acceptance at that point.
- Explicit throttling before a manual retry uses automatic backoff at 1, 2, 4 and 8
  minutes. An interrupted attempt or ambiguous response stays claimed for review.
  Refresh the queue if another worker or administrator has already acted.

See [statement comparison, grants and adjustment imports](RECONCILIATION.md) for ledger checks.

## Upgrade reconciliation and staff authorization

Drain older API and worker tasks before migrating through 0480, 0481 and 0490.
Stop scheduled imports and replace the operator binaries before resuming.
Older workers compare only the first 10,001 ledger movements. Older importers
can overwrite a comparison target without preserving the independent cutoff
or checking the original financial authorization. Keep every running task and
rollback image on a release that understands all three migrations. Check the
[role transition instructions](../VERIFICATION.md#role-changes-and-outstanding-decisions)
and renew the [independent statement](RECONCILIATION.md#monitor-a-verified-combined-statement)
using the verified source cutoff. Existing statements retain their original
registration times until renewed.
