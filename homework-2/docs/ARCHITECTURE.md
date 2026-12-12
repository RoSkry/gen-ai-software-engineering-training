# Architecture: Intelligent Customer Support System

**Audience:** technical leads reviewing or extending the system.
**Scope:** how the code is structured, why, what it costs, and where it stops scaling. Endpoint-level request/response examples are in [API_REFERENCE.md](API_REFERENCE.md). The full decision log is in [PLAN.md](PLAN.md) §2. Test strategy is in [TESTING_GUIDE.md](TESTING_GUIDE.md).

## 1. Summary

The system is one Node.js 22+ process running Express 5 (ES modules). It does three things:

1. Exposes a REST API for support tickets (CRUD, filtering).
2. Imports tickets in bulk from CSV, JSON or XML files, and returns a per-record error summary.
3. Classifies tickets into a category and priority with a deterministic, explainable keyword classifier. A person can override the result per field.

The same process serves a build-free web UI (plain ES modules) from [public/](../public/). Storage is an in-memory `Map`. There is no database, queue or external service. Runtime dependencies are `express@5`, `multer@2`, `csv-parse` and `fast-xml-parser`.

## 2. High-level architecture

```mermaid
flowchart LR
  subgraph Browser["Browser (public/)"]
    UI["app.js + views/*.js<br/>list, detail, form, import"]
    APIJS["api.js<br/>fetch wrapper, error envelope to ApiError"]
    UI --> APIJS
  end

  subgraph Process["Node.js process (src/)"]
    direction TB
    MW["Global middleware (app.js)<br/>securityHeaders, cors, 415 guard, express.json 1 MB"]
    R["routes/tickets.js<br/>route order, UUID param check"]
    UP["middleware/upload.js<br/>multer or express.raw, 5 MB"]
    TS["services/ticketService.js<br/>CRUD, filters, override, resolved_at"]
    IS["services/importService.js<br/>parse, validate each, summary"]
    P["parsers/index.js<br/>detectFormat, strict UTF-8<br/>csv.js / json.js / xml.js"]
    CL["services/classifier.js<br/>pure keyword scoring"]
    CN["services/classification.js<br/>decision + history"]
    M["models/ticket.js<br/>createTicket, server-owned fields"]
    SCH["shared/ticketSchema.js<br/>enums, LIMITS, validateTicket"]
    ST[("store/memoryStore.js<br/>Map, sync, structuredClone")]
    EH["middleware/errorHandler.js<br/>JSON error envelope"]
    LOG["utils/logger.js<br/>JSON lines"]

    MW --> R
    R --> TS
    R --> UP --> IS
    IS --> P
    IS --> TS
    TS --> M --> SCH
    TS --> CL
    TS --> CN
    TS --> ST
    TS --> LOG
    R -. "thrown AppError" .-> EH
  end

  APIJS -- "same-origin HTTP/JSON<br/>multipart for import" --> MW
  Browser -- "GET /, /js/*, /shared/ticketSchema.js" --> STATIC["express.static<br/>public/ and src/shared/"]
  SCH -. "same file served to the browser" .-> STATIC
```

Dependencies point one way: `routes → services → store`, and `services → models/parsers/classifier`. Nothing below `routes` knows about HTTP. Every service reports failure by throwing an `AppError(status, code, message, details)` ([src/utils/errors.js](../src/utils/errors.js)). Express 5 forwards rejected promises and thrown errors to the error handler, so there are no `try/catch` wrappers in handlers.

### Composition root

[src/app.js](../src/app.js) exports `createApp({ store, clock, logger, corsOrigin })`. Every dependency is injectable, so each test builds an isolated app with a fresh store and a controllable clock. [src/server.js](../src/server.js) is only `createApp().listen(port)`.

## 3. Components

