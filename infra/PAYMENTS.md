# Payment recovery

A committed claim prevents two workers from charging the same pledge. The worker looks up
submitted sandbox transactions by reference and checks the order ID, amount and currency.
It retries failed lookups. Never requeue an uncertain or declined payment as a fresh sale. Distinguish a provider submission
from a settled credit when comparing [public totals](../backend/services/payments/accounting.mts)
with gateway reports. Adjustments are recorded through trusted internal ledger functions.
Fees, disputes and payouts still require verified imports.

## Investigate a payment alert

Open **Staff → Payments → Review queue** with an administrator account. The queue includes
uncertain attempts older than 15 minutes, submissions claimed over three days ago, unconfirmed
email deliveries claimed over 15 minutes ago, refund reviews and dispute holds. A charge with
several signals appears once. Use the separate **Disputes** filter to see held donations.

- Each minute the sandbox worker searches up to four uncertain orders claimed at least five
  minutes ago. It checks the exact order ID and accepts only a complete search with one
  matching USD sale, expected amount, recognized status and any previously recorded reference.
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

The [staging alarms](payment-recovery.tf) notify the configured SNS topic when reviews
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

## Sandbox refund reconciliation

On startup and every minute the worker scans up to two settled Braintree sandbox sales
in charge ID order, wrapping around at the end of the list. Each pass reads up to eight
credits per sale. The cursor is local to the worker and resets on restart. This polling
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
the same charge lock and unique ledger reference.

Connection failures are retried on the next visit. Missing transactions, mismatched
evidence, duplicate IDs, more than eight credits, unsupported statuses or conflicting
ledger entries put the charge in `payment_refund_reviews`. The worker skips these sales
and the CLI blocks further refund imports for them. Inspect the sale, credits and
ledger together. In particular, an older manual reference may differ from the actual
refund ID. Resolve that discrepancy through an audited correction before releasing
the hold. No automatic correction or review release is provided.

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

Inspect unsent claims older than the expected delivery interval in the restricted database.

```sql
SELECT charge_id, attempts, claimed_at
FROM payment_notification_deliveries
WHERE sent_at IS NULL AND claimed_at < now() - interval '15 minutes'
ORDER BY claimed_at LIMIT 100;
```

`sent_at` means SES accepted the send request. Explicit throttling schedules up to
four retries after 1, 2, 4 and 8 minutes. A lost response, interrupted process, other
failure or exhausted retry budget leaves the claim in place. Investigate SES delivery
records before considering a manual resend. Never replay a charge to recover a message.

## Review grant allocations

Provision two distinct administrator accounts. In local preview use `admin@example.test`
and `reviewer@example.test`. Keep the CLI and API on the same release. Retire any
older copies of the import tool before processing grants.

1. In **Staff → Payments → Settled**, confirm the charity and its bank destination
   independently. Enter only the private verification record ID and the allocation
   amount. One charge can have one unpaid, uncancelled request. Split larger grants
   across settled charges and review each allocation separately.
2. A different administrator checks the record, beneficiary, amount and available
   funds before approving. Requests and approvals leave public balances unchanged.
   A revocation, new verification, unresolved refund or insufficient balance blocks
   payment recording. Cancel stale requests and start again after review.
3. Confirm approval and current eligibility immediately before any external transfer.
   Coordinate with the operator so a sent or pending transfer is never cancelled or
   repeated. Neither the console nor the import tool initiates a transfer. If funds
   moved but the import fails, investigate the discrepancy before taking further action.
4. Match the completed transfer evidence against the approved allocation. Include
   `grantId` from the console for each new `payout` and supply the exact charge and
   approved amount. Keep the original transfer reference stable across retries.
   A replay of a historical payout predating approvals retains its original format.
   Other adjustment kinds must omit `grantId`.

The following example records a verified $2.50 allocation using placeholder IDs.

```json
[
  {
    "chargeId": "019d0300-0000-7000-8000-000000000123",
    "grantId": "019d0300-0000-7000-8000-000000000124",
    "kind": "payout",
    "usdCents": 250,
    "eventReference": "transfer-432-allocation-1"
  }
]
```

## Import verified sandbox adjustments

Use this CLI from a trusted operator checkout connected to the sandbox database. It records
completed external movements only. It cannot create settlements, issue refunds, move funds,
or instruct the processor to pay a charity. Database access is the trust boundary. The CLI
checks that the supplied administrator ID is active but does not authenticate the person at
the keyboard. Restrict this command and database credentials to authorized operators.

Compare the gateway report to the original charge and beneficiary before importing. Keep the
source file in restricted storage outside the repository. Supply a UTF-8 JSON array of one
to 250 adjustments, at most 1 MiB. The example uses a placeholder internal charge UUID.

```json
[
  {
    "chargeId": "019d0300-0000-7000-8000-000000000123",
    "kind": "fee",
    "usdCents": 15,
    "eventReference": "sandbox-fee-0001"
  }
]
```

Use `fee`, `refund`, `dispute` or `payout` and a positive whole number of USD cents. For each
external adjustment allocation, supply a stable unique reference of up to 128 characters.
Start with a letter or digit and use only ASCII letters, digits, periods, underscores,
colons and hyphens. Split a multi-charge payout into allocations with distinct references.
For a Braintree sandbox refund, use the exact Braintree refund transaction ID as
`eventReference`. Supply one row per credit, with its full amount. Both worker and CLI
store `adjustment:<refund transaction ID>`. Braintree sandbox credentials are required
for these refund imports. The CLI checks the provider evidence and accepts at most two
sandbox sales with refunds per file. An already reconciled credit counts as a duplicate.
Exclude donor details, credentials and card data. The importer rejects extra fields.

After independently verifying the report, run from the repository root with `DATABASE_URL`
already set in the trusted environment.

```sh
bun backend/entrypoints/import-payments/index.mts --admin-id "${ADMIN_ID:?}" --file "${INPUT_FILE:?}" --verified
```

Success prints a SHA-256 digest and inserted and duplicate counts. Replaying an identical event
preserves its original audit row. A conflicting reference, a duplicate within one file, an
unsettled charge or a payout exceeding the remaining balance rejects the entire batch.
The `payment_imports` table links each new ledger entry to the administrator, source digest
and import timestamp. A refund or dispute after payout can leave a negative balance that
requires operator review. Investigate errors against the ledger before resubmitting.
