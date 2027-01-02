# Build and verification

## Sandbox infrastructure

Cloud infrastructure and release workflows live in the private funraiseme-infra repository. Outside preview, configure
`WEB_ORIGIN` on the API and `API_ORIGIN` when running Next.js. The Cloudflare
Worker uses HTTPS upstreams named `WEB_ORIGIN` and `API_ORIGIN` for routing. Keep those
upstreams separate from the public Worker hostname. Use a verified SES `EMAIL_FROM`,
`FUNRAISE_IMAGE_BUCKET` and AWS task roles. Sign-in sends a one-time email code.
The first administrator must be provisioned by an operator after account verification.
No preview administrator is created outside the disposable environment.

The API and worker use Braintree sandbox credentials from `BRAINTREE_MERCHANT_ID`,
`BRAINTREE_PUBLIC_KEY` and `BRAINTREE_PRIVATE_KEY`. Hosted Fields collects test card details
directly in the browser. Never commit credentials or pass secret keys to the web build.
Confirm processor approval, funds flow, settlement reporting, refunds and grant operations
before enabling real donations. Crypto is outside the current scope.

## First administrator

Use a trusted operator workstation with the migrated installation's `DATABASE_URL`.
Confirm the database and the intended member's ID independently. Have the member
complete the normal email sign-in first. Use the operator's UUID from the private
change record for `OPERATOR_ID` and the member's account UUID for `MEMBER_ID`.
Set `ADDRESS_FILE` to a private file containing the verified email address on one
line. Keep it outside the checkout. The command reads the address from stdin
and omits it from its output.

```sh
bun run build:bootstrap
./dist/bootstrap-admin --operator-id "$OPERATOR_ID" --member-id "$MEMBER_ID" < "$ADDRESS_FILE"
```

A successful rehearsal prints the member UUID and `"applied":false` and rolls
back the role and event together. Review the target, then run the same command
with `--apply` for the approved installation. Check the resulting role and the
first administrator event in the private audit screen. Suspension, closure, an
address mismatch, an existing administrator or an earlier bootstrap prevents
assignment. Concurrent candidates compete for a unique, append-only event.
A rejected request leaves no partial role change. The default bootstrap operation cannot restore access.

For subsequent changes use the same command with `--operation grant` or
`--operation revoke`. Now `OPERATOR_ID` must identify a **different active
administrator** authorizing the change. The trusted database operator must verify
that authorization independently. An ID alone does not authenticate anyone.
The target must be an active verified member for a grant or an administrator
for revocation. Rehearse without `--apply` first. Role changes require a new sign-in. Revocation restores member
access after sign-in. Verify both the role and the new decision event.
Keep at least two administrators available for financial approvals. Simultaneous
changes involving the same accounts can fail immediately. Recheck the current
roles and audit log before trying again. Loss of all administrators requires
separate operator recovery.

For a disposable CLI test, create a **new** PostgreSQL database named
`voucha-tmp-fr-bootstrap-<suffix>`, point `DATABASE_URL` at it and run
`bun run check:bootstrap`. Drop that test database after the run. The test
leaves permanent synthetic audit entries and refuses populated installations.

### Role changes and outstanding decisions

Drain pre-0480 API builds and retire old payment import binaries before enabling
role changes. Use the new builds for rollback as well. Existing sessions and
pending sign-in codes expire at the transition. Sign in with a new email code
after each role change, including bootstrap. A rehearsal leaves sessions intact.

