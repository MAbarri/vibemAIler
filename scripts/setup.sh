#!/usr/bin/env bash
#
# Initial VPS provisioning for the vibemAIler app — Ubuntu 24.04 only.
#
# Run this ONCE, as root (or via sudo), from inside the already-`git clone`d
# repo (it must be run as ./scripts/setup.sh so it can find the app relative
# to itself). It does NOT fetch the code — clone the repo yourself first:
#
#   git clone <your-repo-url> vibemailer
#   cd vibemailer
#   sudo ./scripts/setup.sh
#
# It is safe to re-run: steps that already look done (Postgres role/db,
# .env, Cloudflare origin cert) are skipped rather than redone.
#
set -euo pipefail

# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

BOLD=$'\033[1m'
GREEN=$'\033[32m'
YELLOW=$'\033[33m'
RED=$'\033[31m'
RESET=$'\033[0m'

log()  { echo "${GREEN}==>${RESET} ${BOLD}$*${RESET}"; }
warn() { echo "${YELLOW}==> warning:${RESET} $*"; }
die()  { echo "${RED}==> error:${RESET} $*" >&2; exit 1; }

# ---------------------------------------------------------------------------
# Preflight
# ---------------------------------------------------------------------------

if [[ $EUID -ne 0 ]]; then
  die "Run this as root (e.g. sudo ./scripts/setup.sh)."
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

if [[ ! -f "$APP_DIR/prisma/schema.prisma" ]]; then
  die "Couldn't find prisma/schema.prisma next to this script — run it as ./scripts/setup.sh from inside the cloned repo."
fi

if [[ -r /etc/os-release ]]; then
  # shellcheck disable=SC1091
  source /etc/os-release
  if [[ "${ID:-}" != "ubuntu" || "${VERSION_ID:-}" != "24.04" ]]; then
    warn "This script targets Ubuntu 24.04 — detected: ${PRETTY_NAME:-unknown}. Continuing anyway, but expect rough edges."
  fi
else
  warn "Could not detect OS — continuing anyway."
fi

log "App directory: $APP_DIR"

APP_USER="vibemailer"
SERVICE_NAME="vibemailer"
DB_NAME="vibemailer"
DB_USER="vibemailer"
NGINX_SSL_DIR="/etc/nginx/ssl"

# ---------------------------------------------------------------------------
# 1. System packages
# ---------------------------------------------------------------------------

log "Updating package lists..."
apt-get update -y

log "Installing base packages (nginx, postgresql, ufw, openssl, ca-certificates, curl)..."
DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
  nginx postgresql postgresql-contrib ufw openssl ca-certificates curl gnupg

# ---------------------------------------------------------------------------
# 2. Node.js 22 (required — see README) + pnpm via corepack
# ---------------------------------------------------------------------------

if ! command -v node >/dev/null 2>&1 || [[ "$(node -v | sed 's/^v//' | cut -d. -f1)" -lt 22 ]]; then
  log "Installing Node.js 22.x via NodeSource..."
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  DEBIAN_FRONTEND=noninteractive apt-get install -y nodejs
else
  log "Node.js $(node -v) already installed, skipping."
fi

log "Enabling corepack and activating the pinned pnpm version..."
corepack enable
PNPM_VERSION="$(node -p "require('$APP_DIR/package.json').packageManager.split('@')[1]" 2>/dev/null || echo "")"
if [[ -n "$PNPM_VERSION" ]]; then
  corepack prepare "pnpm@$PNPM_VERSION" --activate
else
  corepack prepare pnpm --activate
fi

# ---------------------------------------------------------------------------
# 3. Dedicated system user to run the app (not root)
# ---------------------------------------------------------------------------

if ! id "$APP_USER" >/dev/null 2>&1; then
  log "Creating system user '$APP_USER'..."
  useradd --system --home-dir "$APP_DIR" --shell /usr/sbin/nologin "$APP_USER"
else
  log "System user '$APP_USER' already exists, skipping."
fi

log "Setting ownership of $APP_DIR to $APP_USER..."
chown -R "$APP_USER":"$APP_USER" "$APP_DIR"

# ---------------------------------------------------------------------------
# 4. PostgreSQL: role + database (idempotent)
# ---------------------------------------------------------------------------

systemctl enable --now postgresql

DB_PASSWORD=""
ROLE_EXISTS="$(sudo -u postgres psql -tAc "SELECT 1 FROM pg_roles WHERE rolname='$DB_USER'" || true)"
if [[ "$ROLE_EXISTS" == "1" ]]; then
  log "Postgres role '$DB_USER' already exists, leaving its password as-is."
  warn "If you don't have that password saved anywhere, delete the role and re-run this script, or reset it manually."
