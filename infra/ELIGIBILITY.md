# Review an IRS listing

In **Staff → Charities**, open a pending or approved application. The IRS Publication 78
comparison shows the business name and deductibility codes associated with the exact
nine-digit EIN. Compare the name against the supporting documents. Resolve discrepancies
using [IRS Tax Exempt Organization Search](https://www.irs.gov/charities-non-profits/search-for-tax-exempt-organizations)
and current determination letters. Use the [IRS Publication 78 data dictionary](https://www.irs.gov/pub/irs-tege/pub-78-data-dictionary.pdf)
to interpret the codes.

An absent EIN needs review. The IRS explains that some churches, governmental units
and subordinates under group exemptions can be absent from Publication 78. A listing
alone cannot confirm an applicant's identity, bank account or suitability for a grant.
The comparison never changes an approval, renews verification or releases a payment.
Only administrators see the comparison. Public topic details and the 90-day renewal
schedule remain unchanged.

## Source and timing

The worker checks at startup and every six hours outside preview. It selects up to
5,000 active submissions that have never been checked or were last checked at least
seven days ago. When any are due it retrieves the Publication 78 ZIP linked from the
[IRS bulk downloads page](https://www.irs.gov/charities-non-profits/tax-exempt-organization-search-bulk-data-downloads).
The request sends no application details. Permit HTTPS egress to `apps.irs.gov`.
The worker compares locally, keeps only the latest result for each submission and
discards the downloaded archive. No external request runs in preview.

The review panel records the IRS server's Last-Modified timestamp, the comparison
time and a SHA-256 fingerprint of the exact ZIP file. The timestamp describes the
file, not the effective date of any determination. To reproduce a result, compare
the fingerprint against the same archive version before inspecting the EIN.

## Stale or unavailable results

- The panel flags results older than eight days or based on a file older than
  45 days. These are operational freshness limits. Check the IRS directly when
  the panel shows pending or stale evidence.
- If the worker logs `IRS registry unavailable`, check egress and the IRS download.
  It rejects redirects, partial responses, missing or invalid source dates, files
  dated in the future, stale archives and downloads exceeding 60 seconds or 64 MiB.
  The ZIP must contain only `data-download-pub78.txt`, up to 192 MiB, with at
  least a million six-field records sorted by unique EIN. Confirm any format
  change against the [IRS dataset guide](https://www.irs.gov/pub/irs-pdf/p5891.pdf)
  and update the parser and fixtures together.
- A failed download or parse leaves prior evidence untouched. A delayed worker
  cannot overwrite newer evidence or replace a file with a different fingerprint
  for the same modification time. Inspect the archive dates and source if evidence
  stays stale after a successful sweep. The next scheduled run retries due records.
