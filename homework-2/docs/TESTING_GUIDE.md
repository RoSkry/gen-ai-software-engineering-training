# Testing Guide

**Audience:** QA engineers testing the Support Tickets system, by running the automated suite and by hand.
**Related:** [API_REFERENCE.md](API_REFERENCE.md) for expected request and response shapes, [ARCHITECTURE.md](ARCHITECTURE.md) for how the parts fit together.

**How the numbers in this guide were obtained.** Everything below was measured on 2026-11-30 by running the commands in this document on the current code (Windows, Node 24). Test counts, coverage and layout results are exact. Benchmark times depend on the machine, so use them as a baseline for comparison, not as a requirement.

## 1. At a glance

| | |
|---|---|
| Automated tests | **125**, all passing (36 suites, about 1.3 s) |
| Coverage of `src/**` | **99.56%** lines, **98.20%** branches, **100%** functions (threshold: 85% each) |
| Layout check | **20 of 20** passed (5 phone widths × 4 views) |
| Test runner | Node's built-in `node:test`, plus `supertest` for in-process HTTP |
| Requirements | Node.js 22 or newer. `npm install` once. The layout check also needs Microsoft Edge or Google Chrome. |

## 2. Test pyramid

```mermaid
flowchart TB
  subgraph Manual["Manual and browser (few, slow, human judgement)"]
    M1["UI checklist (section 6)<br/>XSS fixture, responsive, error states"]
    M2["npm run check:layout<br/>20 checks in a real browser"]
  end
  subgraph Real["Real server over HTTP: 14 tests"]
    R1["test_integration.js: 8<br/>lifecycle, import + classify, 25 concurrent requests,<br/>combined filter, error path"]
    R2["test_performance.js: 6<br/>benchmarks with time budgets"]
  end
  subgraph Api["In-process HTTP with supertest: about 90 tests"]
    A1["test_ticket_api.js: 41<br/>CRUD, filters, route order, upload limits, HTTP edge cases, XSS stored as data"]
    A2["test_import_csv.js: 12 / test_import_json.js: 7 / test_import_xml.js: 8<br/>each parser plus its failure modes"]
    A3["test_categorization.js, endpoint sections<br/>auto-classify, override, force, import flag"]
  end
  subgraph Unit["Unit: pure functions, no HTTP: about 35 tests"]
    U1["test_ticket_model.js: 24<br/>validation, limits, server-owned fields, shared schema"]
    U2["test_categorization.js, classifier sections<br/>categories, priorities, confidence, repro signals"]
  end
  Unit --> Api --> Real --> Manual
```

The wide base is cheap and runs in about a second. The narrow top is slower and needs a person or a browser. The in-process and unit counts are approximate because `test_categorization.js` (19 tests) contains both kinds. The counts per file are exact:

| File | Tests | Required minimum | What it covers |
|---|---:|---:|---|
| [tests/test_ticket_api.js](../tests/test_ticket_api.js) | 41 | 11 | Endpoints, filters, PUT merge rules, **route order** (`/tickets/import` and `/:id/auto-classify` are not captured by `/:id`), upload transport and limits, HTTP edge cases, XSS payloads stored verbatim, the UI's static files, the memory store |
| [tests/test_ticket_model.js](../tests/test_ticket_model.js) | 24 | 9 | Every validation rule and bound, server-generated fields, shared schema module, and a guard test that imports every `src/` file so coverage cannot silently skip one |
| [tests/test_categorization.js](../tests/test_categorization.js) | 19 | 10 | Each category and priority, confidence formula, `bug_report` vs `technical_issue`, `/auto-classify`, manual override and `force`, the `auto_classify` flag |
| [tests/test_import_csv.js](../tests/test_import_csv.js) | 12 | 6 | Quoting, multi-line fields, BOM, CRLF, header errors, line numbers, UTF-8 and delimiter errors |
| [tests/test_import_xml.js](../tests/test_import_xml.js) | 8 | 5 | Valid XML, entities, DOCTYPE/XXE rejection, malformed input, deep nesting |
| [tests/test_import_json.js](../tests/test_import_json.js) | 7 | 5 | Array and `{tickets: [...]}` forms, malformed JSON, per-record flags |
| [tests/test_integration.js](../tests/test_integration.js) | 8 | 5 | Full lifecycle, import + classify, concurrency, combined filter, error path |
| [tests/test_performance.js](../tests/test_performance.js) | 6 | 5 | Six benchmarks with explicit time budgets (section 7) |
| **Total** | **125** | 56 | |

