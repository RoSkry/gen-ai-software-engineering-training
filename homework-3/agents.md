# Agent Guidelines: Virtual Card Lifecycle

Rules for any AI coding agent that implements [specification.md](specification.md). They are tool-agnostic. Where a rule comes from the specification, its ID is given, and the specification wins if the two ever differ.

---

## 1. Purpose and read order

This repository specifies three services on top of an external card processor: `card-service`, `ops-console-api` and `audit-service` (spec §1). The system moves money-adjacent state in a regulated setting (PSD2, PCI DSS, GDPR), so **being predictable matters more than being clever**.

**Read in this order, every session:**
1. [specification.md](specification.md): the *what* and *why*. Read §1 to §3 once; read the task you were given (§8), and every ID it lists in `Serves`, `Applies` and `Covers`.
2. `agents.md` (this file): the *how to behave*.
3. [CLAUDE.md](CLAUDE.md): short editor rules and defaults for Claude Code. If an editor rules file conflicts with this file, this file wins; if either conflicts with the specification, the specification wins.

**How to work on a task**
1. Open the task `T-n` in §8. Read its header line: `Serves` (MO), `Applies` (IN and NFR), `Covers` (EC), `Verified by` (V), `Depends on` (T), `Assumes` (A).
2. Read each referenced ID where it is defined (MO §3, NFR §4, IN §5, EC §7, V §9, A §12.2).
3. Check that every task in `Depends on` is done. If not, stop (section 11).
4. Implement only what the task's *Create / update*, *Functions* and *Details* list. The acceptance criteria are your definition of done: tick a box only when a test proves it.

**Reference IDs everywhere.**
- Commit message: `T-10: freeze and unfreeze endpoints (MO-2, EC-7, EC-9, V-4)`. One task per commit where possible.
- PR title starts with the task ID; the description lists the MO, EC, NFR and V IDs it satisfies and the acceptance criteria it ticks.
- Code comments and test names cite the ID that explains a non-obvious rule (`// EC-35: refunds are approved on a frozen card`). Never cite an ID that does not exist.

---

## 2. Tech stack assumptions (spec A-5)

| Layer | Choice |
|---|---|
| Language / runtime | Kotlin 2, JVM 21 |
| Framework | Spring Boot 3 |
| Build | Gradle (multi-module: `services/*`, `libs/*`) |
| Database | PostgreSQL 16, one database `virtualcards`, schemas `cards`, `ops`, `audit`; Flyway migrations |
| Messaging | Kafka with Avro and a schema registry |
| Cache / rate limit | Redis 7 (rate limits only; **never** card state, IN-13, NFR-15, NFR-16) |
| Audit archive | S3-compatible storage with Object Lock (WORM) |
| Tests | JUnit 5, Testcontainers, WireMock, Toxiproxy, k6 |
| Contracts | OpenAPI 3.1 (`contracts/*.yaml`), Avro (`contracts/events/*.avsc`) |

Do not add a framework, database, queue or library that is not in this table without asking (section 11). Paths in tasks use the shorthand of spec §8 (`card/` = `services/card-service/src/main/kotlin/com/vcards/card/`).

---

## 3. Domain rules you must keep in your head

**Card states** (IN-14). `PENDING_ISSUE → ACTIVE ⇄ FROZEN → CLOSED`.
- `CLOSED` is terminal (EC-12): every command returns 409 `CARD_CLOSED`.
- Freeze and unfreeze on `PENDING_ISSUE` return 409 `CARD_NOT_ACTIVE` (EC-39). The webhook already declines everything on such a card.
- Any transition not in the IN-14 table is a programming error, not a user error.
- Cardholders cannot close cards. Closing is an ops action under maker-checker (A-13, MO-7).

**Freeze sources and precedence** (IN-14, EC-9). A frozen card has exactly one `freeze_source`:

`COMPLIANCE > FRAUD > OPS > USER`

- A freeze on an already frozen card raises the source to the higher one and **never lowers it**.
- The cardholder can lift only a `USER` freeze. For `OPS`, `FRAUD` or `COMPLIANCE`: 403 `FREEZE_NOT_USER_OWNED`.
- `COMPLIANCE` is set **only** by the account-status consumer (IN-23, T-36) when the account becomes `RESTRICTED` or `CLOSED`. No public or ops endpoint may set it. When it replaces a lower source, the old one is stored in `prior_freeze_source` and restored on lift.
- A lifted restriction never unfreezes anything automatically (EC-42). Unfreezing goes through maker-checker `LIFT_FREEZE`, allowed only while the stored account status is `ACTIVE`.

