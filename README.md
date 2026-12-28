# Conditional charity petitions

A supporter signs a petition by promising a donation if the target performs a specific action.
Each petition offers one or more charities. Supporters pick one beneficiary for each pledge.
They can pledge separately to another charity on the same petition. Every pledge on that
petition shares the same fulfillment condition.

The English and Spanish preview uses sample data. It does not collect real pledges or process payments.

## Following and reviews

Discussions and petitions are separate post feeds. People can also see pledges by accounts
they follow. The activity feed omits amounts. Reviews belong on eligible
topics and stay out of both post feeds.

People, brands and charities share the topic model. Charities can also receive funds.
Review settings can vary by topic type. Private individuals cannot receive reviews.
A person must be identified as a public figure before reviews can be enabled.

Vouchington's `backend/services/posts/validate-review-topic-ratings.mts` checks the individual
topic's `should_allow_reviews` flag. Its taxonomy migration defaults that flag to true.
Reusing that check alone would allow reviews of an unclassified person. Both the editor and
the server need to apply the public figure rule.

## From pledge to payout

1. The supporter agrees to an amount, beneficiary and fulfillment condition. The payment
   processor stores the card and returns a token. Signing triggers no donation charge.
2. Authorized staff record evidence when approving completion. If the action never happens,
   no collection is scheduled. Members can cancel each pledge independently in their account
   before approval. A creator can set an approval deadline in UTC. With no deadline,
   the petition stays open. At the deadline, an unapproved petition closes to new pledges,
   evidence and completion approval. Its existing pledges remain uncharged. Approval before
   the deadline permits later collection, subject to challenges.
3. An administrator separately starts collection. A background worker charges
   each eligible pledge once. A timeout requires reconciliation with the processor before
   another attempt. A failed charge contributes nothing to collected funds.
4. Anyone can trace funds by petition and charity. Show pledged amounts separately from
   pending charges and settled donations. Reconcile settled donations against fees, refunds,
   chargebacks, payouts and the remaining balance. Keep payment credentials and donor
   identifiers out of the public accounts.

## Processor eligibility

The key question is whether the nonprofit accepts donations itself and makes grants or
processes payments on behalf of other charities. Confirm the actual funds flow and terms
for delayed charges with the processor before accepting cards.