Cancel and recreate unpaid grant requests and unresolved refund or dispute
release requests made before migration 0480. They lack a recorded role version.
Revoking a proposer or grant approver also invalidates their outstanding
decisions, even after a new grant of the same role. Outstanding requests
without a transfer stay visible for cancellation and do not contribute to
approved amounts. Before using migration 0580 reservations, drain older APIs
and import tools. A reserved transfer remains pending after a role change.
Stop and reconcile with the bank if the change blocks payment recording.
Never cancel or repeat a transfer to work around a blocked import.
Only after the bank confirms no funds moved may one administrator
[release an unpaid transfer](docs/RECONCILIATION.md#release-a-confirmed-unpaid-transfer).
Migration 0600 stores private evidence against the immutable release event.
Completed transfers and released holds keep their original audit records.

## Retention and offline release checks

Read social notifications are retained unless the worker has
`READ_NOTIFICATION_RETENTION_DAYS` set to a whole number from 1 through 3650.
The worker removes up to 100 entries per minute measured from first acknowledgement.
Invalid values stop that sweep. Unread items, payment notices, ledger entries
and audit history are outside its scope. Leave it unset until retention is approved.

Run `bash ci/tests/package-release.test.sh ../funraiseme-infra/ci/receive.sh`
in an uncredentialed shell with a trusted local infrastructure checkout. This
tests the receiving code against a synthetic release and a changed component.
Review [payment migration compatibility](docs/PAYMENTS.md#replace-a-declined-payment)
before rolling back. The new Valkey session index requires members to sign in
again when replacing pre-index API instances. Drain those instances before
enabling remote sign-out. A rollback must preserve the two-part session check.
For a rollback rehearsal, run a compatible previous release's admin, petition
and accounting API tests against a disposable database upgraded by the candidate
with a dedicated Valkey instance. Keep the upgraded schema in place. Do not
run an old migration image during rollback.

## Verification

Run `bun run check` for TypeScript, no-mistakes, type-aware Oxlint, AST examples and scans,
dependency-cruiser, jscpd and Knip. Run `bun run coverage` for the backend and Worker
and `bun run links` for local Markdown links. CI uses Vouchington's Lychee workflow
for both internal links and external link warnings.

Build the API, worker and web preview. Stop all three processes before testing, then run `bunx --no-install playwright install chromium`
and run both Chromium shards as described below. Playwright starts all three processes.
Leave ports 3100 and 3200 available.

## Release handoff

On pushes to main, the ARM64 container job saves the four smoke-tested images and
bundled Cloudflare Worker in a seven-day GitHub artifact. The private receiver
requires a successful CI run, its exact attempt, commit and immutable artifact ID.
It checks the archive and file digests before publication. The loopback web rewrite
supports local verification. In staging Cloudflare routes API paths directly and
server-side requests use the runtime origin.

The [completion dispatcher](.github/workflows/dispatch-completed-deploy.yml)
skips runs until configured. Install a dedicated GitHub App only on
`funraiseme/funraiseme-infra` with Contents write for repository dispatch.
Protect private main against direct writes and grant the App no bypass. Keep it
separate from the read-only source App and keep cloud credentials private.
Configure the private receiver and its expected App identity first. Restrict this
repository's `staging-dispatch` environment to the `main` branch alone and set
`DISPATCH_APP_PRIVATE_KEY` as a secret in that environment. Enable the dispatcher
by setting the `DISPATCH_APP_CLIENT_ID` repository variable.

Only successful CI pushes at the current main revision can send
`funraise-candidate-v1`. The dispatcher checks for the attempt's release artifact
before minting a short-lived token. It sends the source commit, run ID and attempt.
It never checks out code or downloads the artifact. If a partial rerun lacks the
artifact, rerun all jobs on the current main push. Run `bun test ./dev/dispatch.test.mts`
to exercise the workflow offline.

## Container verification

CI builds the four Fargate targets on Linux ARM64. To reproduce the smoke test,
use the build commands and pinned PostgreSQL and Valkey image variables from the
`containers` job in [CI](.github/workflows/ci.yml), then run
`ci/smoke-images.sh funraise-ci`. The services share an isolated loopback network.
The test runs migrations, waits for worker and API readiness, renders the preview
and checks the two beneficiaries through the Next.js API rewrite.

## How the checks map to Vouchington

The reference is Vouchington main at `27081f9ebab6566813faca3d1555f0cb647dbd6c`.
Run `bun run standards` to check the [rule inventory](static-code-analysis/vouchington.yml).
It tracks 137 shared rule IDs and explains the other 24. Run
`bun run standards ../vouchington` with a reference checkout to detect changes
to the upstream inventory and shared settings. The offline check compares 40
complete declarations and common options on 43 other rules. It checks advisory
levels, top-level file and project scopes, and declaration counts across the
local policy. Display names are ignored and an omitted severity means error.
For the other 97 rule IDs (including the 43 with shared options), the
inventory records why local settings differ and pins each side separately.
The TypeScript test correspondence rule checks colocated test subjects. Versioned
API integration tests exercise handlers through a shared HTTP listener.
The local check catches drift without needing access to Vouchington. Supply its
checkout to check both sides. A matching fingerprint means the reviewed
configuration is unchanged. It does not imply identical behavior between projects.

Public CI has no AWS deployment jobs or cloud credentials. The shared Git command policy also applies.
The remaining 24 differences cover nine dependency and workspace checks,
seven Vitest rules, five companion or coverage rules, two unused cache
policies and Zsh. Review these again when adding a
workspace, workflow cache, native client or a new test runner.

Run `bun dev/inspect-standard.mts forbidden-calls ../vouchington` to inspect both
declarations and their SHA-256 fingerprints. Review each changed setting and its
passing and failing examples before editing a pair in `reviews`. The first value
is local and the second is upstream. Mapping order and display names are ignored.
Declaration and list order matter. Never copy the new fingerprint just to pass CI.

The finite-set check compares PostgreSQL enums and API and browser types for roles,
topics, posts, locales, providers, fulfillment and charge states. Pledge history
also distinguishes pledges and approvals before the first charge.
The tool versions in
`.mise.toml` are checked against the build and workflow pins.

This repository has one Bun manifest and two compiler projects. The web and Playwright
directories extend the root Oxlint configuration. TypeScript checks both projects, and
No Mistakes verifies that the compiler commands actually run in CI. Use the Node version
in `.nvmrc` and the tools in `.mise.toml` locally. Run `bunx --no-install oxfmt` to format changes.

To enable the Commitlint and pre-push hooks in a checkout with no existing hooks,
run `git config --local core.hooksPath .githooks`. The pre-push hook runs the same
static checks as CI. The database, browser, link and container jobs
remain separate. Use `bunx --no-install no-mistakes impacted-checks` with a list of
changed paths for the local command inventory.

- The shared AST pack and local AST rules run their example pairs before scanning.
  Local rules check card logging and Next.js server actions. The API, UI and PostgreSQL
  post and topic sets must agree.
- Bun enforces 90% coverage per measured file. The LCOV audit also rejects unloaded
  backend and edge modules. The migration runner, API, worker, bootstrap and import CLIs are
  process entrypoints. CI executes migrations twice, boots the API and worker for
  Playwright and executes the compiled import CLI against synthetic ledger data.
  Run `bun run check:import` after migrations with the same disposable services.
  It verifies authorization, concurrent replay, rollback, disputes, public balances
  and private refund history.
- `bun run ast-grep` verifies the local parser configuration against Vouchington
  tooling before running examples and scanning with both rule packs.
- Run `bun run knip:production-exports` to detect backend exports used only by
  tests. It traces the compiled backend entrypoints. The regular Knip check covers
  the full project, including framework entrypoints and development tools.
- Dependency Cruiser checks runtime imports and service boundaries. Bun and
  Dependabot share the seven-day cooldown and first-party exceptions. The license
  check evaluates the installed production graph for the current OS and architecture.
- Database changes require reviewing the schema catalog and SQL inventories. The
  feed materializes one bounded page before aggregating beneficiaries with a lateral
  join. The creator page walks pledges by petition and supporter. Public history
  seeks 31 statement events for one petition. The charity ledger and monthly balances seek entries
  by charge and entry so one charge may continue across a 5,000-row boundary.
  The lock inventory covers twenty-one lock and wait-policy entries. Review alerts about unresolved
  transaction helpers and procedural migration bodies manually.
- Playwright uses monitored fixtures with separate Chromium, Firefox and WebKit CI jobs. Browser errors, missed routes,
  uncovered selectors and duplicate identifiers fail the run. Retries are disabled.

Rules specific to pnpm workspaces, Vitest projects, Storybook, native clients and
Vouchington-only services are outside this repository's current build.

The repository scan advisory in `dev/check-standards.mts` covers the parity checker.
It reads rule files from the supplied checkout or a test fixture.

The native language link loads a localized document. The two nested-control
advisories on this link refer to an SVG icon and a translated text string.

## SQL advisory review

The current scan leaves 96 SQL advisories visible. The UUID predicate, OFFSET and
SQL shape checks each flag the same eight procedural migration blocks for enum creation and
a deferred foreign key, plus five concurrent index drops. The composite indexes
created first cover the old prefix lookups. These blocks contain no transformed UUID predicates or
OFFSET clauses or banned query shapes. Runtime pagination queries still fail
closed on unresolved SQL. Eight lock sites have unresolved transaction membership.
The lock checker also cannot fully recover 41 transaction helper calls. To review
them, run `bunx --no-install no-mistakes check --format json` and group the
`postgres-lock-written-rows-only` advisories containing `executed SQL cannot` by
caller. A call can represent several statements. Check nested helpers as well.

| Calls | Path                                                                                                       | What to verify                                                                                                        |
| ----: | ---------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
|     7 | Donor dashboard, petition activity, month totals and balances, global and charity ledgers, creator results | All pages use the caller's read-only repeatable-read snapshot. No page opens a second connection.                     |
|     2 | Clear inbox and close account                                                                              | The cleanup callbacks use the same transaction. Batches of 500 roll back together if the drain limit is reached.      |
|     4 | Card setup, new pledge, edit and decline replacement                                                       | Check account closure in a fresh statement after acquiring the user lock.                                             |
|     9 | Petition lifecycle, card change, new pledge, edit, withdrawal and decline replacement                      | Take the parent lock before deciding eligibility. Shared and exclusive paths both use NOWAIT.                         |
|     3 | Pledge insertion and withdrawal                                                                            | Keep the revision check, archival and replacement in one transaction. A failed edit must restore the original.        |
|     1 | Duplicate petition lookup                                                                                  | Lock the topic before comparing the terms and sorted charity list.                                                    |
|    15 | Disputes, grants, adjustment imports, refund holds and releases                                            | Check ordered charge and operator locks, recipient eligibility, reference conflicts and balance checks before commit. |

Transfer reservations, unpaid releases and adjustment imports acquire charge
and operator locks in the same order. Manual imports, refund sweeps and refund
approvals take a shared table lock on grant transfers before inserting adjustments.
A reference may be new and may belong to another
charge, so there is no existing row to lock. Other imports can proceed, while
new reservations wait until the ledger transaction commits or rolls back. Reservations check
for a conflicting entry in a fresh statement after inserting the reference.
No external payment request runs under this lock.

The processor resolution statement locks the administrator for share
before updating one open case. This conflicts with role revocation until the
resolution and its audit record commit. The worker never locks an administrator
when it records a mismatch. The closure and administrator checks cross transaction boundaries the analyzer
cannot fully trace. The suspension lock and write share one SQL statement.
Autocommit releases the lock only after that statement finishes.
Administrator changes take both user rows in UUID order with NOWAIT to keep
the authorizing role active and avoid reciprocal revocation. Suspension takes a
shared target lock so a simultaneous promotion cannot leave a suspended admin.
Bulk dismissal locks only the open reports being updated in ascending ID order.
The analyzer cannot match the selected IDs through the update join. Reversed
concurrent batches produce one set of decisions. A stale selection rolls back
both the partial update and its audit events.
Another warning concerns the reporter lock. It serializes open-report checks
and inserts on the same account even though the write targets content_reports.
Publishing similarly locks the topic before checking for an identical petition.
Both checks use a fresh statement snapshot after acquiring the parent lock.
Neither path acquires the other parent lock. Closing an account locks its user row against new cards and pledges. The shared lock on a financial write precedes a separate closure check so a concurrent deletion is visible after waiting. New pledges take a shared parent lock so different donors can pledge concurrently. Approval, cancellation and other lifecycle writes take a conflicting no-key-update lock. Both modes fail fast on contention, and payment imports and refunds
lock the charge before writing entries. Grant requests, decisions and imports lock
charges in ascending ID order before reading balances. A full update lock also
serializes the refund review foreign key check. Refund and dispute reviews take
the same charge lock. Refund approval removes the hold and records missing credits
in one transaction. A mismatch rolls back the decision and all new entries. The worker locks the charge before recording dispute evidence
so approval cannot race an invalidation. All processor lookups precede these locks. Take shared verification locks
in charity ID order after charge locks to keep the beneficiary eligible through
commit. After locking charges and before checking charity verification, take
shared locks in UUID order on the acting administrator and any active administrators
on pending requests. This prevents a role change during validation and recording.
Cancellation skips beneficiary checks and allows another administrator to cancel
a stale proposal. Publishing passes the transaction to the
petition creator. Review these paths when changing transaction boundaries. Removing
a parent lock can allow competing writes to different child rows.

## Queue checks

[Collection jobs](backend/queues/payments/README.md) describes delivery, replay and recovery.
Run `bunx --no-install no-mistakes queues edges` to trace the producer through
`collectPledge` to the worker. The analyzer resolves the registered factories. With
`--include-diagnostics`, it also reports the underlying constructor's dynamic queue
name and the bulk adapter's computed options. The factory call itself must specify
bounded retention for both completion and failure.

## Additional checks

The standards suite checks English and Spanish catalog keys, amounts and links.
The localization AST rule checks multiword JSX text and literal accessible labels.
Account, deadline and payment tests cover localized email copy.

See the [payment operations profile](docs/PERFORMANCE.md) and
[policy review](docs/POLICY-REVIEW.md) for measurements and scope decisions.

Run `bun run test:campaign` on its own fresh preview database named
`voucha-tmp-fr-campaign-<suffix>`. Drop the disposable database after the test.
It keeps the complete synthetic ledger for inspection. It applies migrations, seeds
99,998 settlements, refreshes planner statistics after the bulk insert and races
two deliveries for each of the remaining two pledges. The test compares the
complete ordered 100,000-row report with the ledger and checks receipts and both
charity balances. Keeping this database separate avoids changing the query plans
for small fixtures. This measures ledger scale, not sustained gateway throughput.

Run `bun run test:resilience` on an isolated migrated preview database with dedicated
Valkey. Read benchmarks exercise feed and search pagination over 5,000 discussions
and compare public and monthly accounting over 5,001 movements. A 512-pledge burst
checks exact beneficiary totals and records execution time and shared buffer hits
with EXPLAIN ANALYZE. The collection test runs 32 pledges from 16 donors through the real
GlideMQ worker. Compare the Bun test duration on like hardware. The provider lane
rate limit is included. Only correctness is asserted, never machine-specific timing.
Failure tests open an unavailable database, simulate rejected queue writes, and
disconnect the processor after a durable claim. The worker interruption test exits a child process after it commits its claim
and before recording a gateway response. A replacement worker must leave
the charge unresolved until settlement evidence arrives. The restore rehearsal
disconnects an uncommitted schema change on the restored copy and verifies
that every table fingerprint still matches. A lost-delivery rehearsal removes the queued job,
advances its persisted enqueue timestamp past the redelivery interval and races
the original with the replacement. Only one attempt may enter the preview gateway.
No live service is stopped.

The sustained load test interleaves public reads with 32 waves of 128 pledges
from 2,048 donors and checks both charities' totals and distinct donor counts.
Two concurrent petitions exercise 40 jobs with lost acknowledgment after
GlideMQ accepts the batch. A separate test captures six delivery batches and
runs 512 claims directly to isolate settlement races and statement pagination
from the payment provider rate limit. It compares both donor receipts and public balances.

The route sweep reads the compiled Next.js page manifest. It visits every UI
route as a visitor, member and administrator at 320 CSS pixels, checks for an
accessible main heading and horizontal overflow, and runs axe on visitor pages
and all authenticated routes. Automated tests do not cover every assistive
technology or interaction.

Run `bunx --no-install playwright install chromium firefox webkit` once.
For each engine, use a freshly migrated preview database and two dedicated Valkey
instances. Set `DATABASE_URL`, `VALKEY_URL` and `BROWSER_VALKEY_URL` before running
`bun run e2e` for Chromium, `bun run e2e --project=firefox` or `bun run e2e --project=webkit`.
Each run uses the first Valkey server for shard 1 and the second for shard 2, including
sessions and jobs, so each shard has its own IP request budget. A failed shard stops
the run. The authentication budget allows 30 requests per shard per minute
and four challenges per email. Keep processor review in the admin suite with
the reviewer account. Moving it to the second shard exhausts the IP budget
and using the primary administrator exhausts the email budget. CI uses the same command with `--shard=1/2` and `--shard=2/2` in separate
steps to retain individual timeouts. For focused tests pass Playwright options to
`bun run e2e:browser --project=chromium` directly.
The suite runs axe checks on English and Spanish feeds, account and public accounting. Signed-in scans cover account controls, notification preferences, charity review, payments and the Spanish audit log.

The [standards drift workflow](.github/workflows/standards.yml) checks upstream main
on weekdays and on manual dispatch. It reads declarations from a second checkout
without running upstream code. Review changes against the logged upstream revision.
