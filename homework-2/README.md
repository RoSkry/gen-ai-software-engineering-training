# Homework 2: Intelligent Customer Support System

A ticket management system for support agents. A REST API imports tickets from CSV, JSON or XML files, classifies each one (category and priority) with an explainable rule-based classifier, and a web UI served by the same app lets agents work with them day to day.

> **Student Name**: Rostyslav Skrypnyk
> **Date Submitted**: 2026-11-30
> **AI Tools Used**: Claude Code (Opus 5.5, Sonnet 5.5, Haiku 5.5), claude-mem memory plugin

## Contents

[Features](#features) · [Architecture](#architecture) · [Installation](#installation) · [Running the app and the UI](#running-the-app-and-the-ui) · [Running the tests](#running-the-tests) · [Project structure](#project-structure) · [API at a glance](#api-at-a-glance) · [Memory plugin](#memory-plugin) · [Documentation](#documentation) · [Known limitations](#known-limitations) · [AI Decisions Log](#ai-decisions-log) · [Context-Model-Prompt Log](#context-model-prompt-log) · [Lessons Learned](#lessons-learned)

## Features

- **Ticket API:** create, read, update and delete tickets, with filters (`category`, `priority`, `status`, `assigned_to`, `customer_id`, `tag`, free-text `q`) that combine with AND, plus optional `limit` and `offset`.
- **Bulk import** from **CSV, JSON and XML**, as a multipart upload or a raw body. Valid records are stored even when others fail. The response is a summary with per-record errors (record index, line and field) and a status of 201 (all valid), 207 (some valid) or 422 (none valid).
- **Auto-classification** into six categories and four priorities, with a confidence between 0 and 1, the reasoning and the keywords found. It can run on create, on import, or on demand. Every decision is stored in the ticket's history and written to the log.
- **Per-field manual override:** setting a category or priority by hand protects that field from auto-classification unless the request is forced.
- **Validation** shared between server and browser (one `ticketSchema.js`), so the UI and the API enforce the same rules, and every field error is reported at once.
- **Web UI** with no build step: list with filters and search, create and edit forms with inline validation, a detail view with classification and history, bulk import with an error table, and toasts. It works down to 320 px wide.
- **Security:** XXE and entity-expansion protection for XML, a nesting-depth limit, strict UTF-8 decoding, size limits on every field and file, a CSP and other security headers, and a UI that renders ticket data only as text.
- **Tests:** 125 automated tests, 99.56% line coverage, a real-browser layout and XSS check, and performance benchmarks with time budgets.

## Architecture

```mermaid
flowchart LR
  subgraph Browser["Browser: public/"]
    UI["Single-page UI<br/>list, detail, form, import"]
  end

  subgraph App["Node.js process: src/"]
    direction TB
    MW["Middleware<br/>security headers, CORS (opt-in),<br/>JSON parsing, upload"]
    R["Routes<br/>routes/tickets.js"]
    TS["Ticket service<br/>CRUD, filters, override rules"]
    IS["Import service<br/>detect, parse, validate each, summary"]
    P["Parsers<br/>CSV, JSON, XML"]
    C["Classifier<br/>pure keyword scoring"]
    S[("In-memory store<br/>Map")]
    SCH["Shared schema<br/>ticketSchema.js"]
    E["Error handler<br/>JSON error envelope"]
    MW --> R
    R --> TS
    R --> IS
    IS --> P
    IS --> TS
    TS --> C
    TS --> S
    TS --> SCH
    R -.-> E
  end

  UI -- "fetch /tickets, multipart import" --> MW
  SCH -. "same file served at /shared" .-> UI
```

Dependencies point one way: routes call services, services call the store, parsers and classifier. Nothing below the routes knows about HTTP. The app is built by a `createApp({ store, clock, logger })` factory, so every test gets an isolated instance. A fuller description, with sequence diagrams for ticket creation and bulk import, is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Installation

Requirements: **Node.js 22 or newer** (developed on Node 24) and npm. The layout check additionally needs Microsoft Edge or Google Chrome.

```bash
cd homework-2
npm install
```

There is no build step and no database. Runtime dependencies are `express@5`, `multer@2`, `csv-parse` and `fast-xml-parser`. `supertest` is the only dev dependency.

## Running the app and the UI

```bash
npm start          # http://localhost:3000
npm run dev        # the same, restarting on file changes (node --watch)
PORT=4000 npm start   # another port (on PowerShell: $env:PORT=4000; npm start)
```

Open **http://localhost:3000** for the UI. The API is on the same origin, so no CORS setup is needed. `GET /health` returns `{"status":"ok"}`.

**One-command demo.** Installs dependencies on the first run, starts the app and imports the three sample files, so the UI opens with 100 tickets:

```bash
bash demo/run.sh     # macOS, Linux, Git Bash (PORT=4000 bash demo/run.sh for another port)
demo\run.bat         # Windows cmd or PowerShell (set PORT=4000 first for another port)
```

The app runs in that terminal and prints its JSON log lines (one per import and classification decision; set `NODE_ENV=test` to silence them). Press Ctrl+C to stop it. With the app running, walk through every endpoint:

```bash
bash demo/demo.sh    # curl walkthrough: prints each HTTP status, then a request / expected / actual table
```

`demo/requests.http` is the same walkthrough for the VS Code REST Client extension: send the requests from top to bottom, and each one states the status it should return. Both use the sample, invalid and hostile files in `tests/fixtures/`. Each run of `demo.sh` imports the samples again, so restart the app to get back to a clean state.

**Or try it by hand in the UI:**

1. Open the UI and press **Import**.
2. Import `tests/fixtures/sample_tickets.csv` (50 tickets), then `sample_tickets.json` (20) and `sample_tickets.xml` (30). The list now holds 100 tickets.
3. Filter by category and priority, open a ticket, press **Auto-classify**, then **Edit** its priority and classify again to see the override protect it.

Or use the API (see [docs/API_REFERENCE.md](docs/API_REFERENCE.md) for every endpoint):

```bash
curl -s -X POST "http://localhost:3000/tickets?auto_classify=true" \
  -H "Content-Type: application/json" \
  -d '{"customer_id":"C-1","customer_email":"ana@example.com","customer_name":"Ana Ruiz",
       "subject":"Cannot log in","description":"The login page rejects my password every time."}'

curl -s -F "file=@tests/fixtures/sample_tickets.csv" http://localhost:3000/tickets/import
```

**Configuration** (environment variables):

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `3000` | Port to listen on |
| `CORS_ORIGIN` | unset (CORS off) | Allow one exact origin, only for a UI served from somewhere else |
| `NODE_ENV` | unset | `test` silences the JSON log lines |

Data lives in memory only. **Restarting the server clears every ticket.**

## Running the tests

```bash
npm test               # 125 tests, about 1-2 seconds
npm run test:coverage  # same tests plus coverage; fails below 85% lines, branches or functions
npm run check:layout   # 20 checks in a real browser: phone widths and the XSS fixture
npm run samples        # regenerate tests/fixtures (seeded, deterministic)
```

Results on the current code: 125 of 125 tests pass, coverage is **99.56%** lines, **98.20%** branches and **100%** functions, and all 20 layout checks pass. To run the benchmarks alone, use `node --test tests/test_performance.js` (no coverage, which slows the timings). The test pyramid, the fixtures, a manual UI checklist and the benchmark table are in [docs/TESTING_GUIDE.md](docs/TESTING_GUIDE.md).

## Project structure

```
homework-2/
├── package.json
├── README.md
├── CLAUDE.md                       project context for AI sessions
├── TASKS.md                        the assignment
├── src/
│   ├── server.js                   bootstrap: createApp().listen(PORT)
│   ├── app.js                      createApp({ store, clock, logger }) factory, middleware order
│   ├── config.js                   port, size limits, CORS_ORIGIN
│   ├── routes/tickets.js           HTTP mapping; fixed routes registered before /:id
│   ├── services/
│   │   ├── ticketService.js        CRUD, filters, PUT merge, override rules
│   │   ├── importService.js        detect format, parse, create each record, summary
│   │   ├── classifier.js           pure: classify(text) returns category, priority, confidence
│   │   └── classification.js       records decisions and history on a ticket
│   ├── parsers/                    csv.js, json.js, xml.js, index.js (detection, UTF-8), errors.js
│   ├── models/ticket.js            builds a ticket; server owns id and timestamps
│   ├── shared/ticketSchema.js      enums, limits, validateTicket(); also served to the browser
│   ├── store/memoryStore.js        Map-based, synchronous, clones on read and write
│   ├── middleware/                 securityHeaders, cors, upload, errorHandler, notFound
│   └── utils/                      errors (AppError), logger, clock
├── public/                         the UI: index.html, styles.css, js/ (api, app, views/)
├── tests/
│   ├── test_*.js                   8 test files (125 tests)
│   ├── fixtures/                   sample, invalid, malformed and hostile (XSS, XXE) files
│   ├── helpers.js                  fresh app per test
│   └── live.js                     starts the app on a real port (not a test file)
├── scripts/
│   ├── generate-samples.js         seeded fixture generator
│   └── check-layout.mjs            browser layout and XSS check
├── demo/
│   ├── run.sh, run.bat             install on first run, start the app, import the 3 sample files
│   ├── demo.sh                     curl walkthrough of every endpoint, prints each HTTP status
│   └── requests.http               the same walkthrough for the VS Code REST Client
└── docs/                           documentation and screenshots (see below)
```

## API at a glance

| Method and path | Purpose |
|---|---|
| `POST /tickets` | Create a ticket (`?auto_classify=true` to classify it) |
| `GET /tickets` | List and filter, newest first. `X-Total-Count` header |
| `GET /tickets/:id` | Get one ticket |
| `PUT /tickets/:id` | Partial update, merged ticket re-validated |
| `DELETE /tickets/:id` | Delete (204) |
| `POST /tickets/import` | Bulk import from CSV, JSON or XML (201, 207, 422 or 400) |
| `POST /tickets/:id/auto-classify` | Classify now (`?force=true` overwrites manual values) |
| `GET /tickets/:id/classifications` | The classification and its history |
| `GET /health` | Liveness |

All errors use one envelope: `{ "error": { "code", "message", "details": [{ "field", "message" }] } }`. Details and examples for every endpoint are in [docs/API_REFERENCE.md](docs/API_REFERENCE.md).

## Memory plugin

This project was built with the **claude-mem** memory plugin for Claude Code, so decisions, pitfalls and run commands survive between chat sessions and a new session can continue without pasting the project context again.

**How it was used here:**

- claude-mem's automatic capture hooks are **blocked by Claude Code's default plugin security policy** on this machine, so there is **no automatic capture**. The memory worker is **started manually** before a session that needs it.
- Durable facts were saved **explicitly** with `save_memory` under the project name `homework-2`: the stack and endpoint map, classification rules, XML and CSV import pitfalls, test and coverage lessons, benchmark findings, code review findings, and a pre-review checklist. There are currently **29 entries** for this project. Superseded entries say so in their titles, for example "supersedes #19".
- A new session recalls them with search, then timeline, then fetching the selected observations. The recall in a fresh session is captured in the `memory-04-recall-new-session-*` screenshots.
- The plugin indexes every project on the machine. Anything published from it (docs, exports, screenshots) must show **only homework-2 entries**, with no other project names, absolute paths or usernames.

**Evidence:** screenshots in [docs/screenshots/](docs/screenshots/):

| Files | Shows |
|---|---|
| `memory-01-plugin-*` | The plugin installed and active |
| `memory-02-entries-*`, `memory-03-entries-update-*`, `memory-05-update-after-p4-*` | Entries being added and updated as the work progressed |
| `memory-04-recall-new-session-*` | Recall in a new session |
| `memory-06-all-entries-*` | The full list of homework-2 entries |

The setup steps (installing the plugin, starting the worker, the explicit-save workflow, the privacy rules) are in [docs/memory-setup.md](docs/memory-setup.md). The homework-2 entries are listed in [docs/memory-export.md](docs/memory-export.md).

## Documentation

| Document | Audience | Written by | Contents |
|---|---|---|---|
| [README.md](README.md) | Developers | Sonnet 5.5 | This file: overview, setup, run, test, structure, limitations |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Technical leads | Opus 5.5 | Architecture and sequence diagrams, components, design trade-offs, security and performance analysis, code review outcomes |
| [docs/API_REFERENCE.md](docs/API_REFERENCE.md) | API consumers | Haiku 5.5 | Every endpoint with real request and response examples, data model, error codes, cURL for each |
| [docs/TESTING_GUIDE.md](docs/TESTING_GUIDE.md) | QA engineers | Sonnet 5.5 | Test pyramid, how to run the suites, fixtures, manual UI checklist including XSS, benchmark table |
| [docs/memory-setup.md](docs/memory-setup.md) | Teammates reproducing the AI workflow | Haiku 5.5 | Memory plugin setup: install (EBUSY retry, Bun and `BUN_PATH`), manual worker start, keyword-only search, explicit saves, new-session recall, privacy rules |
| [docs/memory-export.md](docs/memory-export.md) | Anyone reviewing the AI workflow | Haiku 5.5 | Sanitized copy of the 29 homework-2 memory entries, with superseded entries marked. Not a deliverable document: it is an export of the memory itself |

`docs/PLAN.md` (the approved implementation plan with decisions and acceptance criteria) and `CLAUDE.md` (context for AI sessions) are working files and are not part of the five deliverable documents. Models were chosen per document type as described in the plan.

## Known limitations

These are known and accepted for this version.

**Classification**

- **Priority-only override records category `other` in the history.** When a ticket is created with only `priority` set by hand and auto-classified, the manual history entry shows `category: "other"`, because the category had not been decided at that moment. The ticket itself ends up with the correct category. Anyone reading `classification_history` can mistake that entry for a real category choice.
- **Access wording sets priority only, not category.** Phrases such as "can't access", "cannot access" and "cant access" all match the **urgent priority** keywords. They do not add to the `account_access` category, which has no such keyword. "I cannot access my account" is therefore classified as category `other` with priority `urgent` (confidence 0.2) unless the text also contains a category keyword such as "login" or "password".
- **Negation is not handled.** "This is not urgent" still matches the keyword "urgent" and becomes priority `urgent`. The same applies to every keyword.
- **It is a keyword classifier.** There is no semantic understanding, and the confidence is a heuristic score, not a probability. Keyword tables need maintenance as new wording appears.

**Platform**

- **No authentication or authorization.** Anyone who can reach the server can read and change every ticket. History records what changed, not who changed it.
- **No rate limiting.** Repeated large imports are a cheap way to slow the server down, because an import runs without yielding to other requests.
- **In-memory storage only.** All data is lost when the server restarts, and only one process can run.

**Performance at scale**

- `GET /tickets` copies every stored ticket on each request, so list requests slow down as the number of tickets grows. This is fine at the 5,000 tickets covered by the benchmarks.
- `classification_history` grows with every decision and is never trimmed.

More detail, and the order in which these would be addressed, is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) (sections 7, 8 and 10).

