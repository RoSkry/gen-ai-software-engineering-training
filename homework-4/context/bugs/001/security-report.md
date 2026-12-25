# Security Report: Bug 001

## Summary
- Files reviewed: `src/receipts.js`, `src/catalog.js`, `src/server.js` (routing and input parsing), `package.json`
- Findings: CRITICAL 0, HIGH 0, MEDIUM 0, LOW 2, INFO 2
- Blocking findings: 0   (CRITICAL or HIGH with "In changed code: yes")

## Reported Symptom Verification
- Report: D3, "Receipt download returned a file that is not a receipt"
- Reproduction input: `curl -i "http://localhost:3000/receipts/..%2F..%2Fpackage.json"`
- Status: FIXED
- Evidence: `src/receipts.js:10`: `if (typeof id !== 'string' || !RECEIPT_ID_PATTERN.test(id)) return null;` with `src/receipts.js:7`: `const RECEIPT_ID_PATTERN = /^r-\d{1,12}\.txt$/;`, and the containment check at `src/receipts.js:12`: `if (path.dirname(file) !== path.resolve(RECEIPTS_DIR)) return null;`
- Reasoning:
  1. `src/server.js:33`: `new URL(req.url, 'http://localhost')` parses the request. WHATWG URL parsing leaves `%2F` encoded, so `pathname` is `/receipts/..%2F..%2Fpackage.json`.
  2. `src/server.js:54-55`: the path starts with `/receipts/`, so `id = '..%2F..%2Fpackage.json'`. This value is still percent-encoded.
  3. `src/server.js:56` calls `readReceipt(id)`. The fix removed `decodeURIComponent` (the old line was `path.join(RECEIPTS_DIR, decodeURIComponent(id))`), so the ID is never decoded. At `src/receipts.js:10` the anchored allowlist `^r-\d{1,12}\.txt$` does not match `..%2F..%2Fpackage.json`. The function returns `null` before any file-system access, and `src/server.js:57` sends `404 {"error":"receipt not found"}`.
  4. I checked these variants:
     - **Double-encoded or uppercase-encoded** (`%252F`, `%2E%2E%2F`): the ID is never decoded, so it contains `%` and fails the regex. Rejected.
     - **Unencoded `../../package.json`**: the URL parser normalises the dot segments to `/package.json`. That path does not start with `/receipts/`, so the server returns a generic 404 at `src/server.js:62`.
     - **Backslashes** (`..\..\package.json` or `%5C`): for `http:` URLs, WHATWG treats a raw `\` as `/`, so it is normalised as above. `%5C` stays encoded and fails the regex. Rejected.
     - **Absolute paths** (`/etc/passwd`, `C:\...`, `%2Fetc%2Fpasswd`, `C:%5C...`): none match `^r-`. Rejected.
     - **NUL byte or trailing junk** (`r-1001.txt%00`, `r-1001.txt%0A`): the regex is anchored and has no `m` flag. In JS, `$` matches only at the true end of the input, and the encoded characters remain literal. Rejected.
     - **Other files or extensions** (`r-1001.json`, `server.js`, `r-1001.txt.bak`): rejected by the allowlist.
     - **Malformed encoding** (`%E0%A4%A`): `decodeURIComponent` is no longer called, so no `URIError` and no 500 is possible. Rejected by the regex.
  5. Second layer: any ID that passes the regex can only be a single file name made of `[r-0-9.txt]` with no separators. `path.resolve` plus the `path.dirname(file) === path.resolve(RECEIPTS_DIR)` check at `src/receipts.js:11-12` keeps the resolved file directly inside `data/receipts/`.

## Findings

### SEC-1: Receipt path traversal closed by allowlist plus containment check (confirmed control)
- Severity: INFO
- Location: `src/receipts.js:10`
- In changed code: yes
- Evidence: `if (typeof id !== 'string' || !RECEIPT_ID_PATTERN.test(id)) return null;` (line 10), `const file = path.resolve(RECEIPTS_DIR, id);` (line 11), `if (path.dirname(file) !== path.resolve(RECEIPTS_DIR)) return null;` (line 12). The fix also removed the `decodeURIComponent` call. Errors other than ENOENT/EISDIR are rethrown and reach the generic `500 {"error":"internal error"}` at `src/server.js:72`, so no paths or file contents leak.
- Remediation: None required. Optionally add regression tests for the encoded, double-encoded, backslash and NUL variants listed above.

### SEC-2: Non-object entries in `items` cause an unhandled TypeError (500)
- Severity: LOW
- Location: `src/catalog.js:22`
- In changed code: no (the line `for (const { sku, qty } of items) {` is the same before and after the fix)
- Evidence: `POST /orders/quote` with `{"items":[null]}` passes the `Array.isArray` check at `src/server.js:48`. Destructuring `null` at `src/catalog.js:22` then throws a `TypeError`, which `src/server.js:72` turns into `500 {"error":"internal error"}` instead of a 400. Nothing leaks, but malformed input is reported as a server fault.
- Remediation: Validate each element before destructuring. For example, at the start of the loop: `if (item === null || typeof item !== 'object' || typeof item.sku !== 'string') throw new QuoteError('invalid item');`. Also consider capping `items.length` (for example, 50).

### SEC-3: Missing `X-Content-Type-Options: nosniff` on receipt responses
- Severity: LOW
- Location: `src/server.js:58`
- In changed code: no
- Evidence: `res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });`. This is a defence-in-depth gap. Receipt contents are server-controlled files, so the direct impact is minimal.
- Remediation: Add `'x-content-type-options': 'nosniff'` to the response headers in `sendJson` and on the receipt response.

### SEC-4: User-supplied values echoed in 400 error messages
- Severity: INFO
- Location: `src/catalog.js:24`
- In changed code: no (lines 24 and 33 are the same before and after the fix)
- Evidence: ``throw new QuoteError(`unknown sku: ${sku}`)`` and ``throw new QuoteError(`unknown coupon: ${couponCode}`)`` (line 33) reflect input in the response body. These responses are JSON (`application/json`), so this is not an XSS vector, but arbitrary input is reflected.
- Remediation: Optionally return fixed messages (`"unknown sku"`, `"unknown coupon"`) or truncate and sanitise the echoed value.

## Checklist Results
| # | Check | Result | Note |
|---|---|---|---|
| 1 | Injection (incl. file-system path) | ✅ | Receipt ID is checked against an anchored allowlist, is not decoded, and the resolved path is contained in `RECEIPTS_DIR` (`src/receipts.js:10-12`). No shell, eval, template or query sinks. Changes in `catalog.js` are arithmetic only. |
| 2 | Hard-coded secrets | ✅ | None in the changed files or `package.json`. Coupon codes are business data, not secrets. |
| 3 | Insecure comparison | ✅ | No secrets are compared. The coupon lookup uses `Object.hasOwn` (`src/catalog.js:33`), and the containment check uses strict equality on resolved paths. |
| 4 | Input validation | ⚠️ | Receipt ID and `qty` are validated. Item elements are not type-checked (SEC-2, pre-existing). |
| 5 | Error handling / information leakage | ✅ | The generic 500 message hides internals. Receipt read errors are mapped to 404/500 without paths. Input reflection in 400s is noted as INFO (SEC-4). |
| 6 | Resource limits | ✅ | Body is capped at 64 KB (`src/server.js:7,26`), `limit` ≤ 50 and `page` ≤ 1000 (`src/server.js:41-42`), `qty` ≤ 100, and the receipt ID is ≤ 12 digits. Integer-cent arithmetic cannot overflow within these bounds. |
| 7 | Dependencies | ✅ | `package.json` declares no runtime or dev dependencies; only Node built-ins are used. |
| 8 | XSS/CSRF | N/A | The API returns JSON and server-controlled text/plain with no HTML and no cookies or sessions. The missing `nosniff` header is noted as LOW (SEC-3). |
| 9 | Prototype pollution / object lookups | ✅ | `coupons` lookup is guarded by `Object.hasOwn(coupons, couponCode)` (`src/catalog.js:33`), so `__proto__` and `constructor` are rejected. Products are looked up with `Array.find` on strict equality. No user-controlled writes to objects. |

## References
- `context/bugs/001/bug-context.md`: Report 3 (D3), the reproduction request `GET /receipts/..%2F..%2Fpackage.json`
- `context/bugs/001/fix-summary.md`: C1 (`src/catalog.js:16`), C2 (`src/catalog.js:20-45`), C3 (`src/receipts.js:7`, `src/receipts.js:9-12`)
- `src/receipts.js:1-19`: `readReceipt` reviewed in full
- `src/catalog.js:14-18` (`listProducts`), `src/catalog.js:20-45` (`quoteOrder`)
- `src/server.js:14-19` (`toPositiveInt`), `src/server.js:21-30` (`readJson`), `src/server.js:32-63` (`route`), `src/server.js:65-75` (error handler)
- `package.json`: no dependencies
