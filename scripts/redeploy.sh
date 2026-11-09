#!/usr/bin/env bash
#
# Redeploys vibemAIler AND its sibling app, ip-warmup (committed as a
# subfolder of this repo at ./ip-warmup purely so both can be fetched and
# deployed from one `git pull` - they remain fully separate Nuxt apps with
# their own package.json/systemd service/port, but share vibemAIler's
# Postgres role/database, separated by schema (public for vibemAIler,
# ip_warmup for ip-warmup) instead of each having its own). Pulls latest
# code, reinstalls deps, applies any new Prisma migrations, rebuilds, and
# restarts each app's systemd service. For ip-warmup specifically, also
# provisions whatever production infra is still missing (idempotently):
# Redis, its .env (DATABASE_URL derived from vibemAIler's own .env), its
# Cloudflare Origin CA cert + Nginx vhost, and its systemd service - so this
# script works whether ip-warmup has never been deployed on this box yet,
# or is already running.
#
# Important: every env var that ends up embedded in either app's client
# bundle (OTHER_APP_URL, read via `runtimeConfig.public` in nuxt.config.ts)
# must be finalized in .env BEFORE that app's `pnpm run build` runs - Nuxt
# bakes those values in at build time, so setting them after a build (and
# just restarting the systemd service) has no effect. That's why all env
# prep for both apps happens up front, before either app is built.
#
# Run as root (or via sudo), from inside the repo, after
# ./scripts/setup.sh has already been run once for vibemAIler itself:
#
#   sudo ./scripts/redeploy.sh
#
set -euo pipefail

BOLD=$'\033[1m'
GREEN=$'\033[32m'
YELLOW=$'\033[33m'
RED=$'\033[31m'
RESET=$'\033[0m'

log()  { echo "${GREEN}==>${RESET} ${BOLD}$*${RESET}"; }
warn() { echo "${YELLOW}==> warning:${RESET} $*"; }
die()  { echo "${RED}==> error:${RESET} $*" >&2; exit 1; }

# Reads KEY="value" (or KEY=value) out of an env file. Empty if not present.
read_env_value() {
  local file="$1" key="$2"
  [[ -f "$file" ]] || return 0
  grep -E "^${key}=" "$file" | tail -n1 | sed -E "s/^${key}=//; s/^\"(.*)\"$/\1/"
}

# Sets KEY="value" in an env file, replacing an existing line for that key
# or appending a new one. Idempotent.
upsert_env_value() {
  local file="$1" key="$2" value="$3"
  if [[ -f "$file" ]] && grep -qE "^${key}=" "$file"; then
    sed -i -E "s#^${key}=.*#${key}=\"${value}\"#" "$file"
  else
    echo "${key}=\"${value}\"" >> "$file"
  fi
}

# Only sets the key if it's completely absent - unlike upsert_env_value,
# never overwrites an existing value. For secrets/credentials that should be
# generated once and then left alone on every subsequent redeploy (resetting
# them would silently log out every active session / change the login).
ensure_env_value() {
  local file="$1" key="$2" value="$3"
  if [[ -f "$file" ]] && grep -qE "^${key}=" "$file"; then
    return
  fi
  echo "${key}=\"${value}\"" >> "$file"
}

# Replaces (or adds) the ?schema=... query parameter on a Postgres URL.
set_url_schema() {
  local url="$1" schema="$2"
  echo "${url%%\?*}?schema=${schema}"
}

if [[ $EUID -ne 0 ]]; then
  die "Run this as root (e.g. sudo ./scripts/redeploy.sh)."
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
APP_USER="vibemailer"
SERVICE_NAME="vibemailer"

IP_WARMUP_DIR="$APP_DIR/ip-warmup"
IP_WARMUP_SERVICE_NAME="ip-warmup"
IP_WARMUP_ENV_FILE="$IP_WARMUP_DIR/.env"
# ip-warmup shares vibemAIler's Postgres role/database rather than getting
# its own - separated by schema instead.
IP_WARMUP_DB_SCHEMA="ip_warmup"
IP_WARMUP_PORT=3002
# Override with: IP_WARMUP_DOMAIN=other.domain.com sudo -E ./scripts/redeploy.sh
IP_WARMUP_DOMAIN="${IP_WARMUP_DOMAIN:-warmup.amazonhomepicks.com}"
NGINX_SSL_DIR="/etc/nginx/ssl"

