# Homework 3 Plan: Virtual Card Lifecycle Specification Package

## Context
Homework 3 ([TASKS.md](homework-3/TASKS.md)) is graded on a **specification package**, not on code. It needs a layered `specification.md`, plus `agents.md`, one editor rules file and `README.md`. The template in [specification-TEMPLATE-example.md](homework-3/specification-TEMPLATE-example.md) is a minimal starting point that we must go beyond. This plan fixes scope, IDs, objectives, edge cases, NFR numbers, context, tasks and file structure **before** any spec text is written, so the spec is traceable from goals down to tasks.

**What happens after approval:** this plan is copied verbatim to `homework-3/docs/PLAN.md`, and work stops there. No `specification.md`, `agents.md`, `CLAUDE.md` or `README.md` is written yet.

Role: Lead Product Engineer, regulated FinTech (EU-based card issuer, PCI DSS scope-reduced via tokenization).

---

## 1. Scope and stakeholders

**In scope:** Cardholders can create, freeze and unfreeze virtual debit cards, set limits on them and view their transactions. Internal ops and compliance staff get a console with card search, an immutable audit trail, and maker-checker approval for sensitive actions. All of it sits on top of an existing external card processor.

**Out of scope:** Physical cards, the processor's authorization engine and balance/fraud decisioning (our only part in an authorization is the card-controls decision webhook: card state + per-transaction limit), KYC onboarding, account funding and top-ups, disputes and chargebacks, notification delivery, and full PAN/CVV display (that stays inside the vault's iframe and is never handled by our services).

| Stakeholder | Goal |
|---|---|
| Cardholder (end-user) | Get a usable card instantly, stop spending at once if something feels wrong, control their own spend, see accurate history |
| Ops agent (maker) | Find a customer's card fast, act on support or fraud cases without seeing data they don't need |
| Ops supervisor / compliance officer (checker) | Approve or reject sensitive actions with full context. No one acts alone on high-risk changes |
| Compliance / internal audit | Get a complete, tamper-evident record of who did what, when and why, exportable for regulators |
| Fraud & risk | Freeze cards quickly, and get freezes that the cardholder can't lift |
| InfoSec / PCI QSA | Keep PAN out of our systems, enforce least privilege, keep evidence for PCI DSS controls |
| Card processor (external system) | Receive consistent, idempotent card state and limit commands |

---

## 2. ID scheme and traceability

| Prefix | Meaning | Example | Lives in |
|---|---|---|---|
| `MO-n` | Mid-level objective (observable outcome) | MO-2 Freeze takes effect | spec §Mid-Level Objectives |
| `NFR-n` | Non-functional & policy target | NFR-15 Auth-decision webhook p99 ≤ 150 ms | spec §Non-Functional & Policy |
| `IN-n` | Implementation note / guardrail | IN-4 Money as integer minor units | spec §Implementation Notes |
| `EC-n` | Edge case / failure mode with expected behavior | EC-7 Concurrent freeze + unfreeze | spec §Edge Cases |
| `T-n` | Low-level task (one deliverable slice) | T-10 Freeze/unfreeze endpoints | spec §Low-Level Tasks |
| `V-n` | Verification item (test, check, review) | V-5 Webhook load test | spec §Verification |
| `CP-n` | Review checkpoint (design, security, compliance, post-launch) | CP-3 Compliance sign-off | spec §Verification |
| `A-n` | Assumption to confirm at CP-1 | A-4 Traffic model | spec §Glossary & Assumptions (each assumption is referenced back from the IDs it affects) |

Rules:
- IDs are stable. A retired ID is never reused; it is marked `(withdrawn)`.
- Every `T-n` header carries a line `Serves: MO-x · Applies: IN-a, NFR-b · Covers: EC-c · Verified by: V-d`, and ends with **Acceptance criteria** checkboxes.
- Every `EC-n` row has columns: trigger · expected user-visible outcome · system behavior · audit/compliance implication · covered by T/V.
- Every `V-n` names its type (unit / integration / contract / e2e / load / reconciliation / manual compliance review), its fixture, and its pass condition.
- **Traceability matrix** at the end of the spec: one row per MO with columns `MO | NFR | IN | EC | T | V`. A second, smaller **coverage check** table lists each EC and NFR → the T and V that address it, so an orphan (an EC or NFR with no T or V) is visible. Rule in agents.md: no orphans allowed.

---

## 3. Mid-level objectives (draft, 8)