**Freeze enforcement** (MO-2, IN-19). The authorization-decision webhook decides from the committed local state on the primary database, within the 500 ms internal deadline. Purchases on a frozen card are declined `CARD_FROZEN`; refunds and credits are approved `CREDIT_ALLOWED` (EC-35); a closed card is declined `CARD_CLOSED`. A pending processor sync never weakens a freeze (EC-10).

**Limits** (MO-3, IN-1, IN-7).
- Integer minor units in the card currency. `0 < per_transaction ≤ daily ≤ monthly ≤ product ceiling`. An invalid set is rejected **as a whole**, with one detail per field (EC-13, EC-14, EC-17).
- Periods are computed in **UTC**; responses carry `daily_resets_at` and `monthly_resets_at` (EC-16).
- Lowering a limit below what is already spent is accepted, with no reversal (EC-15).
- Above the ceiling is an ops action under maker-checker, never a cardholder action.
- The product ceiling and every other number come from the spec (§3 MO-3). Never choose your own.

**Maker-checker** (MO-7, T-26 to T-29). Four actions need a second person: lift an `OPS`, `FRAUD` or `COMPLIANCE` freeze; close a card; set limits above the ceiling; override the 5-card cap.
- The checker must be a different person from the maker (EC-24) and hold `DECIDE_REQUEST` (`ops_supervisor` or `compliance_officer`).
- A request stores the card `version` it was submitted against. If the card changed, it becomes `STALE` (EC-25). After 24 h it is `EXPIRED`. Concurrent approvals apply exactly once (EC-26).
- Placing an `OPS` or `FRAUD` freeze needs **no** approval: restricting is always allowed to one person.

**Step-up (PSD2 SCA)** (NFR-18, IN-21). Required for: card creation, cardholder unfreeze, limit changes where any limit increases (a mixed change counts as an increase). **Not** required for: freeze, limit decreases, reads. Missing step-up → 401 `STEP_UP_REQUIRED`, and the response is not stored against the idempotency key.

**Limits on the cardholder:** a customer has at most 5 non-closed cards (EC-3); creation, toggle and rate limits are in NFR-7 (freeze is never rate-limited, IN-13).

---

## 4. Hard "never" rules

Breaking one of these fails the review, whatever else is right. Several are checked by tests (V-17, T-1's ArchUnit rule, T-33's PAN-alert test).

1. **Never handle PAN, CVV or track data.** Not in a field, log line, error message, metric label, trace, fixture, test name or comment. We store the processor token and `last4` only (IN-15, NFR-12). A payload that contains a field named `pan`, `card_number`, `cvv`, `cvc` or `track*` is dropped and counted, never stored (EC-38). Test data uses only published Luhn-valid test numbers.
2. **Never use `float` or `double` for money**, in code, columns, events or contracts. `Money(amountMinor: Long, currency)` and `bigint` only (IN-1). Never hard-code `÷ 100`; the exponent comes from ISO 4217. Never round, never convert currencies.
3. **Never use local time.** No `LocalDateTime`, no system time zone, no `now()` calls scattered through code. Time comes from an injected `Clock`. Wire format is ISO 8601 UTC with `Z`; periods are UTC (IN-6, IN-7, EC-16).
4. **Never bypass audit.** No state change without its audit row in the **same DB transaction** via the outbox (IN-16, EC-27). Never write audit records from a different transaction, never catch and ignore an audit failure, never update or delete audit data (IN-17). If the audit insert fails, the request fails with 500.
5. **Never self-approve.** The maker can never be the checker, not by role, impersonation, a shared service account or a code path "for testing" (EC-24).
6. **Never log or expose PII or secrets.** Logs, traces and audit records hold IDs, not names, emails, addresses or phone numbers (NFR-17, IN-16). Email appears only in `ops.card_search_index`, is masked for roles without `VIEW_FULL_EMAIL`, and is deleted on erasure. No secret, token, HMAC key or `Authorization` header in a log, fixture or commit.
7. **Never put a safety control behind a feature flag.** Audit writes, step-up, freeze enforcement, account-restriction freezing, maker-checker, PAN filtering and rate limits are always on, in every environment (§6.2). Flags are for rollout of features only.
8. **Never read card state from a cache or replica** in the webhook, in any read-after-write path, or in any check that a command depends on (NFR-15, NFR-16, IN-13).
9. **Never make a network call inside a DB transaction.** The processor sync runs after commit, via the outbox. The only exception is card creation (IN-13).
10. **Never expose an internal ID.** Only public prefixed IDs (`card_`, `txn_`, `apr_`, `aud_`, `drf_`, `pse_`) leave a service (IN-3, IN-4). A card of another customer is 404, never 403 (EC-23).
11. **Never lower a freeze, a limit or a state to "fix" a problem.** Healing and fallbacks only move toward the more restrictive state (EC-30, IN-12).
12. **Never weaken a test, assertion, threshold or acceptance criterion to make a build pass.** Fix the code, or stop and ask (section 11).

