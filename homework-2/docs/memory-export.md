# homework-2 memory export

A sanitized copy of the claude-mem entries saved for project `homework-2`. Only these 29 entries are included. Entries from other projects are left out, and so are absolute paths and usernames.

- **Scope:** project `homework-2`, entries #1–#28 and #30, saved 2026-11-29 and 2026-11-30.
- **Not included:** entry #29 ("ARCHITECTURE.md not yet created"). It was saved without the project field, so it is filed under the repository folder name, not `homework-2`. Its content is a status note that is out of date, and it is not part of the homework-2 record. See [memory-setup.md](memory-setup.md#saving-memory-explicitly).
- **Superseded entries** are kept. The table below lists which entry replaced each one. Read them as history, and use the newest entry on a topic.
- Titles and text are reproduced as stored. Times are UTC, as recorded.

| # | Title | Replaced by |
|---|---|---|
| 3 | homework-2 classification rules (override note only) | #14 |
| 5 | homework-2 how to run | #12 |
| 11 | homework-2 fixtures need -text in .gitattributes (status only) | #17 |
| 12 | homework-2 how to run and progress (progress part only) | #13 |
| 13 | homework-2 progress: P0-P4 done, next P5 | #19 |
| 16 | homework-2 P4 classifier findings and limits | #18 |
| 19 | homework-2 progress: P0-P5 done, next P6 | #20 |

---

## #1 — homework-2 stack

*discovery · 2026-11-29 18:04 UTC*

Stack for homework-2: Node.js 22+ with Express 5 (ES modules) backend; plain HTML/CSS/JS front-end (no build step) served by the same Express app; tests with node:test + supertest; in-memory storage (no DB).

## #2 — homework-2 ticket model constraints

*discovery · 2026-11-29 18:04 UTC*

Ticket model constraints (homework-2): subject 1-200 chars, description 10-2000 chars (trimmed), customer_email must be a valid email format. Enums: category = account_access|technical_issue|billing_question|feature_request|bug_report|other; priority = urgent|high|medium|low; status = new|in_progress|waiting_customer|resolved|closed; metadata.source = web_form|email|api|chat|phone; metadata.device_type = desktop|mobile|tablet.

## #3 — homework-2 classification rules

*discovery · 2026-11-29 18:04 UTC*

Classification rules (homework-2): priority keywords from TASKS.md: urgent = "can't access", "critical", "production down", "security"; high = "important", "blocking", "asap"; low = "minor", "cosmetic", "suggestion"; otherwise medium (default). bug_report requires reproduction steps (steps to reproduce / expected+actual / numbered steps), otherwise bug/error/crash words go to technical_issue. A manual override (explicit category/priority) is respected by auto-classify (applied:false) unless ?force=true.

## #4 — homework-2 API endpoint map

*discovery · 2026-11-29 18:04 UTC*

API endpoint map (homework-2): CRUD on /tickets (POST /tickets, GET /tickets with filters, GET/PUT/DELETE /tickets/:id); POST /tickets/import accepts CSV/JSON/XML and returns 201 (all valid) / 207 (partial) / 422 (none valid) / 400 (malformed file); POST /tickets/:id/auto-classify. Routes /tickets/import and /tickets/:id/auto-classify are declared before /tickets/:id so they are not captured by it.

## #5 — homework-2 how to run

*discovery · 2026-11-29 18:04 UTC*

How to run homework-2 (from the homework-2/ folder): npm install, npm start (app + UI), npm test, npm run test:coverage. The claude-mem worker must be started manually, because its hooks are blocked by Claude Code's default plugin security policy.

## #6 — homework-2 plan review decisions

*discovery · 2026-11-29 18:04 UTC*

Decisions from the homework-2 plan review: the front-end renders ticket data only via textContent / DOM APIs, never innerHTML with data (XSS protection); memory entries are saved explicitly with save_memory (no automatic capture); only homework-2 entries may appear in memory docs, exports and screenshots (no other projects, no absolute paths).

## #7 — homework-2 XML import XXE defence

*discovery · 2026-11-29 18:32 UTC*

XML import (homework-2): fast-xml-parser's own XMLValidator ACCEPTS a DOCTYPE (even one with an internal ENTITY), so the up-front case-insensitive /<!DOCTYPE|<!ENTITY/i rejection (400 XML_DTD_FORBIDDEN) is the real XXE / entity-bomb defence. The parser uses processEntities:true + htmlEntities:true. The plan's original processEntities:false would import &lt;b&gt; as the literal text "&lt;b&gt;" (data corruption). Decoding is safe only because DTDs are rejected first: just built-in and numeric entities remain.

