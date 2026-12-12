# Homework 2 — Intelligent Customer Support System: Implementation Plan

> Role: Tech Lead / Solution Architect. Stack: Node.js 22+, Express 5 (ESM), plain HTML/CSS/JS front-end served by the same Express app, `node:test` + `supertest`, in-memory storage.
> Status: **approved** (2026-11-29). Project context for AI sessions lives in `../CLAUDE.md`.

## Context
`homework-2/` is empty right now: only `TASKS.md`, a placeholder README copied from Homework 1, `.gitkeep` files in `src/`, `demo/` and `docs/screenshots/`, and three memory-plugin screenshots that aren't committed yet. Homework 1 has no code either, so there are no conventions to reuse. The repo-root `.gitignore` already ignores `node_modules/`, `.env*` and logs. Node v24 is installed locally, which meets the "22+" floor.

---

## 1. What must be delivered

| # | Task | Deliverable |
|---|------|-------------|
| 1 | Multi-format import API | `POST /tickets`, `POST /tickets/import` (CSV/JSON/XML), `GET /tickets` (filters), `GET/PUT/DELETE /tickets/:id`. Validation of email, lengths and enums. An import summary with total, successful, failed and per-record errors. Correct status codes. |
| 2 | Auto-classification | `POST /tickets/:id/auto-classify` returns category, priority, confidence (0–1), reasoning and keywords_found. Optional auto-run on create. The confidence is stored, manual override is supported, and every decision is logged. |
| 3 | Test suite | `tests/` holds test_ticket_api (11), test_ticket_model (9), test_import_csv (6), test_import_json (5), test_import_xml (5), test_categorization (10), test_integration (5), test_performance (5) = **56 tests minimum**, plus `tests/fixtures/`. Coverage **>85%**. |
| 4 | Documentation | 5 docs: README.md, API_REFERENCE.md, ARCHITECTURE.md, TESTING_GUIDE.md and a 5th (see §2). ≥3 Mermaid diagrams (architecture, sequence, test pyramid). A different model per doc type. |
| 5 | Front-end | List with category/priority/status filters, create/edit forms with client-side validation, a detail view showing classification and metadata, bulk file import, auto-classify trigger with result display, success/error feedback. Responsive. No hardcoded data. |
| 6 | Integration & performance | Full lifecycle, import + auto-classify verification, 20+ concurrent requests, combined category+priority filter. |
| 7 | Memory plugin | claude-mem is installed and active. ≥5 durable entries. Recall shown in a new session. `docs/memory-setup.md` and a **Memory plugin** section in README. Commits. |

**Artifacts checklist**
- Source code in `homework-2/` (package.json, `src/`, `public/`, `tests/`)
- `tests/fixtures/sample_tickets.csv` (**50**), `sample_tickets.json` (**20**), `sample_tickets.xml` (**30**), plus invalid/malformed files
- `docs/screenshots/test_coverage.png` (coverage >85%) and `docs/screenshots/ui.png` (ticket list with real imported data)
- Memory screenshots in `docs/screenshots/`: plugin active (exists), ≥5 memory entries, recall in a new session
- `docs/memory-setup.md`, `docs/PLAN.md`, `CLAUDE.md`

---

## 2. Ambiguities and decisions