| Component | Path | Responsibility | Notes |
|---|---|---|---|
| Bootstrap | [src/server.js](../src/server.js) | Start the listener | Excluded from coverage (no logic). |
| App factory | [src/app.js](../src/app.js) | Wire middleware, services and routes in a fixed order | Skips the global JSON parser for `/tickets/import` (case-insensitive regex), so the import can read up to 5 MB itself. |
| Config | [src/config.js](../src/config.js) | `PORT`, JSON limit 1 MB, import 5 MB / 10,000 records, `CORS_ORIGIN` | Frozen object, read once. |
| Security headers | [src/middleware/securityHeaders.js](../src/middleware/securityHeaders.js) | CSP, `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy` on every response | Added in the code review. |
| CORS | [src/middleware/cors.js](../src/middleware/cors.js) | Opt-in, exact-origin CORS with a 204 preflight | Off unless `CORS_ORIGIN` is set. The bundled UI is same-origin. |
| Upload | [src/middleware/upload.js](../src/middleware/upload.js) | Accept a multipart field `file` **or** a raw body. Normalize both to `req.importFile` | multer `memoryStorage`, `fileSize 5 MB, files 1, fields 5`. Multer errors map to 413/400. |
| Router | [src/routes/tickets.js](../src/routes/tickets.js) | HTTP mapping only | Fixed paths (`/import`, `/:id/auto-classify`, `/:id/classifications`) are registered before `/:id`. A non-UUID `:id` is a 404. |
| Ticket service | [src/services/ticketService.js](../src/services/ticketService.js) | Create, get, list/filter, partial update, delete, auto-classify, history | Every method is synchronous between store read and write. |
| Import service | [src/services/importService.js](../src/services/importService.js) | detect → parse → `ticketService.create` per record → summary + status | No all-or-nothing: valid records are stored even if others fail. |
| Parsers | [src/parsers/](../src/parsers/) | `index.js`: format detection and strict UTF-8 decoding. `csv.js`, `json.js`, `xml.js`: format-specific parsing to `{ data, line? }[]` | A whole-file problem throws a 400. Record problems are left to validation. |
| Classifier | [src/services/classifier.js](../src/services/classifier.js) | `classify({subject, description})` returns `{category, priority, confidence, reasoning, keywords_found, scores}` | Pure and deterministic. Keyword tables and regexes are compiled once at module load. |
| Classification records | [src/services/classification.js](../src/services/classification.js) | Apply an auto or manual decision to a ticket. Maintain per-field `overridden_fields` and `classification_history` | Auto-classify never writes an overridden field unless `force`. |
| Model | [src/models/ticket.js](../src/models/ticket.js) | Validate input and build a full ticket. Own `id`, `created_at`, `updated_at`, `resolved_at` | One 400 carries **all** field errors. |
| Shared schema | [src/shared/ticketSchema.js](../src/shared/ticketSchema.js) | Enums, `LIMITS` and `validateTicket()` | No Node imports. Served at `/shared/ticketSchema.js`, and the UI form validates with the same function. |
| Store | [src/store/memoryStore.js](../src/store/memoryStore.js) | `Map<id, ticket>` with `insert/get/replace/delete/list/count` | Synchronous. `structuredClone` on every read and write. |
| Errors / not found | [src/middleware/errorHandler.js](../src/middleware/errorHandler.js), [notFound.js](../src/middleware/notFound.js) | Map any error to `{ error: { code, message, details? } }` | Framework 4xx errors keep their status (code review fix). Only unknown errors are 500 and logged with a stack. |
| Logger / clock | [src/utils/logger.js](../src/utils/logger.js), [clock.js](../src/utils/clock.js) | JSON-line logger (silent under `NODE_ENV=test`). Injectable `now()` | Classification decisions and import totals are logged. |
| Front-end | [public/js/](../public/js/) | `app.js` (state, filters), `api.js` (fetch + `ApiError`), `views/{list,detail,form,import}.js`, `dom.js` (`h()` builder, text-only) | No framework, no build. Ticket data is rendered only through DOM APIs and `textContent`. |

### Request pipeline (order matters)

