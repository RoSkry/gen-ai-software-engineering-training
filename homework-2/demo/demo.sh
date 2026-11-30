#!/usr/bin/env bash
# Walkthrough of every endpoint with curl. Prints each HTTP status, then a table of
# request -> expected -> actual. Exit code 0 when every status matches, 1 otherwise.
#
#   bash demo/demo.sh                              # against http://localhost:3000
#   BASE=http://localhost:4000 bash demo/demo.sh   # another address
#
# Start the app first (npm start, or bash demo/run.sh). It can run against a fresh or a
# populated server: only statuses are checked, never ticket counts. Every run adds the three
# sample files again, so the data grows by 100 tickets per run (restart the app to reset).
set -u
cd "$(dirname "$0")/.."

BASE="${BASE:-http://localhost:3000}"
FIX=tests/fixtures
JSON='Content-Type: application/json'
BODY="$(mktemp)"
trap 'rm -f "$BODY"' EXIT

command -v curl >/dev/null || { echo "error: curl is required" >&2; exit 1; }
curl -s -m 3 "$BASE/health" >/dev/null \
  || { echo "error: no app answering at $BASE. Start it with: npm start (or bash demo/run.sh)" >&2; exit 1; }

PASS=0
FAIL=0
ROWS=()

# step "label" EXPECTED_STATUS curl-args...   (the response body is kept in $BODY)
step() {
  local label=$1 expected=$2 status mark
  shift 2
  status=$(curl -s -o "$BODY" -w '%{http_code}' "$@") || status=000
  if [ "$status" = "$expected" ]; then mark=ok; PASS=$((PASS + 1)); else mark=FAIL; FAIL=$((FAIL + 1)); fi
  printf '%-4s %s -> %s (expected %s)\n' "$mark" "$label" "$status" "$expected"
  ROWS+=("$label|$expected|$status|$mark")
}

note() { printf '       %s\n' "$*"; }
id_from_body() { grep -o '"id":"[^"]*"' "$BODY" | head -1 | cut -d'"' -f4; }
first_match() { grep -o "$1" "$BODY" | head -1; }
import_note() { note "$(first_match '"total":[0-9]*,"successful":[0-9]*,"failed":[0-9]*' || true)"; }
error_note() { note "$(first_match '"code":"[A-Z_]*"' || true)"; }

TICKET_PLAIN='{"customer_id":"C-2001","customer_email":"dana@example.com","customer_name":"Dana Whitfield","subject":"Invoice shows the wrong amount","description":"The invoice for November charges me twice for the same subscription.","tags":["billing"],"metadata":{"source":"email"}}'
TICKET_CLASSIFIED='{"customer_id":"C-2002","customer_email":"ana@example.com","customer_name":"Ana Ruiz","subject":"Cannot log in after password reset","description":"I reset my password yesterday but the login page keeps rejecting it with an error.","priority":"high","tags":["login","2fa"],"metadata":{"source":"web_form","browser":"Chrome 120","device_type":"desktop"}}'
TICKET_INVALID='{"customer_email":"nope","subject":"","tags":[]}'

echo "Support Tickets demo against $BASE"
echo

echo "== Health"
step "GET /health" 200 "$BASE/health"

echo "== Create"
step "POST /tickets (plain)" 201 -X POST "$BASE/tickets" -H "$JSON" -d "$TICKET_PLAIN"
ID_PLAIN=$(id_from_body)
note "id: ${ID_PLAIN:-none}"
step "POST /tickets?auto_classify=true (priority set by hand)" 201 -X POST "$BASE/tickets?auto_classify=true" -H "$JSON" -d "$TICKET_CLASSIFIED"
ID_CLASSIFIED=$(id_from_body)
note "id: ${ID_CLASSIFIED:-none}"
note "$(first_match '"category":"[a-z_]*","priority":"[a-z]*"' || true)"
step "POST /tickets (invalid body)" 400 -X POST "$BASE/tickets" -H "$JSON" -d "$TICKET_INVALID"
error_note