| ID | Objective: what changes in the world |
|---|---|
| MO-1 | **Card creation.** A KYC-verified cardholder can create a virtual card in a supported currency and see it `ACTIVE`, with last4, expiry and default limits, in one request. Retrying the request never creates a second card. At most 5 non-closed cards per customer. |
| MO-2 | **Freeze / unfreeze.** After a cardholder freezes a card and gets a 200, every new authorization on it is declined. Our authorization-decision webhook reads the committed local state, so the freeze holds even while the processor status sync is pending. Unfreezing restores approvals. A freeze placed by ops or fraud (`freeze_source = OPS/FRAUD`) cannot be lifted by the cardholder. |
| MO-3 | **Spending limits.** Cardholders set per-transaction, daily and monthly limits (minor units, card currency) within the product ceiling. The per-transaction limit is enforced at once by our authorization-decision webhook. Period limits are enforced by the processor's controls within the propagation budget. Responses carry `daily_resets_at` and `monthly_resets_at` (UTC instants) so the UI can show local reset times. An invalid limit set is rejected as a whole with field-level errors. |
| MO-4 | **Transaction view.** Cardholders see a paginated, newest-first list of pending and posted transactions for their card. Amounts, merchant, status and UTC timestamps match the ledger, and the read lag after a processor event stays within budget. |
| MO-5 | **Ops search & card view.** An ops user with the right role finds cards by customer ID, card ID, last4 + expiry, or email. Results show masked data only, and every search and view is itself audited. |
| MO-6 | **Immutable audit trail.** Every state-changing action (user, ops, system) and every ops read of a customer's card data produces exactly one audit record (actor, action, target, before/after, reason, correlation ID, UTC time). Records are append-only, hash-chained, queryable, and exportable by compliance. |
| MO-7 | **Maker-checker.** Sensitive ops actions (lift an OPS/FRAUD freeze, close a card, raise limits above the product ceiling, override the card-count cap) take effect only after a second, distinct, authorized user approves. Requests expire after 24 h, and the full request lifecycle is audited. |
| MO-8 | **State consistency with the processor.** Card state and limits in our system and at the processor converge. A daily reconciliation job reports any drift. Drift is auto-healed toward the more restrictive state and raised to ops. |

---

## 4. Edge cases and failure modes (draft, 39)

Grouped. Each will become an `EC-n` row with expected behavior and audit implication.

**Creation (MO-1)**
1. A client timeout leads to a retry with the same `Idempotency-Key`: the same card comes back, not a second one.
2. The same `Idempotency-Key` is reused with a different body → 409 `IDEMPOTENCY_KEY_REUSED`.
3. The customer already has 5 non-closed cards → 422 `CARD_LIMIT_REACHED`.
4. The customer's KYC is not `VERIFIED`, or the account is restricted or closed → 403 `CUSTOMER_NOT_ELIGIBLE`, no processor call.
5. The processor times out during issuance → the card stays `PENDING_ISSUE`. A retry worker resolves it by idempotent lookup at the processor. The user sees "creating" and never a duplicate card.
6. The currency is unsupported for the customer's account → 422 with a field error.

**Freeze / unfreeze (MO-2)**
7. A stale unfreeze arrives after a newer freeze (queued offline, slow network, second device) → **freeze never needs `If-Match` and always succeeds; unfreeze requires `If-Match`** because it loosens a control. Missing → 428 `PRECONDITION_REQUIRED`, stale → 409 `VERSION_CONFLICT`, and the card stays frozen. All card commands take a row lock and commit in order.
8. Freezing an already frozen card → 200 with the state unchanged (idempotent no-op). The no-op is audited with `result=NO_CHANGE`.
9. The cardholder tries to unfreeze an OPS/FRAUD freeze → 403 `FREEZE_NOT_USER_OWNED`. The attempt is audited.
10. The processor status API is down when a freeze is requested → the freeze is committed locally (`FROZEN`, `processor_sync = PENDING`) and the status sync is retried with backoff. The user gets 200 "frozen". The freeze is still enforced, because the processor calls our authorization-decision webhook on every authorization and the webhook reads the committed local state and declines (`CARD_FROZEN`). A sync still pending after 60 s raises an alert.
11. An authorization whose webhook decision was returned before the freeze committed is approved → it is shown as a normal transaction, not reversed. The ordering is by DB commit and is documented as accepted behavior.
12. Any action on a `CLOSED` card → 409 `CARD_CLOSED`. Closed is terminal.

