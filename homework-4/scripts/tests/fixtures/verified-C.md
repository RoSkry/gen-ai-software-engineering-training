# Verified Research: Bug 999

## Verification Summary
- Overall: FAIL
- Research Quality: C – Significant issues
- Claims checked: 6; verified: 4; minor: 0; discrepancies: 2

## Verified Claims
| # | Defect | Claim | Reference | Result |
|---|---|---|---|---|
| 1 | D1 | header skipped | `src/table.js:10` | ✅ |

## Discrepancies Found
### DISC-1 (D2): wrong line
- Research said `src/totals.js:20`; source shows `src/totals.js:27`.
- Type: wrong location

### DISC-2 (D3): snippet differs
- Type: wrong snippet

## Research Quality Assessment
- Level: C – Significant issues
- Reasoning: two wrong references, causes still confirmed. Note the template mentions DISC-n ids.

## References
- `src/totals.js:1-60`
