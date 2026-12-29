# Reconcile donations and grants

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
On the first page of a comparison with differences the API logs a fixed signal
without statement details. In a deployed environment the CloudWatch alarm notifies
the configured SNS topic when it enters alarm.

## Scheduled sandbox check

Every 15 minutes the worker compares settled Braintree sandbox sales and linked
credits against the ledger. It checks a rolling 24-hour window ending 15 minutes
ago to allow time for posting. A mismatch triggers a discrepancy alert. Duplicate
references, unsupported entries, more than 1,000 results or a 30-second timeout
trigger an unavailable report alert. Neither alert changes balances or retries
a charge. Review the complete statement above for missing processor rows, older
activity, fees, disputes and grant payouts.
Investigate each discrepancy with the provider before recording a verified adjustment.
Use the [refund review process](PAYMENTS.md#release-a-refund-hold) for a quarantined sale.

Public accounting pages also offer a JSON download of beneficiary totals. Cent values
are decimal strings. This summary omits transaction references and cannot serve as
the source statement for reconciliation.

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