## #8 — homework-2 CSV import line numbers and header

*discovery · 2026-11-29 18:32 UTC*

CSV import (homework-2): csv-parse miscounts line numbers (info.lines / err.lines) with CRLF input, so the text is normalised to LF before parsing. An error's "line" is the line where the record STARTS: info.lines (end line) minus the newlines inside that record's quoted cells. The CSV header is validated once: unknown, missing-required or duplicated columns give a single 400 MALFORMED_FILE naming them, instead of every row failing.

## #9 — homework-2 Node coverage counts only loaded files

*discovery · 2026-11-29 18:32 UTC*

Node's built-in test coverage (--experimental-test-coverage, homework-2) reports only files that tests actually load. A src/ file that no test imports is silently missing from the report, which inflates the 85% figure. Every src/ file except the excluded src/server.js must be imported by at least one test, directly or via createApp.

## #10 — homework-2 run mutation checks before trusting coverage

*discovery · 2026-11-29 18:32 UTC*

Mutation checks (deliberately breaking one line of src/, running npm test, restoring) found weak tests in P1-P3 that coverage did not reveal. P3 examples: a "lower-case doctype" test also contained <!ENTITY; no CRLF + multi-line CSV case; an invalid record that was single-line so start line == end line. Run mutation checks before trusting coverage, and confirm each mutation was actually applied (a sed no-op once looked like a surviving mutant).

## #11 — homework-2 fixtures need -text in .gitattributes

*discovery · 2026-11-29 18:32 UTC*

homework-2 fixtures need "tests/fixtures/* -text" in .gitattributes. Otherwise core.autocrlf converts the generator's RFC 4180 CRLF CSV (sample_tickets.csv) to LF in the repo. Tests still pass because the parser normalises newlines, but the committed bytes differ from what npm run samples writes. As of the P3 commit this .gitattributes rule is NOT yet added.

## #12 — homework-2 how to run and progress (supersedes earlier "how to run")

*discovery · 2026-11-29 18:32 UTC*

