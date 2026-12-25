---
name: research-quality-measurement
description: Levels, checks and the required output format for judging the quality of codebase research. Used by the Bug Researcher (to know the bar) and the Research Verifier (to grade it).
---

# Skill: Research quality measurement

## Purpose
Codebase research is only useful if every claim can be found in the source exactly as written. This skill defines how one claim is checked, how the whole research is graded, what each grade means for the next step, and the exact format of `verified-research.md`.

## Terms
- **Claim**: one statement in the research that points at code: a `file:line` reference, a quoted snippet, or a statement about what the code does at that location.
- **Defect ID**: `D1`, `D2`, `D3`… These are the report numbers in `bug-context.md` (report 1 = D1, and so on). Every claim belongs to one defect.
- **Discrepancy**: a claim that does not hold, numbered `DISC-1`, `DISC-2`… in the order found.

## How to check one claim
1. Open the referenced file and go to the referenced line.
2. **Location:** the quoted code must be on that line, or within ±2 lines of it. A difference of 1 or 2 lines is *drift*: record it as minor. More than 2 lines away, or in another file, is a *wrong location*.
3. **Snippet:** compare the quoted snippet with the source **verbatim**, ignoring only leading and trailing whitespace. Any other difference (a changed operator, name, number or argument) is a *wrong snippet*.
4. **Explanation:** read enough surrounding code (the whole function) to confirm that the explanation is true and that this code really produces the symptom in the bug report. If it does not, the claim is an *incorrect conclusion*.
5. Record the result: ✅ verified, ⚠️ minor (drift or cosmetic only), or ❌ discrepancy (wrong location, wrong snippet, incorrect conclusion, or a file or line that does not exist).

Also check **coverage**: every report in `bug-context.md` must have at least one claim that explains its root cause. A report without one is a *missing cause*.

## Quality levels
| Label | Name | Criteria |
|---|---|---|
| **A** | Verified | 100% of claims ✅. Every defect has a correct root cause. |
| **B** | Minor issues | At least 90% of claims ✅, the rest ⚠️ (drift ≤ 2 lines, typos in prose). No ❌. Every root-cause conclusion holds. |
| **C** | Significant issues | At least one ❌ on a wrong location or wrong snippet, **but** every defect still has a root cause that the verifier could confirm in the source. |
| **D** | Unreliable | A defect has no root cause (*missing cause*), a root cause is wrong or invented (*incorrect conclusion*), or more than half of the claims are ❌. |

When two levels seem to fit, choose the **lower** one.

## Quality gate (the same rule in this skill, the Bug Planner and the orchestrator)
| Label | Bug Planner | Orchestrator |
|---|---|---|
| **A** or **B** | Proceeds with planning. | Runs the planner. |
| **C** | Before planning, re-verifies **every** `DISC-n` against the source itself and records each one in `implementation-plan.md` under `## Re-verification of Discrepancies`: DISC id, what was checked, `file:line`, and the verdict *confirmed* or *corrected*. Only then does it plan. | Runs the planner, then fails the step unless that section exists and mentions every `DISC-n` that appears in `verified-research.md`. |
| **D** | Is not run. | Stops the pipeline after the Research Verifier (exit code 1). |

A missing or unparseable label counts as **D**.

## Required format of `verified-research.md`
The five sections below are required, with exactly these `##` headings and in this order. The label line must appear exactly once, in Verification Summary, in this exact form, because the orchestrator parses it:

```
Research Quality: <A|B|C|D> – <Verified|Minor issues|Significant issues|Unreliable>
```

Template:

```markdown
# Verified Research: Bug <id>

## Verification Summary
- Overall: PASS | FAIL   (PASS = label A or B; FAIL = C or D)
- Research Quality: B – Minor issues
- Claims checked: <n>; verified: <n>; minor: <n>; discrepancies: <n>
- Defects covered: D1 ✅, D2 ✅, D3 ✅

## Verified Claims
| # | Defect | Claim (short) | Reference | Result | Note |
|---|---|---|---|---|---|
| 1 | D1 | … | `src/x.js:12` | ✅ | |

## Discrepancies Found
### DISC-1 (D2): <short title>
- Research said: `src/x.js:30`, snippet `…`
- Source shows: `src/x.js:33`, snippet `…`
- Type: drift | wrong location | wrong snippet | incorrect conclusion | missing cause
- Impact on planning: …

(Write "None." if there are none.)

## Research Quality Assessment
- Level: B – Minor issues
- Reasoning: … (tie it to the criteria table: percentages, ❌ types, coverage)
- Guidance for the Bug Planner: … (what to rely on, what to re-check)

## References
- `context/bugs/<id>/bug-context.md`
- `context/bugs/<id>/research/codebase-research.md`
- every source file opened, with the line ranges read
```

## Rules
- Check **every** claim. Do not sample.
- Quote the source as it is now. Never "fix" the research's snippet to make it match.
- Do not propose code changes; that is the Bug Planner's job.
