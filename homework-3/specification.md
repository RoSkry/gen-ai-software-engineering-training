# Virtual Card Lifecycle: Specification

> Ingest the information from this file, implement the Low-Level Tasks, and generate the code that will satisfy the High and Mid-Level Objectives.

| | |
|---|---|
| **Version** | 1.2 (complete: sections 1–12, A-14 resolved) |
| **Date** | 2026-12-12 |
| **Plan** | [docs/PLAN.md](docs/PLAN.md) |
| **Agent rules** | [agents.md](agents.md) · [CLAUDE.md](CLAUDE.md) |

**Reading conventions**
- Requirements carry stable IDs: `MO-` objective, `NFR-` non-functional & policy, `IN-` implementation note, `EC-` edge case, `T-` task, `V-` verification item, `CP-` review checkpoint, `A-` assumption. IDs are never reused; a retired ID is marked *(withdrawn)*.
- **MUST**, **MUST NOT** and **SHOULD** are used as in RFC 2119.
- Money is written in major units for readability (e.g. EUR 1,000.00). The system stores and transmits it as integer minor units plus an ISO 4217 code (e.g. `100000` + `EUR`).
- All times are UTC. "Assumed target" marks a number chosen by the product team, not taken from a regulation; each one comes with its reason.

---

## 1. High-Level Objective

**Objective:** A KYC-verified cardholder can create and control virtual debit cards themselves: freeze and unfreeze, spending limits, transaction history. Every action is enforced at authorization time and recorded in a tamper-evident audit trail, and ops and compliance staff can search, review and approve sensitive actions under four-eyes control.

**Scope boundary:** This specification covers card-service, ops-console-api and audit-service on top of an existing external card processor. It excludes physical cards, the processor's authorization engine (balance, fraud scoring, network messaging), KYC onboarding, account funding, disputes, notification delivery, card expiry and renewal, cardholder-initiated closing of cards (closing is an ops action, MO-7), and any handling of full PAN or CVV (A-13).

---

## 2. Stakeholders

| Stakeholder | Goal | Main objectives |
|---|---|---|
| **Cardholder** (end-user, mobile/web app) | Get a usable card instantly, stop spending at once if something feels wrong, control their own spend, see accurate history | MO-1, MO-2, MO-3, MO-4 |
| **Ops agent** (maker) | Find a customer's card fast and act on support or fraud cases without seeing more data than the case needs | MO-5, MO-7 |
| **Ops supervisor / compliance officer** (checker) | Approve or reject sensitive actions with full context; no single person can perform a high-risk change alone | MO-7 |
| **Compliance & internal audit** | Get a complete, tamper-evident record of who did what, when and why, exportable for regulators and auditors | MO-2, MO-6 |
| **Fraud & risk** | Freeze cards quickly with a freeze the cardholder cannot lift; receive signals about abusive patterns | MO-2, MO-7 |
| **InfoSec / PCI QSA** | Keep PAN and CVV out of our systems, enforce least privilege and MFA, have evidence for PCI DSS controls | NFR-12, MO-6 |
| **Data Protection Officer** | Data minimisation, lawful retention, and erasure requests handled without breaking legal record-keeping | NFR-17 |
| **Card processor** (external system) | Receive consistent, idempotent status and control commands, and fast, signed answers from the authorization-decision webhook | MO-2, MO-3, MO-8 |

---

## 3. Mid-Level Objectives

Each objective states what is observably true in the world when it is met. The `V-` items it points to are defined in §9 Verification; the `EC-` items in §7 Edge Cases.

### MO-1: Card creation
A cardholder whose KYC status is `VERIFIED` and whose account is `ACTIVE` can create a virtual card with one request and use it straight away.
- The response returns the card in state `ACTIVE` with `card_id`, `last4`, `expiry_month`/`expiry_year`, currency and default limits. If the processor is slow, the card is `PENDING_ISSUE` and becomes `ACTIVE` without any further user action (EC-5).
- The card currency is the account's `home_currency`. Supported at launch: EUR, USD, GBP (assumed product scope).
- Default limits on a new card (assumed product values per currency): per-transaction 1,000.00 · daily 2,000.00 · monthly 5,000.00.
- Retrying the request with the same `Idempotency-Key` returns the same card. No customer ever has two cards from one logical request (EC-1, EC-2).
- A customer holds at most **5** non-closed cards (EC-3). Ineligible customers get no card and cause no processor call (EC-4).

**Verified by:** V-1, V-2, V-16, V-18, V-19 · **Assumes:** A-3, A-14

### MO-2: Freeze / unfreeze
A cardholder can freeze a card, and from the moment the freeze is acknowledged, no new purchase on that card is approved. Credits such as refunds are still approved (EC-35).
- After a 200 on `freeze`, every purchase decision our authorization-decision webhook makes is a decline with reason `CARD_FROZEN`; refunds and other credits are approved with `CREDIT_ALLOWED` (EC-35). This holds even while the processor status sync is still pending (EC-10).
- After a 200 on `unfreeze`, authorizations are evaluated normally again.
- A freeze carries a `freeze_source` (`USER`, `OPS`, `FRAUD` or `COMPLIANCE`). The cardholder can lift only a `USER` freeze (EC-9). Lifting an `OPS`, `FRAUD` or `COMPLIANCE` freeze requires maker-checker approval (MO-7).
- When the customer's account becomes `RESTRICTED` or `CLOSED`, every non-closed card of the customer is frozen with `freeze_source = COMPLIANCE`, which the cardholder cannot lift (EC-40, A-14). When the restriction is lifted the cards **stay frozen**: they are unfrozen only through maker-checker (EC-42). Duplicate and out-of-order events change nothing (EC-41), and a card that is still being issued is frozen the moment it activates (EC-43).
- Freezing a frozen card, or unfreezing an active one, is a no-op that succeeds (EC-8). A freeze always succeeds, whatever version the client holds. An unfreeze must name the current `version`, so a stale device can't undo a newer freeze (EC-7). A closed card rejects all commands (EC-12). A card still in `PENDING_ISSUE` rejects freeze and unfreeze with 409 `CARD_NOT_ACTIVE`, because the webhook already declines everything on it (EC-39).

**Verified by:** V-3, V-4, V-5, V-6, V-16, V-18, V-19, V-21 · **Assumes:** A-14

### MO-3: Spending limits
A cardholder can set per-transaction, daily and monthly limits on a card, and new authorizations respect them.
- Limits are integer minor units in the card currency. They must satisfy `0 < per_transaction ≤ daily ≤ monthly ≤ product ceiling`. Assumed ceilings: per-transaction 5,000.00 · daily 10,000.00 · monthly 25,000.00. An invalid set is rejected as a whole, with one error per offending field, and nothing is applied (EC-13, EC-14, EC-17).
- The per-transaction limit is enforced at once by the authorization-decision webhook. Daily and monthly limits are enforced by the processor's controls once propagated (NFR-4).
- Daily periods start at 00:00 UTC; monthly periods start at 00:00 UTC on the 1st. Every card and limits response includes `daily_resets_at` and `monthly_resets_at` as UTC instants, so the client can show the reset in the user's local time (EC-16).
- Raising a limit above the product ceiling is not possible for the cardholder; it is an ops action that needs maker-checker approval (MO-7).

**Verified by:** V-7, V-8, V-16, V-19 · **Assumes:** A-3

### MO-4: Transaction view
A cardholder can see their card's transactions, and what they see matches what the processor and ledger recorded.
- `GET /cards/{id}/transactions` returns pending and posted transactions, newest first. Each row has amount (minor units + currency), merchant name and category, status (`PENDING`, `POSTED`, `REVERSED`, `DECLINED`) and UTC timestamps.
- A pending authorization that later posts is the same row with its status updated and both amounts kept (EC-21). Reversals and refunds are separate rows linked to the original (EC-22).
- Pages are stable under concurrent inserts (EC-19). An empty card returns an empty list, not an error (EC-18).
- A cardholder can never see another customer's card or transactions; the response is 404 (EC-23).

**Verified by:** V-9, V-10, V-18, V-19 · **Assumes:** A-9

### MO-5: Ops search and card view
An ops user with the right role can find a customer's card and inspect it without seeing data they don't need.
- Search criteria: `customer_id`, `card_id`, `last4` + `expiry`, or customer email. A `last4` alone is rejected as too broad (EC-28).
- Results and the card view show masked data only: `last4`, state, `freeze_source`, limits, and state history with actors. There is no PAN, no CVV, and no customer address.
- Every search and every card view creates an audit record that names the ops user and the stated case reference.
- Access follows the role matrix: `ops_agent` can search, view and submit requests; `ops_supervisor` and `compliance_officer` can also approve; only `compliance_officer` can export audit data.

**Verified by:** V-11, V-12, V-19

### MO-6: Immutable audit trail
Every action that changes card state, and every ops read of customer card data, leaves exactly one audit record that cannot be silently altered or deleted.
- The record has: `audit_id`, `occurred_at` (UTC), actor (type + ID), action, target, `before`/`after` state, `result`, reason / case reference, `correlation_id`, `prev_hash` / `hash`.
- The record is written in the same database transaction as the business change (transactional outbox). If the record can't be written, the change doesn't happen (EC-27).
- Records are delivered to WORM storage, hash-chained, and verified daily. A broken chain raises an alert.
- Compliance officers can query by card, customer, actor, action and time range, and export results as CSV or JSON. The export itself is audited.
- Audit records identify people by ID only. After a GDPR erasure, the retained records still verify against the hash chain and no longer resolve to a natural person (NFR-17, EC-29).

**Verified by:** V-12, V-13, V-17, V-19, V-20 · **Assumes:** A-11

### MO-7: Maker-checker for sensitive ops actions
The following ops actions take effect only after a second authorised person approves them:
1. lifting an `OPS`, `FRAUD` or `COMPLIANCE` freeze,
2. closing a card,
3. setting limits above the product ceiling,
4. overriding the 5-card cap for a customer.
- The maker submits a request with a reason and case reference. A checker (`ops_supervisor` or `compliance_officer`) who is **not** the maker approves or rejects it (EC-24).
- An approved action is applied atomically, together with its audit record. If the target card changed after submission, the request becomes `STALE` and cannot be approved (EC-25).
- Requests not decided within 24 h become `EXPIRED`. Concurrent approvals apply exactly once (EC-26).
- Every request transition (submitted, approved, rejected, expired, stale, executed) is audited.

Placing an `OPS`/`FRAUD` freeze needs no approval: restricting a card is always allowed to a single person, so that fraud can be stopped at once. A `COMPLIANCE` freeze is placed only by the system, when the customer's account is restricted (MO-2, A-14); lifting it is allowed only while the account is `ACTIVE` again (EC-42).

**Verified by:** V-14, V-12, V-19, V-21 · **Assumes:** A-11, A-13, A-14

### MO-8: State consistency with the processor
The card state and limits we hold and the state at the processor converge, and any drift is found and corrected.
- Every state or limit change is synced to the processor. A sync not confirmed within 60 s raises an alert (NFR-3).
- A daily reconciliation job compares every non-closed card (state + limits) with the processor and records every difference as a drift record.
- Drift is healed toward the **more restrictive** state (e.g. we say `FROZEN`, the processor says `ACTIVE` → re-freeze at the processor) and raised to ops (EC-30). Drift never makes a card less restricted without a human decision.

**Verified by:** V-3, V-15, V-19

---

## 4. Non-Functional & Policy Requirements

The **Basis** column says where each number comes from. The numeric targets are sized against the traffic model of §10.1 (A-4). *Assumed target* means it was chosen by the product team, with the reason given. *Regulatory* means it is driven by a named rule; where a rule sets only a minimum, the target may be stricter and is marked as both.

| ID | Requirement | Target | Basis | Rationale |
|---|---|---|---|---|
| NFR-1 | Cardholder read latency (card detail, card list, transaction page) | p95 ≤ 300 ms, p99 ≤ 800 ms, server-side, at 200 req/s per instance | Assumed target | App screens feel instant under ~300 ms; the p99 leaves room for cold caches and GC pauses |
| NFR-2 | Cardholder write latency (create, freeze, unfreeze, limits), including the synchronous processor call | p95 ≤ 800 ms, p99 ≤ 2 s, measured with a healthy processor (card creation can take up to 3 s when the processor is slow, IN-12) | Assumed target | A processor round-trip is typically 200–600 ms; users accept about a second for a security action, but not more |
| NFR-3 | Freeze enforcement and processor sync | Enforcement at our webhook: immediate (every purchase decision made after the freeze commits is a decline; credits are approved, EC-35). Processor-side status sync: ≤ 5 s p99. Alert if a sync is pending > 60 s | Assumed target | Card networks send authorizations continuously, so the primary control must not wait for an async sync; the processor-side copy matters only during stand-in (EC-33) |
| NFR-4 | Limit propagation to processor controls | ≤ 30 s p99 after the 200 | Assumed target | Per-transaction limits are already enforced at once by the webhook; period limits are less urgent, but users expect the change to apply "now" |
| NFR-5 | Transaction freshness | A processor `transaction.*` / `authorization.*` event is visible in `GET /transactions` within 10 s p95, 30 s p99 | Assumed target | Users open the app right after paying at a till and expect to see the payment |
| NFR-6 | Pagination of lists (transactions, ops search, audit query) | Cursor-based; default 25, max 100 items per page; newest first; cursors signed and valid for 24 h | Assumed target | Fits a mobile screen, bounds DB cost per call, and a signed cursor cannot be forged to reach other data |
| NFR-7 | Rate limits | Per cardholder: 60 reads/min, 10 writes/min, 3 card creations per 24 h, 10 freeze/unfreeze toggles per card per 10 min (when exceeded, only unfreeze is rejected). Per ops user: 120 searches/min. Over the limit → 429 with `Retry-After`. **Freeze is exempt from every rate limit** (fail-safe). Every limit is a sliding window of the stated length | Assumed target | Well above normal use; blocks scripted abuse, card farming (EC-32) and data enumeration through ops search (EC-28) |
| NFR-8 | Availability (monthly) | Freeze and unfreeze endpoints 99.95 % · other cardholder APIs 99.9 % · ops console 99.5 % | Assumed target | Freeze is a security control and needs a higher target; the ops console is internal and has workarounds (the fraud team can freeze through the processor portal) (assumes A-6) |
| NFR-9 | Audit completeness and delivery | 100 % of state changes and ops reads have an audit record committed in the same transaction. Delivery to WORM ≤ 60 s p99, zero loss. Hash chain verified daily | Regulatory · PCI DSS v4.0 Req. 10.2 (audit logs of user activity) | Auditors and regulators expect complete, tamper-evident records; atomicity is the only way to say "complete" without exceptions (assumes A-1) |
| NFR-10 | Retention | Audit records: 7 years in WORM (Object Lock, compliance mode). Application logs: 90 days, PAN-free and CVV-free | Assumed target · regulatory floor: PCI DSS v4.0 Req. 10.5.1 (≥ 12 months of audit log, 3 months immediately available); EU AML Directive record-keeping (5 years after the business relationship ends) | 7 years covers both floors with margin and matches common EU finance practice (assumes A-1) |
| NFR-11 | Maker-checker timing | Requests expire after 24 h. Checker decision p95 ≤ 4 business hours (see Glossary; operational KPI, not enforced by the system) | Assumed target | Approvals that sit for days are a control weakness; a 4-hour turnaround is achievable for a staffed ops team |
| NFR-12 | Security of card data and access | No PAN or CVV in our services, databases, logs, events or traces; we store only the processor's card token and `last4`. TLS 1.2+ on every connection. Cardholders authenticate with OIDC tokens; ops staff with SSO + MFA. Role-based access per the MO-5 matrix | Regulatory · PCI DSS v4.0 Req. 3.3 (no sensitive authentication data after authorization), 3.4.1 (masking), 4.2.1 (strong cryptography in transit), 8.4 (MFA) | Keeping PAN out of our systems takes them out of most PCI DSS scope and removes the largest breach impact (assumes A-1) |
| NFR-13 | Reconciliation job | Full run over 1 M non-closed cards in ≤ 30 min; runs daily at 02:00 UTC; a failed run is retried once and alerts | Assumed target | Finishes well before the European business day; sized for the planned card base with 10× headroom over launch volume |
| NFR-14 | Idempotency | Every cardholder and ops write requires an `Idempotency-Key`. Keys are kept 24 h, scoped to the caller, and bound to a hash of the request body | Assumed target | Covers mobile retry windows and offline queues; binding to the body hash catches key reuse by mistake (EC-2) |
| NFR-15 | Authorization-decision webhook | Server time p99 ≤ 150 ms; processor timeout 1 s, after which stand-in applies; availability 99.99 % monthly; card state read from the primary database only (no cache, no replica) | Assumed target | Card networks allow about 2 s end to end and the processor needs most of it; 99.99 % keeps the stand-in risk window (EC-33) small |
| NFR-16 | Read-your-writes | After a 200 on create, freeze, unfreeze or limits, the same user's `GET /cards/{id}` returns the new state and `version` immediately: it is served from the primary, never from a replica or a stale cache | Assumed target | A user who has just frozen a card and still sees "active" loses trust, retries, or calls support at the worst moment |
| NFR-17 | Privacy and data minimisation | Our services hold only the personal data each purpose needs (`customer_id`; email only for ops search). Audit records hold IDs, not names. Erasure requests are completed within 30 days: personal data is pseudonymised, and records under legal retention are kept with a pseudonymous ID (EC-29) | Regulatory · GDPR Art. 5(1)(c) (data minimisation), Art. 12(3) (response within one month), Art. 17(3)(b) (retention for legal obligation) | Erasure and legal record-keeping conflict; pseudonymisation satisfies both, and minimisation shrinks what there is to erase (assumes A-1, A-12) |
| NFR-18 | Strong customer authentication for risk-raising actions | Card creation, unfreeze and limit increases need an SCA-verified session (step-up, valid for 5 minutes). Freeze and limit decreases need only a normal session | Regulatory · PSD2 Art. 97(1)(c) (SCA for remote actions that may imply a risk of fraud) | Actions that increase what a stolen session could spend need step-up; actions that reduce risk must never be slowed down (assumes A-1) |
| NFR-19 | Account-restriction freeze latency | When a customer's account becomes `RESTRICTED` or `CLOSED`, all non-closed cards of the customer are frozen (`COMPLIANCE`) within 30 s p99 of the event being published, consumer lag included. An alert fires when the consumer lag exceeds 60 s | Assumed target | A restricted account (for example a sanctions or fraud finding) must stop spending quickly, but the path is asynchronous, so the target is seconds, not zero (assumes A-14) |

---

## 5. Implementation Notes

Guardrails every task must follow. An implementer or agent **MUST NOT** deviate from these notes without first changing this section.

### 5.1 Money

**IN-1: Amount representation.**
- Every amount is a pair: `amount_minor` plus `currency`, e.g. `{ "amount_minor": 150000, "currency": "EUR" }` = EUR 1,500.00.
- `amount_minor` is a signed 64-bit integer and travels as a JSON integer. `currency` is an ISO 4217 alphabetic code.
- The minor-unit exponent comes from the ISO 4217 table: 2 for EUR, USD and GBP. It is never hard-coded as "÷ 100".
- Input with a fractional part, an exponent (`1.5e3`), a string value or a value outside `0 … 2^53−1` is rejected with 422 `VALIDATION_ERROR`, with one detail per field (EC-17).
- `float` and `double` **MUST NOT** appear in domain code, DB columns (`bigint` only), events or contracts.
- In Kotlin, money is the value class `Money(amountMinor: Long, currency: Currency)`. Arithmetic is allowed only within one currency; mixing currencies throws, because it is a programming error.
- The service does no rounding and no FX. Formatting for display is the client's job, using the exponent.

**IN-2: Transaction amounts.**
- `amount` is in the card currency. It is positive for debits (purchases) and negative for credits (refunds, reversals) (EC-22).
- `merchant_amount` keeps the original amount and currency reported by the processor when the merchant charged in another currency.
- When a pending authorization posts with a different amount, `authorized_amount` keeps the authorized value and `amount` becomes the posted value (EC-21).

### 5.2 Identifiers

**IN-3: Public ID format.**
- Every ID we expose is a type prefix + `_` + a UUIDv7 encoded in 26-character Crockford base32, e.g. `card_01jfz3k8q9w6t2v5x7y4b1n0c3`.
- Prefixes:

  | Prefix | Object |
  |---|---|
  | `card_` | card |
  | `txn_` | transaction |
  | `apr_` | approval request |
  | `aud_` | audit record |
  | `drf_` | drift record |
  | `pse_` | pseudonymous subject ID after erasure |

- `customer_id` is the opaque ID issued by customer-service and is passed through unchanged.
- An ID with the wrong prefix or a malformed body is treated as "not found" (404), never as a validation error, so that probing reveals nothing (EC-23).

**IN-4: What IDs MUST NOT expose.**
- Sequential or guessable IDs **MUST NOT** leave a service. Internal `bigint` primary keys are allowed for joins but never appear in an API, event, log line or error message.
- The processor's `card_token` is not an ID of ours. It is stored as `processor_card_token`, used only towards the processor, and never returned by the cardholder API.
- UUIDv7 reveals the creation time to the millisecond. This is accepted, because `created_at` is public anyway.

**IN-5: Correlation.**
- Every inbound request gets a `correlation_id`: the caller's `X-Correlation-Id` if it is a valid UUID, otherwise a new one.
- It is returned in the response header, propagated to the processor, Kafka headers and W3C `traceparent`, and written into every audit record and log line of that request.

### 5.3 Time

**IN-6: Timestamps.** *(assumes A-10)*
- Every timestamp in APIs, events and audit records is ISO 8601 UTC with a `Z` suffix and millisecond precision, e.g. `2026-12-12T21:30:00.123Z`. Input timestamps with any other offset are rejected (422).
- DB columns are `timestamptz`.
- Time comes from an injected `Clock`. Client-supplied times never drive state or period logic.
- Processor timestamps are converted to UTC on ingestion, and the raw value is kept in `processor_occurred_at`.
- Card expiry is `expiry_month` (1–12) and `expiry_year` (4 digits). It is not a timestamp.

**IN-7: Limit periods.**
- The daily period is `[00:00 UTC, next 00:00 UTC)`. The monthly period is `[00:00 UTC on the 1st, 00:00 UTC on the 1st of the next month)`.
- Each card and limits response includes `daily_resets_at` and `monthly_resets_at`, the next boundary as UTC instants. The client converts them to the user's local time (EC-16).
- A limit change applies to the period in which it commits.

### 5.4 Idempotency

**IN-8: Inbound idempotency (cardholder and ops writes).**
- Every `POST`, `PUT` and `PATCH` requires the `Idempotency-Key` header: 8–64 characters from `[A-Za-z0-9_-]`, typically a UUIDv4. Internal callers may use a public ID such as `apr_…` (T-28). A missing key → 400 `IDEMPOTENCY_KEY_REQUIRED`.
- Scope: the key is unique per `(actor_id, HTTP method, route template)`. The same key from another user is a different key.
- Stored: the key, a SHA-256 hash of the canonical request (path parameters + JSON body with sorted keys), the response status and body, and `created_at`. Retention is 24 h (NFR-14). The row is written in the **same DB transaction** as the business change.
- Same key + same hash after completion → the stored response is replayed with header `Idempotent-Replayed: true`. There is no new state change, no new audit record and no new step-up check (EC-1, EC-8).
- Same key + different hash → 409 `IDEMPOTENCY_KEY_REUSED`, not retryable (EC-2).
- Same key while the first request is still running → 409 `IDEMPOTENCY_REQUEST_IN_PROGRESS`, retryable with `Retry-After: 1`.
- Stored responses: all 2xx and the 4xx results of business rules. Not stored: 401 (including `STEP_UP_REQUIRED`), 429 and every 5xx. After those, the client retries with the **same** key once the cause is fixed.

**IN-9: Outbound idempotency and dedupe.**
- Every command to the processor carries a deterministic key `{card_id}:{command}:{version}`. Retries of the same command reuse it, so a retry can never double-apply.
- Async processor webhooks are deduplicated by the processor `event_id` (a unique constraint). A duplicate is acknowledged with 200 and ignored.

### 5.5 Error semantics

**IN-10: Error envelope.**
- Every non-2xx response has this body:
  ```json
  { "error": { "code": "LIMITS_INCONSISTENT", "message": "Daily limit must not exceed monthly limit.",
               "retryable": false, "correlation_id": "…",
               "details": [ { "field": "daily.amount_minor", "issue": "MUST_NOT_EXCEED_MONTHLY" } ] } }
  ```
- `code` is `UPPER_SNAKE_CASE`, part of the contract, and stable. `message` is for humans and **MUST NOT** be parsed.
- Responses **MUST NOT** contain stack traces, SQL, internal hostnames, processor raw error text or another customer's data.

**IN-11: Status codes and retryability.**

| Status | Codes | `retryable` |
|---|---|---|
| 400 | `MALFORMED_REQUEST` (unparseable JSON), `IDEMPOTENCY_KEY_REQUIRED`, `INVALID_CURSOR` | false |
| 401 | `UNAUTHENTICATED`, `STEP_UP_REQUIRED` (IN-21) | false (re-authenticate, then retry with the same key) |
| 403 | `FORBIDDEN` (role), `CUSTOMER_NOT_ELIGIBLE`, `FREEZE_NOT_USER_OWNED`, `SELF_APPROVAL_FORBIDDEN` | false |
| 404 | `NOT_FOUND`, also for resources owned by someone else | false |
| 409 | `VERSION_CONFLICT`, `IDEMPOTENCY_KEY_REUSED`, `CARD_CLOSED`, `APPROVAL_NOT_PENDING` | false (re-read first) |
| 409 | `IDEMPOTENCY_REQUEST_IN_PROGRESS` | true |
| 409 | `CARD_NOT_ACTIVE` (the card is still `PENDING_ISSUE`) | true (`Retry-After: 5`) |
| 422 | `VALIDATION_ERROR`, `LIMITS_INCONSISTENT`, `LIMIT_ABOVE_CEILING`, `CARD_LIMIT_REACHED`, `UNSUPPORTED_CURRENCY`, `SEARCH_TOO_BROAD` | false |
| 428 | `PRECONDITION_REQUIRED`: `If-Match` missing on unfreeze, limits or a maker-checker submission (IN-13). Never on freeze | false (re-read the card, then retry with its `version`) |
| 429 | `RATE_LIMITED`, with `Retry-After` | true |
| 500 / 503 | `INTERNAL_ERROR` / `SERVICE_UNAVAILABLE` | true |

- 400 is for a request that cannot be parsed. 422 is for a well-formed request that breaks a rule.
- Clients retry only when `retryable: true`. They use the same `Idempotency-Key`, exponential backoff with jitter (0.5 s, 1 s, 2 s), at most 3 attempts.
- The full catalogue with one example per code is produced in T-4.

**IN-12: Processor failures do not surface as errors.**
- If the processor is unavailable, a risk-reducing command (freeze, limit decrease) still succeeds once committed locally: 200 with `processor_sync: "PENDING"` (EC-10).
- Card creation returns **202** with state `PENDING_ISSUE` if issuance is not confirmed within 3 s (EC-5).
- A limit increase still commits locally and returns 200. The webhook enforces the per-transaction limit at once, and the period limits apply when the sync completes (NFR-4).
- No cardholder endpoint returns a processor error to the client.

### 5.6 Concurrency and state

**IN-13: Optimistic locking.**
- Each mutable aggregate (`cards`, `card_limits`, `approval_requests`) has a `version bigint`, incremented on every change. It is exposed as the `version` field and the `ETag: "v{n}"` header.
- Writes use `UPDATE … WHERE id = :id AND version = :expected`. Zero rows updated → 409 `VERSION_CONFLICT`.
- `If-Match` rules depend on whether a command loosens or tightens a control:

  | Command | `If-Match` | Missing | Stale |
  |---|---|---|---|
  | **Freeze** (tightens) | **never required; ignored if sent** | proceeds | proceeds |
  | **Unfreeze** (loosens) | **required** | 428 `PRECONDITION_REQUIRED` | 409 `VERSION_CONFLICT` |
  | `PUT /cards/{id}/limits` | **required** | 428 | 409 |
  | Every maker-checker submission | **required** (the request stores the version it was submitted against, EC-25) | 428 | 409 |

- Freeze is **fail-safe**: it must always succeed against the current state, however old the client's copy of the card is.
- Unfreeze must be based on the state the user actually saw. A stale device must not undo a freeze made a second ago from another device (EC-7). Every freeze that changes the card increments `version`, so an unfreeze carrying the pre-freeze version is rejected.
- All card commands take a row lock (`SELECT … FOR UPDATE`) and commit in order.
- A network call **MUST NOT** run inside a DB transaction. The processor sync runs after commit, via the outbox (IN-16). The one exception is card creation: the `PENDING_ISSUE` row is committed first, then the processor is called.

