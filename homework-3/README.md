# Homework 3: Specification-Driven Design (Virtual Card Lifecycle)

> **Student Name**: Rostyslav Skrypnyk
> **Date Submitted**: 2026-12-13
> **AI Tools Used**: Claude Code (Opus 5.5 for the plan, top layers, edge cases and verification; Sonnet 5.5 for the tasks, the independent review, `agents.md` and `CLAUDE.md`; Haiku 5.5 for this README)

---

## Task summary

**What was specified.** A regulated FinTech card issuer lets KYC-verified cardholders create, freeze and unfreeze virtual debit cards, set spending limits and see their transactions. Internal ops and compliance staff get a console with card search, an immutable audit trail and maker-checker approval for sensitive actions. Everything runs on top of an external card processor and is enforced at authorization time through a synchronous decision webhook.

The package defines the system so that an AI agent or a developer can implement it without guessing: 8 mid-level objectives, 19 non-functional and policy targets, 23 implementation rules, 43 edge cases, 36 low-level tasks, 21 verification items, 4 review checkpoints and 14 explicit assumptions.

**Deliberately out of scope.** Physical cards; the processor's authorization engine (balance, fraud scoring, network messaging); KYC onboarding; account funding; disputes and chargebacks; notification delivery; and full PAN or CVV display, which stays inside the processor's reveal iframe. Our services never handle card numbers. Account restrictions are handled as a dependency: customer-service's status events freeze cards (A-14), but the restriction itself is owned elsewhere.

**Documents only.** No code is part of this submission (see `TASKS.md`).

---

## Package contents

| File | Purpose |
|---|---|
| [specification.md](specification.md) | The specification, sections 1 to 12: objectives, requirements, implementation rules, context, edge cases, tasks, verification, performance, traceability, glossary and assumptions |
| [agents.md](agents.md) | Working rules for an AI coding agent that implements the specification: read order, domain rules, "never" and "always" rules, error handling, testing expectations, when to stop and ask |
| [CLAUDE.md](CLAUDE.md) | Short Claude Code editor rules: naming, patterns to use and avoid, FinTech defaults, and rules for editing this documentation package |
| [docs/PLAN.md](docs/PLAN.md) | The approved plan that the specification was built from, kept in sync with each change |
| [docs/screenshots/](docs/screenshots/) | Evidence of the AI-assisted process: plan, layer-by-layer writing, traceability checks, the independent review and the A-14 decision |
| README.md | This file |

---

## How to read the specification

Read the sections in this order. The first pass covers the objectives and rules; later passes follow one task at a time.

1. **§1 High-Level Objective** and **§2 Stakeholders**: what the system is for and who it serves. Start with the scope sentence.
2. **§3 Mid-Level Objectives**: the eight observable outcomes (MO-1 to MO-8). Each ends with a *Verified by* line; note which assumptions it depends on.
3. **§4 Non-Functional & Policy Requirements**: the numbers. Every row says whether the value is *assumed target* or *regulatory*, and why.
4. **§5 Implementation Notes**: the rules that every implementation must follow (money, IDs, time, idempotency, errors, concurrency, PAN handling, audit, retention, the decision webhook, step-up, account-status events). Read IN-13 and IN-14 closely: they hold the freeze and state rules.
5. **§6 Context**: what already exists (beginning) and what exists after the work (ending), including tables, topics and modules.
6. **§7 Edge Cases & Failure Modes**: 43 cases with trigger, user-visible result, system behaviour and audit implication. Then the four key flows in §7.2.
7. **§8 Low-Level Tasks**: the 36 tasks, grouped by objective, with the build order in §8.11. Every task lists the IDs it serves and the acceptance criteria that prove it.
8. **§9 Verification Plan**: the 21 checks with fixtures and pass conditions, and the four review checkpoints (CP-1 to CP-4) with the compliance checklist for CP-3.
9. **§10 Performance & Capacity**: the traffic model and how each numeric target is measured.
10. **§11 Traceability Matrix**: MO → NFR → IN → EC → T → V in one table, plus coverage checks for every edge case and NFR.
11. **§12 Glossary & Assumptions**: defined terms and the 14 assumptions, each linked to the IDs it affects.

To check a single requirement, start from its ID in §11 and follow the links to the task and verification item.