else
  log "Creating Postgres role '$DB_USER'..."
  DB_PASSWORD="$(openssl rand -base64 24 | tr -d '/+=')"
  sudo -u postgres psql -c "CREATE ROLE \"$DB_USER\" WITH LOGIN PASSWORD '$DB_PASSWORD';"
fi

DB_EXISTS="$(sudo -u postgres psql -tAc "SELECT 1 FROM pg_database WHERE datname='$DB_NAME'" || true)"
if [[ "$DB_EXISTS" == "1" ]]; then
  log "Database '$DB_NAME' already exists, skipping creation."
else
  log "Creating database '$DB_NAME' (owned by $DB_USER)..."
  sudo -u postgres psql -c "CREATE DATABASE \"$DB_NAME\" OWNER \"$DB_USER\";"
fi

# ---------------------------------------------------------------------------
# 5. Prompts: domain + admin login
# ---------------------------------------------------------------------------

echo
read -rp "Domain this instance will be served on (e.g. app.example.com): " APP_DOMAIN
[[ -n "$APP_DOMAIN" ]] || die "A domain is required."

read -rp "Admin username: " ADMIN_USER_INPUT
[[ -n "$ADMIN_USER_INPUT" ]] || die "An admin username is required."

while true; do
  read -rsp "Admin password: " ADMIN_PASS_INPUT
  echo
  read -rsp "Confirm admin password: " ADMIN_PASS_CONFIRM
  echo
  if [[ "$ADMIN_PASS_INPUT" == "$ADMIN_PASS_CONFIRM" && -n "$ADMIN_PASS_INPUT" ]]; then
    break
  fi
  echo "Passwords didn't match (or were empty) — try again."
done

SESSION_SECRET="$(openssl rand -base64 32)"

# ---------------------------------------------------------------------------
# 6. .env
# ---------------------------------------------------------------------------

ENV_FILE="$APP_DIR/.env"
if [[ -f "$ENV_FILE" ]]; then
  warn "$ENV_FILE already exists."
  read -rp "Overwrite it with the values just entered? [y/N] " OVERWRITE_ENV
  if [[ ! "$OVERWRITE_ENV" =~ ^[Yy]$ ]]; then
    log "Leaving existing .env untouched."
  fi
fi

if [[ ! -f "$ENV_FILE" || "${OVERWRITE_ENV:-}" =~ ^[Yy]$ ]]; then
  log "Writing $ENV_FILE..."
  # If we didn't just create the DB role above (it already existed), we don't
  # have its password — in that case DATABASE_URL below needs the existing
  # password filled in manually.
  DB_URL_PASSWORD_PART="$DB_PASSWORD"
  if [[ -z "$DB_URL_PASSWORD_PART" ]]; then
    DB_URL_PASSWORD_PART="REPLACE_ME_EXISTING_DB_PASSWORD"
  fi
  cat > "$ENV_FILE" <<EOF
DATABASE_URL="postgresql://$DB_USER:$DB_URL_PASSWORD_PART@localhost:5432/$DB_NAME?schema=public"

ADMIN_USER="$ADMIN_USER_INPUT"
ADMIN_PASS="$ADMIN_PASS_INPUT"

NUXT_SESSION_PASSWORD="$SESSION_SECRET"

PUBLIC_BASE_URL="https://$APP_DOMAIN"
EOF
  chown "$APP_USER":"$APP_USER" "$ENV_FILE"
  chmod 600 "$ENV_FILE"
  if [[ "$DB_URL_PASSWORD_PART" == "REPLACE_ME_EXISTING_DB_PASSWORD" ]]; then
    warn "Edit $ENV_FILE and replace REPLACE_ME_EXISTING_DB_PASSWORD with the real password for the existing '$DB_USER' Postgres role before starting the service."
  fi
fi

# ---------------------------------------------------------------------------
# 7. Cloudflare Origin CA certificate (Full (strict) mode)
# ---------------------------------------------------------------------------

mkdir -p "$NGINX_SSL_DIR"
ORIGIN_KEY="$NGINX_SSL_DIR/cloudflare-origin.key"
ORIGIN_CERT="$NGINX_SSL_DIR/cloudflare-origin.pem"
ORIGIN_CSR="$NGINX_SSL_DIR/cloudflare-origin.csr"

if [[ -f "$ORIGIN_CERT" && -f "$ORIGIN_KEY" ]]; then
  log "Cloudflare origin certificate already present at $ORIGIN_CERT, skipping."