| # | Ambiguity | Decision |
|---|-----------|----------|
| A1 | "5 documentation files" but only 4 are listed | The 5th is **`docs/memory-setup.md`** (audience: teammates reproducing the AI workflow). Task 7 needs it anyway, because claude-mem stores its data in `~/.claude-mem` outside the repo. On this machine, **claude-mem hooks are blocked by Claude Code's default plugin security policy**, so there's no automatic capture. Entries are saved **explicitly with `save_memory`** (project `homework-2`), and the worker is **started manually**. The doc records this, the manual-start steps and the explicit-save workflow. The plugin indexes transcripts from all the user's projects, so **the doc, any export and every screenshot must contain only homework-2 entries**: filter by project, crop, no other project names, no absolute paths or usernames. README, API_REFERENCE, ARCHITECTURE and TESTING_GUIDE live in `homework-2/` (README) and `homework-2/docs/` (the rest). PLAN.md and CLAUDE.md are working files and don't count toward the 5. |
| A2 | Status code for a partial-success import | File unreadable, empty, unsupported or syntactically malformed → **400** with a parse error and line number where available. All records valid → **201**. Some valid → **207 Multi-Status**. None valid → **422**. Every 2xx/207/422 response returns the same summary body: `{ total, successful, failed, errors:[{ index, line?, field, message }], created_ids }`. Valid records are stored even when others fail (no all-or-nothing). |
| A3 | `bug_report` vs `technical_issue` | `bug_report` requires **reproduction signals**: "steps to reproduce", "to reproduce", "repro", "expected"+"actual", or a numbered step list (`1.` … `2.`). Without them, bug/error/crash/exception/not working words → `technical_issue`. If both match, `bug_report` wins. *Refined in the code review:* "expected/actual" and numbered steps alone do not override another topic (they need a technical keyword or no other match); an explicit "to reproduce" always counts. |
| A4 | Confidence formula | Deterministic keyword scoring. Each category has weighted keywords (phrase = 2, single word = 1). `share = top / sum(all scores)`, `strength = min(1, top / 4)`, **`confidence = round(0.6·share + 0.4·strength, 2)`**. No match → `other` with confidence **0.2**. Priority comes from the rule list (first tier hit, checking urgent → high → low, else medium) and is reported with its matched keywords. A single `confidence` field reflects the category decision. |
| A5 | "Manual override" and later auto-classification | Setting `category` or `priority` explicitly (on create, or via PUT) marks `classification.manual_override = true` and `source = "manual"`. Auto-classify **never overwrites overridden fields**. `POST /:id/auto-classify` still computes and returns the result with `applied: false`. `?force=true` applies it and clears the override. On create with `auto_classify=true`, explicitly supplied category/priority win. *Refined in P4:* the override is **per field** (`classification.overridden_fields`), so a manual priority does not freeze the automatic category. The response reports `applied_fields` and `skipped_fields`, and `applied` is true only when nothing was skipped. |
| A6 | What ">85% coverage" covers | Backend `src/**` only: lines, branches and functions, each ≥85%, enforced by Node's built-in thresholds. Excluded: `public/` (browser JS, verified manually) and `src/server.js` (the 3-line bootstrap). Stated in TESTING_GUIDE. |
| A7 | CSV representation of tags and metadata | `tags` is one column, **semicolon-separated** (`login;2fa`). Metadata is flattened into `metadata_source`, `metadata_browser` and `metadata_device_type` columns. Empty cell → field omitted, then default or null. Header row required; column order is free. |
| A8 | File upload format | **`multipart/form-data`, field `file`**, as the UI's FormData uses. Format is detected by extension, then MIME type; `?format=csv\|json\|xml` overrides both. Also accepted is a **raw body** with `Content-Type: text/csv`, `application/json` or `application/xml` for convenient cURL. JSON accepts `[...]` or `{ "tickets": [...] }`. XML uses `<tickets><ticket>…<tags><tag>x</tag></tags><metadata><source/>…</metadata></ticket></tickets>`. |
| A9 | Required vs optional fields | Required: customer_id, customer_email, customer_name, subject, description. Defaults: category `other`, priority `medium`, status `new`, tags `[]`, metadata.source `api` (`web_form` from UI). Server-owned: `id` (crypto.randomUUID), `created_at`, `updated_at`, `resolved_at`. Client-supplied values for these are ignored, including in imports. *Added in the code review:* every free-text field is bounded: customer_id 1–100, customer_name 1–200, assigned_to 1–100, metadata.browser 1–200, at most 20 tags of 1–100 characters. |
| A10 | PUT semantics | Partial update (merge), then the **merged** ticket is re-validated. Unknown fields → 400. `resolved_at` is set when status becomes `resolved`/`closed` and cleared when the ticket is reopened. |
| A11 | Filtering | `GET /tickets?category=&priority=&status=&assigned_to=&customer_id=&tag=&q=` with AND semantics. `q` searches subject and description. An invalid enum value → 400. Results sorted by `created_at` desc. No pagination is required; an optional `limit`/`offset` is included anyway. |
| A12 | "Log all decisions" | Each classification is appended to `ticket.classification_history`. A structured JSON line is also written via `logger` (silenced when `NODE_ENV=test`). Read access: `GET /tickets/:id/classifications`. |
| A13 | Test counts: exact or minimum? | Treated as **minimums**. The 8 required files keep their names. If extra coverage tests are needed, they go into those files (e.g. model, api). |