## AI Decisions Log

Where the AI's output was accepted, changed or caught as wrong, and who caught it. Screenshots are in [docs/screenshots/](docs/screenshots/).

| # | Phase | What happened | Outcome | Why it matters |
|---|---|---|---|---|
| 1 | Plan (Plan mode) | The first plan missed front-end XSS, the memory plugin's real constraints on this machine, and a test proving route order | 🔄 **I changed the plan** before approving it (`ai-02-*`) | Ticket text comes from customers and imported files; rules decided up front were followed in every phase |
| 2 | Memory setup | claude-mem's hooks are skipped by the default plugin security policy and its worker could not find Bun on Windows | 🔧 **Fixed the setup, did not bypass the policy**: Bun + `BUN_PATH`, manual worker start, explicit `save_memory` | Memory still works across sessions, and the security control stays on |
| 3 | P1–P3 | The AI ran **mutation checks** (deliberately breaking the code) after each phase; in P3, 3 of 13 mutants survived and each pointed at a weak test | ✅ Weak tests fixed | Coverage alone would have hidden them |
| 4 | P3 import | The plan said `processEntities:false` for XML; the AI showed it would corrupt `&lt;b&gt;` and that the library's own validator **accepts** a DOCTYPE | 🔄 **AI changed the plan with evidence**; the up-front DOCTYPE/ENTITY rejection became the real XXE defence | Decisions are tested, not assumed |
| 5 | P4 classifier | Measuring the classifier showed the keyword `account` matched "accounting" | 🐛 Keyword removed | Found by measurement, not by reading the rules |
| 6 | P4 classifier | The AI called its own 97/97 accuracy check **"partly circular"**: it wrote both the samples and the rules | 📝 Recorded as a limitation | Honest about what a test proves |
| 7 | New session | A fresh chat restored the project from memory only, then compared it with `PLAN.md` and `git log` and found the progress entry outdated | ✅ Memory updated (`memory-04-*`, `memory-05-*`) | Memory is checked, not trusted blindly |
| 8 | P5 front-end | **I reported a mobile overflow bug** from a headless-Edge screenshot. The AI reproduced it, proved headless Edge can't go below ~504 px, refused to change working CSS or write a misleading `fix:` commit, and added a layout check that also asserts the real viewport width | 🙅 **AI rejected my bug report with evidence** (`ai-09-*`) | The best example of verifying instead of obeying |
| 9 | P5 front-end | A real bug from the same review: import-table headers broke mid-word at 390 px (`overflow-wrap: anywhere` inherited from `body`) | 🐛 Fixed, and `check:layout` now fails on broken words | — |
| 10 | P6–P7 tests | 1,000 creates took 8.7 s; the AI found Node's `fetch` added ~4 ms per request, not the server | ✅ Benchmarks use a keep-alive `node:http` client | Benchmarks measure the server, not the client |
| 11 | Code review (Opus) | 13 real problems, most confirmed by a probe: deep XML nesting → 500, non-UTF-8 CSV stored as `Jos� Mu�oz`, no length limits, no CSP, `CORS_ORIGIN` planned but missing | ✅ Fixed; **11 of 16 new tests fail on the old code** (`ai-12-*`) | Proves each regression test checks its fix |
| 12 | Docs (Haiku, Sonnet) | While writing docs from real runs the AI found two classifier quirks (priority-only override records `other`; "cannot access" sets priority but no category) and corrected my wording of the second | 📝 Documented in *Known limitations* | Docs written from real output, not from memory |
| 13 | Commit | **My `sed` edit corrupted all 156 lines of `PLAN.md`** (`\|` is alternation in sed). The AI refused to commit it | 🙅 **AI stopped my mistake** (`ai-18-*`); I restored the file from HEAD and redid the one-line change | A human error caught by the agent |