- [Adyen supports unscheduled token payments](https://docs.adyen.com/online-payments/tokenization/make-token-payments).
  Its [business restrictions](https://www.adyen.com/legal/list-restricted-prohibited)
  classify crowdfunding as restricted for merchants and platforms.
- [Braintree supports unscheduled sales using vaulted cards](https://developer.paypal.com/braintree/docs/reference/request/transaction/sale/java).
  Its [US acceptable use policy](https://securepayments.paypal.com/us/legalhub/braintree/acceptable-use-policy?country.x=US&locale.x=en_US)
  prohibits aggregation. Whether that covers this arrangement depends on the funds flow.

## Engineering

The application is web-only. Next.js serves the site, `@jongleberry/api-server`
hosts the API, and GlideMQ runs background jobs. The deployment target is AWS Fargate.
The API uses `@vouchington/image-resize` for private S3 images. Keep petition and donation policies
here and contribute reusable runtime components to Vouchington Platform.

### Local preview

Use Bun 1.5, Node.js 24 for CLI dependencies, PostgreSQL 18 and Valkey. Start both data
services first. The following commands use an isolated development database and local
Valkey. Keep the connection settings in the shells that run the API and tests.

```sh
bun install --frozen-lockfile
createdb voucha-tmp-funraise
export DATABASE_URL=postgres://localhost/voucha-tmp-funraise
export VALKEY_URL=redis://127.0.0.1:6379
bun run db:migrate
bun run build:api
bun run build:worker
bun run build:edge
bun run build:web
bun run start:preview-api
```

In separate terminals with the same environment, run `FUNRAISE_PREVIEW=1 ./dist/worker-api`
and `bun run start:web`. Open http://127.0.0.1:3100. Sign in with a unique address ending
in `@example.test`. Enter the code shown locally and add a synthetic card. After pledging,
sign out and sign in as `admin@example.test` to approve evidence and initiate collection.
The worker simulates settlement. Check the public accounts for the beneficiary breakdown.

The API runs separately on port 3200. The local Next.js rewrite and Cloudflare Worker
forward the complete `/api/v1` path. Server rendering uses the shared ServerRequest
client. Browser mutations use ClientRequest directly. Server actions are prohibited.

### Storage and accounting

The migration runner uses `@vouchington/postgres` to apply ordered SQL files under
`backend/data-stores/psql/migrations` and refresh the separate `views` directory.
After schema changes, run `bun run db:catalog` against the migrated database.
CI compares the resulting no-mistakes catalog with the committed snapshot.

Publish a petition post and its `petition_charities` rows in one transaction.
The deferred reference to the first charity ensures at least one beneficiary at commit.
Every pledge references both the petition and charity. One supporter can pledge once per
pair. Completion and pledge creation lock the same post to prevent late pledges.

- `GET /api/v1/accounting` reports global promises and ledger balances in USD cents as decimal strings.
  The paginated index retains financial records for moderated petitions and omits their titles.
- `GET /api/v1/accounting/:id` reports the petition total and each eligible charity’s subtotal,
  including charities without pledges. Public results omit supporter and card identifiers.

Only the local preview enables synthetic accounts and cards. It requires a disposable
database whose name begins with `voucha-tmp-` and listens on loopback. Valkey holds
the session for 24 hours. The pledges remain in PostgreSQL after the session expires.
Use a dedicated preview database and Valkey instance. There is no live card processing.

### Evidence and challenges

Sign in and open the petition to submit evidence. Staff review incoming evidence under
**Verification** and record a reason for each decision. Accepting an evidence submission
does not authorize collection. An authorized reviewer must separately approve completion.
Members can challenge an approval before an administrator requests collection. There is
no mandatory waiting period between approval and collection.

The same petition lock serializes pledges, approval, cancellation, challenges and the
collection request. Pending challenges block collection. Upholding a challenge reopens
the petition, subject to its original deadline, and preserves the earlier approval in
the challenge record. Reviewers cannot decide their own submissions. An administrator
must approve again or delegate approval before a reopened petition can be collected.

### Charity applications

Choose a charity topic and submit the registered name, US EIN, HTTPS website and private
supporting evidence. In **Staff → Charities**, review the evidence independently before
approving or give a reason for rejection. Applicants can correct and resubmit. An admin
cannot approve their own submission. Only approved identity details appear publicly.
This workflow does not query the IRS or verify a bank account.

Revoking verification stops new pledges to that charity. A previously approved topic
retains its EIN when applying again. The worker checks beneficiary verification and
petition visibility before claiming a job, including one already in the queue. Revocation
cannot recall an in-flight payment. Check **Staff → Payments** for held charges.

### Notifications and receipts

The private inbox lists replies and new followers. Unfollowing removes the notification,
and moderation hides affected content from the inbox. Members can mark individual items
as read. **My pledges** shows amounts, deadlines, settlement receipts and recorded refunds.
Sandbox receipts are not tax documents. The [operator guide](infra/README.md) covers
email delivery, uncertain outcomes and refund reconciliation.

### Staff and payments

Only administrators can approve completion by default. In the staff console an administrator
can grant that permission to staff or moderators, assign roles, suspend users, verify charities,
classify public figures and configure reviews. Staff can dismiss reports or hide reported content.
Only administrators can request collection. PostgreSQL records the request and GlideMQ delivers
the jobs through Valkey. Each charge is claimed before contacting the processor. An ambiguous
attempt remains blocked from automatic resubmission.

`GET /api/v1/payments/accounting/:id` separates pending, declined, uncertain and settled
amounts from deductions and balances for each charity. An unpaid pledge is never a settlement.
The sandbox worker reconciles settled refunds against the original Braintree sale.
Conflicting evidence appears under **Staff → Payments → Refund review**. Other fees,
disputes and payouts require verified reports through the operator import. There is no automated
charity disbursement or live gateway. Do not use these totals as evidence of real transfers.

### Sandbox infrastructure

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

### Verification

Run `bun run check` for TypeScript, no-mistakes, type-aware Oxlint, AST examples and scans,
dependency-cruiser, jscpd and Knip. Run `bun run coverage` for the backend and Worker
and `bun run links` for local Markdown links. CI uses Vouchington's Lychee workflow
for both internal links and external link warnings.

Build the API, worker and web preview. Stop all three processes before testing, then run `bunx --no-install playwright install chromium`
and `bun run e2e`. Playwright starts all three processes. Leave ports 3100 and 3200 available.

## License

This project uses the [Functional Source License, Version 1.1, MIT Future License](LICENSE)
(`FSL-1.1-MIT`), matching Vouchington. The license restricts competing uses.
Each published version also becomes available under the MIT license after two years.
