# CLAUDE.md: Virtual Card Lifecycle (homework-3)

Documents-only project: a specification package for card-service, ops-console-api and audit-service. No code is written here.

**Sources of truth, in this order:** [specification.md](specification.md) → [agents.md](agents.md) → this file. Do not repeat their content here; read them. Plan and history: [docs/PLAN.md](docs/PLAN.md).

## Read first
- Before any change, read the task `T-n` you work on and every ID in its header line (spec §8).
- Full behaviour rules for an implementing agent are in [agents.md](agents.md), sections 3 to 5 and 10. Follow them.

## Naming
- IDs: `MO-n`, `NFR-n`, `IN-n`, `EC-n`, `T-n`, `V-n`, `CP-n`, `A-n`. Write them with a hyphen, no leading zeros.
- Commits and PRs start with the task or section ID: `T-36: account-status consumer (MO-2, EC-40, V-21)`.
- Files: `kebab-case` for docs and services; Kotlin files named after their public class; paths use the shorthand of spec §8.
- Error codes and enums: `UPPER_SNAKE_CASE`, taken from IN-11. Never invent one.
- Events and topics: `domain.event.v1`; dead letters add `.dlq`. Audit actions are past-tense facts (`CARD_FROZEN`).
- Public IDs: `card_`, `txn_`, `apr_`, `aud_`, `drf_`, `pse_` + UUIDv7 base32 (IN-3).

## Use
- The state machine (T-1) for every state change, including system actors.
- `Money(amountMinor, currency)`, an injected `Clock`, `libs/ids`, `libs/errors`.
- The audit outbox in the same DB transaction as the change (IN-16).
- The request pipeline order of IN-22; ownership check first (404, never 403).
- Table-driven and property-based tests; test names cite the EC or criterion.

## Avoid
- `float`/`double`, `LocalDateTime`, `System.currentTimeMillis()`, `Thread.sleep` in tests.
- Reading card state from a cache or replica; network calls inside a DB transaction.
- New libraries, flags, error codes, numbers or tables that the spec does not define.
- Copying a rule from the spec into another file. Link to its ID instead.

## FinTech defaults
- Money: integer minor units + ISO 4217 code. No rounding, no FX (IN-1).
- Time: UTC, ISO 8601 `Z`; limit periods in UTC (IN-6, IN-7).
- Writes: `Idempotency-Key` required (IN-8); `If-Match` on unfreeze, limits and maker-checker submissions, never on freeze (IN-13).
- Card data: token + `last4` only. No PAN, CVV or PII in code, fixtures, logs or examples; test numbers only (IN-15).
- Audit: append-only, hash-chained, written through the outbox; never update or delete (IN-16, IN-17).
- When unsure or degraded, choose the more restrictive state: frozen stays frozen, limits stay low (IN-12). Freeze source precedence `COMPLIANCE > FRAUD > OPS > USER` (IN-14).
- Safety controls are never behind a feature flag (spec §6.2).

## Editing this documentation package
- **IDs are stable.** Never renumber and never reuse an ID. Retire one by marking it *(withdrawn)* in place.
- Every new or changed behaviour needs its chain: MO → NFR/IN → EC → T → V. No orphan EC, NFR, IN, T or V.
- Update the traceability matrix (spec §11) and [docs/PLAN.md](docs/PLAN.md) in the same commit as the change.
- Every number without a regulatory source is labelled **assumed target** with a one-line reason and, where it depends on one, its `A-n`.
- Every new assumption goes into spec §12.2 and is referenced from the IDs it affects.
- Re-run the cross-reference check (undefined IDs, uncovered ECs, unmeasured NFRs) before committing.
- Commit messages: `docs: <what changed>`. One logical change per commit. Do not push or open a PR unless asked.
- Keep this file under 80 lines.