## Context-Model-Prompt Log

Model choice followed `docs/PLAN.md` §6: **Opus** for cross-cutting reasoning and security-sensitive work, **Sonnet** for well-specified implementation, **Haiku** for mechanical, high-volume writing that can be checked against real output.

| Phase / document | Context provided | Model | Prompt (summary) | Result |
|---|---|---|---|---|
| Plan | `TASKS.md` | Opus 5.5 (Plan mode) | Tech Lead plan: deliverables, ambiguities with decisions, architecture, pitfalls, phases with acceptance criteria, model per phase | `docs/PLAN.md`, `CLAUDE.md`; 3 corrections from me |
| P0 Scaffold | `PLAN.md`, `CLAUDE.md` | Sonnet 5.5 | Implement P0, run acceptance checks, stop | App factory, health route, error envelope |
| P1 Validation | + memory | Sonnet 5.5 | Validate every field, collect all errors, ≥9 tests | 22 tests, mutation-checked |
| P2 CRUD | + memory | Sonnet 5.5 | CRUD, filters, `resolved_at`, PUT merge, ≥11 tests | 21 API tests |
| P3 Import | + memory | Opus 5.5 | CSV/JSON/XML, 201/207/422/400/413, safe XML, fixtures 50/20/30 | XXE defence revised with evidence |
| P4 Classification | + memory | Opus 5.5 | Classifier, confidence formula with a worked example, override, history | 17 tests, 21/21 mutants caught |
| Memory recall | **memory only** (no `TASKS.md`/`PLAN.md`) | Opus 5.5 | New session: restore the project from claude-mem, then compare with the plan | Recall + outdated entries found |
| P5 Front-end | memory + `PLAN.md` | Sonnet 5.5 | Plain HTML/CSS/JS UI, `textContent` only, XSS fixture, 375 px | UI + `check:layout` |
| P6–P7 Tests | memory + `PLAN.md` | Sonnet 5.5 | Bring tests to the required counts, integration + performance with budgets | 109 tests, 99.6 % lines |
| Code review | code + `PLAN.md` + `CLAUDE.md` | Opus 5.5 | Strict senior review, severity table, fix real problems only | 13 fixes, 125 tests |
| `docs/ARCHITECTURE.md` | code, `PLAN.md`, review findings | Opus 5.5 | Architecture + sequence diagrams, trade-offs, security, performance | 3 Mermaid diagrams |
| `docs/API_REFERENCE.md` | running server, tests | Haiku 5.5 | Every endpoint with examples from a real run and cURL | 9 endpoints verified live |
| `docs/TESTING_GUIDE.md` | tests, fixtures, benchmarks | Sonnet 5.5 | Test pyramid, how to run, fixtures, manual UI checklist, benchmark table | Measured numbers |
| `README.md` | code, docs | Sonnet 5.5 | Developer README, Memory plugin, Documentation table, Known limitations | This file |
| `docs/memory-setup.md` | memory, setup history | Haiku 5.5 | Reproducible memory setup and a sanitized export | Setup guide + export |

