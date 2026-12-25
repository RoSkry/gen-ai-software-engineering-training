# Homework 4: An agentic bug-fixing pipeline

> **Student Name**: Rostyslav Skrypnyk
> **Date Submitted**: 2026-12-25
> **AI Tools Used**: Claude Code (Opus 5.5 for the plan, the orchestrator and the reviews; inside the pipeline: Opus 5.5, Sonnet 5.5 and Haiku 5.5 as listed in section 2)

---

One command, `npm run pipeline`, runs six Claude Code agents in a fixed order on a small Node.js API: **research → verify the research → plan → fix → security review → unit tests**. Between the agents sit gates that the orchestrator checks itself, so a step only counts when its artifact exists, has the right sections, and its claims hold up.

The target is the **Order Desk API**, a zero-dependency Node.js REST API with two seeded bugs and one seeded security issue. The task of the agents is to find the causes themselves. [`bug-context.md`](context/bugs/001/bug-context.md) is a QA report with symptoms only: no file names, functions, causes or fixes.

Related documents: [HOWTORUN.md](HOWTORUN.md) (how to run it), [docs/PLAN.md](docs/PLAN.md) (the approved plan), [CLAUDE.md](CLAUDE.md) (project rules), [TASKS.md](TASKS.md) (the assignment).

