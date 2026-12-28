# Build and verification

## Sandbox infrastructure

See [Fargate infrastructure](infra/README.md) for prerequisites. Outside preview, configure
`WEB_ORIGIN` on the API and `API_ORIGIN` when building and running Next.js. The Cloudflare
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

## Verification

Run `bun run check` for TypeScript, no-mistakes, type-aware Oxlint, AST examples and scans,
dependency-cruiser, jscpd and Knip. Run `bun run coverage` for the backend and Worker
and `bun run links` for local Markdown links. CI uses Vouchington's Lychee workflow
for both internal links and external link warnings.

Build the API, worker and web preview. Stop all three processes before testing, then run `bunx --no-install playwright install chromium`
and `bun run e2e`. Playwright starts all three processes. Leave ports 3100 and 3200 available.

## How the checks map to Vouchington

The reference is Vouchington main at `45dcfb94f543a0dbadf92366e6b5e09b7956cac6`.
This repository has one Bun manifest and two compiler projects. The web and Playwright
directories extend the root Oxlint configuration. TypeScript checks both projects, and
No Mistakes verifies that the compiler commands actually run in CI. Use Node 24, Bun
1.5.0 and ShellCheck locally. Run `bunx --no-install oxfmt` to format changes.

To enable the Commitlint and pre-push hooks in a checkout with no existing hooks,
run `git config --local core.hooksPath .githooks`. The pre-push hook runs the same
static checks as CI. The database, browser, link, infrastructure and container jobs
remain separate. Use `bunx --no-install no-mistakes impacted-checks` with a list of
changed paths for the local command inventory.

- The shared AST pack and local AST rules run their example pairs before scanning.
  Local rules check card logging and Next.js server actions. The API, UI and PostgreSQL
  post and topic sets must agree.
- Bun enforces 90% coverage per measured file. The LCOV audit also rejects unloaded
  backend and edge modules. The migration runner, API, worker and import CLI are
  process entrypoints. CI executes migrations twice, boots the API and worker for
  Playwright and compiles the import CLI. Import logic runs under Bun tests.
- Dependency Cruiser checks runtime imports and service boundaries. Bun and
  Dependabot share the seven-day cooldown and first-party exceptions. The license
  check evaluates the installed production graph for the current OS and architecture.
- Database changes require reviewing the schema catalog and SQL inventories. The
  feed materializes one bounded page before aggregating beneficiaries with a lateral
  join. The lock inventory covers six locking clauses. Review alerts about unresolved
  transaction helpers and procedural migration bodies manually.
- Playwright uses the shared Chromium fixtures. Browser errors, missed routes,
  uncovered selectors and duplicate identifiers fail the run. Retries are disabled.

Rules specific to pnpm workspaces, Vitest projects, Storybook, native clients and
Vouchington-only services are outside this repository's current build.

## Queue checks

[Collection jobs](backend/queues/payments/README.md) describes delivery, replay and recovery.
Run `bunx --no-install no-mistakes queues edges` to trace the producer through
`collectPledge` to the worker. The analyzer resolves the registered factories. With
`--include-diagnostics`, it also reports the underlying constructor's dynamic queue
name and the bulk adapter's computed options. The factory call itself must specify
bounded retention for both completion and failure.