The required counts are minimums. Extra tests were added for the code review fixes. Of the 16 tests added then, 11 were checked to **fail** on the code before the fixes.

## 3. Running the automated tests

Run everything from the `homework-2/` folder. Run `npm install` once first.

### `npm test`

```bash
npm test
```

Runs `node --test "tests/test_*.js"`. Expect `ℹ tests 125`, `ℹ pass 125`, `ℹ fail 0`. The suite builds a fresh in-memory app for each test, so tests do not depend on each other and need no database, no running server and no network. Use the following to run a single file or a single test by name:

```bash
node --test tests/test_ticket_api.js
node --test --test-name-pattern="route order" tests/test_ticket_api.js
```

Note that `tests/test_*.js` must be quoted or passed as a glob to `node --test`. Node's default file discovery does **not** match `tests/test_x.js`.

### `npm run test:coverage`

```bash
npm run test:coverage
```

Runs the same tests with Node's built-in coverage on `src/**` (excluding `src/server.js`, a 3-line bootstrap) and **fails if lines, branches or functions drop below 85%**. Measured result:

| Metric | Result | Threshold |
|---|---:|---:|
| Lines | 99.56% | 85% |
| Branches | 98.20% | 85% |
| Functions | 100.00% | 85% |

Every file is at 100% lines except `src/parsers/xml.js` (95.83%, lines 82–85: the safety net for a parser stack overflow that the depth check normally prevents) and `src/services/ticketService.js` (99.13%, lines 206–207). What the numbers mean:

- Coverage only counts files that a test loads. `test_ticket_model.js` has a guard test that imports every `src/` module, so a new file cannot disappear from the report.
- Public browser code (`public/`) is **not** in the coverage figure. It is covered by `check:layout` and the manual checklist.
- Do not judge performance from a coverage run. Instrumentation slows requests: the "create 1,000 tickets" benchmark took 360 ms with coverage and about 245 ms without.

### `npm run check:layout`

```bash
npm run check:layout
```

Drives a real browser (Edge or Chrome, found automatically) over the DevTools protocol against a temporary copy of the app with the sample files loaded. It is **not** part of `npm test`. It checks, for **list, detail, form and import** views at **320, 360, 375, 390 and 414 px**:

1. The page does not scroll horizontally.
2. `window.innerWidth` equals the requested width, so the check cannot silently run at a different size.
3. No word in the import error table is broken across lines.
4. The hostile fixture [tests/fixtures/xss_ticket.json](../tests/fixtures/xss_ticket.json) becomes literal text: no `<img>`, no extra `<script>`, no `on*` attribute, and the subject is shown as written.

Expected output ends with `All 20 checks passed (320, 360, 375, 390, 414px x list, detail, form, import).` Exit code `0` means pass, `1` means an overflow or XSS failure, `2` means no browser was found or the check could not run.

Useful options:

```bash
npm run check:layout -- --widths=375,390             # other widths
npm run check:layout -- --shots=out/phone            # save a PNG per view and width
npm run check:layout -- --url=http://localhost:3000  # test an already running server
BROWSER="/path/to/chrome" npm run check:layout       # browser not found automatically
```

**Taking phone screenshots:** use `--shots` (or Playwright/CDP viewport emulation). Do **not** use `msedge --headless --window-size=390,844`. Headless Edge will not go narrower than about 504 px, so it lays the page out at 504 px and crops the image to 390 px. That looks like an overflow bug, but it is not one.

## 4. Test data (fixtures)

