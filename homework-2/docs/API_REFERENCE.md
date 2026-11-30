# API Reference

**Audience:** developers and integrators calling the Support Tickets API.
**Base URL:** `http://localhost:3000` (set `PORT` to change it). All bodies are JSON unless noted. Every response carries `Content-Security-Policy`, `X-Content-Type-Options: nosniff` and `X-Frame-Options: DENY`.

**How the examples were produced.** The server was started with `node src/server.js` and every example below was sent to it with `curl`. Responses are copied from that run. Where a response was too long to show in full, it is marked `…`. Ids, timestamps and `created_ids` are the values from that run and will differ on your machine. The suite (`npm test`, 125 tests) passes on the same code.

**Not verified live:** the 415 for an unsupported JSON charset. It is covered by the code and tests, but no example was captured in this run.

## Contents

- [Conventions](#conventions)
- [Data model](#data-model)
- [Error envelope and codes](#error-envelope-and-codes)
- [Endpoints](#endpoints)
  - [Health](#get-health) · [Create](#post-tickets) · [List](#get-tickets) · [Get](#get-ticketsid) · [Update](#put-ticketsid) · [Delete](#delete-ticketsid)
  - [Auto-classify](#post-ticketsidauto-classify) · [Classification history](#get-ticketsidclassifications) · [Bulk import](#post-ticketsimport)
- [Import file formats](#import-file-formats)

---

## Conventions

| Topic | Rule |
|---|---|
| Content type | Send `Content-Type: application/json` for every JSON endpoint. A non-empty body with another type is `415`. A bodiless request is fine. |
| Ids | UUID v4 strings. A malformed id (not a UUID) returns `404`, never `400`. |
| Timestamps | ISO 8601 UTC, for example `2026-11-30T09:22:09.621Z`. |
| Server-owned fields | `id`, `created_at`, `updated_at`, `resolved_at`, `classification`, `classification_history` are set by the server. Client values are ignored (on import too). Sending an unknown field to `POST` or `PUT` is `400`. |
| Booleans in query strings | `true`, `false`, `1` or `0`. Any other value is `400`. |
| Empty query values | `?category=` means "no filter". |
| Defaults | `category` `other`, `priority` `medium`, `status` `new`, `tags` `[]`, `assigned_to` `null`, `metadata.source` `api`. |

## Data model

### Ticket

```json
{
  "id": "6303f778-0860-4a79-b631-dea56b0ad60d",
  "customer_id": "C-1042",
  "customer_email": "ana@example.com",
  "customer_name": "Ana Ruiz",
  "subject": "Cannot log in after password reset",
  "description": "I reset my password yesterday but the login page keeps rejecting it with an error.",
  "category": "account_access",
  "priority": "high",
  "status": "new",
  "created_at": "2026-11-30T09:22:09.621Z",
  "updated_at": "2026-11-30T09:22:09.621Z",
  "resolved_at": null,
  "assigned_to": null,
  "tags": ["login", "2fa"],
  "metadata": { "source": "web_form", "browser": "Chrome 120", "device_type": "desktop" },
  "classification": { "...": "see Classification below" },
  "classification_history": [ { "...": "one entry per decision" } ]
}
```

### Fields

| Field | Type | Required | Rules |
|---|---|---|---|
| `customer_id` | string | yes | 1–100 characters |
| `customer_email` | string | yes | a valid email address, at most 254 characters |
| `customer_name` | string | yes | 1–200 characters |
| `subject` | string | yes | 1–200 characters |
| `description` | string | yes | 10–2000 characters |
| `category` | enum | no | `account_access`, `technical_issue`, `billing_question`, `feature_request`, `bug_report`, `other` (default `other`) |
| `priority` | enum | no | `urgent`, `high`, `medium`, `low` (default `medium`) |
| `status` | enum | no | `new`, `in_progress`, `waiting_customer`, `resolved`, `closed` (default `new`) |
| `assigned_to` | string or null | no | 1–100 characters |
| `tags` | string array | no | at most 20 tags, each 1–100 characters |
| `metadata.source` | enum | no | `web_form`, `email`, `api`, `chat`, `phone` (default `api`) |
| `metadata.browser` | string | no | 1–200 characters |
| `metadata.device_type` | enum | no | `desktop`, `mobile`, `tablet` |

Lengths are measured after trimming whitespace. All field errors are returned together, not only the first.

### Classification

Present on a ticket once it has been classified, either automatically or by hand. `null` otherwise.

| Field | Type | Meaning |
|---|---|---|
| `category`, `priority` | enum | The value the ticket currently has. |
| `confidence` | number 0–1, or `null` | Auto: `round(0.6·share + 0.4·min(1, top/4), 2)`. Manual: `null`. No keyword match: `0.2`. |
| `reasoning` | string | Human-readable explanation of the decision. |
| `keywords_found` | string array | Keywords that drove the category and priority. |
| `source` | `auto` or `manual` | Who made the latest decision. |
| `manual_override` | boolean | `true` when at least one field was set by hand. |
| `overridden_fields` | `category` and/or `priority` | Fields that auto-classification will not overwrite unless forced. |
| `classified_at` | timestamp | When the latest decision was made. |

`classification_history` is an array of decision entries, oldest first. Each entry has `classified_at`, `source`, `category`, `priority`, `confidence`, `reasoning`, `keywords_found`, `applied_fields`, `skipped_fields` and `forced`.

## Error envelope and codes

Every error has the same shape:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Ticket validation failed",
    "details": [ { "field": "customer_email", "message": "must be a valid email" } ]
  }
}
```

`details` is present only when there is field-level information. Each detail has `field` and `message`. Imports add `index` (the record's position, starting at 0) and, for CSV and XML, `line` (the line where the record starts).

| HTTP | Code | When |
|---|---|---|
| 400 | `VALIDATION_ERROR` | A ticket or query value is invalid. Details list every field. |
| 400 | `MALFORMED_BODY` | The JSON body does not parse. |
| 400 | `BAD_REQUEST` | Other client errors from Express, for example a malformed `%`-escape in the URL. |
| 400 | `MALFORMED_FILE` | An import file cannot be read: bad CSV/XML/JSON syntax, a bad CSV header, or an XML root other than `<tickets>`. |
| 400 | `NO_RECORDS` | The import file is well-formed but has no ticket records. |
| 400 | `EMPTY_FILE` | The import file is empty or whitespace only. |
| 400 | `INVALID_ENCODING` | The import file is not valid UTF-8. |
| 400 | `XML_DTD_FORBIDDEN` | The XML contains `<!DOCTYPE` or `<!ENTITY`. |
| 400 | `UNSUPPORTED_FORMAT` | The format cannot be determined, or `?format=` is not `csv`, `json` or `xml`. |
| 400 | `NO_FILE` | The import request has neither a multipart `file` nor a raw body. |
| 400 | `UNEXPECTED_FILE` | More than one file, or a file in a different field. |
| 400 | `MALFORMED_MULTIPART` | The multipart body is damaged. |
| 404 | `NOT_FOUND` | Unknown route, unknown ticket, or a non-UUID id. |
| 413 | `PAYLOAD_TOO_LARGE` | A JSON body over 1 MB, or an import over 5 MB. |
| 413 | `TOO_MANY_RECORDS` | An import with more than 10,000 records. |
| 415 | `UNSUPPORTED_MEDIA_TYPE` | A non-empty body that is not `application/json` on a JSON endpoint, or an unsupported charset. |
| 422 | (import summary) | No record in the import was valid. The body is the import summary, not an error envelope. |
| 500 | `INTERNAL_ERROR` | A bug on the server. The message is generic; the details are logged server-side. |

---

## Endpoints

### GET /health

Liveness check.

```bash
curl -s http://localhost:3000/health
```

```
HTTP/1.1 200 OK
{"status":"ok"}
```

---

### POST /tickets

Create a ticket. Explicit `category` or `priority` values are recorded as a manual override.

**Query:** `auto_classify` (optional boolean). Classify the ticket on creation. A boolean `auto_classify` in the body takes precedence.

**Request body:** the ticket fields in the table above (required fields, plus any optional ones).

```bash
curl -s -i -X POST "http://localhost:3000/tickets?auto_classify=true" \
  -H "Content-Type: application/json" \
  -d '{
    "customer_id": "C-1042",
    "customer_email": "ana@example.com",
    "customer_name": "Ana Ruiz",
    "subject": "Cannot log in after password reset",
    "description": "I reset my password yesterday but the login page keeps rejecting it with an error.",
    "priority": "high",
    "tags": ["login", "2fa"],
    "metadata": { "source": "web_form", "browser": "Chrome 120", "device_type": "desktop" }
  }'
```

**Response 201 Created** (`Location: /tickets/6303f778-0860-4a79-b631-dea56b0ad60d`):

```json
{
  "id": "6303f778-0860-4a79-b631-dea56b0ad60d",
  "customer_id": "C-1042",
  "customer_email": "ana@example.com",
  "customer_name": "Ana Ruiz",
  "subject": "Cannot log in after password reset",
  "description": "I reset my password yesterday but the login page keeps rejecting it with an error.",
  "category": "account_access",
  "priority": "high",
  "status": "new",
  "created_at": "2026-11-30T09:22:09.621Z",
  "updated_at": "2026-11-30T09:22:09.621Z",
  "resolved_at": null,
  "assigned_to": null,
  "tags": ["login", "2fa"],
  "metadata": { "source": "web_form", "browser": "Chrome 120", "device_type": "desktop" },
  "classification": {
    "category": "account_access",
    "priority": "medium",
    "confidence": 0.88,
    "reasoning": "Category \"account_access\" scored 4 of 5 keyword points (login, log in, password). No priority keywords found, so priority defaults to \"medium\". Confidence 0.88.",
    "keywords_found": ["login", "log in", "password"],
    "source": "auto",
    "manual_override": true,
    "overridden_fields": ["priority"],
    "classified_at": "2026-11-30T09:22:09.621Z"
  },
  "classification_history": [
    {
      "classified_at": "2026-11-30T09:22:09.621Z",
      "source": "manual",
      "category": "other",
      "priority": "high",
      "confidence": null,
      "reasoning": "Set manually on create: priority. Auto-classification will not overwrite priority unless forced.",
      "keywords_found": [],
      "applied_fields": ["priority"],
      "skipped_fields": [],
      "forced": false
    },
    {
      "classified_at": "2026-11-30T09:22:09.621Z",
      "source": "auto",
      "category": "account_access",
      "priority": "medium",
      "confidence": 0.88,
      "reasoning": "Category \"account_access\" scored 4 of 5 keyword points (login, log in, password). No priority keywords found, so priority defaults to \"medium\". Confidence 0.88.",
      "keywords_found": ["login", "log in", "password"],
      "applied_fields": ["category"],
      "skipped_fields": ["priority"],
      "forced": false
    }
  ]
}
```

Note how `priority` stays `high`. The request set it by hand, so the automatic result of `medium` was recorded but not applied.

**Response 400 VALIDATION_ERROR** (invalid body, all errors at once):

```bash
curl -s -X POST http://localhost:3000/tickets -H "Content-Type: application/json" \
  -d '{"customer_email":"nope","subject":"","tags":[],"auto_classify":"maybe"}'
```

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Ticket validation failed",
    "details": [
      { "field": "auto_classify", "message": "must be a boolean" },
      { "field": "customer_id", "message": "is required" },
      { "field": "customer_name", "message": "is required" },
      { "field": "description", "message": "is required" },
      { "field": "subject", "message": "must be 1-200 characters" },
      { "field": "customer_email", "message": "must be a valid email" }
    ]
  }
}
```

**Response 400 MALFORMED_BODY:** `curl -s -X POST http://localhost:3000/tickets -H "Content-Type: application/json" -d '{bad'`

```json
{ "error": { "code": "MALFORMED_BODY", "message": "Request body is not valid JSON" } }
```

**Response 415:** `curl -s -X POST http://localhost:3000/tickets -H "Content-Type: text/plain" --data 'hello'`

```json
{ "error": { "code": "UNSUPPORTED_MEDIA_TYPE", "message": "Send the request body as application/json" } }
```

---

### GET /tickets

List tickets, newest first (ties broken by id). Every filter is optional. Filters combine with AND.

**Query parameters**

| Name | Type | Notes |
|---|---|---|
| `category` | enum | Exact match. |
| `priority` | enum | Exact match. |
| `status` | enum | Exact match. |
| `assigned_to` | string | Exact match. |
| `customer_id` | string | Exact match. |
| `tag` | string | Case-insensitive match against any tag. |
| `q` | string | Case-insensitive substring of `subject` or `description`. |
| `limit` | integer ≥ 1 | Optional page size. |
| `offset` | integer ≥ 0 | Optional. Default `0`. |

The response header `X-Total-Count` gives the number of matches **before** `limit` and `offset` are applied.

```bash
curl -s -i "http://localhost:3000/tickets?q=crash&limit=1"
```

```
HTTP/1.1 200 OK
X-Total-Count: 1
Content-Type: application/json; charset=utf-8

[{"id":"495a5e03-5f44-4fb6-b3af-d3b43334af5d","customer_id":"C-300","customer_email":"jo@example.com","customer_name":"Jo Kim","subject":"App crashes on save","description":"The app crashes with an error each time I press save on a form.","category":"other","priority":"medium","status":"new","created_at":"2026-11-30T09:22:26.599Z","updated_at":"2026-11-30T09:22:26.599Z","resolved_at":null,"assigned_to":null,"tags":["crash"],"metadata":{"source":"email","device_type":"mobile"},"classification":null,"classification_history":[]}]
```

Other examples from the same run:

```bash
curl -s "http://localhost:3000/tickets?tag=CRASH"
# → the same ticket: tags match case-insensitively
```

```bash
curl -s "http://localhost:3000/tickets?priority=critical"
```

```json
{ "error": { "code": "VALIDATION_ERROR", "message": "Invalid query parameters", "details": [ { "field": "priority", "message": "must be one of: urgent, high, medium, low" } ] } }
```

---

### GET /tickets/:id

Get one ticket. The shape is the same as the create response.

```bash
curl -s http://localhost:3000/tickets/6303f778-0860-4a79-b631-dea56b0ad60d
```

```json
{ "id": "6303f778-0860-4a79-b631-dea56b0ad60d", "...": "full ticket, as shown under POST /tickets" }
```

After the ticket was deleted:

```json
{ "error": { "code": "NOT_FOUND", "message": "Ticket not found: 6303f778-0860-4a79-b631-dea56b0ad60d" } }
```

A non-UUID id is also `404`, with the id echoed back:

```bash
curl -s http://localhost:3000/tickets/import
```

```json
{ "error": { "code": "NOT_FOUND", "message": "Ticket not found: import" } }
```

---

### PUT /tickets/:id

Partial update. The provided fields are merged over the stored ticket. The merged ticket is then re-validated as a whole. Nothing is saved unless everything is valid.

- Setting `category` or `priority` records a manual override for that field.
- Setting `status` to `resolved` or `closed` sets `resolved_at` (kept on `resolved` → `closed`). Any other status clears it.
- `metadata` is merged key by key.
- Unknown fields are `400`. Sending `{}` returns the ticket unchanged.

```bash
curl -s -X PUT http://localhost:3000/tickets/6303f778-0860-4a79-b631-dea56b0ad60d \
  -H "Content-Type: application/json" \
  -d '{"status":"resolved","assigned_to":"agent-7"}'
```

```json
{
  "id": "6303f778-0860-4a79-b631-dea56b0ad60d",
  "...": "…",
  "status": "resolved",
  "assigned_to": "agent-7",
  "updated_at": "…"
}
```

`…` marks fields trimmed from this example. The response is the full ticket.

```bash
curl -s -X PUT http://localhost:3000/tickets/6303f778-0860-4a79-b631-dea56b0ad60d \
  -H "Content-Type: application/json" -d '{"foo":1}'
```

```json
{ "error": { "code": "VALIDATION_ERROR", "message": "Ticket validation failed", "details": [ { "field": "foo", "message": "is not a known ticket field" } ] } }
```

Updating an unknown id returns `404 NOT_FOUND` (`Ticket not found: <id>`).

---

### DELETE /tickets/:id

```bash
curl -s -o /dev/null -w "%{http_code}\n" -X DELETE http://localhost:3000/tickets/6303f778-0860-4a79-b631-dea56b0ad60d
```

```
204
```

An unknown id returns `404 NOT_FOUND`. A `204` response has no body.

---

### POST /tickets/:id/auto-classify

Run the classifier on an existing ticket. Fields set by hand are **skipped** unless `force=true`.

**Query:** `force` (optional boolean). Apply the result to every field and clear the manual override.

**Response 200:** the classifier result, plus the updated ticket.

```bash
curl -s -X POST http://localhost:3000/tickets/6303f778-0860-4a79-b631-dea56b0ad60d/auto-classify
```

```json
{
  "category": "account_access",
  "priority": "medium",
  "confidence": 0.88,
  "reasoning": "Category \"account_access\" scored 4 of 5 keyword points (login, log in, password). No priority keywords found, so priority defaults to \"medium\". Confidence 0.88.",
  "keywords_found": ["login", "log in", "password"],
  "scores": { "account_access": 4, "technical_issue": 1, "billing_question": 0, "feature_request": 0, "bug_report": 0 },
  "applied": false,
  "applied_fields": ["category"],
  "skipped_fields": ["priority"],
  "ticket": { "id": "6303f778-0860-4a79-b631-dea56b0ad60d", "...": "…" }
}
```

`applied` is `true` only when nothing was skipped.

With `force=true`:

```bash
curl -s -X POST "http://localhost:3000/tickets/6303f778-0860-4a79-b631-dea56b0ad60d/auto-classify?force=true"
```

```json
{ "category": "account_access", "priority": "medium", "applied": true, "applied_fields": ["category", "priority"], "skipped_fields": [], "...": "…" }
```

(Response trimmed to the fields that changed. The full body has the same keys as the response above.)

---

### GET /tickets/:id/classifications

The classification record and its full history.

```bash
curl -s http://localhost:3000/tickets/6303f778-0860-4a79-b631-dea56b0ad60d/classifications
```

```json
{
  "ticket_id": "6303f778-0860-4a79-b631-dea56b0ad60d",
  "classification": {
    "category": "account_access",
    "priority": "medium",
    "confidence": 0.88,
    "source": "auto",
    "manual_override": false,
    "overridden_fields": [],
    "...": "…"
  },
  "history": [ { "source": "manual", "...": "…" }, { "source": "auto", "...": "…" } ]
}
```

(Response trimmed. `history` has the same entries as `classification_history` on the ticket.)

---

### POST /tickets/import

Bulk import from a file. Valid records are stored even when others fail. There is no all-or-nothing behaviour.

**Input:** either

- a `multipart/form-data` request with the file in field **`file`** (one file, at most 5 MB), or
- a raw body with `Content-Type: text/csv`, `application/json` or `application/xml`.

**Format detection:** `?format=csv|json|xml` first, then the file extension (`.csv`, `.json`, `.xml`), then the `Content-Type`.

**Query:**

| Name | Notes |
|---|---|
| `format` | `csv`, `json` or `xml`. Overrides detection. |
| `auto_classify` | Boolean. Classify every stored record. Values in the file (`category`, `priority`) still win. |

**Status codes**

| Status | Meaning |
|---|---|
| 201 | Every record was valid and stored. |
| 207 | Some records were stored and some failed. Read `errors`. |
| 422 | No record was valid. Nothing was stored. |
| 400 | The file could not be read at all (see the error table). Nothing was stored. |
| 413 | The file or body is over 5 MB, or there are over 10,000 records. |

**Summary body** (201, 207 and 422 all return it):

```json
{
  "format": "csv",
  "total": 2,
  "successful": 1,
  "failed": 1,
  "created_ids": ["5f01980d-de8e-4a18-ad7b-6d14eeb4547e"],
  "errors": [
    { "index": 1, "line": 3, "field": "description", "message": "must be 10-2000 characters" },
    { "index": 1, "line": 3, "field": "customer_email", "message": "must be a valid email" }
  ]
}
```

`index` is the record's position in the file (starting at 0). `line` is the file line where the record starts, and appears for CSV and XML only.

**Example: partial success (207).** The CSV used here:

```csv
customer_id,customer_email,customer_name,subject,description,category,priority,tags
C-200,lee@example.com,Lee Park,Invoice shows wrong amount,The charge on my invoice is double what I expected this month.,,,billing;refund
C-201,not-an-email,Sam Ortiz,Bad row,Short,,,
```

```bash
curl -s -w "\nHTTP %{http_code}\n" -F "file=@mixed.csv" http://localhost:3000/tickets/import
```

```json
{"format":"csv","total":2,"successful":1,"failed":1,"created_ids":["5f01980d-de8e-4a18-ad7b-6d14eeb4547e"],"errors":[{"index":1,"line":3,"field":"description","message":"must be 10-2000 characters"},{"index":1,"line":3,"field":"customer_email","message":"must be a valid email"}]}
HTTP 207
```

**Example: JSON, multipart (201).**

```bash
curl -s -w "\nHTTP %{http_code}\n" -F "file=@ok.json" http://localhost:3000/tickets/import
```

```json
{"format":"json","total":1,"successful":1,"failed":0,"created_ids":["495a5e03-5f44-4fb6-b3af-d3b43334af5d"],"errors":[]}
HTTP 201
```

**Example: XML, raw body (201).**

```bash
curl -s -w "\nHTTP %{http_code}\n" -X POST http://localhost:3000/tickets/import \
  -H "Content-Type: application/xml" --data-binary @ok.xml
```

```json
{"format":"xml","total":1,"successful":1,"failed":0,"created_ids":["50bee332-e6f6-4539-bce9-c7474b6f4661"],"errors":[]}
HTTP 201
```

**Example: every record invalid (422).** The header is valid, but the one row fails:

```csv
customer_id,customer_email,customer_name,subject,description
C-1,nope,A,,
```

```json
{"format":"csv","total":1,"successful":0,"failed":1,"created_ids":[],"errors":[{"index":0,"line":2,"field":"subject","message":"is required"},{"index":0,"line":2,"field":"description","message":"is required"},{"index":0,"line":2,"field":"customer_email","message":"must be a valid email"}]}
HTTP 422
```

**Example: `auto_classify` on import (201).**

```bash
curl -s -w "\nHTTP %{http_code}\n" -F "file=@ac.csv" "http://localhost:3000/tickets/import?auto_classify=true"
```

```json
{"format":"csv","total":1,"successful":1,"failed":0,"created_ids":["02749b53-5407-4d45-bbd6-98eadea2c4a6"],"errors":[]}
HTTP 201
```

The stored ticket from this file (`GET /tickets?customer_id=C-500`) has `category` `billing_question`, `priority` `medium`, and `classification.source` `auto` with `confidence` `0.9`.

**Example: file-level errors (400).** Each returns an error envelope, and nothing is stored:

```bash
# XML with a DOCTYPE
printf '<!DOCTYPE t [<!ENTITY x "y">]><tickets><ticket/></tickets>' | \
  curl -s -w "\nHTTP %{http_code}\n" -X POST http://localhost:3000/tickets/import \
  -H "Content-Type: application/xml" --data-binary @-
```

```json
{"error":{"code":"XML_DTD_FORBIDDEN","message":"XML must not contain a DOCTYPE or ENTITY declaration"}}
HTTP 400
```

```bash
# Latin-1 CSV ("Excel ANSI")
curl -s -w "\nHTTP %{http_code}\n" -F "file=@latin.csv" http://localhost:3000/tickets/import
```

```json
{"error":{"code":"INVALID_ENCODING","message":"The file is not valid UTF-8. Save it as UTF-8 (in Excel: \"CSV UTF-8 (Comma delimited)\") and upload it again."}}
HTTP 400
```

```bash
# Extension and ?format both unknown
curl -s -w "\nHTTP %{http_code}\n" -F "file=@mixed.csv;filename=data.txt" "http://localhost:3000/tickets/import?format=txt"
```

```json
{"error":{"code":"UNSUPPORTED_FORMAT","message":"format must be one of: csv, json, xml"}}
HTTP 400
```

```bash
# No file at all
curl -s -w "\nHTTP %{http_code}\n" -X POST http://localhost:3000/tickets/import
```

```json
{"error":{"code":"NO_FILE","message":"Upload a file in multipart form field \"file\", or send the file as the request body"}}
HTTP 400
```

A CSV whose header lacks a required column (`customer_email`, `customer_name`, `description`) is a file-level `400 MALFORMED_FILE`, not a `422`. Every row would fail for the same reason, so the header is checked first and the message names each missing column.

**Example: too large (413).** A 6 MB body:

```bash
curl -s -w "\nHTTP %{http_code}\n" -X POST "http://localhost:3000/tickets/import?format=csv" \
  -H "Content-Type: text/csv" --data-binary @big.txt
```

```json
{"error":{"code":"PAYLOAD_TOO_LARGE","message":"Request body is too large"}}
HTTP 413
```

The message here comes from the raw-body parser. A multipart upload over the limit returns the more specific message `File is larger than 5242880 bytes` (also verified):

```json
{"error":{"code":"PAYLOAD_TOO_LARGE","message":"File is larger than 5242880 bytes"}}
```

---

## Import file formats

### CSV

- Header row required. Column order is free. Names are case-insensitive.
- Required columns: `customer_id`, `customer_email`, `customer_name`, `subject`, `description`.
- Optional columns: `category`, `priority`, `status`, `assigned_to`, `tags`, `metadata_source`, `metadata_browser`, `metadata_device_type`. Also accepted: `id`, `created_at`, `updated_at`, `resolved_at`, which are then ignored.
- `tags` is one column, separated by semicolons (`login;2fa`).
- Empty cells are omitted, so the default applies.
- Quoted fields may contain commas, quotes and newlines (RFC 4180).
- The file must be UTF-8. A byte order mark is accepted.
- A semicolon-separated file gets a message that names the delimiter.

```csv
customer_id,customer_email,customer_name,subject,description,priority,tags,metadata_source
C-1,a@example.com,Ann,Login fails,"I cannot log in.
The page shows a password error.",high,login;2fa,web_form
```

### JSON

Either an array of tickets, or an object with a `tickets` array:

```json
{ "tickets": [ { "customer_id": "C-300", "customer_email": "jo@example.com", "customer_name": "Jo Kim", "subject": "App crashes on save", "description": "The app crashes with an error each time I press save on a form.", "tags": ["crash"], "metadata": { "source": "email", "device_type": "mobile" } } ] }
```

An `auto_classify` key inside a record is an unknown field (`400` for that record). Use the query flag instead.

### XML

```xml
<tickets>
  <ticket>
    <customer_id>C-400</customer_id>
    <customer_email>max@example.com</customer_email>
    <customer_name>Max Lund</customer_name>
    <subject>Please add dark mode</subject>
    <description>It would be great to have a dark mode option for the dashboard.</description>
    <tags><tag>ui</tag></tags>
    <metadata><source>web_form</source><device_type>desktop</device_type></metadata>
  </ticket>
</tickets>
```

- The root element must be `<tickets>`.
- `DOCTYPE` and `ENTITY` declarations are rejected (`XML_DTD_FORBIDDEN`).
- Only the built-in entities (`&lt;`, `&amp;`, …) and numeric references are decoded.
- Nesting deeper than 32 levels is `400 MALFORMED_FILE`.
- Errors report `line` and `column`.