1. `securityHeaders`: every response gets the headers, including errors and static files.
2. `cors(corsOrigin)`: a no-op unless configured.
3. A JSON guard in `app.js`. Import paths skip it. A request **with a body** (`Transfer-Encoding` set or `Content-Length > 0`) that is not `application/json` gets a 415. Otherwise `express.json({ limit: '1mb' })` runs.
4. `GET /health`.
5. `/tickets` router. `/tickets/import` runs `[handleMultipart, rawBody, collect]` from the upload middleware.
6. `express.static(public/)` and `/shared` → `express.static(src/shared/)`.
7. `notFound` → `errorHandler`.

## 4. Ticket creation with auto-classification

The UI form ([public/js/views/form.js](../public/js/views/form.js)) validates with the shared `validateTicket()` first. It then sends `POST /tickets` with `"auto_classify": true` in the body when the checkbox is ticked. API clients can also use `?auto_classify=true`. If both are present, the body value wins.

```mermaid
sequenceDiagram
  autonumber
  actor Agent as Support agent
  participant Form as views/form.js
  participant API as api.js
  participant App as app.js middleware
  participant R as routes/tickets.js
  participant TS as ticketService.create
  participant M as models/ticket.js
  participant SCH as shared/ticketSchema.js
  participant CN as classification.js
  participant CL as classifier.js
  participant ST as memoryStore
  participant LOG as logger

  Agent->>Form: fill in form, tick "Auto-classify"
  Form->>SCH: validateTicket(payload)
  alt client-side errors
    SCH-->>Form: errors[]
    Form-->>Agent: inline field messages (no request sent)
  end
  Form->>API: createTicket({...payload, auto_classify: true})
  API->>App: POST /tickets (application/json)
  App->>App: securityHeaders, cors, 415 guard, express.json (1 MB)
  App->>R: router.post('/')
  R->>R: parseQueryFlag(query, 'auto_classify')
  R->>TS: create(body, { autoClassify })
  TS->>TS: strip body auto_classify (boolean wins, other type is a 400)
  TS->>M: createTicket(fields, { clock })
  M->>SCH: validateTicket(fields)
  alt invalid
    SCH-->>M: all field errors
    M-->>R: throw AppError 400 VALIDATION_ERROR
    R-->>API: 400 { error: { code, message, details[] } }
  end
  M-->>TS: ticket (id = randomUUID, timestamps from clock)
  opt category / priority supplied explicitly
    TS->>CN: applyManualClassification(ticket, fields)
    CN-->>TS: history entry (source manual, overridden_fields)
    TS->>LOG: "classification decision"
  end
  TS->>CL: classify(ticket)
  CL-->>TS: { category, priority, confidence, reasoning, keywords_found }
  TS->>CN: applyAutoClassification(ticket, result)
  Note over CN: overridden fields are skipped, the rest applied.<br/>classification + history entry recorded
  TS->>LOG: "classification decision"
  TS->>ST: insert(ticket) (structuredClone)
  ST-->>TS: copy
  TS-->>R: ticket
  R-->>API: 201, Location: /tickets/{id}, ticket JSON
  API-->>Form: ticket
  Form-->>Agent: toast + detail panel shows category, priority, confidence, reasoning
```

Later `POST /tickets/:id/auto-classify[?force=true]` calls follow the same `classify → applyAutoClassification → store.replace` path. The response reports `applied`, `applied_fields` and `skipped_fields`. The service reads, mutates a clone and calls `replace` with no `await` in between, so the update is atomic.

## 5. Bulk import

