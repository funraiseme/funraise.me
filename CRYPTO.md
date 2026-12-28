# Crypto deposits

Ask The Giving Block first. Its nonprofit integration reports both a deposit valuation and
the eventual payout. None of the providers below publicly confirms support for the full
arrangement. A supporter deposits crypto now, receives a nonwithdrawable dollar balance
and allocates it later to a petition benefiting a specific charity.

Before accepting funds, confirm in writing who owns the deposit, when a gift occurs,
who covers fees and conversion differences, and where unused funds go if a petition fails.

## Provider fit

- [The Giving Block](https://docs.thegivingblock.com/docs/webhook-notifications) describes
  `valueAtDonationTimeUSD` as an approximate pre-fee figure for display only. Reconcile
  `payoutAmount` and `payoutCurrency` separately before funding a balance.
- [BitPay](https://developer.bitpay.com/reference/invoices) marks an invoice complete when
  it credits the merchant account. Its [terms](https://www.bitpay.com/inc/legal/terms-of-use)
  cover contracted charities. Confirm eligibility for delayed allocation.
- [PayPal Pay with Crypto](https://developer.paypal.com/crypto/) offers US merchants
  one-time checkout through Orders v2. [Braintree's PayPal integration](https://developer.paypal.com/braintree/articles/guides/payment-methods/paypal/overview/)
  does not establish access to that product.
- [Adyen](https://www.adyen.com/legal/list-restricted-prohibited) restricts crowdfunding.
  Confirm both crypto acceptance and permission to maintain balances.

## Receipt and acknowledgment

Show the asset, quantity, deposit time, USD equivalent, valuation source and reference
on the payment receipt. Label estimates and show the actual credited dollars separately.
Avoid promising a tax deduction. If the charity receives crypto as a noncash gift,
its separate US charitable acknowledgment describes the property and omits its fair
market value. See [IRS Publication 561](https://www.irs.gov/publications/p561).