## Contents
1. [Overview](#1-overview)
2. [Agents and model choice](#2-agents-and-model-choice)
3. [The app and the commands](#3-the-app-and-the-commands)
4. [Seeded issues vs. what the pipeline found](#4-seeded-issues-vs-what-the-pipeline-found)
5. [Before / after proof](#5-before--after-proof)
6. [Quality gate A/B/C/D](#6-quality-gate-abcd)
7. [Trial run and what it changed](#7-trial-run-and-what-it-changed)
8. [Security and design decisions](#8-security-and-design-decisions)
9. [Screenshots](#9-screenshots)
10. [Limitations](#10-limitations)
11. [AI Decisions Log](#11-ai-decisions-log)
12. [Lessons Learned](#12-lessons-learned)

## 1. Overview

```mermaid
flowchart TD
    QA["bug-context.md<br/>(QA report, symptoms only)"] --> A1
    A1["1 bug-researcher<br/>Sonnet 5.5"] -->|codebase-research.md| A2
    A2["2 research-verifier<br/>Opus 5.5"] -->|verified-research.md| GA{"Gate A<br/>quality label"}
    GA -->|"A or B"| A3
    GA -->|"C: planner must re-verify every DISC-n"| A3
    GA -->|"D or no label"| STOP1(["stop, exit 1"])
    A3["3 bug-planner<br/>Opus 5.5"] -->|implementation-plan.md| GB{"Gate B<br/>no BLOCKED; on C every DISC-n re-verified"}
    GB --> A4
    A4["4 bug-fixer<br/>Haiku 5.5<br/>edits src/ only"] -->|fix-summary.md| GC{"Gate C<br/>SUCCESS, all defects fixed,<br/>own npm test, transcript audit"}
    GC --> A5
    A5["5 security-verifier<br/>Opus 5.5<br/>read-only"] -->|security-report.md| GD{"Gate D<br/>symptom FIXED with src:line,<br/>no blocking finding"}
    GD --> A6
    A6["6 unit-test-generator<br/>Sonnet 5.5<br/>writes tests/generated/ only"] -->|test-report.md| GE{"Test-report gate,<br/>transcript audit,<br/>regression proof"}
    GE --> DONE(["pipeline-log.md<br/>all gates passed"])
```

The letters on the gates in the diagram are only labels for this picture. The research quality label A/B/C/D that the verifier produces is described in [section 6](#6-quality-gate-abcd).

What the orchestrator ([scripts/pipeline.mjs](scripts/pipeline.mjs)) does for every step:

- Reads `agents/<name>.agent.md`, builds a system prompt from the agent body plus the full text of its skills, and runs `claude -p` with the agent's model and a least-privilege tool set.
- Saves the agent's final message as its artifact and checks that it exists, is not empty and has every required section.
- Compares `git status` before and after: a change outside the agent's allowed paths fails the step.
- Applies the gates above, and writes a per-step log to [context/bugs/001/pipeline-log.md](context/bugs/001/pipeline-log.md).

Why the `claude -p` CLI and not the Agent SDK: the SDK documentation requires API-key authentication and does not allow claude.ai logins, while the CLI works with the existing Claude Code login and adds no dependency. Details are in [docs/PLAN.md §5](docs/PLAN.md).

## 2. Agents and model choice

| # | Agent | Model | Tools | Why this model |
|---|---|---|---|---|
| 1 | [bug-researcher](agents/bug-researcher.agent.md) | `claude-sonnet-5-5` | Read, Grep, Glob | Reading code and searching is broad but not subtle. Sonnet gives good quality for the cost, and agent 2 catches its mistakes. |
| 2 | [research-verifier](agents/research-verifier.agent.md) | `claude-opus-5-5` | Read, Grep, Glob | It must notice a wrong line number or a snippet that is almost, but not exactly, in the source. This is the point where an error would otherwise spread to every later step, so it gets stronger reasoning. |
| 3 | [bug-planner](agents/bug-planner.agent.md) | `claude-opus-5-5` | Read, Grep, Glob | It designs the actual fixes, including the security fix, as exact before/after code. A wrong plan is applied faithfully by the fixer. |
| 4 | [bug-fixer](agents/bug-fixer.agent.md) | `claude-haiku-5-5` | Read, Grep, Glob, Edit, Bash | **The plan gives exact file:line edits, so this is mechanical work, and `npm test` is the safety net** (checked by the agent after every change and again by the orchestrator). A cheaper, faster model is the right fit. |
| 5 | [security-verifier](agents/security-verifier.agent.md) | `claude-opus-5-5` | Read, Grep, Glob | Security review needs the strongest reasoning, and it must trace a request through the code to confirm the reported symptom is really closed. |
| 6 | [unit-test-generator](agents/unit-test-generator.agent.md) | `claude-sonnet-5-5` | Read, Grep, Glob, Write, Edit, Bash | Designing tests that satisfy FIRST and that fail on the old code takes more judgment than applying a plan, but not Opus-level reasoning. |

Least privilege, enforced twice (the `--tools` list removes the tools, and path-scoped `--allowedTools` rules plus `--disallowedTools` restrict the rest):

- The four read-only agents have no Edit, Write or Bash tool at all.
- The fixer may edit only `src/**` and run only `npm test`.
- The test generator may write only `tests/generated/**` and run `npm test` and `node --test *`.
- Every agent's Read permission is the scoped `Read(./**)`. A bare `Read` rule was shown in the spike to approve reads anywhere on disk, which would have exposed the answer key kept outside the repo.

### Skills

The orchestrator injects each agent's skills into its system prompt (they are plain markdown, not `.claude/skills`):

| Skill | Used by | Purpose |
|---|---|---|
| [research-quality-measurement](skills/research-quality-measurement.md) | researcher, verifier | How to check a claim, and the A/B/C/D label |
| [bug-plan-format](skills/bug-plan-format.md) | planner, fixer | Template for the implementation plan |
| [security-review-checklist](skills/security-review-checklist.md) | security-verifier | Severity rubric, checklist, finding format, symptom verification |
| [unit-tests-FIRST](skills/unit-tests-FIRST.md) | unit-test-generator | Fast, Independent, Repeatable, Self-validating, Timely |

## 3. The app and the commands

Order Desk API: `src/server.js` (router), `src/catalog.js` (product list, order quotes) and `src/receipts.js` (receipt files in `data/receipts/`), 139 lines in total, `node:http` only.

| Endpoint | What it does |
|---|---|
| `GET /health` | Liveness check |
| `GET /products?page&limit` | Paged product list |
| `POST /orders/quote` | Quote for `{items:[{sku,qty}], coupon}` |
| `GET /receipts/:id` | Download a stored receipt |

| Command | What it does |
|---|---|
| `npm start` | Start the API on port 3000 |
| `npm test` | Baseline tests, plus the generated ones in `tests/generated/` when they exist |
| `npm run demo` | Reproduce the three reported symptoms: prints `REPRODUCED` or `OK` for each |
| `npm run pipeline` | Run the six agents with all gates |
| `npm run pipeline:reset` | Restore the seeded state |
| `npm run test:pipeline` | Unit tests of the orchestrator's gate logic (no model calls) |

The 14 baseline tests all pass on the seeded code and none of them catches a seeded issue: paging is tested only with the default `limit=10`, quotes only with integer prices, and receipts only for the happy path and an unknown id.

## 4. Seeded issues vs. what the pipeline found

`bug-context.md` was written as a real QA report on purpose: three symptoms with `curl` steps, expected and actual output, and a severity guess. It contains no cause, no file and no function. The pipeline therefore had to **discover** the causes. The seeds, which were kept in a file outside the repository until the final run, are shown here next to what the researcher reported and the verifier confirmed.

| Report | Seeded issue | Where | What the researcher found ([codebase-research.md](context/bugs/001/research/codebase-research.md), confirmed in [verified-research.md](context/bugs/001/research/verified-research.md)) | Fix applied by the pipeline |
|---|---|---|---|---|
| **D1**: paging returns too few items | Off-by-one in the slice end. `?page=1&limit=2` returns 1 item, and items 2, 4 and 6 never appear on any page | `listProducts` in `src/catalog.js` | `src/catalog.js:16`: `const items = products.slice(start, start + limit - 1);` | `slice(start, start + limit)` |
| **D2**: wrong quote totals | Money summed as floating-point dollars: 3 × the 2.10 sticker set gives `6.300000000000001`, and 3 × the canvas tote with the `SAVE10` coupon gives a total of `53.973` | `quoteOrder` in `src/catalog.js` | `src/catalog.js:28`: `subtotal += product.price * qty;` with `src/catalog.js:37-38`: `const discount = (subtotal * percent) / 100;` and `return { subtotal, discount, total: subtotal - discount, currency: 'USD' };` | Integer cents: each price is `Math.round(price * 100)`, the discount is rounded once, and the response divides by 100 |
| **D3**: receipt download returns a file that is not a receipt | **Security: path traversal.** `GET /receipts/..%2F..%2Fpackage.json` returns `package.json` | `readReceipt` in `src/receipts.js` | `src/receipts.js:8`: `const file = path.join(RECEIPTS_DIR, decodeURIComponent(id));` and "There is no check that the resolved path is still inside `RECEIPTS_DIR`" | Allowlist `^r-\d{1,12}\.txt$`, no `decodeURIComponent`, plus a `path.resolve` containment check; invalid ids return `null`, so the server answers 404 |

The verifier's own conclusion, from `verified-research.md`: "D1 is caused by the off-by-one `slice` end at `src/catalog.js:16`. D2 is caused by unrounded float money arithmetic at `src/catalog.js:28` and `src/catalog.js:37-38`. D3 is caused by decoding the ID and joining it into a path with no containment check at `src/receipts.js:8`." The researcher also found a secondary path: a malformed percent-encoding made `decodeURIComponent` throw and produced a 500 (`src/server.js:72`). Removing the decode closes that too.

Two honest differences from the seed notes:

- The pipeline chose a **stricter allowlist** (`^r-\d{1,12}\.txt$`, only the receipt naming that exists) than the more general pattern in the seed notes, and it answers **404** rather than 400 for an invalid id. Both are valid ways to close the hole. The test generator then pinned that behavior with tests.
- `src/server.js` was not changed at all: both `src/` fixes are in `catalog.js` and `receipts.js`.

## 5. Before / after proof

The seeded state is the git tag `before-pipeline` (commit `050870c`). The final run started from commit `f8e88e0`, which only changed agents, skills and the runner after the trial run. **`before-pipeline` and `f8e88e0` have identical `src/` and `tests/`** (`git diff before-pipeline f8e88e0 -- src tests` is empty), so the reset and the regression proof behave the same from either one.

Numbers below come from the final run's [pipeline-log.md](context/bugs/001/pipeline-log.md) and [test-report.md](context/bugs/001/test-report.md).

| Check | Before (`before-pipeline`) | After (final run) |
|---|---|---|
| `npm test` | 14 pass | 34 pass, 0 fail (14 baseline + 20 generated) |
| `npm run demo` | 3 × `REPRODUCED` | 3 × `OK` |
| `GET /products?page=1&limit=2` | 1 item | 2 items |
| 3 × the 2.10 sticker, quoted | `6.300000000000001` | `6.3` |
| `GET /receipts/..%2F..%2Fpackage.json` | `200`, returns `package.json` | `404 {"error":"receipt not found"}` |

**Regression proof.** After the test generator, the orchestrator itself runs the generated tests twice: in a temporary `git worktree` of `before-pipeline`, and on the fixed working tree. For each defect at least one `[Dn]`-tagged test must fail before the fix, and all of them must pass after it:

| Defect | Tagged tests | Failed before fix | Passed after fix | Verdict |
|---|---|---|---|---|
| D1 | 6 | 4 | 6 | PASS |
| D2 | 6 | 4 | 6 | PASS |
| D3 | 8 | 5 | 8 | PASS |

Final run, per step (wall time and a notional cost, because a subscription does not bill per token):

| # | Agent | Model used | Wall | Cost | Denials | Status |
|---|---|---|---|---|---|---|
| 1 | bug-researcher | claude-sonnet-5-5 | 27.5 s | $0.0667 | 0 | OK |
| 2 | research-verifier | claude-opus-5-5 | 45.7 s | $0.2088 | 0 | OK |
| 3 | bug-planner | claude-opus-5-5 | 59.0 s | $0.2665 | 0 | OK |
| 4 | bug-fixer | claude-haiku-5-5 | 31.1 s | $0.0073 | 0 | OK |
| 5 | security-verifier | claude-opus-5-5 | 44.3 s | $0.2206 | 0 | OK |
| 6 | unit-test-generator | claude-sonnet-5-5 | 39.8 s | $0.1339 | 0 | OK |

**6 of 6 steps OK, 0 permission denials, about $0.90 notional cost (total $0.9038), 249.9 s wall time.** On every step the model that actually ran was the model configured for the agent.

Other results of that run:

- The verifier labeled the research `A – Verified`: 34 of 34 claims correct, 0 discrepancies.
- The fixer made 3 edits and ran `npm test` after each one; its status was `SUCCESS` with no deviations from the plan.
- The security report says `Status: FIXED` for the reported symptom, with `src/` file:line evidence, and 0 blocking findings. It lists four findings: SEC-1 (INFO, the path-traversal control is confirmed), SEC-2 (LOW, non-object `items` entries cause a 500), SEC-3 (LOW, no `X-Content-Type-Options: nosniff` header) and SEC-4 (INFO, input is echoed in error messages). They were reported and left unfixed on purpose, because the task is to fix the reported defects only.

## 6. Quality gate A/B/C/D

The research verifier ends its Verification Summary with `Research Quality: <A|B|C|D> – <name>`. The skill, the planner agent and the orchestrator use the same rules:

| Label | Meaning | What happens |
|---|---|---|
| **A** | All references correct, every symptom explained | The planner proceeds |
| **B** | At least 90% correct, only small line drift, conclusions hold | The planner proceeds |
| **C** | A wrong snippet or location for at least one cause | The planner must re-verify every `DISC-n` itself against the source and record each one under `Re-verification of Discrepancies`; the orchestrator fails the step if one is missing |
| **D** | A cause is missing or invented | The pipeline stops after the verifier (exit 1). A missing or unreadable label counts as D |

The final run produced label A, so the log says "label A, no re-verification required". The C and D paths are exercised by the fixture-based tests in [scripts/tests/](scripts/tests/) (`npm run test:pipeline`, 72 tests), not by the live run.

## 7. Trial run and what it changed

A first, complete run was reviewed before the final one. Every gate had passed, but the review found real problems in what the agents and the runner had *claimed*. The full story is in [docs/trial-run-1/README.md](docs/trial-run-1/README.md), and the trial's artifacts are kept in [docs/trial-run-1/](docs/trial-run-1/).

| Problem found in trial run 1 | Change (commit `f8e88e0`) |
|---|---|
| The test generator never executed its tests. It read one denied Bash call as "Bash is disabled", and the command it had been given (`node --test tests/generated/`) fails on Node 24. Its report said "Not run" and claimed 24 tests where 22 existed. | Test-report gate: fails on "not run / not measured" and requires real counts that match the orchestrator's own run. The agent now gets the working quoted-glob command. |
| "Tests after each change" was only self-reported by the fixer. | **Transcript audit.** Output is now `stream-json --verbose`, saved as `.pipeline/<agent>.jsonl`. The orchestrator checks that an executed `npm test` follows every change. |
| The fixer had wider Bash rights than it needed. | Narrowed to the exact `Bash(npm test)`. |
| "In changed code" was ambiguous in the security skill, so a finding's blocking status was a judgment call. | Defined precisely in the skill. |
| A multi-line denied command broke the log table. | Log cells are sanitized and truncated. |

All of these are changes to agents, skills and the runner. The application was never fixed by hand, in the trial or afterwards.

## 8. Security and design decisions

- **The answer key stays out of reach.** It lived outside the repo, and every agent runs with `--permission-mode dontAsk` and scoped `Read(./**)`. Reads of `docs/`, `demo/`, `scripts/`, `agents/`, `skills/`, `.git/`, `README.md`, `HOWTORUN.md` and `CLAUDE.md` are denied, so an agent cannot read the plan, the orchestrator or the git history.
- **No hints in the code.** The seeded code reads like ordinary code, and commit messages before the final run were neutral.
- **Defense in depth for writes:** tools removed with `--tools`, path-scoped allow rules, deny rules, and a `git status` guard after each step.
- **The orchestrator trusts evidence, not claims:** it runs `npm test` itself, audits the transcript, and checks that the generated tests fail on the old code.
- **`--safe-mode`** keeps user settings, hooks, plugins and `CLAUDE.md` out of the agents, while keeping the subscription login. `--strict-mcp-config` loads no MCP servers. `--no-session-persistence` leaves no session behind. `--max-turns 40` and `--max-budget-usd 5` bound a runaway agent.
- **`claude.exe` is spawned directly, with no shell.** A `.cmd` cannot be spawned without a shell on Windows, and a shell breaks the quoting. The prompt goes through stdin.
- **Zero dependencies** in the app, the orchestrator and the frontmatter parser.
- **Child test runs** strip `NODE_TEST_CONTEXT`; otherwise `node --test` started inside a test run silently skips files.

## 9. Screenshots

The files are in [docs/screenshots/](docs/screenshots/).

### The app before the pipeline
![Baseline: tests pass and the demo reproduces the symptoms](docs/screenshots/before-01-app-baseline-1.png)
![Baseline, continued](docs/screenshots/before-01-app-baseline-2.png)
![The QA bug report, symptoms only](docs/screenshots/before-02-bug-context-1.png)
![The QA bug report, continued](docs/screenshots/before-02-bug-context-2.png)
![The before-pipeline tag](docs/screenshots/before-03-tag.png)

### The pipeline
![Dry run: the six agents, their tools, skills and gates](docs/screenshots/pipeline-01-dry-run.png)
![Final run: six steps, all OK, 0 denials](docs/screenshots/pipeline-02-run.png)
![Trial run 1](docs/screenshots/trial-run.png)

### The results
![git diff of src/ against the before-pipeline tag](docs/screenshots/fixes-01-diff.png)
![Security report: the reported symptom is FIXED, with evidence](docs/screenshots/security-01-report.png)
![Full test suite (34 pass) and the demo showing 3 × OK](docs/screenshots/tests-01-generated.png)

### Working with Claude Code: planning
![Checking the CLI flags before planning](docs/screenshots/ai-01-plan-cli-check.png)
![The plan file](docs/screenshots/ai-01-plan-file.png)
![Plan preview](docs/screenshots/ai-01-plan-preview.png)
![Question: where the answer key lives](docs/screenshots/ai-01-plan-question-answer-key.png)
![Question: which model for the fixer](docs/screenshots/ai-01-plan-question-fixer-model.png)
![Corrections requested to the plan](docs/screenshots/ai-02-plan-corrections.png)
![Phase 0 done](docs/screenshots/ai-03-phase0-done.png)

### Working with Claude Code: building
![Skills, agents and the Haiku flag spike, part 1](docs/screenshots/ai-04-skills-agents-spike-1.png)
![Skills, agents and the Haiku flag spike, part 2](docs/screenshots/ai-04-skills-agents-spike-2.png)
![Skills, agents and the Haiku flag spike, part 3](docs/screenshots/ai-04-skills-agents-spike-3.png)
![The orchestrator, part 1](docs/screenshots/ai-05-orchestrator-1.png)
![The orchestrator, part 2](docs/screenshots/ai-05-orchestrator-2.png)
![The orchestrator, part 3](docs/screenshots/ai-05-orchestrator-3.png)
![The orchestrator, part 4](docs/screenshots/ai-05-orchestrator-4.png)

### Working with Claude Code: trial review and fixes
![Trial run review, part 1](docs/screenshots/ai-06-trial-review-1.png)
![Trial run review, part 2](docs/screenshots/ai-06-trial-review-2.png)
![Trial run review, part 3](docs/screenshots/ai-06-trial-review-3.png)
![Trial run review, part 4](docs/screenshots/ai-06-trial-review-4.png)
![Fixes after the trial, part 1](docs/screenshots/ai-07-trial-fixes-1.png)
![Fixes after the trial, part 2](docs/screenshots/ai-07-trial-fixes-2.png)
![Fixes after the trial, part 3](docs/screenshots/ai-07-trial-fixes-3.png)

## 10. Limitations

- **One bug folder, one run.** The pipeline handles `context/bugs/<id>/` generically, but it was exercised end to end on bug 001 only. The pipeline's C and D paths are covered by fixtures, not by a live run.
- **Non-deterministic agents.** Another run can produce different wording, different findings and a different fix. The gates check structure and evidence, not that a fix is the best one. The pipeline chose a stricter fix than the minimum for D3, which is fine, but another run might not.
- **The gates catch what they were written to catch.** A fix could pass every gate and still be wrong in a way no test covers. The regression proof shows the tests detect the old behavior, not that the fix is complete.
- **Notional cost only.** The costs are what the CLI reports. On a subscription they are not billed per token, and the budget flag is a client-side estimate.
- **Windows and Claude Code 2.1.332.** Only this combination was tested. It depends on the `claude.exe` layout of that install (override with `CLAUDE_BIN`) and on current CLI flags. Node 22+ is declared, and Node 24.19 is what was used.
- **Reads are blocked by permission rules, not by a sandbox.** The rules apply to Claude's file tools. Agents with Bash (the fixer and test generator) are limited to `npm test` and `node --test *`, but this is not an OS-level sandbox.
- **Security findings SEC-2 to SEC-4 are left open** by design (see section 5).
- **The `before-pipeline` tag is local** until it is pushed. Reviewers need it for `git diff before-pipeline -- src`.

## 11. AI Decisions Log

Where the AI's output was accepted, changed or caught as wrong, and who caught it.

| # | Step | What happened | Outcome | Why it matters |
|---|---|---|---|---|
| 1 | Plan | After checking the installed CLI's flags, the plan chose the headless `claude -p` CLI over the Agent SDK, because the SDK does not accept a claude.ai login | ✅ Accepted | The pipeline runs on the existing subscription with no extra dependency |
| 2 | Plan | Claude asked which model the Bug Fixer should use | ✅ I chose **Haiku**: the planner (Opus) writes exact before/after edits, and `npm test` plus the orchestrator's own test run catch a bad edit | The cheapest step is the one with the strongest safety net; the final fixer step cost $0.0073 |
| 3 | Plan | Claude asked where the answer key should live | 🔄 **I decided**: outside the repo until the final run, never in code, comments, test names or commits | Otherwise the agents could "find" the bugs by reading the answer instead of the code |
| 4 | Plan review | The first plan did not say what happens on quality label C, the security verifier never looked at the original symptoms, and nothing proved that the generated tests detect the old behavior | 🔄 **I added three rules**: on C the planner re-verifies every `DISC-n`; the security verifier reads `bug-context.md` and must mark the symptom FIXED with `src:line` evidence; the orchestrator runs the generated tests on a worktree of `before-pipeline` (regression proof) | These are the gates that turn "the agent says it worked" into evidence |
| 5 | Permission spike | Claude tested the permission rules before writing the agents and found that a bare `Read` allow rule approves reads **anywhere on disk** | ✅ Caught by the AI; every agent now uses `Read(./**)` plus deny rules for `docs/`, `scripts/`, `.git/` and the other non-target folders | A bare `Read` would have let any agent open the answer key outside the repo |
| 6 | App seeding | The plan's float example (3 × 19.99) does not show the float error on its own. Claude noticed this and switched the reproduction to 3 × 2.10 (`6.300000000000001`) | ✅ Caught by the AI | A QA report with a symptom that does not reproduce would have sent the researcher in the wrong direction |
| 7 | Bug report | `bug-context.md` was checked for hints: no file, function, cause or fix. A grep for file and function names found none | ✅ Verified | The pipeline had to discover the causes, which is what the task measures |
| 8 | Trial run | The fixer tried to run a helper script from `$TEMP`; the permission rules denied it and the denial was logged | ✅ The guard worked as designed; the fixer's Bash was later narrowed to exactly `Bash(npm test)` | Least privilege was tested by a real agent, not just declared |
| 9 | Trial run | Every gate passed and **I accepted the run without reading `test-report.md`**. An independent review found the test generator had never run its tests ("Not run"), its command fails on Node 24, and it reported 24 tests where 22 existed | ❌ **Missed by me, caught by the review.** Six runner fixes followed (commit `f8e88e0`): test-report gate, stream-json transcript audit, the exact test command, narrower fixer Bash, a precise "in changed code" rule, safe log cells | Gates that check only structure let a confident false claim through. The final run is trusted because the transcripts show the commands were really executed |
| 10 | Final run | I checked the final run against the transcripts and artifacts myself: label A with 34/34 claims, `npm test` executed after each fixer change, real counts in `test-report.md`, regression proof PASS, `Status: FIXED`, `npm test` 34/34, demo 3 × OK | ✅ Accepted | The numbers in this README come from logs, not from agent summaries |
| 11 | Independent check | A second session checked the homework against TASKS.md item by item. It found the README and HOWTORUN missing, stale flags in `docs/PLAN.md` and the commit difference between `before-pipeline` and `f8e88e0` | 🔄 Fixed in the docs; the commit difference was shown to be harmless (identical `src/` and `tests/`) | A reviewer would have asked the same questions |

## 12. Lessons Learned

- **"All gates passed" is not the same as "it worked".** My trial-run gates checked that sections existed, so a report that said "tests: not run" passed. Gates have to check evidence: the transcript of executed commands, the orchestrator's own test run, and tests that fail on the old code.
- **Read the artifacts, not the summary.** The one problem I missed was in a file I did not open. Now I read every artifact of a run before I accept it, and I ask a fresh session to review it against the task.
- **Spike the security assumptions first.** Ten minutes of testing the permission rules showed that a bare `Read` is not scoped to the project. Without the spike the answer key would have been readable, and the result would have proven nothing.
- **Put the model where the risk is.** Opus went to verification, planning and security, where a mistake spreads to every later step. Haiku was enough for the fixer because the plan was exact and the tests check its work. The whole final run cost about $0.90 notional.
- **A trial run is worth its cost.** The first complete run was meant to be thrown away. It exposed six weaknesses in the runner that no unit test of the gates would have shown, and the final run passed with 0 denials.
- **A realistic bug report makes the test honest.** Writing `bug-context.md` as symptoms only made the research step real work, and the verified research could then be compared with the hidden answer key: all three causes were found at the exact lines.