---

## 3. Architecture

**Layers** (one-directional dependencies): `routes` → `services` → `store`, and `services` → `models` (validation), `parsers`, `classifier`. Express 5 forwards rejected promises to the error handler, so no async wrappers are needed.

```
homework-2/
├── package.json            # "type":"module", engines node>=22, scripts below
├── CLAUDE.md
├── README.md               # developers + Memory plugin section + UI run instructions
├── src/
│   ├── server.js           # bootstrap: createApp().listen(PORT)
│   ├── app.js              # createApp({ store, clock, logger }) factory → testable, isolated per test
│   ├── config.js           # PORT, upload limit, CORS_ORIGIN
│   ├── routes/tickets.js   # import + /:id/auto-classify registered BEFORE /:id
│   ├── services/ticketService.js    # CRUD, filters, override logic, resolved_at
│   ├── services/importService.js    # detect format → parse → validate each → store → summary
│   ├── services/classifier.js       # pure: classify(text) → {category, priority, confidence, reasoning, keywords_found}
│   ├── parsers/{csv,json,xml,index}.js  # return { records:[{data, line?}] } or throw ParseError
│   ├── shared/ticketSchema.js  # pure ESM enums + validateTicket(); also served to browser at /shared
│   ├── store/memoryStore.js     # Map<id, ticket>, sync methods, structuredClone on read/write
│   ├── middleware/{upload,errorHandler,notFound,cors,securityHeaders}.js
│   └── utils/{errors,logger,clock}.js   # AppError(status, code, details), injectable clock
├── public/                 # index.html, styles.css, js/{api.js, app.js, views/*.js} native ES modules
├── tests/                  # test_*.js (8 files) + fixtures/ + helpers.js
├── scripts/generate-samples.js   # seeded, deterministic sample data generator
├── demo/                   # demo.sh / requests.http with cURL walkthrough
└── docs/                   # API_REFERENCE, ARCHITECTURE, TESTING_GUIDE, memory-setup, PLAN, screenshots/
```

**Dependencies (minimal):** `express@5`, `multer@2` (Express 5-compatible, memory storage), `csv-parse`, `fast-xml-parser`. Dev: `supertest`. No uuid (`crypto.randomUUID`), no validation library (hand-written validator shared with the browser), no front-end build.

**Front-end ↔ API:** `express.static('public')` at `/` and `src/shared` at `/shared`. The browser `fetch`es relative URLs (`/tickets…`) from a thin `api.js` wrapper that parses the `{error:{code,message,details}}` envelope into toast messages. Same origin, so **CORS isn't needed**. A tiny CORS middleware is enabled only when `CORS_ORIGIN` is set, in case the UI is served separately. Client-side validation reuses `shared/ticketSchema.js`, so the rules can't drift.

**Error envelope:** `{ "error": { "code": "VALIDATION_ERROR", "message": "...", "details": [{ "field": "customer_email", "message": "must be a valid email" }] } }`. Codes are 400/404/413/415/422/500.

---

## 4. Technical pitfalls and mitigations

