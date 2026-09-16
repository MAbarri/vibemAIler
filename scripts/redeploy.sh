#!/usr/bin/env bash
#
# Redeploys the vibemAIler app after code changes: pulls the latest
# code, reinstalls deps, applies any new Prisma migrations, rebuilds, and
# restarts the systemd service.
#
# Run as root (or via sudo), from inside the repo, after ./scripts/setup.sh
# has already been run once:
#
#   sudo ./scripts/redeploy.sh
#
set -euo pipefail

BOLD=$'\033[1m'
GREEN=$'\033[32m'
RED=$'\033[31m'
RESET=$'\033[0m'

log()  { echo "${GREEN}==>${RESET} ${BOLD}$*${RESET}"; }
die()  { echo "${RED}==> error:${RESET} $*" >&2; exit 1; }

if [[ $EUID -ne 0 ]]; then
  die "Run this as root (e.g. sudo ./scripts/redeploy.sh)."
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
APP_USER="vibemailer"
SERVICE_NAME="vibemailer"

[[ -f "$APP_DIR/prisma/schema.prisma" ]] || die "Couldn't find prisma/schema.prisma next to this script."
[[ -f "$APP_DIR/.env" ]] || die "No .env found at $APP_DIR/.env — run ./scripts/setup.sh first."
id "$APP_USER" >/dev/null 2>&1 || die "System user '$APP_USER' doesn't exist — run ./scripts/setup.sh first."

log "Pulling latest code, installing deps, applying migrations, and rebuilding as $APP_USER..."
sudo -u "$APP_USER" -H bash -c "
  set -euo pipefail
  cd '$APP_DIR'
  if [[ -d .git ]]; then
    git pull --ff-only
  else
    echo 'Not a git working directory — skipping git pull, rebuilding whatever is on disk.'
  fi
  pnpm install --frozen-lockfile
  pnpm exec prisma generate
  pnpm exec prisma migrate deploy
  pnpm run build
"

log "Restarting $SERVICE_NAME..."
systemctl restart "$SERVICE_NAME"

sleep 2
systemctl --no-pager status "$SERVICE_NAME"

echo
echo "${GREEN}${BOLD}Redeploy complete.${RESET}"
echo "Logs: journalctl -u $SERVICE_NAME -f"