**IN-14: Card state machine.** *(assumes A-13)*
- The only allowed transitions:

  | From | To | Trigger |
  |---|---|---|
  | `PENDING_ISSUE` | `ACTIVE` | the processor confirms issuance |
  | `PENDING_ISSUE` | `CLOSED` | issuance fails permanently |
  | `ACTIVE` | `FROZEN` | freeze by the cardholder, ops or fraud |
  | `FROZEN` | `ACTIVE` | unfreeze, subject to `freeze_source` |
  | `ACTIVE` or `FROZEN` | `CLOSED` | maker-checker approval only |

- `CLOSED` is terminal (EC-12). Any other transition is a programming error (500 `INTERNAL_ERROR`). Endpoints check the state first and answer 409 `CARD_CLOSED` for a `CLOSED` card and 409 `CARD_NOT_ACTIVE` for a `PENDING_ISSUE` card (EC-39).
- `freeze_source` precedence is `COMPLIANCE > FRAUD > OPS > USER`. A freeze on an already frozen card raises the source to the higher of the two and never lowers it. A cardholder can unfreeze only when the source is `USER` (EC-9). `COMPLIANCE` is set only by the account-status consumer (IN-23); no public or ops endpoint can set it.
- When a freeze raises the source to `COMPLIANCE`, the source it replaces is kept in `prior_freeze_source` (null for a card that was `ACTIVE`). An approved `LIFT_FREEZE` on a `COMPLIANCE` freeze **restores** `prior_freeze_source` and keeps the card `FROZEN`; only when there is none does the card become `ACTIVE`. A restriction therefore never silently erases an earlier `USER`, `OPS` or `FRAUD` freeze (EC-42).

### 5.7 Card data: tokenisation and masking

**IN-15: PAN, CVV and logging rules.**
- Our services never receive, store, log or forward a PAN or CVV. The processor returns `card_token`, `last4`, `expiry_month` and `expiry_year`; nothing more is requested.
- Showing the full card number to its holder is done by the processor's reveal iframe and is out of scope.
- Defence in depth: inbound processor payloads pass a filter. It drops any field named `pan`, `card_number`, `cvv`, `cvc`, `track*` and raises a security alert.
- Logs pass a redaction filter that replaces any 13–19-digit sequence passing the Luhn check with `[REDACTED_PAN]` and increments a metric, which must stay at 0 (V-17).
- Display masking:

  | Data | Shown as |
  |---|---|
  | Card number | `•••• 1234` |
  | Email in ops search results | `j***@example.com`; shown in full only on the single card view, to roles allowed to see it |
  | Customer names and addresses | not shown in ops search results |

- Logs follow an **allowlist**. Request and response bodies of card, limits and webhook endpoints are never logged. These **MUST NOT** appear in any log: emails, names, bearer tokens, HMAC secrets, `processor_card_token`.

### 5.8 Audit writes

**IN-16: What is audited and how.**
- **Audited:**
  - every state-changing command from a cardholder, ops user, the system or the processor sync;
  - every maker-checker transition;
  - every ops read: search (including rejected `SEARCH_TOO_BROAD` attempts), card view, audit query, export;
  - security- and compliance-relevant denials: `ACCESS_DENIED`, `CUSTOMER_NOT_ELIGIBLE`, `FREEZE_NOT_USER_OWNED`, `SELF_APPROVAL_FORBIDDEN`, webhook signature rejections;
  - no-op commands, with `result = NO_CHANGE`;
  - stand-in reports (`STAND_IN`);
  - account-status effects: `ACCOUNT_RESTRICTION_APPLIED`, `ACCOUNT_RESTRICTION_LIFTED`, `ACCOUNT_STATUS_GAP` (IN-23).
- **Not audited:** cardholder reads of their own data and plain validation failures (422). These are covered by access logs and metrics.
- **How:** the audit row goes into `audit_outbox` in the **same DB transaction** as the state change, so there is no change without a record (EC-27). All three services connect to **one PostgreSQL database** (schemas `cards`, `ops`, `audit`) with a separate role per service, so a single transaction can change a service's own tables and insert into `audit.audit_outbox`; a service never writes another service's tables. A denial with no state change writes its row in its own transaction **before** the response is sent. If that insert fails, the request fails with 500 and is never reported as allowed or denied.
- **Content:**
  - fields per MO-6;
  - `before` and `after` hold only allowlisted fields (`state`, `freeze_source`, limits, `version`), never personal data;
  - actor types are `CARDHOLDER`, `OPS_USER`, `SYSTEM`, `PROCESSOR`, and ops actors are identified by their SSO employee ID;
  - ops commands require `reason` (10–500 characters) and `case_reference` (`CASE-` followed by 6 or more digits);
  - actions that passed step-up record `sca: { acr, auth_time }` as PSD2 evidence (NFR-18).
- **Authorization decisions** (IN-19) are not state changes. They are emitted asynchronously to `auth.decisions.v1` (Kafka, `acks=all`) so the decision path never waits on a write. Completeness is checked daily against the processor's `authorization.*` events (V-12).

**IN-17: Immutability.**
- Service DB roles have `INSERT` only on `audit_outbox`, with no `UPDATE` and no `DELETE`. Delivery state is tracked in a separate `audit_delivery` table. The only exception is the purge job of IN-18 (T-23): it runs under a separate role `audit_purge` that may `DELETE` only rows confirmed in `audit_delivery` more than 7 days ago.
- The relay assigns a per-service sequence number and computes `hash = SHA-256(prev_hash ‖ canonical_json(record))`.
- Records are written to the WORM bucket with Object Lock in compliance mode for 7 years (NFR-10). A daily verifier recomputes the chain (V-13).

### 5.9 Data retention

**IN-18: Retention schedule.** *(assumes A-8)* Purge jobs (T-5, T-23, T-32) run daily at 03:00 UTC, except the idempotency purge, which runs hourly. Each run writes one audit record with the counts it deleted.

| Data | Store | Retention | Note |
|---|---|---|---|
| Audit records | WORM bucket `audit-worm` | 7 years | NFR-10; not deletable before expiry, even by admins |
| `audit_outbox` rows | PostgreSQL | 7 days after confirmed delivery | |
| Cards (incl. closed) | PostgreSQL `cards` | 7 years after closure | Pseudonymised on erasure (NFR-17) |
| Approval requests | PostgreSQL `approval_requests` | 7 years | Control evidence |
| Transaction projection | PostgreSQL `transactions_view` | 24 months (user-visible history) | The ledger stays the system of record |
| Idempotency keys | PostgreSQL `idempotency_keys` | 24 hours | NFR-14 |
| Drift records | PostgreSQL `recon_drift` | 2 years | |
| Raw processor webhook payloads | object storage `webhook-raw` | 30 days | After the PAN filter; for debugging only |
| `audit_query_index` | PostgreSQL `audit` | 24 months | Convenience copy for query and export; the WORM bucket stays authoritative, older records are retrieved from it on request |
| `auth.decisions.v1` events | Kafka (7 days), then archive bucket `auth-decisions` | 24 months | Evidence for disputes and for the daily completeness check (V-12); assumed to match the transaction history |
| `processor_events` (dedupe) | PostgreSQL | 90 days | Longer than any processor retry window |
| `events_outbox` | PostgreSQL | 7 days after publication | |
| `cap_overrides` | PostgreSQL | 7 years | Control evidence, like approval requests |
| `cards.customer_account_status` | PostgreSQL | While the customer has a card; then as `cards` (7 years after the last closure) | Pseudonymised on erasure (NFR-17) |
| `ops.card_search_index` | PostgreSQL | Row deleted 90 days after the card is closed; email also deleted on erasure | Storage limitation (GDPR Art. 5(1)(e)) |
| Application logs / traces / metrics | logging stack | 90 days / 14 days / 13 months | PAN-free |

- **GDPR erasure (EC-29).** customer-service deletes the link between `customer_id` and the person. Our stores replace `customer_id` with a new `pse_` ID and delete the copy of the email address held in the ops search index. Audit records already contain only IDs, so they stay untouched and still verify.

### 5.10 Authorization-decision webhook

**IN-19: Contract.** *(assumes A-2, A-10)*
- **Endpoint:** `POST /internal/processor/auth-decisions` on a separate listener. It accepts only mTLS from the processor's certificate and is not routed through the public gateway.
- **Headers:**
  - `X-Processor-Timestamp`: Unix seconds;
  - `X-Processor-Request-Id`: unique per authorization attempt;
  - `X-Processor-Signature`: `v1=` + hex HMAC-SHA256 over `timestamp + "." + raw_body`.
- **Request body:**
  ```json
  { "request_id": "…", "card_token": "…", "type": "PURCHASE | REFUND | VERIFICATION",
    "billing_amount_minor": 4599, "billing_currency": "EUR",
    "merchant": { "name": "…", "mcc": "5812", "country": "DE" }, "occurred_at": "2026-12-12T21:30:00.123Z" }
  ```
  The billing amount is always in the card currency; the processor converts it.
- **Response (200):** `{ "request_id": "…", "decision": "APPROVE | DECLINE", "reason_code": "…", "card_version": 7 }`.
- **Checks, in order** (first failure wins):
  1. Signature invalid → 401.
  2. Timestamp more than 300 s from server time → 401.
  3. `request_id` already seen in the last 10 minutes (Redis `SET NX`, TTL 600 s) → 401 (EC-34). If Redis is unavailable, this check is skipped and a metric is emitted. Signature + timestamp already limit replay to 5 minutes, and a replay causes no state change.
  4. Card is looked up by token, on the **primary** DB (NFR-15):
     - unknown → `DECLINE CARD_NOT_FOUND`, with an alert;
     - `CLOSED` → `DECLINE CARD_CLOSED`;
     - `PENDING_ISSUE` → `DECLINE CARD_NOT_ACTIVE`.
  5. `REFUND` (a credit) → `APPROVE CREDIT_ALLOWED`, **even when the card is frozen**, so that a customer is never denied their money back.
  6. `FROZEN` → `DECLINE CARD_FROZEN`.
  7. `billing_amount_minor > per_transaction_limit` → `DECLINE PER_TXN_LIMIT_EXCEEDED`.
  8. Otherwise → `APPROVE CONTROLS_PASSED`. The processor still applies balance and fraud checks after this.
- **Behaviour on the decision path:** no DB writes and no synchronous audit write. The decision event is emitted asynchronously (IN-16). Internal deadline is 500 ms: if it is exceeded, return 503 at once rather than hold the processor's 1 s budget.

**IN-20: Stand-in and secrets.** *(assumes A-2)*
- On timeout or 5xx, the processor decides with its own copy of the card status and controls, kept current by the outbox-driven sync (NFR-3, NFR-4).
- Stand-in decisions arrive in `authorization.*` events with `stand_in: true` and are audited as `STAND_IN`. A stand-in **approval** on a card that is `FROZEN` locally raises a high-priority fraud alert and opens the runbook (EC-36).
- The HMAC secret lives in the secrets manager and is rotated every 90 days. During rotation, two secrets are valid and a signature is accepted if it matches either.

### 5.11 Step-up authentication (NFR-18)

**IN-21: When step-up is required.** *(assumes A-7)*

| Action | Step-up |
|---|---|
| Create card | **required** |
| Unfreeze (cardholder) | **required** |
| Change limits where **any** of the three limits increases vs. current (a mixed increase + decrease counts as an increase) | **required** |
| Change limits that only decrease or keep limits | not required |
| Freeze | not required (never slow down a risk-reducing action) |
| Reads | not required |

- A session is step-up-verified when the access token has `acr = "urn:psd2:sca"` and `now − auth_time ≤ 300 s`. identity-service issues these claims after an SCA challenge.
- If step-up is missing, the response is 401 `STEP_UP_REQUIRED` with `WWW-Authenticate: Bearer error="insufficient_user_authentication", acr_values="urn:psd2:sca", max_age=300`, following the OAuth 2.0 Step-Up Authentication Challenge Protocol (RFC 9470). The response is **not** stored against the idempotency key, so the client retries with the same key after step-up.
- Ops actions are not PSD2 payer actions. They are protected by SSO + MFA (NFR-12) and maker-checker (MO-7).

**IN-22: Request pipeline order.** Every cardholder write runs these steps in this order, so that results are deterministic:
1. Authenticate → 401.
2. Rate limit → 429. Freeze skips this step (fail-safe).
3. Resolve the resource and check ownership → 404.
4. Idempotency lookup: replay the stored response, or return 409.
5. Parse and validate → 400 / 422; a missing `If-Match` where IN-13 requires it → 428.
6. Step-up check → 401 `STEP_UP_REQUIRED`.
7. Business rules and version check (a stale `If-Match` → 409) → 403 / 409 / 422.
8. One transaction: state change + `audit_outbox` row + idempotency record.
9. Respond.
10. Processor sync, via the outbox.

Validation comes before step-up because whether a limit change is an increase can only be known from a valid payload. A replay (step 4) needs no new step-up, because the original action already passed one. A stale unfreeze without step-up therefore gets 401 before it can get 409; either way the card stays frozen.

### 5.12 Account-status events (A-14)

**IN-23: An account restriction freezes the customer's cards.** *(assumes A-14)*
- **Contract (existing, owned by customer-service, not built here):** topic `customer.account_status_changed.v1`, Avro, key `customer_id`, fields `event_id`, `customer_id`, `account_status` (`ACTIVE`, `RESTRICTED`, `CLOSED`), `status_version` (strictly increasing per customer), `occurred_at`. Delivery is at-least-once and ordered per customer.
- **Ordering and duplicates.** card-service stores the last applied `account_status` and `status_version` per customer in `cards.customer_account_status`. Each event is handled in one transaction that locks the customer's status row first and the cards second (always in this order, so it cannot deadlock with a cardholder command):

  | Event | Handling |
  |---|---|
  | `status_version` ≤ stored (duplicate or out of order) | Acknowledged and ignored. Counted in `account_status_event_ignored_total`; no state change, not audited |
  | `status_version` = stored + 1, or the first event for the customer | Applied |
  | `status_version` > stored + 1 (a gap: an event was missed) | The consumer reads the live status from customer-service and applies the **more restrictive** of the event and the live status (`CLOSED` > `RESTRICTED` > `ACTIVE`). It writes an `ACCOUNT_STATUS_GAP` audit record and raises a P2 alert for Compliance review |
  | Invalid (unknown status, missing field, schema error) | Sent to `customer.account_status_changed.v1.dlq`, P2 alert, nothing applied |

- **`RESTRICTED` or `CLOSED`.** In one transaction per customer: every `ACTIVE` card becomes `FROZEN` with `freeze_source = COMPLIANCE`; every `FROZEN` card with a lower source is raised to `COMPLIANCE` (the old source goes to `prior_freeze_source`, IN-14); `CLOSED` cards are untouched. A `PENDING_ISSUE` card is not touched now (the webhook already declines everything on it, EC-39); it is frozen at activation by `AccountHoldPolicy` (EC-43). Each changed card gets a history row, an audit record `ACCOUNT_RESTRICTION_APPLIED` (actor type `SYSTEM`, reason code `ACCOUNT_RESTRICTED` or `ACCOUNT_CLOSED`, `correlation_id` = `event_id`), an events-outbox row and a processor status sync (T-11). From the commit on, the webhook declines purchases `CARD_FROZEN`; refunds are still approved (EC-35).
- **`ACTIVE` (restriction lifted).** The stored status is updated and `ACCOUNT_RESTRICTION_LIFTED` is audited once per customer. **No card is unfrozen.** A P2 notification lists the customer's `COMPLIANCE`-frozen cards for ops. Unfreezing is a maker-checker `LIFT_FREEZE` (MO-7), accepted and executed only while the stored account status is `ACTIVE` (EC-42).
- **Fail-safe.** The consumer is a risk-reducing action like a freeze: it needs no `If-Match`, no step-up and no rate limit (IN-13). It is never behind a feature flag (§6.2).

---

## 6. Context

The system described here is hypothetical, but every item below is fixed for this specification: tasks refer to these names and paths and **MUST NOT** invent others. The stack is the one of A-5.

### 6.1 Beginning context (exists before any task starts)

**Environments:** `dev` (local Docker Compose), `staging` (connected to the processor **sandbox**), `prod`. CI runs on every pull request.

**Existing services**

| Service | What it offers us | Owner |
|---|---|---|
| `identity-service` | OIDC for cardholders: `sub` = `customer_id`, `acr` and `auth_time` claims, SCA step-up flow (IN-21). Corporate SSO with MFA for ops, with group claims `ops_agent`, `ops_supervisor`, `compliance_officer` | Identity team |
| `customer-service` | `GET /customers/{customer_id}` → `kyc_status` (`VERIFIED`, `PENDING`, `REJECTED`), `account_status` (`ACTIVE`, `RESTRICTED`, `CLOSED`), `home_currency`, `email`. Erasure event `customer.erased.v1` and account-status event `customer.account_status_changed.v1` on Kafka (key `customer_id`; fields `event_id`, `customer_id`, `account_status` = `ACTIVE`, `RESTRICTED` or `CLOSED`, `status_version` strictly increasing per customer, `occurred_at`). Both events already exist: they are dependencies, not built here (IN-23, A-14) | Customer team |
| `ledger-service` | System of record for balances and posted transactions; publishes `ledger.transaction.posted.v1` | Ledger team |
| API gateway | TLS termination, JWT validation, routing of `/v1/cards/**` and `/v1/ops/**` | Platform team |
| Card processor (external) | REST API `POST /cards`, `GET /cards/{token}`, `PATCH /cards/{token}/status`, `PUT /cards/{token}/controls`, with idempotency-key support. Async webhooks `authorization.*` and `transaction.*`. Synchronous authorization-decision webhook support (1 s timeout, stand-in on failure, IN-19/IN-20). Card reveal iframe (out of scope) | Vendor |

**Data stores and infrastructure**
- PostgreSQL 16: one database `virtualcards` on a cluster with a primary and two read replicas, one schema per service. The `cards`, `ops` and `audit` schemas do **not** exist yet.
- Kafka cluster with schema registry (Avro). Existing topics: `ledger.transaction.posted.v1`, `customer.erased.v1`, `customer.account_status_changed.v1`.
- Redis 7, used today for sessions by other teams.
- S3-compatible object storage with Object Lock support. No buckets for this feature yet.
- Secrets manager, OpenTelemetry collector with dashboards and alerting, and an OpenFeature-compatible feature-flag service.

**Repository** (`virtual-cards` monorepo, Kotlin 2 / Spring Boot 3 / JVM 21 / Gradle)
```
settings.gradle.kts            # includes services/*
build-logic/                   # shared Gradle conventions (ktlint, detekt, JaCoCo)
services/card-service/         # empty Spring Boot scaffold: Application.kt, application.yml, health endpoint
services/ops-console-api/      # empty scaffold
services/audit-service/        # empty scaffold
libs/                          # empty
contracts/                     # empty
docs/adr/                      # ADR template only
docker-compose.yml             # postgres, kafka, schema-registry, redis, minio
.github/workflows/ci.yml       # build + unit tests
```

**Not present:** any card, limit, transaction, approval or audit table; any processor client; any Kafka topic of this feature; any feature flag of this feature.

### 6.2 Ending context (exists after all tasks are done)

**Services and modules**

| Service | Modules / responsibilities |
|---|---|
| `card-service` | `cards/` (create, freeze, unfreeze, state machine, eligibility, pending-issue resolver), `limits/`, `transactions/` (projection + read API), `idempotency/` (wiring of `libs/idempotency`), `stepup/`, `processorclient/`, `processorsync/` (status and controls sync), `webhooks/` (async events), `authdecision/` (IN-19 on its own mTLS listener, stand-in monitor), `reconciliation/` (daily job + healer), `erasure/`, `accountstatus/` (consumer of `customer.account_status_changed.v1`, account hold, IN-23), `fraud/` (signals), `events/` (`cards.events.v1` publisher), `ops/` (internal endpoints used by ops-console-api) |
| `ops-console-api` | `security/` (roles, MFA), `search/`, `cardview/` (incl. ops freeze), `approvals/` (maker-checker submit, approve, reject, executor, expiry sweeper), `auditquery/` (query + export) |
| `audit-service` | `relay/` (outbox → Kafka `audit.events.v1` → WORM bucket, hash chaining, query index), `verify/` (daily chain verifier), `retention/` (outbox purge) |
| `libs/` | `money` (IN-1), `ids` (IN-3), `time` (IN-6, IN-7), `errors` (IN-10/IN-11), `audit-outbox` (IN-16; also writes `cards.events_outbox`), `log-redaction` (IN-15), `rate-limit` (NFR-7, Redis), `idempotency` (IN-8) |

**Database (PostgreSQL)**

| Schema.table | Key columns |
|---|---|
| `cards.cards` | `id`, `public_id`, `customer_id`, `processor_card_token`, `state`, `freeze_source`, `prior_freeze_source`, `last4`, `expiry_month`, `expiry_year`, `currency`, `processor_sync`, `processor_sync_since`, `synced_state_version`, `synced_limits_version`, `version`, `created_at`, `updated_at`, `closed_at` |
| `cards.card_limits` | `card_id`, `per_txn_minor`, `daily_minor`, `monthly_minor`, `version`, `updated_at` |
| `cards.card_state_history` | `card_id`, `from_state`, `to_state`, `freeze_source`, `actor_type`, `actor_id`, `occurred_at` |
| `cards.transactions_view` | `public_id`, `card_id`, `processor_txn_id` (unique), `status`, `amount_minor`, `authorized_amount_minor`, `currency`, `merchant_*`, `linked_txn_id`, `occurred_at`, `posted_at` |
| `cards.idempotency_keys` | `actor_id`, `method`, `route`, `key`, `request_hash`, `status`, `response_status`, `response_body`, `created_at` |
| `cards.processor_events` | `event_id` (unique), `received_at` (webhook dedupe) |
| `cards.events_outbox` | `id`, `topic`, `key`, `payload`, `created_at`, `published_at` (domain events for `cards.events.v1`, written in the same transaction as the change) |
| `cards.cap_overrides` | `customer_id`, `approval_id`, `granted_at`, `expires_at`, `consumed_card_id` (single-use, from an approved `OVERRIDE_CARD_CAP`) |
| `cards.customer_account_status` | `customer_id` (unique), `account_status`, `status_version`, `last_event_id`, `updated_at` (written only by the account-status consumer, IN-23) |
| `cards.recon_drift` | `public_id`, `card_id`, `field`, `ours`, `theirs`, `action_taken`, `detected_at`, `resolved_at` |
| `ops.card_search_index` | `card_public_id`, `customer_id`, `email_normalized`, `last4`, `expiry_month`, `expiry_year`, `state`, `freeze_source`, `updated_at` (built from `cards.events_outbox` events and customer-service; email deleted on erasure) |
| `ops.approval_requests` | `public_id`, `action`, `target_card_id`, `target_version`, `payload`, `maker_id`, `checker_id`, `status`, `reason`, `case_reference`, `expires_at`, `version`, `created_at`, `decided_at` |
| `audit.audit_outbox` / `audit.audit_delivery` | per IN-16/IN-17 (insert-only role grants) |
| `audit.audit_query_index` | read-optimised copy of audit records for query and export (T-25): `audit_id`, `occurred_at`, `actor_*`, `action`, `target_*`, `subject_id`, `result`, `correlation_id`, `case_reference`; written by the relay after the WORM write |

Migrations are Flyway scripts in `services/<service>/src/main/resources/db/migration/V{n}__{name}.sql`.

**Messaging and caches**
- Kafka topics:

  | Topic | Contents |
  |---|---|
  | `cards.events.v1` | card state and limit changes, for fraud and analytics |
  | `audit.events.v1` | audit records |
  | `auth.decisions.v1` | authorization decisions |
  | `fraud.signals.v1` | EC-31/EC-32 |
  | `customer.account_status_changed.v1.dlq` | invalid account-status events (EC-41) |

  All topics are Avro, with schemas in `contracts/events/`.
- Redis key spaces:

  | Key | Purpose |
  |---|---|
  | `rl:{actor_id}:{bucket}` | rate limits (NFR-7) |
  | `authreq:{request_id}` | webhook replay guard, TTL 600 s |

**Object storage**
- `audit-worm`: Object Lock in compliance mode, 7-year retention.
- `webhook-raw`: 30-day lifecycle.
- `auth-decisions`: archive of `auth.decisions.v1`, 24-month lifecycle.

**Contracts and tests**
```
contracts/card-api.v1.yaml         # OpenAPI 3.1, cardholder API
contracts/ops-api.v1.yaml          # OpenAPI 3.1, ops API (incl. internal card-service endpoints used by ops: search read API, ops-commands)
contracts/auth-decision.v1.yaml    # OpenAPI 3.1, processor → us webhook (IN-19)
contracts/errors.md                # error-code catalogue (T-4)
contracts/events/*.avsc
services/*/src/test/...            # unit + integration (Testcontainers) per service
tests/contract/                    # processor sandbox contract tests
tests/e2e/                         # end-to-end flows per MO
tests/load/*.js                    # k6 scripts (V-5, V-18)
fixtures/customers.json            # eligible, ineligible, at-cap, erased customers
fixtures/processor-webhooks/       # authorization/transaction samples incl. stand-in, reversal, partial post
fixtures/ledger/                   # ledger postings + expected transaction snapshot (V-9)
fixtures/recon/                    # seeded drift among 10,000 cards (V-15)
fixtures/customer-events/          # account-status events: restricted, duplicate, out-of-order, gap, invalid (V-21)
deploy/observability/              # dashboards and alert rules as code (T-33, T-35)
deploy/kafka-connect/              # S3 sink for auth.decisions.v1 (T-34)
```

**Feature flags** (rollout gates only)

| Flag | Default at go-live | Purpose |
|---|---|---|
| `cards.virtual.enabled` | off → cohort rollout | Shows the card features to a customer cohort |
| `cards.create.kill_switch` | off | Stops new card creation in an incident; existing cards are unaffected |
| `cards.limits.self_service.enabled` | on | Lets cardholders change their own limits |
| `cards.recon.auto_heal.enabled` | off for the first 14 days (report-only), then on | Allows reconciliation to fix drift automatically |
| `ops.audit_export.enabled` | on | Turns on audit export for compliance officers |

Controls are **never** behind a flag: audit writes, step-up, freeze enforcement, account-restriction freezing, maker-checker, PAN filtering and rate limits are always on, in every environment.

**Operations**
- Dashboards: freeze sync lag, webhook p99 and error rate, stand-in rate, audit delivery lag, drift count, 429 rate, step-up failure rate.
- Alerts are wired to on-call per NFR-3, NFR-9, NFR-13, NFR-15 and NFR-18.

**Documentation**
- `docs/runbooks/freeze-sync-failure.md`, `docs/runbooks/stand-in-approval-on-frozen-card.md`, `docs/runbooks/recon-drift.md`, `docs/runbooks/audit-chain-break.md`, `docs/runbooks/account-restriction-freeze.md`.
- ADRs in `docs/adr/`:
  - `0001-minor-units-money.md`
  - `0002-transactional-outbox-audit.md`
  - `0003-auth-decision-webhook.md`
  - `0004-step-up-rfc9470.md`

**Expected system state**
- Every card a customer holds exists both in `cards.cards` and at the processor, with matching state and limits. If not, there is an open `recon_drift` row and an alert.
- Every state change has exactly one audit record in `audit-worm`, and the hash chain verifies.

---

## 7. Edge Cases & Failure Modes

Each row states what the user sees, what the system does, and what it means for audit and compliance. "Not audited" always means the case is covered by metrics and access logs instead (IN-16). Task IDs refer to §8 Low-Level Tasks.

### 7.1 Edge case table