| Area | Pitfall | Mitigation |
|------|---------|------------|
| XML safety | XXE and entity-expansion ("billion laughs") attacks | `fast-xml-parser` is pure JS and doesn't resolve external entities. **Reject any `<!DOCTYPE`/`<!ENTITY`** (case-insensitive) up front with 400, because the library's validator accepts a DOCTYPE. Then run `XMLValidator.validate` to get line and column errors. *Revised in P3:* `processEntities:true` + `htmlEntities:true` instead of `processEntities:false`. With `false`, `&lt;b&gt;` would import as the literal text `&lt;b&gt;` (data corruption). Since DTDs are rejected, no user-defined entity can exist, and only the fixed built-in set and numeric references (`&#60;`) are decoded, so no expansion is possible. Use `isArray` for `ticket`/`tag`, because a single child otherwise becomes an object, not an array. Set `parseTagValue:false` so `"00123"` stays a string. *Added in the code review:* nesting deeper than 32 levels is a 400 before parsing (both the validator and the parser recurse per level, so a deeply nested 342 KB file overflowed the stack and returned 500). |
| CSV quoting | Embedded commas, quotes and newlines in descriptions; BOM from Excel; CRLF; ragged rows | `csv-parse/sync` with `columns:true, bom:true, trim:true, skip_empty_lines:true, relax_column_count:false`. A quoting error → 400 with `err.lines`. Row number = data line, for error reporting. The generator writes RFC 4180 output with quoted multi-line fields in the samples. *Added in the code review:* files must be UTF-8 (a strict decoder; Excel "ANSI" files are a 400 `INVALID_ENCODING` instead of storing U+FFFD), and a semicolon-separated header gets a message naming the delimiter. |
| Multipart | Huge files, wrong field name, multiple files | multer `memoryStorage`, `limits:{ fileSize: 5MB, files: 1, fields: 5 }`. `LIMIT_FILE_SIZE` → 413. Unexpected field → 400. No file and no raw body → 400. `express.json({limit:'1mb'})`, and `express.raw` (5 MB) for a raw-body import. A non-empty non-JSON body on the JSON endpoints is 415. Max 10,000 records per import → 413. |
| Route order | `/tickets/import` captured by `/tickets/:id` | Register `POST /tickets/import` and `POST /tickets/:id/auto-classify` before the `/:id` routes. Validate `:id` as a UUID (non-UUID → 404). Express 5 / path-to-regexp v8 has no inline regex params and no bare `*`, so validate inside the handler. |
| Concurrency | Lost updates under 20+ parallel requests | Store operations are synchronous. Never `await` between read and write inside a service method, so each mutation is atomic on the single JS thread. Clone on read/write so callers can't mutate stored objects. The concurrent test uses one `app.listen(0)` server, not one supertest server per request, to avoid ephemeral-port churn on Windows. |
| Timestamps | Same-millisecond `created_at == updated_at` flakiness; time zones | ISO 8601 UTC via `toISOString()`. An injectable `clock` lets tests advance time deterministically. Sort ties broken by id. |
| Validation | Email regex over-strictness; lengths with whitespace | Pragmatic email regex (`^[^\s@]+@[^\s@]+\.[^\s@]+$`, max 254). Trim strings before length checks (subject 1–200, description 10–2000). Collect **all** field errors, not only the first. |
| Classifier | Substring false positives ("dashboard" contains "ash"), case | Lowercase plus word-boundary regex for single words, phrase match for multi-word. Negation isn't handled (documented trade-off). |
| Front-end XSS | Subject, description, tags, customer fields and metadata come from customers and imported files, so they're untrusted | Render all ticket data with `textContent` / `createElement` / `setAttribute` (DOM APIs). **Never use `innerHTML` (or `insertAdjacentHTML`, `outerHTML`) with ticket data**. `innerHTML` is allowed only for static template strings with no interpolation. A grep gate in review: no `innerHTML` that contains `${`. The fixture ticket `xss_ticket.json` (and one row in `sample_tickets.csv`) contains `<script>alert(1)</script>` and `<img src=x onerror=alert(1)>` in subject, description, tags and customer_name. It must render as literal text. *Added in the code review:* a CSP (`script-src 'self'`, no inline scripts or handlers), `nosniff` and `X-Frame-Options: DENY` on every response, and `npm run check:layout` asserts in a real browser that the hostile fixture creates no `<img>`, `<script>` or `on*` attribute. |
| Performance tests | Flaky on slow CI | Generous thresholds, measured with `performance.now()`. Thresholds are recorded in the TESTING_GUIDE benchmark table. |

---

## 5. Phases with acceptance criteria

