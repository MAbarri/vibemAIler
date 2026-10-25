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
#              PMTA_LOG_INGEST_KEY=<same value as the app's PMTA_LOG_INGEST_KEY env var> \
#              /usr/local/bin/pmta-log-shipper.sh >> /var/log/pmta-log-shipper.log 2>&1
#
# Safe to re-run/retry: tracks a per-directory cursor file (last shipped
# filename - the accounting files are named with an increasing timestamp,
# e.g. b-2026-10-25-2246.csv, so lexicographic order = chronological
# order) and never re-ships a file it's already sent; the ingestion
# endpoint also de-duplicates by content hash as a second safety net.
#
# Always skips the single newest file in each directory, since PowerMTA
# rotates every 20s (move-interval) and that file may still be open/being
# written to - see /etc/pmta/parameters/pmta_accounting.conf.

INGEST_URL="${PMTA_LOG_INGEST_URL:?Set PMTA_LOG_INGEST_URL, e.g. https://warmup.amazonhomepicks.com/api/ingest/pmta-log}"
INGEST_KEY="${PMTA_LOG_INGEST_KEY:?Set PMTA_LOG_INGEST_KEY to match the app's env var}"
STATE_DIR="${PMTA_LOG_SHIPPER_STATE_DIR:-/var/lib/pmta-log-shipper}"
mkdir -p "$STATE_DIR"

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

    local path="$dir/$f"
    if [ -s "$path" ]; then
      python3 - "$source" "$path" "$INGEST_URL" "$INGEST_KEY" <<'PYEOF'
import json, sys, urllib.request

source, path, url, key = sys.argv[1:5]
with open(path, "r", errors="replace") as fh:
    lines = [l.rstrip("\n") for l in fh if l.strip()]
if lines:
    body = json.dumps({"source": source, "lines": lines}).encode()
    req = urllib.request.Request(
        url,
        data=body,
        method="POST",
        headers={"Content-Type": "application/json", "x-ingest-key": key},
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        print(path, resp.status, resp.read().decode())
PYEOF
    fi

    echo "$f" > "$cursor_file"
  done
}

ship_dir bounces   /etc/pmta/bounces
ship_dir delivered /etc/pmta/delivered
ship_dir deffered  /etc/pmta/deffered