[[ -f "$APP_DIR/prisma/schema.prisma" ]] || die "Couldn't find prisma/schema.prisma next to this script."
[[ -f "$APP_DIR/.env" ]] || die "No .env found at $APP_DIR/.env — run ./scripts/setup.sh first."
id "$APP_USER" >/dev/null 2>&1 || die "System user '$APP_USER' doesn't exist — run ./scripts/setup.sh first."

IP_WARMUP_PRESENT=false
[[ -f "$IP_WARMUP_DIR/prisma/schema.prisma" ]] && IP_WARMUP_PRESENT=true

# ---------------------------------------------------------------------------
# 0. Pull latest code (both apps, since ip-warmup lives inside this repo)
# ---------------------------------------------------------------------------
#
# Run as root (not as the restricted $APP_USER) since whoever originally
# `git clone`d this repo (per setup.sh's instructions) is who has working
# credentials for the remote (SSH key/agent, or an HTTPS token baked into
# the remote URL) - the $APP_USER account has no shell/SSH access of its
# own. Ownership is restored to $APP_USER right after.

if [[ -d "$APP_DIR/.git" ]]; then
  # Git refuses to touch a repo owned by a different user ("detected
  # dangerous ownership") unless explicitly told it's fine - expected here
  # since setup.sh chowns this directory to $APP_USER but we run git as root.
  git config --global --add safe.directory "$APP_DIR"
  # --untracked-files=no: only tracked-file edits should block a pull, not
  # incidental untracked cruft (stray .config/.local/.nuxtrc XDG/telemetry
  # state dirs from running pnpm/prisma/nuxt as root, media-uploads/ runtime
  # data, ...). Those used to make this check look "dirty" forever, which
  # silently skipped `git pull` on every single redeploy once they first
  # appeared on disk - confirmed live, the box was stuck 2 releases behind
  # with zero warning (beyond the one log line below, easy to miss in a long
  # build log) until this was fixed. They're also added to .gitignore now,
  # but keeping this flag too means any *other* future untracked cruft can
  # never cause a repeat of the same silent failure.
  if [[ -n "$(git -C "$APP_DIR" status --porcelain --untracked-files=no 2>/dev/null)" ]]; then
    warn "Working tree has local changes to TRACKED files — skipping 'git pull' so nothing gets clobbered. Pull manually if needed."
  else
    log "Pulling latest code..."
    git -C "$APP_DIR" pull --ff-only
    chown -R "$APP_USER":"$APP_USER" "$APP_DIR"
    [[ -f "$IP_WARMUP_DIR/prisma/schema.prisma" ]] && IP_WARMUP_PRESENT=true
  fi
else
  warn "$APP_DIR is not a git checkout — skipping 'git pull', deploying whatever is on disk."
fi

# ===========================================================================
# Part 1: resolve every env var BEFORE either app builds (see header note)
# ===========================================================================

log "[vibemAIler] Ensuring OTHER_APP_URL points at ip-warmup's real URL..."
upsert_env_value "$APP_DIR/.env" "OTHER_APP_URL" "https://$IP_WARMUP_DOMAIN"

if [[ "$IP_WARMUP_PRESENT" == true ]]; then
  log "[ip-warmup] Ensuring ownership of $IP_WARMUP_DIR is $APP_USER..."
  chown -R "$APP_USER":"$APP_USER" "$IP_WARMUP_DIR"

  log "[ip-warmup] Ensuring .env exists..."
  if [[ ! -f "$IP_WARMUP_ENV_FILE" ]]; then
    cat > "$IP_WARMUP_ENV_FILE" <<EOF
REDIS_URL="redis://localhost:6379"

POWERMTA_ACCOUNTING_LOG_PATH="/var/log/pmta/acct.csv"

GOOGLE_POSTMASTER_CLIENT_EMAIL=""
GOOGLE_POSTMASTER_PRIVATE_KEY=""

MICROSOFT_SNDS_API_KEY=""

ENCRYPTION_KEY="$(openssl rand -base64 32)"