| EC | Scenario | Trigger | Expected user-visible behaviour | System behaviour | Audit / compliance implication | MO | Task(s) |
|---|---|---|---|---|---|---|---|
| EC-1 | Retry after client timeout | Client resends `POST /cards` with the same `Idempotency-Key` and body | The same card as the first attempt; never a second card | Stored response replayed with `Idempotent-Replayed: true`; no processor call (IN-8) | Exactly one `CARD_CREATED` record; the replay is not audited | MO-1 | T-5, T-8 |
| EC-2 | Idempotency key reused for another request | Same key, different body hash | 409 `IDEMPOTENCY_KEY_REUSED`, "request already used, start again" | No state change; nothing stored | Not audited; metric `idempotency_key_reused` (client bug signal) | MO-1 | T-5 |
| EC-3 | Card cap reached (A-3, A-13) | Customer already holds 5 non-closed cards | 422 `CARD_LIMIT_REACHED`, "contact support to close a card or raise the cap" | No processor call. Raising the cap is a maker-checker action (MO-7) | Not audited; metric by reason | MO-1, MO-7 | T-7, T-8 |
| EC-4 | Customer not eligible (A-14) | `kyc_status` ≠ `VERIFIED` or `account_status` ≠ `ACTIVE` | 403 `CUSTOMER_NOT_ELIGIBLE`, generic text (no KYC detail shown) | No processor call; eligibility read on every create, never cached | Audited (`CARD_CREATE_DENIED`, reason code): compliance evidence that restricted accounts got no card | MO-1 | T-7, T-8 |
| EC-5 | Processor slow or failing during issuance | No confirmation within 3 s, or processor 5xx | 202 with state `PENDING_ISSUE`; app shows "creating your card"; the card becomes `ACTIVE` without user action | Resolver looks up by the outbound idempotency key, with backoff, for up to 15 min. Then `CLOSED` (reason `ISSUANCE_FAILED`) and an alert. A card created late at the processor is closed there by reconciliation | `CARD_ISSUE_PENDING`, then `CARD_ACTIVATED` or `CARD_ISSUE_FAILED`; never two cards | MO-1, MO-8 | T-6, T-8, T-9, T-30 |
| EC-6 | Unsupported currency | The account's `home_currency` is not EUR, USD or GBP | 422 `UNSUPPORTED_CURRENCY` | No processor call | Not audited | MO-1 | T-7 |
| EC-7 | Stale device unfreezes after a newer freeze | An unfreeze prepared against an older version (queued offline, slow network, second device) arrives after the card was frozen again: card at `v6`, request carries `If-Match: "v4"` | The late unfreeze gets 409 `VERSION_CONFLICT`, "card state changed, refresh". The card stays **frozen**. An unfreeze without `If-Match` gets 428 | Freeze never checks the version; unfreeze must match the current version (IN-13). Row lock, so commands commit in order | Freeze audited; the rejected unfreeze is not a state change and is not audited (metric `unfreeze_version_conflict`) | MO-2 | T-1, T-10 |
| EC-8 | Repeated command | Freeze on a frozen card; unfreeze with the current version on an active card | 200, state unchanged | No-op; `version` unchanged. Exception: a freeze with a higher source (e.g. `FRAUD` over `USER`) raises `freeze_source` and is a real change | Audited with `result = NO_CHANGE` (or as a source escalation) | MO-2 | T-1, T-10 |
| EC-9 | Cardholder tries to lift a freeze that is not theirs | Unfreeze when `freeze_source` is `OPS`, `FRAUD` or `COMPLIANCE` | 403 `FREEZE_NOT_USER_OWNED`, "contact support" with the support number | No change; lifting needs maker-checker (MO-7) | Audited (denial); fraud sees the attempt in the card view | MO-2, MO-7 | T-1, T-10, T-36 |
| EC-10 | Processor status API down when freezing | `PATCH /status` times out or returns 5xx | 200 "frozen" at once; `processor_sync: "PENDING"` is not shown to the user | Committed locally; the webhook declines purchases `CARD_FROZEN` immediately; sync retried with backoff; alert if still pending after 60 s (NFR-3) | `CARD_FROZEN` audited at commit; `PROCESSOR_SYNC_CONFIRMED` audited when sync succeeds | MO-2, MO-8 | T-10, T-11, T-34 |
| EC-11 | Authorization racing a freeze | The webhook decided APPROVE before the freeze committed | The transaction appears as a normal purchase; it is not reversed | Ordering is by DB commit: the decision event's `card_version` is lower than the freeze version | Decision event plus freeze record prove the order for disputes | MO-2 | T-34, T-16 |
| EC-12 | Any command on a closed card | Freeze, unfreeze, limits or approval targeting a `CLOSED` card | 409 `CARD_CLOSED`; the app shows the card as closed, read-only | `CLOSED` is terminal; the webhook declines `CARD_CLOSED` | Not audited (no change); the transaction history stays visible | MO-2, MO-3 | T-1, T-10, T-14 |
| EC-13 | Invalid limit value | Negative, zero, or above the product ceiling | 422 `VALIDATION_ERROR` / `LIMIT_ABOVE_CEILING`, one detail per field; above the ceiling → "ask support for a higher limit" | The whole set is rejected; nothing applied | Not audited. Raising above the ceiling is a maker-checker request (audited) | MO-3, MO-7 | T-13 |
| EC-14 | Inconsistent limits | `per_transaction > daily` or `daily > monthly` | 422 `LIMITS_INCONSISTENT`, with the offending fields named | Nothing applied | Not audited | MO-3 | T-13 |
| EC-15 | Limit lowered below amount already spent | New daily limit is under today's spend | 200; the next purchase today is declined | Processor period controls decline further spend; nothing is reversed retroactively | `LIMITS_CHANGED` audited (before/after) | MO-3 | T-14 |
| EC-16 | Limit period seen in local time | A user in UTC+2 expects a reset at local midnight | The app shows "resets at 02:00" (03:00 in summer time), taken from `daily_resets_at` | Periods are always UTC (IN-7); the change applies to the period in which it commits | Documented product behaviour; no audit impact | MO-3 | T-3, T-14 |
| EC-17 | Amount not an integer of minor units | `150.5`, `"1500.00"`, `1.5e3` | 422 `VALIDATION_ERROR`, "amount must be a whole number of cents" | Rejected before any rule runs (IN-1) | Not audited | MO-3 | T-3, T-13 |
| EC-18 | Card with no transactions | New or unused card | 200, empty list with no `next_cursor`; the app shows "no transactions yet" | Not an error | Not audited | MO-4 | T-17 |
| EC-19 | New transactions arrive during paging | Insert between page 1 and page 2 | No duplicates and no gaps across pages; new items appear on refresh | Keyset cursor on `(occurred_at, public_id)`, newest first | Not audited | MO-4 | T-17 |
| EC-20 | Tampered or expired cursor | Edited cursor, or older than 24 h | 400 `INVALID_CURSOR`; the app reloads from page 1 | The cursor is HMAC-signed and bound to `card_id` and the user | Repeated tampering → security metric | MO-4 | T-17 |
| EC-21 | Pending authorization posts with a different amount | Tip, hotel or fuel pre-authorization, FX adjustment | One row: status `POSTED`, posted amount shown, authorized amount kept | Updated in place by `processor_txn_id` (IN-2) | Both amounts kept for disputes | MO-4 | T-16 |
| EC-22 | Reversal or refund | `transaction.reversed` / `refunded` event | A separate row with a negative amount, linked to the original | `linked_txn_id` set; the original row is not changed | Traceable chain for reconciliation with the ledger (V-9) | MO-4 | T-16 |
| EC-23 | Access to another customer's card | A cardholder uses a `card_id` they don't own, or a malformed ID | 404 `NOT_FOUND`, same as a non-existent card | Ownership checked before any other rule (IN-22) | Audited `ACCESS_DENIED` (possible enumeration) | MO-4, MO-1 | T-4, T-10, T-14, T-17 |
| EC-24 | Maker approves own request | Checker ID = maker ID | 403 `SELF_APPROVAL_FORBIDDEN` | Request stays `PENDING` | Audited; a four-eyes violation attempt shows in the compliance report | MO-7 | T-27 |
| EC-25 | Request expired or target changed | More than 24 h without a decision, or the card `version` ≠ `target_version` | Checker sees `EXPIRED` or `STALE`, cannot approve (409 `APPROVAL_NOT_PENDING`); maker must resubmit | Sweeper expires requests; the executor sends `If-Match: target_version` to card-service, which re-checks it inside its own transaction | Every transition audited | MO-7 | T-27, T-28, T-29 |
| EC-26 | Two checkers approve at once | Concurrent `approve` calls | One gets 200; the other gets 409 `APPROVAL_NOT_PENDING` | Optimistic lock on `approval_requests.version`; the action runs exactly once | One `APPROVED` + one `EXECUTED` record | MO-7 | T-27, T-28 |
| EC-27 | Audit write fails | `audit_outbox` insert fails (DB error) | 500 `INTERNAL_ERROR` (retryable) with "try again". For freeze, the app also shows the 24/7 support number | The whole transaction rolls back: no change without its record | Completeness guaranteed by design (NFR-9, V-12) | MO-6 | T-22 |
| EC-28 | Ops search too broad | `last4` only, or a pattern without a second criterion | 422 `SEARCH_TOO_BROAD`, "add a second criterion" | No query run; per-user volume over 120/min → 429, and a rolling-24 h volume above max(3 × the user's 28-day median daily search count, 100) → alert | Audited (rejected search, with the criteria used) | MO-5 | T-19, T-33 |
| EC-29 | GDPR erasure of a cardholder | `customer.erased.v1` received | The person is no longer findable in ops search | `customer_id` replaced by a `pse_` ID; email copy in the search index deleted; retained records kept (IN-18) | Retained under legal obligation (GDPR Art. 17(3)(b)); audit chain still verifies (V-20) | MO-6 | T-19, T-32 |
| EC-30 | Drift between us and the processor | Daily reconciliation finds a different state or limits | No user effect, or the card becomes more restricted (e.g. re-frozen) | Heal toward the **more restrictive** state; never loosen automatically. Report-only in the first 14 days (feature flag) | `recon_drift` row + `DRIFT_HEALED` audit record; ops alert | MO-8 | T-30, T-31 |
| EC-31 | Rapid freeze/unfreeze toggling | More than 10 toggles on one card in 10 min | **Freeze always works**; the extra unfreeze gets 429 `RATE_LIMITED` with `Retry-After` | `fraud.signals.v1` event `TOGGLE_ABUSE` | Fraud can apply a `FRAUD` freeze based on the signal | MO-2 | T-12 |
| EC-32 | Card farming (A-13) | More than 3 creation attempts in 24 h | 429 `RATE_LIMITED`, "try again tomorrow" | `fraud.signals.v1` event `CARD_FARMING` | Signal kept for fraud review | MO-1 | T-8, T-12 |
| EC-33 | Webhook timeout or 5xx | The webhook exceeds 1 s or returns 5xx (including our own 503 at the 500 ms deadline) | Usually none: the processor decides in stand-in | Processor uses its last-synced status and controls; reports `stand_in: true` in `authorization.*` | Each stand-in decision audited `STAND_IN`; the stand-in rate is on the dashboard. The frozen-card case is EC-36 | MO-2, MO-8 | T-34, T-15, T-33, T-35 |
| EC-34 | Forged or replayed webhook call | Bad signature, timestamp more than 300 s off, or repeated `request_id` | None (the processor applies stand-in) | 401; no decision made (IN-19) | Audited `WEBHOOK_REJECTED`; security alert (possible spoofing) | MO-2 | T-34 |
| EC-35 | Refund or credit on a frozen card (A-3) | A `REFUND` authorization arrives while the card is `FROZEN` | The refund appears in the history; the card stays frozen; no purchase is possible | Webhook returns `APPROVE CREDIT_ALLOWED` (IN-19 step 5). A **closed** card is still declined `CARD_CLOSED`, and the processor routes that credit to the account by its own rules | Decision event `CREDIT_ALLOWED`; customer is not denied their money (consumer-protection expectation) | MO-2, MO-4 | T-34, T-16 |
| EC-36 | **Residual risk:** stand-in approval on a locally frozen card | Freeze committed (`processor_sync = PENDING`) **and** the webhook unavailable at the same moment (outage or 503 at deadline) → stand-in uses the processor's stale `ACTIVE` | A purchase may be approved although the user froze the card; the user sees it in the history | P1 alert `StandInApprovalOnFrozenCard`. Runbook `docs/runbooks/stand-in-approval-on-frozen-card.md`: (1) force the status sync, (2) check webhook health, (3) fraud reviews every stand-in approval since the freeze, (4) support contacts the customer within 24 h | `STAND_IN` record with `local_state = FROZEN`, plus an incident record. **Accepted residual risk**, owned by the Head of Fraud. Both failures must coincide: bounded by NFR-15 (99.99 %) × NFR-3 (sync ≤ 5 s p99) | MO-2, MO-8 | T-35, T-11, T-15 |
| EC-37 | Step-up missing or expired | Create, unfreeze or any limit increase without `acr = urn:psd2:sca` within 300 s | 401 `STEP_UP_REQUIRED`; the app runs the SCA challenge and retries with the same `Idempotency-Key`. A freeze or limit decrease never asks for step-up | Not stored against the idempotency key (IN-8). A mixed increase + decrease counts as an increase (IN-21) | The successful retry is audited with `sca: { acr, auth_time }` (PSD2 evidence); failure rate alert (NFR-18) | MO-1, MO-2, MO-3 | T-8, T-10, T-14 |
| EC-38 | Card data appears in an inbound payload | Processor payload has a field named `pan`, `card_number`, `cvv`, `cvc` or `track*`, or a log line contains a Luhn-valid 13–19-digit number | None | Field dropped before persistence or logging; log value replaced with `[REDACTED_PAN]`; security alert | Metric must stay 0 (V-17); any hit is a PCI incident to triage | MO-6 | T-4, T-6, T-15 |
| EC-39 | Command on a card that is still being issued | Freeze or unfreeze on a card in `PENDING_ISSUE` (up to 15 min while the resolver runs, EC-5) | 409 `CARD_NOT_ACTIVE`, "your card is still being created", retryable; the app shows the card as "creating". Limits may still be set (accepted, synced on activation) | No state change. The webhook already declines every authorization on this card (`CARD_NOT_ACTIVE`), so the effect a freeze would have is already in place; nothing has been shown to the user that could be used | Not audited (no change) | MO-2 | T-1, T-10, T-14 |
| EC-40 | Account restricted or closed while cards exist (A-14) | `customer.account_status_changed.v1` with `RESTRICTED` or `CLOSED` | Every card of the customer shows "frozen by the bank" (`freeze_source = COMPLIANCE`); purchases are declined `CARD_FROZEN`, refunds are approved; the cardholder's unfreeze gets 403 `FREEZE_NOT_USER_OWNED` | One transaction per customer: every `ACTIVE` card is frozen, a lower `freeze_source` is raised to `COMPLIANCE`, `CLOSED` cards are untouched, the processor sync starts. Done within 30 s p99 (NFR-19). No `If-Match`, step-up or rate limit (IN-23) | `ACCOUNT_RESTRICTION_APPLIED` per card, actor `SYSTEM`, reason `ACCOUNT_RESTRICTED` or `ACCOUNT_CLOSED`, `correlation_id` = `event_id`: evidence that a restricted account could not keep spending | MO-2, MO-7 | T-36 |
| EC-41 | Duplicate, out-of-order, gap or invalid account-status event (A-14) | Same `event_id` twice; `status_version` ≤ the stored one; a version jump; unknown status or schema error | No visible effect | Duplicate or older version: acknowledged and ignored, so a late `ACTIVE` never unfreezes anything and a stale `RESTRICTED` never re-freezes after a newer `ACTIVE`. Gap: apply the more restrictive of the event and the live status from customer-service, P2 alert. Invalid: to the DLQ topic, P2 alert, nothing applied. Consumer lag above 60 s alerts (NFR-19) | Ignored events are counted, not audited. A gap is audited as `ACCOUNT_STATUS_GAP` for Compliance review. DLQ entries have an owner and a runbook | MO-2 | T-33, T-36 |
| EC-42 | Restriction lifted (A-14) | Event `ACTIVE` with a newer `status_version`; later a supervisor submits or approves `LIFT_FREEZE` on a `COMPLIANCE` freeze | Cards stay "frozen by the bank"; support sees that the restriction is lifted and gets the list of cards waiting for review | The stored status is updated and no card is unfrozen. `LIFT_FREEZE` on a `COMPLIANCE` freeze is accepted and executed only while the stored status is `ACTIVE`, otherwise 403 `CUSTOMER_NOT_ELIGIBLE`; a request made before a new restriction becomes `STALE`. It restores `prior_freeze_source`, so an earlier `FRAUD` freeze stays in force (IN-14) | `ACCOUNT_RESTRICTION_LIFTED` once per customer; the later unfreeze has the full maker-checker trail (maker, checker, reason, case reference) | MO-2, MO-7 | T-1, T-27, T-28, T-36 |
| EC-43 | Card still being issued while the account is restricted (A-14) | Card in `PENDING_ISSUE` when the event is processed, or created in the race just before the status was stored | The app shows "creating", then the card appears already frozen (`COMPLIANCE`) | The consumer skips `PENDING_ISSUE` cards (the webhook already declines everything on them, EC-39). The resolver asks `AccountHoldPolicy` and activates and freezes in one transaction. Creation reads eligibility on every create (EC-4) | `CARD_ACTIVATED` and `ACCOUNT_RESTRICTION_APPLIED` in the same transaction | MO-1, MO-2 | T-9, T-36 |

### 7.2 Expected behaviour in key flows

**Flow A: Freeze while the processor is down (EC-10, EC-33, EC-36)**
1. The cardholder taps "Freeze". The app sends the request with an `Idempotency-Key` and **no** `If-Match`. Freeze needs no step-up and is never rate-limited.
2. card-service locks the row, sets `FROZEN` / `freeze_source = USER` / `processor_sync = PENDING`, bumps `version`, and writes the `CARD_FROZEN` audit row, all in one transaction. It responds 200, and the app shows "Frozen".
3. Every authorization from now on reaches the webhook, which reads the primary DB and returns `DECLINE CARD_FROZEN`. A refund is still approved (EC-35).
4. The outbox worker retries `PATCH /status` at the processor. On success it sets `processor_sync = CONFIRMED` and audits it. If it is still pending after 60 s, on-call is alerted.
5. If the webhook is also unreachable during that window, the processor stands in with its stale `ACTIVE` copy. Any resulting approval triggers the P1 alert and runbook in EC-36. This is the one accepted residual risk.

**Flow B: Stale device tries to unfreeze (EC-7)**
1. The card is frozen (`v4`). The user taps "Unfreeze" on a tablet, completes step-up, and the request is queued while the tablet is offline (`If-Match: "v4"`).
2. On the phone, the user unfreezes (`v5`), sees a suspicious SMS, and freezes again at 10:00:00 (`v6`). The freeze sends no `If-Match` and succeeds at once.
3. At 10:00:01 the tablet reconnects and sends the queued unfreeze. card-service compares versions: 4 ≠ 6 → 409 `VERSION_CONFLICT`. The card **stays frozen**, and the tablet refreshes to show "Frozen".
4. An unfreeze without any `If-Match` gets 428. To unfreeze, the user must act on the current state (`v6`), with step-up. A freeze is never undone by a device that hasn't seen it.

**Flow C: Card creation with a slow processor and a retry (EC-1, EC-5, EC-37)**
1. The app sends `POST /cards` with an `Idempotency-Key` and gets 401 `STEP_UP_REQUIRED`. Nothing is stored for the key.
2. After SCA, the app retries with the **same** key. card-service checks eligibility, commits a `PENDING_ISSUE` card, calls the processor, and gets no answer within 3 s. It responds 202 `PENDING_ISSUE`.
3. The mobile connection drops and the app retries with the same key. It receives the stored 202 (`Idempotent-Replayed: true`), not a second card.
4. The resolver confirms the card at the processor (via the outbound idempotency key) and sets `ACTIVE`. The app polls `GET /cards/{id}` (read-your-writes, NFR-16) and shows the card.
5. Audit: `CARD_ISSUE_PENDING` → `CARD_ACTIVATED`, with `sca` evidence on the creation record.

**Flow D: Lifting a fraud freeze with maker-checker (EC-9, EC-24, EC-25, EC-26)**
1. The cardholder's unfreeze is rejected with `FREEZE_NOT_USER_OWNED`, and they call support.
2. Ops agent A reviews the case and submits "lift FRAUD freeze" with a reason, `CASE-104233` and `If-Match: "v9"`. The request is `PENDING`, expiring in 24 h.
3. A tries to approve it: 403 `SELF_APPROVAL_FORBIDDEN`, audited. Supervisor B approves.
4. The executor calls card-service's internal ops-command endpoint with `Idempotency-Key = apr_…` and `If-Match: "v9"`. card-service re-checks the version, unfreezes and writes its audit row in one transaction, and ops then marks the request `EXECUTED` with its own audit row. If ops crashes in between, the retry replays the stored result, so the action is applied exactly once. If the card had changed (e.g. a second fraud freeze), card-service answers 409, the request becomes `STALE`, and nothing is applied.
5. A second supervisor clicking "approve" at the same moment gets 409 `APPROVAL_NOT_PENDING`.

---

## 8. Low-Level Tasks

36 tasks, grouped by objective. Each one is a slice an implementer (or an AI agent) can finish and check off on its own. The stack is the one of A-5.

**How to read a task**
- The traceability line lists what the task serves and what proves it: `Serves` (MO) · `Applies` (IN / NFR rules it must follow) · `Covers` (EC) · `Verified by` (V, defined in §9) · `Depends on` (tasks that must be done first).
- The four questions of the template follow: the prompt to run, the files to create or update, the functions or classes, and the details.
- **Acceptance criteria** are checkboxes. A task is done only when every box can be ticked. Where a criterion proves a rule, it names the EC, NFR or V.
- Tasks are numbered by group, not by build order. Follow `Depends on`; a suggested order is at the end of this section.

**Path shorthand** (all paths are hypothetical but follow §6.2)
- `card/` = `services/card-service/src/main/kotlin/com/vcards/card/`, `ops/` = `services/ops-console-api/src/main/kotlin/com/vcards/ops/`, `audit/` = `services/audit-service/src/main/kotlin/com/vcards/audit/`
- `libs/<name>/` = `libs/<name>/src/main/kotlin/com/vcards/<name>/`
- Tests mirror the main tree under `src/test/kotlin/…`. Migrations live in `services/<service>/src/main/resources/db/migration/V<n>__<name>.sql`.

**Standing rules for every task** (not repeated below): follow `agents.md` and `CLAUDE.md`; no PAN, CVV, token or personal data in code, tests, fixtures or logs; money only as `Money`; time only from the injected `Clock`; every new endpoint is added to `contracts/*.yaml` in the same change.

### 8.1 Foundation (serves all objectives)

### T-1: Card domain model and state machine
**Serves:** MO-1, MO-2, MO-7 · **Applies:** IN-13, IN-14 · **Covers:** EC-7, EC-8, EC-9, EC-12, EC-39, EC-42 · **Verified by:** V-4, V-21 · **Depends on:** T-3

- **Prompt to run:** "Implement the `Card` aggregate and its state machine exactly as in spec IN-14. Pure Kotlin domain code, no Spring or DB imports. Every transition returns an event describing before and after, for audit."
- **Create / update:** `card/cards/domain/Card.kt`, `card/cards/domain/CardState.kt`, `card/cards/domain/FreezeSource.kt`, `card/cards/domain/CardStateMachine.kt`, `card/cards/domain/CardDecision.kt`
- **Functions / classes:** `Card.activate()`, `Card.freeze(source, actor)`, `Card.unfreeze(actor)`, `Card.liftCompliance(approvalId)`, `Card.close(approvalId)`, `FreezeSource.precedence`, sealed result `CardDecision` (`Changed(change)` | `NoChange` | `Rejected(reason)`).
- **Details:**
  - States and transitions are exactly the table in IN-14; anything else is `Rejected(ILLEGAL_TRANSITION)`. The endpoints translate a rejection on a `PENDING_ISSUE` card to 409 `CARD_NOT_ACTIVE` and on a `CLOSED` card to 409 `CARD_CLOSED` (EC-39, EC-12).
  - Source precedence is `COMPLIANCE > FRAUD > OPS > USER`. A freeze on a frozen card is `NoChange` unless it raises the source; it never lowers it. When `COMPLIANCE` replaces a lower source, that source is kept in `prior_freeze_source`; `liftCompliance(approvalId)` restores it (the card stays `FROZEN`) or, if there is none, makes the card `ACTIVE` (IN-14, EC-42).
  - Unfreeze by a cardholder is `Rejected(FREEZE_NOT_USER_OWNED)` unless the source is `USER`. Unfreeze by the maker-checker executor passes an approval ID instead.
  - `CLOSED` is terminal: every command is `Rejected(CARD_CLOSED)`.
  - Each `Changed` increments `version` by one. `NoChange` does not.
- **Acceptance criteria**
  - [ ] A test covers every (state × command) pair; each allowed transition matches IN-14 and each other pair is rejected.
  - [ ] Source precedence is tested for all 16 combinations of existing and requested source (EC-9), and a cardholder unfreeze is rejected for `OPS`, `FRAUD` and `COMPLIANCE`.
  - [ ] A `COMPLIANCE` freeze over a `FRAUD` freeze stores `prior_freeze_source = FRAUD`; `liftCompliance` returns the card to a `FRAUD` freeze, and from a `COMPLIANCE` freeze of a formerly `ACTIVE` card it returns `ACTIVE` (EC-42).
  - [ ] Repeating a freeze, or unfreezing an active card, returns `NoChange` and leaves `version` unchanged (EC-8).
  - [ ] No command is accepted on a `CLOSED` card (EC-12); freeze and unfreeze on a `PENDING_ISSUE` card are rejected as `CARD_NOT_ACTIVE` (EC-39).
  - [ ] Each `Changed` carries before/after limited to the allowlist in IN-16 (`state`, `freeze_source`, limits, `version`).
  - [ ] The `domain` package has no imports from `org.springframework`, `javax.persistence`, or any I/O library (checked by an ArchUnit test).

### T-2: Database migrations and repositories for cards, limits and state history
**Serves:** MO-1, MO-2, MO-3 · **Applies:** IN-3, IN-4, IN-6, IN-13, IN-17 · **Covers:** EC-7, EC-12 · **Verified by:** V-4, V-16 · **Depends on:** T-1, T-3

- **Prompt to run:** "Create the Flyway migrations and the repositories for `cards.cards`, `cards.card_limits` and `cards.card_state_history` as listed in spec §6.2. Optimistic locking with a `version` column. Money as `bigint`."
- **Create / update:** `services/card-service/src/main/resources/db/migration/V1__cards.sql`, `V2__card_limits.sql`, `V3__card_state_history.sql`; `card/cards/persistence/CardRepository.kt`, `CardLimitsRepository.kt`, `CardStateHistoryRepository.kt`
- **Functions / classes:** `CardRepository.findByPublicId(id)`, `findForUpdate(id)` (`SELECT … FOR UPDATE`), `updateWithVersion(card, expectedVersion)`, `countNonClosedByCustomer(customerId)`; `CardLimitsRepository.updateWithVersion(...)`.
- **Details:**
  - Columns per §6.2. Check constraints: `state` in the allowed set; `freeze_source` is one of `USER`, `OPS`, `FRAUD`, `COMPLIANCE` and non-null exactly when `state = 'FROZEN'`; `0 < per_txn_minor ≤ daily_minor ≤ monthly_minor`.
  - Unique indexes on `public_id` and `processor_card_token`. Index on `(customer_id, state)`.
  - The internal `bigint` key is never returned by any repository method used by controllers (IN-4).
  - `card_state_history` is insert-only for the service role (IN-17 pattern); no UPDATE or DELETE grant.
  - Repositories that serve `GET /cards/{id}` and every read inside a write path are bound to the primary DataSource (NFR-16).
- **Acceptance criteria**
  - [ ] Migrations apply to an empty PostgreSQL 16 (Testcontainers) and are repeatable in CI.
  - [ ] `updateWithVersion` with a stale version updates zero rows and the caller receives a version conflict (EC-7).
  - [ ] Inserting a `FROZEN` row without `freeze_source`, or an `ACTIVE` row with one, is rejected by the database.
  - [ ] Inserting limits where `per_txn > daily` or `daily > monthly` is rejected by the database.
  - [ ] An UPDATE or DELETE on `card_state_history` by the service role fails.
  - [ ] An integration test with an injected replica lag shows that `findByPublicId` used by the card read path never reads the replica (NFR-16).

### T-3: Money, identifier and time libraries
**Serves:** MO-1, MO-2, MO-3, MO-4, MO-5, MO-6, MO-7, MO-8 · **Applies:** IN-1, IN-2, IN-3, IN-4, IN-5, IN-6, IN-7 · **Covers:** EC-16, EC-17 · **Verified by:** V-7, V-8 · **Depends on:** none

- **Prompt to run:** "Create the shared libraries `money`, `ids` and a `Clock` abstraction as specified in IN-1 to IN-7. No floating point anywhere. Include JSON (de)serialisers that reject anything IN-1 forbids."
- **Create / update:** `libs/money/Money.kt`, `libs/money/Currency.kt`, `libs/money/MoneyJson.kt`, `libs/ids/PublicId.kt`, `libs/ids/IdPrefix.kt`, `libs/time/UtcClock.kt`, `libs/time/LimitPeriods.kt`
- **Functions / classes:** `Money(amountMinor: Long, currency: Currency)` with `plus`, `minus`, `compareTo` (same currency only); `Currency.exponent` from ISO 4217; `PublicId.generate(prefix)`, `PublicId.parse(prefix, text)`; `UtcClock.now()`; `LimitPeriods.dailyResetsAt(now)`, `monthlyResetsAt(now)`.
- **Details:**
  - `PublicId` is the prefix, `_`, and a UUIDv7 as 26-character Crockford base32. `parse` returns "not found" for a wrong prefix or malformed body, never a validation error (IN-3).
  - Timestamps are serialised as ISO 8601 UTC with `Z` and millisecond precision; input with another offset is rejected (IN-6).
  - `LimitPeriods` returns UTC instants: the next 00:00 UTC, and 00:00 UTC on the 1st of next month (IN-7).
- **Acceptance criteria**
  - [ ] Money JSON input `1.5`, `"1500"`, `1.5e3`, `-0.0` and a value above `2^53−1` is rejected with a per-field error (EC-17).
  - [ ] Adding two different currencies throws; there is no implicit conversion.
  - [ ] No `Double` or `Float` type exists in domain code, contracts or migrations (a detekt rule fails the build otherwise).
  - [ ] `PublicId.parse` of a wrong prefix, wrong length or invalid character returns "not found" (EC-23).
  - [ ] 10,000 generated IDs are unique and sort by creation time.
  - [ ] `LimitPeriods` is correct at 23:59:59.999Z, at the end of a 31-day month, at 31 December, and on 29 February (EC-16).
  - [ ] An offset time such as `2026-12-12T23:30:00+02:00` is rejected by the timestamp parser.

### T-4: Error envelope, error catalogue and PAN-safe log redaction
**Serves:** MO-1, MO-2, MO-3, MO-4, MO-5, MO-6, MO-7, MO-8 · **Applies:** IN-10, IN-11, IN-15, NFR-12 · **Covers:** EC-23, EC-38 · **Verified by:** V-17 · **Depends on:** none

- **Prompt to run:** "Create the `errors` and `log-redaction` libraries. Implement the error envelope and the status/retryable table of IN-11, the error catalogue document, a Logback converter that redacts Luhn-valid 13–19-digit numbers, and a payload filter that drops card-data fields."
- **Create / update:** `libs/errors/ApiError.kt`, `libs/errors/ErrorCode.kt`, `libs/errors/ErrorEnvelope.kt`, `libs/errors/GlobalExceptionHandler.kt`, `libs/log-redaction/PanRedactingConverter.kt`, `libs/log-redaction/PayloadPanFilter.kt`, `contracts/errors.md`
- **Functions / classes:** `ErrorCode` (enum with `httpStatus`, `retryable`), `GlobalExceptionHandler.handle(ex)`, `PanRedactingConverter.convert(event)`, `PayloadPanFilter.sanitise(json): Sanitised(json, droppedFields)`.
- **Details:**
  - Every code in IN-11 exists exactly once, with its status and `retryable` value. `contracts/errors.md` gives one JSON example per code.
  - Unknown exceptions become `INTERNAL_ERROR` with a fixed message; no stack trace, SQL, host name or raw processor text is ever returned.
  - Redaction replaces Luhn-valid 13–19-digit sequences with `[REDACTED_PAN]` and increments `pan_redactions_total`. `PayloadPanFilter` drops fields named `pan`, `card_number`, `cvv`, `cvc` and `track*`, at any depth, and reports the names it dropped.
  - Logging follows an allowlist of fields (IN-15). Request and response bodies of card, limits and webhook endpoints are never logged.
- **Acceptance criteria**
  - [ ] Every `ErrorCode` has a status, `retryable` flag and an example in `contracts/errors.md`; a test fails if one is missing.
  - [ ] A deliberately thrown `RuntimeException("jdbc:postgresql://db-1/cards password=…")` produces `INTERNAL_ERROR` and the response contains none of that text.
  - [ ] Log lines containing `4111111111111111` become `[REDACTED_PAN]`; a 16-digit number that fails Luhn is left unchanged (EC-38).
  - [ ] `PayloadPanFilter` removes `pan`, `cvv` and `track2` nested three levels deep and returns their names (EC-38).
  - [ ] A malformed or wrong-prefix ID yields `NOT_FOUND`, identical to an unknown ID (EC-23).
  - [ ] Every error response contains `correlation_id` (IN-5).
  - [ ] A test that enables request logging on the card endpoints and sends a body with every sensitive field name asserts that no body content reaches the log output.

### T-5: Idempotency middleware
**Serves:** MO-1, MO-2, MO-3 · **Applies:** IN-8, IN-22, NFR-14 · **Covers:** EC-1, EC-2 · **Verified by:** V-1 · **Depends on:** T-3, T-4

- **Prompt to run:** "Implement the inbound idempotency mechanism of IN-8 as a servlet filter and a service that participates in the business transaction. Include the migration and an hourly purge job."
- **Create / update:** `libs/idempotency/IdempotencyFilter.kt`, `libs/idempotency/IdempotencyService.kt`, `libs/idempotency/RequestHasher.kt`, `libs/idempotency/IdempotencyPurgeJob.kt`, `card/idempotency/IdempotencyConfig.kt` (wiring), `services/card-service/src/main/resources/db/migration/V4__idempotency_keys.sql` (ops-console-api gets its own table in T-27)
- **Functions / classes:** `IdempotencyService.begin(actorId, method, route, key, requestHash): Proceed | Replay(response) | Reused | InProgress`; `IdempotencyService.complete(…, status, body)` (same transaction as the business change); `RequestHasher.hash(pathParams, jsonBody)`.
- **Details:**
  - Key format 8–64 characters of `[A-Za-z0-9-]`; a missing key on POST/PUT/PATCH → 400 `IDEMPOTENCY_KEY_REQUIRED`.
  - The hash is SHA-256 over path parameters and the JSON body with sorted keys.
  - The completed response is stored in the same transaction as the business change. Responses stored: all 2xx and business-rule 4xx. Not stored: 401 (including `STEP_UP_REQUIRED`), 429 and 5xx.
  - A replay returns the stored response with `Idempotent-Replayed: true` and causes no state change, no audit record and no step-up check.
  - A key older than 24 h is treated as absent by lookups even if the purge has not removed it yet (NFR-14).
- **Acceptance criteria**
  - [ ] Two sequential requests with the same key and body return the same body; exactly one state change and one audit record exist (EC-1).
  - [ ] Same key, different body → 409 `IDEMPOTENCY_KEY_REUSED` and nothing is stored (EC-2).
  - [ ] Two concurrent requests with the same key: one proceeds, the other gets 409 `IDEMPOTENCY_REQUEST_IN_PROGRESS` with `Retry-After: 1`.
  - [ ] The same key from two different users does not collide.
  - [ ] A 401, 429 and 500 response leaves no stored record, and a retry with the same key proceeds.
  - [ ] The hourly purge job removes rows older than 24 h and keeps newer ones; a key of 24 h 01 min that is still in the table is ignored by lookups.
  - [ ] A killed transaction (simulated crash after the business write, before commit) leaves neither a state change nor a stored key.

### T-6: Processor client
**Serves:** MO-1, MO-2, MO-3, MO-8 · **Applies:** IN-9, IN-12, IN-15, NFR-2, NFR-12 · **Covers:** EC-5, EC-10, EC-38 · **Verified by:** V-1, V-3, V-17 · **Depends on:** T-3, T-4 · **Assumes:** A-2

- **Prompt to run:** "Implement the processor client for `POST /cards`, `GET /cards/{token}`, `PATCH /cards/{token}/status` and `PUT /cards/{token}/controls` with timeouts, retries, a circuit breaker and deterministic outbound idempotency keys (IN-9). Only token, last4 and expiry may be read from responses."
- **Create / update:** `card/processorclient/ProcessorClient.kt`, `card/processorclient/HttpProcessorClient.kt`, `card/processorclient/ProcessorResilience.kt`, `card/processorclient/ProcessorModels.kt`, `tests/contract/processor-sandbox/*.kt`, `fixtures/processor-webhooks/`
- **Functions / classes:** `createCard(cmd)`, `findByIdempotencyKey(key)`, `setStatus(token, status, key)`, `setControls(token, limits, key)`, `outboundKey(cardId, command, version)`.
- **Details:**
  - Outbound key `{card_id}:{command}:{version}`; retries reuse it, so a retry can never apply a command twice.
  - Timeouts: connect 500 ms; read 2 s for status and controls; 3 s budget for card creation (IN-12). Retries: at most 3, exponential backoff with jitter, only for idempotent calls and only on timeouts or 5xx. Circuit breaker: opens after 5 consecutive failures, half-open after 30 s, closes after 3 successful probe calls.
  - Responses pass through `PayloadPanFilter` and are mapped to the three allowed fields; unknown fields are ignored and never stored. Raw error text from the processor is never returned to callers.
  - Errors are mapped to `ProcessorUnavailable` or `ProcessorRejected(reason)`; callers decide what the user sees (IN-12).
- **Acceptance criteria**
  - [ ] Against a WireMock processor: a timeout then success results in exactly one effective command, with the same outbound key on both attempts.
  - [ ] After 5 consecutive failures the circuit opens and calls fail fast; after 30 s it lets probe calls through and closes after 3 successes.
  - [ ] A sandbox response containing `pan` and `cvv` fields never reaches the domain or the log (EC-38, V-17).
  - [ ] The creation call returns `ProcessorUnavailable` within 3 s even if the processor hangs (EC-5).
  - [ ] `findByIdempotencyKey` returns the existing card after a lost response, so the resolver can finish issuance (EC-5).
  - [ ] Contract tests against the processor sandbox pass in CI (staging profile).

### 8.2 MO-1: Card creation

### T-7: Eligibility and card-cap policy
**Serves:** MO-1, MO-7 · **Applies:** IN-10, IN-11, IN-12 · **Covers:** EC-3, EC-4, EC-6 · **Verified by:** V-2 · **Depends on:** T-1, T-2, T-4, T-22 · **Assumes:** A-14

- **Prompt to run:** "Implement the customer eligibility check against customer-service and the 5-card cap. The cap must hold under concurrent creation. No caching of eligibility."
- **Create / update:** `card/cards/eligibility/CustomerClient.kt`, `card/cards/eligibility/EligibilityPolicy.kt`, `card/cards/eligibility/CardCapPolicy.kt`, `fixtures/customers.json`
- **Functions / classes:** `CustomerClient.get(customerId)`, `EligibilityPolicy.check(customer): Eligible | Ineligible(reason)`, `CardCapPolicy.assertBelowCap(customerId)` (consults and consumes an unexpired entry of `cards.cap_overrides`), `SupportedCurrencies.contains(currency)`.
- **Details:**
  - Eligible means `kyc_status = VERIFIED` and `account_status = ACTIVE`. Supported currencies: EUR, USD, GBP.
  - The cap counts non-closed cards under `pg_advisory_xact_lock(hashtext(customer_id))`, held until the create transaction commits.
  - An approved override (MO-7, T-28) is a single-use entry in `cards.cap_overrides` (valid 7 days). It is consumed in the same transaction as the card creation, and its approval ID is recorded in the audit row.
  - If customer-service times out or fails, the check fails closed: 503 `SERVICE_UNAVAILABLE`, no card and no processor call.
  - The customer sees a generic message; the KYC reason code goes only to the audit row.
- **Acceptance criteria**
  - [ ] A customer with `kyc_status = PENDING`, and one with `account_status = RESTRICTED`, both get 403 `CUSTOMER_NOT_ELIGIBLE`, and no processor call is made (EC-4).
  - [ ] Each denial writes an audit record `CARD_CREATE_DENIED` with the reason code (EC-4, IN-16).
  - [ ] With 4 open cards and 5 concurrent create attempts, exactly one succeeds and the rest get 422 `CARD_LIMIT_REACHED` (EC-3).
  - [ ] A closed card does not count toward the cap.
  - [ ] An account in CHF gets 422 `UNSUPPORTED_CURRENCY` with the offending field named (EC-6).
  - [ ] A customer-service timeout gives 503, no card row and no processor call.
  - [ ] A cap-override entry allows exactly one extra card, is consumed in the creation transaction and is recorded in the audit row; an expired entry (older than 7 days) has no effect.

### T-8: `POST /v1/cards` (create a card) with step-up
**Serves:** MO-1 · **Applies:** IN-8, IN-12, IN-13, IN-21, IN-22, NFR-2, NFR-7, NFR-16, NFR-18 · **Covers:** EC-1, EC-3, EC-4, EC-5, EC-32, EC-37 · **Verified by:** V-1, V-2, V-16 · **Depends on:** T-1, T-2, T-3, T-5, T-6, T-7, T-12, T-22 · **Assumes:** A-7

- **Prompt to run:** "Implement `POST /v1/cards` following the request pipeline of IN-22. Include the step-up guard of IN-21, which is reused by T-10 and T-14. Commit a `PENDING_ISSUE` card first, then call the processor with a 3 s budget."
- **Create / update:** `card/cards/api/CardController.kt`, `card/cards/CreateCardService.kt`, `card/stepup/StepUpGuard.kt`, `card/stepup/StepUpChallenge.kt`, `contracts/card-api.v1.yaml`
- **Functions / classes:** `CardController.create(...)`, `CreateCardService.create(customerId, key)`, `StepUpGuard.require(token, maxAge = 300 s)`, `StepUpChallenge.header()`.
- **Details:**
  - Steps in order: authenticate, rate limit (T-12), ownership, idempotency (T-5), validation, step-up, eligibility and cap (T-7), then one transaction: card row, limits row (defaults 100000 / 200000 / 500000 minor units for 2-exponent currencies), state history, audit record `CARD_CREATED` with `sca: { acr, auth_time }`, outbox events, idempotency record.
  - After commit, call the processor (T-6). Success → `ACTIVE`, 201. Not confirmed within 3 s → 202 with `PENDING_ISSUE` (IN-12), and the resolver (T-9) takes over.
  - Response: `card_id`, `state`, `last4`, `expiry_month`, `expiry_year`, `currency`, limits, `daily_resets_at`, `monthly_resets_at`, `version`; `ETag: "v1"`. Never the processor token or internal ID.
  - More than 3 creations in 24 h → 429 and a `CARD_FARMING` fraud signal (T-12).
- **Acceptance criteria**
  - [ ] **Step-up (NFR-18):** a request without `acr = urn:psd2:sca`, or with `auth_time` older than 300 s, gets 401 `STEP_UP_REQUIRED` with a `WWW-Authenticate` header carrying `error="insufficient_user_authentication"`, `acr_values` and `max_age=300`; no card row, no processor call, and nothing stored for the idempotency key (EC-37).
  - [ ] **Step-up retry:** the same request retried with the same `Idempotency-Key` after step-up creates the card; the audit record carries the `sca` evidence.
  - [ ] Happy path: 201 with state `ACTIVE` and the response fields above; an immediate `GET /v1/cards/{id}` returns the same state and `version` (NFR-16, V-16).
  - [ ] A processor that does not answer within 3 s gives 202 `PENDING_ISSUE`; a retry with the same key replays the stored 202 and creates no second card (EC-1, EC-5).
  - [ ] An ineligible customer gets 403 and no processor call (EC-4); a customer at the cap gets 422 (EC-3).
  - [ ] The 4th creation within 24 h gets 429 with `Retry-After` and a `CARD_FARMING` signal is published (EC-32).
  - [ ] Latency p95 ≤ 800 ms and p99 ≤ 2 s in the load test with a 300 ms stubbed processor (NFR-2, V-18).
  - [ ] The response and logs contain no processor token and no internal ID (IN-4).

### T-9: Pending-issue resolver
**Serves:** MO-1, MO-2, MO-8 · **Applies:** IN-9, IN-12, IN-13, IN-23 · **Covers:** EC-5, EC-43 · **Verified by:** V-1, V-21 · **Depends on:** T-6, T-8, T-36 · **Assumes:** A-14

- **Prompt to run:** "Implement a scheduled worker that completes or fails cards stuck in `PENDING_ISSUE`, using the processor's idempotency lookup so a duplicate card can never be created."
- **Create / update:** `card/cards/PendingIssueResolver.kt`, `card/cards/PendingIssueScheduler.kt`
- **Functions / classes:** `PendingIssueResolver.resolve(card)`, `PendingIssueScheduler.run()` (every 10 s, batch of 100 with `FOR UPDATE SKIP LOCKED`).
- **Details:**
  - For each `PENDING_ISSUE` card, look up the issuance by its outbound idempotency key (T-6). Found → store token, `last4`, expiry and set `ACTIVE`. Not found → retry creation with the same key.
  - Backoff 5 s, 10 s, 30 s, 60 s, then every 60 s. After 15 minutes without success → `CLOSED` with reason `ISSUANCE_FAILED`, an audit record and an alert.
  - Each transition goes through the state machine (T-1) and writes its audit record (`CARD_ACTIVATED` or `CARD_ISSUE_FAILED`).
  - Before activating, the resolver asks `AccountHoldPolicy.shouldHold(customerId)` (T-36). If the customer's stored account status is `RESTRICTED` or `CLOSED`, the card is activated and frozen with `COMPLIANCE` in the **same** transaction (EC-43).
- **Acceptance criteria**
  - [ ] A card whose creation response was lost becomes `ACTIVE` using the processor lookup and no second card exists at the processor (EC-5).
  - [ ] Two resolver instances running in parallel never process the same card twice.
  - [ ] After 15 minutes of failures the card is `CLOSED` with `ISSUANCE_FAILED`, an audit record exists and an alert fires.
  - [ ] `CARD_ACTIVATED` and `CARD_ISSUE_FAILED` audit records are written in the same transaction as the state change.
  - [ ] After activation, `GET /v1/cards/{id}` returns the committed state immediately: `ACTIVE`, or `FROZEN` under an account hold (NFR-16).
  - [ ] A card that activates while its customer's account is `RESTRICTED` or `CLOSED` is `FROZEN` (`COMPLIANCE`) from its first moment as `ACTIVE`, with `CARD_ACTIVATED` and `ACCOUNT_RESTRICTION_APPLIED` written in the same transaction (EC-43).

### 8.3 MO-2: Freeze / unfreeze

### T-10: `POST /v1/cards/{id}/freeze` and `/unfreeze`
**Serves:** MO-2 · **Applies:** IN-8, IN-13, IN-14, IN-16, IN-21, IN-22, NFR-2, NFR-3, NFR-7, NFR-8, NFR-16, NFR-18 · **Covers:** EC-7, EC-8, EC-9, EC-10, EC-12, EC-23, EC-37, EC-39 · **Verified by:** V-3, V-4, V-16 · **Depends on:** T-1, T-2, T-5, T-8, T-11, T-12, T-22

- **Prompt to run:** "Implement the freeze and unfreeze endpoints. Freeze is fail-safe: it needs no `If-Match`, no step-up and no rate limit, and always acts on the current state. Unfreeze loosens a control: it needs `If-Match` and a step-up-verified session. Use the state machine of T-1."
- **Create / update:** `card/cards/api/CardController.kt`, `card/cards/FreezeService.kt`, `card/cards/UnfreezeService.kt`, `contracts/card-api.v1.yaml`
- **Functions / classes:** `FreezeService.freeze(cardId, actor)`, `UnfreezeService.unfreeze(cardId, actor, expectedVersion)`.
- **Details:**
  - **Freeze:** pipeline of IN-22 without the rate-limit and step-up steps. Row lock, state machine call, then one transaction with the card update, history row, audit record `CARD_FROZEN` (or `NO_CHANGE`), events outbox row and idempotency record. `freeze_source = USER`. An `If-Match` header, if sent, is ignored (IN-13).
  - **Unfreeze:** requires `If-Match`: missing → 428 `PRECONDITION_REQUIRED`; stale → 409 `VERSION_CONFLICT`. Requires step-up (`StepUpGuard` from T-8). Source `OPS`, `FRAUD` or `COMPLIANCE` → 403 `FREEZE_NOT_USER_OWNED`, audited. Subject to the toggle limit (T-12).
  - Both: ownership is checked before anything else (a card of another customer → 404, audited `ACCESS_DENIED`). Response is 200 with `state`, `freeze_source`, `version`, `ETag`, `processor_sync`. After commit, the processor status sync (T-11) starts. A processor outage never changes the response (IN-12).
- **Acceptance criteria**
  - [ ] **Freeze needs no step-up:** a freeze with a token that has no `acr` claim returns 200 (NFR-18).
  - [ ] **Unfreeze needs step-up:** an unfreeze without `acr = urn:psd2:sca` within 300 s returns 401 `STEP_UP_REQUIRED` and the card stays frozen; after step-up, the retry with the same key succeeds (NFR-18, EC-37).
  - [ ] **Freeze ignores the version:** a freeze with a stale `If-Match`, and one without, both return 200 and freeze the card (EC-7).
  - [ ] **Unfreeze needs the current version:** missing `If-Match` → 428; `If-Match: "v4"` on a card at `v6` → 409 `VERSION_CONFLICT` and the card stays frozen (EC-7).
  - [ ] 50 freezes within a minute on one card all return 200 (freeze is exempt from rate limits).
  - [ ] Freezing a frozen card returns 200, `version` unchanged, and an audit record with `result = NO_CHANGE`; a freeze by a higher source raises `freeze_source` (EC-8).
  - [ ] Unfreeze by the cardholder on an `OPS`, `FRAUD` or `COMPLIANCE` freeze returns 403 `FREEZE_NOT_USER_OWNED` with an audit record (EC-9).
  - [ ] Any command on a `CLOSED` card returns 409 `CARD_CLOSED` (EC-12); freeze and unfreeze on a `PENDING_ISSUE` card return 409 `CARD_NOT_ACTIVE` and change nothing (EC-39); a card of another customer returns 404 and an `ACCESS_DENIED` audit record (EC-23).
  - [ ] With the processor status API stubbed down, freeze still returns 200 within p99 2 s, `processor_sync = PENDING`, and the next webhook decision is a decline (EC-10, V-3).
  - [ ] A `GET /v1/cards/{id}` right after the 200 returns the new state and `version`, even with replica lag injected (NFR-16, V-16).
  - [ ] Freeze path availability and latency meet NFR-8 and NFR-2 in the load test (V-18).

### T-11: Processor sync worker (status and controls) with sync-pending alert
**Serves:** MO-2, MO-3, MO-8 · **Applies:** IN-9, IN-12, NFR-3, NFR-4 · **Covers:** EC-10, EC-36 · **Verified by:** V-3, V-8 · **Depends on:** T-2, T-6, T-22

- **Prompt to run:** "Implement the worker that pushes card status and controls to the processor after the local commit, tracks `processor_sync`, retries with backoff, and raises an alert when a sync stays pending for more than 60 s. The webhook (T-34) is the primary enforcement; this sync is defence in depth for stand-in."
- **Create / update:** `card/processorsync/ProcessorSyncWorker.kt`, `card/processorsync/SyncBackoff.kt`, `card/processorsync/SyncPendingGauge.kt`
- **Functions / classes:** `ProcessorSyncWorker.syncStatus(card)`, `syncControls(card, limits)`, `SyncBackoff.next(attempt)`, `SyncPendingGauge.oldestPendingAgeSeconds()`.
- **Details:**
  - A card is pending when `version > synced_state_version` or the limits `version > synced_limits_version` (columns in `cards.cards`). The worker polls pending cards (`FOR UPDATE SKIP LOCKED`) and also reacts to a wake-up after each commit.
  - It always sends the **latest** local state, not the version that triggered it, with outbound key `{card_id}:status:{version}` or `{card_id}:controls:{version}` (IN-9). A command superseded by a newer version is skipped.
  - Backoff 1 s, 2 s, 5 s, 15 s, then every 30 s. On success: set the synced version, `processor_sync = CONFIRMED` when both are current, and write audit `PROCESSOR_SYNC_CONFIRMED`.
  - `processor_sync_since` records when the card first became pending. The gauge `oldest_pending_sync_age_seconds` drives the 60 s alert (NFR-3). Limits on a `PENDING_ISSUE` card start syncing when the card becomes `ACTIVE`.
- **Acceptance criteria**
  - [ ] With the processor up, a status change is confirmed at the processor within 5 s at p99 (NFR-3, V-3).
  - [ ] With the processor down, the card stays `PENDING` and retries follow the backoff; when the processor returns, exactly one effective command is applied (EC-10).
  - [ ] Freeze then unfreeze while the processor is down: only the latest state (`ACTIVE`) is sent, and the superseded freeze command is skipped.
  - [ ] A pending sync older than 60 s sets the gauge above 60 and fires the `ProcessorSyncPending` alert rule (NFR-3).
  - [ ] `PROCESSOR_SYNC_CONFIRMED` is audited once per confirmation, in the same transaction as the flag change.
  - [ ] Two workers running at once never send the same command twice.
  - [ ] Controls sync reaches the processor within 30 s at p99 (NFR-4, V-8).

### T-12: Rate limiter, freeze exemption and fraud signals
**Serves:** MO-1, MO-2, MO-5 · **Applies:** NFR-7, IN-10, IN-22 · **Covers:** EC-28, EC-31, EC-32 · **Verified by:** V-18 · **Depends on:** T-4

- **Prompt to run:** "Create the shared `rate-limit` library (Redis sliding-window counter, keys `rl:{actor_id}:{bucket}`) with the policies of NFR-7, and the publisher of fraud signals. A freeze must never be rate-limited."
- **Create / update:** `libs/rate-limit/RateLimiter.kt`, `libs/rate-limit/RateLimitPolicy.kt`, `libs/rate-limit/RateLimitFilter.kt`, `card/fraud/FraudSignalPublisher.kt`, `contracts/events/fraud.signals.v1.avsc`
- **Functions / classes:** `RateLimiter.tryAcquire(actorId, bucket, policy)`, `RateLimitPolicy` (reads 60/min, writes 10/min, creations 3/24 h, toggles 10/10 min per card, ops search 120/min), `FraudSignalPublisher.publish(type, cardId, customerId)` with types `TOGGLE_ABUSE`, `CARD_FARMING`.
- **Details:**
  - Algorithm: a sliding-window counter per `(actor, bucket)` over the window stated in NFR-7 (60 s, 10 min or 24 h). `Retry-After` is the time until the oldest counted request leaves the window.
  - Over the limit → 429 `RATE_LIMITED` with `Retry-After` (IN-11).
  - Freeze requests skip the limiter entirely. Toggles are counted per card on both freeze and unfreeze, but only an unfreeze is rejected once the count exceeds 10 in 10 minutes (EC-31).
  - The creation limit is authoritative in the database (cards created in the last 24 h for the customer), so it still holds if Redis is down. Other limits fail open when Redis is unavailable and emit a metric.
  - A signal is published at most once per card (or customer) per 10 minutes. `CARD_FARMING` fires on more than 3 creation attempts in 24 h (cardholders cannot close cards, A-13).
- **Acceptance criteria**
  - [ ] The 11th toggle on a card within 10 minutes: a freeze returns 200, an unfreeze returns 429 with `Retry-After`; one `TOGGLE_ABUSE` signal is published (EC-31).
  - [ ] 100 freeze requests in a minute from one user are all accepted.
  - [ ] The 61st read and the 11th write in a minute return 429; a different user is unaffected.
  - [ ] The 4th card creation in 24 h returns 429 and publishes `CARD_FARMING` (EC-32); this still holds with Redis stopped.
  - [ ] The 121st ops search in a minute by one ops user returns 429 (EC-28).
  - [ ] With Redis stopped, reads and writes still work and `rate_limiter_fail_open_total` increases.
  - [ ] Fraud signals carry IDs only, no personal data.

### T-34: Authorization-decision webhook
**Serves:** MO-2, MO-3 · **Applies:** IN-15, IN-19, IN-20, NFR-3, NFR-8, NFR-15 · **Covers:** EC-10, EC-11, EC-33, EC-34, EC-35 · **Verified by:** V-3, V-5, V-6 · **Depends on:** T-1, T-2, T-3, T-4 · **Assumes:** A-2

- **Prompt to run:** "Implement `POST /internal/processor/auth-decisions` exactly as in IN-19: signature, timestamp and replay checks, then the ordered decision rules, reading card state and the per-transaction limit from the primary database. No database writes and no synchronous audit on the decision path."
- **Create / update:** `card/authdecision/AuthDecisionController.kt`, `card/authdecision/AuthDecisionService.kt`, `card/authdecision/WebhookSignatureVerifier.kt`, `card/authdecision/ReplayGuard.kt`, `card/authdecision/AuthDecisionEventPublisher.kt`, `card/authdecision/AuthDecisionListenerConfig.kt`, `contracts/auth-decision.v1.yaml`, `contracts/events/auth.decisions.v1.avsc`, `deploy/kafka-connect/auth-decisions-sink.json`
- **Functions / classes:** `WebhookSignatureVerifier.verify(headers, rawBody)` (two valid secrets during rotation), `ReplayGuard.firstSeen(requestId)` (Redis `SET NX`, TTL 600 s), `AuthDecisionService.decide(request): Decision`, `AuthDecisionEventPublisher.publishAsync(decision)`.
- **Details:**
  - Separate listener with mTLS from the processor's certificate; not routed through the public gateway.
  - Order: signature → timestamp (±300 s) → replay → card lookup (unknown, `CLOSED`, `PENDING_ISSUE`) → `REFUND` approved (even when frozen) → `FROZEN` declined → amount above the per-transaction limit declined → approve. Reason codes: `CARD_NOT_FOUND`, `CARD_CLOSED`, `CARD_NOT_ACTIVE`, `CREDIT_ALLOWED`, `CARD_FROZEN`, `PER_TXN_LIMIT_EXCEEDED`, `CONTROLS_PASSED`.
  - Response carries `card_version`. Internal deadline 500 ms, then 503 so the processor stands in (IN-19, EC-33). If Redis is unavailable the replay check is skipped and a metric is emitted.
  - Decision events go asynchronously to `auth.decisions.v1`; a Kafka failure never delays or changes a decision.
  - Rejections (bad signature, stale timestamp, replay) are audited `WEBHOOK_REJECTED` through a separate path after responding 401, with a security alert (EC-34).
- **Acceptance criteria**
  - [ ] A purchase on a `FROZEN` card is declined `CARD_FROZEN`; the same card after unfreeze is approved `CONTROLS_PASSED` (MO-2).
  - [ ] **Enforcement without sync:** with the processor status API stubbed down, the first decision after a freeze commit is a decline (EC-10, V-3).
  - [ ] A `REFUND` on a `FROZEN` card is approved `CREDIT_ALLOWED`; on a `CLOSED` card it is declined `CARD_CLOSED` (EC-35).
  - [ ] An amount equal to the per-transaction limit is approved; one minor unit above is declined `PER_TXN_LIMIT_EXCEEDED`.
  - [ ] Unknown token → `DECLINE CARD_NOT_FOUND` with an alert; `PENDING_ISSUE` → `DECLINE CARD_NOT_ACTIVE`.
  - [ ] Invalid signature, timestamp more than 300 s off, and a repeated `request_id` each return 401 and make no decision; each is audited and alerted (EC-34, V-6).
  - [ ] A signature made with the previous secret is accepted during rotation.
  - [ ] The decision path performs zero INSERT/UPDATE statements (checked from the query log) and reads only from the primary, also with replica lag injected (NFR-15).
  - [ ] A decision made before a freeze commits carries a lower `card_version` than the freeze, so the ordering is provable (EC-11).
  - [ ] Latency: server time p99 ≤ 150 ms at the target load; a slow database makes the service answer 503 at 500 ms (NFR-15, EC-33, V-5).
  - [ ] A request without the processor's client certificate is rejected at the listener, and the endpoint is absent from the public gateway routes.
  - [ ] Decision events reach the bucket `auth-decisions` through the Kafka Connect sink, with a 24-month lifecycle rule (IN-18).

### T-35: Stand-in monitor, alert and runbook
**Serves:** MO-2, MO-8 · **Applies:** IN-16, IN-20, NFR-3, NFR-15 · **Covers:** EC-33, EC-36 · **Verified by:** V-6, V-19 · **Depends on:** T-11, T-15, T-22, T-34 · **Assumes:** A-2

- **Prompt to run:** "Detect stand-in approvals on cards that were frozen locally at the time, raise the P1 alert `StandInApprovalOnFrozenCard`, audit every stand-in decision, and write the runbook. This is the monitoring for the accepted residual risk EC-36."
- **Create / update:** `card/authdecision/StandInMonitor.kt`, `card/authdecision/FrozenCardStandInDetector.kt`, `deploy/observability/alerts/stand-in.yaml`, `docs/runbooks/stand-in-approval-on-frozen-card.md`
- **Functions / classes:** `StandInMonitor.onAuthorizationEvent(event)`, `FrozenCardStandInDetector.localStateAt(cardId, occurredAt)`, metric `stand_in_decisions_total{decision,local_state}`.
- **Details:**
  - For each ingested `authorization.*` event with `stand_in = true` (T-15), look up the card's state at `occurred_at` from `card_state_history`. Write audit `STAND_IN` with `local_state` and the decision.
  - If the decision is `APPROVE` and `local_state` is `FROZEN` (or `CLOSED`): raise the P1 alert and create a fraud review item. Alerts are deduplicated per card per hour.
  - The runbook has four steps: (1) force the status sync for the card, (2) check webhook health and certificates, (3) fraud reviews every stand-in approval on the card since the freeze, (4) support contacts the customer within 24 h. It names the Head of Fraud as risk owner and states that both failures (pending sync and webhook outage) must coincide.
- **Acceptance criteria**
  - [ ] Seeded scenario (card frozen, sync pending, stand-in approval 10 s later): the alert fires within 60 s of event ingestion and links to the runbook (EC-36).
  - [ ] A stand-in approval on an `ACTIVE` card, and a stand-in decline on a `FROZEN` card, write `STAND_IN` audit records and do not raise the P1 alert.
  - [ ] Every stand-in decision, whatever the outcome, has exactly one `STAND_IN` audit record (EC-33).
  - [ ] The alert is deduplicated: 5 approvals on the same card within an hour page once.
  - [ ] The runbook exists with the 4 steps, the risk owner and the coincidence condition; a game-day drill is run and its date recorded in the runbook (V-6, V-19).
  - [ ] The dashboard panel for `stand_in_decisions_total` exists (T-33).

### T-36: Account-status consumer and COMPLIANCE freeze
**Serves:** MO-2, MO-7 · **Applies:** IN-13, IN-14, IN-16, IN-23, NFR-3, NFR-19 · **Covers:** EC-9, EC-40, EC-41, EC-42, EC-43 · **Verified by:** V-21 · **Depends on:** T-1, T-2, T-11, T-22 · **Assumes:** A-14

- **Prompt to run:** "Implement the consumer of `customer.account_status_changed.v1` exactly as in IN-23: ordering by `status_version`, one transaction per customer that freezes every non-closed card with `freeze_source = COMPLIANCE`, and no automatic unfreeze when the restriction is lifted. Reuse the state machine of T-1 and the audit outbox of T-22."
- **Create / update:** `services/card-service/src/main/resources/db/migration/V10__customer_account_status.sql`, `card/accountstatus/AccountStatusConsumer.kt`, `card/accountstatus/AccountHoldService.kt`, `card/accountstatus/AccountStatusRepository.kt`, `card/accountstatus/AccountHoldPolicy.kt`, `contracts/events/customer.account_status_changed.v1.avsc` (copy of the producer's schema, for contract tests only), `fixtures/customer-events/*.json`, `tests/contract/customer-events/`, `deploy/observability/alerts/account-status.yaml`, `docs/runbooks/account-restriction-freeze.md`
- **Functions / classes:** `AccountStatusConsumer.onEvent(event)`, `AccountHoldService.apply(customerId, status, eventId)`, `AccountStatusRepository.applyIfNewer(customerId, status, version, eventId)`, `AccountHoldPolicy.shouldHold(customerId): Boolean` (used by T-9 and T-20), `AccountHoldService.listHeldCards(customerId)`.
- **Details:**
  - `V10__customer_account_status.sql` creates `cards.customer_account_status` (§6.2), adds `cards.cards.prior_freeze_source` (null unless `freeze_source = 'COMPLIANCE'`, check constraint) and allows `COMPLIANCE` in the `freeze_source` check of T-2.
  - Handling per IN-23: ignore duplicates and older versions, apply the next version, on a gap read the live status from customer-service (`CustomerClient`, T-7) and apply the more restrictive one, send invalid events to `customer.account_status_changed.v1.dlq`. Lock order: the customer's status row first, then the cards ordered by id.
  - `AccountHoldService.apply` freezes through the state machine (`freeze(COMPLIANCE, SYSTEM)`), so a card that already has `COMPLIANCE` is `NoChange`. It writes, per changed card, the history row, `ACCOUNT_RESTRICTION_APPLIED` (actor `SYSTEM`, reason `ACCOUNT_RESTRICTED` or `ACCOUNT_CLOSED`, `correlation_id` = `event_id`), the events-outbox row, and starts the processor sync (T-11). `ACTIVE` events only update the status and audit `ACCOUNT_RESTRICTION_LIFTED`, then publish the notification of held cards for ops.
  - Metrics: `account_hold_latency_seconds` (event `occurred_at` to commit), consumer lag, `account_status_event_ignored_total`, DLQ depth. Alerts in `account-status.yaml`: lag > 60 s (P1), DLQ not empty (P2), gap (P2), each with an owner and the runbook.
  - The consumer never writes a state that the cardholder endpoints could write; it does not use `If-Match`, step-up or the rate limit (IN-13).
- **Acceptance criteria**
  - [ ] A `RESTRICTED` event for a customer with one `ACTIVE` card and cards frozen by `USER`, `OPS` and `FRAUD` leaves every card `FROZEN` with `freeze_source = COMPLIANCE`; each changed card has one `ACCOUNT_RESTRICTION_APPLIED` audit record with actor `SYSTEM` and `correlation_id` = `event_id` (EC-40).
  - [ ] `CLOSED` cards are untouched, and a `CLOSED` account event freezes (does not close) the other cards with reason `ACCOUNT_CLOSED` (EC-40).
  - [ ] After the commit, the authorization-decision webhook declines a purchase with `CARD_FROZEN` and approves a refund (EC-40, EC-35).
  - [ ] The cardholder's unfreeze of a `COMPLIANCE` freeze returns 403 `FREEZE_NOT_USER_OWNED` (EC-9).
  - [ ] The same event delivered twice, and an older `status_version` after a newer one, change nothing: no audit record, no outbox row, `account_status_event_ignored_total` increases (EC-41).
  - [ ] A version gap applies the more restrictive of event and live status, writes `ACCOUNT_STATUS_GAP` and raises the P2 alert (EC-41).
  - [ ] An event with an unknown `account_status` goes to the DLQ topic, raises the P2 alert and changes nothing (EC-41).
  - [ ] An `ACTIVE` event with a newer version unfreezes **no** card, audits `ACCOUNT_RESTRICTION_LIFTED` once, and publishes the held-card list for ops (EC-42).
  - [ ] A card frozen by `FRAUD` before the restriction is back to a `FRAUD` freeze, not `ACTIVE`, after an approved `LIFT_FREEZE` of the `COMPLIANCE` freeze (`prior_freeze_source`, EC-42).
  - [ ] A `PENDING_ISSUE` card is not changed by the event; `AccountHoldPolicy.shouldHold` is true for the customer, so T-9 activates it frozen (EC-43).
  - [ ] With 100 events/s for 60 s on customers with 5 cards each (P-hold), the last card is frozen within 30 s p99 of the event (NFR-19, V-21).
  - [ ] A cardholder freeze racing the consumer on the same card ends in one consistent state with no deadlock (lock order of IN-23).
  - [ ] Contract tests validate the fixtures against `customer.account_status_changed.v1.avsc`, and no fixture contains personal data.

### 8.4 MO-3: Spending limits

### T-13: Limit validation rules
**Serves:** MO-3 · **Applies:** IN-1, IN-10, IN-11 · **Covers:** EC-13, EC-14, EC-17 · **Verified by:** V-7 · **Depends on:** T-3, T-4

- **Prompt to run:** "Implement `LimitsValidator` for a set of three limits: whole minor units, `0 < per_transaction ≤ daily ≤ monthly ≤ product ceiling`, card currency only. Collect all field errors; reject the set as a whole."
- **Create / update:** `card/limits/LimitsValidator.kt`, `card/limits/ProductCeilings.kt`, `card/limits/LimitsComparison.kt`
- **Functions / classes:** `LimitsValidator.validate(current, requested, currency): Valid | Invalid(errors)`, `LimitsComparison.isIncrease(current, requested)` (true if **any** limit goes up, so a mixed change counts as an increase).
- **Details:**
  - Ceilings (§3 MO-3): per-transaction 5,000.00, daily 10,000.00, monthly 25,000.00 in major units, held as minor units by exponent.
  - Errors: `VALIDATION_ERROR` per field (zero, negative, wrong currency, non-integer), `LIMIT_ABOVE_CEILING`, `LIMITS_INCONSISTENT` with the offending fields named.
  - Pure functions; no I/O.
- **Acceptance criteria**
  - [ ] Property-based tests: for any valid ordered triple within the ceilings the result is `Valid`; any violation yields the matching error code and field (EC-13, EC-14).
  - [ ] Zero, negative, `150.5`, `"1500"` and a different currency each give a per-field `VALIDATION_ERROR` (EC-17).
  - [ ] A request with two errors returns both in one response.
  - [ ] `isIncrease` is true for (up, same, down) and false only when no limit goes up.
  - [ ] Equal limits (`per_txn = daily = monthly`) are valid.

### T-14: `PUT /v1/cards/{id}/limits` with controls sync and reset times
**Serves:** MO-3 · **Applies:** IN-7, IN-8, IN-13, IN-21, IN-22, NFR-4, NFR-16, NFR-18 · **Covers:** EC-12, EC-15, EC-16, EC-23, EC-37, EC-39 · **Verified by:** V-7, V-8, V-16 · **Depends on:** T-1, T-2, T-5, T-8, T-11, T-13, T-22

- **Prompt to run:** "Implement the limits endpoint. `If-Match` is required. Step-up is required only when the change is an increase. Commit locally, enforce the per-transaction limit at once through the webhook, and sync period controls through the sync worker. Return the next reset times."
- **Create / update:** `card/limits/api/LimitsController.kt`, `card/limits/SetLimitsService.kt`, `contracts/card-api.v1.yaml`
- **Functions / classes:** `SetLimitsService.set(cardId, actor, requested, expectedVersion)`, `LimitPeriods.dailyResetsAt/monthlyResetsAt` (T-3).
- **Details:**
  - Pipeline of IN-22: ownership → idempotency → validation (T-13) → step-up decision (`LimitsComparison.isIncrease`) → version check → one transaction (limits row, audit `LIMITS_CHANGED` with before/after, outbox, idempotency record).
  - `If-Match` missing → 428; stale → 409. Behind the flag `cards.limits.self_service.enabled`. Above the ceiling for a cardholder → 422 `LIMIT_ABOVE_CEILING` (the ops route is T-28).
  - Identical limits → 200, `version` unchanged, audit `NO_CHANGE`. Allowed on a `FROZEN` card; rejected on `CLOSED` (EC-12). On `PENDING_ISSUE` the change is committed and its sync starts when the card becomes `ACTIVE`.
  - Every response includes the limits, `daily_resets_at`, `monthly_resets_at` (UTC), `version`, `ETag`.
- **Acceptance criteria**
  - [ ] **Increases need step-up:** raising any limit without `acr = urn:psd2:sca` within 300 s → 401 `STEP_UP_REQUIRED`; nothing applied (NFR-18, EC-37).
  - [ ] **A mixed change counts as an increase:** (per-transaction up, monthly down) without step-up → 401.
  - [ ] **Decreases need no step-up:** lowering or keeping limits with a normal session → 200 (NFR-18).
  - [ ] Missing `If-Match` → 428; stale → 409 `VERSION_CONFLICT`; nothing applied.
  - [ ] An invalid set returns all field errors in one 422 and applies nothing (EC-13, EC-14, EC-17).
  - [ ] Lowering the daily limit below today's spend returns 200; the next purchase that day is declined (EC-15).
  - [ ] The response `daily_resets_at` equals the next 00:00 UTC and `monthly_resets_at` the 1st of next month 00:00 UTC, also near midnight and month end (EC-16, V-8).
  - [ ] The new per-transaction limit is enforced by the webhook on the very next decision; period controls reach the processor within 30 s at p99 (NFR-4, V-8).
  - [ ] A `GET` right after the 200 shows the new limits and `version`, with replica lag injected (NFR-16, V-16).
  - [ ] A closed card returns 409 `CARD_CLOSED` (EC-12); a limits change on a `PENDING_ISSUE` card returns 200 and is synced once the card is `ACTIVE` (EC-39); another customer's card returns 404 and an `ACCESS_DENIED` audit record (EC-23).

### 8.5 MO-4: Transaction view

### T-15: Processor event ingestion
**Serves:** MO-4, MO-8 · **Applies:** IN-9, IN-15, IN-19, NFR-5, NFR-12 · **Covers:** EC-33, EC-36, EC-38 · **Verified by:** V-6, V-9, V-17 · **Depends on:** T-2, T-4

- **Prompt to run:** "Implement `POST /internal/processor/events` for the asynchronous `authorization.*` and `transaction.*` webhooks: signature check, PAN filter, deduplication by `event_id`, durable storage, then hand-over to the projector (T-16) and the stand-in monitor (T-35)."
- **Create / update:** `services/card-service/src/main/resources/db/migration/V5__processor_events.sql`, `card/webhooks/ProcessorEventController.kt`, `card/webhooks/ProcessorEventService.kt`, `card/webhooks/RawPayloadArchive.kt`, `fixtures/processor-webhooks/*.json`
- **Functions / classes:** `ProcessorEventService.ingest(headers, rawBody)`, `RawPayloadArchive.store(filteredPayload)` (bucket `webhook-raw`, 30-day lifecycle).
- **Details:**
  - Same HMAC scheme and mTLS as T-34 (reuses `WebhookSignatureVerifier`).
  - The payload passes `PayloadPanFilter` (T-4) before anything is stored. Dropped field names raise a security alert (EC-38).
  - `processor_events.event_id` is unique; a duplicate returns 200 and is ignored (IN-9). The event row and the projection (T-16) commit in one transaction; 200 is returned only after commit.
  - Events for an unknown card token are stored with `unmatched = true` and raise an alert. Events with `stand_in = true` are passed to `StandInMonitor` (T-35).
- **Acceptance criteria**
  - [ ] The same `event_id` delivered twice produces one `processor_events` row, one projection change, and 200 both times.
  - [ ] An invalid signature returns 401 and stores nothing.
  - [ ] A payload with `pan` and `cvv` fields is stored without them, and the security alert fires (EC-38, V-17).
  - [ ] An event is visible through `GET /transactions` within 10 s at p95 and 30 s at p99 of processor delivery (NFR-5).
  - [ ] An event for an unknown token is stored as unmatched and alerted, not dropped.
  - [ ] A stand-in authorization event reaches `StandInMonitor` (EC-33, EC-36).
  - [ ] Raw payloads in `webhook-raw` expire after 30 days (lifecycle rule checked).

### T-16: Transaction projection
**Serves:** MO-4 · **Applies:** IN-1, IN-2, IN-6, NFR-5 · **Covers:** EC-11, EC-21, EC-22, EC-35 · **Verified by:** V-9 · **Depends on:** T-3, T-15 · **Assumes:** A-9

- **Prompt to run:** "Build the `transactions_view` projection from processor events: pending authorizations that later post, reversals and refunds as linked rows, and a check against the ledger's posted transactions."
- **Create / update:** `services/card-service/src/main/resources/db/migration/V6__transactions_view.sql`, `card/transactions/TransactionProjector.kt`, `card/transactions/TransactionStatus.kt`, `card/transactions/LedgerMatchCheck.kt`
- **Functions / classes:** `TransactionProjector.apply(event)`, `LedgerMatchCheck.run(window)`.
- **Details:**
  - Statuses: `PENDING`, `POSTED`, `REVERSED`, `DECLINED`. One row per `processor_txn_id` (unique). A posting updates the same row: `amount_minor` becomes the posted amount and `authorized_amount_minor` keeps the authorized one (EC-21).
  - Reversals and refunds are separate rows with a negative `amount_minor` and `linked_txn_id` (EC-22). A refund approved on a frozen card appears like any other (EC-35).
  - Events may arrive out of order: a posting for an unknown authorization creates a `POSTED` row; a late authorization does not overwrite a `POSTED` row.
  - The merchant amount and its currency are kept when the merchant charged in another currency (IN-2). The row stores `card_version` from the decision event when available, to show the order against a freeze (EC-11).
  - `LedgerMatchCheck` compares posted rows with `ledger.transaction.posted.v1` and reports mismatches as a metric and a list.
- **Acceptance criteria**
  - [ ] A `PENDING` authorization of 4,000 that posts at 4,600 becomes one `POSTED` row showing both amounts (EC-21).
  - [ ] A refund creates a second row with a negative amount linked to the original; the original is unchanged (EC-22).
  - [ ] A posting that arrives before its authorization creates a `POSTED` row; a late authorization afterwards leaves it `POSTED`.
  - [ ] A refund event on a card that is `FROZEN` is projected normally (EC-35).
  - [ ] Replaying the whole event stream gives identical rows (the projector is idempotent).
  - [ ] The fixture set (purchase, tip, FX, reversal, refund, decline) matches the ledger fixture with 0 mismatches (V-9).
  - [ ] Amounts are integer minor units with a currency everywhere; no float columns (IN-1).
  - [ ] A projected row for an authorization decided before a freeze shows a `card_version` lower than the freeze version (EC-11).

### T-17: `GET /v1/cards/{id}/transactions`
**Serves:** MO-4 · **Applies:** IN-2, IN-3, IN-6, NFR-1, NFR-6 · **Covers:** EC-18, EC-19, EC-20, EC-23 · **Verified by:** V-10, V-18 · **Depends on:** T-4, T-16

- **Prompt to run:** "Implement the transaction list with a signed keyset cursor, newest first, default 25 and maximum 100 per page. Ownership is checked first."
- **Create / update:** `card/transactions/api/TransactionController.kt`, `card/transactions/TransactionQueryService.kt`, `card/transactions/CursorCodec.kt`, `contracts/card-api.v1.yaml`
- **Functions / classes:** `TransactionQueryService.page(cardId, actor, limit, cursor)`, `CursorCodec.encode/decode` (HMAC-signed, bound to `card_id` and user, valid 24 h).
- **Details:**
  - Keyset on `(occurred_at DESC, public_id DESC)`. Each row: `transaction_id`, `status`, amount and currency, merchant name and category, `authorized_amount` where different, `linked_transaction_id`, `occurred_at`, `posted_at` (UTC).
  - `limit` above 100 or below 1 → 422 `VALIDATION_ERROR`. A tampered, foreign or older-than-24-h cursor → 400 `INVALID_CURSOR`.
  - Another customer's or unknown card → 404, with audit `ACCESS_DENIED` (EC-23). An empty card returns 200 with an empty list and no `next_cursor` (EC-18).
- **Acceptance criteria**
  - [ ] Paging through 250 rows with limit 25 returns every row exactly once, in order, also when 10 new transactions are inserted between pages (EC-19, V-10).
  - [ ] Default page size is 25; `limit=101` returns 422.
  - [ ] An edited cursor, a cursor from another card, and one older than 24 h each return 400 `INVALID_CURSOR` (EC-20).
  - [ ] A card with no transactions returns 200 with an empty list (EC-18).
  - [ ] Another customer's card returns 404 identical to an unknown card, with an audit record (EC-23).
  - [ ] Read latency p95 ≤ 300 ms and p99 ≤ 800 ms at 200 req/s per instance (NFR-1, V-18).

### 8.6 MO-5: Ops search and card view

### T-18: Ops roles and permission matrix
**Serves:** MO-5, MO-6, MO-7 · **Applies:** IN-10, IN-16, NFR-12 · **Covers:** EC-24 · **Verified by:** V-11, V-14 · **Depends on:** T-4, T-22 · **Assumes:** A-7

- **Prompt to run:** "Implement role-based access for the ops API from the IdP group claims, with an MFA requirement, and a single permission matrix used by every ops endpoint."
- **Create / update:** `ops/security/OpsRole.kt`, `ops/security/Permission.kt`, `ops/security/RoleMatrix.kt`, `ops/security/OpsAuthFilter.kt`
- **Functions / classes:** `RoleMatrix.allows(role, permission)`, `OpsAuthFilter` (reads the `groups` and `amr` claims).
- **Details:**
  - Permissions: `SEARCH`, `VIEW_CARD`, `VIEW_FULL_EMAIL`, `SUBMIT_REQUEST`, `DECIDE_REQUEST`, `FREEZE_CARD`, `FREEZE_AS_FRAUD`, `EXPORT_AUDIT`, `QUERY_AUDIT`.
  - `ops_agent`: SEARCH, VIEW_CARD, SUBMIT_REQUEST, FREEZE_CARD. `ops_supervisor`: those plus VIEW_FULL_EMAIL, DECIDE_REQUEST and FREEZE_AS_FRAUD. `compliance_officer`: SEARCH, VIEW_CARD, VIEW_FULL_EMAIL, DECIDE_REQUEST, FREEZE_CARD, FREEZE_AS_FRAUD, QUERY_AUDIT, EXPORT_AUDIT.
  - Roles come only from IdP groups, never from request data. A token without `amr` containing `mfa` → 401. A role lacking the permission → 403 `FORBIDDEN` and audit `ACCESS_DENIED`.
  - The four-eyes rule (maker ≠ checker) is enforced in T-27, using these permissions.
- **Acceptance criteria**
  - [ ] A table-driven test covers every role × permission pair against the matrix above.
  - [ ] A valid token without MFA gets 401; an unknown group gets 403.
  - [ ] A role claim sent in a header or body has no effect.
  - [ ] Each denial writes an `ACCESS_DENIED` audit record with the actor and the permission.
  - [ ] Every ops endpoint in `contracts/ops-api.v1.yaml` declares its required permission, and a test fails if one is missing.

### T-19: Ops card search
**Serves:** MO-5 · **Applies:** IN-10, IN-15, IN-16, NFR-6, NFR-7, NFR-17 · **Covers:** EC-28, EC-29 · **Verified by:** V-11 · **Depends on:** T-3, T-4, T-12, T-18, T-22

- **Prompt to run:** "Implement ops card search over `ops.card_search_index` with the allowed criteria combinations, masked results, a mandatory case reference, and an audit record for every search including rejected ones."
- **Create / update:** `services/ops-console-api/src/main/resources/db/migration/V1__card_search_index.sql`, `ops/search/SearchController.kt`, `ops/search/SearchService.kt`, `ops/search/CardSearchIndexUpdater.kt`, `ops/search/CriteriaRules.kt`, `contracts/ops-api.v1.yaml`
- **Functions / classes:** `CriteriaRules.validate(criteria)`, `SearchService.search(actor, criteria, caseRef, cursor)`, `CardSearchIndexUpdater.onCardEvent(event)`, `CardSearchIndexUpdater.onCustomerErased(event)`.
- **Details:**
  - Allowed: `customer_id`; `card_id`; exact `email`; `last4` together with `expiry`. `last4` or `expiry` alone, or no criteria, → 422 `SEARCH_TOO_BROAD`. `email` is matched after trimming and lower-casing (no plus-address or dot rules); `expiry` is `YYYY-MM`.
  - Header `X-Case-Reference` (`CASE-` + 6 or more digits) is required; it is stored in the audit record with the criteria used (not the results).
  - Results: `card_id`, `last4`, `state`, `freeze_source`, currency, masked email (`j***@example.com`). No names, addresses or full email (IN-15). Cursor paging per NFR-6.
  - The index is fed by `cards.events.v1` events and by customer-service for the email; the email is stored normalised. On `customer.erased.v1` the email is deleted and `customer_id` is replaced by a `pse_` ID (T-32 drives the rest of the erasure).
  - Rate limit 120 searches/min per ops user (T-12). Search volume per user is exported as a metric for the anomaly alert (T-33).
- **Acceptance criteria**
  - [ ] `last4` alone → 422 `SEARCH_TOO_BROAD` and an audit record of the rejected attempt (EC-28).
  - [ ] Each allowed criteria combination returns the right cards; a missing case reference returns 422.
  - [ ] No response contains PAN, CVV, token, name, address or an unmasked email (V-11, V-17).
  - [ ] Every search, successful or rejected, writes exactly one audit record with actor, criteria and case reference.
  - [ ] The 121st search in a minute by one user returns 429 (EC-28).
  - [ ] After `customer.erased.v1` the customer can no longer be found by email or `customer_id` (EC-29).
  - [ ] The index reflects a freeze or limit change within 10 s of the event.

### T-20: Ops card detail view
**Serves:** MO-5 · **Applies:** IN-15, IN-16, NFR-12 · **Covers:** EC-9 · **Verified by:** V-11, V-12 · **Depends on:** T-2, T-18, T-19, T-36 · **Assumes:** A-14

- **Prompt to run:** "Implement `GET /v1/ops/cards/{id}`: masked card data, current limits, state history with actors, and open approval requests. Each view is audited with the case reference."
- **Create / update:** `ops/cardview/CardViewController.kt`, `ops/cardview/CardViewService.kt`, `card/ops/InternalCardReadController.kt` (read-only internal endpoint, mTLS service token), `contracts/ops-api.v1.yaml`
- **Functions / classes:** `CardViewService.view(actor, cardId, caseRef)`, `InternalCardReadController.get(cardId)`.
- **Details:**
  - Shows `last4`, expiry, state, `freeze_source`, limits and reset times, `processor_sync`, the history from `card_state_history` (actor type and ID, from/to, time), and open approval requests for the card.
  - Full email only for roles with `VIEW_FULL_EMAIL`; others see it masked. Never PAN, CVV, processor token or address.
  - Fraud and support can see who placed a freeze and when, so they know a cardholder unfreeze attempt was refused (EC-9).
  - Audit record `CARD_VIEWED` with actor and case reference.
  - The internal read `InternalCardReadController.get` also returns the customer's stored `account_status` and `status_version` (from `cards.customer_account_status`, T-36). ops-console-api uses it to decide whether a `COMPLIANCE` freeze may be lifted (EC-42); the card view shows both.
- **Acceptance criteria**
  - [ ] An `ops_agent` sees the email masked; a `compliance_officer` sees it in full (T-18 matrix).
  - [ ] The state history lists each transition with actor type and ID, in order.
  - [ ] Each view writes one `CARD_VIEWED` audit record with the case reference; a missing case reference returns 422.
  - [ ] The response contains no PAN, CVV, processor token, internal ID or address (V-17).
  - [ ] A freeze placed by `FRAUD` shows `freeze_source = FRAUD`, so support knows a cardholder unfreeze will be refused (EC-9).
  - [ ] A card frozen by `COMPLIANCE` is shown with that source and the customer's account status; the internal read returns `account_status` and `status_version` (EC-42).

### 8.7 MO-6: Immutable audit trail

### T-21: Audit event schema and field rules
**Serves:** MO-6 · **Applies:** IN-3, IN-6, IN-16, NFR-9, NFR-17 · **Covers:** EC-29 · **Verified by:** V-12, V-20 · **Depends on:** T-3

- **Prompt to run:** "Define the audit event schema `audit.events.v1` (Avro) and the matching Kotlin types, with the allowlist for `before`/`after` and the rules for actors, reasons and case references from IN-16."
- **Create / update:** `contracts/events/audit.events.v1.avsc`, `libs/audit-outbox/AuditEvent.kt`, `libs/audit-outbox/AuditAction.kt`, `libs/audit-outbox/AuditAllowlist.kt`, `libs/audit-outbox/AuditEventValidator.kt`
- **Functions / classes:** `AuditEvent` (fields per MO-6 plus `subject_id`, `sca`, `result`, `sequence`), `AuditAction` (one value for every audited action in IN-16 and every transition in MO-7, e.g. `CARD_FROZEN`, `LIMITS_CHANGED`, `ACCESS_DENIED`, `STAND_IN`, `CARD_SEARCHED`, `APPROVAL_EXECUTED`, `DRIFT_HEALED`, `ERASURE_APPLIED`, `ACCOUNT_RESTRICTION_APPLIED`), `AuditEventValidator.validate(event)`.
- **Details:**
  - Actor type is `CARDHOLDER`, `OPS_USER`, `SYSTEM` or `PROCESSOR`; ops actors use the SSO employee ID. `result` is `SUCCESS`, `NO_CHANGE`, `DENIED` or `FAILED`.
  - `before`/`after` may contain only `state`, `freeze_source`, the three limits and `version`. Any other key fails validation (IN-16).
  - Ops actions require `reason` (10–500 characters) and `case_reference` (`CASE-` + 6 or more digits). `sca` carries `acr` and `auth_time` where step-up applied.
  - The schema is registered with BACKWARD compatibility.
- **Acceptance criteria**
  - [ ] An event containing an email, a name, a phone number or a card number in any field fails validation.
  - [ ] An ops action without `reason` or `case_reference` fails validation; a cardholder action does not need them.
  - [ ] Every audited item listed in IN-16 and every request transition in MO-7 has an `AuditAction` value; a test enumerates them.
  - [ ] `before`/`after` with a key outside the allowlist fails (EC-29, V-20).
  - [ ] The schema passes the registry's BACKWARD compatibility check against its previous version in CI.

### T-22: Transactional outbox writer
**Serves:** MO-6 · **Applies:** IN-13, IN-16, IN-17, NFR-9 · **Covers:** EC-27 · **Verified by:** V-12 · **Depends on:** T-3, T-21

- **Prompt to run:** "Implement the outbox writer used by every command: the audit row and the domain event are written in the same database transaction as the state change. Include the migrations, the insert-only grants, and the publisher for `cards.events.v1`."
- **Create / update:** `services/audit-service/src/main/resources/db/migration/V1__audit_outbox.sql` (`audit.audit_outbox`, `audit.audit_delivery`), `services/card-service/src/main/resources/db/migration/V7__events_outbox.sql`, `libs/audit-outbox/OutboxWriter.kt`, `libs/audit-outbox/DenialAuditWriter.kt`, `card/events/EventsOutboxPublisher.kt`
- **Functions / classes:** `OutboxWriter.write(auditEvent)` (transaction propagation `MANDATORY`: it fails when there is no active transaction), `OutboxWriter.writeDomainEvent(topic, key, payload)`, `DenialAuditWriter.write(auditEvent)` (own transaction, before the response), `EventsOutboxPublisher.publishPending()`.
- **Details:**
  - Service DB roles have `INSERT` only on `audit_outbox` and no `UPDATE`/`DELETE` (IN-17). Delivery state lives in `audit_delivery`.
  - A denial that changes no state is written by `DenialAuditWriter` before the response is sent; if that insert fails the request fails with 500 and is not reported as allowed or denied (IN-16).
  - Every audit row gets the request's `correlation_id` (IN-5).
  - `EventsOutboxPublisher` publishes `cards.events_outbox` rows to `cards.events.v1` at least once, with the row `id` as the dedupe key.
- **Acceptance criteria**
  - [ ] **No change without its record:** with the audit insert forced to fail, a freeze returns 500, the card row, history and idempotency key are unchanged (EC-27, V-12).
  - [ ] For a sequence of 1,000 mixed commands, the number of audit records per `correlation_id` equals the number of state-changing commands (V-12).
  - [ ] `OutboxWriter.write` outside a transaction throws.
  - [ ] An UPDATE or DELETE on `audit_outbox` by the service role fails.
  - [ ] A forced failure of `DenialAuditWriter` makes the request fail with 500 and not with 403 or 404.
  - [ ] A freeze produces exactly one `cards.events.v1` event even if the publisher restarts mid-batch.

### T-23: Outbox relay to Kafka and WORM storage with hash chain
**Serves:** MO-6 · **Applies:** IN-17, IN-18, NFR-9, NFR-10 · **Covers:** EC-27 · **Verified by:** V-13 · **Depends on:** T-22

- **Prompt to run:** "Implement the relay in audit-service: read the outbox in sequence, compute the hash chain, publish to `audit.events.v1`, write to the WORM bucket, then update the queryable index. Never lose or reorder a record."
- **Create / update:** `audit/relay/OutboxRelay.kt`, `audit/relay/HashChain.kt`, `audit/relay/WormWriter.kt`, `audit/relay/AuditQueryIndexWriter.kt`, `audit/retention/OutboxPurgeJob.kt`, `services/audit-service/src/main/resources/db/migration/V2__audit_query_index.sql`
- **Functions / classes:** `OutboxRelay.runBatch()`, `HashChain.next(prevHash, canonicalJson)` = SHA-256(prev_hash ‖ canonical JSON), `WormWriter.put(record)` (bucket `audit-worm`, Object Lock compliance mode, 7 years), `AuditQueryIndexWriter.upsert(record)`.
- **Details:**
  - One chain per source service, with a per-service sequence number assigned by the relay. A record is marked delivered only after Kafka (`acks=all`) and WORM both confirm.
  - Writes are idempotent by `(service, sequence)`, so a restarted relay creates neither gaps nor duplicates.
  - After the WORM write, the record is upserted into `audit.audit_query_index` (24 months, §5.9) for T-25.
  - The purge job deletes outbox rows 7 days after confirmed delivery (IN-18) and writes one audit record with the counts.
- **Acceptance criteria**
  - [ ] Delivery to WORM within 60 s at p99 at 100 events/s (NFR-9).
  - [ ] Killing the relay mid-batch and restarting loses no record and creates no duplicate object (V-12).
  - [ ] Every object has Object Lock retention of 7 years in compliance mode; an attempt to delete or overwrite it fails (NFR-10, V-13).
  - [ ] `prev_hash` of record *n* equals `hash` of record *n−1* for each service stream; a golden test fixes the canonical JSON and hash of 5 sample records.
  - [ ] Outbox rows are purged 7 days after delivery and not before.
  - [ ] A record whose WORM write fails is retried and still appears in the index exactly once.

### T-24: Daily hash-chain verifier
**Serves:** MO-6 · **Applies:** IN-17, NFR-9 · **Covers:** EC-27 · **Verified by:** V-13, V-20 · **Depends on:** T-23

- **Prompt to run:** "Implement the daily job that recomputes the hash chain from the WORM bucket, checks for sequence gaps, and raises an alert and a runbook on any break."
- **Create / update:** `audit/verify/ChainVerifier.kt`, `audit/verify/ChainVerifierJob.kt` (04:00 UTC), `deploy/observability/alerts/audit-chain.yaml`, `docs/runbooks/audit-chain-break.md`
- **Functions / classes:** `ChainVerifier.verify(service, fromSequence, toSequence): Ok | Broken(firstBadSequence, reason)`, `ChainVerifierJob.run()`.
- **Details:**
  - Checks, per service stream: no missing sequence, each `prev_hash` matches, each recomputed `hash` matches, and the record count in WORM equals the count published to Kafka for the day.
  - A broken chain raises the P1 alert `AuditChainBroken` with the first bad sequence and links the runbook. The job writes its own audit record with the result.
  - The runbook covers: freeze writers for the affected stream, compare Kafka with WORM, preserve evidence, inform the compliance officer and the DPO.
- **Acceptance criteria**
  - [ ] An untouched chain passes.
  - [ ] **Tamper test:** changing one field in a copy of a record, in a test bucket without Object Lock, makes the verifier fail and fire the alert with the correct first bad sequence (V-13).
  - [ ] A deleted record (sequence gap) is detected.
  - [ ] After a GDPR erasure (T-32) in the test environment, the chain still verifies (V-20).
  - [ ] The runbook exists, lists the four actions, and is linked from the alert.
  - [ ] Verification of one day of data at the expected volume (about 30,000 records, §10.1) completes within 5 minutes, and a stress day at the design rate (100 events/s, 8.64 M records) within 2 hours (assumed targets).

### T-25: Audit query and export
**Serves:** MO-6, MO-5 · **Applies:** IN-10, IN-16, NFR-6, NFR-12 · **Covers:** — · **Verified by:** V-12, V-19 · **Depends on:** T-18, T-22, T-23 · **Assumes:** A-12

- **Prompt to run:** "Implement audit query and CSV/JSON export for compliance officers. Both are themselves audited. Export is behind the flag `ops.audit_export.enabled`."
- **Create / update:** `ops/auditquery/AuditQueryController.kt`, `ops/auditquery/AuditQueryService.kt`, `ops/auditquery/AuditExportService.kt`, `contracts/ops-api.v1.yaml`
- **Functions / classes:** `AuditQueryService.query(actor, filter, cursor)`, `AuditExportService.export(actor, filter, format, caseRef)`.
- **Details:**
  - Filters: card ID, customer ID, actor, action, time range (UTC). Cursor paging per NFR-6. Requires `QUERY_AUDIT`; export requires `EXPORT_AUDIT` (T-18).
  - Queries read `audit.audit_query_index`. Every query writes `AUDIT_QUERIED`; every export writes `AUDIT_EXPORTED` (filter and row count) **before** the first byte is streamed.
  - Export of more than 100,000 rows (assumed cap) → 422 with a message to narrow the filter. Exports contain IDs only, as the records do.
- **Acceptance criteria**
  - [ ] A `compliance_officer` can query by each filter and export CSV and JSON; an `ops_supervisor` gets 403 on export (T-18 matrix).
  - [ ] A query and an export each write their own audit record naming the actor, filter and case reference.
  - [ ] If the `AUDIT_EXPORTED` record cannot be written, no data is streamed.
  - [ ] An export over the row cap returns 422 and streams nothing.
  - [ ] Export output contains no email, name, PAN or token (V-17).
  - [ ] With `ops.audit_export.enabled` off, export returns 404 and query still works.
  - [ ] Paging is stable and returns each record once (same keyset rule as T-17).

### 8.8 MO-7: Maker-checker

### T-26: Approval request model and lifecycle
**Serves:** MO-7 · **Applies:** IN-3, IN-13, IN-16, NFR-11 · **Covers:** EC-25 · **Verified by:** V-14 · **Depends on:** T-3, T-22

- **Prompt to run:** "Create the approval request aggregate, its state machine and the migration. Four actions are allowed: `LIFT_FREEZE`, `CLOSE_CARD`, `RAISE_LIMITS_ABOVE_CEILING`, `OVERRIDE_CARD_CAP`."
- **Create / update:** `services/ops-console-api/src/main/resources/db/migration/V2__approval_requests.sql`, `ops/approvals/ApprovalRequest.kt`, `ops/approvals/ApprovalAction.kt`, `ops/approvals/ApprovalStatus.kt`, `ops/approvals/ApprovalRepository.kt`
- **Functions / classes:** `ApprovalRequest.approve(checker)`, `reject(checker, reason)`, `expire(now)`, `markStale()`, `markExecuted()`, `ApprovalRepository.updateWithVersion(...)`.
- **Details:**
  - Statuses: `PENDING`, `APPROVED`, `REJECTED`, `EXPIRED`, `STALE`, `EXECUTED`. Allowed: `PENDING → APPROVED | REJECTED | EXPIRED | STALE`; `APPROVED → EXECUTED | STALE`. The other four statuses are terminal.
  - Columns per §6.2. `target_version` is the card version at submission. `OVERRIDE_CARD_CAP` has no card target (`target_card_id` is null; the customer ID is in `payload`).
  - `expires_at = created_at + 24 h` (NFR-11). Every transition writes an audit record in the same transaction (T-22).
- **Acceptance criteria**
  - [ ] A test covers every (status × transition) pair; only the transitions listed above succeed (EC-25).
  - [ ] An update with a stale `version` fails, so two concurrent decisions cannot both win (EC-26).
  - [ ] `expires_at` is exactly 24 h after creation, computed from the injected clock.
  - [ ] Each transition produces exactly one audit record with actor, reason and case reference.
  - [ ] The migration rejects an action outside the four allowed values.

### T-27: Submit, approve and reject endpoints
**Serves:** MO-7 · **Applies:** IN-8, IN-10, IN-13, IN-16, IN-23, NFR-11, NFR-12 · **Covers:** EC-24, EC-25, EC-26, EC-42 · **Verified by:** V-14, V-21 · **Depends on:** T-5, T-12, T-18, T-20, T-26 · **Assumes:** A-14

- **Prompt to run:** "Implement `POST /v1/ops/approvals`, `POST /v1/ops/approvals/{id}/approve`, `POST /v1/ops/approvals/{id}/reject` and `GET /v1/ops/approvals`. Enforce four-eyes, the card version, expiry on read, and exactly-once approval under concurrency."
- **Create / update:** `ops/approvals/api/ApprovalController.kt`, `ops/approvals/ApprovalService.kt`, `services/ops-console-api/src/main/resources/db/migration/V3__idempotency_keys.sql`, `contracts/ops-api.v1.yaml`
- **Functions / classes:** `ApprovalService.submit(maker, command)`, `approve(checker, id)`, `reject(checker, id, reason)`.
- **Details:**
  - **Submit** needs `SUBMIT_REQUEST`, `reason`, `case_reference`, and `If-Match` with the card version (missing → 428, stale → 409); the idempotency module `libs/idempotency` is wired in as in T-5.
  - A `LIFT_FREEZE` on a card with `freeze_source = COMPLIANCE` is accepted at submit, and approved, only while the card read of T-20 shows the customer's account status as `ACTIVE`; otherwise 403 `CUSTOMER_NOT_ELIGIBLE`, audited (EC-42).
  - **Approve / reject** need `DECIDE_REQUEST`. Checker equal to maker → 403 `SELF_APPROVAL_FORBIDDEN` (audited). Request not `PENDING` → 409 `APPROVAL_NOT_PENDING`. A request past `expires_at` becomes `EXPIRED` on read and cannot be decided. If the card's current version differs from `target_version` (read from card-service, T-20) the request becomes `STALE`.
  - Reject requires a reason. Approval moves the request to `APPROVED` and hands it to the executor (T-28).
  - Ops writes use the same error envelope and rate limit as the rest of the API. `GET /v1/ops/approvals` lists requests filtered by `status` and `card_id`, newest first with NFR-6 paging, and needs `VIEW_CARD`.
- **Acceptance criteria**
  - [ ] A maker approving their own request gets 403 `SELF_APPROVAL_FORBIDDEN`, the request stays `PENDING`, and the attempt is audited (EC-24).
  - [ ] A request submitted with a stale `If-Match` returns 409, and with none returns 428.
  - [ ] A request older than 24 h cannot be approved: it becomes `EXPIRED` and the call returns 409 `APPROVAL_NOT_PENDING` (EC-25).
  - [ ] A request whose card version has since changed becomes `STALE` on approval and nothing is executed (EC-25).
  - [ ] Two checkers approving at the same instant: one 200 and one 409 `APPROVAL_NOT_PENDING`; one `APPROVED` audit record (EC-26, V-14).
  - [ ] A `LIFT_FREEZE` on a `COMPLIANCE` freeze is rejected with 403 `CUSTOMER_NOT_ELIGIBLE` while the account is `RESTRICTED` or `CLOSED` (at submit and at approval), and accepted once it is `ACTIVE` (EC-42).
  - [ ] An `ops_agent` cannot approve (403); a `compliance_officer` who is not the maker can.
  - [ ] Every submit, approve and reject writes one audit record with reason and case reference.

### T-28: Approved-action executor and ops commands
**Serves:** MO-7, MO-2 · **Applies:** IN-8, IN-13, IN-14, IN-16, IN-23, NFR-11 · **Covers:** EC-9, EC-25, EC-26, EC-42 · **Verified by:** V-14, V-12, V-21 · **Depends on:** T-7, T-10, T-14, T-27, T-36 · **Assumes:** A-14

- **Prompt to run:** "Implement the executor that applies an approved request through card-service's internal ops-command endpoint, with the approval ID as idempotency key and the stored target version as `If-Match`. Also implement the single-person ops freeze (no approval needed) and the cap-override entitlement."
- **Create / update:** `ops/approvals/ApprovalExecutor.kt`, `ops/approvals/ExecutionRetryJob.kt`, `ops/cardview/OpsFreezeController.kt`, `card/ops/InternalOpsCommandController.kt`, `card/ops/OpsCommandService.kt`, `card/eligibility/CapOverrideRepository.kt`, `services/card-service/src/main/resources/db/migration/V9__cap_overrides.sql`, `contracts/ops-api.v1.yaml`
- **Functions / classes:** `ApprovalExecutor.execute(request)`, `OpsCommandService.liftFreeze/close/setLimitsAboveCeiling/freeze(...)`, `CapOverrideRepository.grant(customerId, approvalId)`.
- **Details:**
  - `POST /internal/cards/{id}/ops-commands` (mTLS) takes the command, `approval_id`, reason and case reference; `Idempotency-Key` = approval ID; `If-Match` = `target_version`. It applies the change and its audit record in one transaction. A 409 makes the request `STALE`.
  - Ops then marks the request `EXECUTED`. If ops crashes in between, `ExecutionRetryJob` retries (every 30 s) and card-service replays the stored result, so the action is applied exactly once. An `APPROVED` request not executed after 1 h raises an alert.
  - The `command` of the internal endpoint is the approval action name (`LIFT_FREEZE`, `CLOSE_CARD`, `RAISE_LIMITS_ABOVE_CEILING`), or `FREEZE` for the direct ops freeze; the service functions `liftFreeze`, `close`, `setLimitsAboveCeiling` and `freeze` implement them.
  - `LIFT_FREEZE` unfreezes whatever the `freeze_source`, except that for `COMPLIANCE` it first re-checks the stored account status (not `ACTIVE` → 403 `CUSTOMER_NOT_ELIGIBLE`, and the request becomes `STALE`) and restores `prior_freeze_source` (IN-14, EC-42); `CLOSE_CARD` closes the card (the status sync tells the processor, T-11); `RAISE_LIMITS_ABOVE_CEILING` skips the ceiling check but keeps the consistency rules (T-13). `OVERRIDE_CARD_CAP` stores a single-use entitlement in `cards.cap_overrides` (7 days) that T-7 consumes.
  - **Ops freeze:** `POST /v1/ops/cards/{id}/freeze` needs no approval (restricting is always allowed to one person). Requires reason and case reference. `freeze_source` is `OPS` (permission `FREEZE_CARD`), or `FRAUD` for roles with `FREEZE_AS_FRAUD` (T-18). It is audited and never rate-limited.
- **Acceptance criteria**
  - [ ] An approved `LIFT_FREEZE` on a `FRAUD` freeze unfreezes the card, writes audit records on both sides, and a cardholder's earlier attempt remains denied in the history (EC-9).
  - [ ] An approved `LIFT_FREEZE` on a `COMPLIANCE` freeze whose account has been restricted again since the approval returns 403 `CUSTOMER_NOT_ELIGIBLE`, the request becomes `STALE` and the card stays frozen; with the account `ACTIVE` it restores `prior_freeze_source` (EC-42).
  - [ ] The executor crashing between the card change and the status update leads to `EXECUTED` after the retry, with exactly one card change (EC-26).
  - [ ] A card changed after submission makes the call return 409 and the request `STALE`; nothing is applied (EC-25).
  - [ ] `CLOSE_CARD` closes the card, and a later webhook decision on it is `DECLINE CARD_CLOSED` (T-34).
  - [ ] `RAISE_LIMITS_ABOVE_CEILING` still rejects inconsistent limits.
  - [ ] An `OVERRIDE_CARD_CAP` entitlement allows exactly one extra card and expires after 7 days (T-7).
  - [ ] An ops freeze succeeds with no approval, records `freeze_source = OPS` (or `FRAUD`), and the cardholder cannot lift it (EC-9).
  - [ ] An approved request unexecuted for more than 1 h raises an alert.

### T-29: Approval expiry sweeper
**Serves:** MO-7 · **Applies:** NFR-11 · **Covers:** EC-25 · **Verified by:** V-14 · **Depends on:** T-26

- **Prompt to run:** "Implement the scheduled job that expires `PENDING` approval requests after 24 h and exports the pending-age metric used as the checker-turnaround KPI."
- **Create / update:** `ops/approvals/ExpirySweeper.kt`, `ops/approvals/ApprovalMetrics.kt`
- **Functions / classes:** `ExpirySweeper.run()` (every 5 minutes), `ApprovalMetrics.decisionLatencyHistogram`, `pendingAgeGauge`.
- **Details:**
  - Moves `PENDING` requests with `expires_at ≤ now` to `EXPIRED` with an audit record each. `APPROVED` requests are never expired; they are executed or become `STALE`.
  - The metric for decision latency (submit to decision) supports the KPI "p95 ≤ 4 business hours"; it is reported, not enforced.
- **Acceptance criteria**
  - [ ] A request 24 h and 1 minute old is `EXPIRED` after the next run, with one audit record (EC-25).
  - [ ] A request 23 h 59 min old is untouched; an `APPROVED` request older than 24 h is untouched.
  - [ ] Two sweeper instances at once expire each request once.
  - [ ] The decision-latency histogram and the pending-age gauge are exported (NFR-11).
  - [ ] All times come from the injected clock; the test advances it, never sleeps.

### 8.9 MO-8: State consistency with the processor

### T-30: Daily reconciliation job
**Serves:** MO-8 · **Applies:** IN-9, IN-18, NFR-13 · **Covers:** EC-5, EC-30 · **Verified by:** V-15 · **Depends on:** T-2, T-6, T-22

- **Prompt to run:** "Implement the daily reconciliation of every non-closed card (state and limits) against the processor, recording each difference as a drift record. Report only; healing is T-31."
- **Create / update:** `services/card-service/src/main/resources/db/migration/V8__recon_drift.sql`, `card/reconciliation/ReconciliationJob.kt` (02:00 UTC), `card/reconciliation/ProcessorSnapshotReader.kt`, `card/reconciliation/DriftDetector.kt`, `card/reconciliation/DriftRepository.kt`
- **Functions / classes:** `ReconciliationJob.run()`, `DriftDetector.compare(local, remote): List<Drift>`, `ProcessorSnapshotReader.readBatch(tokens)`.
- **Details:**
  - Drift types: `STATE_MISMATCH`, `LIMITS_MISMATCH`, `UNKNOWN_AT_PROCESSOR` (a card at the processor that we don't have, e.g. a late issuance, EC-5), `MISSING_AT_PROCESSOR`.
  - Cards with `processor_sync = PENDING`, or changed in the last 5 minutes, are skipped to avoid false drift. An open drift for the same card and field is updated, not duplicated.
  - Batched reads, parallel workers. A failed run is retried once and then alerts.
- **Acceptance criteria**
  - [ ] A fixture with 6 seeded differences (state, limits, unknown at processor, missing at processor, two combined) produces exactly the matching drift records (EC-30, V-15).
  - [ ] A card with a pending sync produces no drift.
  - [ ] Running the job twice produces no duplicate drift rows.
  - [ ] A card created late at the processor is reported as `UNKNOWN_AT_PROCESSOR` (EC-5).
  - [ ] The job sustains at least 600 cards/s (1 M cards in ≤ 30 min, NFR-13) in the load test against a stubbed processor.
  - [ ] A failed run is retried once, and a second failure raises an alert.

### T-31: Drift healing toward the more restrictive state
**Serves:** MO-8 · **Applies:** IN-9, IN-14, IN-16, NFR-3 · **Covers:** EC-30 · **Verified by:** V-15 · **Depends on:** T-11, T-30

- **Prompt to run:** "Implement the healer: apply the more restrictive state to both sides, never loosen anything automatically, audit every action and alert ops. Behind the flag `cards.recon.auto_heal.enabled` (report-only for the first 14 days)."
- **Create / update:** `card/reconciliation/DriftHealer.kt`, `card/reconciliation/Restrictiveness.kt`, `deploy/observability/alerts/recon-drift.yaml`, `docs/runbooks/recon-drift.md`
- **Functions / classes:** `DriftHealer.heal(drift)`, `Restrictiveness.compare(a, b)` (`CLOSED` > `FROZEN` > `ACTIVE`; lower limit is more restrictive).
- **Details:**
  - We are more restrictive than the processor (e.g. we `FROZEN`, they `ACTIVE`): re-sync our state to the processor through T-11. The processor is more restrictive: adopt it locally (`FROZEN` with `freeze_source = FRAUD`) and alert ops; never unfreeze at the processor.
  - Limits: the lower value wins on both sides. A card closed locally but active at the processor is closed at the processor.
  - Every action writes `DRIFT_HEALED` and updates `resolved_at`. With the flag off, drift is recorded and alerted, and nothing changes.
- **Acceptance criteria**
  - [ ] Processor `ACTIVE`, ours `FROZEN`: the card is re-frozen at the processor, a `DRIFT_HEALED` record exists and ops is alerted (EC-30).
  - [ ] Processor `FROZEN`, ours `ACTIVE`: the local card becomes `FROZEN` with source `FRAUD`, and nothing is unfrozen anywhere.
  - [ ] Limits differ: the lower value is applied on both sides.
  - [ ] No code path of the healer can unfreeze a card or raise a limit (checked by a test over every drift type).
  - [ ] With `cards.recon.auto_heal.enabled` off, no state changes; drift rows and the alert still appear.
  - [ ] The runbook exists with the steps for ops to review each healed card.

### 8.10 Cross-cutting

### T-32: GDPR erasure handler and retention purge
**Serves:** MO-6 · **Applies:** IN-18, NFR-10, NFR-17 · **Covers:** EC-29 · **Verified by:** V-19, V-20, V-13 · **Depends on:** T-19, T-22, T-24 · **Assumes:** A-8

- **Prompt to run:** "Implement the consumer of `customer.erased.v1`: pseudonymise the customer in our stores, delete the email copy, keep the records that the law requires, and prove that the audit chain still verifies."
- **Create / update:** `card/erasure/ErasureHandler.kt`, `card/erasure/Pseudonymiser.kt`, `card/retention/RetentionPurgeJob.kt`, `ops/search/CardSearchIndexUpdater.kt` (update), `docs/runbooks/gdpr-erasure.md`
- **Functions / classes:** `ErasureHandler.onCustomerErased(event)`, `Pseudonymiser.replace(customerId): PseudonymousId` (random `pse_` ID, **no mapping stored**), `RetentionPurgeJob.run()` (daily 03:00 UTC).
- **Details:**
  - Any non-closed card of the customer is first closed with the system actor (audited). Then `customer_id` is replaced by one `pse_` ID in `cards.*` and `ops.*` tables, and the email in `ops.card_search_index` is deleted.
  - Kept under legal obligation (IN-18, GDPR Art. 17(3)(b)): audit records (untouched, IDs only), transactions, approval requests, cards.
  - **Retention purge:** `RetentionPurgeJob` deletes rows past the periods of IN-18 for every PostgreSQL table that has no purge of its own: `transactions_view`, `recon_drift`, `processor_events`, `events_outbox`, `cap_overrides`, `customer_account_status` (customers with no card left, after the card period), closed cards with their limits and history, approval requests, `ops.card_search_index`, `audit.audit_query_index`. Each run writes one `RETENTION_PURGED` audit record with the counts per table. The idempotency purge stays in T-5 and the audit outbox purge in T-23.
  - The handler is idempotent and finishes within 24 h of the event (the legal limit is 30 days, NFR-17). It writes `ERASURE_APPLIED` with the pseudonymous ID only.
- **Acceptance criteria**
  - [ ] **V-20 scenario:** a seeded customer with 2 cards, transactions, an approval request and audit records is erased; a scan of every table in `cards.*` and `ops.*` and of the search index finds no `customer_id` and no email for that customer.
  - [ ] Cards, transactions, approval requests and audit records still exist, with the same `pse_` ID in every table (EC-29).
  - [ ] The hash-chain verifier passes after the erasure (V-13, V-20).
  - [ ] Search by the old email or `customer_id` returns nothing (T-19).
  - [ ] Re-delivering the same event changes nothing.
  - [ ] No table or log contains a mapping from the `pse_` ID back to the customer.
  - [ ] An open card is closed, with audit, before pseudonymisation.
  - [ ] **Retention (V-19):** with an injected clock, for each table of IN-18 handled here, rows older than the period are deleted and rows just inside it are kept; each run writes one `RETENTION_PURGED` audit record with the counts.

### T-33: Observability, SLO alerts and load scripts
**Serves:** MO-1, MO-2, MO-3, MO-4, MO-5, MO-6, MO-7, MO-8 · **Applies:** NFR-1 to NFR-16, NFR-18, NFR-19 · **Covers:** EC-28, EC-33, EC-41 · **Verified by:** V-5, V-18, V-19, V-21 · **Depends on:** T-11, T-12, T-19, T-23, T-30, T-34, T-35, T-36 · **Assumes:** A-14

- **Prompt to run:** "Create the dashboards, alert rules and k6 load scripts so that every numeric target in section 4 has a metric, a threshold and an owner."
- **Create / update:** `deploy/observability/dashboards/*.json`, `deploy/observability/alerts/*.yaml`, `tests/load/webhook-decisions.js`, `tests/load/cardholder-api.js`, `tests/load/ratelimit.js`, `tests/load/recon.js`
- **Functions / classes:** none (configuration and scripts). Metric names are listed in each dashboard file header.
- **Details:**
  - Dashboards: account-hold latency and consumer lag (NFR-19), freeze sync lag, webhook p99 and error rate, stand-in rate (EC-33), audit delivery lag, drift count, 429 rate, step-up failure rate, read and write latency per endpoint.
  - Alerts: SLO burn rate for NFR-1, 2, 8, 15; `ProcessorSyncPending` (60 s); `AuditChainBroken`; `StandInApprovalOnFrozenCard`; PAN redaction counter above 0 (NFR-12); ops search volume per user in a rolling 24 h above max(3 × the user's 28-day median daily search count, 100) (EC-28); step-up failure rate (NFR-18); reconciliation failure (NFR-13); account-status consumer lag above 60 s and a non-empty DLQ (NFR-19, rules owned by T-36).
  - Every alert has an owner and a runbook link. The k6 scripts cover V-5 (webhook, 150 ms p99) and V-18 (read and write latency, rate limits).
- **Acceptance criteria**
  - [ ] A table in `deploy/observability/README.md` maps every NFR with a number to its metric, alert and dashboard panel; a CI check fails if an NFR is missing.
  - [ ] Alert rules pass `promtool check rules` in CI.
  - [ ] Each alert has an owner and a runbook link.
  - [ ] The k6 webhook script reaches the target load and reports p99 ≤ 150 ms in staging (NFR-15, V-5).
  - [ ] The k6 cardholder script reports the read and write latency targets of NFR-1 and NFR-2 (V-18).
  - [ ] The stand-in rate and the search-volume anomaly panels exist (EC-33, EC-28).
  - [ ] The account-hold latency and consumer-lag panels exist, and the lag alert fires in a test with the consumer paused for 70 s (NFR-19, V-21).
  - [ ] An injected `4111111111111111` in a test log line raises the PAN-redaction alert (NFR-12).

### 8.11 Suggested build order

Numbers follow `Depends on`. Tasks in the same wave can be built in parallel.

| Wave | Tasks |
|---|---|
| 1 | T-3, T-4 |
| 2 | T-1, T-5, T-6, T-12, T-13, T-21 |
| 3 | T-2, T-22 |
| 4 | T-7, T-11, T-15, T-18, T-23, T-26, T-30, T-34, T-36 |
| 5 | T-8, T-16, T-19, T-24, T-25, T-29, T-31, T-35 |
| 6 | T-9, T-10, T-14, T-17, T-20, T-32, T-33 |
| 7 | T-27 |
| 8 | T-28 |

---

## 9. Verification Plan

Each verification item says how we **know** an objective, NFR or edge case is met.
- **Verifies** names the MO, NFR and EC it proves. **Tasks** lists the tasks whose acceptance criteria point to it.
- **Pass condition** is binary: it either holds or the item fails.
- **Runs** says when it is executed: *PR* = every pull request in CI; *nightly* = against `staging`; *pre-release* = before each production release; *pre-go-live* = once before the first launch and again after any change to the item's scope.

Measurement methods for the numeric targets are in §10. Fixtures live in `fixtures/` (§6.2) and contain no real personal data; card numbers in tests are published Luhn-valid test numbers only.

### V-1: Card creation end to end, idempotent retry and step-up
- **Type:** e2e + integration
- **Verifies:** MO-1 · NFR-2, NFR-14, NFR-18 · EC-1, EC-2, EC-5, EC-37
- **Tasks:** T-5, T-6, T-8, T-9
- **Fixtures / data:** `fixtures/customers.json` (eligible customers); processor via WireMock (CI) and the processor sandbox (staging); tokens with and without `acr = urn:psd2:sca`.
- **Pass condition:** all of:
  1. 100 creations, each retried 3 times with the same `Idempotency-Key`, give exactly 100 cards locally, 100 at the processor and 100 `CARD_CREATED` audit records.
  2. Same key with a different body → 409 `IDEMPOTENCY_KEY_REUSED` and no new row.
  3. Processor delayed 5 s → 202 `PENDING_ISSUE`, then `ACTIVE` within 60 s, and 0 duplicate cards at the processor.
  4. No step-up → 401 `STEP_UP_REQUIRED` with the RFC 9470 header, no row and no stored key; the retry after step-up succeeds and its audit record has `sca`.
  5. A key replayed at 23 h 59 min returns the stored response; at 24 h 01 min it is treated as new (NFR-14, injected clock).
- **Runs:** PR (integration), nightly (e2e)

### V-2: Eligibility and the 5-card cap
- **Type:** integration
- **Verifies:** MO-1 · EC-3, EC-4, EC-6
- **Tasks:** T-7, T-8
- **Fixtures / data:** `fixtures/customers.json` profiles `verified_active`, `kyc_pending`, `account_restricted`, `account_closed`, `currency_chf`, `at_cap` (4 open cards), `cap_override_granted`.
- **Pass condition:**
  - Each profile gets exactly the response in EC-3, EC-4 and EC-6, and denied profiles cause 0 processor calls.
  - Every EC-4 denial has a `CARD_CREATE_DENIED` audit record.
  - 5 concurrent creations for `at_cap` give exactly one 201 and four 422.
  - `cap_override_granted` allows exactly one extra card.
- **Runs:** PR

### V-3: Freeze enforced while the processor status API is down
- **Type:** integration (fault injection with Toxiproxy)
- **Verifies:** MO-2, MO-8 · NFR-3 · EC-10, EC-11
- **Tasks:** T-6, T-10, T-11, T-34
- **Fixtures / data:** one `ACTIVE` card; authorization-decision requests from `fixtures/processor-webhooks/auth-decision-purchase.json`; Toxiproxy between card-service and the processor stub.
- **Pass condition:**
  - With the status API cut, freeze returns 200 with `processor_sync = PENDING`.
  - All 1,000 authorization decisions sent over the next 10 s are `DECLINE CARD_FROZEN`.
  - A decision answered before the freeze commit carries a lower `card_version` than the freeze (EC-11).
  - An outage longer than 60 s fires `ProcessorSyncPending`.
  - After restore, over 200 freeze/unfreeze trials, sync is confirmed within 5 s at p99 (NFR-3).
- **Runs:** PR (single trial), nightly (200 trials)

### V-4: State machine, freeze source, If-Match rules and step-up on unfreeze
- **Type:** unit + integration
- **Verifies:** MO-2 · NFR-18 · EC-7, EC-8, EC-9, EC-12, EC-37, EC-39
- **Tasks:** T-1, T-2, T-10
- **Fixtures / data:** generated cards in every state and with every `freeze_source`.
- **Pass condition:**
  - **State machine:** 100 % of (state × command) pairs match IN-14, and all 16 source-precedence combinations are correct (`COMPLIANCE > FRAUD > OPS > USER`).
  - **Freeze:** with no `If-Match`, with a stale one, and with no `acr`, it returns 200 every time.
  - **Unfreeze:** a missing `If-Match` → 428 and a stale one → 409, with the card still `FROZEN`. Without step-up → 401.
  - **Cardholder unfreeze of an `OPS`, `FRAUD` or `COMPLIANCE` freeze:** 403, with an audit record.
  - **Repeated freeze:** `NO_CHANGE` is audited and `version` is unchanged.
  - **`CLOSED` card:** every command returns 409.
  - **`PENDING_ISSUE` card:** freeze and unfreeze return 409 `CARD_NOT_ACTIVE` and change nothing (EC-39).
- **Runs:** PR

### V-5: Authorization-decision webhook load test
- **Type:** load (k6)
- **Verifies:** MO-2 · NFR-8, NFR-15 · EC-33
- **Tasks:** T-33, T-34
- **Fixtures / data:** 100,000 synthetic cards in staging, 10 % frozen and 5 % closed; signed requests generated by `tests/load/webhook-decisions.js`.
- **Pass condition** (profiles in §10.2):
  - At P-base (300 decisions/s, 30 min): server-time p99 ≤ 150 ms, error rate < 0.01 %, 0 responses slower than 1 s.
  - At P-stress (600/s, 15 min): p99 ≤ 300 ms (assumed stress target: twice the base budget) and no errors other than 503.
  - With 600 ms database latency injected, 99 % of responses are 503 within 520 ms (deadline rule of IN-19).
  - Every decision is correct for the card's state.
- **Runs:** pre-release

### V-6: Stand-in, webhook security and refunds on frozen cards
- **Type:** integration + manual drill
- **Verifies:** MO-2 · NFR-15 · EC-33, EC-34, EC-35, EC-36
- **Tasks:** T-15, T-34, T-35
- **Fixtures / data:** `fixtures/processor-webhooks/stand-in-approve-frozen.json`, `stand-in-approve-active.json`, `stand-in-decline-frozen.json`, `refund-frozen.json`, `refund-closed.json`; forged, stale and replayed requests.
- **Pass condition:**
  - **Stand-in records:** every stand-in event produces exactly one `STAND_IN` audit record.
  - **Approval on a frozen card:** it raises `StandInApprovalOnFrozenCard` within 60 s with the runbook link. The other two stand-in fixtures raise no P1.
  - **Bad requests:** a bad signature, a timestamp more than 300 s off, and a replayed `request_id` each give 401, a `WEBHOOK_REJECTED` record and a security alert.
  - **Refunds:** on a frozen card → `APPROVE CREDIT_ALLOWED`; on a closed card → `DECLINE CARD_CLOSED`.
  - **Drill:** a staging game-day drill of EC-36 is held each quarter and recorded in the runbook with the date and sign-off of the Head of Fraud.
- **Runs:** PR (integration), quarterly (drill)

### V-7: Limit validation and step-up on increases
- **Type:** unit (property-based) + integration
- **Verifies:** MO-3 · NFR-18 · EC-13, EC-14, EC-17, EC-37
- **Tasks:** T-3, T-13, T-14
- **Fixtures / data:** 10,000 generated limit triples per run (Kotest property testing), including boundaries 0, 1, ceiling, ceiling + 1 and 2^53−1.
- **Pass condition:**
  - **Validation:** every valid triple is accepted. Every invalid triple is rejected with the documented code and field, and nothing is applied.
  - **Bad JSON values:** `150.5`, `"1500"` and `1.5e3` → 422.
  - **Step-up:** an increase without step-up → 401. A mixed change without step-up → 401. A decrease or an unchanged set with a normal session → 200.
- **Runs:** PR

### V-8: Limit propagation, period behaviour and reset times
- **Type:** integration
- **Verifies:** MO-3 · NFR-4 · EC-15, EC-16
- **Tasks:** T-3, T-11, T-14
- **Fixtures / data:** processor sandbox (staging); injected clock at `2026-01-31T23:59:59.999Z`, `2026-12-31T23:59:59.999Z` and `2028-02-29T12:00:00.000Z`.
- **Pass condition:**
  - **Enforcement:** the per-transaction limit applies to the very next webhook decision. Over 200 changes, period controls reach the processor within 30 s at p99.
  - **Reset times:** `daily_resets_at` and `monthly_resets_at` equal the next 00:00 UTC and the next 1st 00:00 UTC at each injected time.
  - **Lowered limit:** a daily limit lowered below the day's spend → the next purchase that day is declined (EC-15).
- **Runs:** PR (clock cases), nightly (propagation)

### V-9: Transaction projection matches the ledger
- **Type:** reconciliation + integration
- **Verifies:** MO-4 · NFR-5 · EC-21, EC-22, EC-35
- **Tasks:** T-15, T-16
- **Fixtures / data:** `fixtures/processor-webhooks/` (purchase, tip post, FX post, reversal, refund, decline, out-of-order posting, refund on frozen card), `fixtures/ledger/postings.json`, expected snapshot `fixtures/ledger/expected-transactions.json`.
- **Pass condition:**
  - **Correctness:** the projection equals the expected snapshot field by field, and `LedgerMatchCheck` reports 0 mismatches.
  - **Idempotency:** replaying the stream twice changes nothing.
  - **Freshness:** in staging, 1,000 sandbox events are visible through the API within 10 s at p95 and 30 s at p99 (NFR-5).
- **Runs:** PR (fixtures), nightly (lag)

### V-10: Pagination stability and cursor integrity
- **Type:** integration
- **Verifies:** MO-4 · NFR-6 · EC-18, EC-19, EC-20, EC-23
- **Tasks:** T-17
- **Fixtures / data:** one card with 250 transactions; one empty card; a card of another customer.
- **Pass condition:**
  - **Stable paging:** paging with `limit=25`, with 10 inserts between pages, returns every pre-existing row exactly once, in strict `(occurred_at, id)` descending order.
  - **Bad cursors:** an edited, a foreign and a 24 h 01 min old cursor → 400. `limit=101` → 422.
  - **Edge cards:** the empty card → 200 and `[]`. The other customer's card → 404 and an `ACCESS_DENIED` audit record.
- **Runs:** PR

### V-11: Ops search, roles and data masking
- **Type:** integration + e2e
- **Verifies:** MO-5 · NFR-7, NFR-12, NFR-17 · EC-28
- **Tasks:** T-18, T-19, T-20
- **Fixtures / data:** ops tokens for each role with and without MFA; `fixtures/customers.json`; an erased customer.
- **Pass condition:**
  - **Roles:** every role × permission pair matches the T-18 matrix.
  - **Search rules:** `last4` alone → 422 and an audit record. The 121st search in a minute → 429.
  - **Masking:** a scan of all responses finds 0 unmasked emails (for roles without `VIEW_FULL_EMAIL`), 0 names, addresses, PANs or tokens.
  - **Erasure:** the erased customer cannot be found by email or customer ID.
- **Runs:** PR (integration), nightly (e2e)

### V-12: Audit completeness
- **Type:** reconciliation
- **Verifies:** MO-5, MO-6, MO-7 · NFR-9 · EC-27
- **Tasks:** T-20, T-21, T-22, T-25, T-28
- **Fixtures / data:** the full nightly e2e suite (V-1, V-2, V-4, V-7, V-10, V-11, V-14 flows) run with unique `correlation_id`s; the command log of each service.
- **Pass condition:**
  - **Records match commands:** for every state-changing command and every ops read in the run there is exactly one audit record with the same `correlation_id` and action, and no audit record without a command (0 orphans either way).
  - **Forced audit failure:** with the audit insert forced to fail, the request returns 500 and no state change is visible (EC-27).
  - **Authorization decisions:** each day, the `auth.decisions.v1` events match the processor's non-stand-in `authorization.*` events with 0 missing.
- **Runs:** nightly

### V-13: Hash-chain integrity and WORM retention
- **Type:** integration
- **Verifies:** MO-6 · NFR-9, NFR-10
- **Tasks:** T-23, T-24, T-32
- **Fixtures / data:** a test bucket without Object Lock (tamper cases) and the real `audit-worm` bucket in staging.
- **Pass condition:**
  - **Tampering:** a changed field and a deleted record are both detected, with the correct first bad sequence.
  - **WORM protection:** deleting or overwriting a WORM object fails, and retention is the write time + 7 years (± 1 day) on 100 sampled objects.
  - **Relay:** killing the relay mid-batch causes 0 lost and 0 duplicate records, and delivery is within 60 s at p99 at 100 events/s.
- **Runs:** PR (tamper), nightly (WORM and delivery)

### V-14: Maker-checker negative tests
- **Type:** integration + e2e
- **Verifies:** MO-7 · NFR-11 · EC-9, EC-24, EC-25, EC-26
- **Tasks:** T-18, T-26, T-27, T-28, T-29
- **Fixtures / data:** one maker and two checker accounts per role; cards with `FRAUD` freezes; an injected clock.
- **Pass condition:**
  - **Four-eyes:** self-approval → 403. An `ops_agent` approving → 403.
  - **Expiry and staleness:** a request after 24 h → `EXPIRED` and 409. A card changed after submission → `STALE` and nothing applied.
  - **Concurrency:** in 50 runs of two concurrent approvals, each request executes exactly once.
  - **Crash:** an executor crash injected between the card change and the status update still ends with exactly one card change.
  - **Fraud freeze:** an approved `LIFT_FREEZE` lifts it, while the cardholder alone cannot (EC-9).
  - **Audit:** every transition is audited.
- **Runs:** PR (integration), nightly (e2e)

### V-15: Reconciliation with seeded drift
- **Type:** reconciliation + load
- **Verifies:** MO-8 · NFR-13 · EC-5, EC-30
- **Tasks:** T-30, T-31
- **Fixtures / data:** `fixtures/recon/seeded-drift.json` (6 seeded differences among 10,000 cards, including a card known only to the processor); 1 M synthetic cards against a stubbed processor for capacity.
- **Pass condition:**
  - **Detection:** exactly 6 drift records of the right types. A second run adds none.
  - **Healing:** follows the more-restrictive rule, and no card is unfrozen and no limit raised. With the flag off, nothing changes.
  - **Capacity:** the 1 M-card run finishes within 30 minutes.
- **Runs:** PR (fixture), pre-release (capacity)

### V-16: Read-your-writes with replica lag injected
- **Type:** integration (fault injection)
- **Verifies:** MO-1, MO-2, MO-3 · NFR-16
- **Tasks:** T-2, T-8, T-10, T-14
- **Fixtures / data:** PostgreSQL primary plus a replica with 5 s of injected lag.
- **Pass condition:** for each of create, freeze, unfreeze and limits, 500 iterations of "write, then immediate `GET /v1/cards/{id}`" return the new state and `version` in 100 % of cases. A single stale read fails the item.
- **Runs:** PR (50 iterations), nightly (500)

### V-17: PAN and CVV leak scan
- **Type:** integration + automated scan
- **Verifies:** MO-6 · NFR-10, NFR-12 · EC-38
- **Tasks:** T-4, T-6, T-15
- **Fixtures / data:** processor sandbox payloads seeded with test card numbers in fields `pan`, `card_number`, `cvv`, `track2`, and in free-text fields.
- **Pass condition:**
  - After the full nightly suite, scan every log line (last 24 h), every text and JSON column of all schemas, every Kafka topic of the feature, a trace sample, the `webhook-raw` bucket and 1,000 WORM objects.
  - The scan looks for Luhn-valid 13–19-digit numbers and the forbidden field names.
  - Pass: 0 hits outside the `[REDACTED_PAN]` marker, and every increment of `pan_redactions_total` traces back to a seeded input.
- **Runs:** nightly; PR runs the log and DB part

### V-18: API latency and rate-limit load test
- **Type:** load (k6)
- **Verifies:** MO-1, MO-2, MO-4 · NFR-1, NFR-2, NFR-7, NFR-8 · EC-31, EC-32
- **Tasks:** T-12, T-17, T-33
- **Fixtures / data:** 100,000 synthetic customers and cards in staging; processor stub with 300 ms latency; scripts `tests/load/cardholder-api.js`, `tests/load/ratelimit.js`.
- **Pass condition:**
  - **Latency at P-base:** reads p95 ≤ 300 ms and p99 ≤ 800 ms at 200 req/s per instance. Writes p95 ≤ 800 ms and p99 ≤ 2 s.
  - **Mass freeze:** at P-burst (50 freezes/s for 10 min), 0 freezes rejected and p99 ≤ 2 s.
  - **Rate limits:** the 61st read and the 11th write in a minute → 429. 100 freezes in a minute → all 200. The 11th toggle → the unfreeze gets 429 and one `TOGGLE_ABUSE` signal. The 4th creation in 24 h → 429 and `CARD_FARMING`.
  - **Soak:** a 2-hour P-soak with 0 failed synthetic probes.
- **Runs:** pre-release

### V-19: Manual compliance review before go-live
- **Type:** manual compliance review (this is checkpoint CP-3)
- **Verifies:** MO-1, MO-2, MO-3, MO-4, MO-5, MO-6, MO-7, MO-8 · NFR-9, NFR-10, NFR-11, NFR-12, NFR-17, NFR-18, NFR-19 · EC-36, EC-40
- **Tasks:** T-25, T-33, T-35
- **Fixtures / data:**
  - **Reports:** V-1 to V-18, V-20 and V-21 from the release candidate.
  - **Audit sample:** 50 audit records with step-up evidence.
  - **Retention evidence:** configuration exports for WORM retention, log retention and IdP MFA.
  - **Documents:** the DPIA, the runbooks, and the signed risk acceptance for EC-36.
- **Pass condition:**
  - The CP-3 checklist at the end of this section is complete, with every item "met" or with a dated remediation and an owner, and no open P1 item.
  - It is signed by the compliance officer, the DPO, InfoSec and the Head of Fraud.
- **Runs:** pre-go-live

### V-20: GDPR erasure
- **Type:** integration + e2e
- **Verifies:** MO-6 · NFR-17 · EC-29
- **Tasks:** T-21, T-24, T-32
- **Fixtures / data:** `fixtures/customers.json` profile `to_be_erased`: 2 cards (one open), 30 transactions, 1 approval request, and audit records.
- **Pass condition:** after `customer.erased.v1`:
  - **Data removed:** a scan of all `cards.*` and `ops.*` tables and of the search index finds 0 occurrences of the customer ID or email.
  - **Records kept:** retained records exist with one consistent `pse_` ID, the open card was closed with an audit record, and no pseudonym mapping exists.
  - **Audit intact:** the hash-chain verifier passes.
  - **Idempotent and on time:** re-delivery changes nothing, and the handler finished within 24 h (injected clock).
- **Runs:** PR (integration), nightly (e2e)

### V-21: Account-restriction auto-freeze
- **Type:** integration + e2e (Kafka with fault injection)
- **Verifies:** MO-2, MO-7 · NFR-19 · EC-9, EC-40, EC-41, EC-42, EC-43
- **Tasks:** T-1, T-9, T-27, T-28, T-33, T-36
- **Fixtures / data:** `fixtures/customer-events/` (`restricted-v1.json`, `restricted-v1-duplicate.json`, `active-v2.json`, `older-v1-after-v3.json`, `gap-v5-after-v2.json`, `closed-v3.json`, `invalid-status.json`); `fixtures/customers.json` profiles `five_cards_mixed` (one `ACTIVE`, three `FROZEN` by `USER`, `OPS` and `FRAUD`, one `PENDING_ISSUE`) and `no_cards`; customer-service stubbed (live status for the gap case); tokens for a cardholder, a maker and two checkers.
- **Pass condition:**
  - **Freeze:** after `restricted-v1`, every non-closed card of `five_cards_mixed` except the `PENDING_ISSUE` one is `FROZEN` with `COMPLIANCE`; each has one `ACCOUNT_RESTRICTION_APPLIED` audit record with actor `SYSTEM` and `correlation_id` = `event_id`. The webhook declines a purchase `CARD_FROZEN` and approves a refund, even with the processor status API down.
  - **Cardholder:** unfreeze of any of these cards → 403 `FREEZE_NOT_USER_OWNED`.
  - **Duplicates and order:** `restricted-v1-duplicate` and `older-v1-after-v3` change nothing and write no audit record.
  - **Gap:** `gap-v5-after-v2` applies the more restrictive of event and live status, writes `ACCOUNT_STATUS_GAP` and raises the P2 alert. **Invalid:** `invalid-status` ends in the DLQ topic with the P2 alert.
  - **Lifted:** after `active-v2`, no card is unfrozen and `ACCOUNT_RESTRICTION_LIFTED` is audited once. A `LIFT_FREEZE` submitted before `active-v2` is rejected with 403 `CUSTOMER_NOT_ELIGIBLE`; after it, it is approved by a second person and the card returns to its `prior_freeze_source` (the former `FRAUD` freeze stays in force).
  - **Issuing:** the `PENDING_ISSUE` card is frozen (`COMPLIANCE`) in the same transaction in which it activates.
  - **Capacity:** under P-hold (§10.2) the last card is frozen within 30 s at p99, and consumer lag stays below 60 s (NFR-19).
- **Runs:** PR (integration), nightly (e2e and P-hold)

### Review checkpoints (CP-1…CP-4)

| ID | Checkpoint | When | Who signs | Inputs | Exit criteria |
|---|---|---|---|---|---|
| CP-1 | **Design review** | Before wave 1 of §8.11 | Lead Product Engineer; tech leads of card-service, ops-console-api, audit-service; processor integration owner; InfoSec | This specification; ADRs 0001–0004; processor sandbox capability check (sync webhook, stand-in reporting, idempotency) | All IDs frozen; ADRs accepted; every open question closed or turned into an assumption in §12; A-1…A-14 confirmed or replaced (A-14 is resolved: §12.2); the traceability check in §11 has no gaps |
| CP-2 | **Security review** | Before the first staging release that the processor sandbox can reach, and again before go-live | InfoSec; external penetration tester; PCI QSA (scope confirmation) | Threat model (STRIDE) of the public API, the webhook listeners, the ops console and the audit path; penetration test of the public API and both webhooks; secret-rotation demo; V-17 results | No open critical or high finding; PCI scope confirmed as "no account data stored, processed or transmitted by our services"; HMAC and mTLS rotation demonstrated |
| CP-3 | **Compliance sign-off before go-live** (= V-19) | After the release candidate passes V-1 to V-18, V-20 and V-21 | Compliance officer; DPO; InfoSec; Head of Fraud | See V-19 | Checklist below complete and signed |
| CP-4 | **Post-launch review** | 14 days after go-live | Lead Product Engineer; Head of Fraud; ops lead | Production SLO report (§10.3); drift report from report-only reconciliation; all stand-in and sync-pending incidents | Decision on enabling `cards.recon.auto_heal.enabled` recorded; any SLO miss has an owner and a date |

**CP-3 checklist** (each item names its evidence)
1. No PAN or CVV in our systems: V-17 report and CP-2 QSA scope note (NFR-12).
2. Audit trail complete and tamper-evident: V-12 and V-13 reports, WORM retention export (NFR-9, NFR-10).
3. Four-eyes control works: V-14 report plus a walkthrough of one real request in staging (MO-7).
4. PSD2 step-up applied: V-1, V-4, V-7 reports; 50 sampled audit records of create, unfreeze and limit increase all carry `sca` (NFR-18).
5. GDPR: V-20 report; DPIA approved by the DPO; erasure runbook present (NFR-17).
6. Retention: WORM 7 years, logs 90 days, idempotency 24 h, transactions 24 months configured as in IN-18 (NFR-10).
7. Residual risk EC-36 accepted in writing by the Head of Fraud; the V-6 drill is done (EC-36).
8. Runbooks exist and are linked from their alerts: freeze sync failure, stand-in approval on frozen card, recon drift, audit chain break, GDPR erasure.
9. Controls are not behind feature flags (§6.2): configuration review of the flag service.
10. Maker-checker turnaround KPI is reported (NFR-11).
11. Account restrictions after card creation (A-14): V-21 report; runbook `docs/runbooks/account-restriction-freeze.md` present; a sample of restricted accounts in staging shows every non-closed card `COMPLIANCE`-frozen within 30 s and no automatic unfreeze (NFR-19).

---

## 10. Performance & Capacity

### 10.1 Assumed traffic model

Every number in §4 is sized against this model. All values are **assumed** (A-4 in §12). They describe the 12-month horizon; launch volume is 10 % of it, which gives the 10× headroom mentioned in NFR-13.

| Quantity | 12-month value | How it was derived | Drives |
|---|---|---|---|
| Non-closed cards | 1,000,000 | 650,000 customers × ~1.5 cards | NFR-13 |
| Authorizations | 1.5 M/day → average 17/s; peak hour 52/s; **design peak 300/s** | 1.5 authorizations per card per day; peak hour ×3; peak second ×6 | NFR-15, V-5 |
| Processor async events | 3 M/day → average 35/s; design peak 600/s | ~2 events per authorization (authorization + posting) | NFR-5 |
| Cardholder reads | 0.8 M/day → average 9/s; **design 200 req/s per instance**, at least 2 instances (N+1) | 20 % daily active customers × 6 reads | NFR-1, V-18 |
| Cardholder writes | ~10,000/day (5,000 freeze/unfreeze, 2,000 limit changes, 3,000 creations); normal peak 10/s | 0.5 % of cards toggled per day | NFR-2 |
| Mass-freeze burst | 50 freezes/s for 10 minutes | A public data-breach story makes many users freeze at once | NFR-2, NFR-8, V-18 |
| Ops users | 150; ~20 searches per user per hour; peak 2 searches/s in total | Support and fraud team size at 1 M cards | NFR-7 |
| Audit records | ~30,000/day plus stand-in reports; **relay design 100 events/s** | State changes + ops reads + system actions; ≥ 100× the average | NFR-9 |
| Reconciliation | 1 M cards in ≤ 30 min → **≥ 600 cards/s** | NFR-13 window | NFR-13, V-15 |
| Account-status events | ~500/day; burst 5,000 in 10 minutes (a bulk compliance action); **design 100 events/s** for 60 s, up to 5 cards each | About 0.05 % of customers change status per day | NFR-19, V-21 |

### 10.2 Load profiles and measurement rules

| Profile | Definition | Duration |
|---|---|---|
| **P-base** | The design peaks of §10.1 at once: 300 decisions/s, 200 reads/s per instance, 10 writes/s, 600 processor events/s, 2 ops searches/s | 30 min |
| **P-stress** | 2 × P-base | 15 min |
| **P-burst** | P-base plus 50 freezes/s | 10 min |
| **P-soak** | P-base | 2 h |
| **P-hold** | 100 `customer.account_status_changed.v1` events/s for 60 s, each for a customer with 5 cards (30,000 cards), on top of P-base | 5 min |

**Measurement rules**
- **Server time:** latency targets are server time, read from server-side histograms (`http_server_request_duration_seconds`, OpenTelemetry, buckets 5, 10, 25, 50, 100, 150, 200, 300, 500, 800, 1000, 2000, 5000 ms). Percentiles are computed over the merged histogram of all instances, never as an average of per-instance percentiles. k6 client-side numbers are reported next to them but do not decide pass or fail.
- **Error requests:** they count in the latency distribution.
- **Staging:** pre-release runs use the same instance types and database class as production, with half the instance count. Per-instance targets are checked per instance.
- **Production:** SLOs are tracked over a rolling 28-day window, with multi-window burn-rate alerts (1 h / 6 h) defined in T-33.

### 10.3 How each numeric NFR is measured

| NFR | What is measured | Tool and environment | Load profile | Statistic and pass | In production |
|---|---|---|---|---|---|
| NFR-1 | Read latency per route (card detail, card list, transaction page) | k6 `cardholder-api.js` + server histograms, staging | P-base, P-stress | p95 ≤ 300 ms, p99 ≤ 800 ms at P-base (V-18) | 28-day p95/p99 per route, burn-rate alert |
| NFR-2 | Write latency incl. processor call | k6 + server histograms, staging with 300 ms processor stub | P-base, P-burst | p95 ≤ 800 ms, p99 ≤ 2 s; P-burst: 0 rejected freezes (V-18) | Same, per route |
| NFR-3 | (a) enforcement after freeze; (b) commit → processor confirmation; (c) pending age | (a) V-3 integration; (b) histogram `processor_sync_latency_seconds{kind="status"}`; (c) gauge `oldest_pending_sync_age_seconds` | 200 freeze/unfreeze trials; P-base | (a) 100 % declines; (b) p99 ≤ 5 s; (c) alert at > 60 s | (b) and (c) continuously |
| NFR-4 | Commit → processor controls confirmed | Histogram `processor_sync_latency_seconds{kind="controls"}`, staging with sandbox | 200 limit changes | p99 ≤ 30 s (V-8) | Continuously |
| NFR-5 | Processor delivery timestamp → row visible through the API | Histogram `transaction_visibility_lag_seconds`, staging with sandbox | 1,000 events at P-base rate | p95 ≤ 10 s, p99 ≤ 30 s (V-9) | Continuously |
| NFR-6 | Page size limits, cursor validity, query plan | V-10 integration; `EXPLAIN` in CI on a 1 M-row fixture | — | Defaults and maxima exactly as NFR-6; the plan is an index range scan on `(card_id, occurred_at, public_id)` | Page-size distribution metric |
| NFR-7 | Each limit triggers at the configured count; freeze never limited | k6 `ratelimit.js`, staging | Scripted bursts | Exactly as V-18 | 429 rate per bucket on the dashboard |
| NFR-8 | Availability per endpoint class | Synthetic probes every 30 s from two locations outside the cluster (freeze path uses dedicated test cards); P-soak before go-live | P-soak | 0 failed probes in the soak | Monthly: successful probes ÷ all probes ≥ 99.95 % (freeze), 99.9 % (other cardholder APIs), 99.5 % (ops) |
| NFR-9 | Completeness; outbox → WORM lag; chain status | V-12 counts; histogram `audit_delivery_lag_seconds`; daily verifier result | Nightly suite; 100 events/s for V-13 | 0 orphans; p99 ≤ 60 s; chain OK | Daily verifier and lag, alert on breach |
| NFR-10 | Configured retention | API read of Object Lock retention on 100 sampled objects; log-store retention policy export | — | 7 years ± 1 day; logs 90 days (V-13, V-17) | Monthly automated configuration check |
| NFR-11 | Expiry; submit → decision time | V-14 with injected clock; histogram `approval_decision_latency_seconds` filtered to business hours | — | Expiry exactly at 24 h; KPI reported | Monthly KPI report: p95 ≤ 4 business hours |
| NFR-12 | No card data; TLS version; MFA | V-17 scan; TLS scanner against every listener; IdP configuration export and V-11 | Nightly suite | 0 hits; TLS < 1.2 refused; no ops login without MFA | Nightly scan, quarterly TLS scan |
| NFR-13 | Job duration and throughput | `recon_run_duration_seconds`, `recon_cards_per_second`; staging with 1 M synthetic cards and stubbed processor | 1 M cards | ≤ 30 min, ≥ 600 cards/s (V-15) | Every run; alert on failure or > 30 min |
| NFR-14 | Key retention boundary | V-1 with injected clock | — | Replay at 23 h 59 min, new request at 24 h 01 min | Replay-rate metric |
| NFR-15 | Webhook server time; deadline behaviour; availability | k6 `webhook-decisions.js` + listener histogram, staging; DB latency injection | P-base, P-stress | p99 ≤ 150 ms at P-base; 503 within 520 ms under slow DB (V-5) | 28-day p99; availability = 1 − (timeouts + 5xx reported by the processor ÷ all decisions) ≥ 99.99 % |
| NFR-16 | Read after own write with replica lag | V-16 with 5 s replica lag | 500 iterations per command | 100 % fresh reads | Synthetic write-then-read probe every minute on a test card |
| NFR-17 | Event received → `ERASURE_APPLIED` | V-20 with injected clock; histogram `erasure_completion_seconds` | — | ≤ 24 h internal target (legal limit 30 days) | Monthly report to the DPO with the maximum value |
| NFR-18 | Step-up enforced; evidence present | V-1, V-4, V-7; monthly audit query: share of create, unfreeze and increase records with `sca` | — | Tests pass; share = 100 % | Monthly audit query; step-up failure-rate dashboard |
| NFR-19 | Event `occurred_at` → last card of the customer `FROZEN` | V-21 with P-hold; histogram `account_hold_latency_seconds` and the consumer-lag gauge, staging | P-hold | p99 ≤ 30 s; lag < 60 s | Daily p99 of the histogram; alert `AccountHoldLag` when lag > 60 s for 1 min (P1) |

---

## 11. Traceability Matrix

Generated from the document itself. Cross-cutting tasks and checks (those serving every objective: T-3, T-4, T-33, V-19) are shown once in the last row instead of in every row. Sources: tasks from their traceability lines (§8), edge cases from §7.1, verification items from their `Verifies` lines (§9), measurements from §10.3. `X-a…X-b` means every ID from a to b inclusive.

### 11.1 Objective matrix

| MO | NFR | IN | EC | T | V |
|---|---|---|---|---|---|
| MO-1 | NFR-1, NFR-2, NFR-7, NFR-8, NFR-12, NFR-14, NFR-16, NFR-18 | IN-3, IN-4, IN-6, IN-8…IN-15, IN-17, IN-21…IN-23 | EC-1…EC-10, EC-12, EC-23, EC-28, EC-31, EC-32, EC-37…EC-39, EC-42, EC-43 | T-1, T-2, T-5…T-9, T-12 | V-1, V-2, V-16, V-18, V-19 |
| MO-2 | NFR-1…NFR-4, NFR-7, NFR-8, NFR-11, NFR-12, NFR-14…NFR-16, NFR-18, NFR-19 | IN-3, IN-4, IN-6, IN-8…IN-10, IN-12…IN-17, IN-19…IN-23 | EC-1, EC-2, EC-5, EC-7…EC-12, EC-23, EC-25, EC-26, EC-28, EC-31…EC-43 | T-1, T-2, T-5, T-6, T-9…T-12, T-28, T-34…T-36 | V-3…V-6, V-16, V-18, V-19, V-21 |
| MO-3 | NFR-2…NFR-4, NFR-8, NFR-12, NFR-14…NFR-16, NFR-18 | IN-1, IN-3, IN-4, IN-6…IN-13, IN-15, IN-17, IN-19…IN-22 | EC-1, EC-2, EC-5, EC-7, EC-10…EC-17, EC-23, EC-33…EC-39 | T-2, T-5, T-6, T-11, T-13, T-14, T-34 | V-7, V-8, V-16, V-19 |
| MO-4 | NFR-1, NFR-2, NFR-5…NFR-8, NFR-12 | IN-1…IN-3, IN-6, IN-9, IN-15, IN-19 | EC-11, EC-18…EC-23, EC-33, EC-35, EC-36, EC-38 | T-15…T-17 | V-9, V-10, V-18, V-19 |
| MO-5 | NFR-6, NFR-7, NFR-9, NFR-12, NFR-17 | IN-10, IN-15, IN-16, IN-22 | EC-9, EC-24, EC-28, EC-29, EC-31, EC-32 | T-12, T-18…T-20, T-25 | V-11, V-12, V-19 |
| MO-6 | NFR-6, NFR-9, NFR-10, NFR-12, NFR-17 | IN-3, IN-6, IN-10, IN-13, IN-16…IN-18 | EC-24, EC-27, EC-29, EC-38 | T-18, T-21…T-25, T-32 | V-12, V-13, V-17, V-19, V-20 |
| MO-7 | NFR-3, NFR-9, NFR-11, NFR-12, NFR-19 | IN-3, IN-8, IN-10…IN-14, IN-16, IN-23 | EC-3, EC-4, EC-6…EC-9, EC-12, EC-13, EC-24…EC-26, EC-39…EC-43 | T-1, T-7, T-18, T-26…T-29, T-36 | V-12, V-14, V-19, V-21 |
| MO-8 | NFR-2…NFR-5, NFR-12, NFR-13, NFR-15 | IN-9, IN-12…IN-16, IN-18…IN-20, IN-23 | EC-5, EC-10, EC-30, EC-33, EC-36, EC-38, EC-43 | T-6, T-9, T-11, T-15, T-30, T-31, T-35 | V-3, V-15, V-19 |
| **All MOs** (cross-cutting) | NFR-1…NFR-19 | IN-1…IN-7, IN-10, IN-11, IN-15 | EC-16, EC-17, EC-23, EC-28, EC-33, EC-36, EC-38, EC-40, EC-41 | T-3, T-4, T-33 | V-19 |

### 11.2 Coverage check: edge cases

| EC | Scenario | Tasks | Verified by |
|---|---|---|---|
| EC-1 | Retry after client timeout | T-5, T-8 | V-1 |
| EC-2 | Idempotency key reused for another request | T-5 | V-1 |
| EC-3 | Card cap reached (A-3, A-13) | T-7, T-8 | V-2 |
| EC-4 | Customer not eligible (A-14) | T-7, T-8 | V-2 |
| EC-5 | Processor slow or failing during issuance | T-6, T-8, T-9, T-30 | V-1, V-15 |
| EC-6 | Unsupported currency | T-7 | V-2 |
| EC-7 | Stale device unfreezes after a newer freeze | T-1, T-2, T-10 | V-4 |
| EC-8 | Repeated command | T-1, T-10 | V-4 |
| EC-9 | Cardholder tries to lift a freeze that is not theirs | T-1, T-10, T-20, T-28, T-36 | V-4, V-14, V-21 |
| EC-10 | Processor status API down when freezing | T-6, T-10, T-11, T-34 | V-3 |
| EC-11 | Authorization racing a freeze | T-16, T-34 | V-3 |
| EC-12 | Any command on a closed card | T-1, T-2, T-10, T-14 | V-4 |
| EC-13 | Invalid limit value | T-13 | V-7 |
| EC-14 | Inconsistent limits | T-13 | V-7 |
| EC-15 | Limit lowered below amount already spent | T-14 | V-8 |
| EC-16 | Limit period seen in local time | T-3, T-14 | V-8 |
| EC-17 | Amount not an integer of minor units | T-3, T-13 | V-7 |
| EC-18 | Card with no transactions | T-17 | V-10 |
| EC-19 | New transactions arrive during paging | T-17 | V-10 |
| EC-20 | Tampered or expired cursor | T-17 | V-10 |
| EC-21 | Pending authorization posts with a different amount | T-16 | V-9 |
| EC-22 | Reversal or refund | T-16 | V-9 |
| EC-23 | Access to another customer's card | T-4, T-10, T-14, T-17 | V-10 |
| EC-24 | Maker approves own request | T-18, T-27 | V-14 |
| EC-25 | Request expired or target changed | T-26…T-29 | V-14 |
| EC-26 | Two checkers approve at once | T-27, T-28 | V-14 |
| EC-27 | Audit write fails | T-22…T-24 | V-12 |
| EC-28 | Ops search too broad | T-12, T-19, T-33 | V-11 |
| EC-29 | GDPR erasure of a cardholder | T-19, T-21, T-32 | V-20 |
| EC-30 | Drift between us and the processor | T-30, T-31 | V-15 |
| EC-31 | Rapid freeze/unfreeze toggling | T-12 | V-18 |
| EC-32 | Card farming (A-13) | T-8, T-12 | V-18 |
| EC-33 | Webhook timeout or 5xx | T-15, T-33…T-35 | V-5, V-6 |
| EC-34 | Forged or replayed webhook call | T-34 | V-6 |
| EC-35 | Refund or credit on a frozen card (A-3) | T-16, T-34 | V-6, V-9 |
| EC-36 | **Residual risk:** stand-in approval on a locally frozen card | T-11, T-15, T-35 | V-6, V-19 |
| EC-37 | Step-up missing or expired | T-8, T-10, T-14 | V-1, V-4, V-7 |
| EC-38 | Card data appears in an inbound payload | T-4, T-6, T-15 | V-17 |
| EC-39 | Command on a card that is still being issued | T-1, T-10, T-14 | V-4 |
| EC-40 | Account restricted or closed while cards exist (A-14) | T-36 | V-19, V-21 |
| EC-41 | Duplicate, out-of-order, gap or invalid account-status event (A-14) | T-33, T-36 | V-21 |
| EC-42 | Restriction lifted (A-14) | T-1, T-27, T-28, T-36 | V-21 |
| EC-43 | Card still being issued while the account is restricted (A-14) | T-9, T-36 | V-21 |

### 11.3 Coverage check: non-functional requirements

| NFR | Requirement | Tasks | Verified by | Measured in |
|---|---|---|---|---|
| NFR-1 | Cardholder read latency (card detail, card list, transaction page) | T-17, T-33 | V-18 | §10.3 |
| NFR-2 | Cardholder write latency (create, freeze, unfreeze, limits), including the synchronous processor call | T-6, T-8, T-10, T-33 | V-1, V-18 | §10.3 |
| NFR-3 | Freeze enforcement and processor sync | T-10, T-11, T-31, T-33…T-36 | V-3 | §10.3 |
| NFR-4 | Limit propagation to processor controls | T-11, T-14, T-33 | V-8 | §10.3 |
| NFR-5 | Transaction freshness | T-15, T-16, T-33 | V-9 | §10.3 |
| NFR-6 | Pagination of lists (transactions, ops search, audit query) | T-17, T-19, T-25, T-33 | V-10 | §10.3 |
| NFR-7 | Rate limits | T-8, T-10, T-12, T-19, T-33 | V-11, V-18 | §10.3 |
| NFR-8 | Availability (monthly) | T-10, T-33, T-34 | V-5, V-18 | §10.3 |
| NFR-9 | Audit completeness and delivery | T-21…T-24, T-33 | V-12, V-13, V-19 | §10.3 |
| NFR-10 | Retention | T-23, T-32, T-33 | V-13, V-17, V-19 | §10.3 |
| NFR-11 | Maker-checker timing | T-26…T-29, T-33 | V-14, V-19 | §10.3 |
| NFR-12 | Security of card data and access | T-4, T-6, T-15, T-18, T-20, T-25, T-27, T-33 | V-11, V-17, V-19 | §10.3 |
| NFR-13 | Reconciliation job | T-30, T-33 | V-15 | §10.3 |
| NFR-14 | Idempotency | T-5, T-33 | V-1 | §10.3 |
| NFR-15 | Authorization-decision webhook | T-33…T-35 | V-5, V-6 | §10.3 |
| NFR-16 | Read-your-writes | T-8, T-10, T-14, T-33 | V-16 | §10.3 |
| NFR-17 | Privacy and data minimisation | T-19, T-21, T-32 | V-11, V-19, V-20 | §10.3 |
| NFR-18 | Strong customer authentication for risk-raising actions | T-8, T-10, T-14, T-33 | V-1, V-4, V-7, V-19 | §10.3 |
| NFR-19 | Account-restriction freeze latency | T-33, T-36 | V-19, V-21 | §10.3 |

### 11.4 Implementation notes applied by tasks

| IN | Applied by |
|---|---|
| IN-1 | T-3, T-13, T-16 |
| IN-2 | T-3, T-16, T-17 |
| IN-3 | T-2, T-3, T-17, T-21, T-26 |
| IN-4 | T-2, T-3 |
| IN-5 | T-3 |
| IN-6 | T-2, T-3, T-16, T-17, T-21 |
| IN-7 | T-3, T-14 |
| IN-8 | T-5, T-8, T-10, T-14, T-27, T-28 |
| IN-9 | T-6, T-9, T-11, T-15, T-30, T-31 |
| IN-10 | T-4, T-7, T-12, T-13, T-18, T-19, T-25, T-27 |
| IN-11 | T-4, T-7, T-13 |
| IN-12 | T-6…T-9, T-11 |
| IN-13 | T-1, T-2, T-8…T-10, T-14, T-22, T-26…T-28, T-36 |
| IN-14 | T-1, T-10, T-28, T-31, T-36 |
| IN-15 | T-4, T-6, T-15, T-19, T-20, T-34 |
| IN-16 | T-10, T-18…T-22, T-25…T-28, T-31, T-35, T-36 |
| IN-17 | T-2, T-22…T-24 |
| IN-18 | T-23, T-30, T-32 |
| IN-19 | T-15, T-34 |
| IN-20 | T-34, T-35 |
| IN-21 | T-8, T-10, T-14 |
| IN-22 | T-5, T-8, T-10, T-12, T-14 |
| IN-23 | T-9, T-27, T-28, T-36 |

---

## 12. Glossary & Assumptions

### 12.1 Glossary

| Term | Meaning in this specification |
|---|---|
| **acr / auth_time / amr** | OIDC token claims: the authentication context class (`urn:psd2:sca` after strong customer authentication), when the user last authenticated, and the methods used (`mfa` for ops). Used by IN-21 and T-18 |
| **Audit record** | One immutable entry of the audit trail (MO-6, IN-16), identified by `aud_…`, hash-chained, stored in WORM storage |
| **Authorization** | The processor's request to approve or decline a card payment. Our part is the card-controls decision (IN-19); balance and fraud checks stay with the processor |
| **Authorization-decision webhook** | Our synchronous endpoint the processor calls on every authorization (IN-19, T-34) |
| **Checker / maker** | The person who approves / submits a sensitive ops request. They must be different people (four-eyes, MO-7) |
| **Drift** | A difference between our card state or limits and the processor's (MO-8, T-30) |
| **ETag / If-Match** | HTTP headers carrying the card `version` for optimistic locking (IN-13) |
| **Fail-safe** | A risk-reducing action (freeze, limit decrease) must succeed regardless of stale versions, rate limits or processor outages |
| **freeze_source** | Who placed a freeze: `USER`, `OPS`, `FRAUD` or `COMPLIANCE` (system, on account restriction); precedence `COMPLIANCE > FRAUD > OPS > USER` (IN-14) |
| **account hold** | The automatic `COMPLIANCE` freeze of every non-closed card of a customer whose account is `RESTRICTED` or `CLOSED`; lifted only by maker-checker (IN-23, A-14) |
| **Hash chain** | Each audit record stores the hash of the previous one, so any change or deletion is detectable (IN-17) |
| **Idempotency key** | Client-generated key that makes a retried write return the original result instead of repeating it (IN-8) |
| **ISO 4217 / minor units** | Currency codes and their exponent; EUR 1.00 = 100 minor units (IN-1) |
| **Keyset cursor** | Pagination that continues after the last seen `(occurred_at, id)` instead of using offsets, so pages stay stable under inserts (T-17) |
| **last4** | The last four digits of the card number; the only part of it we hold |
| **MCC** | Merchant category code, sent by the processor with each authorization |
| **mTLS / HMAC** | Mutual TLS (both sides present certificates) and a keyed hash signature; together they authenticate the processor's calls (IN-19) |
| **Object Lock (compliance mode)** | Object-storage setting that makes an object undeletable and unchangeable until its retention date, even for administrators (WORM) |
| **Outbox (transactional)** | A table written in the same database transaction as a business change, later relayed to Kafka / WORM; guarantees no change without its record (IN-16) |
| **PAN / CVV** | Primary account number (full card number) and card verification value. Never received, stored or logged by our services (NFR-12) |
| **p95 / p99** | The value under which 95 % / 99 % of measured requests fall (§10.2) |
| **Posting** | The final settlement of an authorized transaction, possibly with a different amount (EC-21) |
| **Processor** | The external card-issuing processor that holds the card number, talks to the card network and calls our webhook |
| **Pseudonymisation** | Replacing a customer ID with a random `pse_` ID with no stored mapping (EC-29, T-32) |
| **Read-your-writes** | After a successful write, the same user's next read shows it (NFR-16) |
| **Reversal / refund** | A credit that undoes all or part of an earlier debit; shown as its own row with a negative amount (EC-22) |
| **SCA / step-up** | Strong customer authentication under PSD2; step-up is asking for it again before a risk-raising action (NFR-18, IN-21) |
| **Stand-in** | The processor deciding an authorization on its own data when our webhook does not answer in time (IN-20, EC-33, EC-36) |
| **UUIDv7 / Crockford base32** | Time-ordered UUID and the case-insensitive encoding used for public IDs (IN-3) |
| **WORM** | Write once, read many: storage that cannot be altered after writing |
| **ADR** | Architecture decision record: a short document in `docs/adr/` explaining one design decision |
| **Alert severity (P1, P2)** | P1 pages the on-call engineer immediately, 24/7. P2 opens a ticket for the owning team and notifies its chat channel, to be handled within one business day. A "security alert" is a P2 to InfoSec unless this specification says P1 |
| **Break-glass** | Emergency, time-limited and separately approved access to production data or systems; itself audited, procedure owned by the platform team (A-11) |
| **Business hours** | Monday to Friday, 08:00–18:00 in the ops team's local time, excluding public holidays (assumed); used by NFR-11 |
| **Case reference** | `CASE-` followed by 6 or more digits: the support or fraud case that justifies an ops action or read (IN-16) |
| **DPIA** | Data protection impact assessment: the privacy risk assessment that the DPO approves before go-live (CP-3) |
| **Game-day drill** | A planned exercise in staging that causes a failure on purpose to test alerts, runbooks and people (V-6) |
| **Head of Fraud** | The accountable business owner for fraud risk; accepts the residual risk of EC-36 |
| **KYC** | Know your customer: identity verification done by customer-service before the customer reaches us; we only read its result (`kyc_status`) |
| **Per-transaction, daily and monthly limits; product ceiling** | The three spending limits a card carries (MO-3). The product ceiling is the highest value a cardholder may set for each |
| **QSA** | Qualified security assessor: the PCI DSS auditor (CP-2) |
| **SSO** | Single sign-on through the corporate identity provider, with MFA, for ops staff |

### 12.2 Assumptions

These are decisions taken so the specification can be executed without guessing. Each must be confirmed or replaced at design review (CP-1). If one changes, the IDs it affects must be updated in the same change.

| ID | Assumption | Affects |
|---|---|---|
| A-1 | The issuer operates in the EU/EEA; PSD2, GDPR and PCI DSS v4.0 apply. Legal references in §4 are engineering interpretations to be confirmed by Legal and Compliance | NFR-9, NFR-10, NFR-12, NFR-17, NFR-18 |
| A-2 | The processor offers: a synchronous authorization-decision webhook with a 1 s timeout and stand-in reporting, idempotency keys on commands, HMAC-signed webhooks, a sandbox, and a reveal iframe for the full card number | IN-19, IN-20, T-6, T-34, T-35 |
| A-3 | Product values: currencies EUR, USD, GBP; 5 non-closed cards per customer; default and maximum limits as in MO-1 and MO-3; refunds allowed on frozen cards | MO-1, MO-3, EC-3, EC-35 |
| A-4 | The traffic model of §10.1 (1 M cards at 12 months, launch at 10 %) | §4 numeric NFRs, §10 |
| A-5 | Stack: Kotlin 2, Spring Boot 3, JVM 21, PostgreSQL 16, Kafka with Avro, Redis 7, S3-compatible storage with Object Lock | §6, §8 |
| A-6 | One production region with a standby; disaster recovery targets (RPO/RTO) are owned by the platform team and are outside this specification | NFR-8 |
| A-7 | identity-service issues `acr = urn:psd2:sca` and `auth_time` after an SCA challenge; the corporate IdP issues `groups` and `amr` claims for ops users | IN-21, T-8, T-18 |
| A-8 | customer-service publishes `customer.erased.v1` and remains the owner of the link between `customer_id` and the person | IN-18, T-32 |
| A-9 | The ledger is the system of record for posted transactions; our projection is a view for the cardholder and may be rebuilt from processor events | MO-4, T-16 |
| A-10 | Server clocks are NTP-synchronised to within 100 ms; the ±300 s webhook timestamp window allows for processor clock skew | IN-6, IN-19 |
| A-11 | Ops users act only through ops-console-api; nobody has direct write access to production databases outside a break-glass procedure that is itself audited | MO-6, MO-7 |
| A-12 | Data-subject access (GDPR Art. 15), portability and rectification requests are handled by customer-service; our services support them through audit query and export (T-25). Only erasure (Art. 17) is implemented here | NFR-17, T-25 |
| A-13 | Cardholders cannot close cards themselves: closing is an ops action under maker-checker (MO-7). Card expiry, renewal and replacement are out of scope: an expired card stays `ACTIVE` locally and the processor declines it | §1, MO-7, IN-14, EC-3, EC-32 |
| A-14 | **Resolved (product decision).** customer-service already publishes `customer.account_status_changed.v1` (fields in §6.1); card-service consumes it. When an account becomes `RESTRICTED` or `CLOSED`, all its non-closed cards are frozen with `freeze_source = COMPLIANCE`, which the cardholder cannot lift. When the restriction is lifted the cards are **not** unfrozen automatically: unfreezing goes through maker-checker (`LIFT_FREEZE`), allowed only while the account is `ACTIVE`. Eligibility at card creation is still read from customer-service (EC-4). The event is a dependency, not built here; delivery is at-least-once and ordered per customer by `status_version` (IN-23) | MO-1, MO-2, MO-7, NFR-19, IN-23, EC-4, EC-40, EC-41, EC-42, EC-43, T-7, T-9, T-20, T-27, T-28, T-33, T-36 |