```mermaid
sequenceDiagram
  autonumber
  actor Agent as Support agent
  participant Imp as views/import.js
  participant App as app.js
  participant UP as middleware/upload.js
  participant R as routes/tickets.js
  participant IS as importService.importFile
  participant PI as parsers/index.js
  participant PX as csv.js / json.js / xml.js
  participant TS as ticketService.create
  participant ST as memoryStore

  Agent->>Imp: choose file (+ optional auto-classify)
  Imp->>App: POST /tickets/import[?auto_classify=true] (multipart, field "file")
  Note over App: IMPORT_PATH matched (case-insensitive):<br/>global JSON parser skipped
  App->>UP: handleMultipart (multer, memoryStorage)
  alt > 5 MB / wrong field / 2 files / bad multipart
    UP-->>Imp: 413 PAYLOAD_TOO_LARGE or 400 UNEXPECTED_FILE / MALFORMED_MULTIPART
  end
  UP->>UP: rawBody (express.raw, 5 MB) for non-multipart requests
  UP->>UP: collect: req.importFile = { buffer, filename?, mimetype? } or 400 NO_FILE
  UP->>R: next()
  R->>IS: importFile({ ...importFile, format, autoClassify })
  IS->>PI: detectFormat: ?format, then extension, then MIME
  IS->>PI: parseFile(buffer, format)
  PI->>PI: TextDecoder('utf-8', { fatal: true })
  alt not UTF-8 / blank
    PI-->>Imp: 400 INVALID_ENCODING / EMPTY_FILE
  end
  PI->>PX: parseCsv / parseJson / parseXml(text)
  Note over PX: XML: reject DOCTYPE/ENTITY, depth > 32, then validate + parse<br/>CSV: CRLF to LF, header check (names a wrong delimiter), line per record
  alt whole file unreadable
    PX-->>Imp: 400 MALFORMED_FILE / NO_RECORDS / XML_DTD_FORBIDDEN
  end
  PX-->>IS: [{ data, line? }, ...]
  IS->>IS: records > 10,000 is 413 TOO_MANY_RECORDS
  loop every record (synchronous, no await)
    IS->>TS: create(data, { autoClassify, acceptBodyFlag: false })
    alt valid
      TS->>ST: insert (+ classification if requested)
      TS-->>IS: ticket.id goes to created_ids
    else AppError 400
      TS-->>IS: details go to errors[{ index, line?, field, message }]
    end
  end
  IS->>IS: status = failed 0 → 201 · some ok → 207 · none ok → 422
  IS-->>R: { status, summary }
  R-->>Imp: status + { format, total, successful, failed, created_ids, errors }
  Imp-->>Agent: summary + per-record error table (201/207/422 are results, not exceptions)
```

Key properties:

- **The same path as a single create.** Each record goes through `ticketService.create`, so validation, defaults, manual-override recording and auto-classification are identical to `POST /tickets`. `acceptBodyFlag: false` makes a record-level `auto_classify` an unknown field in every format. Before the code review, JSON honoured it while CSV and XML rejected it.
- **File errors and record errors are separate.** Anything that makes the *file* unreadable is a single 400 and imports nothing. Anything wrong with a *record* only fails that record. CSV header problems are treated as file errors, because otherwise every row would fail with the same message.
- **Line numbers.** CSV reports the line where each record *starts*, even when a quoted field spans several lines. XML parse errors report line and column from `XMLValidator`.

## 6. Design decisions and trade-offs

The full rationale is in [PLAN.md](PLAN.md) §2 (A1–A13) and §4. These are the decisions a lead is most likely to question.