ADMIN_USER="admin"
ADMIN_PASS="$(openssl rand -base64 18)"
NUXT_SESSION_PASSWORD="$(openssl rand -base64 32)"
EOF
    chown "$APP_USER":"$APP_USER" "$IP_WARMUP_ENV_FILE"
    chmod 600 "$IP_WARMUP_ENV_FILE"
  else
    log "[ip-warmup] $IP_WARMUP_ENV_FILE already exists, leaving its existing keys as-is."
  fi

  # Auth was added after ip-warmup had already been deployed without it on
  # some boxes - back-fill credentials/session secret only if truly missing,
  # never clobbering a value an operator already set/changed.
  ensure_env_value "$IP_WARMUP_ENV_FILE" "ADMIN_USER" "admin"
  ensure_env_value "$IP_WARMUP_ENV_FILE" "ADMIN_PASS" "$(openssl rand -base64 18)"
  ensure_env_value "$IP_WARMUP_ENV_FILE" "NUXT_SESSION_PASSWORD" "$(openssl rand -base64 32)"

  # Same Postgres role/database as vibemAIler (read from its own .env, which
  # setup.sh already wrote), just a different schema - no separate role/db
  # to provision for ip-warmup.
  VIBE_DATABASE_URL="$(read_env_value "$APP_DIR/.env" "DATABASE_URL")"
  [[ -n "$VIBE_DATABASE_URL" ]] || die "DATABASE_URL not found in $APP_DIR/.env — can't derive ip-warmup's."
  upsert_env_value "$IP_WARMUP_ENV_FILE" "DATABASE_URL" "$(set_url_schema "$VIBE_DATABASE_URL" "$IP_WARMUP_DB_SCHEMA")"

  # Cross-link each app's "open other app" sidebar button to the other's
  # real production URL (local dev defaults to localhost ports instead).
  VIBE_PUBLIC_URL="$(read_env_value "$APP_DIR/.env" "PUBLIC_BASE_URL")"
  if [[ -n "$VIBE_PUBLIC_URL" ]]; then
    log "[ip-warmup] Ensuring OTHER_APP_URL points at vibemAIler's real URL..."
    upsert_env_value "$IP_WARMUP_ENV_FILE" "OTHER_APP_URL" "$VIBE_PUBLIC_URL"
  fi
else
  warn "No $IP_WARMUP_DIR/prisma/schema.prisma found — skipping ip-warmup entirely (not checked out yet?)."
fi

# ===========================================================================
# Part 2: vibemAIler - install, migrate, build (.env is now final), restart
# ===========================================================================

log "[vibemAIler] Installing deps, applying migrations, and rebuilding as $APP_USER..."
sudo -u "$APP_USER" -H bash -c "
  set -euo pipefail
  cd '$APP_DIR'
  pnpm install --frozen-lockfile
  pnpm exec prisma generate
  pnpm exec prisma migrate deploy
  pnpm run build
"

log "[vibemAIler] Restarting $SERVICE_NAME..."
systemctl restart "$SERVICE_NAME"

# ===========================================================================
# Part 3: ip-warmup - infra, install, migrate, build (.env is now final),
# systemd service, Cloudflare Origin CA cert + Nginx vhost, restart
# ===========================================================================

if [[ "$IP_WARMUP_PRESENT" == true ]]; then
  log "[ip-warmup] Ensuring Redis is installed and running..."
  if ! command -v redis-server >/dev/null 2>&1; then
    apt-get update -y
    DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends redis-server
  fi
  systemctl enable --now redis-server

  log "[ip-warmup] Ensuring Postgres is running (shares vibemAIler's role/database, different schema)..."
  systemctl enable --now postgresql

  log "[ip-warmup] Installing deps, applying migrations, and rebuilding as $APP_USER..."
  sudo -u "$APP_USER" -H bash -c "
    set -euo pipefail
    cd '$IP_WARMUP_DIR'
    pnpm install --frozen-lockfile
    pnpm exec prisma generate
    pnpm exec prisma migrate deploy
    pnpm run build
  "

  log "[ip-warmup] Writing systemd unit for $IP_WARMUP_SERVICE_NAME..."
  cat > "/etc/systemd/system/$IP_WARMUP_SERVICE_NAME.service" <<EOF
[Unit]
Description=ip-warmup
After=network.target postgresql.service redis-server.service
Wants=postgresql.service redis-server.service

