# CLAUDE.md: Order Desk API + 6-agent bug-fixing pipeline (homework-4)

A small Node.js REST API with seeded defects, and a one-command pipeline of six Claude Code agents that research, verify, plan, fix, security-review and unit-test them.

**Sources of truth, in this order:** [TASKS.md](TASKS.md), then [docs/PLAN.md](docs/PLAN.md), then this file. Read them; do not copy their content here.

## Scope
- Work only inside `homework-4/`. The `homework-5/` path in TASKS.md's structure is a typo.
- Follow the phases in docs/PLAN.md §8. Finish one phase and meet its acceptance criteria before starting the next.

## Stack
- Node.js 22+, ESM (`"type": "module"`), **no runtime dependencies**: `node:http`, `node:fs`, `node:path` only.
- Tests: `node:test` + `node:assert/strict`, run with `npm test`. No test framework packages.
- Scripts (`scripts/*.mjs`) are zero-dependency too. That includes the frontmatter parser.

## Answer-key rule (critical)
- Never write the seeded issues' names, locations, causes or fixes into any repo file, code comment, identifier, test name or commit message before the final pipeline run.
- Seeded code reads like ordinary code: no `BUG`, `TODO: fix`, `vulnerable` or similar hints.
- `context/bugs/001/bug-context.md` is a QA report: symptoms, reproduction steps, expected and actual only. It names no file, function or cause, and proposes no fix.
- The answer key lives outside the repo until the final run, then goes into the README.

## Pipeline artifacts
- `context/bugs/001/` holds what the agents produce, and `tests/generated/` holds the tests they write. Never hand-edit either; regenerate with `npm run pipeline:reset` then `npm run pipeline`.
- The orchestrator may append only its own marked sections (`Regression Proof (orchestrator)`), plus `pipeline-log.md`.
- The tag `before-pipeline` marks the seeded state. Never move or delete it after the final run.

## Agents (`agents/*.agent.md`)
- Frontmatter keys, all required: `name, description, model, tools, allow, skills, inputs, output, writes, required_sections`.
- Models use full IDs: `claude-opus-5-5`, `claude-sonnet-5-5`, `claude-haiku-5-5`. Justify each one in the README.
- Read-only agents (researcher, research-verifier, planner, security-verifier) get only `Read, Grep, Glob`: never Edit, Write or Bash.
- Allow rules are scoped: `Read(./**)`, never a bare `Read` (a bare `Read` approves reads outside the project, which the spike proved).
- Writers are path-scoped: bug-fixer gets `src/**`, unit-test-generator gets `tests/generated/**`.
- An agent's final message is its artifact. Defect IDs `D1`–`D3` follow the report numbers in bug-context.md; discrepancy IDs are `DISC-n`.
- Quality gate: A or B proceeds. On C, the planner re-verifies every `DISC-n` itself and records it under `Re-verification of Discrepancies`. D stops. Keep the skill, the planner and the orchestrator worded the same.

## Skills (`skills/*.md`)
- Plain markdown referenced by file name in the `skills:` frontmatter. The orchestrator injects them into the system prompt; they are not `.claude/skills`.
- `research-quality-measurement`, `unit-tests-FIRST`, `bug-plan-format`, `security-review-checklist`.

## Orchestrator (`scripts/pipeline.mjs`)
- Uses `claude -p` (subscription login), not the Agent SDK. Flags are listed in docs/PLAN.md §5. Do not add flags without checking `claude --help`.
- Fail fast: missing or empty artifact, missing required section, `is_error`, a git-status guard violation or a failed gate means exit 1.
- `--dry-run` must never call the model.

## Windows
- Spawn `claude.exe` directly, without a shell; `claude.cmd` cannot be spawned without one. Pass long text by file or stdin, never in argv.
- Line endings are LF in `src/` and `tests/` (`.gitattributes`), so file:line references stay stable.

## Code style
- Small pure functions; `createServer()` exported for tests; port 0 in tests; no `setTimeout` in tests.
- JSON errors: `{ "error": "<message>" }` with the correct status code.

## Git
- Commits: `<type>(hw4): <what>`, neutral wording, one logical change per commit, ending with the configured attribution line.
- Do not push, tag or open a PR unless asked.