**Limits (MO-3)**
13. A negative, zero (where not allowed), non-integer or over-ceiling value → 422 with per-field errors. Nothing is applied.
14. Inconsistent limits (per-transaction > daily, or daily > monthly) → 422 `LIMITS_INCONSISTENT`.
15. A limit is lowered below the amount already spent in the current period → accepted. Further spend in the period is declined; there is no retroactive reversal.
16. Period boundaries are in UTC, not the user's local time: for a user in UTC+2 the daily limit resets at 02:00 local time (03:00 in summer time). Periods stay in UTC, and every card/limits response carries `daily_resets_at` and `monthly_resets_at` as UTC instants so the UI shows "resets at 02:00" in the user's zone. A limit change near the boundary applies to the period in which it commits.
17. A limit is sent as a float or a string with decimals → rejected. Only integer minor units are accepted.

**Transactions (MO-4)**
18. A card with no transactions → 200 with an empty list and no cursor. This is not an error.
19. New transactions arrive while the user pages → cursor pagination keeps pages stable, with no duplicates and no skips.
20. A tampered or expired cursor → 400 `INVALID_CURSOR`.
21. A pending authorization later posts with a different amount (tip, FX) → the row is updated in place by the processor transaction ID, both amounts are kept, and the status is `POSTED`.
22. A reversal or refund arrives → it is shown as its own row linked to the original, with an opposite-sign amount.
23. A user requests a card they don't own → 404, never 403, so the card's existence is not leaked. The attempt is audited as `ACCESS_DENIED`.

**Ops, audit, maker-checker (MO-5, MO-6, MO-7)**
24. A maker tries to approve their own request → 403 `SELF_APPROVAL_FORBIDDEN`.
25. A request expires (24 h), or its target changed since submission (version mismatch) → it cannot be approved, the state becomes `EXPIRED` or `STALE`, and the maker must resubmit.
26. Two checkers approve concurrently → exactly one approval is applied. The second gets 409.
27. The audit store write fails → the business action is rolled back (transactional outbox in the same DB transaction). The action never succeeds without its audit record.
28. An ops search is too broad (for example, a last4 alone) → rejected with "add a second criterion". This prevents bulk enumeration. Unusual search volume per ops user raises an alert.
29. A GDPR erasure request arrives for a customer with cards → PII in profile fields is pseudonymized. Audit and transaction records are kept for the legal retention period (lawful basis: legal obligation), and the customer reference is replaced by a pseudonymous ID.

**Consistency, abuse (MO-8, cross-cutting)**
30. Reconciliation finds the processor `ACTIVE` while we have `FROZEN` → the processor is re-frozen (most restrictive wins), a drift record is created, and ops is alerted.
31. Rapid freeze/unfreeze toggling (more than 10 per 10 minutes on one card) → the extra **unfreeze** gets 429 and a fraud signal event is emitted. A freeze is never rate-limited (fail-safe).
32. Rapid card create/close cycling (card farming) → the creation rate limit applies, and a fraud signal is emitted.
33. The authorization-decision webhook times out (> 1 s) or returns 5xx → the processor applies **stand-in**: it decides using the processor-side status and controls last synced from us. Residual risk: a freeze whose sync is still pending AND a webhook outage at the same time lets an authorization through. This is bounded by NFR-15 availability and the 60 s sync-pending alert, and documented as a risk the business accepts. Each stand-in decision is reported in the processor's `authorization.*` event and audited as `STAND_IN`.
34. A webhook call arrives with a bad signature, a stale timestamp (> 5 min) or a replayed request ID → it is rejected with 401 and no decision is made (the processor then applies stand-in). The rejection is audited and alerted as a possible spoofing attempt.
35. A refund or credit authorization arrives on a `FROZEN` card → the webhook approves it (`CREDIT_ALLOWED`) so the customer is never denied their money; the card stays frozen. A `CLOSED` card still declines.
36. **Residual risk:** a freeze is committed locally (`processor_sync = PENDING`) while the webhook is unavailable → the processor's stand-in may approve a purchase on a locally frozen card. Required: P1 alert `StandInApprovalOnFrozenCard`, runbook `docs/runbooks/stand-in-approval-on-frozen-card.md`, fraud review of every such approval, accepted risk owned by the Head of Fraud.
37. Step-up (PSD2 SCA) is missing or expired on create, unfreeze or a limit increase → 401 `STEP_UP_REQUIRED`, retry with the same `Idempotency-Key`. Freeze and limit decreases never ask for step-up.
38. A card number (`pan`, `card_number`, `cvv`…) appears in an inbound processor payload, or a Luhn-valid number in a log line → the field is dropped or redacted and a security alert is raised.
39. Freeze or unfreeze on a card still in `PENDING_ISSUE` → 409 `CARD_NOT_ACTIVE` (retryable); the webhook already declines every authorization on it. Limits may still be set and sync on activation.

---

