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
tofu -chdir=infra/bootstrap init -backend=false -input=false -lockfile=readonly
tofu -chdir=infra/bootstrap validate
tofu -chdir=infra/bootstrap test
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

## Provision the staging release prerequisites

The [bootstrap root](bootstrap/main.tf) runs independently of the application
root. It provisions the versioned and private state bucket, four immutable ECR
repositories with scan on push, an SNS topic accepting only the staging account's
CloudWatch alarms and a GitHub OIDC [release role](bootstrap/role.tf). Keep bootstrap
state in an existing, separately protected operator backend. The bucket this root
creates holds application state and release records only.

1. In a dedicated account, configure the GitHub OIDC provider and review a
   customer-managed policy named `funraise-staging-*` for the application stack.
   Scope it to the staging resources, including SES configuration sets, log
   filters, dashboard, metrics, ECS and its task roles. Restrict PassRole to
   those roles and ECS tasks. Exclude permissions to edit the release role,
   change its trust, alter the bootstrap stack or delete state. The release
   role already has scoped image publishing and state access. It may delete
   only the native lock object.
2. Supply `account_id`, `region` and `deployment_policy_arn` to the bootstrap
   root. Review a saved plan under operator credentials before any apply.
   Import any existing resources before planning. Confirm versioning, access
   blocks and IAM propagation independently before the first release.
3. Use `tofu -chdir=infra/bootstrap output -raw staging_role` for `STAGING_ROLE`.
   Merge `tofu -chdir=infra/bootstrap output -json staging_config_fragment`
   into the operator-supplied `STAGING_CONFIG` below. Subscribe and confirm
   the on-call destination on the SNS topic. Test alarm delivery.
4. Verify the remaining network, TLS, database, Valkey, SSM, sender, edge
   and GitHub settings separately. Run the [launch preflight](LAUNCH.md).
   Retain image digests while their manifests are eligible for rollback.
   No lifecycle rule expires those images automatically.

## Operations and email feedback

When services are enabled, `tofu -chdir=infra output -raw operations_dashboard`
identifies the regional CloudWatch dashboard. Compare maximum waiting jobs
with worker outcomes and job failures. A queue burst alone does not page staff.
Five consecutive missing samples while a worker runs trigger an alert, including
when the queue stopped reporting zero. Task availability alarms cover absent
ECS telemetry. A failed job counts a worker event, not a confirmed card decline.
Inspect Staff → Payments before taking action. Other panels show settlement
reviews, statement mismatches, removal failures and SES event counts. A vault
or statement alert requires processor or source verification. Do not retry
an ambiguous delivery based solely on the chart.

