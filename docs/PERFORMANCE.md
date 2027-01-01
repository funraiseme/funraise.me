# Payment operations profile

## Settled payments

The administrator list returns 30 charges and reads one more to decide whether to
offer another page. At revision `451ba67`, PostgreSQL scanned 20,000 pledges and
20,000 methods, joined all matching charges and aggregated 40,000 ledger entries
to serve the first page of this fixture.

The [payment query](../backend/services/admin/payments.mts) now walks the charge
index backwards. A lateral lookup requires a matching pledge and method as before.
The pledge key includes the donor, petition and charity. The method key includes
the donor and card. Both are unique. The grant balance subquery uses the charge
ID to read only that donation's entries. An absent balance still displays zero.
The new plan read 31 charges and two ledger entries per charge. First-page shared
buffer hits fell from 61,449 to 442, excluding planning.

Local measurements used PostgreSQL 18.7 on macOS arm64 with other builds running.
Values are median execution milliseconds with the observed range in parentheses.
The final column measures the difference within each pair. Results describe this
fixture only and exclude network, authentication and rendering.

| Settled page | Previous                 | Revised             | Saved per pair           |
| ------------ | ------------------------ | ------------------- | ------------------------ |
| First        | 134.151 (54.209–484.888) | 0.712 (0.311–5.098) | 132.872 (53.627–484.577) |
| After 15,001 | 42.748 (32.645–48.782)   | 0.406 (0.309–1.142) | 41.606 (32.336–48.403)   |

To repeat, migrate an empty disposable database and seed one completed petition
with one verified charity, one collection request and 20,000 distinct donors.
Give each donor one preview method, one 500-cent pledge, one settled charge, one
500-cent settlement and a 15-cent fee. Run `ANALYZE`. Compare the two
`paymentOperations` statements with the settled filter and a limit of 31 using
`EXPLAIN (ANALYZE, BUFFERS, TIMING OFF)`. Use a null cursor, then the 15,001st
charge ID in descending order. Discard one warm-up pair, then run seven pairs
per cursor, reversing execution order each pair. Check the returned IDs and
amounts independently of timing.

## Two workers sharing a provider

Use the [preview test setup](../VERIFICATION.md) with a dedicated Valkey instance.

```sh
bun test --timeout 30000 ./dev/collection-scale.test.mts
```

The first test sends 40 jobs for two petitions through GlideMQ and loses the
publisher acknowledgment. Two workers share the provider lane. The test counts
overlapping collection calls across workers, checks the limit of four, and
requires exactly 40 calls and 40 sales. Five local runs on Bun 1.5.0 took a
median of 7.060 seconds (5.683–7.097) for the complete case, including setup and
receipt checks. This is a preview workload. The gateway returns synthetic outcomes.

The second test reconciles 512 uncertain charges directly and checks the first
two pages of settled IDs and the amounts available to grant for each beneficiary.
The suite checks correctness without imposing a machine-specific speed threshold.

## Monthly accounting

At revision `953ef8e`, monthly totals scanned each 5,000-row page three times to
count the rows, sum the amounts and sort the page backwards for the next key.
The revised query numbers rows in index order and collects the key of row 5,000
while summing the page. Short pages have no continuation key. For ledger movements
only the group containing that row carries a key. The report still uses a single
repeatable-read snapshot, and total work still grows with the month's activity.

On the [100,000-pledge campaign](../VERIFICATION.md#additional-checks), 31 alternating
pairs returned identical reports. The median time for `monthlyAccounting` fell
from 161.7 ms (129.8–801.8) to 90.2 ms (65.5–315.7). The revised query was
faster in 29 pairs. Median time saved within a pair was 71.8 ms, with a full
range of −137.0 to 567.0 ms. The 10th and 22nd ordered savings were 56.3 and
93.2 ms, a 97% sign-test interval for the median assuming independent pairs.
Host load varied. These local service timings exclude HTTP and rendering.
The separate charity balance query showed no consistent gain from a similar
rewrite and remains unchanged.

To reproduce on PostgreSQL 18.7 with Bun 1.5.0 (local macOS arm64), run
`bun run test:campaign` in an empty disposable database and keep the fixture
for both versions. Compile a driver importing both versions of `monthly.mts`
against the same database module with `bun build --compile --aot`. Time each
awaited call with `performance.now()` for the campaign's UTC month. Reverse the
order each pair, discard two warm-up pairs and compare every field outside the
timed calls. The two charities together must have 15,000,000 settled cents.

With `EXPLAIN (ANALYZE, BUFFERS, TIMING OFF)` after the 90,000th source key,
`monthlyActivePledges` and `monthlyMovements` each read 5,000 rows through
`idx_card_pledges__followed_feed` and `idx_payment_entries__recorded_at_id`
respectively. Both used the continuation tuple as an index condition.