## Lessons Learned

**What worked**

- **Context-Model-Prompt as a habit.** A small prompt per phase, a stable context (`PLAN.md`, `CLAUDE.md`, memory) and a deliberate model choice gave consistent results across eight phases and several sessions.
- **Correcting the plan, not the code.** Three corrections before approval (XSS, memory constraints, route-order test) were followed everywhere afterwards without repeating them.
- **"Run the acceptance checks, show me the results, then stop."** Every phase ended with evidence and a commit, so each step was small enough to review.
- **Mutation checks.** Deliberately breaking the code proved that tests catch real bugs; coverage alone would have hidden several weak tests.
- **Persistent memory.** 29 entries saved during the work let a fresh session continue from P5 without re-pasting context. Some lessons (CRLF line counts, coverage only counting loaded files, `fetch` overhead) exist only in memory, not in the plan.
- **Matching the model to the task.** Opus earned its cost on the plan, XML security and the code review; Haiku was enough for the API reference because every example was verified against a running server.

**What did not work**

- **The memory plugin needed real setup work.** Its hooks are blocked by the default plugin security policy, the worker could not find Bun on Windows, semantic search needs `uvx`, and entries cannot be edited or deleted from chat — only superseded. One entry landed under the wrong project because the project name was omitted.
- **My own checks were wrong twice.** A headless-Edge screenshot produced a fake mobile overflow bug, and a `sed` command corrupted `PLAN.md`. Both times the agent caught it — but only because it verified before acting.
- **Green tests are not the whole picture.** A keyword classifier evaluated on samples written by the same AI proves the wiring, not real-world accuracy.

**What I would do differently**

- Start the memory worker and save the first entries before planning, and always pass the project name explicitly.
- Use the project's own tooling (`check:layout --shots`) for screenshots from the start instead of ad-hoc browser commands.
- Ask for the code review earlier, after P3 rather than after P7: the import bugs it found (deep XML nesting, non-UTF-8 files) would have been cheaper to fix then.
- Never edit files with regex tools when a literal replacement is enough.