Both mail senders require `SES_CONFIGURATION_SET`. The
[SES configuration set](mail.tf) requests [suppression for hard bounces and
complaints](https://docs.aws.amazon.com/ses/latest/dg/sending-email-suppression-list-config-level.html).
Its [CloudWatch destination](https://docs.aws.amazon.com/ses/latest/dg/event-publishing-add-event-destination-cloudwatch.html)
uses a fixed environment dimension. Keep the `Funraise` message tag unset so
the configured default applies. The dashboard and SNS alarms receive aggregate
metrics only. A bounce, complaint or rejection in the restricted sandbox requires
review. Verify suppression in the correct SES region and investigate consent
before considering any address change. SES accepting a send does not establish
delivery. Use the SES mailbox simulator during staging to verify event routing
and alarm delivery. Check suppression separately with controlled addresses.
Quiet periods produce no delivery metrics. On an existing installation, review
and provision the SES resources and sender role grants before the application
upgrade. The release guard rejects IAM and SES changes during promotion.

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

See [payment recovery](PAYMENTS.md) for refunds and receipts. Use the
[reconciliation guide](RECONCILIATION.md) for statement comparisons, grants and imports.

## Restore rehearsal

CI runs [the restore rehearsal](../ci/restore.sh) after Playwright using the PostgreSQL
18 service container. To repeat it locally, stop the preview services after the full
browser suite, put PostgreSQL 18 tools on your path and run the following against
the populated fixture database with a role that can create databases.

```sh
DATABASE_URL=postgres://localhost/voucha-tmp-preview bash ci/restore.sh
```

CI also runs weekly on Tuesdays at 08:17 UTC and on manual dispatch. This exercise
uses synthetic fixtures. It cannot establish whether an AWS backup is recoverable.
The script writes a custom archive in a private temporary directory, checks that
every block decodes and restores into a new disposable database in one transaction.
It compares counts and ordered row fingerprints for every public table, reports
elapsed seconds and replays migrations twice. It
checks the committed catalog and compares counts and ordered digests for seven populated
payment tables and the administrator decision log. It removes the temporary archive and drops only the database it created. Run `bash ci/restore.test.sh`
for offline safety checks.

Restore backups into an isolated database with no running workers or outbound email.
Use a disposable PostgreSQL 18 database for synthetic fixtures. Restore a custom-format
dump in a single transaction with ownership and ACL restoration disabled. Replay migrations
twice, then compare the catalog and ordered row contents with the source snapshot for charges,
entries, grants and decision records. Reconcile any provider events since the snapshot before
allowing workers to run. Do not replay ambiguous sales or email deliveries. Verify queue
isolation before starting a restored worker. A local restore checks the database only.
Exercise managed backups and task recovery separately in staging.

## Staging releases

Use the [manual staging workflow](../.github/workflows/staging.yml) on a green
`main` push. It serializes releases and checks the revision again after the build.
Configure the [staging environment](https://github.com/funraiseme/funraise.me/settings/environments)
first. Restrict deployments to the `main` branch and require operator approval.
Both jobs use the environment. Review the candidate hash before approving promotion.

- Set environment variable `STAGING_ROLE` to an AWS OIDC role restricted to audience
  `sts.amazonaws.com` and subject `repo:funraiseme/funraise.me:environment:staging`.
  Use a dedicated staging account. Grant access to publish to the four existing ECR
  repositories, manage this OpenTofu root, pass only the staging task roles to ECS,
  run and stop the migration task and describe tasks and services.
- Set `STAGING_CONFIG` to one JSON object containing the [root inputs](variables.tf)
  except `images` and `enable_services`. Use `environment` equal to `staging`. Include
  `repositories` mapping api, worker, migrate and web to distinct ECR repository names,
  `bucket` naming a dedicated versioned, private state bucket, `cloudflare` for the
  Cloudflare account ID and `web_upstream` for the HTTPS web origin behind the edge.
  Include only SSM paths. The workflow uses encrypted S3 state at
  `staging/terraform.tfstate` with native locking. Grant access to this key and its
  lock file. Keep the content-addressed manifests under `staging/releases/` and
  successful smoke markers under `staging/verified/` readable and writable by the
  workflow. Retain corresponding ECR digests for the rollback window.
- Set environment secret `STAGING_CF_TOKEN` to a Workers Scripts edit token for
  the staging account. Preconfigure the `funraise-edge-staging` script with its route
  on the public `web_origin`, disable workers.dev and restrict access to testers and
  the smoke runner. The workflow updates code and bindings only. The browser uses
  `web_origin`, the Worker forwards pages to `web_upstream` and forwards API requests
  to `api_origin`. These three HTTPS origins must differ. Allow anonymous GET requests
  from the runner to `/`, `/es`, `/api/v1/me`, `/api/v1/accounting` and
  `/api/v1/admin/audit`. The application must deny anonymous audit access with HTTP 401.

Choose an operation and type its name followed by a space and `staging`.

1. Run `bootstrap` on empty state. The first plan permits creation only and keeps
   services off. The migration must exit successfully before the service plan runs.
2. Use `deploy` for upgrades. Keep migrations compatible with currently running
   code. The first plan targets only the migration task definition and its dependencies. The second
   can promote application task definitions and create or update services and
   alarms, the operations dashboard and the named worker and payment log filters. Review unrelated infrastructure drift separately. A failed migration
   stops promotion. Inspect its task ARN and CloudWatch log stream before retrying.
3. Check the summary for a verified manifest hash. ECS must report all three
   revisions at steady state with the expected digests and preview disabled. Acceptance
   checks each response for the Worker release ID, checks English and Spanish pages,
   and verifies anonymous session, USD accounting and admin denial with API caching disabled.
4. If promotion or smoke testing fails, inspect the live revisions before retrying.
   A partial rollout can leave the edge and services on different releases.
   For a compatible rollback, select `rollback` and enter a previously verified
   manifest hash. This restores application digests and Worker code under current
   configuration and preserves the migration image and schema. A changed API origin
   or repository mapping requires a new build. Never replay an incompatible release.

Run `bash ci/staging.test.sh` for offline release simulations. Run `bun run check` to
verify the workflow order and Bun version alongside the other repository checks.

## Read-only release checks

Export `CONFIG` with the staging environment's `STAGING_CONFIG` JSON and set
`AWS_REGION` to its region. Use staging credentials with `s3:GetObject` for the
release and verification marker, `ecs:DescribeServices`, `ecs:DescribeTaskDefinition`
and `ecr:BatchGetImage`. Run from a machine allowed through the edge.

```sh
MANIFEST="$current_hash" bash ci/staging.sh acceptance
MANIFEST="$previous_hash" bash ci/staging.sh rollback-check
```

Both commands verify the stored marker, manifest checksum, API origin and repository
mapping. Only manifests with the acceptance contract version 1 qualify. Acceptance
checks the live deployment. Rollback verification checks that ECR still has the three
application images before any promotion. Review schema compatibility separately.
After an approved rollback, repeat acceptance with the restored manifest hash and
verify worker activity using the operations dashboard. Neither check changes a deployment.