---

## Rationale

**Why the specification is layered.** A single list of requirements hides the reasons behind them. The layers answer different questions: objectives (§3) say *what changes for people*; requirements (§4) say *how well*; implementation rules (§5) say *how*; edge cases (§7) say *what goes wrong*; tasks (§8) say *what to build, in what order*; verification (§9) says *how we know*. Each layer refers to the one above it, so a reviewer can start anywhere and reach the goal.

**ID scheme and traceability.** Every item has a prefix and a number (`MO-`, `NFR-`, `IN-`, `EC-`, `T-`, `V-`, `CP-`, `A-`). IDs are stable: a retired ID is marked *(withdrawn)* and never reused, so references in commits, pull requests and tests stay valid. Each task header lists what it serves, applies, covers and verifies. The matrix in §11 is generated from those references, and the cross-reference check confirms that no task lacks an objective, no edge case lacks a task and verification, no numeric target lacks a measurement, and no referenced ID is undefined. The last run reported zero gaps.

**How performance targets were chosen.** Each number is either **regulatory** (taken from a regulation, such as the PSD2 step-up requirement or the GDPR 30-day erasure limit) or an **assumed target** labelled as such, with one line of reasoning. Assumed targets are not claims of fact; they are proposals for the product team to confirm at CP-1. They are sized against the traffic model in §10.1 (1 M non-closed cards, a design peak of 300 authorizations per second, a mass-freeze burst of 50 per second). Latency is measured on the server, from merged histograms, never from client-side numbers (§10.2), so the figures can be checked in production.

**Why verification goes this deep.** The product moves money-adjacent state under PSD2, PCI DSS and GDPR. A freeze that fails to hold, or an audit record that is missing, is a fraud loss or a regulatory finding, not just a bug. So each objective has at least one verification item with an explicit pass condition, and the freeze path is tested with the processor down, under concurrency, and under replica lag (NFR-3, NFR-16). Manual compliance review is a formal checkpoint (CP-3), not an afterthought.

**Why maker-checker covers exactly four actions.** Maker-checker costs time and staff. It is applied only where one person acting alone could cause a serious, hard-to-reverse harm: lifting a freeze that someone else placed for fraud or compliance reasons, closing a card, raising limits above the product ceiling, and overriding the five-card cap. Placing a freeze needs no approval, because stopping possible fraud must be instant and reversing a restriction is the risky direction (MO-7).

**Why fail-safe to the more restrictive state.** When the system is uncertain, the safe outcome for a card is "frozen" or "declined". A freeze is never blocked by a stale version (IN-13), never needs step-up (NFR-18), is never rate-limited, and still works when the processor is down (IN-12). Unfreezing needs the current version and step-up, because loosening a control is the risky direction. Reconciliation and error handling only move toward the more restrictive state (IN-12, MO-8). The freeze source precedence `COMPLIANCE > FRAUD > OPS > USER` applies the same logic to who may lift a freeze (IN-14), and an account restriction freezes cards without unfreezing them when it is lifted (IN-23, A-14).

---

## Industry best practices