## 5. NFR targets (labelled "assumed target" or "regulatory" in the spec)

| ID | Target | Reason (one line) |
|---|---|---|
| NFR-1 | Cardholder read APIs (card detail, transaction page) p95 ≤ 300 ms, p99 ≤ 800 ms | Mobile-app screen loads feel instant under ~300 ms. The p99 allows for a cold cache |
| NFR-2 | Write APIs (create, freeze, limits) p95 ≤ 800 ms, p99 ≤ 2 s, including the processor call | A synchronous processor round-trip typically takes 200–600 ms; users tolerate ~1 s for a security action |
| NFR-3 | Freeze enforcement: 0 s at our webhook (every authorization decided after the freeze commits is declined). Processor-side status sync ≤ 5 s p99 (defense in depth for stand-in). Sync-pending alert after 60 s | Fraud loss window. Network authorizations arrive continuously, so the primary control must not depend on an async sync |
| NFR-4 | Limit propagation to the processor ≤ 30 s p99 | Less urgent than freeze, but the user expects a "now" effect |
| NFR-5 | Transaction read-after-processor-event lag ≤ 10 s p95 | Users check the app right after paying at a till |
| NFR-6 | Pagination: cursor-based, default 25, max 100 items per page, newest first | Fits a mobile screen and bounds DB cost per call |
| NFR-7 | Rate limits per cardholder: 60 reads/min, 10 writes/min, 3 card creations/24 h, 10 freeze/unfreeze toggles per card per 10 min (only unfreeze is rejected); ops: 120 searches/min per user. 429 with `Retry-After`. **Freeze is exempt from every rate limit** | Stops abuse and enumeration with no effect on normal use |
| NFR-8 | Availability: freeze path 99.95 %/month, other cardholder APIs 99.9 %, ops console 99.5 % (business hours priority) | Freeze is a security control and needs higher availability; the ops tool is internal |
| NFR-9 | Audit: 100 % of state changes have an audit record committed atomically with the change (outbox). Delivery to the WORM store ≤ 60 s p99, zero loss, hash-chain verified daily | Regulators expect complete, tamper-evident trails. Atomicity beats "best effort" |
| NFR-10 | Audit retention 7 years in WORM storage; app logs 90 days, PAN-free | Typical EU/UK financial record-keeping horizon. PCI DSS log retention is ≥ 1 year |
| NFR-11 | Maker-checker request expiry 24 h; checker decision p95 ≤ 4 business hours (operational KPI) | Stale approvals are a control weakness; ops can staff to 4 h |
| NFR-12 | Security: TLS 1.2+; OIDC tokens (cardholder) and SSO + MFA (ops); RBAC; zero PAN/CVV in our services, logs or DB (only processor token + last4) | PCI DSS scope reduction plus least privilege |
| NFR-13 | Reconciliation job: full card population ≤ 30 min for 1 M cards, runs daily at 02:00 UTC | Finishes well before the business day; scales with the planned card base |
| NFR-14 | Idempotency keys retained 24 h | Covers mobile retry windows and offline queues |
| NFR-15 | Authorization-decision webhook: p99 ≤ 150 ms server time; the processor's timeout is 1 s, after which stand-in applies. Availability 99.99 %/month. It reads card state from the primary DB only (no cache, no replica) | Card networks give the issuer ~2 s end to end; the processor needs most of that. 99.99 % keeps the stand-in residual risk (EC-33) small |
| NFR-16 | Read-your-writes: after a 200 on create, freeze, unfreeze or limits, the same user's `GET /cards/{id}` returns the new state and `version` at once (served from the primary, never a replica or stale cache) | A user who has just frozen a card and sees "active" will panic, retry or call support. Consistency of one's own writes is part of trust in a security control |
| NFR-17 | Privacy & data minimisation: only the personal data each purpose needs; audit records hold IDs, not names; erasure completed ≤ 30 days by pseudonymisation, keeping records under legal retention (EC-29). *Regulatory:* GDPR Art. 5(1)(c), 12(3), 17(3)(b) | Erasure and legal record-keeping conflict; pseudonymisation satisfies both |
| NFR-18 | PSD2 step-up (SCA): card creation, unfreeze and limit increases need an SCA-verified session (step-up valid 5 min); freeze and limit decreases need only a normal session. *Regulatory:* PSD2 Art. 97(1)(c) | Actions that raise what a stolen session could spend need step-up; risk-reducing actions must never be slowed down |
| NFR-19 | Account-restriction freeze: when a customer's account becomes `RESTRICTED` or `CLOSED`, all non-closed cards are frozen (`COMPLIANCE`) within 30 s p99 of the event, consumer lag included; alert at lag > 60 s. *Assumed target.* Resolves A-14 (IN-23, T-36, V-21) |