| Decision | Why | Cost / what we gave up |
|---|---|---|
| **In-memory `Map` store, synchronous API** | The spec asks for no database. Synchronous mutations with no `await` between read and write are atomic on the single JS thread, so 20+ concurrent requests cannot lose updates without locks. | Data is lost on restart. Only one process can run (no horizontal scaling). The store interface (`insert/get/replace/delete/list`) is small so a DB adapter can replace it, but the adapter would then need real transactions or optimistic versioning. |
| **`structuredClone` on every read and write** | Callers can never mutate stored state by accident. Mutating a returned object was a real class of bug in early drafts. | `list()` clones the whole store on every `GET /tickets` (see §8). |
| **`createApp()` factory with injected store, clock and logger** | Each test gets an isolated app. Timestamps are deterministic. | Slightly more wiring than a module-level singleton. |
| **Partial-success import: 201 / 207 / 422, with 400 for file errors (A2)** | Agents fix the failing rows instead of re-uploading 50 rows for one typo. The status alone tells a client whether to read `errors`. | 207 is unusual outside WebDAV. Clients must read the body. The import is not transactional. |
| **Rule-based classifier (A3, A4)** | Deterministic, explainable (`reasoning` and `keywords_found` are returned), free, under 0.02 ms per ticket, and testable with exact assertions. | No semantic understanding and no negation handling ("not urgent" still matches `urgent`). Keyword tables need maintenance. Confidence is a heuristic, not a probability. Sample-data agreement is 97/97, but those samples come from the same generator. |
| **`bug_report` needs reproduction signals (A3, refined in review)** | It separates "it crashes" (`technical_issue`) from an actionable defect report. | The weak signals ("expected … actual", numbered lists) also appear in billing complaints. They now count only with a technical keyword or when no other topic matched. An explicit "to reproduce" always counts. |
| **Per-field manual override (A5, refined in P4)** | A person who fixes only the priority should not freeze the automatic category. | More state (`overridden_fields`, `applied_fields`, `skipped_fields`). `applied` is true only when nothing was skipped. |
| **Every decision kept in `classification_history` plus a log line (A12)** | Meets "log all decisions" and is readable through `GET /tickets/:id/classifications`. | History is unbounded per ticket. Repeated re-classification grows the document. |
| **Hand-written validator shared with the browser** | One source of truth for enums and `LIMITS`, so client and server rules cannot drift. No validation library or bundler is needed. | Hand-maintained. It must stay free of Node imports. |
| **No front-end build, plain ES modules** | Zero tooling, served by the same Express app, same origin (no CORS). | No component model or type checking. Views are hand-rolled DOM code. |
| **PUT is a partial merge, then the merged ticket is re-validated (A10)** | Matches how the UI edits. Unknown fields are a 400. | It does not follow strict REST `PUT` semantics. |
| **Express 5 / path-to-regexp v8** | Async errors reach the handler natively. | No inline regex route params, so UUID checks run in `router.param`. Fixed routes must be registered before `/:id`, and a test enforces this. |

## 7. Security

The threat model: ticket text and imported files come from customers and are untrusted. The API has **no authentication or authorization** (out of scope for the assignment). This is the largest gap before any real deployment.

### Input handling

- **Validation** ([src/shared/ticketSchema.js](../src/shared/ticketSchema.js)): enums, a pragmatic email regex (≤254 characters) and trimmed length bounds on **every** free-text field. These are customer_id 1–100, customer_name 1–200, subject 1–200, description 10–2000, assigned_to 1–100, metadata.browser 1–200, and at most 20 tags of 1–100 characters each. *Code review:* the bounds on customer_id, name, assigned_to, browser and tags were missing, and a 500,000-character name and 20,000 tags were accepted.
- **Server-owned fields** (`id`, timestamps, `classification*`) are never taken from clients, imports included.
- **Body size:** JSON 1 MB, import 5 MB, 10,000 records, one file, at most 5 multipart fields.
- **Content type:** a non-empty non-JSON body on a JSON endpoint is a 415. A bodiless `POST` (`Content-Length: 0`) is not treated as a body. `req.is()` alone would have turned `/auto-classify` into a 415.

### File parsing

