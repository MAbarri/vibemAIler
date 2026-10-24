#!/usr/bin/env bash
#
# Local dev helper: both vibemAIler and ip-warmup share one Postgres
# role/database (separated by schema - public for vibemAIler, ip_warmup for
# ip-warmup) instead of two separate databases, so their DATABASE_URLs must
# agree on host/port/user/password. Rather than hand-copying those into
# ip-warmup/.env (and risking drift), this derives it from vibemAIler/.env's
# DATABASE_URL automatically. Also keeps each app's OTHER_APP_URL pointed at
# the other's local dev port.
#
# Safe to re-run - only touches DATABASE_URL and OTHER_APP_URL, leaving
# every other key in ip-warmup/.env untouched.
#
#   ./scripts/sync-ip-warmup-env.sh
#
set -euo pipefail

BOLD=$'\033[1m'
GREEN=$'\033[32m'
RED=$'\033[31m'
RESET=$'\033[0m'

log() { echo "${GREEN}==>${RESET} ${BOLD}$*${RESET}"; }
die() { echo "${RED}==> error:${RESET} $*" >&2; exit 1; }

read_env_value() {
  local file="$1" key="$2"
  [[ -f "$file" ]] || return 0
  grep -E "^${key}=" "$file" | tail -n1 | sed -E "s/^${key}=//; s/^\"(.*)\"$/\1/"
}

upsert_env_value() {
  local file="$1" key="$2" value="$3"
  local sed_inplace=(-i)
  [[ "$(uname)" == "Darwin" ]] && sed_inplace=(-i '')
  if [[ -f "$file" ]] && grep -qE "^${key}=" "$file"; then
    sed "${sed_inplace[@]}" -E "s#^${key}=.*#${key}=\"${value}\"#" "$file"
  else
    echo "${key}=\"${value}\"" >> "$file"
  fi
}

# Replaces (or adds) the ?schema=... query parameter on a Postgres URL.
set_url_schema() {
  local url="$1" schema="$2"
  echo "${url%%\?*}?schema=${schema}"
}

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
IP_WARMUP_DIR="$APP_DIR/ip-warmup"

VIBE_ENV="$APP_DIR/.env"
IP_WARMUP_ENV="$IP_WARMUP_DIR/.env"

[[ -f "$VIBE_ENV" ]] || die "No $VIBE_ENV found - copy .env.example to .env and set it up first."
[[ -d "$IP_WARMUP_DIR" ]] || die "No $IP_WARMUP_DIR found."
if [[ ! -f "$IP_WARMUP_ENV" ]]; then
  log "No $IP_WARMUP_ENV yet - copying from .env.example."
  cp "$IP_WARMUP_DIR/.env.example" "$IP_WARMUP_ENV"
fi

VIBE_DATABASE_URL="$(read_env_value "$VIBE_ENV" "DATABASE_URL")"
[[ -n "$VIBE_DATABASE_URL" ]] || die "DATABASE_URL not set in $VIBE_ENV."

IP_WARMUP_DATABASE_URL="$(set_url_schema "$VIBE_DATABASE_URL" "ip_warmup")"
log "Setting ip-warmup DATABASE_URL to the same connection as vibemAIler, schema=ip_warmup..."
upsert_env_value "$IP_WARMUP_ENV" "DATABASE_URL" "$IP_WARMUP_DATABASE_URL"

VIBE_PUBLIC_URL="$(read_env_value "$VIBE_ENV" "PUBLIC_BASE_URL")"
if [[ -n "$VIBE_PUBLIC_URL" ]]; then
  upsert_env_value "$IP_WARMUP_ENV" "OTHER_APP_URL" "$VIBE_PUBLIC_URL"
fi

echo
echo "${GREEN}${BOLD}Done.${RESET} $IP_WARMUP_ENV now points at the same Postgres database as"
echo "vibemAIler, using its own 'ip_warmup' schema. Run migrations against it with:"
echo
echo "  cd ip-warmup && pnpm exec prisma migrate deploy"
