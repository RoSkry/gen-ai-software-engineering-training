# HW4 Plan: agentic bug-fixing pipeline (6 agents, one command)

> Status: approved 2026-12-25. This is the repo copy, with the seeded-issue answer key redacted.

## Context
Homework 4 ([TASKS.md](../TASKS.md)) asks for a pipeline that researches, verifies, plans, fixes, security-reviews and unit-tests seeded issues in a small app, started by **one command** that loads each agent's skills automatically. Every agent needs an explicit model choice. Deliverables: agents, skills, the app before and after, agent artifacts, screenshots, README and HOWTORUN. All work happens in `homework-4/`; TASKS.md says `homework-5/` in its structure, which is a typo. The branch is `homework-4-submission`, created from `main`, and the tree is clean.

Constraint that shapes everything: **the agents must actually research.** The answer key (which bugs exist and where) must not be readable by any agent, and must not be in the repo before the final run.

---

## 1. Mini app (Task 5): "Order Desk API"

Node.js 22+, ESM, **zero runtime dependencies** (`node:http`, `node:fs`, `node:path`, `node:test`). It is a REST API with 3 source files, about 150 lines in total.

| File | Approx. lines | Content |
|---|---|---|
| `src/server.js` | 70 | `createServer()` (exported for tests) and a router: `GET /health`, `GET /products?page&limit`, `POST /orders/quote`, `GET /receipts/:id`. Runs `listen(PORT ?? 3000)` when executed directly. |
| `src/catalog.js` | 50 | In-memory catalog (6 products), `listProducts(page, limit)`, `quoteOrder(items, coupon)` |
| `src/receipts.js` | 30 | `readReceipt(id)` reads `data/receipts/<id>` (sample receipts committed) |

Commands: `npm start` (runs the server), `npm test` (`node --test`), `npm run demo` (`demo/repro.mjs` prints each reported symptom: REPRODUCED or OK).

### Seeded issues: redacted in this copy
The app contains **2 bugs and 1 security issue**. Each one is provable by a failing test or a reproduction. The answer key (seed, location, reproduction, fix) is kept **outside the repo** until the final pipeline run, at `D:\AgenticAiCourse\hw4-playbook\answer-key.md`, so that no agent can read it. After the final run it is published into README §"Seeded issues vs. what the pipeline found".

**Baseline suite** (`tests/catalog.test.js`, `tests/api.test.js`, about 8 tests): all pass, by design none of them catches a seeded issue, and each one covers only the happy path. The reasons the suite misses each seed are part of the answer key.

The code must read naturally: no `// BUG` comments and no hint in names. Commit messages stay neutral, e.g. `feat(hw4): add order desk mini API`.

