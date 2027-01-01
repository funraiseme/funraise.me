# Collection jobs

GlideMQ delivers a charge ID and trace context. PostgreSQL determines the amount, beneficiary and vaulted
payment method. The queue name includes the database namespace and payment provider.
The provider lane limits concurrency to four jobs and starts to ten per second.
GlideMQ checks delayed jobs every second to match that rate window.
A ready charge must still pass the eligibility checks when claimed.
If queue acceptance succeeds but acknowledgment is lost, the next dispatch
recognizes a worker claim as proof of delivery. Missing charge rows and ready
charges without a recorded enqueue keep the collection open for dispatch.
Dispatch completion is independent of settlement and reconciliation.

Each dispatch selects up to 100 jobs. It alternates new charges with ready
charges whose last delivery was over five minutes ago, oldest first in each
group. Either group can fill the batch when the other has fewer than 50 jobs.
The worker also checks payment emails and deadline reminders independently
every five seconds. It skips a tick only for a task still running and waits
for all active tasks on shutdown.

## Check the worker

The administrator overview shows waiting, active, delayed and retained failed
jobs from the last worker report. Reports arrive every minute and expire after
three minutes. A missing report means the backlog is unknown. Failed jobs can
leave the queue, so the latest failure time is retained separately for 24 hours.
No job payloads or exception details are copied into the dashboard.

The database counts pending dispatches, submitted charges and claims still
uncertain after five minutes. Check the [recovery guide](../../../docs/PAYMENTS.md)
before taking action. A worker failure alone never authorizes a new sale.

## Following a collection

The browser starts a trace per API call. Server-rendered requests share a trace per
render and log each outgoing span. The API returns `X-Trace-Id` and persists its
version 00 `traceparent` with collection approval. Each dispatch and worker attempt
creates a child span. Legacy jobs and malformed or missing contexts start new traces.
Trace IDs can come from callers and never control access, deduplication or accounting.

Select the web, API and worker log groups under `/funraise/staging/` in CloudWatch
Logs Insights and replace the example ID with the 32 lowercase hex digits from the response.

```text
fields @timestamp, service, spanId, parentId, status, elapsedMs
| filter event = "trace" and traceId = "0123456789abcdef0123456789abcdef"
| sort @timestamp asc
```

The web event marks dispatch. API spans report HTTP status or disconnect, and job
spans report execution outcomes. Check the ledger for settlement. Trace events omit
URLs, user identifiers, payment data and request or job bodies.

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
[operator guide](../../../docs/PAYMENTS.md). Tests use synthetic cards or a simulated provider.
They do not interrupt a live provider transaction.
