#!/usr/bin/env bash
set -euo pipefail

# Ships new PowerMTA accounting-log files to ip-warmup's ingestion API.
#
# Run via cron ON THE PMTA BOX ITSELF (80.87.206.93 today, any future
# server2/server3/... the same way) - NOT deployed by ip-warmup's own
# redeploy.sh, since this runs on a different physical machine. Copy this
# file to the PMTA box by hand (e.g. /usr/local/bin/pmta-log-shipper.sh)
# and add a cron entry, e.g. every minute:
#
#   * * * * * PMTA_LOG_INGEST_URL=https://warmup.amazonhomepicks.com/api/ingest/pmta-log \
#              PMTA_LOG_INGEST_KEY=<same value as the app PMTA_LOG_INGEST_KEY env var> \
#              /usr/local/bin/pmta-log-shipper.sh >> /var/log/pmta-log-shipper.log 2>&1
#
# Pure bash + curl, deliberately - no python3/jq assumed to be installed.
#
# Safe to re-run/retry: tracks a per-directory cursor file (last shipped
# filename - the accounting files are named with an increasing timestamp,
# e.g. b-2026-10-25-2246.csv, so lexicographic order = chronological
# order) and never re-ships a file it has already sent; the ingestion
# endpoint also de-duplicates by content hash as a second safety net.
#
# Always skips the single newest file in each directory, since PowerMTA
# rotates every 20s (move-interval) and that file may still be open/being
# written to - see /etc/pmta/parameters/pmta_accounting.conf.

INGEST_URL="${PMTA_LOG_INGEST_URL:?Set PMTA_LOG_INGEST_URL, e.g. https://warmup.amazonhomepicks.com/api/ingest/pmta-log}"
INGEST_KEY="${PMTA_LOG_INGEST_KEY:?Set PMTA_LOG_INGEST_KEY to match the apps env var}"
STATE_DIR="${PMTA_LOG_SHIPPER_STATE_DIR:-/var/lib/pmta-log-shipper}"
mkdir -p "$STATE_DIR"

# Escapes one line for embedding as a JSON string value (backslash and
# double-quote; these accounting lines are already single physical lines,
# so no embedded raw newlines to worry about).
json_escape_line() {
  local s=$1
  s=${s//\\/\\\\}
  s=${s//\"/\\\"}
  printf '%s' "$s"
}

ship_file() {
  local source="$1" path="$2"
  [ -s "$path" ] || return 0

  local body='{"source":"'"$source"'","lines":['
  local first=1
  local line_num=0
  while IFS= read -r line || [ -n "$line" ]; do
    line_num=$((line_num + 1))
    [ "$line_num" -eq 1 ] && continue # PowerMTA writes a CSV header line at the top of every rotated file
    line=${line%$'\r'}
    [ -z "$line" ] && continue
    if [ "$first" -eq 1 ]; then first=0; else body+=','; fi
    body+='"'"$(json_escape_line "$line")"'"'
  done < "$path"
  body+=']}'

  # Nothing but a header/blank lines in this file - nothing to send, still a success.
  [ "$first" -eq 1 ] && return 0

  local response http_code
  response=$(curl -sS -o /tmp/pmta-log-shipper-response.$$ -w '%{http_code}' -X POST \
    -H "Content-Type: application/json" \
    -H "x-ingest-key: $INGEST_KEY" \
    --data-binary "$body" \
    "$INGEST_URL")
  http_code=$response

  if [[ "$http_code" != 2* ]]; then
    echo "FAILED to ship $path (HTTP $http_code): $(cat /tmp/pmta-log-shipper-response.$$ 2>/dev/null)" >&2
    rm -f /tmp/pmta-log-shipper-response.$$
    return 1
  fi

  echo "shipped $path (HTTP $http_code): $(cat /tmp/pmta-log-shipper-response.$$ 2>/dev/null)"
  rm -f /tmp/pmta-log-shipper-response.$$
  return 0
}

ship_dir() {
  local source="$1" dir="$2"
  local cursor_file="$STATE_DIR/${source}.cursor"
  local last_shipped=""
  [ -f "$cursor_file" ] && last_shipped=$(cat "$cursor_file")

  mapfile -t files < <(find "$dir" -maxdepth 1 -name '*.csv' -type f -printf '%f\n' 2>/dev/null | sort)
  local count=${#files[@]}
  [ "$count" -le 1 ] && return 0
  local newest="${files[$((count - 1))]}"

  for f in "${files[@]}"; do
    [ "$f" = "$newest" ] && continue
    if [ -n "$last_shipped" ] && [[ ! "$f" > "$last_shipped" ]]; then
      continue
    fi

    # Only advance the cursor on success - a failure stops this directory
    # here for this run, so the same file is retried (in order) next time,
    # instead of silently skipping unshipped data.
    if ship_file "$source" "$dir/$f"; then
      echo "$f" > "$cursor_file"
    else
      return 1
    fi
  done
}

ship_dir bounces   /etc/pmta/bounces || true
ship_dir delivered /etc/pmta/delivered || true
ship_dir deffered  /etc/pmta/deffered || true