| Phase | Scope | Acceptance criteria |
|-------|-------|---------------------|
| **P0 Scaffold** | package.json (ESM, engines, scripts `start`, `dev` (`node --watch`), `test`, `test:coverage`, `samples`), `createApp` factory, health route `GET /health`, error handler, static serving, `.gitignore` for coverage | `npm start` serves `/health` → 200. `npm test` runs (0 tests OK). Unknown route → 404 JSON envelope. |
| **P1 Model & validation** | `shared/ticketSchema.js` (enums, `validateTicket(input, {partial})`), AppError | Valid input passes. Every rule (email, both length bounds, every enum, tags array of strings, metadata enums) yields a field-specific error. Module has no Node imports, so it loads in a browser. |
| **P2 CRUD** | store, ticketService, routes, filters, resolved_at, PUT merge | 201 + Location on create. 400 with details. 404 for unknown or non-UUID id. 204 on delete. Combined filters AND. Invalid filter enum → 400. |
| **P3 Import** | parsers (csv/json/xml), format detection, multer + raw body, summary | All three sample files import fully (50/20/30, 201). Mixed file → 207 with per-record index and field errors. All-invalid → 422. Malformed/empty/unsupported/DOCTYPE → 400 with message. Oversize → 413. |
| **P4 Classification** | classifier, `/auto-classify`, `auto_classify` flag on create and import, override, history and log | Each category and each priority tier is detectable from a sample text. bug_report vs technical_issue follows A3. Confidence in [0,1] per A4. Override respected and `force` works. History grows per decision. |
| **P5 Front-end** | `public/` SPA: list + filters, create/edit form, detail panel (classification, metadata, history), import panel (file picker + summary table), classify button, toasts, responsive CSS (grid → stacked cards < 720px) | Every feature works against the live API with the sample files. Client validation blocks invalid submits with inline messages. Server errors shown. Usable at 375px width. **XSS:** all ticket data is rendered via `textContent`/DOM APIs. No `innerHTML` with interpolated data (`grep -n "innerHTML" public/` shows only static templates). After importing `xss_ticket.json`, the list, detail view, edit form and import error table show `<script>`/`<img onerror>` as literal text, no alert fires, and no `<img>` element is created. `ui.png` captured. |
| **P6 Tests to counts** | 8 files with counts ≥ required, fixtures, `helpers.js` (fresh app per test) | **Route-order test** in `test_ticket_api.js` proves `/tickets/import` and `/tickets/:id/auto-classify` aren't captured by `/tickets/:id`. (a) `POST /tickets/import` with a valid CSV → 201 and an import summary body, not a 404/405 from the `:id` handler. (b) `GET /tickets/import` → 404 `NOT_FOUND` with no ticket lookup of id "import". (c) `POST /tickets/:id/auto-classify` on an existing ticket → 200 with `category`/`confidence`, and the ticket is unchanged except for its classification. (d) `PUT`/`DELETE /tickets/import` → 404, with the import route untouched. A further API test checks that the XSS payload is stored and returned verbatim (escaping is the UI's job). `npm test` is green with ≥56 tests. `npm run test:coverage` passes thresholds (lines/branches/functions ≥85% on `src/**`). `test_coverage.png` captured. |
| **P7 Integration & performance** | lifecycle (create→classify→progress→resolve→close→delete), import+classify verification, 25 concurrent creates and reads, combined filter, plus 1 error-path flow. Perf: 1,000 creates, classify 1,000 texts, filter over 5,000 tickets, import the 50-row CSV, 50 concurrent GETs | All pass under the documented thresholds. No lost tickets in the concurrency test (count == N, unique ids). |
| **P8 Docs & memory evidence** | README, API_REFERENCE, ARCHITECTURE, TESTING_GUIDE, memory-setup; ≥3 Mermaid diagrams; screenshots; commits | Every endpoint has request, response and cURL examples. Diagrams render on GitHub. README has setup, test, structure, UI run and **Memory plugin** sections. Memory screenshots (entries ≥5, new-session recall) present. `memory-setup.md` documents the blocked hooks, manual worker start and explicit `save_memory` usage. **Privacy check before commit:** every memory screenshot, export and doc shows only homework-2 entries, with no other projects and no absolute paths (`grep -rniE "C:\\\\Users\|/Users/\|<your-username>" docs/` is empty). The 3 existing screenshots are reviewed and re-cropped if needed. |

**Test scripts:** `node --test "tests/test_*.js"`. Coverage: `node --test --experimental-test-coverage --test-coverage-include="src/**" --test-coverage-exclude="src/server.js" --test-coverage-lines=85 --test-coverage-branches=85 --test-coverage-functions=85 "tests/test_*.js"`. File names match the spec exactly, so the glob is passed explicitly; Node's default discovery doesn't match `tests/test_x.js`.