**Where the answer key lives before the final run:** `D:\AgenticAiCourse\hw4-playbook\answer-key.md`, outside the repo (the agents' working directory is `homework-4/`, and `dontAsk` mode denies reads outside it). After the final run it is published into README §"Seeded issues vs. what the pipeline found".

## 2. `context/bugs/001/bug-context.md` (a QA report: symptoms only)
It has a title, an environment section (Node version, `npm start`, port), and three numbered reports. Each report has **Steps to reproduce** (curl commands or a browser URL), **Expected** and **Actual** (pasted response), plus a severity guess from QA. It names no file, function or cause, and suggests no fix. It is the only file in `context/` before the run.

## 3. The six agents (`agents/*.agent.md`)

Every agent has this frontmatter:
```yaml
---
name: research-verifier
description: Fact-checks codebase-research.md against the source
model: claude-opus-5-5
tools: [Read, Grep, Glob]          # passed to --tools: the only built-in tools that exist for this agent
allow: ["Read(./**)"]              # passed to --allowedTools: pre-approved permission rules (scoped; never a bare Read, see §5)
skills: [research-quality-measurement]
inputs: [bug-context.md, research/codebase-research.md]
output: research/verified-research.md
writes: []                          # repo paths it may change (checked by git status after the step)
required_sections: [Verification Summary, Verified Claims, Discrepancies Found, Research Quality Assessment, References]
---
```
The body holds the role, the process and the output contract. Every agent's **final message is its artifact**. The orchestrator saves it, so no read-only agent needs a write tool at all.

| # | Agent | Model | Why | tools | Inputs → output | Success criteria (from TASKS.md) |
|---|---|---|---|---|---|---|
| 1 | bug-researcher | `claude-sonnet-5-5` | Broad code reading and search; good quality per cost, and its errors get caught by agent 2 | Read, Grep, Glob | bug-context.md → `research/codebase-research.md` (each symptom: root cause, file:line, exact snippet) | Every symptom is mapped to file:line with a verbatim snippet |
| 2 | research-verifier | `claude-opus-5-5` | TASKS.md asks for stronger reasoning for verification; it must catch subtle snippet or line mismatches | Read, Grep, Glob (**no Edit, Write or Bash**) | research → `research/verified-research.md` | Skill used; quality label per skill; every reference checked; discrepancies listed; the Planner can use it |
| 3 | bug-planner | `claude-opus-5-5` | Designs correct fixes, including the security fix, with exact before/after code; mistakes here spread downstream | Read, Grep, Glob | verified research → `implementation-plan.md` (per skill bug-plan-format) | Each change: file, location, exact before/after, test command; follows the quality-gate table in §4 (on C it adds a `Re-verification of Discrepancies` section first) |
| 4 | bug-fixer | `claude-haiku-5-5` | Applies an exact before/after plan mechanically, which is a routine task for the cheaper and faster model, as TASKS.md suggests | Read, Grep, Glob, Edit, Bash | plan → edits in `src/**` + `fix-summary.md` | Plan read fully; changes match the plan; `npm test` run after each change; stops and documents on failure; summary has Changes Made, Overall Status, Manual Verification, References |
| 5 | security-verifier | `claude-opus-5-5` | Security review needs the strongest reasoning (TASKS.md) | Read, Grep, Glob (**no Edit, Write or Bash**) | **bug-context.md** + fix-summary + changed files → `security-report.md` | Injection, secrets, insecure comparison, validation, deps and XSS/CSRF considered; each finding has severity, file:line and a remediation; **a `Reported Symptom Verification` section confirms, for the security symptom in bug-context.md, `Status: FIXED` or `Status: NOT FIXED` with file:line evidence (the guard code and why the reproduction input is now rejected)**; report only |
| 6 | unit-test-generator | `claude-sonnet-5-5` | Test design that meets FIRST takes more judgment than mechanical fixing, so Sonnet is the balanced choice | Read, Grep, Glob, Write, Edit, Bash | fix-summary + changed files → `tests/generated/*.test.js` + `test-report.md` | FIRST skill used; tests cover changed code only; **at least one test per fixed defect, its name prefixed with the defect tag `[D1]`, `[D2]` or `[D3]`**; tests run and the results are recorded |

**Defect IDs.** `D1`–`D3` are the numbers of the reports in bug-context.md. The researcher assigns them, and every later artifact uses the same IDs: claims, plan changes, fix-summary entries, security symptom and test-name tags. The verifier numbers its discrepancies `DISC-1…n`.

Every agent's `allow` starts with the scoped rule `Read(./**)`. Permission rules for the writers: bug-fixer gets `Edit(./src/**)` and the exact rule `Bash(npm test)` only (trial run 1 showed a wider Bash grant is not needed). unit-test-generator gets `Write(./tests/generated/**)`, `Edit(./tests/generated/**)`, `Bash(npm test)` and `Bash(node --test *)`. The read-only agents also get `--disallowedTools Bash Edit Write`, on top of the `--tools` restriction, as a second layer. The syntax is confirmed in the docs (§5).

## 4. Skills (`skills/*.md`, injected by the orchestrator)
- **research-quality-measurement.md** defines four levels: `A – Verified` (100% of references correct, every symptom explained), `B – Minor issues` (≥ 90%, only cosmetic or off-by-≤2-line errors, conclusions hold), `C – Significant issues` (a wrong snippet or wrong location for at least one cause), `D – Unreliable` (a cause is missing or invented). It also covers:
  - how to check one claim: open the file, compare the line and the snippet verbatim, allow ±2 lines for drift and record it;
  - the five required sections of verified-research.md and a template;
  - the exact label line in Verification Summary: `Research Quality: <A|B|C|D> – <name>`;
  - discrepancy IDs `DISC-n`.

  **Quality gate**, worded the same in the skill, in the planner agent body and in the orchestrator:

  | Label | Planner | Orchestrator |
  |---|---|---|
  | A or B | Proceeds | Runs the planner |
  | C | Re-verifies every `DISC-n` itself against the source first, records each one in `implementation-plan.md` § `Re-verification of Discrepancies` (DISC id, what it checked, file:line, confirmed or corrected), and only then plans | Runs the planner, then fails the step unless that section exists and lists every DISC id found in verified-research.md |
  | D | Not run | Stops the pipeline after research-verifier (exit 1) |

  A missing or unparseable label counts as D.
- **unit-tests-FIRST.md** defines each FIRST property with concrete checks: **F**ast (< 100 ms per test, no sleeps, no real network except an in-process server on port 0), **I**ndependent (no shared mutable state, a fresh server per test, any order), **R**epeatable (no time, random or env dependence, no external files except fixtures), **S**elf-validating (`node:assert` only, no console inspection), **T**imely (written for the changed code in this fix; each fixed defect has at least one `[Dn]`-tagged test that would have failed before the fix, i.e. a regression test). It requires a FIRST compliance table in test-report.md.
- **bug-plan-format.md** (extra) is the implementation-plan template: a change list with file, function, line, exact `before`/`after` blocks, the reason (links to the verified claim), the test command after each change, a rollback note and manual verification steps.
- **security-review-checklist.md** (extra) covers the severity rubric (CRITICAL to INFO, with definitions), a checklist mapped to TASKS.md (injection, secrets, insecure comparison, validation, deps, XSS/CSRF) and the finding format (ID, severity, file:line, evidence, remediation). It also defines the `Reported Symptom Verification` block: the symptom quoted from bug-context, `Status: FIXED | NOT FIXED`, file:line evidence, and the reasoning about the reproduction input.

Assignment: researcher gets research-quality-measurement; verifier gets research-quality-measurement; planner gets bug-plan-format; fixer gets bug-plan-format; security gets security-review-checklist; tests get unit-tests-FIRST.

## 5. Orchestration: `npm run pipeline` (`scripts/pipeline.mjs`, zero dependencies)

**Choice: the `claude -p` CLI, not the Agent SDK.** Reasons:
1. It uses the existing Claude Code subscription login. The Agent SDK overview says: *"Anthropic does not allow third party developers to offer claude.ai login or rate limits for their products, including agents built on the Claude Agent SDK. Use the API key authentication methods…"* So the SDK path means an API key and separate billing.
2. It adds no npm dependency, which keeps the app's minimal-dependency rule.
3. The flags were verified against the installed CLI v2.1.332 (`claude --help`).
4. Each agent runs as an isolated process: a crash or a usage-limit hit in one step doesn't corrupt the orchestrator.

Per step:
1. Parse `agents/<name>.agent.md` frontmatter with a small YAML-subset parser (scalars, `[a, b]` lists, `- item` lists). The order is fixed in the script: `researcher → research-verifier → planner → bug-fixer → security-verifier → unit-test-generator`.
2. Build `.pipeline/<name>.system.md` = the agent body + `## Skill: <name>` + the full text of each listed skill + a runtime block (bug id, absolute artifact paths). Missing skill file = fail.
3. Spawn `claude.exe` directly. It is resolved from `CLAUDE_BIN` or from the `node_modules/@anthropic-ai/claude-code/bin/claude.exe` next to the `claude.cmd` on PATH, with **no shell**: Node refuses to spawn `.cmd` without a shell, and a shell breaks the quoting. The command line:
   ```
   claude.exe -p --model <model> --tools <tools,csv> --allowedTools <allow...>
     --disallowedTools "Read(./docs/**)" "Read(./demo/**)" "Read(./scripts/**)" "Read(./skills/**)" "Read(./agents/**)" "Read(./.pipeline/**)"
                       "Read(./README.md)" "Read(./HOWTORUN.md)" "Read(./CLAUDE.md)" "Read(./.git/**)"   (+ Bash Edit Write for read-only agents)
     --permission-mode dontAsk --append-system-prompt-file .pipeline/<name>.system.md
     --output-format stream-json --verbose --no-session-persistence --safe-mode --strict-mcp-config --max-turns 40 --max-budget-usd 5
   ```
   The task prompt goes in through stdin. cwd = `homework-4/`.

   **Flag check** against the docs (code.claude.com/docs/en: cli-reference, headless, permissions, permission-modes, agent-sdk/overview) and the installed `claude --help`:
   - `--append-system-prompt-file` exists.
   - `--tools` restricts which built-in tools exist; `--allowedTools` only pre-approves.
   - `dontAsk` "auto-denies every tool call that would otherwise prompt".
   - `./path` rules are relative to cwd, and Read deny rules apply best-effort to Grep and Glob too.
   - `Bash(npm test *)` is the current wildcard form; the fixer uses the exact `Bash(npm test)` instead, the test generator also `Bash(node --test *)`.
   - `--max-turns` and `--max-budget-usd` exist for print mode; the budget cap is a client-side estimate that can be exceeded.
   - `--safe-mode` keeps OAuth working and, according to local help, disables CLAUDE.md, skills, plugins, hooks and MCP.
   - `--bare` needs an API key, so it isn't used.
   - `--output-format stream-json` needs `--verbose` in print mode. The output is one JSON event per line; the last one is the `result` event, and the orchestrator saves the whole stream to `.pipeline/<agent>.jsonl`.
   - Result event: `result`, `is_error`, `subtype`, `total_cost_usd`, `usage` and `session_id` are documented. Check `is_error`, because `subtype` can stay `"success"` on a rate limit. `duration_ms` and `num_turns` are read if present; the duration is always measured wall-clock.

   **Spike results (Phase 3, 2026-12-25, CLI 2.1.332 on Windows 11, Haiku, about $0.01 in total, no `ANTHROPIC_API_KEY` set):**
   - **A read-only agent cannot write.** With `--tools Read,Grep,Glob`, the model reports only Glob, Grep and Read; asked to create a file, it has no tool to do so, and no file appeared.
   - **Deny rules hold.** `Read(./docs/**)` refuses Read ("File is in a directory that is denied by your permission settings") and Grep on that folder, and Glob does not list the denied files. Deny wins over the allow rule `Read(./**)`.
   - **Path-scoped writer rules hold.** With `Edit(./src/**)`, editing `src/` succeeded. Write and Edit under `docs/` were denied in `dontAsk` mode. `Bash(node --version)` ran, and `git --version` was denied.
   - **`--safe-mode` keeps the subscription login working** (no API key in the environment), and **`--append-system-prompt-file` content arrives** (the model quoted a codeword that exists only in that file).
   - **Behaves differently from the plan:** a **bare `Read` in `--allowedTools` pre-approves reads anywhere on disk**, including outside cwd (the spike read a file one folder up). Without it, or with the scoped `Read(./**)`, reads outside cwd are denied in `dontAsk` mode, and reads inside cwd still work. **Fix applied:** agents use `Read(./**)`, never a bare `Read`, `Grep` or `Glob`. This is what keeps the external answer key unreachable.
   - **JSON fields actually present:** `type, subtype, is_error, api_error_status, result, duration_ms, duration_api_ms, num_turns, total_cost_usd, usage, modelUsage` (keyed by the model ID actually used, e.g. `claude-haiku-5-5`), `permission_denials` (tool name and input of each denied call), `session_id, stop_reason, terminal_reason`, plus timing internals. The orchestrator logs `modelUsage` keys as the effective model, plus `num_turns`, `duration_ms`, `total_cost_usd`, and the count of `permission_denials`, listing the denied tools in pipeline-log.md.
4. Parse the stream-json transcript (the final `result` event; fail if `is_error`), write the `result` text (anything before the first `#` heading is stripped) to `output`, and check the file exists, is not empty and contains every `required_sections` heading.
5. Run `git status --porcelain` before and after the step: any changed path outside `writes` (plus the artifact) = fail. This defends in depth against an agent touching files it shouldn't.
6. Gates:
   - **After research-verifier:** parse the label line. D, or no label, stops the pipeline. C is recorded and the planner gate is armed.
   - **After bug-planner (on C):** fail unless `Re-verification of Discrepancies` lists every `DISC-n`.
   - **After bug-fixer:** the orchestrator runs `npm test` itself; FAILED status, a test failure, or a fix-summary that does not list every reported defect stops the pipeline. **Transcript audit:** the stream-json transcript must show an executed `npm test` after each change (one per `### Cn` heading in fix-summary); denied commands and failed edits do not count.
   - **After security-verifier:** a `Reported Symptom Verification` section with `Status: FIXED` and a file:line reference is required. `NOT FIXED`, a missing status, or an open CRITICAL/HIGH finding in the changed code stops the pipeline.
   - **After unit-test-generator:** **test-report gate** (fails on "not run", "did not run", "could not run", "not measured" or "expected rather than measured"; needs real `tests <n>` and `fail 0` counts, and the generated count must equal the orchestrator's own run), **transcript audit** (an executed test run after the generator's last edit), `npm test` must pass, then the regression proof below.
7. **Regression proof** (orchestrator only; the working tree is never modified):
   1. Run `git worktree add --detach <os.tmpdir()>/hw4-before-<timestamp> before-pipeline`.
   2. Copy `tests/generated/` into the worktree's `homework-4/tests/generated/`.
   3. Run `node --test --test-reporter=tap "tests/generated/**/*.test.js"` there (cwd = worktree `homework-4/`), then the same command on the fixed working tree.
   4. Parse the TAP results per test name and group them by `[Dn]` tag. Pass requires that for every defect in fix-summary, at least one `[Dn]` test **fails on before**, and **all** `[Dn]` tests **pass on after**. A defect with no tagged test fails the gate. Untagged tests only have to pass on after.
   5. In `finally`: `git worktree remove --force <path>` + `git worktree prune`.

   The result is a table: defect, tests, before (fail count), after (pass count), verdict. The orchestrator writes it to `pipeline-log.md` and appends it to `test-report.md` as a section `Regression Proof (orchestrator)`, clearly marked as auto-generated. Gate failure means exit 1.
8. Log per step: agent, model, duration (wall-clock and `duration_ms`), turns, `total_cost_usd` (a notional figure on a subscription), denial count, status, and the shell commands each agent ran (from the transcript). It goes to the console table and to `context/bugs/001/pipeline-log.md`. Any failure → exit code 1, and later steps are not run.

Options: `--dry-run` writes the system files and prints the commands at zero cost, `--from <agent>` resumes after a usage-limit stop, `--bug 001`.

**`npm run pipeline:reset`** (`scripts/reset.mjs`): refuses if `before-pipeline` is missing. Runs `git restore --source=before-pipeline --worktree -- src tests`, deletes `tests/generated/`, `.pipeline/`, and every file in `context/bugs/001/` except `bug-context.md`. It also removes any leftover `hw4-before-*` worktree and runs `git worktree prune`. It prints what it removed and never touches anything outside those paths.

## 6. Artifact layout and before/after proof
```
homework-4/
  README.md  HOWTORUN.md  CLAUDE.md  package.json
  agents/ (6 *.agent.md)   skills/ (4 *.md)   scripts/pipeline.mjs, reset.mjs
  src/  data/receipts/  tests/ (baseline) + tests/generated/ (agent 6)  demo/repro.mjs
  context/bugs/001/
    bug-context.md
    research/codebase-research.md, research/verified-research.md
    implementation-plan.md  fix-summary.md  security-report.md  test-report.md  pipeline-log.md
  docs/PLAN.md  docs/screenshots/
```
Proof: the seeded app is committed and tagged **`before-pipeline`**. Screenshots in `docs/screenshots/`: (1) baseline `npm test` is green, (2) `npm run demo` reports 3 × REPRODUCED, (3) the pipeline console with the per-step model and duration table, (4) `git diff before-pipeline -- src`, (5) security-report.md, (6) `npm test` after the run with the generated tests, (7) `npm run demo` reports 3 × OK. The pipeline outputs are committed as produced, with no hand edits.

## 7. Risks
| Risk | Mitigation |
|---|---|
| Usage limits or cost: 3 Opus + 2 Sonnet + 1 Haiku steps, about 10–20 min per run, could hit the 5-hour window mid-run and leave partial edits | Start each real run in a fresh window and check the weekly limit first; use `--max-budget-usd` per step; use `--dry-run` to develop the orchestrator; recover with `pipeline:reset` and then a rerun, or `--from` |
| Non-determinism: different findings or formats per run | Strict skills and templates; orchestrator gates (required headings, quality label, `npm test`); one trial run, then reset, then the final run; artifacts kept as produced |
| Agents reading what they shouldn't (answer key, docs, git history) | Answer key outside the repo; `--disallowedTools Read(...)` deny rules (docs, demo, scripts, skills, agents, .pipeline, README, CLAUDE.md, .git); `dontAsk` denies reads outside cwd as long as no bare `Read` allow rule is given (spike-verified); no Bash for the read-only agents (no `git log`); `--safe-mode` keeps user plugins, hooks, memory and CLAUDE.md out; neutral commit messages |
| Agents editing what they shouldn't | `--tools` removes Edit, Write and Bash from verifiers; path-scoped allow rules; post-step `git status` guard |
| Regression worktree left behind, or locked files on Windows | Worktree goes in the OS temp dir, outside the repo; `finally` removes it with force, then prune; `pipeline:reset` cleans up leftovers |
| Windows: `.cmd` spawn, quoting, 32 KB command-line limit, CRLF (`core.autocrlf=true`), the agent's Bash is Git Bash | Spawn claude.exe directly; prompt text via file and stdin, not argv; `.gitattributes` `* text=auto eol=lf` for src/tests so line numbers stay stable; Bash rules use plain `npm test` |

## 8. Phases and acceptance criteria
| Phase | Work | Accept when |
|---|---|---|
| 0 ✅ | Save the plan as `docs/PLAN.md` (seeded-issue table replaced by a pointer to the external key) plus `homework-4/CLAUDE.md`, the answer key in `hw4-playbook/`. **Stop here for this session.** | Files exist; grepping homework-4 for the seed keywords listed in the external answer key finds nothing |
| 1 ✅ | App + baseline tests + data + `demo/repro.mjs` + `.gitattributes` | `npm start` serves; `npm test` green; `npm run demo` reports 3 × REPRODUCED; about 150 source lines |
| 2 ✅ | bug-context.md (symptoms only) | Contains no file names, function names, causes or fixes (grep check) |
| 3 ✅ | Skills + 6 agent files; one cheap Haiku spike call checks the flags on Windows | The spike shows that a verifier cannot write, that a denied `Read(./docs/**)` is refused, that `--safe-mode` keeps login working, and that `--append-system-prompt-file` content arrives. All confirmed; see the spike results in §5 |
| 4 ✅ | `pipeline.mjs` + `reset.mjs` + npm scripts; gate tests in `scripts/tests/` (`npm run test:pipeline`, kept out of `npm test` and unreadable by agents) | `--dry-run` prints 6 commands with skills injected. Gate unit checks use fixture artifacts: a C label without a re-verification section fails; D stops; `NOT FIXED` stops; the regression proof run against a hand-written sample `[D1]` test (removed afterwards) fails on before, passes on after and leaves `git status` clean. Reset is idempotent |
| 5 ✅ | Commit + tag `before-pipeline`; trial run; fix orchestration issues; reset | Trial reaches the end, or failures are understood and fixed |
| 6 ✅ | Final run in a fresh usage window; screenshots 1–7 + the regression-proof table | All 6 artifacts present; quality gate result logged; security report shows `Status: FIXED` with file:line; regression proof shows D1–D3 fail on before and pass on after; `npm test` green; demo reports 3 × OK; log shows model and duration per step |
| 7 | README (author, model justifications, seeded issues vs. findings), HOWTORUN, PR | Links valid; PR to the fork's `main`, reviewer Alexey-Popov |

## `homework-4/CLAUDE.md` (Phase 0, under 80 lines, same style as homework-3)
- Scope: work only in `homework-4/`; Node 22+, ESM, no runtime dependencies; `node:test` + `node:assert/strict`.
- **Answer-key rule:** never write seeded-issue names, locations, causes or fixes into any repo file, commit message or code comment before the final run; bug-context.md stays symptoms-only.
- Never hand-edit pipeline artifacts in `context/bugs/` or `tests/generated/`; regenerate with `pipeline:reset` + `pipeline`.
- Agent files: frontmatter keys fixed (name, description, model, tools, allow, skills, inputs, output, writes, required_sections); verifiers never get Edit, Write or Bash; full model IDs.
- Skills are plain markdown in `skills/`, referenced by file name; the orchestrator injects them, so they are not `.claude/skills`.
- Windows: spawn claude.exe without a shell; LF line endings in src/tests.
- Commits: `<type>(hw4): …`, neutral wording; no push or PR unless asked; attribution line as configured.

## Verification (end to end)
Starting from `before-pipeline`: `npm test` passes, then `npm run demo` reports 3 × REPRODUCED, then `npm run pipeline` exits 0 (all gates passed, including the quality label, symptom FIXED and the regression proof: tagged tests fail on the `before-pipeline` worktree and pass on the fixed code), then `npm test` passes (baseline + generated tests), then `npm run demo` reports 3 × OK. After that, `npm run pipeline:reset` brings back exactly the tagged state, which `git diff before-pipeline -- src tests` confirms is empty.
