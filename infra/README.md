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
  that accepts CloudWatch notifications. Each task has a separate execution role. Only
  the API receives an application role for sending email and accessing the private
  `post-images/` object prefix.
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
This sandbox has no automatic refund, dispute or payout feed.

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
