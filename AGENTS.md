# Working on funraise.me

Read the [project overview](README.md) and [verification guide](VERIFICATION.md).
Use Bun and the pinned lockfile. Keep Next.js in web, HTTP handlers in the separate
API service and jobs in the GlideMQ worker. Use PostgreSQL and Valkey. Use a disposable
database named `voucha-tmp-<name>` and a dedicated Valkey instance for local tests.

## Changes

- Add a new migration under backend/data-stores/psql/migrations for storage changes.
  Run `bun run db:migrate` twice, then `bun run db:catalog`. Check both a fresh database
  and an upgrade. Review lock order and the reason for each lock before updating the
  inventory. Never regenerate it just to silence a finding.
- Keep both the public accounting projection and the donor's private pledge history
  covered. Run tests in preview mode with synthetic payment data. Keep payment tokens
  and raw card data out of logs, fixtures, public API responses and Playwright traces.
- Use the shared monitored Playwright fixture and deterministic selectors.
  Add examples to each AST rule. Exercise a failing case and a passing case for policy changes.
- Use `bun run check`, `bun run coverage`, `bun run links` and the compiled browser suite.
  Keep the Bun scripts and GitHub checks in sync. Inspect advisories separately.
