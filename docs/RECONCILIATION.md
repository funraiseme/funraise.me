# Reconcile donations and grants

## Global and charity reports

The global index reads its totals and displayed petitions from the same PostgreSQL
snapshot. Charity reports apply the active filter to the list and keep all-time totals.
Each round trip sums up to 5,000 pledges and 5,000 ledger rows. The two cursors
advance independently until both sources are exhausted. Only the 30 displayed
petitions retain individual totals. Pages use stable keys so a donation with many deductions
can span multiple pages. Full totals still require processing the entire matching
history. The public pages do not use cached or estimated balances.

## Public petition results

Open a creator's profile and choose **Public results** on a petition. The page and JSON
download use one read-only PostgreSQL snapshot. Each query reads at most 5,000 pledges,
withdrawals or ledger entries at a time. Total work grows with the petition's history.
A supporter pledging to two charities counts once overall and once for each charity.
Charity shares use current pledged dollars. Settlement rates use current pledge counts.
A refund changes the balance and leaves the original settlement visible. A pledge edit
counts the previous amount as withdrawn and the new amount as current.

The statement section reports the last recorded comparison with the registered statement,
its cutoff and when the result changed. A match can predate later ledger movements.
A missing, pending or old statement is labeled separately. The public response omits
donor and operator identities, charge references and statement digests.

Choose **View reconciliation history** to follow registrations and comparison changes,
newest first. The public endpoint `GET /api/v1/accounting/:id/history` returns up to
30 events. Use `nextCursor` as the `cursor` query parameter while `hasNextPage` is true.
Each event includes its ID, source cutoff, recorded time and comparison result. A null
`mismatch` means the statement was registered. A later match records agreement at
that comparison and preserves the earlier discrepancy.

## Compare a statement

Use **Staff → Payments → Compare statement** as an administrator. Select one petition
by ID. Supply its complete normalized USD statement as a JSON array. Include subsequent
grant allocations and adjustments when comparing against a combined ledger. Do not paste
a raw provider report or any donor, card or bank details. Use positive integer cents
and the beneficiary UUID for each movement.

```json
[
  {
    "eventReference": "settlement:sale-123",
    "kind": "settlement",
    "charityId": "019d1100-0000-7000-8000-000000000002",
    "usdCents": 2500
  }
]
```

For settlements prepend `settlement:` to the processor sale ID. For `refund`, `fee`,
`dispute` and `payout` prepend `adjustment:` to the original stable allocation reference.
Use the processor credit ID for a refund. Paste or upload up to 10,000 unique
movements (3 MiB request limit). Each comparison covers the full petition ledger.
Never split the statement. Review differences in pages of 250. Each page resubmits
the same statement. Restart if a movement is recorded while you review.

The report flags missing rows on either side and mismatched amounts, movement types
and beneficiaries. Comparison runs on demand without writing to the ledger.
For each difference with a ledger entry, the administrator sees the charge ID.
For an imported adjustment, match the original file SHA-256 against the digest
on the import receipt. Replays keep the first file's digest. A statement-only
row has no ledger charge to look up. Investigate the external reference first.
On the first page of a comparison with differences the API logs a fixed signal
without statement details. In a deployed environment the CloudWatch alarm notifies
the configured SNS topic when it enters alarm.

## Scheduled sandbox check

Every 15 minutes the worker compares settled Braintree sandbox sales and linked
credits against the ledger. It checks a rolling 24-hour window ending 15 minutes
ago to allow time for posting. The first sandbox run saves the start of that
window in PostgreSQL before it contacts Braintree. After downtime, each run also
checks up to 24 hours of the oldest uncovered interval, ending no later than
the start of the rolling window. Both searches share the 30-second timeout.
PostgreSQL compares up to 500 entries at a time.

The worker resumes from `processor_report_checkpoints.next_start_at`. An incomplete
search leaves its interval open even if a later window succeeds. Overlapping
workers may repeat a comparison, but a stale result cannot rewind progress.
A fully compared window advances coverage even when a mismatch is reported.
Coverage measures which settlements were checked, not whether they agreed.
Investigate discrepancy alerts separately. Use verified statements for history
before the first saved boundary or when changing merchant accounts.

Open **Staff → Reconciliation** as an administrator to see the latest attempt,
the most recent complete scan and the start of the next unchecked interval.
Backlog minutes count only the gap before the rolling window. A zero backlog
can coexist with a failed current scan. Check both the timestamp and outcome.
No scan data is expected when the sandbox processor is disabled.

The worker saves unmatched rows in batches of at most 500, including complete
pages seen before an interruption. Replaying the same reference and amount
updates the open case. A changed amount opens a separate case. Compare the
reference and expected amount against the provider statement and internal
ledger before recording an outcome. Keep credentials and donor details out
of the private note. Closing a case records the administrator and case ID in
the audit log. It neither changes the ledger nor suppresses future findings.
A recurring mismatch creates a new case and preserves the previous resolution.