else
  log "Generating a private key + CSR for the Cloudflare Origin CA certificate..."
  openssl req -new -newkey rsa:2048 -nodes \
    -keyout "$ORIGIN_KEY" \
    -out "$ORIGIN_CSR" \
    -subj "/CN=$APP_DOMAIN"
  chmod 600 "$ORIGIN_KEY"

  echo
  echo "${BOLD}--- Cloudflare Origin CA setup needed ---${RESET}"
  echo "1. In the Cloudflare dashboard for this domain, go to SSL/TLS -> Origin Server -> Create Certificate."
  echo "2. Choose \"Use my private key and CSR\" and paste the CSR below:"
  echo
  cat "$ORIGIN_CSR"
  echo
  echo "3. Create the certificate, then paste the PEM certificate Cloudflare gives you below."
  echo "   Paste it, then on its own line type END and press enter:"
  echo
  ORIGIN_CERT_TMP="$(mktemp)"
  while IFS= read -r line; do
    [[ "$line" == "END" ]] && break
    echo "$line" >> "$ORIGIN_CERT_TMP"
  done
  mv "$ORIGIN_CERT_TMP" "$ORIGIN_CERT"
  chmod 644 "$ORIGIN_CERT"
  log "Saved origin certificate to $ORIGIN_CERT."
  echo "${BOLD}Also set this domain's SSL/TLS mode to \"Full (strict)\" in the Cloudflare dashboard.${RESET}"
fi

# ---------------------------------------------------------------------------
# 8. Build the app
# ---------------------------------------------------------------------------

log "Installing dependencies, generating the Prisma client, applying migrations, and building..."
sudo -u "$APP_USER" -H bash -c "
  set -euo pipefail
  cd '$APP_DIR'
  pnpm install --frozen-lockfile
  pnpm exec prisma generate
  pnpm exec prisma migrate deploy
  pnpm run build
"

# ---------------------------------------------------------------------------
# 9. systemd service
# ---------------------------------------------------------------------------

log "Writing systemd unit for $SERVICE_NAME..."
cat > "/etc/systemd/system/$SERVICE_NAME.service" <<EOF
[Unit]
Description=vibemAIler
After=network.target postgresql.service
Wants=postgresql.service

[Service]
Type=simple
User=$APP_USER
WorkingDirectory=$APP_DIR
EnvironmentFile=$APP_DIR/.env
Environment=NODE_ENV=production
Environment=PORT=3000
Environment=HOST=127.0.0.1
ExecStart=$(command -v node) $APP_DIR/.output/server/index.mjs
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable --now "$SERVICE_NAME"

# ---------------------------------------------------------------------------
# 10. Nginx reverse proxy
# ---------------------------------------------------------------------------

log "Writing Nginx site config for $APP_DOMAIN..."
cat > "/etc/nginx/sites-available/$SERVICE_NAME" <<EOF
server {
    listen 80;
    server_name $APP_DOMAIN;
    return 301 https://\$host\$request_uri;
}

server {
    listen 443 ssl;
    http2 on;
    server_name $APP_DOMAIN;

    ssl_certificate     $ORIGIN_CERT;
    ssl_certificate_key $ORIGIN_KEY;

    # Large CSV list/credential uploads are sent as a single request body —
    # raise the default 1m limit so those don't get rejected with 413, and
    # give the backend enough time to parse + bulk-insert large lists before
    # Nginx gives up on it with a 504.
    client_max_body_size 100m;
    client_body_timeout 300s;

    location / {
        proxy_pass http://127.0.0.1:3000;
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

ln -sf "/etc/nginx/sites-available/$SERVICE_NAME" "/etc/nginx/sites-enabled/$SERVICE_NAME"
[[ -f /etc/nginx/sites-enabled/default ]] && rm -f /etc/nginx/sites-enabled/default

nginx -t
systemctl reload nginx

# ---------------------------------------------------------------------------
# 11. Firewall
# ---------------------------------------------------------------------------

log "Configuring ufw (allowing SSH, 80, 443)..."
ufw allow OpenSSH || ufw allow 22/tcp
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable

# ---------------------------------------------------------------------------
# Done
# ---------------------------------------------------------------------------

echo
echo "${GREEN}${BOLD}Setup complete.${RESET}"
echo
echo "  URL:            https://$APP_DOMAIN"
echo "  Admin username: $ADMIN_USER_INPUT"
echo "  Service:        systemctl status $SERVICE_NAME"
echo "  Logs:           journalctl -u $SERVICE_NAME -f"
echo
echo "${YELLOW}Before this works end-to-end, double check:${RESET}"
echo "  - The domain's DNS A/AAAA record in Cloudflare points at this server's public IP."
echo "  - This domain's SSL/TLS mode in Cloudflare is set to \"Full (strict)\"."
echo "  - Once logged in, set your real Namecheap + Cloudflare API keys on the /settings"
echo "    page if you plan to use the Domains feature — that's app-level config, not"
echo "    something this script touches."
