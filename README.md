# Conditional charity petitions

A supporter signs a petition by promising a donation if the target performs a specific action.
Each petition names one charity. Two petitions can request the same action for different charities.
Supporters choose which charity to back when they pledge.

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

Install Bun 1.5, Node.js 24 for CLI dependencies, and Lychee. From the repository root, run
`bun install --frozen-lockfile`, then `bun run build:web` and `bun run start:web`.
The preview listens on port 3100.

Run `bun run build:api` and launch `./dist/api` for the API on port 3200. The API uses
Bun's experimental ahead-of-time compiler. Next.js uses its own production build.
The Worker bundle from `bun run build:worker` routes requests under `/api/` to
`API_ORIGIN` and other requests to `WEB_ORIGIN`. Both must be HTTPS origins.

### Accounting and permissions

The API defaults to an empty in-memory SQLite database. Set `DATABASE_PATH` to retain
local data. This store is for development and cannot coordinate multiple Fargate tasks.
The preview does not connect to it. The API only exposes health and public pledge totals.

- `GET /accounting` reports card pledges in USD cents as a decimal string.
- `GET /accounting/:id` reports pledged cents and the charity for one petition.

The store accepts only an existing card reference belonging to the supporter.
Pledge totals represent promises. If the petition never succeeds, the card is never
charged. The localized confirmation email explains this condition. Card references
in tests are synthetic. The preview has no card processor connection.

Only administrators can approve completion by default. An administrator may grant
staff or moderators this permission in the store. Administrators alone can request
collection. The transaction records an outbox entry. No worker charges cards.
The role checks require a trusted actor ID, so there are no public mutation routes.
Authentication, admin screens, email delivery, payment processing, payouts, GlideMQ
dispatch and cloud deployment are outside this preview.

### Verification

Run `bun run check` for TypeScript, no-mistakes, type-aware Oxlint, AST examples and scans,
dependency-cruiser, jscpd and Knip. Run `bun run coverage` for the backend and Worker
and `bun run links` for local Markdown links. CI uses Vouchington's Lychee workflow
for both internal links and external link warnings.

Build the API and web preview, then run `bunx --no-install playwright install chromium`
and `bun run e2e`. Playwright starts both servers. Leave ports 3100 and 3200 available.
