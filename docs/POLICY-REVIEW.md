# Vouchington policy review

The [inventory](../static-code-analysis/vouchington.yml) pins upstream settings.
The categories below explain when to revisit its 24 differences against Vouchington
`2290628d`. Run `bun run standards ../vouchington` to compare both checkouts.
The local review uses the repository's Bun scripts and PostgreSQL migrations.
Vouchington's local S3 service window loads a second Wrangler entrypoint.
Funraise only exempts its deployed Worker handler from the export usage check.

| Upstream checks                                               | Count | Local coverage and when to revisit                                                                                                                                                                       |
| ------------------------------------------------------------- | ----: | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Package boundaries, root coverage, closure and cycles         |     5 | The repository has one manifest. Dependency Cruiser checks import boundaries and cycles. Revisit at the first workspace split.                                                                           |
| Production dependency declarations                            |     1 | [Dependency Cruiser](../.dependency-cruiser.cjs) rejects production runtime imports of development, undeclared and unclassified packages. Recheck when splitting manifests or adding a runtime root.     |
| pnpm overrides and release age                                |     2 | The [supply chain check](../dev/verify-supply-chain.mts) verifies Bun's cooldown and exceptions and rejects overrides and resolutions. Revisit if changing package managers.                             |
| DynamoDB safety                                               |     1 | The services use PostgreSQL and Valkey. Revisit before introducing a DynamoDB client.                                                                                                                    |
| Vitest projects, excludes, dynamic import mocks and selection |     7 | Bun runs explicit test paths. The [coverage audit](../dev/check-coverage.mts) rejects unmeasured modules and the TypeScript correspondence check verifies test subjects. Revisit for any Vitest project. |
| Companion files and coverage producers                        |     5 | Revisit when adding native contract producers, Storybook, backend agent directories or repository-local skills.                                                                                          |
| AWS emulator and browser cache setup                          |     2 | Revisit on adding either workflow cache. The application currently installs browsers directly.                                                                                                           |
| Zsh reserved identifiers                                      |     1 | Revisit on introducing a Zsh script.                                                                                                                                                                     |

### Regression checks

In a throwaway root, copy the Dependency Cruiser config and provide a TypeScript
config, a root manifest and a backend runtime module. Install two synthetic packages
locally and declare one in dependencies. An import of the declared package passes.
The undeclared import used to resolve from disk and pass. It now fails with
`runtime-dependencies`. The production rule excludes type-only imports.

The retry guard must recognize the exact Bun script names used in workflows.
Include the resilience suite, administrator provisioning, payment imports,
standards comparison and both browser commands. A normal single invocation
passes. A loop with two attempts and a break on success must fail. Recheck this
when adding a CI entrypoint, even if it only wraps an existing test command.

### SQL advisories at application revision `451ba67`

Keep the full diagnostic output when reviewing changes. The 67 findings at
this revision fall into these groups. This snapshot is historical. Use the
[verification guide](../VERIFICATION.md) and a fresh check for current counts.

| Findings | Reason for review                                                                                                                                                                                                                                                                                                       |
| -------: | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
|       24 | Three checks each flag the same eight migration locations in 0010, 0060, 0070, 0100, 0160, 0230, 0290 and 0300. Their procedural blocks create enum types or a deferred foreign key. They contain no pagination, transformed UUID filters or disallowed runtime query shapes.                                           |
|        7 | The analyzer loses transaction membership at helper boundaries. The account guard uses the member row. The financial guards lock settled charges, verified beneficiaries and refund sales. Petition guards coordinate lifecycle changes with pledges. Publication locks the target before checking duplicate petitions. |
|       33 | SQL recovery is incomplete at transaction call sites. Keep these visible. Inspect what each helper writes, which transaction it receives, and whether a later failure rolls back the entire decision and its audit record.                                                                                              |
|        1 | Account closure locks the member before testing eligibility. Cleanup crosses helper boundaries, so the analyzer cannot infer all writes. The same row protects concurrent pledge and payment method creation.                                                                                                           |
|        2 | Report creation serializes on the reporter. Bulk dismissal locks the selected open reports by ascending ID, then updates through a join. Both are intentional. Check stale selection rollback and reversed batch order after edits.                                                                                     |

Treat each new location as a separate review. A stable total can hide one
removed finding and one new one. Avoid suppressing reports for partially
recovered SQL or changing applied migrations to quiet the parser.
