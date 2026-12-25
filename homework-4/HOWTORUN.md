# How to run

Everything runs from the `homework-4/` folder. See [README.md](README.md) for what the project is.

## Prerequisites

- **Node.js 22 or newer.** Tested with v24.19.0.
- **Claude Code**, installed and **logged in** (`claude` works in a terminal). Tested with **2.1.332** on Windows 11. The pipeline uses your existing login, so no API key is needed.
- **git**, with this repository checked out. The pipeline and its reset need the local tag `before-pipeline` (see [Reset](#reset)).
- No `npm install` is needed: the project has no dependencies.

## The app, the tests and the demo

```
npm start          # Order Desk API on http://localhost:3000  (PORT=... to change)
npm test           # baseline tests, plus tests/generated/ when it exists
npm run demo       # reproduces the three reported symptoms
```

`npm run demo` prints one line per report from [context/bugs/001/bug-context.md](context/bugs/001/bug-context.md):

- on the seeded code: `REPRODUCED` three times, and the line `3 of 3 reported symptoms reproduced`;
- after the pipeline has fixed it: `OK` three times, and `0 of 3 reported symptoms reproduced`.

Try the API by hand while `npm start` is running:

```
curl "http://localhost:3000/products?page=1&limit=2"
curl -X POST http://localhost:3000/orders/quote -H "Content-Type: application/json" -d "{\"items\":[{\"sku\":\"ST-606\",\"qty\":3}]}"
curl -i "http://localhost:3000/receipts/r-1001.txt"
```

## Run the pipeline

```
npm run pipeline
```

It runs the six agents in order and stops at the first failed gate. A full run took about four minutes, and its notional cost was about $0.90 (see [README, section 5](README.md#5-before--after-proof)). Use a fresh usage window: the real run makes model calls with Opus, Sonnet and Haiku.

Options go after `--`:

| Option | Effect |
|---|---|
| `--dry-run` | Builds each agent's system prompt (with its skills) and prints the `claude` commands. **No model calls, no cost.** Use it to check the setup. |
| `--from <agent>` | Resume at one step, for example after a usage-limit stop: `npm run pipeline -- --from bug-fixer`. The names are `bug-researcher`, `research-verifier`, `bug-planner`, `bug-fixer`, `security-verifier`, `unit-test-generator`. Earlier artifacts must still be in place. |
| `--bug <id>` | Bug folder under `context/bugs/`. Default `001`. |

Examples:

```
npm run pipeline -- --dry-run
npm run pipeline -- --from security-verifier
```

### Where the output goes

| Path | Content |
|---|---|
| `context/bugs/001/research/codebase-research.md` | Agent 1: causes with file:line and snippets |
| `context/bugs/001/research/verified-research.md` | Agent 2: fact-check and the quality label |
| `context/bugs/001/implementation-plan.md` | Agent 3: exact fixes |
| `context/bugs/001/fix-summary.md` | Agent 4: what was changed |
| `context/bugs/001/security-report.md` | Agent 5: findings and the symptom check |
| `context/bugs/001/test-report.md` | Agent 6: tests, FIRST compliance, and the orchestrator's regression proof |
| `context/bugs/001/pipeline-log.md` | Per-step model, time, turns, cost, denials, gate results |
| `src/` | The fixed code (edited by the fixer) |
| `tests/generated/` | The generated tests |
| `.pipeline/` | System prompts and `<agent>.jsonl` transcripts; not committed |

The console shows a table with one row per step, ending with `Pipeline finished: all gates passed` or the name of the failed gate. The exit code is 0 only when everything passed.

## Reset

```
npm run pipeline:reset
```

Restores the seeded state, so the pipeline can run again from the start:

- `src/` and `tests/` are restored from the git tag `before-pipeline`, and untracked files there are deleted;
- `tests/generated/` and `.pipeline/` are deleted;
- everything in `context/bugs/001/` is deleted **except `bug-context.md`**;
- leftover temporary `hw4-before-*` git worktrees are removed.

It refuses to run if the tag `before-pipeline` does not exist, and it touches nothing outside those paths. Check the result with `git status` and `npm run demo` (3 × `REPRODUCED`).

**Note:** the tag is local. If you cloned the repository, fetch it first: `git fetch origin tag before-pipeline`. This only works once the tag has been pushed.

## Test the orchestrator itself

```
npm run test:pipeline
```

Unit tests of the gate logic, the frontmatter parser, the transcript audit and the regression proof, using fixtures. They make **no model calls**, so they cost nothing.

## Troubleshooting

**The run stops with a usage-limit or rate-limit message.** A step ended with an error from Claude Code. Wait for the limit to reset, then continue with `npm run pipeline -- --from <agent>` for the step that failed (the log says which). If an agent had already edited `src/` and you want a clean start instead, run `npm run pipeline:reset` first.

**`claude executable not found: install Claude Code or set CLAUDE_BIN`.** The pipeline starts `claude.exe` directly (no shell). It looks for `CLAUDE_BIN` first, then for `node_modules/@anthropic-ai/claude-code/bin/claude.exe` next to the `claude.cmd` found on your PATH. If your install is elsewhere, set the path:

```
$env:CLAUDE_BIN = "C:\path\to\claude.exe"     # PowerShell
export CLAUDE_BIN=/path/to/claude             # bash
```

**A gate fails.** That is the pipeline working: it means the step's artifact or the code did not meet a check, and the pipeline stopped before the next step. The message and `context/bugs/001/pipeline-log.md` name the gate:

| Gate failure | What it means |
|---|---|
| Missing artifact or required section | The agent did not produce the expected file or headings |
| Write guard (`git status`) | An agent changed a file outside its allowed path |
| Quality label D, or no label | The research was judged unreliable; stop and rerun from the start |
| A re-verification missing (label C) | The planner did not re-check every discrepancy |
| `Overall Status` is not `SUCCESS`, or `npm test` fails | The fix did not work |
| Transcript audit | The fixer did not run `npm test` after each change, or the test generator never ran its tests |
| Security gate | The reported symptom is not `Status: FIXED` with `src/` file:line evidence, or a blocking finding exists |
| Test-report gate | The test report says "not run" or "not measured", or its counts do not match the orchestrator's run |
| Regression proof | A defect has no `[Dn]` test, a `[Dn]` test passes on the old code, or one fails on the new code |

Models are not deterministic, so a rerun can pass where one run failed: `npm run pipeline:reset`, then `npm run pipeline`.

**Permission denials in the log.** Agents run with `--permission-mode dontAsk`, so anything outside their allowed tools and paths is denied rather than asked about. A denial is recorded in the log and is not an error by itself.

**The test commands report no tests or skip files.** Run them from a plain terminal, not from inside another `node --test` process. On Node 24 use the quoted glob form that `npm test` uses; `node --test tests/generated/` with a bare folder does not work.

**Windows line-ending warnings** (`LF will be replaced by CRLF`) from git are harmless. `src/` and `tests/` are pinned to LF by `.gitattributes`, so line numbers in the reports stay stable.