How to run homework-2 (from the homework-2/ folder): npm install, npm start (API + UI on port 3000), npm test, npm run test:coverage, npm run samples (regenerates tests/fixtures deterministically). The claude-mem worker must be started manually (hooks blocked by the default plugin security policy). Progress: phases P0-P3 are done (scaffold, schema/validation, CRUD with filtering, CSV/JSON/XML import), and the next phase is P4 (classification). This entry supersedes the earlier "homework-2 how to run" entry (#5).

## #13 — homework-2 progress: P0-P4 done, next P5 (supersedes #12 progress)

*discovery · 2026-11-29 18:51 UTC*

homework-2 progress: phases P0-P4 are done (scaffold, schema/validation, CRUD with filtering, CSV/JSON/XML import, rule-based auto-classification; P4 commit "feat: add rule-based auto-classification (P4)"). The next phase is P5 (front-end: plain HTML/CSS/JS SPA in public/, list + filters, create/edit form, detail view, import panel, classify button, responsive, XSS-safe rendering via textContent). This supersedes the progress part of entry #12 ("next phase is P4"); the run commands in #12 remain valid.

## #14 — homework-2 manual override is per field (supersedes #3 override note)

*discovery · 2026-11-29 18:51 UTC*

Manual override in homework-2 is PER FIELD (refined in P4, PLAN A5): an explicit category or priority (on create, via PUT, or a value in an imported file) is added to classification.overridden_fields. POST /tickets/:id/auto-classify skips overridden fields and reports applied_fields and skipped_fields; applied=true only when nothing was skipped. A manual priority does not freeze the automatic category. ?force=true applies everything and clears the override. This supersedes the whole-ticket "applied:false" wording in entry #3.

## #15 — homework-2 classifier confidence formula

*discovery · 2026-11-29 18:51 UTC*

homework-2 classifier confidence (src/services/classifier.js): keyword scoring per category (multi-word phrase = 2, single word = 1). share = top / sum of all category scores; strength = min(1, top/4); confidence = round(0.6*share + 0.4*strength, 2). No keyword match -> category "other" with confidence 0.2. Worked example (tests/test_categorization.js): "refund" (1) + "charged twice" (2) = 3 billing points, no other category scores -> share = 3/3 = 1, strength = min(1, 3/4) = 0.75 -> 0.6*1 + 0.4*0.75 = 0.9. Other checks: "Need a refund." -> share 1, strength 0.25 -> 0.7; a 1-vs-1 tie -> share 0.5, strength 0.25 -> 0.4.

## #16 — homework-2 P4 classifier findings and limits

*discovery · 2026-11-29 18:51 UTC*

homework-2 P4 classifier findings: (1) the bare "account" keyword matched "accounting" (word-boundary matching does not help, since the stem is the issue) and was removed from account_access; use specific phrases instead. (2) The accuracy check against the sample fixtures is partly circular: the samples come from our own seeded generator, which writes text containing the same keywords the classifier looks for, so a high hit rate does not prove real-world accuracy. (3) Negation is not handled ("not urgent" still counts as urgent); this is a documented trade-off.

## #17 — homework-2 .gitattributes for fixtures is added (supersedes #11 status)

*discovery · 2026-11-29 18:51 UTC*

homework-2/.gitattributes now contains "tests/fixtures/* -text" (added in the P4 commit), so core.autocrlf no longer rewrites the RFC 4180 CRLF line endings in sample_tickets.csv and the committed fixtures match what npm run samples writes byte for byte. This resolves the "NOT yet added" status in entry #11; the lesson in #11 still holds.

## #18 — homework-2 P4 classifier findings and limits (corrected, supersedes #16)

*discovery · 2026-11-29 18:51 UTC*

homework-2 P4 classifier findings (supersedes #16, whose word-boundary remark was wrong): (1) The bare "account" keyword was removed from account_access. It misfired on "accounting" (a generated sample says "our accounting team needs it") and on billing text such as "charged on my account". Use specific phrases instead ("account locked", "locked out"). Keywords are matched case-insensitively with word boundaries (?<![\w-])...(?![\w-]), and a shorter keyword inside a longer matched one is dropped ("charge" inside "charged twice"). (2) The accuracy check is partly circular: the sample fixtures come from our own seeded generator, whose texts were written with the classifier's keywords in mind, so a high hit rate on them does not prove real-world accuracy. (3) Negation is not handled: a negated keyword still counts. This is a documented trade-off.

## #19 — homework-2 progress: P0-P5 done, next P6 (supersedes #13)

*discovery · 2026-11-29 19:04 UTC*

homework-2 progress: phases P0-P5 are done. P5 (front-end) is committed as "feat: add front-end for ticket management (P5)": plain HTML/CSS/JS SPA in public/ (js/app.js, js/api.js, js/dom.js, js/format.js, js/toast.js, js/views/{list,detail,form,import}.js, styles.css), ticket data rendered only through text nodes / setAttribute (no HTML-string APIs). tests/test_ticket_api.js has a gate that fails on innerHTML/outerHTML/insertAdjacentHTML/document.write/eval/inline handlers in public/. Suite: 91 tests passing, coverage 99.26% lines / 97.76% branches / 96.90% functions. The next phase is P6 (tests to the required counts: the 8 files test_ticket_api 11, test_ticket_model 9, test_import_csv 6, test_import_json 5, test_import_xml 5, test_categorization 10, test_integration 5, test_performance 5, with fixtures and test_coverage.png). Supersedes entry #13 (which said next is P5).

## #20 — homework-2 progress: P0-P7 done, next P8 docs and memory evidence (supersedes #19)

*discovery · 2026-11-29 19:21 UTC*

homework-2 progress: phases P0-P7 are done. P6-P7 are committed as "test: complete test suite with integration and performance tests (P6-P7)": all 8 required test files exist, 109 tests (56 required), coverage 99.59% lines / 97.81% branches / 100% functions, every src/ file except server.js is in the report. New: tests/test_integration.js (8 tests, real HTTP server), tests/test_performance.js (6 benchmarks with explicit budgets), tests/live.js (real-server helper, not a test file). The next phase is P8: README.md, docs/API_REFERENCE.md, docs/ARCHITECTURE.md, docs/TESTING_GUIDE.md, docs/memory-setup.md, at least 3 Mermaid diagrams, screenshots (test_coverage.png, ui.png, memory entries, new-session recall), privacy check (only homework-2 entries, no absolute paths or usernames). Benchmark numbers for TESTING_GUIDE come from the printed results of tests/test_performance.js. Supersedes entry #19 (which said next is P6).

## #21 — homework-2 benchmarks: Node fetch adds ~4 ms per request, use keep-alive node:http

*discovery · 2026-11-29 19:21 UTC*

homework-2 lesson (P6-P7): on this Windows machine Node's fetch adds about 4 ms per request whatever the endpoint (GET /health included). A first benchmark of 1,000 sequential creates through fetch took 8.7 s and looked like an app problem; it was the client. The app itself needs 0.01 ms per ticket (createTicket + store.insert) and 0.35 ms per request over a keep-alive node:http connection. 1,000 creates take 232 ms that way. So benchmarks time requests through srv.fast() in tests/live.js (keep-alive node:http), not fetch. When a benchmark looks slow, measure the client against the server before touching a budget. Budgets are in one BUDGET constant in tests/test_performance.js, set at 10x-50x the measured values.

## #22 — homework-2 node --test does not set NODE_ENV

*discovery · 2026-11-29 19:21 UTC*

homework-2 lesson (P6-P7): `node --test` leaves NODE_ENV undefined (verified with a probe test file; it prints "undefined"). The real logger in src/utils/logger.js is only silent when NODE_ENV=test, so tests that run the app with its default logger print one JSON log line per request into the test output. Fix: tests/live.js does `process.env.NODE_ENV ??= 'test'` before starting the server. The older supertest-based tests never noticed because they inject their own recording logger.

## #23 — homework-2 guard test imports every src/ module so coverage cannot hide files

*discovery · 2026-11-29 19:21 UTC*

homework-2 lesson (P6-P7): Node's built-in coverage only reports files that a test loads, so a src/ file no test imports is silently missing and inflates the percentage. A guard test in tests/test_ticket_model.js ("coverage completeness") walks src/ recursively and dynamically imports every .js file except server.js, asserting each exports something. Proven both ways: a planted src/utils/orphan.js appeared in the coverage report (25% lines, 0% functions) with the guard, and was absent without it. Side note from the same session: running `git checkout -- <file>` to undo a temporary edit also discards uncommitted real work in that file; undo temporary edits from a backup copy instead.

## #24 — homework-2 review: Express 4xx errors must keep their status (were 500)

*discovery · 2026-11-29 19:35 UTC*

homework-2 code review finding: errors raised by Express/body-parser themselves are not AppErrors, so src/middleware/errorHandler.js turned them into 500 INTERNAL_ERROR (and logged a stack). Examples: a malformed %-escape in the URL (GET /tickets/%E0%A4%A, the router's decodeParam sets status 400) and a JSON body with an unsupported charset (body-parser type 'charset.unsupported', 415). Fix: map 'charset.unsupported' explicitly and treat any error with an integer 4xx `status` as a client error (code BAD_REQUEST / PAYLOAD_TOO_LARGE / UNSUPPORTED_MEDIA_TYPE, message unless expose === false). Related trap when adding a 415 for non-JSON bodies: req.is() (type-is) treats `Content-Length: 0` as a body, so a bodiless POST like /tickets/:id/auto-classify became 415; check `transfer-encoding` or content-length > 0 yourself.

## #25 — homework-2 review: import robustness (XML depth, UTF-8, per-record flags)

*discovery · 2026-11-29 19:35 UTC*

homework-2 code review findings on import: (1) fast-xml-parser's XMLValidator and XMLParser recurse once per nesting level: a 342 KB file of nested <a> overflowed the stack and returned 500. src/parsers/xml.js now rejects nesting deeper than 32 levels with a linear scan before parsing (comments, CDATA and PIs are stripped first) and maps a parser RangeError to 400. Deep JSON was fine (V8 JSON.parse handled 100,000 levels). (2) buffer.toString('utf8') silently turned an Excel "ANSI" (Windows-1252) CSV into "Jos�"; src/parsers/index.js uses new TextDecoder('utf-8', { fatal: true }) and returns 400 INVALID_ENCODING. (3) A JSON import record could carry "auto_classify": true and classify itself while XML/CSV rejected it; imports now call ticketService.create with acceptBodyFlag:false, so it is an unknown field in every format. (4) The import-path regex in src/app.js must be case-insensitive like Express routing, otherwise /TICKETS/IMPORT has its body eaten by the JSON parser.

## #26 — homework-2 review: field limits and the bug_report weak-signal rule

*discovery · 2026-11-29 19:35 UTC*

homework-2 code review decisions: (1) Field limits added to LIMITS in src/shared/ticketSchema.js (shared with the browser): customer_id 1-100, customer_name 1-200, assigned_to 1-100, metadata.browser 1-200, at most 20 tags, each tag 1-100 characters (50 was too small: the 52-character XSS payload is used as a tag in tests). Before, a 500,000-character name and 20,000 tags were accepted. (2) Classifier: "expected ... actual" and numbered steps are WEAK reproduction signals; alone they no longer turn another topic into bug_report ("I expected a bill of $10, the actual charge was $20" is billing_question). They count when a technical keyword is present or no other category matched. An explicit "steps to reproduce" / "to reproduce" / "repro" always counts: sample CSV #28 ("To reproduce, add three items priced 0.10... Expected 0.30, actual 0.31") must stay bug_report, and a first version of the rule that ignored this broke the 97/97 sample-agreement test.

## #27 — homework-2 review: CSP added; Playwright waitForFunction breaks under it

*discovery · 2026-11-29 19:35 UTC*

homework-2: every response now has a CSP (default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'), nosniff, X-Frame-Options DENY and Referrer-Policy (src/middleware/securityHeaders.js). The UI needed no change (no inline scripts or styles; the favicon is a data: URI). Gotcha: Playwright's page.waitForFunction evaluates its predicate with eval in the page, which the CSP blocks (EvalError). Poll with page.evaluate (DevTools protocol, not subject to page CSP) instead; do not use bypassCSP, or the run no longer tests the app under its real policy. npm run check:layout (CDP Runtime.evaluate) was unaffected. CORS: src/middleware/cors.js now implements the CORS_ORIGIN option that PLAN.md and CLAUDE.md described but the code never had (exact origin, preflight 204, off by default).

## #28 — homework-2 review process: prove regression tests fail on the old code

*discovery · 2026-11-29 19:35 UTC*

homework-2 review process that worked: after fixing, back up src/ (cp -r), `git stash push -- src`, run the suite with the NEW tests against the OLD src/, then `git stash pop` and `diff --strip-trailing-cr -r` against the backup (stash pop re-checks files out with CRLF on Windows, so a plain diff shows whole-file changes). In the code review, 11 of 16 new tests failed on the old src/ (one per fixed bug); the other 5 were positive or coverage tests. Also: re-read what an "uncovered lines" range actually contains before claiming a test gap. I reported upload.js 32-33 as the untested wrong-field branch, but that branch was already tested; 32-33 was multer's other-limits branch (now covered by a more-than-5-form-fields test).

## #30 — Pre-review checklist for future homeworks (lessons from homework-2 code review 56ce528)

*manual · 2026-11-30 09:10 UTC*

Recurring pitfalls the homework-2 code review (commit 56ce528) found. Check these BEFORE asking for a review in future homeworks (details in #24-#28):

1. Error status: errors raised by the framework (Express router/body-parser: bad %-escape, unsupported charset, payload too large) must keep their 4xx status; the error handler should not turn every non-AppError into 500.
2. Unbounded input: every string field and every array (tags) needs an upper limit, kept in a schema shared with the UI.
3. Parser robustness: deeply nested XML overflows a recursive parser (limit depth before parsing); decode uploads with strict UTF-8 (TextDecoder fatal:true) and return 400 instead of storing U+FFFD; name the delimiter when a CSV uses semicolons.
4. Format parity: the same record must behave the same in JSON, CSV and XML imports (for example an unknown "auto_classify" field).
5. Routing quirks: Express routing is case-insensitive, so any custom path regex must be too.
6. Documented equals implemented: every option in PLAN.md/CLAUDE.md/config (CORS_ORIGIN was missing) must exist in code and have a test.
7. Security headers from the start (CSP without inline scripts, nosniff, X-Frame-Options, Referrer-Policy). Under CSP, Playwright waitForFunction fails; poll with page.evaluate.
8. Security assertions (XSS) belong in the committed test suite, not in a scratch script.
9. Keyword classifiers: weak signals ("expected/actual", numbered lists) must not override a clear topic. Re-run the sample-agreement test after every rule change.
10. Process: prove each regression test fails on the old src/ (11 of 16 did). Read the actual uncovered lines before claiming a coverage gap.