**Fixtures:** `sample_tickets.{csv,json,xml}` (50/20/30, generated by a seeded script covering all categories, priorities, statuses, sources and devices, with some quoted multi-line CSV fields), `invalid_records.{csv,json,xml}` (mixed valid and invalid rows for 207), `malformed.csv` (unclosed quote), `malformed.json`, `malformed.xml`, `xxe.xml`, `empty.csv`, `unsupported.txt`, `xss_ticket.json` (`<script>` and `<img onerror>` payloads in subject, description, tags and customer_name; valid otherwise).

---

## 6. Model recommendations (Context-Model-Prompt)

| Phase / document | Model | Why |
|------------------|-------|-----|
| This plan, architecture decisions, ambiguity resolution | **Opus 5.5** | Cross-cutting reasoning, trade-offs and pitfalls. Errors here multiply downstream. |
| P0 Scaffold, P1 schema/validation | **Sonnet 5.5** | Well-specified, conventional code. Fast and accurate. The plan supplies the context. |
| P2 CRUD | **Sonnet 5.5** | Standard Express patterns. |
| P3 Import (parsers, XML security, multipart) | **Opus 5.5** | Security-sensitive edge cases (XXE, quoting, limits, error mapping) where subtle bugs hide. |
| P4 Classifier | **Opus 5.5** for keyword tables and confidence, **Sonnet 5.5** for the endpoint wiring | Heuristic design benefits from deeper reasoning. The wiring is routine. |
| P5 Front-end | **Sonnet 5.5** | Lots of UI code and iteration. Good balance of speed and quality. |
| P6 Unit tests + fixtures generator | **Sonnet 5.5** (tests), **Haiku 5.5** (bulk sample data text) | Tests need correctness against the spec. Sample data is high-volume and low-risk. |
| P7 Integration/perf tests | **Sonnet 5.5**; Opus 5.5 only to debug flakiness | Concurrency and timing flakes need deeper diagnosis. |
| README.md (developers) | **Sonnet 5.5** | Balanced technical writing from the code. |
| API_REFERENCE.md (API consumers) | **Haiku 5.5** | Mechanical, exhaustive extraction from routes: examples and cURL. Cheap and fast. Verify against tests. |
| ARCHITECTURE.md (tech leads) | **Opus 5.5** | Design rationale, trade-offs, security and performance analysis, sequence diagrams. |
| TESTING_GUIDE.md (QA) | **Sonnet 5.5** | Structured checklist, pyramid diagram, and a benchmark table from real perf output. |
| docs/memory-setup.md | **Haiku 5.5** | Short procedural how-to. |

**Context:** each session starts from `CLAUDE.md`, the claude-mem recall and the relevant PLAN.md phase. **Prompt:** one phase per prompt, with its acceptance criteria pasted as the definition of done. Four model assignments across the five docs satisfy "different models for different doc types".

---

## 7. Post-approval actions (then stop)
1. Write this plan to `homework-2/docs/PLAN.md`.
2. Create `homework-2/CLAUDE.md` (~60 lines) with: the project purpose; stack and its constraints (ESM, Express 5, no build, in-memory); folder layout; the run and test commands (from P0, marked "planned"); the ticket model, enums and validation bounds; the endpoint map; key decisions A2–A8 in one line each; the error envelope; conventions (createApp factory, injectable clock, sync store mutations, route order plus its test, shared schema, tests named `tests/test_*.js`, **front-end renders ticket data only via textContent/DOM APIs and never innerHTML with data**, no secrets or absolute paths in commits); a **Memory** section (claude-mem hooks are blocked by the default plugin security policy, so there's no auto-capture; start the worker manually; save durable facts explicitly with `save_memory` under project `homework-2`; only homework-2 entries may appear in docs, exports or screenshots, with no other projects and no absolute paths); a pointer to `docs/PLAN.md` for phases and model choices.
3. Stop. No application code, no commits.

## Verification (for later phases)
- `npm test` is green and reports ≥56 tests. `npm run test:coverage` exits 0 with ≥85% thresholds.
- `npm start`, then open `http://localhost:3000`, import the three sample files (expect 100 tickets), filter by category+priority, auto-classify a ticket, edit and override it, then re-classify (expect `applied:false`).
- cURL walkthrough in `demo/` against all endpoints, including the malformed files (expect 400), the mixed file (207) and an oversize file (413).
