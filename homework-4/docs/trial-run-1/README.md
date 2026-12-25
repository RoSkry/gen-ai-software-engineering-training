# Trial run 1 (2026-12-25), kept for the README's iteration story

- Commit 050870c (tag before-pipeline), Claude Code 2.1.332, total notional cost $0.98, wall time 267 s.
- All gates passed, but the review found that the unit-test-generator never ran its tests (it read one Bash denial as "Bash disabled", and the command it was given, `node --test tests/generated/`, fails on Node 24). Its report says "Not run", and its counts were wrong (24 claimed, 22 real).
- Also found: the log table broke on a multi-line denied command; "tests after each change" was only self-reported; "In changed code" was ambiguous in the security skill.
- Fixed in commit "fix(hw4): tune agents and runner after trial run", followed by reset and a new run.

Contents: context-bugs-001/ (all artifacts except bug-context.md), tests-generated/, pipeline-log.md, src-diff-vs-before-pipeline.patch