**Coverage rules for NFR-17/18 (binding for later steps):**
- NFR-18 MUST be covered by acceptance criteria in **T-8** (card creation), **T-10** (unfreeze only; freeze stays without step-up) and **T-14** (limit increases only; decreases stay without step-up).
- NFR-17 is covered by **T-32** (GDPR erasure) and verified by **V-20**. V-20 MUST also be referenced in the "Verified by" line of at least one MO in `specification.md` (it is not yet).

---

## 6. Hypothetical beginning / ending context

**Beginning context (exists before work starts):**
- `identity-service`: OIDC issuer for cardholders (`sub` = `customer_id`); ops SSO via a corporate IdP with MFA and group claims (`ops_agent`, `ops_supervisor`, `compliance_officer`).
- `customer-service`: REST `GET /customers/{id}` returning `kyc_status`, `account_status`, `home_currency`.
- `ledger-service`: owns posted balances; publishes `ledger.transaction.*` events.
- External **card processor API** (sandbox available): `POST /cards`, `PATCH /cards/{token}/status`, `PUT /cards/{token}/controls`; async webhooks `authorization.*`, `transaction.*`. Supports an idempotency header. It also supports a **synchronous authorization-decision webhook**: for every authorization it calls the issuer's endpoint (HMAC-signed, with a timestamp and request ID), waits up to **1 s**, and on timeout or 5xx falls back to **stand-in** (its own copy of the card status and controls we last synced). The processor still owns balance checks, fraud scoring and network messaging. The endpoint itself does not exist yet: building it is T-34.
- PCI **token vault + reveal iframe**, owned by the processor and out of our scope.
- Shared infra: PostgreSQL 16 (one schema per service), Kafka, Redis, S3-compatible object storage with Object Lock (WORM), OpenTelemetry collector, a secrets manager.
- Repo skeleton: `services/` and `docs/adr/`, with an empty `services/card-service/` scaffold. Assumed stack: Kotlin 2 + Spring Boot 3 on JVM 21, Gradle, JUnit 5 + Testcontainers, k6 for load; a common choice in regulated banking, and it gives us a native `BigDecimal` for display-only conversions.
- No card, audit or approval tables exist yet.

**Ending context (after all tasks are done):**
- `services/card-service/` with modules `cards/`, `limits/`, `transactions/`, `idempotency/`, `processor-client/`, `webhooks/` (async events), `auth-decision/` (synchronous `POST /internal/processor/auth-decisions`, primary-DB reads, decline codes `CARD_FROZEN`, `CARD_CLOSED`, `CARD_NOT_ACTIVE`, `PER_TXN_LIMIT_EXCEEDED`), `reconciliation/`.
- `services/ops-console-api/` with modules `search/`, `approvals/` (maker-checker), `audit-query/`.
- `services/audit-service/`: outbox relay → Kafka `audit.events.v1` → WORM bucket `audit-worm/` with daily hash-chain verification.
- DB migrations: `cards`, `card_limits`, `card_state_history`, `transactions_view`, `idempotency_keys`, `approval_requests`, `audit_outbox`, `recon_drift`.
- API contracts: `contracts/card-api.v1.yaml`, `contracts/ops-api.v1.yaml` (OpenAPI 3.1), `contracts/events/*.avsc`.
- Test suites per service (unit, integration with Testcontainers, contract against the processor sandbox, e2e, k6 load scripts), plus fixtures `fixtures/customers.json` and `fixtures/processor-webhooks/`.
- Dashboards and alerts: freeze propagation, drift, audit lag, 429 rate.
- Docs: `docs/runbooks/freeze-sync-failure.md`, `docs/runbooks/recon-drift.md`, `docs/adr/` for the key decisions.

The homework deliverables themselves (`specification.md`, etc.) are separate from this hypothetical ending context and are listed in §9.

---

## 7. Low-level task outline (36 tasks; the original 25–35 range is exceeded on purpose for A-14)

**Foundation (serves all MOs)**
- T-1 Card domain model & state machine (`PENDING_ISSUE → ACTIVE ⇄ FROZEN → CLOSED`, freeze_source) · MO-1/2/7
- T-2 DB migrations for cards, limits, state history, with optimistic `version` · MO-1/2/3
- T-3 Money & ID value types (minor units + ISO 4217, prefixed UUIDv7 IDs, UTC instant) · all
- T-4 Error envelope, error-code catalog & PAN-safe log redaction (`libs/errors`, `libs/log-redaction`) · all · EC-23, EC-38
- T-5 Idempotency middleware (key + request hash, 24 h, replay response) · MO-1/2/3
- T-6 Processor client with timeouts, retries, circuit breaker, idempotency header · MO-1/2/3/8

