# Fargate sandbox

This OpenTofu root defines an AWS sandbox for the [web application](../README.md).
It disables synthetic preview payments and uses the Braintree sandbox. SES sends actual
email to permitted recipients. Keep the sender and test audience separate from production.

## Validate without AWS

From the repository root, use a local provider installation and mock plans. These commands
need no AWS credentials. Initialization downloads the locked provider if necessary.

```sh
tofu -chdir=infra fmt -recursive -check
tofu -chdir=infra init -backend=false -input=false
tofu -chdir=infra validate
tofu -chdir=infra test
```

## Operator prerequisites

Use a separate, encrypted, locked state backend for each environment before a real deployment.
This root has no credentials or shared state configuration. The [input declarations](variables.tf)
describe the environment contract. Supply the following resources from the same account and region.

- Private subnets in multiple availability zones, with task security groups and existing ALB
  IP target groups for the web and API services. Limit inbound traffic to the load balancer.
  Check the API at `/health` on port 3200 and web at `/` on port 3100. Workers and migrations
  require no ingress. Provide private connectivity or restricted outbound access for image
  pulls, AWS APIs, database connections, and the sandbox gateway.
- PostgreSQL 18 and Valkey with TLS. Use separate application and migration database roles.
  Keep database and Valkey credentials in existing SSM SecureString parameters under the
  AWS-managed SSM key. Supply parameter paths only. Point both database URLs to the same
  database, and use a dedicated Valkey deployment for this environment.
- Sandbox merchant ID and key pair in SSM, a verified SES sender, and an SNS alerts topic
  that accepts CloudWatch notifications. Each task has a separate execution role. The
  API and payment worker have separate application roles that permit SES delivery from
  the configured sender. Only the API has access to the private `post-images/` object prefix.
- HTTPS web and API origins. Route the public site and API through the intended edge and
  restrict direct origin access. The Next.js rewrite reads `API_ORIGIN` during the build,
  so use the same value for the image and the runtime. Rebuild when that origin changes.

## Build and release

Build the four [Dockerfile](../Dockerfile) targets for Linux ARM64. The following creates local
images and uses the API origin supplied by the operator.

```sh
docker build --platform linux/arm64 --target api -t funraise-api .
docker build --platform linux/arm64 --target worker -t funraise-worker .
docker build --platform linux/arm64 --target migrate -t funraise-migrate .
docker build --platform linux/arm64 --target web --build-arg API_ORIGIN="${API_ORIGIN:?}" -t funraise-web .
```

1. Publish the images to the environment’s existing ECR repositories through the release
   process. Set `images` to immutable digests from the same revision.
2. On first installation, leave `enable_services` false. Review and apply the bootstrap
   plan separately so IAM grants propagate before ECS uses them. The private image bucket
   is protected from destruction.
3. Use the `migration_task` output to run one standalone ECS task. Inspect its exit code
   and CloudWatch logs before starting services. On a migration error, stop the rollout.
   Verify the cause and database state before retrying.
4. After migration succeeds, review the plan with `enable_services` true. Keep it true
   on later deployments. Setting it false removes the services and their availability
   alarms. For upgrades, update only the compatible migration image first, run the task,
   then promote the web, API and worker digests.
5. Verify target health and all three ECS services. The deployment circuit breaker can
   restore the previous running revision. For a manual rollback, verify schema compatibility
   and restore known-good image digests using current roles and configuration.

## Payment recovery

A committed claim prevents two workers from charging the same pledge. The worker looks up
submitted sandbox transactions by reference and checks the order ID, amount and currency.
It retries failed lookups. A charge in `uncertain` requires operator reconciliation against
the provider order ID. Do not requeue it as a fresh sale. Distinguish a provider submission
from a settled credit when comparing [public totals](../backend/services/payments/accounting.mts)
with gateway reports. Adjustments are recorded through trusted internal ledger functions.
Fees, disputes and payouts still require verified imports.

### Sandbox refund reconciliation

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

### Payment receipts and declines

A new settlement or decline writes one row to `payment_notification_outbox` in the same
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
FROM payment_notification_outbox
WHERE sent_at IS NULL AND claimed_at < now() - interval '15 minutes'
ORDER BY claimed_at LIMIT 100;
```

`sent_at` means SES accepted the send request. Explicit throttling schedules up to
four retries after 1, 2, 4 and 8 minutes. A lost response, interrupted process, other
failure or exhausted retry budget leaves the claim in place. Investigate SES delivery
records before considering a manual resend. Never replay a charge to recover a message.

### Import verified sandbox adjustments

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