| Risk | Mitigation | Where |
|---|---|---|
| XXE / external entities, entity-expansion bombs | Reject `<!DOCTYPE` and `<!ENTITY` (case-insensitive) **before** parsing (`XML_DTD_FORBIDDEN`). The fast-xml-parser validator accepts a DOCTYPE, so it cannot be relied on for this. Because no DTD can exist, `processEntities` + `htmlEntities` decode only the fixed built-in set and numeric references, so `&lt;b&gt;` imports correctly without risk of expansion. | [src/parsers/xml.js](../src/parsers/xml.js) |
| Stack exhaustion from deep nesting | *Code review:* a 342 KB file of nested `<a>` overflowed the recursive validator and returned a 500. A linear `nestingDepth()` scan now rejects more than 32 levels before parsing (a real file needs 4). A `RangeError` from the parser is also mapped to a 400. Deep JSON is not a risk: V8's `JSON.parse` handled 100,000 levels. | `xml.js` |
| Silent data corruption from the wrong encoding | *Code review:* `buffer.toString('utf8')` stored Excel "ANSI" CSVs with every accented character replaced by U+FFFD. Decoding now uses `TextDecoder('utf-8', { fatal: true })`, and invalid input is a 400 `INVALID_ENCODING` that tells the user how to re-save the file. | [src/parsers/index.js](../src/parsers/index.js) |
| Type coercion | `parseTagValue: false` keeps `"00123"` as a string. `isArray` keeps a single `<ticket>` or `<tag>` as an array. | `xml.js` |
| Inconsistent behaviour across formats | *Code review:* per-record `auto_classify` is rejected the same way in every format. A semicolon-delimited CSV gets a message that names the delimiter. | [importService.js](../src/services/importService.js), [csv.js](../src/parsers/csv.js) |

### Error handling

[src/middleware/errorHandler.js](../src/middleware/errorHandler.js) is the single exit for errors:

- `AppError` → its status, code, message and details.
- body-parser types (`entity.parse.failed`, `entity.too.large`, `encoding.unsupported`, `charset.unsupported`) → 400/413/415.
- *Code review:* **any other error with an integer 4xx `status`** keeps that status. Before the fix, a malformed `%`-escape in the URL (`GET /tickets/%E0%A4%A`) and a JSON body with an unsupported charset were reported as 500 with a logged stack. The message is hidden when `expose === false`.
- Everything else → a generic 500. The stack is logged server-side only and never sent to the client.

### Browser

- **Rendering:** all ticket data is rendered with `textContent`, `createElement` and `setAttribute` through the `h()` helper in [public/js/dom.js](../public/js/dom.js). `innerHTML` is never used with data. The API stores and returns XSS payloads verbatim, so escaping is the view's job, and a test covers this.
- **Defence in depth** ([src/middleware/securityHeaders.js](../src/middleware/securityHeaders.js), added in the code review): `Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`, plus `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY` and `Referrer-Policy: no-referrer`. The UI needed no changes, because it has no inline scripts, styles or handlers.
- **Regression gate:** `npm run check:layout` loads the seeded `xss_ticket.json` (with `<script>` and `<img onerror>` in subject, description, tags and name) in a real browser. It fails if any `<img>`, extra `<script>` or `on*` attribute appears, or if the subject is not shown as literal text. *Code review:* these assertions used to live only in a scratch script.
- **CORS** is off by default. When `CORS_ORIGIN` is set, only that exact origin is allowed, and `Vary: Origin` is always sent. *Code review:* the option was documented but had never been implemented.
- `x-powered-by` is disabled.

### Not covered (before production)

- Authentication, authorization and per-agent audit identity. Classification history records *what* changed, not *who*.
- Rate limiting. A 5 MB import is synchronous (see §8), so repeated large uploads are a cheap denial of service.
- Email addresses and names are PII held in process memory and written to no log. The logger records ids, categories and counts only.
- ReDoS review of the keyword regexes. They are compiled from a fixed list with bounded alternation, and input is at most 2,200 characters, but the regexes have not been fuzzed.

## 8. Performance

### Measured (`node --test tests/test_performance.js`, local machine)

| Scenario | Measured | Budget | Headroom |
|---|---:|---:|---:|
| 1,000 sequential `POST /tickets` over HTTP (keep-alive) | 240 ms | 3,000 ms | 12× |
| 1,000 classifier calls | 10 ms | 500 ms | 48× |
| 20 combined-filter `GET /tickets` over 5,000 tickets | 250 ms | 5,000 ms | 20× |
| Import the 50-row sample CSV (multipart) | 26 ms | 1,000 ms | 39× |
| 50 concurrent `GET /tickets` | 53 ms | 2,000 ms | 38× |
| Import a 2,000-record JSON file | 49 ms | 3,000 ms | 61× |