All fixtures are in [tests/fixtures/](../tests/fixtures/). They are **generated** by `npm run samples` (a seeded, deterministic script at [scripts/generate-samples.js](../scripts/generate-samples.js)). Do not edit them by hand. Change the generator and regenerate.

The "Result" column was produced by importing each file against the app (`POST /tickets/import`). It is the behaviour the tests assert.

### Valid samples

| File | Contents | Result |
|---|---|---|
| `sample_tickets.csv` | 50 tickets. Covers every category, priority, status, source and device. Some quoted multi-line fields (so the file has more than 50 lines). | **201**, 50 of 50 |
| `sample_tickets.json` | 20 tickets, as an array | **201**, 20 of 20 |
| `sample_tickets.xml` | 30 tickets | **201**, 30 of 30 |

Importing all three gives 100 tickets, which is a good data set for manual UI testing.

### Invalid and hostile files

| File | Purpose | Result |
|---|---|---|
| `invalid_records.csv` | 5 rows, 2 valid and 3 invalid | **207**, 2 stored, 3 failed |
| `invalid_records.json` | 6 records, 2 valid and 4 invalid | **207**, 2 stored, 4 failed |
| `invalid_records.xml` | 4 records, 2 valid and 2 invalid | **207**, 2 stored, 2 failed |
| `all_invalid.json` | 3 records, none valid | **422**, 0 stored |
| `malformed.csv` | Unclosed quote | **400** `MALFORMED_FILE` (reports the line) |
| `malformed.json` | Not valid JSON | **400** `MALFORMED_FILE` |
| `malformed.xml` | Not well-formed XML | **400** `MALFORMED_FILE` (reports line and column) |
| `xxe.xml` | Contains a DOCTYPE with an entity (XXE / entity-expansion attempt) | **400** `XML_DTD_FORBIDDEN` |
| `empty.csv` | Empty file | **400** `EMPTY_FILE` |
| `header_only.csv` | Header row, no records | **400** `NO_RECORDS` |
| `unsupported.txt` | Format cannot be detected | **400** `UNSUPPORTED_FORMAT` |
| `xss_ticket.json` | One valid ticket whose subject, description, name and tags contain `<script>` and `<img onerror>` payloads | **201**, and the UI must show the payloads as plain text |

