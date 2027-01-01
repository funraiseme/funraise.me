# Conditional charity petitions

A supporter signs a petition by promising a donation if the target performs a specific action.
Each petition offers one or more charities. Supporters pick one beneficiary for each pledge.
They can pledge separately to another charity on the same petition. Every pledge on that
petition shares the same fulfillment condition.

The English and Spanish preview uses sample data. It does not collect real pledges or process payments.

When someone submits an existing open petition, we link to it. The topic, title,
fulfillment criteria, deadline and set of charities must match. Case and repeated
whitespace in text are ignored. Changing the charity selection creates a separate petition.
Repeated open reports by one person about the same post or reply share one review.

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

## Discovery and account privacy

Search covers discussions, petitions, public topics and verified charities. The sitemap
lists the latest 30 entries per category. Moderation and eligibility checks run before
serving search results or cached covers. Small S3 covers up to 128 KiB can stay in
Valkey for five minutes.

Public member profiles show authored petitions, discussions and visible replies.
The petitions tab totals all visible petitions by the creator, including those beyond
the current page. Fulfillment counts staff-approved completions. Each supporter counts
once across current pledges to any of those petitions. Settled donations are gross,
before fees, refunds, disputes and grants. Settlement conversion counts current
pledges with a settlement divided by all current pledges, including pending ones.
A pledge to each of two charities counts twice. The last 12 UTC calendar months
group these pledges by pledge date, including the current month. All-time charity
totals page independently in groups of 30. The summary uses one PostgreSQL snapshot
and reads 5,000 rows per page. Total work grows with the creator's public history.

Search can filter by topic category and order posts by newest or trending. Trending
counts distinct participants over seven days using up to 5,000 recent visible replies
and 5,000 recent active pledges. Suspended and closed accounts do not contribute.

Petition pages offer native sharing and a localized copy link. Milestones illustrate
pledge totals. Only staff approval and a separate collection request can start charging.
A supporter who chooses multiple charities counts once in the progress timeline.

Charity profiles link active petitions, eligible reviews and a downloadable public
report across petitions. The report separates commitments, pending collections,
declines, unresolved charges, settlements, deductions, grants and the remaining
balance. Only settled funds contribute to that balance. Hidden titles stay private even when transactions
remain in the totals.

Members can opt into deadline reminders and expiration emails separately. From Account,
export personal data in pages, clear the inbox or confirm deletion by email. Resolve
open financial obligations first. Deletion removes local payment credentials and
identifying account details. Public contributions, audit records and financial history
remain. The worker requests removal of vaulted sandbox cards and tracks outstanding requests. Contact an operator if a cleanup category
reaches the 100,000-record transaction limit.

## From pledge to grant

Before approval or expiry, a member can review and confirm a new amount or beneficiary.
The edit retains the original card and records a cancellation and replacement together.
If the pledge changed or the member already pledged to the destination charity, the
whole edit fails and the member can reload to see their current commitments.

The private funraiseme-infra repository owns staging preflight and release evidence.
The Terms page explains that approval can lead to immediate collection. There is no
mandatory challenge period. Staff can see charities due for review after 90 days.
An administrator can renew verification after checking eligibility. A reminder alone
does not revoke verification.

Funraise is the intended donation recipient. The supporter chooses the charity
for a subsequent grant from Funraise. A donation settlement and a grant payment
are separate events. Direct processing for a charity is a possible future model
and is outside the current implementation.

See [collection jobs](backend/queues/payments/README.md) for worker retries and reconciliation.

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
   chargebacks, grants paid and the remaining balance. Keep payment credentials and donor
   identifiers out of the public accounts.

## Processor eligibility

Before accepting live cards, obtain written processor confirmation for conditional,
delayed charges to Funraise and subsequent grants to donor-selected charities.
Review the [funds flow and approval questions](docs/PAYMENTS.md) with counsel and the
processor. Sandbox support alone does not establish eligibility.