echo "== Bulk import of the sample files (multipart, field 'file')"
step "POST /tickets/import sample_tickets.csv (50)" 201 -F "file=@$FIX/sample_tickets.csv" "$BASE/tickets/import"
import_note
step "POST /tickets/import sample_tickets.json (20)" 201 -F "file=@$FIX/sample_tickets.json" "$BASE/tickets/import"
import_note
step "POST /tickets/import sample_tickets.xml (30)" 201 -F "file=@$FIX/sample_tickets.xml" "$BASE/tickets/import"
import_note

echo "== List and filters"
step "GET /tickets" 200 "$BASE/tickets"
step "GET /tickets?category=billing_question&priority=medium" 200 "$BASE/tickets?category=billing_question&priority=medium"
step "GET /tickets?status=new&q=login&limit=5" 200 "$BASE/tickets?status=new&q=login&limit=5"
step "GET /tickets?tag=billing" 200 "$BASE/tickets?tag=billing"
step "GET /tickets?priority=critical (invalid enum)" 400 "$BASE/tickets?priority=critical"
error_note

echo "== Read and update"
step "GET /tickets/:id" 200 "$BASE/tickets/${ID_PLAIN:-missing}"
step "PUT /tickets/:id (status resolved, assigned_to)" 200 -X PUT "$BASE/tickets/${ID_PLAIN:-missing}" -H "$JSON" \
  -d '{"status":"resolved","assigned_to":"agent-7"}'
note "$(first_match '"status":"[a-z_]*"' || true)"
step "PUT /tickets/:id (unknown field)" 400 -X PUT "$BASE/tickets/${ID_PLAIN:-missing}" -H "$JSON" -d '{"foo":1}'
error_note

echo "== Classification"
step "POST /tickets/:id/auto-classify (manual priority kept)" 200 -X POST "$BASE/tickets/${ID_CLASSIFIED:-missing}/auto-classify"
note "$(first_match '"applied":[a-z]*' || true), $(first_match '"skipped_fields":\[[^]]*\]' || true)"
step "POST /tickets/:id/auto-classify?force=true" 200 -X POST "$BASE/tickets/${ID_CLASSIFIED:-missing}/auto-classify?force=true"
note "$(first_match '"applied":[a-z]*' || true), $(first_match '"applied_fields":\[[^]]*\]' || true)"
step "GET /tickets/:id/classifications (history)" 200 "$BASE/tickets/${ID_CLASSIFIED:-missing}/classifications"

echo "== Delete and not found"
step "DELETE /tickets/:id" 204 -X DELETE "$BASE/tickets/${ID_PLAIN:-missing}"
step "GET /tickets/:id (after delete)" 404 "$BASE/tickets/${ID_PLAIN:-missing}"
step "GET /tickets/not-a-uuid" 404 "$BASE/tickets/not-a-uuid"

echo "== Import: partial success, nothing valid, and files that are rejected"
step "POST /tickets/import invalid_records.csv (some valid)" 207 -F "file=@$FIX/invalid_records.csv" "$BASE/tickets/import"
import_note
step "POST /tickets/import all_invalid.json (none valid)" 422 -F "file=@$FIX/all_invalid.json" "$BASE/tickets/import"
import_note
step "POST /tickets/import malformed.xml" 400 -F "file=@$FIX/malformed.xml" "$BASE/tickets/import"
error_note
step "POST /tickets/import xxe.xml (DOCTYPE rejected)" 400 -F "file=@$FIX/xxe.xml" "$BASE/tickets/import"
error_note

echo
printf '%-62s %-9s %-7s %s\n' "REQUEST" "EXPECTED" "ACTUAL" "RESULT"
printf '%-62s %-9s %-7s %s\n' "--------------------------------------------------------------" "---------" "-------" "------"
for row in "${ROWS[@]}"; do
  IFS='|' read -r label expected actual mark <<<"$row"
  printf '%-62s %-9s %-7s %s\n' "$label" "$expected" "$actual" "$mark"
done
echo
echo "$PASS of $((PASS + FAIL)) statuses as expected"
[ "$FAIL" -eq 0 ]
