# vibemAIler

A cold-email sending platform: manage recipient **Lists**, SMTP **Senders**
(each with its own SMTP host/port/TLS config and automatic ban detection),
reusable **Proxies** (assignable per campaign, with rotation, plus
connectivity testing), and **Campaigns** (concurrent batch sending,
pause/resume, monitor checkpoints, per-run history, open/click tracking) —
all backed by Postgres. Also includes recipient **unsubscribe/preferences**
pages, and a **Domains** section for managing DNS and moving a domain's
nameservers to Cloudflare via the Namecheap + Cloudflare APIs.

Built with [Nuxt 3](https://nuxt.com) (Vue + Nitro server), [Nuxt UI](https://ui.nuxt.com),
[Prisma](https://www.prisma.io) (Postgres driver adapter), and
[nodemailer](https://nodemailer.com).

> A sibling app, `./ip-warmup` (the IP warmup orchestration system), is
> committed as a subfolder of this repo so `scripts/redeploy.sh` can deploy
> both from one `git pull` - it's still a fully separate Nuxt app (own
> `package.json`, own systemd service/port in production), linked to via the
> sidebar's "Open IP Warmup" button. It shares this app's Postgres
> role/database though, in its own `ip_warmup` schema rather than a
> separate database - see `scripts/sync-ip-warmup-env.sh`. See the
> top-level [`../README.md`](../README.md) for how that's set up.

## Requirements

- **Node.js 22+** (the production build pipeline uses a CSS minifier that
  requires `Set.prototype.difference`, only available in Node 22+; `pnpm dev`
  itself works fine on Node 20, but `pnpm build` does not — just use Node 22+
  everywhere to avoid surprises)
- **pnpm** (`corepack enable` will provision the right version automatically)
- A **Postgres** database (local via [Postgres.app](https://postgresapp.com)/
  Docker, or a hosted instance — anything reachable via a connection string)

## Setup

1. Install dependencies:

   ```bash
   pnpm install
   ```

2. Copy `.env.example` to `.env` and fill in real values:

   ```bash
   cp .env.example .env
   ```

   - `DATABASE_URL` — your Postgres connection string.
   - `ADMIN_USER` / `ADMIN_PASS` — the single admin login (basic auth for now,
     no multi-user support yet).
   - `NUXT_SESSION_PASSWORD` — a random string, 32+ characters, used to encrypt
     the session cookie. Generate one with `openssl rand -base64 32`.

3. Create the database and apply migrations:

   ```bash
   createdb vibemailer   # or however you provision a fresh DB
   pnpm exec prisma migrate deploy
   pnpm exec prisma generate
   ```

## Development

```bash
pnpm dev
```

Visit `http://localhost:3000`, log in with `ADMIN_USER`/`ADMIN_PASS`.

## Production build

```bash
pnpm build
node .output/server/index.mjs
```

The standalone build does **not** auto-load `.env` — export the required
environment variables yourself (or use Docker/your process manager's env
support; see below).

## Docker

```bash
docker build -t vibemailer .
docker run -p 3000:3000 \
  -e DATABASE_URL="postgresql://user:pass@host:5432/vibemailer" \
  -e ADMIN_USER=admin \
  -e ADMIN_PASS=admin \
  -e NUXT_SESSION_PASSWORD="$(openssl rand -base64 32)" \
  vibemailer
```

> On macOS with a local Postgres.app instance, use
> `host.docker.internal` instead of `localhost` in `DATABASE_URL` so the
> container can reach the host's Postgres — verified working during
> development.

The image only contains the built Nitro output (no `node_modules`/source),
so it's small and doesn't need the Prisma CLI at runtime — `@prisma/client`
talks to Postgres directly via the `pg` driver adapter, no native query-engine
binary involved.

**Migrations are not run automatically on container start.** Before deploying
a new version, run migrations against the target database once, e.g. from
your local machine or a one-off container built from this same `Dockerfile`'s
builder stage:

```bash
DATABASE_URL="postgresql://...production..." pnpm exec prisma migrate deploy
```

### Why not serverless?

Campaigns run as a long-lived in-process async loop (see
"Architecture" below) — this needs a persistent Node process, so deploy to
something like Railway, Render, Fly.io, or a plain VPS/Docker host rather
than Vercel/Netlify serverless functions.

## VPS (Ubuntu 24.04)

`scripts/setup.sh` provisions a fresh Ubuntu 24.04 VPS end-to-end: Node.js 22,
pnpm, Postgres (creates a role + database), a dedicated non-root system user
to run the app, an `.env` file (prompts for the domain and admin
username/password; the Postgres password and session secret are generated
for you), migrations + build, a systemd service, and an Nginx reverse proxy.
It assumes Cloudflare sits in front of the domain and sets up a Cloudflare
Origin CA certificate for a "Full (strict)" connection between Cloudflare and
the VPS (walks you through pasting the CSR into the Cloudflare dashboard and
pasting the resulting certificate back).

```bash
git clone <your-repo-url> vibemailer
cd vibemailer
sudo ./scripts/setup.sh
```

For future updates, `scripts/redeploy.sh` pulls the latest code, reinstalls
dependencies, applies any new migrations, rebuilds, and restarts the service:

```bash
sudo ./scripts/redeploy.sh
```

Both scripts are safe to re-run (they skip steps that already look done).

`redeploy.sh` also deploys the sibling `ip-warmup` app (see `./ip-warmup`) on
the same VPS, served on its own subdomain
(`warmup.amazonhomepicks.com` by default - override with
`IP_WARMUP_DOMAIN=other.domain.com sudo -E ./scripts/redeploy.sh`) proxied to
`127.0.0.1:3002`, as a separate systemd service (`ip-warmup`) that shares
this app's Postgres role/database (its own `ip_warmup` schema, derived
automatically from this app's `DATABASE_URL` - see "Shared database" in the
top-level README) and has its own Redis instance. The first run provisions
everything that app needs (Redis, its `.env`, its own Cloudflare Origin CA
certificate + Nginx vhost) that `setup.sh` doesn't already cover; later runs
just reinstall/rebuild/restart it like vibemAIler.

## Architecture

- **`prisma/schema.prisma`** — `List`/`ListRecipient`, `SenderList` (owns
  `smtpHost`/`smtpPort`/`smtpSecure` — every sender list has its own SMTP
  target, so different "kinds" of senders, e.g. Gmail vs. a custom relay, can
  coexist)/`SenderCredential` (with `banned`/`bannedReason`/`bannedError`),
  `Proxy` (`name`, `url` — a flat, reusable list independent of sender lists),
  `Campaign` (settings as JSONB, including `proxyIds`/`proxyRotateEvery` +
  resumable engine state: `queueIndex`, `rrPointer`, `credentialQuota`,
  `retryQueue`), `CampaignLog` (one row per send/batch/ban event, queryable —
  replaces the old per-run CSV log files).
- **`server/utils/mailer.ts`** — nodemailer transporter cache, HTTP(S)/SOCKS
  proxy support, and `isCredentialBanError()` heuristics (bad-login / "banned"
  wording / SMTP 421).
- **`server/utils/campaignEngine.ts`** — the sending engine: round-robin
  worker-per-credential concurrent batching, retry-queue for recipients
  abandoned mid-wave when their credential gets banned, monitor-email
  checkpoints, and crash-safe checkpointing (progress is persisted to Postgres
  after **every** batch, not just on pause/finish). SMTP settings are resolved
  once per run from the campaign's selected `SenderList`. Proxy rotation
  (`pickProxyUrl`) picks the active proxy from the campaign's selected list
  based on `Math.floor(totalSentSoFar / proxyRotateEvery) % proxies.length` —
  derived entirely from the already-checkpointed `sentCount`, so rotation
  position survives pause/resume with no extra persisted state.
- **`server/utils/activeJobs.ts`** — an in-memory `Map<campaignId, controller>`
  used only to signal pause/cancel to an in-flight async loop in *this*
  process. Postgres is always the durable source of truth; if the server
  restarts mid-campaign, the campaign is left in its last-checkpointed state
  and can simply be resumed again.
- **Auth** — `nuxt-auth-utils` encrypted session cookie; single hardcoded
  admin login via env vars, no `users` table yet.

## Project structure

```
app/pages/            # Vue pages (login, dashboard, lists, senders, proxies, campaigns)
app/layouts/           # default (sidebar nav) + auth (centered login) layouts
app/middleware/        # client-side auth redirect guard
server/api/            # Nitro API routes (CRUD + campaign control)
server/middleware/     # server-side auth guard for /api/*
server/utils/          # prisma client, csv parsing, mailer, campaign engine
prisma/schema.prisma    # data model
generated/prisma/       # generated Prisma client (gitignored, run `prisma generate`)
scripts/                # VPS setup + redeploy scripts (see "VPS (Ubuntu 24.04)" above)
```
