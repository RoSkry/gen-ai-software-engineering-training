# CLAUDE.md — Homework 2: Intelligent Customer Support System

Ticket management system: a REST API that imports tickets from CSV/JSON/XML, auto-classifies them (category + priority), and a web UI for agents.
The full spec is in `TASKS.md`. The approved plan (phases, acceptance criteria, model choice per phase) is in `docs/PLAN.md`. Follow it phase by phase.

## Stack and constraints
- Node.js 22+, Express 5, **ES modules** (`"type": "module"`). In-memory storage only (no DB).
- Front-end: plain HTML/CSS/JS, native ES modules, **no build step**, served by the same Express app (same origin, so no CORS needed; optional CORS only when `CORS_ORIGIN` is set).
- Tests: `node:test` + `supertest`. Dependencies kept minimal: `express@5`, `multer@2`, `csv-parse`, `fast-xml-parser`; dev: `supertest`. Use `crypto.randomUUID` for ids.

## Layout
```
src/server.js            bootstrap only (excluded from coverage)
src/app.js               createApp({ store, clock, logger }) factory
src/routes/tickets.js    import + /:id/auto-classify registered BEFORE /:id
src/services/            ticketService, importService, classifier (pure)
src/parsers/             csv, json, xml, index (format detection)
src/shared/ticketSchema.js  enums + validateTicket(); no Node imports; also served at /shared for the browser
src/store/memoryStore.js Map-based, synchronous, structuredClone on read/write
src/middleware/, src/utils/ (AppError, logger, clock)
public/                  UI (index.html, styles.css, js/)
tests/test_*.js          8 required files + fixtures/ + helpers.js
scripts/generate-samples.js, demo/, docs/
```

## Commands (run from homework-2/)
- `npm start` runs the app at http://localhost:3000. `npm run dev` runs it with `node --watch`.
- `npm test` runs `node --test "tests/test_*.js"`.
- `npm run test:coverage` uses built-in coverage on `src/**` (excluding `src/server.js`) with lines/branches/functions ≥ 85%.
- `npm run samples` regenerates the fixtures (seeded, deterministic).
- `npm run check:layout` fails on horizontal overflow at 320/360/375/390/414px (list, detail, form, import views) and on words broken across lines in the import error table. It also fails if the seeded `xss_ticket.json` turns into elements (any `<img>`, extra `<script>` or `on*` attribute) or its subject is not shown as literal text. It needs Edge or Chrome, has no npm dependencies and is not part of `npm test`. `-- --shots=dir` saves phone-width screenshots.
- Phone-width screenshots: use emulation (`check:layout --shots`, or a Playwright/CDP viewport), NOT `msedge --headless --window-size=390,844`. Headless Edge will not go below ~504px wide, so it lays the page out at 504px and crops the picture to 390px: it looks like overflow but is not. A layout check must also assert `window.innerWidth` equals the requested width.

## Ticket model
- Required: `customer_id` (1–100), `customer_email` (valid email, ≤254), `customer_name` (1–200), `subject` (1–200), `description` (10–2000). All lengths are trimmed lengths.
- `category`: account_access | technical_issue | billing_question | feature_request | bug_report | other (default `other`)
- `priority`: urgent | high | medium | low (default `medium`). `status`: new | in_progress | waiting_customer | resolved | closed (default `new`)
- `tags`: string[] (at most 20, each 1–100). `assigned_to`: 1–100 or null. `metadata`: { source: web_form|email|api|chat|phone, browser: 1–200, device_type: desktop|mobile|tablet }. Limits live in `LIMITS` in the shared schema, so the UI validates them too.
- Server-owned (client values ignored, including on import): `id`, `created_at`, `updated_at`, `resolved_at` (set on resolved/closed, cleared on reopen). Timestamps are ISO 8601 UTC.
- The validator collects **all** field errors.

## Endpoints
`POST /tickets` (`auto_classify` flag) · `POST /tickets/import` · `GET /tickets?category&priority&status&assigned_to&customer_id&tag&q` (AND) ·
`GET|PUT|DELETE /tickets/:id` · `POST /tickets/:id/auto-classify[?force=true]` · `GET /tickets/:id/classifications` · `GET /health`

