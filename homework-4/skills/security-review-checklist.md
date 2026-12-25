---
name: security-review-checklist
description: Severity rubric, review checklist, finding format and the reported-symptom confirmation block for security-report.md. Used by the Security Verifier.
---

# Skill: Security review checklist

## Scope
Review the **changed code** listed in `fix-summary.md`, reading each changed function in full plus the code paths that feed it (routing, input parsing). Also confirm whether the **security symptom reported in `bug-context.md`** is fixed. Report only: never edit code.

## "In changed code"
A finding is **in changed code** only if its cited line was **added or modified** by the fix, as listed in the Before/After blocks of fix-summary.md. Lines that are unchanged but sit inside a changed function, and anything outside the fix, are **pre-existing**: report them with `In changed code: no`. They never block the pipeline, whatever their severity, but they must still be reported.

## Severity rubric
| Severity | Meaning | Examples |
|---|---|---|
| CRITICAL | Remotely exploitable without authentication; leads to code execution, or to reading or modifying arbitrary data or files | Command injection; reading any file on the server |
| HIGH | Exploitable with little effort; serious exposure of data, integrity or availability | Access to files or data outside the intended set; auth bypass |
| MEDIUM | Needs specific conditions, or limited impact | Missing validation that allows bad business data; verbose errors leaking internals |
| LOW | Defence-in-depth gap with little direct impact | Missing security headers on an internal API |
| INFO | Observation or good practice; no direct risk | A confirmed correct control; style |

## Checklist (mark each one: ✅ no issue, ⚠️ finding, N/A with reason)
1. **Injection**: user input reaching a shell, an `eval`, a template, a query, or a **file-system path** (look for decoding, `..` segments, absolute paths, and missing containment of the resolved path in its intended directory).
2. **Hard-coded secrets**: keys, tokens or passwords in code, config or tests.
3. **Insecure comparison**: secrets compared with `==`/`===` instead of `crypto.timingSafeEqual`; loose equality on security decisions.
4. **Input validation**: type, range, length and format checks on every external input (query, path parameters, JSON body); allowlists preferred over blocklists.
5. **Error handling and information leakage**: stack traces, internal paths or file contents returned to clients.
6. **Resource limits**: unbounded body size, page size, loops or recursion driven by input.
7. **Dependencies**: `package.json` dependencies with known vulnerabilities or unnecessary packages.
8. **XSS/CSRF**: only where HTML or cookies are involved; otherwise N/A with the reason.
9. **Prototype pollution and object lookups**: user-controlled keys used on plain objects.

## Finding format
```markdown
### SEC-<n>: <title>
- Severity: CRITICAL | HIGH | MEDIUM | LOW | INFO
- Location: `src/<file>.js:<line>`
- In changed code: yes | no   (yes = the cited line was added or modified by the fix; an unchanged line inside a changed function is "no")
- Evidence: <the code, quoted, and how it can be triggered>
- Remediation: <concrete change>
```

## Reported Symptom Verification (required block)
For the security-related report in `bug-context.md`, write:
```markdown
## Reported Symptom Verification
- Report: D<n>, "<title quoted from bug-context.md>"
- Reproduction input: `<the exact request from bug-context.md>`
- Status: FIXED | NOT FIXED
- Evidence: `src/<file>.js:<line>`: <the guard code, quoted>
- Reasoning: <step by step, what the code now does with the reproduction input and similar variants (encoded and unencoded forms, absolute paths, other directories), and why it is rejected or not>
```
`Status:` appears exactly once in this section, and the orchestrator parses it. Use FIXED only if the code rejects the reproduction input **and** its obvious variants.

## Required sections of `security-report.md`
```markdown
# Security Report: Bug <id>

## Summary
- Files reviewed: <list>
- Findings: CRITICAL <n>, HIGH <n>, MEDIUM <n>, LOW <n>, INFO <n>
- Blocking findings: <n>   (CRITICAL or HIGH with "In changed code: yes")

## Reported Symptom Verification
...

## Findings
<SEC-n blocks, or "None.">

## Checklist Results
| # | Check | Result | Note |
|---|---|---|---|

## References
<fix-summary.md, bug-context.md, files and lines reviewed>
```