**MO-1 Creation**
- T-7 Eligibility check against customer-service (KYC, account status, card cap)
- T-8 `POST /cards` handler (PENDING_ISSUE → processor → ACTIVE) · NFR-18 step-up in acceptance criteria
- T-9 Pending-issue resolver worker (EC-5)

**MO-2 Freeze/unfreeze** (T-34 and T-35 are listed here in the spec; T-34 also serves MO-3)
- T-10 `POST /cards/{id}/freeze` and `/unfreeze` with freeze_source rules · NFR-18 step-up on unfreeze only
- T-11 Processor status sync with `processor_sync = PENDING` retry/backoff and the 60 s alert (no local auth fallback here; enforcement is T-34)
- T-12 Redis rate limiter (`libs/rate-limit`) with per-route policies, the freeze exemption, the unfreeze toggle limit and fraud signal events (EC-31, EC-32)

**MO-3 Limits**
- T-13 Limit validation rules (ceiling, consistency, integer minor units)
- T-14 `PUT /cards/{id}/limits` + processor controls sync; response includes `daily_resets_at` / `monthly_resets_at` (EC-16) · NFR-18 step-up on increases only
- T-34 (MO-2/3) Authorization-decision webhook `POST /internal/processor/auth-decisions`: HMAC + timestamp + replay check, primary-DB read of state and per-transaction limit, decision + reason code, p99 ≤ 150 ms, every decision audited asynchronously via the outbox so auditing never blocks the decision path · MO-2/3 · NFR-3/15 · EC-10/11/33/34

**MO-4 Transactions**
- T-15 Processor webhook ingestion (signature check, dedupe by event ID)
- T-16 Transaction projection (pending → posted, reversals linked)
- T-17 `GET /cards/{id}/transactions` with an opaque, signed cursor

**MO-5 Ops search**
- T-18 Ops RBAC roles & permission matrix
- T-19 Ops search endpoint (criteria rules, masking, minimum-criteria guard)
- T-20 Ops card detail view (masked, with state history)

**MO-6 Audit**
- T-21 Audit event schema (`audit.events.v1`) and field rules (no PII beyond IDs)
- T-22 Transactional outbox writer used by every command
- T-23 Outbox relay → WORM store, with hash chaining
- T-24 Daily hash-chain verifier job + alert
- T-25 Audit query & CSV/JSON export for compliance (itself audited)

**MO-7 Maker-checker**
- T-26 Approval request model & lifecycle (`PENDING/APPROVED/REJECTED/EXPIRED/STALE`)
- T-27 Submit / approve / reject endpoints (self-approval ban, version check, concurrency)
- T-28 Executor that applies the approved action atomically with its audit record
- T-29 Expiry sweeper (24 h)

**MO-8 Reconciliation**
- T-30 Daily reconciliation job (compare state and limits, record drift)
- T-31 Auto-heal toward the most restrictive state + ops alert

**Cross-cutting verification & ops**
- T-32 GDPR erasure handler and retention purge (pseudonymize, keep regulated records, purge per IN-18) · NFR-17 · EC-29 · verified by V-20
- T-33 Observability: SLO metrics, dashboards, alerts for NFR-1…NFR-16 and NFR-18 (step-up failure rate), and k6 load scripts

Each task in the spec will use an extended template: *Prompt · Files to CREATE/UPDATE · Functions · Details · Serves/Applies/Covers/Verified-by · Acceptance criteria (checkboxes)*. - T-35 Stand-in monitor: detect stand-in approvals on locally frozen cards, P1 alert `StandInApprovalOnFrozenCard` and runbook `docs/runbooks/stand-in-approval-on-frozen-card.md` · MO-2/8 · EC-36

**Every task (all 35) ends with checkbox acceptance criteria** (typically 3–6 checkable items, each naming the EC, NFR or V it proves where applicable).

**Verification items: fixed numbering V-1…V-21** (the MO "Verified by" lines in `specification.md` already use these IDs; §9 Verification must define them with exactly these numbers):

