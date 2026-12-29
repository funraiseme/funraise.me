# Launch checklist

The current release targets a restricted staging site. Braintree runs in sandbox mode.
SES delivers real email. Use test cards and designated test recipients only. Assign an
operator to each step and record the revision, date, reviewer and evidence in a private
release record. Keep credentials, payment tokens and donor details out of the record.

## Read-only GitHub preflight

From the repository root, use Bash, jq and a GitHub CLI session with access to read the
staging workflow, environment, deployment policies, variables and secret metadata.

```sh
bash ci/staging.sh preflight
```

The command makes GET requests to `funraiseme/funraise.me` on GitHub. It checks that the
[workflow](https://github.com/funraiseme/funraise.me/actions/workflows/staging.yml)
is active and the [staging environment](https://github.com/funraiseme/funraise.me/settings/environments)
requires reviewers and permits only the `main` branch. It runs the release configuration
validator against `STAGING_CONFIG`, matches the `STAGING_ROLE` ARN to the configured
account and checks for `STAGING_CF_TOKEN` by name. It prints no variable values, reads
no secret contents and dispatches no workflow. A refusal exits nonzero. Check access
and the named setting against the [staging contract](README.md#staging-releases), then
rerun. Use `bash ci/staging.test.sh` for offline tests with synthetic GitHub responses.

The check covers GitHub metadata and input shape. An operator must still verify cloud
access, token validity, resource ownership, deployment health and business approvals.

## Before staging

- [ ] Confirm a successful [CI run](https://github.com/funraiseme/funraise.me/actions/workflows/ci.yml)
      for the exact current main revision. Review migration compatibility, the database
      catalog, compiled browser tests and the [restore rehearsal](README.md#restore-rehearsal).
- [ ] Complete the [operator prerequisites](README.md#operator-prerequisites). Verify the
      OIDC trust policy, locked state bucket, ECR retention, private network, HTTPS
      origins, Cloudflare route and limited tester access. Confirm distinct database
      roles, isolated Valkey and sandbox-only SSM parameters. Test alert delivery.
- [ ] Run the preflight. Verify the SES sender and restrict delivery to test addresses.
      Identify the owner of rollback and retain a compatible verified manifest for upgrades.
      Run the [read-only release checks](README.md#read-only-release-checks) before
      rollback and repeat acceptance after restoring the previous release.

## Release rehearsal

- [ ] Follow [staging releases](README.md#staging-releases) with separate operator approval.
      Record the verified manifest hash, migration exit status, three service revisions,
      edge smoke results and worker heartbeat. Stop on unexpected drift or a partial rollout.
- [ ] Sign in using SES. Check permissions with separate donor, moderator and administrator
      accounts. Pledge to two charities on one petition. Revoke a pledge before approval
      and confirm it is excluded from collection. Verify an unapproved expiration incurs
      no charge. Check English and Spanish deadline emails with explicit opt-in and confirm
      one notice per phase per donor even across multiple charity selections.
- [ ] Approve a separate petition with evidence. Collection can begin upon authorization.
      Check the donor history, receipt and anonymous public accounting against the sandbox
      sale and settlement. Follow [payment recovery](PAYMENTS.md) for uncertain submissions,
      refunds and disputes. Do not retry ambiguous sales or email deliveries.
- [ ] Rehearse [reconciliation](RECONCILIATION.md), grant approvals and payout imports.
      Resolve discrepancies before releasing funds. Test rollback and recovery from an
      isolated managed backup with workers and outbound email disabled until reconciled.

## Before accepting real donations

- [ ] Obtain written processor approval for vaulting and later charging conditional
      pledges with Funraise as donation recipient and grantmaker. Document the approved
      recipient, fees, settlement schedule, failures, refunds, disputes and grant process.
      Revisit approval before any direct-to-charity funds flow.
- [ ] Have qualified reviewers confirm charity eligibility, donor disclosures, tax
      treatment, receipt issuer, grant discretion, data retention and terms covering
      cancellation, expiration, fulfillment evidence and disputes. State that collection
      may start immediately upon approval. There is no mandatory challenge period.
- [ ] Require a separately reviewed production integration and environment with live-mode
      safeguards, independent credentials, operator access controls, monitoring, incident
      ownership and verified recovery. Keep real charges disabled until sign-off.