| Practice | Where it appears |
|---|---|
| **PCI DSS scope reduction**: no PAN, CVV or track data stored, logged or transmitted by our services; token and `last4` only | [§4 NFR-12](specification.md#4-non-functional--policy-requirements), [§5.7 IN-15](specification.md#57-card-data-tokenisation-and-masking), [EC-38](specification.md#7-edge-cases--failure-modes), [V-17](specification.md#9-verification-plan) |
| **PSD2 strong customer authentication**: step-up for risk-raising actions only | [§4 NFR-18](specification.md#4-non-functional--policy-requirements), [§5.11 IN-21](specification.md#511-step-up-authentication-nfr-18), [T-8](specification.md#82-mo-1-card-creation), [T-10](specification.md#83-mo-2-freeze--unfreeze) |
| **GDPR**: data minimisation, pseudonymisation, erasure within 30 days, retention for legal obligation | [§4 NFR-17](specification.md#4-non-functional--policy-requirements), [§5.9 IN-18](specification.md#59-data-retention), [EC-29](specification.md#7-edge-cases--failure-modes), [T-32](specification.md#810-cross-cutting), [V-20](specification.md#9-verification-plan) |
| **Audit trail**: one record per state change, written atomically via the outbox, append-only, hash-chained, 7-year WORM retention | [MO-6](specification.md#3-mid-level-objectives), [NFR-9 and NFR-10](specification.md#4-non-functional--policy-requirements), [IN-16 and IN-17](specification.md#58-audit-writes), [EC-27](specification.md#7-edge-cases--failure-modes), [T-21 to T-25](specification.md#87-mo-6-immutable-audit-trail) |
| **Idempotency**: keys with body hash, 24-hour retention, replay of the stored response | [IN-8 and IN-9](specification.md#54-idempotency), [NFR-14](specification.md#4-non-functional--policy-requirements), [EC-1 and EC-2](specification.md#7-edge-cases--failure-modes), [T-5](specification.md#81-foundation-serves-all-objectives) |
| **Money format**: integer minor units with an ISO 4217 code; no floats; no rounding in the service | [IN-1 and IN-2](specification.md#51-money), [EC-17](specification.md#7-edge-cases--failure-modes), [T-3](specification.md#81-foundation-serves-all-objectives) |
| **UTC time**: ISO 8601 with `Z`, periods computed in UTC, injected clock | [IN-6 and IN-7](specification.md#53-time), [EC-16](specification.md#7-edge-cases--failure-modes), [agents.md §4](agents.md) |
| **Maker-checker (four-eyes)**: no self-approval, expiry, version check, exactly-once execution | [MO-7](specification.md#3-mid-level-objectives), [NFR-11](specification.md#4-non-functional--policy-requirements), [EC-24 to EC-26](specification.md#7-edge-cases--failure-modes), [T-26 to T-29](specification.md#88-mo-7-maker-checker) |
| **Error semantics**: one envelope, stable codes, 404 instead of 403 for others' resources, 400 versus 422, no internal detail | [IN-10 and IN-11](specification.md#55-error-semantics), [EC-23](specification.md#7-edge-cases--failure-modes), [T-4](specification.md#81-foundation-serves-all-objectives) |
| **Least privilege and MFA for ops**: role matrix, SSO with MFA, separate permissions for freeze and fraud freeze | [NFR-12](specification.md#4-non-functional--policy-requirements), [MO-5](specification.md#3-mid-level-objectives), [T-18](specification.md#86-mo-5-ops-search-and-card-view) |
| **Optimistic concurrency**: version column, `If-Match` rules that depend on whether a command loosens or tightens a control | [IN-13](specification.md#56-concurrency-and-state), [EC-7](specification.md#7-edge-cases--failure-modes), [T-2](specification.md#81-foundation-serves-all-objectives) |
| **Reconciliation with the processor**: daily comparison, drift recorded, healing only toward the more restrictive state | [MO-8](specification.md#3-mid-level-objectives), [NFR-13](specification.md#4-non-functional--policy-requirements), [EC-30](specification.md#7-edge-cases--failure-modes), [T-30 and T-31](specification.md#89-mo-8-state-consistency-with-the-processor) |
| **Fail-safe defaults and the decision contract**: synchronous signed webhook with a defined stand-in and timeout | [IN-19 and IN-20](specification.md#510-authorization-decision-webhook), [EC-33](specification.md#7-edge-cases--failure-modes), [T-34 and T-35](specification.md#83-mo-2-freeze--unfreeze) |

---

## Spec statistics

| Element | Count |
|---|---|
| Mid-level objectives (MO) | 8 |
| Non-functional and policy requirements (NFR) | 19 |
| Implementation notes (IN) | 23 |
| Edge cases (EC) | 43 |
| Low-level tasks (T) | 36 |
| Verification items (V) | 21 |
| Review checkpoints (CP) | 4 |
| Assumptions (A) | 14 |
| Acceptance criteria (checkboxes, all in §8) | 256 |

The 36 tasks exceed the plan's original range of 25 to 35 on purpose: the A-14 decision added a consumer task (T-36) after the plan was approved. [docs/PLAN.md](docs/PLAN.md) records this.

---

## How AI was used

1. **Plan in Plan mode.** Claude Code (Opus 5.5) read the homework brief and the template, then proposed the scope, ID scheme, objectives, edge cases, NFR targets, context, tasks, verification and file structure. I approved it only after corrections. The plan was saved to `docs/PLAN.md` ([screenshots: ai-01, ai-02](docs/screenshots/)).
2. **My corrections to the plan.** I changed or required: a synchronous authorization-decision webhook (the processor's design makes it essential for freeze enforcement); checkbox acceptance criteria for every task; a read-your-writes requirement; the rule that freeze never requires `If-Match` but unfreeze does; and the coverage rules for step-up and verification. Each correction is recorded in the plan and in the commit history ([ai-02](docs/screenshots/)).
3. **Layer-by-layer writing.** The specification was written in parts and committed in steps: plan, layers, verification and traceability, review fixes, then the A-14 change ([ai-03](docs/screenshots/) to [ai-07](docs/screenshots/)). After each part I checked that the document still agreed with the plan.
4. **AI traceability checks.** A script regenerated the matrix and checked every ID: no task without an objective, no objective without verification, no edge case without a task, no numeric target without a measurement, no undefined ID, no assumption left unreferenced. Earlier runs found real gaps, which were fixed.
5. **Independent review by another model.** A second model (Sonnet 5.5) reviewed the document as a senior engineer and as a compliance reviewer and listed every place where it would have had to guess. The findings were triaged by severity; real gaps were fixed, and deliberate choices were recorded as such ([ai-08](docs/screenshots/)).
6. **My decision on A-14.** The review left one open decision: whether a restricted account should freeze its cards automatically. I decided yes, with `COMPLIANCE` as a new freeze source that the cardholder cannot lift, no automatic unfreeze when the restriction is lifted, and unfreezing only through maker-checker. The AI added the consequences (new edge cases, task, verification item and matrix entries) and I checked them ([ai-09](docs/screenshots/)).
7. **Agent and editor rules.** `agents.md` and `CLAUDE.md` were written after the specification and linked to it rather than duplicating it ([ai-10](docs/screenshots/), [ai-11](docs/screenshots/)).

---

## AI Decisions Log

Where the AI's output was accepted, changed or caught as wrong, and who caught it. Screenshots are in [docs/screenshots/](docs/screenshots/).

| # | Step | What happened | Outcome | Why it matters |
|---|---|---|---|---|
| 1 | Plan (Opus, Plan mode) | The first plan declared the authorization engine out of scope, yet EC-10 relied on a "local auth-decision fallback" to enforce a freeze while the processor was down | 🔄 **I changed the plan**: a synchronous, signed authorization-decision webhook with a defined stand-in (now IN-19/IN-20, NFR-15, T-34) | Without it, a freeze committed during a processor outage would not actually stop spending |
| 2 | Plan | Only 15 of 33 tasks were to get acceptance criteria; read-your-writes was defined only for transactions; daily limits reset at UTC midnight with no hint to the user | 🔄 **I required** criteria on every task, NFR-16 (read-your-writes for card state) and `daily_resets_at` / `monthly_resets_at` in responses (EC-16) | "Implementable without guessing" applies to every task, not the risky ones only |
| 3 | Top layers | While writing §4 the AI found that the plan mapped GDPR to an NFR that did not exist and had no PSD2 step-up at all | ✅ NFR-17 and NFR-18 added; I made step-up a binding coverage rule for T-8, T-10 and T-14 | The AI checked the plan against itself instead of only following it |
| 4 | Implementation notes | The AI proposed six deviations from the plan. One made `If-Match` optional for **both** freeze and unfreeze | 🔄 **I accepted five and changed one**: freeze never needs a version, but unfreeze does (missing → 428, stale → 409), because loosening a control must be based on current state | A stale or queued device must not undo a freeze made a second ago |
| 5 | Edge cases | Building on that rule, the AI exempted freeze from rate limits and rewrote its own EC-7, noticing that a device showing the card as "Active" cannot send an unfreeze | ✅ Accepted | The fail-safe principle applied consistently, including to the AI's own example |
| 6 | Edge cases | Stand-in during a webhook outage can approve a purchase on a card frozen moments earlier | 📝 Documented as an **accepted residual risk** (EC-36) with a P1 alert, a runbook and an owner (Head of Fraud) | Risks are named and owned, not hidden |
| 7 | Tasks (Sonnet) | The AI found two architectural gaps: maker-checker approvals and card state live in different services (no single transaction), and there was no endpoint for ops/fraud to freeze without approval | ✅ Fixed: an idempotent internal command keyed by the approval ID with the stored version as `If-Match`; ops freeze endpoint and permissions added | Exactly-once execution across services is designed, not assumed |
| 8 | Traceability | The AI generated the matrix from the document and found mismatches (V-18 and V-3 checking objectives that did not list them). **I re-ran my own checks** on every step: 0 undefined IDs, every EC covered by a task | ✅ Both checks agreed | Traceability was verified independently, not taken from the AI's report |
| 9 | Independent review | A different model (Sonnet) reviewed the text mostly written by Opus and found **15 issues (9 high, 5 medium, 1 low)**. Four of the high ones were conflicts between sections: freeze "declines every authorization" vs refunds allowed, audit "insert-only" vs a 7-year purge, an idempotency-key format that rejected the IDs used as keys, "close a card" offered to cardholders who cannot close cards; others were missing design and retention gaps (including an index holding emails) | ✅ 8 high and all medium/low fixed in the review; the 9th high (a compliance gap) became decision A-14 (row 11); deliberate choices listed as "left as is" | A second model catches what the author model is blind to |
| 10 | Independent review | The reviewer's own fix script corrupted the spec on the first run | 🐛 **The AI detected it, restored the backup and re-ran**; I verified the result (12 sections, no duplicated tasks, 0 broken IDs) | Automated edits need verification too |
| 11 | A-14 | The review found a compliance gap — a customer whose account is restricted after card creation keeps working cards — and the AI **refused to invent the missing event**, leaving it as an explicit decision | 🔄 **I decided**: consume `customer.account_status_changed.v1`, freeze with a new `COMPLIANCE` source the cardholder cannot lift, no automatic unfreeze, unfreeze only through maker-checker. The AI implemented it with 4 edge cases, IN-23, NFR-19, T-36 and V-21 | Policy decisions stay with a human; the AI makes their consequences complete |
| 12 | agents.md | The AI stated that it had **not** verified the IDs in `agents.md` against the spec | 🔍 I verified them: 75 IDs, all defined; the only broken link was to `CLAUDE.md`, which was written next | Honest gaps in an AI report are a prompt to check, not to trust |

## Lessons Learned

**What worked**

- **Plan mode plus a checklist.** Reviewing the plan against a list of must-haves surfaced a real contradiction (EC-10 vs the scope) before a single section was written — the cheapest moment to fix it.
- **Stable IDs everywhere.** With `MO/NFR/IN/EC/T/V/CP/A` IDs, traceability became something a script can check. Every step ended with "0 undefined IDs, 0 orphans", so the spec stayed consistent through 2,000 lines and many edits.
- **Writing layer by layer.** Each layer exposed gaps in the one above it: writing NFRs found missing GDPR/PSD2 rows, writing tasks found cross-service and missing-endpoint gaps.
- **A different model as reviewer.** Sonnet reviewing Opus's text found nine high-severity issues, four of them direct conflicts between sections, that the author model had not seen. Asking "where would you have to guess?" is a sharper review prompt than "review this".
- **One principle, applied everywhere.** "Fail safe to the more restrictive state" resolved many decisions consistently: no version check, step-up or rate limit on freeze; version and step-up on unfreeze; reconciliation only tightens; account restrictions freeze but never unfreeze.

**What did not work**

- **Large AI edits can damage a long document.** Twice an edit needed recovery (a stale slice spliced back in during the review, and a session cut by the usage limit in the middle of A-14). Both were caught because I re-checked structure and IDs after every step.
- **The AI sometimes over-delivers.** Tasks grew from 33 to 36 and edge cases from 34 to 43. Each addition was justified, but the plan had to be kept in sync on purpose.
- **AI reports are not evidence.** Several reports said "checked" for things that were only read, not verified (e.g. IDs in `agents.md`). Independent checks were necessary.

**What I would do differently**

- Write the ID-integrity check as a small script in the repository at the start and run it after every step, instead of asking for it in each prompt.
- Decide the cross-cutting principles (fail-safe direction, who may loosen a control) in the plan, before the edge cases — several later decisions followed from them anyway.
- Run the independent review earlier, after the edge cases rather than after the full spec, while the conflicts are cheaper to fix.
