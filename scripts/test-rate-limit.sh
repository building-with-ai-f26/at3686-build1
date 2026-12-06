#!/bin/bash
# Shows the community function's rate limits returning HTTP 429 (Build 5 evidence).
# Usage: bash scripts/test-rate-limit.sh visitor   # per-visitor limit (20 watch syncs/hour)
#        bash scripts/test-rate-limit.sh ip        # per-IP limit (600 requests/hour)
#        bash scripts/test-rate-limit.sh explain   # AI brief per-IP limit (120 requests/hour)
#
# Every request is an EMPTY watchlist sync ("tickers": []), so no data is written;
# only rate-limit counters move (deleted after a day).
# WARNING for "ip": it uses up this network's hourly allowance, so community
# features stop working for everyone on the same network until the hour ends.
# Run it off campus (home Wi-Fi or a phone hotspot), never on NYU Wi-Fi.
# "explain" sends INVALID briefs ({}), which the function refuses (400) after
# counting them, so no AI call is made and nothing is spent; it uses up this
# network's hourly AI-brief allowance (the brief hides until the hour ends).
set -u
cd "$(git rev-parse --show-toplevel)" || exit 2
MODE="${1:-visitor}"
URL=$(node -e 'import("./docs/app/config.js").then(({ COMMUNITY }) => console.log(COMMUNITY.url))')
KEY=$(node -e 'import("./docs/app/config.js").then(({ COMMUNITY }) => console.log(COMMUNITY.publicKey))')
if [ -z "$URL" ]; then echo "Set COMMUNITY.url in docs/app/config.js first."; exit 2; fi
ENDPOINT="$URL/functions/v1/community/watch"
ORIGIN="https://building-with-ai-f26.github.io"
HEADERS=$(mktemp)

call() { # $1 = visitor id; prints the HTTP status
  curl -s -o /dev/null -D "$HEADERS" -w "%{http_code}" -X POST "$ENDPOINT" \
    -H "Content-Type: application/json" -H "Origin: $ORIGIN" -H "apikey: $KEY" \
    --data "{\"visitor_id\":\"$1\",\"tickers\":[]}"
}
new_id() { uuidgen | tr 'A-Z' 'a-z'; }
retry_after() { grep -i '^retry-after:' "$HEADERS" | tr -d '\r' | awk '{print $2}'; }

echo "== Rate-limit test ($MODE) against $ENDPOINT =="
if [ "$MODE" = "visitor" ]; then
  id=$(new_id); ok=0; limited=0; codes=""
  for i in $(seq 1 25); do
    code=$(call "$id"); codes="$codes $code"
    if [ "$code" = "200" ]; then ok=$((ok + 1)); elif [ "$code" = "429" ]; then limited=$((limited + 1)); ra=$(retry_after); fi
  done
  echo "Status codes:$codes"
  echo "200 x $ok, 429 x $limited (Retry-After: ${ra:-n/a} s)"
  echo "Expected: 200 x 20, then 429 x 5 (per-visitor limit: 20 watch syncs per hour)."
  [ "$ok" -eq 20 ] && [ "$limited" -eq 5 ] && echo "RESULT: PASS" || { echo "RESULT: FAIL"; exit 1; }
elif [ "$MODE" = "ip" ]; then
  echo "Sending up to 650 requests, each with a new random visitor ID…"
  for i in $(seq 1 650); do
    code=$(call "$(new_id)")
    if [ "$code" = "429" ]; then
      echo "First 429 on request $i (Retry-After: $(retry_after) s)."
      echo "Expected: a 429 by request 601 (per-IP limit: 600 requests per hour; other traffic from this IP this hour counts too)."
      [ "$i" -le 601 ] && echo "RESULT: PASS" || { echo "RESULT: FAIL"; exit 1; }
      exit 0
    elif [ "$code" != "200" ]; then echo "Unexpected HTTP $code on request $i"; exit 1; fi
    [ $((i % 100)) -eq 0 ] && echo "  $i requests: all 200 so far"
  done
  echo "RESULT: FAIL (no 429 after 650 requests)"; exit 1
elif [ "$MODE" = "explain" ]; then
  EXPLAIN="$URL/functions/v1/explain"
  echo "Sending up to 130 invalid brief requests to $EXPLAIN…"
  for i in $(seq 1 130); do
    code=$(curl -s -o /dev/null -D "$HEADERS" -w "%{http_code}" -X POST "$EXPLAIN" \
      -H "Content-Type: application/json" -H "Origin: $ORIGIN" -H "apikey: $KEY" --data '{}')
    if [ "$code" = "429" ]; then
      echo "First 429 on request $i (Retry-After: $(retry_after) s)."
      echo "Expected: a 429 by request 121 (per-IP limit: 120 requests per hour; other traffic from this IP this hour counts too)."
      [ "$i" -le 121 ] && echo "RESULT: PASS" || { echo "RESULT: FAIL"; exit 1; }
      exit 0
    elif [ "$code" != "400" ]; then echo "Unexpected HTTP $code on request $i"; exit 1; fi
  done
  echo "RESULT: FAIL (no 429 after 130 requests)"; exit 1
else
  echo "Usage: bash scripts/test-rate-limit.sh visitor|ip|explain"; exit 2
fi
