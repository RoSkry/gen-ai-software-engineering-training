# Implementation Plan: Bug 999

## Summary
Three changes for D1-D3.

## Research Input
- Research Quality: A

## Re-verification of Discrepancies
| DISC | What I checked | Reference | Verdict |
|---|---|---|---|
| DISC-1 | line of the total loop | `src/totals.js:27` | corrected |
| DISC-2 | snippet text | `src/download.js:8` | confirmed |

## Changes
### C1 (D1): include header row
- File: `src/table.js`

## Test Command
`npm test`

## Manual Verification
curl ...

## Rollback
git restore src

## References
- verified-research.md