---

## 5. Hard "always" rules

1. **Idempotent writes.** Every cardholder and ops write requires `Idempotency-Key` (`[A-Za-z0-9_-]`, 8 to 64 characters, retained 24 h, scoped by actor + method + route + body hash). Same key and body replays the stored response; same key and a different body is 409 `IDEMPOTENCY_KEY_REUSED` (IN-8, EC-1, EC-2). Outbound processor calls carry a deterministic idempotency key (IN-9). Event consumers dedupe by `event_id` (or, for account status, by `status_version`, IN-23).
2. **Outbox audit.** The audit row, the events-outbox row and the idempotency record go into the same transaction as the state change (IN-16, IN-22). Denials without a state change write their audit row before the response is sent. Audit `NO_CHANGE` results too.
3. **`If-Match` where required** (IN-13):
   - freeze: **never required**, ignored if sent;
   - unfreeze, `PUT /limits`, every maker-checker submission: **required**; missing → 428 `PRECONDITION_REQUIRED`, stale → 409 `VERSION_CONFLICT`.
   - Every write uses `UPDATE … WHERE version = :expected` and takes the row lock first.
4. **Fail safe to the more restrictive state.** On doubt, outage or drift: freeze stays frozen, limits stay low, the card stays declined. A processor outage never fails a freeze or a limit decrease (IN-12). Reconciliation heals toward the more restrictive side and never unfreezes or raises a limit (T-31).
5. **Follow the request pipeline order of IN-22**: authenticate, ownership (404), rate limit, idempotency lookup, parse and validate, step-up, business rules and version, one transaction, respond, processor sync via the outbox.
6. **Money and time through the value types** of `libs/money` and `libs/time`; IDs through `libs/ids`; errors through `libs/errors`.
7. **Check ownership first.** A card that is not the caller's is 404 and an `ACCESS_DENIED` audit record, before any other check.
8. **Use the state machine** (T-1) for every state change, including system actors (consumer, resolver, reconciler). Do not write `state` or `freeze_source` directly.
9. **Inject the clock and randomness** so tests can control them. Tests advance the clock; they never sleep.

---

## 6. Code style and naming

- **Kotlin:** official Kotlin style (`ktlint` and `detekt` in CI). Immutable data classes and sealed results (`CardDecision`) for domain outcomes; no exceptions for expected business results. Domain packages have **no** Spring, JPA or I/O imports (ArchUnit rule from T-1).
- **Layers:** `api` (controllers) → service → domain (pure) → `persistence`. Controllers hold no business rules.
- **Files and packages:** as in spec §6.2 and §8 (`card/cards/domain/Card.kt`, `card/accountstatus/AccountHoldService.kt`). One public class per file; the file is named after it.
- **Naming**
  - Services and topics: `kebab-case` services (`card-service`); topics `domain.event.v1` (`cards.events.v1`, `customer.account_status_changed.v1`); DLQ topics add `.dlq`.
  - Tables and columns: `snake_case`; money columns end in `_minor`; instants end in `_at`; the optimistic lock column is `version`.
  - Error codes and enums: `UPPER_SNAKE_CASE`. Audit actions are past-tense facts (`CARD_FROZEN`, `ACCOUNT_RESTRICTION_APPLIED`).
  - Public IDs: prefix + UUIDv7 in Crockford base32 (IN-3). Migrations: `V{n}__{name}.sql`; numbers are never reused or edited after merge.
  - Metrics: `snake_case` with unit suffix (`account_hold_latency_seconds`).