Per-record errors in a 207 or 422 response list `index` (starting at 0), `line` (CSV and XML) and `field`. See [API_REFERENCE.md](API_REFERENCE.md#post-ticketsimport).

**To test an import without the UI:**

```bash
curl -s -w "\nHTTP %{http_code}\n" -F "file=@tests/fixtures/invalid_records.csv" http://localhost:3000/tickets/import
```

## 5. Starting the app for manual testing

```bash
npm start            # http://localhost:3000 (set PORT to change it)
```

Data is stored in memory only. **Restarting the server clears every ticket**, so reload the sample files after a restart. This is also the quickest way to get back to a clean state between test runs.

## 6. Manual UI test checklist

Open `http://localhost:3000`. Start with an empty server, then follow the sections in order. Mark each item pass or fail, and note the browser and the viewport width. Tick **Auto-classify** where a step says so. (On the create form it is ticked by default.)

### 6.1 Empty state and import

- [ ] The list shows "No tickets yet. Import a file or create one.", not a blank screen or an error.
- [ ] **Import** opens a dialog. Clicking **Import** with no file selected shows "Choose a file to import."
- [ ] Import `sample_tickets.csv`: the summary shows total 50, successful 50, failed 0. After closing, the list shows 50 tickets and the count is correct.
- [ ] Import `sample_tickets.json` (20) and `sample_tickets.xml` (30). The count becomes 100.
- [ ] Import `invalid_records.csv`: the summary shows 2 successful and 3 failed, and the error table lists the row index, line and a field message for each failed row. The 2 valid rows appear in the list.
- [ ] Import `all_invalid.json`: failures are shown as a result (nothing is stored), not as a crash.
- [ ] Import `malformed.csv`, `malformed.json`, `malformed.xml`, `empty.csv` and `unsupported.txt`: each shows a readable error message, and the list does not change.
- [ ] Import `xxe.xml`: rejected with a message about DOCTYPE/ENTITY.
- [ ] With **Auto-classify imported tickets** ticked, import a file and confirm tickets show a classification in their detail view. Values already in the file (category, priority) are kept.

### 6.2 List, filters and search

- [ ] Each of **Category**, **Priority** and **Status** filters narrows the list, and the count matches.
- [ ] Combine **Category** and **Priority**. Only tickets matching both appear (AND, not OR).
- [ ] **Search** finds text in the subject and in the description, ignoring case.
- [ ] **Reset filters** restores the full list.
- [ ] A filter combination with no results shows "No tickets match these filters.", not an empty gap.
- [ ] Newest tickets are listed first.

### 6.3 Create and edit

- [ ] **New ticket** opens the form. Submitting it empty shows an inline message on every required field and sends nothing.
- [ ] Each rule is enforced in the form: invalid email, subject over 200 characters, description under 10 or over 2,000 characters (the character counter updates), more than 20 tags, a tag over 100 characters.
- [ ] A valid ticket is created, a success message appears, and the ticket opens in the detail view.
- [ ] With **Auto-classify after creating** ticked, the detail view shows a category, a priority, a confidence between 0 and 1, the reasoning and the keywords found.
- [ ] **Edit** loads the current values. **Save changes** with an invalid value shows inline errors. A valid change updates the list and the detail.
- [ ] Setting the status to `resolved` shows a resolved time. Setting it back to `new` clears it.
- [ ] If the server is stopped, creating a ticket shows a clear "cannot reach the server" message, and nothing is lost from the form.

### 6.4 Classification

Create these tickets with **Auto-classify** ticked and check the result:

| Subject / description | Expected category | Expected priority |
|---|---|---|
| "Cannot log in" / "I forgot my password and the login page rejects it." | `account_access` | `medium` |
| "Charged twice" / "I was charged twice for the same invoice this month." | `billing_question` | `medium` |
| "Please add dark mode" / "It would be great to have a dark mode option." | `feature_request` | `medium` |
| "App crashes" / "The app shows an error and crashes whenever I press save." | `technical_issue` | `medium` |
| "Crash on save" / "Steps to reproduce: 1. Open a form 2. Press save. Expected a saved form, actual crash." | `bug_report` | `medium` |
| "Hello" / "Just saying hello to the support team today." | `other` (confidence 0.2) | `medium` |
| "Production down" / "This is critical, we cannot access anything." | `other` (no category keyword matches, confidence 0.2) | `urgent` |

- [ ] **Override:** change a ticket's priority by hand with **Edit**, then press **Auto-classify**. The priority is *not* overwritten, and the result says some fields were skipped.
- [ ] **Force:** tick **Overwrite manual values** and press **Auto-classify** again. Both fields now follow the classifier.
- [ ] The history in the detail view grows by one entry per decision.
- [ ] While classifying, the button shows "Classifying…" and cannot be pressed twice.

### 6.5 Delete

- [ ] **Delete** shows a browser confirmation ("Delete ticket "…"? This cannot be undone."). Cancelling keeps the ticket. Confirming removes it from the list and closes the detail view.

### 6.6 XSS check (security-critical)

The fixture contains `<script>alert(1)</script>` and `<img src=x onerror=alert(1)>` in the subject, description, customer name and tags.

1. Import `tests/fixtures/xss_ticket.json` (or `POST` it as a single ticket).
2. Find the ticket "`<script>alert(1)</script> Profile page broken`" in the list.

- [ ] **No alert dialog appears**, at any point in this section.
- [ ] The list row shows the subject as literal text, including the `<script>` characters.
- [ ] The detail view shows the subject, description, customer name and both tags as literal text.
- [ ] The **Edit** form shows the same values as literal text in the inputs, and saving without changes does not alter them.
- [ ] No broken-image icon appears anywhere. In the browser's developer tools (Elements tab), searching for `<img` finds no element created from the ticket data.
- [ ] Import a CSV or JSON file in which the hostile payload makes the record *invalid* (for example a bad email). The error table shows the text as literal text, with no alert and no image.
- [ ] In the developer tools Network tab, every response has a `Content-Security-Policy` header. The Console shows no CSP violations during normal use.

If any payload executes or renders as an element, it is a **blocker** defect. `npm run check:layout` automates the main assertions, so a failure there means the same thing.

### 6.7 Responsive and accessibility

- [ ] At 375 px wide (browser device toolbar), the list, detail, form and import dialog have no horizontal scrollbar and no clipped buttons. The import error table stays readable and words are not split mid-word.
- [ ] At desktop width, the list and the detail are shown side by side.
- [ ] The whole flow (filter, open a ticket, edit, import) works with the keyboard only. Focus is visible, dialogs can be closed with Esc, and "Skip to tickets" works.
- [ ] Switching the operating system to dark mode gives a readable page.

## 7. Performance benchmarks

[tests/test_performance.js](../tests/test_performance.js) starts the app on a real HTTP port and times each scenario with `performance.now()`. Each scenario has a time budget, and the test **fails if the budget is exceeded**. The budgets are in one `BUDGET` constant in that file and have generous headroom so slow machines do not cause false failures.

Run it on its own, without coverage (instrumentation would slow the numbers):

```bash
node --test tests/test_performance.js
```

It prints a summary table at the end. The values below are the **mean of three consecutive runs** on the same machine (the range is in the last column).

| Scenario | What is measured | Mean | Range (3 runs) | Budget | Headroom |
|---|---|---:|---:|---:|---:|
| Create 1,000 tickets | 1,000 sequential `POST /tickets` over HTTP, keep-alive | 244 ms | 234–259 ms | 3,000 ms | 12× |
| Classify 1,000 texts | 1,000 calls to the pure classifier | 10 ms | 10–11 ms | 500 ms | 49× |
| Filter 5,000 tickets | 20 `GET /tickets` with category + priority + status filters over 5,000 stored tickets | 250 ms | 248–253 ms | 5,000 ms | 20× |
| Import 50-row CSV | One multipart upload of `sample_tickets.csv` | 21 ms | 20–22 ms | 1,000 ms | 48× |
| 50 concurrent reads | 50 simultaneous `GET /tickets` | 53 ms | 51–54 ms | 2,000 ms | 38× |
| Import 2,000-record JSON | One upload of a generated 2,000-record JSON file | 48 ms | 46–50 ms | 3,000 ms | 62× |

(The headroom column is the budget divided by the mean.)

How to read and use these:

- **Derived figures:** about 0.24 ms per ticket created over HTTP, about 0.01 ms per classification, and about 12 ms per filtered request at 5,000 tickets (250 ms for 20 requests).
- **A failing benchmark means something got much slower.** Do not raise a budget to make a run pass. First find out why it was slow. A single slow run on a busy machine is more likely noise than a regression: run it again.
- **Timings use a keep-alive `node:http` client.** `fetch` adds about 4 ms per request on Windows whatever the endpoint, so timing with it would mostly measure the client.
- **Filtering cost grows with the number of tickets.** `GET /tickets` copies every ticket before filtering. This is fine at 5,000 tickets, and is the first thing to look at if list requests become slow with far more data (see [ARCHITECTURE.md](ARCHITECTURE.md), section 8).
- The concurrency test in `test_integration.js` (25 simultaneous creates and reads) also checks that **no ticket is lost** and every id is unique. It is a correctness test, not a timing test.

## 8. Reporting a defect

Include:

1. What you did (the steps, or the exact `curl` command and file name).
2. What you expected and what happened (status code, body, screenshot).
3. The browser and viewport width for UI problems.
4. Whether it also happens after restarting the server (data is in memory, so a restart is a clean state).
5. For anything involving a displayed script, image or alert: mark it as a security defect.

Before reporting a UI layout problem, run `npm run check:layout`. If it passes at the same width, check that the screenshot was taken with emulation and not with `--window-size` (see section 3).
