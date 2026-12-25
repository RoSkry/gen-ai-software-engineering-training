# Security Report: Bug 999

## Summary
- Findings: CRITICAL 0, HIGH 0, MEDIUM 1, LOW 0, INFO 1
- Blocking findings: 0

## Reported Symptom Verification
- Report: D3, "Download returns the wrong file"
- Reproduction input: `GET /download/x`
- **Status:** FIXED
- Evidence: `src/download.js:8`: `if (!isValidId(id)) return null;`
- Reasoning: the check rejects the input and its variants.

## Findings
### SEC-1: Unbounded page size
- Severity: MEDIUM
- Location: `src/table.js:4`
- In changed code: yes
- Evidence: ...
- Remediation: cap the value.

### SEC-2: Id check is correct
- Severity: INFO
- Location: `src/download.js:8`
- In changed code: yes

## Checklist Results
| # | Check | Result |
|---|---|---|
| 1 | Injection | ✅ |

## References
- fix-summary.md