## Key decisions (details in docs/PLAN.md §2)
- Import status: malformed/empty/unsupported/DOCTYPE → 400. All valid → 201. Partial → 207. None valid → 422. Oversize → 413. The summary body is `{ total, successful, failed, errors[{index,line?,field,message}], created_ids }`.
- `bug_report` needs reproduction signals (steps to reproduce, expected/actual, numbered steps). Otherwise bug/error/crash words map to `technical_issue`. The weak signals (expected/actual, numbered steps) alone do not override another topic: they need a technical keyword or no other match ("I expected a bill of $10, the actual charge was $20" is billing). An explicit "to reproduce" always counts.
- Confidence: `round(0.6·share + 0.4·min(1, top/4), 2)`. No keyword match → `other` with confidence 0.2. Priority tiers are checked urgent → high → low, else medium.
- Manual override is per field: an explicit category/priority (create, PUT, or a value in an imported file) is added to `classification.overridden_fields`. Auto-classify skips those fields (`applied:false`, `skipped_fields`) unless `?force=true`, which applies everything and clears the override.
- Classification: `src/services/classifier.js` is pure (keyword tables + confidence formula). `src/services/classification.js` records decisions in `ticket.classification` and `ticket.classification_history`. Every decision is also logged as `classification decision`. `auto_classify` works as a query flag on POST /tickets and /tickets/import, and as a boolean in the create body (the body wins).
- Keyword rule to remember: no bare `account` keyword (it matched "accounting"). "suggestion" is both a feature_request keyword and a LOW-priority keyword (TASKS.md).
- CSV: `tags` are semicolon-separated in one column. Metadata uses the flat columns `metadata_source`, `metadata_browser` and `metadata_device_type`.
- Upload: multipart field `file` (5 MB, 1 file), or a raw body with `text/csv`, `application/json` or `application/xml`. `?format=` overrides detection.
- PUT is a partial merge, and the merged ticket is re-validated. Unknown fields → 400.
- Error envelope: `{ "error": { "code", "message", "details": [{ "field", "message" }] } }`. Every 4xx keeps its status, including errors raised by Express itself (bad %-escape in the URL → 400, unsupported charset → 415); only real bugs are 500. A non-empty non-JSON body on a JSON endpoint is 415.
- Every response carries a CSP (`script-src 'self'`, no inline script or handlers), `nosniff` and `X-Frame-Options: DENY` (`src/middleware/securityHeaders.js`). CORS is off unless `CORS_ORIGIN` is set (`src/middleware/cors.js`, exact origin only).

## Conventions
- Build the app through `createApp(...)` with a fresh store per test. Inject `clock` for deterministic timestamps.
- Store mutations are synchronous. Never `await` between read and write (this gives atomicity under concurrent requests).
- Register `/tickets/import` and `/tickets/:id/auto-classify` before `/:id`. A dedicated test in `test_ticket_api.js` proves they aren't captured by `/:id`. A non-UUID `:id` → 404.
- XML: reject `<!DOCTYPE`/`<!ENTITY` (case-insensitive) BEFORE parsing; this is what makes `processEntities:true` + `htmlEntities:true` safe (built-in and numeric entities only). Also `isArray` for ticket/tag, `parseTagValue:false`. Nesting deeper than 32 levels is a 400 before parsing (the validator and parser recurse per level; a 342 KB file used to overflow the stack and return 500).
- Import: `src/app.js` skips the global 1 MB JSON parser for `/tickets/import` (the upload middleware reads up to 5 MB itself). CSV newlines are normalized to LF before parsing, because `csv-parse` miscounts lines with CRLF. Files must be UTF-8: other encodings are a 400 `INVALID_ENCODING` (they used to be stored as U+FFFD). A record in a file cannot carry its own `auto_classify` (unknown field).
- Fixtures are generated: edit `scripts/generate-samples.js`, then run `npm run samples` (deterministic). Don't hand-edit `tests/fixtures/`.
- **Front-end security:** render all ticket data only via `textContent`/DOM APIs (`createElement`, `setAttribute`). **Never use `innerHTML`/`insertAdjacentHTML` with ticket data**; static templates only. The fixture `xss_ticket.json` must render as literal text.
- Test files keep their exact required names. Counts are minimums: api 11, model 9, csv 6, json 5, xml 5, categorization 10, integration 5, performance 5.
- `tests/live.js` (not a test file: it does not match `test_*.js`) starts the app on a real HTTP port with the real clock and logger. `test_integration.js` and `test_performance.js` use it. It sets `NODE_ENV=test` itself because `node --test` leaves it undefined, and without it the logger prints a JSON line per request.
- Time requests in benchmarks through `srv.fast()` (keep-alive `node:http`), not `fetch`: fetch costs ~4 ms per request on Windows whatever the endpoint, so it measures the client. Budgets live in one `BUDGET` constant in `test_performance.js` (10x-50x headroom); never loosen one to make a run pass without finding out why it was slow.
- Coverage only reports files a test loads. `test_ticket_model.js` imports every `src/` module (except `server.js`) so a new file cannot silently drop out of the report.
- Never commit secrets, `.env`, machine-local absolute paths or personal data.

## Memory (claude-mem)
- claude-mem hooks are **blocked by Claude Code's default plugin security policy** on this machine, so there is **no automatic capture**.
- Start the claude-mem worker manually before a session that needs memory.
- Save durable facts **explicitly** with `save_memory` under project `homework-2`: decisions, pitfalls and fixes, run commands. Recall with search → timeline → get_observations.
- The plugin also indexes other projects. `docs/memory-setup.md`, exports and screenshots must show **only homework-2 entries**, with no other project names and no absolute paths or usernames.