- **API:** JSON, `snake_case` field names as in the contracts, amounts as `{ "amount_minor": …, "currency": … }`, `ETag: "v{n}"`, ISO 8601 UTC `Z`. A change to a contract updates `contracts/*.yaml` in the same PR.
- **Comments:** explain *why* and cite an ID; do not restate the code.
- **Dependencies:** pinned versions; no new dependency without approval (section 11).

---

## 7. Error handling and codes

- One envelope for every non-2xx response (IN-10): `{ "error": { "code", "message", "retryable", "correlation_id", "details": [...] } }`. `code` is stable and part of the contract; `message` is for humans and clients must not parse it.
- Status and code table: IN-11. In short: 400 malformed; 401 `UNAUTHENTICATED` / `STEP_UP_REQUIRED`; 403 `FORBIDDEN`, `CUSTOMER_NOT_ELIGIBLE`, `FREEZE_NOT_USER_OWNED`, `SELF_APPROVAL_FORBIDDEN`; 404 `NOT_FOUND` (also for someone else's resource); 409 `VERSION_CONFLICT`, `IDEMPOTENCY_KEY_REUSED`, `CARD_CLOSED`, `CARD_NOT_ACTIVE`, `APPROVAL_NOT_PENDING`; 422 validation and business rules; 428 `PRECONDITION_REQUIRED`; 429 `RATE_LIMITED` with `Retry-After`; 500 / 503 only for real faults.
- **400 vs 422:** 400 if the request cannot be parsed, 422 if it is well formed but breaks a rule.
- **Never leak** stack traces, SQL, hostnames, processor raw errors or another customer's data (IN-10). Log the detail with the `correlation_id` instead (IN-5).
- **Processor failures are not client errors** (IN-12): freeze and limit decreases return 200 with `processor_sync = PENDING`; creation returns 202 `PENDING_ISSUE` after 3 s; the cardholder never sees a processor error.
- **Add a new code only via the spec.** If a case needs a code that IN-11 or the T-4 catalogue does not have, stop and ask (section 11); do not invent one.
- Retries (clients and workers): same idempotency key, exponential backoff with jitter, at most 3 attempts, only when `retryable: true`.

---

## 8. Testing and verification expectations

**Which V a task must satisfy.** Each task header names its `Verified by` items. Before you open a PR, run those V items (spec §9) and attach the result. A task is done only when:
1. every acceptance-criteria checkbox is ticked and each has a test that fails without your change;
2. every V in its `Verified by` line passes;
3. the pass conditions of the V items you touch have not regressed (run the PR-level ones: those marked "Runs: PR").

**Test types.** Unit for domain rules; integration with Testcontainers for persistence, outbox and consumers; contract tests against the processor sandbox or WireMock; e2e per MO; k6 for load (NFR targets are measured with server-side histograms, §10). Test names cite the criterion or EC (`freeze_ignores_stale_if_match_EC7`).

**Fixtures.** Use the fixtures of spec §6.2 and §9 (`fixtures/customers.json`, `fixtures/processor-webhooks/`, `fixtures/customer-events/`, `fixtures/recon/`, `fixtures/ledger/`). They hold no real personal data; card numbers are published test numbers. Add a fixture rather than editing the shared meaning of an existing one.

**No orphans.** The traceability rule of §11 applies to your work: every EC must be covered by a task and a V, every numeric NFR must have a metric and a measurement (§10.3), every task must serve an MO. If you add or change a behaviour:
- add or update the EC, T, V and matrix entries in `specification.md` in the same PR (IDs are never reused; a retired ID is marked *(withdrawn)*);
- do not leave an EC, NFR, IN or A that nothing references.

**Determinism.** No sleeps, no wall-clock reads, no ordering assumptions between tests. Concurrency tests use real concurrent executions (EC-7, EC-26); property-based tests for limits (V-7).

**Never** mark a checkbox, V item or pass condition as met on the basis of reading the code.

---

## 9. How to treat edge cases

1. **Look it up first.** For any failure path, race or unusual input, find the `EC-n` in spec §7 that covers it. Implement exactly the *expected user-visible behaviour*, *system behaviour* and *audit implication* in that row, and cite the EC in a test.
2. **The key flows in §7.2** (freeze while the processor is down, stale device unfreeze, creation with a slow processor, lifting a fraud freeze) show the expected order of events. Follow them.
3. **If a case is not covered, stop and ask.** Do not pick a behaviour. Write down the scenario, the options and the risk (section 11). If the human agrees, the **specification gets a new `EC-n`** (with task and V) first; then you implement it.
4. **Never invent limits or numbers.** Timeouts, retry counts, rate limits, ceilings, retention periods, latency targets and thresholds all come from the spec (§4, §5, §10, IN-18, IN-19). If you need one that is not there, stop and ask. Every NFR number in the spec is an *assumed target* or *regulatory*; do not "improve" them silently.
5. **Residual risks are documented, not hidden.** EC-36 (stand-in approval on a frozen card) and A-1 to A-14 are accepted risks and assumptions. Do not "fix" them in code; raise a change request if you believe one is wrong.

---

## 10. Security and compliance checklist before a PR

Tick every line in the PR description. A "no" on any line means the PR is not ready.

- [ ] **PAN/CVV:** no card data in code, fixtures, logs, metrics, traces or error messages; the PAN-redaction test still passes (NFR-12, IN-15, V-17).
- [ ] **Money:** integer minor units + ISO 4217 only; no float or double (IN-1).
- [ ] **Time:** UTC and an injected clock only (IN-6, IN-7).
- [ ] **Audit:** every state change and every audited denial or ops read writes its audit record in the same transaction; no UPDATE or DELETE on audit tables (IN-16, IN-17, V-12).
- [ ] **Idempotency:** every new write endpoint takes `Idempotency-Key`; replay and key-reuse tests exist (IN-8).
- [ ] **`If-Match`:** required exactly where IN-13 says; freeze never requires it.
- [ ] **Step-up:** applied exactly where IN-21 says (create, unfreeze, limit increase), and not on freeze or decreases (NFR-18).
- [ ] **Authorisation:** ownership checked first (404 for others' resources); ops permissions from the role matrix of T-18; no self-approval path (EC-23, EC-24).
- [ ] **Freeze safety:** the freeze path has no step-up, no `If-Match`, no rate limit, and works with the processor down (EC-10, NFR-3).
- [ ] **Fail-safe:** no code path lowers a freeze or limit automatically; `COMPLIANCE` freezes are lifted only by maker-checker (EC-42).
- [ ] **Privacy:** no new personal data field; any new table with a customer reference is covered by erasure and by the retention schedule (NFR-17, IN-18, T-32).
- [ ] **Secrets:** none in code, config files or fixtures; HMAC and mTLS material come from the secrets manager (IN-20).
- [ ] **Flags:** no safety control behind a flag (§6.2).
- [ ] **Contracts:** OpenAPI and Avro files updated; error codes are from IN-11.
- [ ] **Dependencies:** no new library; versions pinned.
- [ ] **Docs:** specification, traceability matrix and runbooks updated where behaviour changed; IDs referenced in commits and PR.
- [ ] **Tests:** all `Verified by` V items for the task pass; the PR-level suite is green.

---

## 11. When to stop and ask a human

Stop, write a short note (what you were doing, what you found, the options, your recommendation) and wait. **Do not continue on a guess** when:

- the specification is silent, ambiguous or contradicts itself (an uncovered EC, a missing error code, two IDs that disagree);
- a task depends on a task that is not done, or its acceptance criteria cannot all be met;
- you need a number, threshold, role, permission, error code or event field that the spec does not define;
- a change would touch a control: audit, step-up, freeze enforcement, maker-checker, PAN filtering, rate limits, retention, or the webhook path (NFR-15);
- a change would alter a public contract, a migration that has already merged, an Avro schema owned by another team (for example `customer.account_status_changed.v1`), or a processor integration;
- you would have to add a dependency, a feature flag, a new service, a new database object outside §6.2, or loosen a test or threshold;
- real personal data, a real card number or a real secret shows up anywhere (stop, do not copy it, report where);
- an assumption `A-n` looks wrong in practice (record it, do not work around it);
- a security or compliance question is not answered by the checklist in section 10 (go to the compliance reviewer or InfoSec; CP-2 and CP-3 in spec §9 are human checkpoints, not yours to sign);
- the task is large enough that it cannot be reviewed in one PR: propose a split instead.

**What you may do without asking:** implement a task as written; add tests; fix a typo or broken link; add a fixture that follows an existing pattern; refactor inside the task's own files without changing behaviour.

---

*This file is part of the specification package. Rule changes go through a PR that also updates `specification.md` if a rule originates there.*
