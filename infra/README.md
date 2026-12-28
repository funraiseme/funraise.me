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

The script streams the dump into a new disposable database, replays migrations twice,
checks the committed catalog and compares counts and ordered digests for seven populated
payment tables and the administrator decision log. It drops only the database it created. Run `bash ci/restore.test.sh`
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
  from the runner to `/` and `/api/v1/me` for smoke testing.

Choose an operation and type its name followed by a space and `staging`.

1. Run `bootstrap` on empty state. The first plan permits creation only and keeps
   services off. The migration must exit successfully before the service plan runs.
2. Use `deploy` for upgrades. Keep migrations compatible with currently running
   code. The first plan targets only the migration task definition and its dependencies. The second
   can promote application task definitions and create or update services and
   alarms and the payment recovery log filters. Review unrelated infrastructure drift separately. A failed migration
   stops promotion. Inspect its task ARN and CloudWatch log stream before retrying.
3. Check the summary for a verified manifest hash. ECS must report all three
   expected revisions at steady state. The edge must return the site and an
   anonymous, non-cacheable API response with preview disabled.
4. If promotion or smoke testing fails, inspect the live revisions before retrying.
   A partial rollout can leave the edge and services on different releases.
   For a compatible rollback, select `rollback` and enter a previously verified
   manifest hash. This restores application digests and Worker code under current
   configuration and preserves the migration image and schema. A changed API origin
   or repository mapping requires a new build. Never replay an incompatible release.

Run `bash ci/staging.test.sh` for offline release simulations. Run `bun run check` to
verify the workflow order and Bun version alongside the other repository checks.