| V | Check | Main targets |
|---|---|---|
| V-1 | Card creation end to end + idempotent retry + step-up | MO-1, NFR-18, EC-1/2/5/37 |
| V-2 | Eligibility and 5-card cap | MO-1, EC-3/4/6 |
| V-3 | Freeze enforced while the processor status API is stubbed down | MO-2, NFR-3, EC-10 |
| V-4 | Freeze state machine, `freeze_source`, If-Match rules (freeze never, unfreeze always), step-up on unfreeze only, `PENDING_ISSUE` card | MO-2, NFR-18, EC-7/8/9/12/37/39 |
| V-5 | Authorization-decision webhook load test | NFR-15 |
| V-6 | Webhook stand-in fault injection, signature/replay checks, refund on frozen card, stand-in alert drill | EC-33/34/35/36 |
| V-7 | Limits validation (property-based) + step-up on increases only | MO-3, NFR-18, EC-13/14/17/37 |
| V-8 | Limit propagation + reset-time test | NFR-4, EC-15/16 |
| V-9 | Transaction projection matches the ledger | MO-4, NFR-5, EC-21/22 |
| V-10 | Pagination stability + tampered cursor | NFR-6, EC-18/19/20 |
| V-11 | Ops search: roles, masking, minimum criteria | MO-5, EC-28 |
| V-12 | Audit completeness check (commands = audit records per correlation ID) | MO-6, NFR-9, EC-27 |
| V-13 | Hash-chain tamper test | MO-6, NFR-9 |
| V-14 | Maker-checker negative tests | MO-7, NFR-11, EC-24/25/26 |
| V-15 | Reconciliation with seeded drift | MO-8, NFR-13, EC-30 |
| V-16 | Read-your-writes with replica lag injected | NFR-16 |
| V-17 | PAN/CVV leak scan of logs, DB, events, traces | NFR-12, EC-38 |
| V-18 | Latency and rate-limit load test | NFR-1/2/7/8, EC-31/32 |
| V-19 | Manual compliance review checkpoint before go-live | all MOs |
| V-20 | GDPR erasure test (pseudonymised, retained records intact) | NFR-17, EC-29, T-32 |
| V-21 | Account-restriction auto-freeze (duplicate, out-of-order, gap, invalid events; no auto-unfreeze; maker-checker lift only while account `ACTIVE`; P-hold capacity) | MO-2, MO-7, NFR-19, EC-9/40/41/42/43, T-36 |

The checks in V-1…V-21 above cover per-MO e2e checks, a freeze-enforcement test (commit a freeze with the processor status API stubbed down → the next webhook decision is a decline), a webhook latency load test (NFR-15) and a stand-in fault-injection test (EC-33), a **read-your-writes test** (NFR-16: for each of create/freeze/unfreeze/limits, a GET right after the 200 returns the new state and `version`, run with replica lag injected to prove the read goes to the primary), a reset-time test (EC-16: `daily_resets_at` correct across UTC midnight and month end), limits property-based tests, pagination stability test, audit completeness check (count of commands = count of audit records per correlation ID), hash-chain tamper test, maker-checker negative tests, reconciliation fixture with seeded drift, PAN-leak log scan, and a manual compliance review checkpoint before go-live.

---

## 8. Industry practices → spec layer