[Service]
Type=simple
User=$APP_USER
WorkingDirectory=$IP_WARMUP_DIR
EnvironmentFile=$IP_WARMUP_DIR/.env
Environment=NODE_ENV=production
Environment=PORT=$IP_WARMUP_PORT
Environment=HOST=127.0.0.1
ExecStart=$(command -v node) $IP_WARMUP_DIR/.output/server/index.mjs
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF

  systemctl daemon-reload
  systemctl enable --now "$IP_WARMUP_SERVICE_NAME"
  systemctl restart "$IP_WARMUP_SERVICE_NAME"

  log "[ip-warmup] Ensuring Cloudflare Origin CA certificate for $IP_WARMUP_DOMAIN..."
  mkdir -p "$NGINX_SSL_DIR"
  IP_WARMUP_ORIGIN_KEY="$NGINX_SSL_DIR/ip-warmup-origin.key"
  IP_WARMUP_ORIGIN_CERT="$NGINX_SSL_DIR/ip-warmup-origin.pem"
  IP_WARMUP_ORIGIN_CSR="$NGINX_SSL_DIR/ip-warmup-origin.csr"

  if [[ -f "$IP_WARMUP_ORIGIN_CERT" && -f "$IP_WARMUP_ORIGIN_KEY" ]]; then
    log "[ip-warmup] Cloudflare origin certificate already present at $IP_WARMUP_ORIGIN_CERT, skipping."
  else
    log "[ip-warmup] Generating a private key + CSR for the Cloudflare Origin CA certificate..."
    openssl req -new -newkey rsa:2048 -nodes \
      -keyout "$IP_WARMUP_ORIGIN_KEY" \
      -out "$IP_WARMUP_ORIGIN_CSR" \
      -subj "/CN=$IP_WARMUP_DOMAIN"
    chmod 600 "$IP_WARMUP_ORIGIN_KEY"

    echo
    echo "${BOLD}--- Cloudflare Origin CA setup needed for $IP_WARMUP_DOMAIN ---${RESET}"
    echo "1. In the Cloudflare dashboard for this domain, go to SSL/TLS -> Origin Server -> Create Certificate."
    echo "2. Choose \"Use my private key and CSR\" and paste the CSR below:"
    echo
    cat "$IP_WARMUP_ORIGIN_CSR"
    echo
    echo "3. Create the certificate, then paste the PEM certificate Cloudflare gives you below."
    echo "   Paste it, then on its own line type END and press enter:"
    echo
    IP_WARMUP_ORIGIN_CERT_TMP="$(mktemp)"
    while IFS= read -r line; do
      [[ "$line" == "END" ]] && break
      echo "$line" >> "$IP_WARMUP_ORIGIN_CERT_TMP"
    done
    mv "$IP_WARMUP_ORIGIN_CERT_TMP" "$IP_WARMUP_ORIGIN_CERT"
    chmod 644 "$IP_WARMUP_ORIGIN_CERT"
    log "[ip-warmup] Saved origin certificate to $IP_WARMUP_ORIGIN_CERT."
    echo "${BOLD}Also set $IP_WARMUP_DOMAIN's SSL/TLS mode to \"Full (strict)\" in the Cloudflare dashboard, and point its DNS A/AAAA record at this server.${RESET}"
  fi

  log "[ip-warmup] Writing Nginx site config for $IP_WARMUP_DOMAIN..."
  cat > "/etc/nginx/sites-available/$IP_WARMUP_SERVICE_NAME" <<EOF
server {
    listen 80;
    server_name $IP_WARMUP_DOMAIN;
    return 301 https://\$host\$request_uri;
}

server {
    listen 443 ssl;
    http2 on;
    server_name $IP_WARMUP_DOMAIN;

    ssl_certificate     $IP_WARMUP_ORIGIN_CERT;
    ssl_certificate_key $IP_WARMUP_ORIGIN_KEY;

    client_max_body_size 100m;
    client_body_timeout 300s;

    location / {
        proxy_pass http://127.0.0.1:$IP_WARMUP_PORT;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 300s;
        proxy_send_timeout 300s;
    }
}
EOF

  ln -sf "/etc/nginx/sites-available/$IP_WARMUP_SERVICE_NAME" "/etc/nginx/sites-enabled/$IP_WARMUP_SERVICE_NAME"
  nginx -t
  systemctl reload nginx
fi

sleep 2
systemctl --no-pager status "$SERVICE_NAME" || true
if systemctl list-unit-files | grep -q "^$IP_WARMUP_SERVICE_NAME.service"; then
  systemctl --no-pager status "$IP_WARMUP_SERVICE_NAME" || true
fi

echo
echo "${GREEN}${BOLD}Redeploy complete.${RESET}"
echo "vibemAIler logs:  journalctl -u $SERVICE_NAME -f"
echo "ip-warmup logs:   journalctl -u $IP_WARMUP_SERVICE_NAME -f"
