# Collection jobs

GlideMQ delivers a charge ID. PostgreSQL determines the amount, beneficiary and vaulted
payment method. The queue name includes the database namespace and payment provider.
The provider lane limits concurrency to four jobs and starts to ten per second.
A ready charge must still pass the eligibility checks when claimed.

## Recovery

| Event                                          | Observable state                               | Recovery                                                                               | Duplicate protection                                             | Evidence                                                   |
| ---------------------------------------------- | ---------------------------------------------- | -------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | ---------------------------------------------------------- |
| Dispatch fails                                 | Ready with no enqueue timestamp                | The next dispatch sweep submits it again                                               | Stable job ID and charge ID                                      | Collection tests cover ready rows and a lost job           |
| Provider declines                              | Declined                                       | Leave the sale closed                                                                  | Only ready rows can be claimed                                   | Original-card test with two beneficiaries                  |
| Provider acts but recording the result fails   | Uncertain without a confirmed reference        | Look up the original order after five minutes, then independently verify the reference | The worker commits its claim before calling the provider         | Ambiguous-attempt test covers the resulting state          |
| Settlement commits but acknowledgement is lost | Settled with a ledger entry                    | A replay reads the existing result                                                     | Settlement identity and reference checks prevent a second credit | Repeated settlement and conflicting reference tests        |
| Reconciliation retries                         | Submitted with a reference                     | The sandbox sweep checks status, currency, amount and order                            | A lookup never initiates a sale                                  | Sandbox settlement test                                    |
| Delivery expires                               | Ready with a timestamp older than five minutes | Dispatch the same charge again                                                         | A claim never expires back to ready                              | Lost-job test advances the recorded enqueue time           |
| Worker exits                                   | Ready, submitted or uncertain                  | Resume dispatch, lookup or operator review according to state                          | The database claim survives worker restarts                      | Lost-job and ambiguous-attempt tests simulate these states |
| Job finishes                                   | GlideMQ removes the job                        | Read payment status from the ledger                                                    | Removal does not remove the charge                               | Collection and settlement tests                            |

See the [collection tests](../../services/payments/collection.test.mts),
[settlement tests](../../services/payments/settlement.test.mts),
[recovery tests](../../services/payments/recovery.test.mts),
[dispute tests](../../services/payments/disputes.test.mts) and
[operator guide](../../../infra/PAYMENTS.md). Tests use synthetic cards or a simulated provider.
They do not interrupt a live provider transaction.