When a search reaches [Braintree's 50,000 transaction limit](https://developer.paypal.com/braintree/docs/reference/general/searching/search-results/node/),
the worker splits its time window and checks both halves using
[minute boundaries](https://developer.paypal.com/braintree/docs/reference/general/searching/search-fields/node/).
Each completed window must return every transaction ID listed by the processor
exactly once. A different sale with the same amount cannot replace a missing result.
A ledger mismatch triggers a discrepancy alert. A saturated minute, duplicate references
within a search, unsupported or incomplete results, or a 30-second timeout across
the check trigger an unavailable report alert. Neither alert changes balances or
retries a charge. Review the complete statement above for missing processor rows, older
activity, fees, disputes and grant payouts.
Investigate each discrepancy with the provider before recording a verified adjustment.
Use the [refund review process](PAYMENTS.md#release-a-refund-hold) for a quarantined sale.

Public accounting pages also offer a JSON download of beneficiary totals. Cent values
are decimal strings. This summary omits transaction references and cannot serve as
the source statement for reconciliation.

To verify a petition download, add the charity rows’ pledged amounts and compare
them with the petition pledge total. For each charity subtract fees, refunds,
disputes and payouts from settlements. Sum those balances and compare with
`checks.ledgerBalanceCents`. Compare payouts with linked grants and require
`checks.grantMismatches` to be zero. Opposing errors can leave the same total.
The public report exposes the mismatch count. Individual payment references
and grant evidence remain private. The independent statement result is separate
from these internal consistency checks.

## Review grant allocations

**Staff → Grants** groups proposed, approved, pending transfer and paid amounts by
charity. Open outstanding requests to review them. Check unmatched transfers
against historical reports before acting. Monthly public exports show 30 charity
balances per page. Follow `nextCursor` until null. Each monthly report uses a
single read-only snapshot. It reads active pledges, withdrawn pledges and ledger
movements in batches of up to 5,000 rows, breaking timestamp ties by primary key.
Opening balances include prior months, so the cost grows with the history scanned.

Provision two distinct administrator accounts. In local preview use `admin@example.test`
and `reviewer@example.test`. Keep the CLI and API on the same release. Retire any
older copies of the import tool before processing grants.

Grant approvals and refund and dispute releases require two distinct active
administrators at decision time. If the requester loses access, an active
administrator can cancel the pending request and arrange a fresh review.
Cancellation is disabled once an operator reserves a transfer. A blocked
approval leaves the ledger and any holds unchanged.

1. In **Staff → Payments → Settled**, confirm the charity and its bank destination
   independently. Enter only the private verification record ID and the allocation
   amount. One charge can have one unpaid, uncancelled request. Split larger grants
   across settled charges and review each allocation separately.
2. A different administrator checks the record, beneficiary, amount and available
   funds before approving. Requests and approvals leave public balances unchanged.
   A revocation, new verification, unresolved refund or insufficient balance blocks
   payment recording. Only cancel stale requests after checking that no transfer started.
3. Before sending funds manually, confirm eligibility and choose **Reserve transfer**
   with a unique external reference. Use the same reference for the actual transfer.
   Only the operator who successfully reserved it should send it, exactly once.
   Neither the console nor the import tool sends funds. Pending transfers cannot be
   cancelled or restarted, even after a hold or role change. If a reservation or
   transfer outcome is uncertain, stop and reconcile with the bank before acting.
   For transfers initiated before this release, reconcile the bank record and
   reserve the existing reference before import. Never send them again.
4. Match the completed transfer evidence against the approved allocation. Include
   `grantId` from the console for each new `payout` and supply the exact charge and
   approved amount. Use the reserved reference as `eventReference` on every attempt.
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

### Release a confirmed unpaid transfer

If the bank confirms **no money moved**, one administrator may open the reserved
grant under **Payments** and choose **Release an unpaid transfer**. Match the
bank's reference to the reservation. Enter the reason, attach the bank's
confirmation as a readable PDF of up to 1 MiB with sensitive information
redacted, and confirm the outcome. The administrator verifies what the document
says. The app checks the file format and the current reservation.

Leave pending or unclear outcomes reserved. A completed payout cannot be
released. If a submission fails or the connection drops, check the audit log
and the bank's records before taking further action.

Release closes the original request without recording a payout. Its reference
cannot be reused. A new grant requires the usual proposal and independent
approval. In the private **Audit log**, locate the release by grant ID to see
the operator and time, view the reason and download the original attachment.
These records are append-only. The public ledger never includes the attachment.

## Import verified sandbox adjustments

Use this CLI from a trusted operator checkout connected to the sandbox database. It records
completed external movements only. It cannot create settlements, issue refunds, move funds,
or instruct the processor to pay a charity. Database access is the trust boundary. The CLI
checks that the supplied administrator ID is active but does not authenticate the person at
the keyboard. Restrict this command and database credentials to authorized operators.

Compare the gateway report to the original charge and beneficiary before importing. Keep the
source file in restricted storage outside the repository. Supply a UTF-8 JSON array of one
to 10,000 adjustments, at most 4 MiB. The example uses a placeholder internal charge UUID.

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

## Validate an adjustment file

Add `--dry-run` to the verified import command to check the same authorization,
grant allocations, refund evidence and balances, then roll back. The report includes
the file digest, duplicate count and proposed insert count. Disputed sandbox sales
fail the preview without recording a hold. Review them independently before proceeding.
Validation reports list the first 25 invalid or duplicate rows by one-based position.
Row zero means the batch size is invalid. No row content is printed.
A preview reserves no funds. Import the same verified bytes without the flag to run
all checks again and commit atomically. Keep sandbox refunds to two sales per file.

## Monitor a verified combined statement

Use the same restricted operator environment as the import command. Enroll each
petition separately. Reconcile the payout records from the grant administrator
and the fee, dispute, sale and refund records from the processor independently.
Normalize the complete cumulative report using the [statement format](#compare-a-statement).
For a malformed movement the CLI prints the row number and a reason code.
It reports up to 25 rows, starting at one, without echoing input. Row zero
indicates a batch shape or size problem. Correct the source and verify it
again before resubmission. Invalid files leave the prior attestation intact.
Keep the original outside the repository. Do not derive the reference from the
Funraise ledger itself.

```sh
bun backend/entrypoints/import-payments/index.mts --admin-id "${ADMIN_ID:?}" --file "${INPUT_FILE:?}" --verified --statement-for "${PETITION_ID:?}" --source-at "${SOURCE_AT:?}"
```

Set `SOURCE_AT` to the independently verified report cutoff in UTC, including
milliseconds, for example `2026-12-01T18:00:00.000Z`. For combined sources use the
latest instant covered by all reports. Future cutoffs, backwards updates and a
different statement at an already registered cutoff are rejected. Obtain a corrected
report with a later cutoff to replace an incorrect one. An identical replay records
a registration and preserves the original cutoff.

For files over 10,000 movements or 3 MiB, use the same command with
`--ordered-count "${MOVEMENT_COUNT:?}"`. Supply a separate total from the source.
Use UTF-8 newline-delimited JSON with one movement per line, sorted strictly by
`eventReference` in ascending ASCII order. Use compact rows up to 1,024 characters.
A missing row, extra row, duplicate or out-of-order key fails validation before
registration. A substitution with the same count produces a different digest and
is detected during ledger comparison. Only the JSON array form accepts zero rows.
Do not split a large cumulative statement into separate attestations.

Both forms print the SHA-256 digest and movement count. The CLI never imports
movements in statement mode. Retain source files separately under access controls.
Use this private query to inspect registrations and changes in comparison results.
A null result means registration, true means discrepancy and false means agreement.
The audit trail preserves the previous report digest and the attesting administrator
after correction. It contains no individual movement details.

```sql
SELECT id, occurred_at, verified_at, operator_key, statement_sha256, has_mismatch
FROM statement_events
WHERE record_key = :'petition_id'
ORDER BY id DESC LIMIT 100;
```

Monitoring starts at the first settled payment or first registration, whichever
comes first. The administrator overview distinguishes missing, expired and
mismatched evidence. A missing statement has no verification date. Register
the independently verified report to clear that alert.

The worker compares a page of 32 monitored petitions on startup and every 15
minutes. It checks each event reference, amount, movement type and beneficiary.
For JSON arrays, source order does not matter. The worker reads ledger rows in
pages of 5,000 from a single repeatable-read snapshot. A ledger change can trigger a discrepancy
until the next independent report arrives. An attestation older than 24 hours
triggers a separate unavailable signal. Age uses the independent source cutoff.
Pre-migration statements retain the original registration time as an estimate.

Schedule the trusted reporting process to refresh statements daily and after new
movements. Petitions without an initial attestation have no combined statement
coverage. The separate sandbox processor sweep continues independently. For an
alert, check each monitored petition against its source file on the comparison
screen for small reports. For larger reports compare the original against the
private payment entries by reference. Investigate differences before importing adjustments or renewing the target.
Neither sweep moves funds.

## Remove vaulted sandbox cards

Account closure removes usable local payment credentials and queues the sandbox
methods for [Braintree payment method deletion](https://developer.paypal.com/braintree/docs/reference/request/payment-method/delete/node/).
A card that finishes vaulting after closure enters the same queue. The private
PostgreSQL outbox holds only the method reference, independent ID and retry time.
Restrict database and backup access. Never select the method reference in operational
reports or copy it into tickets.

The worker claims up to eight requests each minute. Confirmed deletion or a
gateway response indicating the method is absent removes the pending row. Other
outcomes trigger an alert and become eligible again after 15 minutes. Verify that
the configured merchant still owns the sandbox before replaying after a restore.
Inspect the pending count with `SELECT count(*) FROM vault_removals`. Never remove
unconfirmed requests to clear an alarm. This process removes cards, not customer
records or transaction history. Older closures that already discarded their
references require manual processor review.
