# Security Report: Bug 001

## Summary
- Files reviewed: `src/receipts.js`, `src/server.js`, `src/catalog.js`, `package.json`
- Findings: CRITICAL 0, HIGH 0, MEDIUM 0, LOW 2, INFO 2
- Blocking findings: 0   (CRITICAL or HIGH with "In changed code: yes")

## Reported Symptom Verification
- Report: D3, "Receipt download returned a file that is not a receipt"
- Reproduction input: `curl -i "http://localhost:3000/receipts/..%2F..%2Fpackage.json"`
- Status: FIXED
- Evidence: `src/server.js:56`: `if (!isValidReceiptId(id)) return sendJson(res, 400, { error: 'invalid receipt id' });`. The check relies on `src/receipts.js:6`: `const RECEIPT_ID_PATTERN = /^r-\d{1,10}\.txt$/;` and `src/receipts.js:9`: `return typeof id === 'string' && RECEIPT_ID_PATTERN.test(id);`. `src/receipts.js:13-15` repeats the allowlist check and adds a containment check: `if (!isValidReceiptId(id)) return null;`, then `const file = path.resolve(RECEIPTS_DIR, id);`, then `if (path.dirname(file) !== path.resolve(RECEIPTS_DIR)) return null;`.
- Reasoning:
  1. `src/server.js:33-34`: `new URL(req.url, 'http://localhost').pathname` keeps `%2F` percent-encoded. The pathname is `/receipts/..%2F..%2Fpackage.json`, so the route at `src/server.js:54` matches.
  2. `src/server.js:55`: `id` becomes the raw string `..%2F..%2Fpackage.json`. The fix removed the old `decodeURIComponent(id)`, and nothing decodes the ID any more.
  3. `src/server.js:56`: the regex is anchored at both ends and needs the literal prefix `r-`, 1–10 ASCII digits (`\d` without the `u` flag), and the suffix `.txt`. The input starts with `..`, so the check fails and the server returns `400 {"error":"invalid receipt id"}`. No file-system call happens.
  4. Variants traced:
     - **Double-encoded** (`..%252F..%252Fpackage.json`): the ID is never decoded, so it contains `%` and fails the regex. Result: 400.
     - **Encoded dots** (`%2e%2e%2f%2e%2e%2fpackage.json`): `%2f` stays encoded and the ID fails the regex. Result: 400. In the form `/receipts/%2e%2e/package.json`, the WHATWG URL parser treats `%2e%2e` as a dot segment and normalizes the path to `/package.json`. That path does not match `/receipts/`, so the server returns the generic 404 and reads no file.
     - **Unencoded** (`/receipts/../../package.json`): the URL parser removes the dot segments before routing. The result is the generic 404 at `src/server.js:63`.
     - **Backslashes** (`..%5C..%5Cpackage.json`, or a raw `\`, which the URL parser turns into `/` for http): `%5C` stays literal and fails the regex. A raw backslash gets normalized away like the unencoded form. Result: 400 or 404.
     - **Absolute paths** (`C:%5CWindows%5Cwin.ini`, `%2Fetc%2Fpasswd`, `/receipts//etc/passwd`): no `r-` prefix, so the regex rejects them. Result: 400.
     - **Other files and extensions** (`r-1001.json`, `r-1001.txt.bak`, `package.json`): rejected by the anchored `\.txt$`.
     - **Windows quirks**: an alternate data stream (`r-1001.txt:x`), a trailing dot or space (`r-1001.txt.`, `r-1001.txt%20`), a device name (`CON`) or an 8.3 short name (`R-1001~1.TXT`) cannot match the regex. In JavaScript, `$` without the `m` flag does not match before a trailing newline, so `r-1.txt%0A` (which stays encoded anyway) is rejected too.
     - **Invalid encoding** (`%E0`): it is no longer decoded, so no `URIError` and no 500. It fails the regex and returns 400.
  5. Defence in depth: the only IDs that pass have the form `r-<digits>.txt`. For these, `path.resolve(RECEIPTS_DIR, id)` always lands directly inside `data/receipts/`, and the `path.dirname` check at `src/receipts.js:15` would catch any future loosening of the regex.

## Findings

### SEC-1: Receipt path traversal closed by an allowlist and a containment check (confirmed control)
- Severity: INFO
- Location: `src/server.js:56`, `src/receipts.js:6-15`
- In changed code: yes
- Evidence: The anchored allowlist `/^r-\d{1,10}\.txt$/` runs on the raw, undecoded ID, both in the route (`src/server.js:56`) and in `readReceipt` (`src/receipts.js:13`). After that, `path.dirname(path.resolve(RECEIPTS_DIR, id)) !== path.resolve(RECEIPTS_DIR)` checks containment (`src/receipts.js:15`). The fix also removed `decodeURIComponent(id)`, which was what enabled the reported traversal and could cause a `URIError` 500.
- Remediation: None needed. Optionally, add regression tests for the traversal variants listed in fix-summary.md (`..%2F`, `..%5C`, `%2e%2e%2f`, `%E0`), so that a later change to the regex cannot reintroduce the issue silently.

### SEC-2: Non-object entries in `items` cause an unhandled TypeError (500)
- Severity: LOW
- Location: `src/catalog.js:30`
- In changed code: yes (the line is inside the changed function `quoteOrder`, but its text is unchanged from before the fix)
- Evidence: `for (const { sku, qty } of items) {`. A body such as `{"items":[null]}` or `{"items":[1]}`: destructuring `null` throws a `TypeError`. That is neither a `SyntaxError` nor a `QuoteError`, so `src/server.js:73` returns `500 {"error":"internal error"}`. No internals leak (the message is generic), but a client input error is reported as a server error.
- Remediation: At the start of the loop in `quoteOrder`, or in the route at `src/server.js:48`, reject entries that are not plain objects with a string `sku`, for example `if (typeof item !== 'object' || item === null || typeof item.sku !== 'string') throw new QuoteError('invalid item');`. This returns 400.

### SEC-3: User-supplied values reflected in error messages
- Severity: INFO
- Location: `src/catalog.js:32`, `src/catalog.js:34`, `src/catalog.js:41`
- In changed code: yes (the lines are unchanged text inside the changed function)
- Evidence: `` throw new QuoteError(`unknown sku: ${sku}`) `` and `` `unknown coupon: ${couponCode}` `` echo client input back in the JSON body. The response is `application/json` and the body is limited to 64 KiB (`src/server.js:7`), so there is no XSS or large-amplification risk.
- Remediation: Optional. Use fixed messages (`'unknown sku'`, `'unknown coupon'`), or truncate the echoed value.

### SEC-4: Missing `X-Content-Type-Options: nosniff` on responses
- Severity: LOW
- Location: `src/server.js:10`, `src/server.js:59`
- In changed code: no
- Evidence: `res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });`. The receipt text is served without `nosniff`, and so are the JSON responses. Receipts are server-controlled files, so the direct impact is minimal.
- Remediation: Add `'x-content-type-options': 'nosniff'` to the headers in `sendJson` and in the receipt response.

## Checklist Results
| # | Check | Result | Note |
|---|---|---|---|
| 1 | Injection (incl. file-system paths) | ✅ | The receipt ID is checked against an anchored allowlist without decoding (`src/server.js:56`, `src/receipts.js:6-13`), and the path is contained (`src/receipts.js:15`). All traversal variants are rejected (see Verification). No shell, eval, template or query use. |
| 2 | Hard-coded secrets | ✅ | None in the changed files or in `package.json`. The coupon codes in `src/catalog.js:10` are business data, not secrets. |
| 3 | Insecure comparison | ✅ | No secret comparisons. The coupon lookup uses `Object.hasOwn` with strict semantics. |
| 4 | Input validation | ⚠️ | The receipt ID uses an allowlist. `page` and `limit` are integers clamped to 1–1000 and 1–50 (`src/server.js:41-42`). `qty` must be an integer from 1 to 100. Item entries are not type-checked (SEC-2). |
| 5 | Error handling and information leakage | ✅ | Unexpected errors return a generic `internal error` (`src/server.js:73`). `readReceipt` maps ENOENT and EISDIR to 404 and returns no paths. Reflected input is noted in SEC-3 (INFO). |
| 6 | Resource limits | ✅ | Body capped at 64 KiB (`src/server.js:7,26`), page size capped at 50, receipt ID length bounded by the regex (≤ 16 characters). Item count is bounded by the body size. |
| 7 | Dependencies | ✅ | `package.json` has no runtime or dev dependencies, only Node built-ins. |
| 8 | XSS/CSRF | N/A | JSON API and plain-text receipts. No HTML rendering, cookies or session auth. A defence-in-depth header is noted in SEC-4. |
| 9 | Prototype pollution and object lookups | ✅ | The coupon lookup is guarded by `Object.hasOwn(coupons, couponCode)` (`src/catalog.js:41`), so `__proto__` and `constructor` are rejected. Products are looked up with `Array.find` on strict `===`. No user-controlled keys are written to objects. |

## References
- `context/bugs/001/bug-context.md` (Report 3, the security symptom; Reports 1 and 2 are functional)
- `context/bugs/001/fix-summary.md` (C1–C5)
- `src/receipts.js:1-22`: `RECEIPT_ID_PATTERN`, `isValidReceiptId`, `readReceipt`
- `src/server.js:1-86`: routing (`route` lines 32-64), `readJson` lines 21-30, error handler lines 66-76
- `src/catalog.js:1-53`: `listProducts` lines 14-18, `toCents`/`fromCents` lines 20-26, `quoteOrder` lines 28-53
- `package.json`