- [Adyen supports unscheduled token payments](https://docs.adyen.com/online-payments/tokenization/make-token-payments).
  Its [business restrictions](https://www.adyen.com/legal/list-restricted-prohibited)
  classify crowdfunding as restricted for merchants and platforms.
- [Braintree supports unscheduled sales using vaulted cards](https://developer.paypal.com/braintree/docs/reference/request/transaction/sale/java).
  Its [US acceptable use policy](https://securepayments.paypal.com/us/legalhub/braintree/acceptable-use-policy?country.x=US&locale.x=en_US)
  prohibits aggregation. Ask Braintree to classify this grant model explicitly.

## Engineering

Web uses the shadcn New York style with zinc surfaces and emerald actions.
Keep shared buttons, badges and cards in `web/components/ui`, theme variables
in `web/app/style.css` and aliases in `web/components.json`. Use the local
Geist font and check keyboard focus and the collapsed menu in both languages.

The application is web-only. Next.js serves the site, `@jongleberry/api-server`
hosts the API, and GlideMQ runs background jobs. The deployment target is AWS Fargate.
The API uses `@vouchington/image-resize` for private S3 images. Keep petition and donation policies
here and contribute reusable runtime components to Vouchington Platform.

### Local preview

Use Bun 1.5, the Node.js version in `.nvmrc` for CLI dependencies, PostgreSQL 18 and Valkey. Start both data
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
- `GET /api/v1/accounting/months/YYYY-MM` groups all petitions by UTC month. New and canceled
  promises count in their respective months. Net change counts ledger movements by recording time.
  Download monthly or all-time totals as JSON from the public accounting page.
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

Independent pledges share a petition lock. Exclusive lifecycle changes serialize approval, cancellation, challenges and the
collection request. Pending challenges block collection. Upholding a challenge reopens
the petition, subject to its original deadline, and preserves the earlier approval in
the challenge record. Reviewers cannot decide their own submissions. An administrator
must approve again or delegate approval before a reopened petition can be collected.

### Charity applications

Choose a charity topic and submit the registered name, US EIN, HTTPS website and private
supporting evidence. In **Staff → Charities**, review the evidence independently before
approving or give a reason for rejection. Applicants can correct and resubmit. An admin
cannot approve their own submission. Only approved identity details appear publicly.
The [IRS registry check](docs/ELIGIBILITY.md) assists staff review. It cannot verify a bank account.

Revoking verification stops new pledges to that charity. A previously approved topic
retains its EIN when applying again. The worker checks beneficiary verification and
petition visibility before claiming a job, including one already in the queue. Revocation
cannot recall an in-flight payment. Check **Staff → Payments** for held charges.

### Notifications and receipts

The inbox shows private pledge updates in pages of 20. These include approval,
submitted, declined or unresolved collections, settlements, refunds and grants.
Clearing social notifications leaves these financial records available. When
the provider supplies expiry information, the inbox and account page prompt
donors to replace an expiring default card. Open pledges retain their own card
and reminder until the donor confirms a change.

The private inbox lists replies and new followers. Unfollowing removes the notification,
and moderation hides affected content from the inbox. Members can mark individual items
as read. **My pledges** shows amounts, deadlines, settlement receipts and recorded refunds.
Select a total to filter all pages by open commitment, upcoming or past deadline,
approved payment in progress, payment issue or receipt. Upcoming deadlines cover
the next 30 days and count toward open commitments. Receipt totals are gross.
The account page requests `overview=1` on the private pledge history endpoint.
The API reads the page and totals from one snapshot, scanning only that donor's
pledges in batches of 500. Each charity on a petition counts separately.

**Canceled or replaced** lists prior versions of the signed-in donor's pledges,
30 at a time. Editing a pledge archives the previous version, just like canceling
one. These versions were never charged and do not count toward current totals.
The history omits hidden petition titles and card information.

Members can download each settled receipt as a PDF in English or Spanish.
The browser creates it locally from the private payment record. Sandbox receipts
are not tax documents. Under **Active sessions**, members can end another session
or sign out everywhere. The list shows the newest 30 sessions and UTC expiry
times. Signing out everywhere also ends older sessions. The [operator guide](docs/PAYMENTS.md) covers
email delivery, uncertain outcomes and refund reconciliation.

### First administrator

An operator can initialize a new installation with the
[one-time provisioning command](VERIFICATION.md#first-administrator). It checks an
existing verified member, defaults to a dry run and records the assignment in the
private audit log. Subsequent grants and revocations require an independent
active administrator and an operator with database access. Provision two
administrators before reviewing grants or releasing holds. The public API
cannot assign the administrator role.

### Staff and payments

Staff can filter reports by post, inspect prior decisions and confirm dismissal
of up to 30 open reports together. If any case has already been resolved, the batch
is rolled back. Hiding content remains an individual decision.

If verification lapses for a beneficiary, the pledge form keeps the charity
visible and prevents new commitments to it. Staff see the affected charity names.
Collection requires every listed charity to be verified, even those with no pledges.
The dashboard excludes blocked petitions from the ready count.

Replacing the default card affects future pledges. In **My pledges**, donors can
confirm moving one eligible open pledge to that card. Approval, expiration, a changed
default or a canceled and recreated pledge invalidates a stale selection.

Donors can download a private annual JSON statement of settlements and refunds.
The public grant report shows movements and opening and closing balances per
beneficiary for one petition. Both use UTC calendar years. Preview data is synthetic,
current years are incomplete and these files are unsuitable for tax reporting.

Public accounting pages offer CSV alongside JSON for lifetime totals, petition and
charity breakdowns, annual grants, monthly movements and the current page of
charity balances. CSV uses stable English column names and integer USD cents.
The JSON report retains nested reconciliation details and pagination metadata.

The administrator overview links to outstanding evidence, moderation, charity,
collection, grant and payment review queues. It separates approved grants awaiting transfer from transfers awaiting
confirmation. It shows processor scan lag, open discrepancies and payment emails
unconfirmed for over 15 minutes. These emails also appear in payment review alerts.
Counts display 100+ above 100. The overview lists statement discrepancies
and flags statements older than 24 hours. Settled petitions without a registered statement are flagged for review.

Administrators can page through an append-only decision log covering moderation,
permissions and financial actions recorded since migration 0300. It stores operator and
subject identifiers or setting values without evidence text or payment credentials.
Select **Access history** to review administrator assignments, staff changes,
suspensions and restorations. Review retention before launch.

Only administrators can approve completion by default. In the staff console an administrator
can grant that permission to staff or moderators, assign roles, suspend users, verify charities,
classify public figures and configure reviews. Staff can dismiss reports or hide reported content.
Only administrators can request collection. PostgreSQL records the request and GlideMQ delivers
the jobs through Valkey. Each charge is claimed before contacting the processor. An ambiguous
attempt remains blocked from automatic resubmission. The sandbox worker looks up the
original order to recover missing transaction references. Administrators can investigate
[delayed payments and dispute holds](docs/PAYMENTS.md#investigate-a-payment-alert) in
**Staff → Payments → Review queue**.

`GET /api/v1/payments/accounting/:id` separates pending, declined, uncertain and settled
amounts from deductions and balances for each charity. An unpaid pledge is never a settlement.
The public petition JSON download includes `checks`. Sum each charity’s pledges
and compare with `totals.pledgedCents`. Subtract fees, refunds, disputes and payouts
from settlements and compare with `checks.ledgerBalanceCents`, the signed sum of
individual ledger movements. Sum `linkedGrantCents` and compare with payouts.
Each payout must also match the amount and charge of its linked approved grant.
A missing link (including a legacy payout) or an unequal amount increases
`grantMismatches`, even if the totals agree. The checks use a single snapshot
and are separate from the independent processor statement comparison.

The sandbox worker reconciles settled refunds against the original Braintree sale.
Two administrators can [review refund conflicts](docs/PAYMENTS.md#release-a-refund-hold)
and record missing verified credits in **Staff → Payments → Refund review**. Other fees,
disputes and payouts require verified reports through the operator import. See [statement monitoring](docs/RECONCILIATION.md) for the independent comparison.
[Grant allocations](docs/RECONCILIATION.md#review-grant-allocations) require a private
verification record and approval by a second administrator. Only an imported payment
changes the public grant total. There is no automated
charity disbursement or live gateway. Do not use these totals as evidence of real transfers.

See [build and verification](VERIFICATION.md) for the sandbox setup and test commands.
The [payment operations profile](docs/PERFORMANCE.md) describes the load tests.
The [Vouchington policy review](docs/POLICY-REVIEW.md) covers local rule differences.

## License

This project uses the [Functional Source License, Version 1.1, MIT Future License](LICENSE)
(`FSL-1.1-MIT`), matching Vouchington. The license restricts competing uses.
Each published version also becomes available under the MIT license after two years.