| Practice | Where it lives (primary) | Also reinforced in |
|---|---|---|
| PCI DSS scope reduction (no PAN/CVV stored or logged, token + last4 only) | NFR-12 (policy) | IN (data handling), agents.md "never" list, CLAUDE.md, V (log scan) |
| Audit trail (append-only, hash chain, atomic outbox, 7-year WORM) | MO-6 + NFR-9/10 | IN (outbox pattern), T-21…T-25, EC-27 |
| Idempotency (key + body hash, 24 h, replay) | IN | NFR-14, T-5, EC-1/2/8, agents.md |
| Money format (integer minor units + ISO 4217; no floats; banker's rounding only at display) | IN | T-3, T-13, EC-17, CLAUDE.md |
| Maker-checker / four-eyes | MO-7 | NFR-11, T-26…T-29, EC-24/25/26 |
| GDPR (minimization, pseudonymization, erasure vs legal retention, purpose limitation in ops search) | NFR-17 | IN, T-32, EC-29, V-20 |
| PSD2 strong customer authentication (step-up for risk-raising actions) | NFR-18 | T-8, T-10 (unfreeze), T-14 (increases) acceptance criteria |
| UTC time (ISO 8601 `Z`, periods computed in UTC, server clock only) | IN | EC-16, T-3 |
| Error semantics (envelope, stable codes, 404-not-403 for others' resources, 409 vs 422 rules, no internal detail leak) | IN | T-4, EC table, agents.md |
| Least privilege / RBAC / MFA for ops | NFR-12 | T-18, MO-5 |
| Optimistic concurrency (`version`, `If-Match`) | IN | EC-7/26, T-2 |
| Fail-safe to the more restrictive state (freeze never needs `If-Match` and is never rate-limited; unfreeze needs the current version) | IN-13 | NFR-7, EC-7/10/30/31/36, T-10/T-11/T-12/T-31/T-35 |
| Issuer-side authorization controls (synchronous decision webhook, signed, with defined stand-in; credits always approved) | MO-2 + NFR-15 | Beginning context, IN-19/20, T-34, T-35, EC-33…36 |
| Read-your-writes consistency for security actions | NFR-16 | IN (primary reads for the card resource), V (lag-injected test) |

---

## 9. Structure of the supporting files

**`homework-3/specification.md`**: Header (title, instruction line, version) · 1 High-level objective + scope sentence · 2 Stakeholders · 3 Mid-level objectives (MO-1…MO-8) · 4 Non-functional & policy (NFR table: assumed / regulatory) · 5 Implementation notes (IN-1…IN-22, grouped) · 6 Context: beginning / ending · 7 Edge cases & failure modes (EC table + key-flow narratives) · 8 Low-level tasks (T-1…T-35, grouped by MO) · 9 Verification plan (V-1…V-20 + checkpoints CP-1…CP-4) · 10 Performance & capacity (traffic model, how each NFR is measured) · 11 Traceability matrix + coverage checks · 12 Glossary & assumptions (A-1…A-14).

**`homework-3/agents.md`** (agent guidelines, tool-agnostic):
1 Purpose & how to use the spec (read order, ID references in commits/PRs) · 2 Tech stack assumptions · 3 Domain rules (card states, freeze_source, limits, maker-checker) · 4 Hard "never" rules (PAN/CVV, floats for money, local time, bypassing audit, self-approval, logging PII) · 5 Always rules (idempotent writes, outbox audit, version checks, most-restrictive fail-safe) · 6 Code style & naming · 7 Error handling & codes · 8 Testing & verification expectations (which V a task must satisfy, fixtures, no orphan EC/NFR) · 9 How to treat edge cases (look up EC-n, ask when uncovered, never invent limits) · 10 Security & compliance checklist before PR · 11 When to stop and ask a human.

**`homework-3/CLAUDE.md`** (Claude Code editor rules, short and imperative, like homework-2's):
Project one-liner + pointer to spec/agents.md/PLAN · Layout · Naming (IDs, files, error codes, events) · Patterns to use · Patterns to avoid · FinTech-sensitive defaults (money, time, masking, audit) · Doc-editing rules for this homework (keep IDs stable, update the traceability matrix with every change, mark assumed targets).

**`homework-3/README.md`**: Header (Student Name, Date Submitted, AI Tools Used, matching homeworks 1–2) · Task summary · Package contents (file table) · Rationale (layering, ID scheme, how NFR numbers were chosen, verification depth, why maker-checker covers exactly those actions) · Industry best practices table with links to `specification.md` sections and IDs · How to read the spec (suggested path) · Assumptions & limitations.

**`homework-3/docs/PLAN.md`**: this plan.

---

## Execution after approval
1. Create `homework-3/docs/PLAN.md` with the content of this plan.
2. Stop. Do not write the spec, agents.md, CLAUDE.md or README.md, and do not commit.

## Verification of this step
- `homework-3/docs/PLAN.md` exists and contains §1–§9.
- Checklist: 8 MOs (6–8 ✓), 43 ECs (≥ 20 ✓), 19 NFRs each with a number + reason, 21 V items, 36 tasks (25–35 exceeded on purpose, A-14), all with checkbox acceptance criteria, ID scheme + matrix described, practices mapped to layers, file structures defined.
- `git status` shows only that one new file.


## Update 2026-12-13: A-14 resolved (spec v1.2)

- customer-service publishes `customer.account_status_changed.v1` (existing, a dependency). card-service consumes it (IN-23, T-36): `RESTRICTED` or `CLOSED` freezes all non-closed cards with the new `freeze_source = COMPLIANCE` (precedence `COMPLIANCE > FRAUD > OPS > USER`, cardholder cannot lift). A lifted restriction does **not** unfreeze: maker-checker `LIFT_FREEZE`, allowed only while the account is `ACTIVE`, restoring the earlier source (`prior_freeze_source`).
- New: NFR-19, IN-23, EC-40 (restriction), EC-41 (duplicate, out-of-order, gap, invalid events), EC-42 (restriction lifted), EC-43 (card still being issued), T-36, V-21, `P-hold` load profile. A-14 is a decision record in §12.2. Counts: MO 8, NFR 19, IN 23, EC 43, T 36, V 21, CP 4, A 14.
