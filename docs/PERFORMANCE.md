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
