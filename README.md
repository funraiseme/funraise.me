# Conditional charity petitions

A supporter signs a petition by promising a donation if the target performs a specific action.
Each petition offers one or more charities. Supporters pick one beneficiary for each pledge.
They can pledge separately to another charity on the same petition. Every pledge on that
petition shares the same fulfillment condition.

The English and Spanish preview uses sample data. It does not collect real pledges or process payments.

## Following and reviews

Discussions and petitions are separate post feeds. People can also see pledges by accounts
they follow. The visibility of pledge amounts remains undecided. Reviews belong on eligible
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
2. Someone submits evidence that the target completed the action. Who can submit evidence
   and how supporters can challenge it remain open questions.
3. An administrator approves fulfillment and starts collection. A background worker charges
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

The target architecture is web-only. Next.js serves the site, `@jongleberry/api-server`
hosts the API, and GlideMQ runs background jobs. The deployment target is AWS Fargate.
Use `@vouchington/image-resize` for image processing. Keep petition and donation policies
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
bun run build:web
bun run start:preview-api
```

In another terminal, run `bun run start:web` and open port 3100 on localhost.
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

- `GET /api/v1/accounting` reports the global amount pledged in USD cents as a decimal string.
- `GET /api/v1/accounting/:id` reports the petition total and each eligible charity’s subtotal,
  including charities without pledges. Public results omit supporter and card identifiers.

Only the local preview enables synthetic accounts and cards. It requires a disposable
database whose name begins with `voucha-tmp-` and listens on loopback. Valkey holds
the session for 24 hours. The pledges remain in PostgreSQL after the session expires.
Use a dedicated preview database and Valkey instance. There is no live card processing.

Only administrators can approve completion by default. An administrator may grant
staff or moderators this permission in the store. Administrators alone can request
collection. The transaction records an outbox entry. No worker charges cards.
The preview API exposes no staff actions.
Authentication, admin screens, email delivery, payment processing, payouts, GlideMQ
dispatch and cloud deployment are outside this preview.

### Verification

Run `bun run check` for TypeScript, no-mistakes, type-aware Oxlint, AST examples and scans,
dependency-cruiser, jscpd and Knip. Run `bun run coverage` for the backend and Worker
and `bun run links` for local Markdown links. CI uses Vouchington's Lychee workflow
for both internal links and external link warnings.

Build the API and web preview. Stop both servers before testing, then run `bunx --no-install playwright install chromium`
and `bun run e2e`. Playwright starts both servers. Leave ports 3100 and 3200 available.