The budgets are in one `BUDGET` constant in [tests/test_performance.js](../tests/test_performance.js). Requests are timed with a keep-alive `node:http` client (`srv.fast()`), because `fetch` adds about 4 ms per request on Windows and would mostly measure the client.

### Cost model and limits

- **`GET /tickets` is O(n) and clones every ticket.** `memoryStore.list()` returns a `structuredClone` of the whole store before filtering and sorting. At 5,000 tickets that is about 12 ms per request. It grows linearly, and `classification_history` makes each ticket heavier over time. The first fixes, in order: filter on stored objects and clone only the result page, then add indexes per category, priority and status, then a real database.
- **Imports block the event loop.** `importFile` is deliberately synchronous, which makes it atomic with respect to other requests. The cost is that a 10,000-record or 5 MB file stalls every other request for the whole parse, validate and classify run. The 2,000-record benchmark suggests roughly 250 ms for 10,000 records on this machine. The upgrade path is to chunk the import with `setImmediate` between batches, accepting interleaving, or to move it to a worker or job queue and return `202` with a status URL.
- **Uploads are buffered in memory** (multer `memoryStorage`, `express.raw`). This is bounded by the 5 MB limit per request but not across concurrent requests.
- **The classifier is cheap.** Regexes are compiled once at module load, and a classification takes about 10 µs. It never needs to be cached or moved off-thread.
- **Single process.** There is no clustering, because the in-memory store cannot be shared. Scaling out first requires an external store.

## 9. Code review outcomes (commit `56ce528`)

All findings were fixed. 16 new tests were added, and 11 of them were confirmed to fail on the pre-fix `src/`. Results after the fixes: 125 tests pass, 99.56% lines / 98.20% branches / 100% functions, 20/20 layout checks, 55/55 browser acceptance checks under the new CSP.

| Severity | Finding | Fix |
|---|---|---|
| High | Deeply nested XML overflowed the stack and returned 500 | Depth limit (32) before parsing. `RangeError` → 400 |
| High | Non-UTF-8 files were stored with U+FFFD | Strict decoder → 400 `INVALID_ENCODING` |
| Medium | Express's own 4xx errors were returned as 500 | Keep integer 4xx statuses. Map `charset.unsupported` |
| Medium | No upper bound on several fields or on tag count | Limits in the shared `LIMITS` (the UI enforces them too) |
| Medium | "expected … actual" turned billing questions into `bug_report` | Weak-signal rule (see §6) |
| Medium | No security headers | CSP, nosniff, frame, referrer headers |
| Medium | `CORS_ORIGIN` documented but not implemented | [src/middleware/cors.js](../src/middleware/cors.js) |
| Medium | XSS assertions lived only in a scratch script | Moved into `check:layout` |
| Low | Per-record `auto_classify` handled differently per format | Unknown field everywhere |
| Low | `/TICKETS/IMPORT` bypassed raw-body handling | Case-insensitive import path match |
| Low | A non-JSON body on JSON endpoints gave a misleading 400 | 415 |
| Low | A semicolon-separated CSV gave an unhelpful error | Message names the delimiter |

## 10. Evolution path

These are listed in the order they would matter for a real deployment:

1. **Authentication and authorization.** Add agent identity to classification history.
2. **A persistent store** behind the existing store interface, with optimistic concurrency (`updated_at` or a version field) on PUT and auto-classify.
3. **Asynchronous import** (a worker thread or job queue, `202 Accepted` plus a status endpoint) and a rate limit on `/tickets/import`.
4. **Pagination by default** on `GET /tickets` (`limit`/`offset` exist but are optional), and a cap on stored `classification_history`.
5. **A pluggable classifier** (`classify(ticket) → result` is already the seam), so an ML or LLM classifier can run behind the same override and history mechanics.
