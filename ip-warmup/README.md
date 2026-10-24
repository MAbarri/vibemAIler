# IP Warmup Orchestration System

Nuxt + PostgreSQL + BullMQ orchestration layer for the IP warmup plan described
in [`IP_WARMUP_PLAN.md`](./IP_WARMUP_PLAN.md). This is the "app" piece that
can be built in parallel with the VPS/PowerMTA/DNS infra work (Step 1 of the
kickoff plan) - it owns the ramp schedule, the decision engine, and (once
PowerMTA/seed accounts exist) the feedback ingestion that drives both.

> This app lives nested inside a sibling app's git repo, `../` (vibemAIler, a
> cold-email sender platform), purely so one `git clone`/`git pull` on the
> VPS can fetch and deploy both. It's still a fully separate Nuxt app - own
> `package.json`, own production systemd service/port - linked to via the
> sidebar's "Open vibemAIler" button. It does share vibemAIler's Postgres
> role/database though, separated by schema (`ip_warmup` here, `public` for
> vibemAIler) rather than having its own database - see
> `../scripts/sync-ip-warmup-env.sh` (local dev) and `../scripts/redeploy.sh`
> (production), which derive `DATABASE_URL` from vibemAIler's own
> automatically. See the top-level [`../../README.md`](../../README.md) for
> the full picture.

## What's here so far

- **`prisma/schema.prisma`** - the full data model from plan section 8, plus
  an `engine_decisions` audit table (every automatic or manual ramp decision,
  with reasons, so the dashboard's alerts feed has real history).
- **`server/lib/ramp-schedule.ts`** - the per-IP ramp curve from plan section 4,
  anchored exactly at the plan's named checkpoints (day 1/7/14/21/28, then a
  flat 100k/day ceiling), interpolated geometrically in between.
- **`server/lib/decision-engine.ts`** - the threshold table from plan section 6
  (complaint rate, bounce rates, blacklist/SNDS/spamtrap/seed-placement
  signals), returning `advance | freeze | rollback_50 | pause`.
- **`server/lib/powermta-log.ts`** - parser for PowerMTA's accounting log
  format, written against the documented field layout so it can be tested
  before a real PowerMTA instance is reachable.
- **`server/jobs/ramp-scheduler.ts`** - the automatic scheduler (reads health
  metrics -> decision engine -> writes `warmup_state`) *and* the manual
  override path (`applyManualAction`: pause/resume/freeze/force-advance/
  rollback) - both go through the same audit-logged write path.
- **`server/api/ip-pool/*`** - list, create, detail (with 30-day history for
  charts), edit, retire, manual actions, and "run scheduler now".
- **`server/api/dashboard/summary.get.ts`** - aggregate totals, status
  breakdown, progress toward 1M/day, and a cross-IP alerts feed.
- **A real Nuxt UI application**, not a placeholder page:
  - Dashboard-style layout (`app/layouts/default.vue`) with a proper sidebar
    nav across Dashboard / IP Pool / DNS Health / Campaigns / Settings.
  - **Dashboard** (`app/pages/index.vue`): aggregate stat cards, progress bar
    toward the 1M/day goal, and a live alerts/decisions feed.
  - **IP Pool** (`app/pages/ip-pool/index.vue`): real data table, "Add IP"
    form (validated client- and server-side with Zod), status badges.
  - **IP detail** (`app/pages/ip-pool/[id].vue`): manual control buttons
    (Pause/Resume/Freeze/Force advance/Rollback 50%/run scheduler now), a
    target-vs-sent volume chart (Chart.js), current health metrics, full
    decision history, and recent bounce events.
  - **DNS Health** (`app/pages/dns-health/index.vue`): real, live SPF/DKIM/
    DMARC checks (via Node's built-in `dns/promises`, no external API) for
    configured domains, plus a PTR/rDNS check for every active IP, a
    pass/warn/fail summary, and full check history. Verified against real
    DNS (google.com's actual SPF/DMARC records, and correctly caught that a
    real DKIM selector had been revoked).
  - **Campaigns** (`app/pages/campaigns/index.vue`): create campaigns
    (subject, from name/email, body, `List-Unsubscribe` config, audience
    tier), import audience data from pasted CSV (`email,YYYY-MM-DD` of last
    in-app activity - the engagement proxy from plan section 5, tiered
    1/2/3 by recency), and a **"Send test batch"** action that simulates
    dispatch: it respects each active IP's real remaining per-ISP quota for
    the day, classifies recipients to gmail/outlook/other by domain,
    excludes the suppression list, and writes real `send_events` +
    increments `warmup_state.sentVolume` - no real email is sent (no
    PowerMTA yet), but every other part of the pipeline is exercised for
    real, including feeding the IP detail page's volume chart.
  - **Settings** (`app/pages/settings/index.vue`): seed account CRUD
    (Gmail Workspace/Outlook), and integration credentials (Google
    Postmaster Tools service account, Microsoft SNDS API key, PowerMTA log
    path) with AES-256-GCM encryption at rest (`server/lib/secrets.ts`) -
    secrets are write-only from the browser's perspective, never echoed
    back decrypted.
- **`docker-compose.yml`** - local Postgres + Redis for development.

Everything above has been run end-to-end against a real (dockerized) Postgres
and a real Nuxt dev server - including the full loop of importing an
audience CSV, creating a campaign, dispatching a test batch, and watching
the IP's real quota/sent-volume and the dashboard update in response - not
just unit tests. Along the way this caught and fixed two real bugs: an SSR
hydration mismatch from locale-dependent date formatting (was causing the
UI to visibly glitch/overlap), and a UTC-vs-local-time day-boundary bug that
made campaign dispatch report false "no quota" results.

## Not built yet (intentionally deferred)

- Real feedback ingestion: Google Postmaster Tools, Microsoft SNDS/JMRP,
  DNSBL lookups, and seed-mailbox polling are stubbed as healthy defaults in
  `computeHealthMetrics` - these need real credentials entered in Settings
  and actual API/IMAP integration code, which doesn't exist yet.
- The actual PowerMTA accounting log tailer/ingestion worker (the parser
  exists, the thing that watches the log file and calls it doesn't yet) and
  real email transmission - campaign "sending" is a simulated pipeline
  exercise until PowerMTA exists (Step 1 of the plan, client's VPS).
- Scheduling DNS checks automatically (currently manual-trigger only, by
  design for this pass - see IP_WARMUP_PLAN.md discussion).
- BullMQ repeatable-job wiring for the daily scheduler run (queues are
  declared in `server/lib/queue.ts`; nothing enqueues into them yet - use the
  "Plan next day (automatic)" button or `POST /api/ip-pool/:id/plan-next-day`
  to run it manually for now).
- Auth/login (intentionally skipped for now per the client's call - internal
  use only at this stage).
- Content rotation across multiple subject/body variants (the schema has
  `subjectVariants` on `Campaign` for this, but dispatch doesn't use it yet -
  every send currently uses the single primary `subject`).

## Local setup

1. Make sure vibemAIler's own `.env` exists and has a working `DATABASE_URL`
   (see `../README.md`/`../.env.example`), then derive this app's
   `DATABASE_URL` (and `OTHER_APP_URL`) from it:

   ```bash
   ../scripts/sync-ip-warmup-env.sh
   ```

   This copies `.env.example` to `.env` here if it doesn't exist yet, then
   sets `DATABASE_URL` to the same Postgres connection as vibemAIler, just
   with its own `ip_warmup` schema instead of a separate database. Re-run it
   any time vibemAIler's `DATABASE_URL` changes.

2. Start Postgres + Redis:

   ```bash
   docker compose up -d
   ```

   > Note: the Postgres container is mapped to host port **55432**, not 5432,
   > to avoid clashing with any native Postgres already running on the
   > machine, and creates the shared `vibemailer` database both apps use
   > (see "Shared database" in the top-level README). Adjust
   > `docker-compose.yml` / `.env` together if you change this.

3. Install dependencies and apply the schema:

   ```bash
   pnpm install
   pnpm db:migrate
   pnpm db:seed   # creates the Phase 1 proof-of-concept IP + seed accounts
   ```

4. Run the app:

   ```bash
   pnpm dev
   ```

   Dashboard at <http://localhost:3000>, API at `/api/ip-pool`.

5. Run the test suite (pure logic - ramp schedule, decision engine, log
   parser - no DB/Redis required):

   ```bash
   pnpm test
   ```

## Trying the scheduler manually

With the dev server running and the DB seeded:

```bash
curl -X POST http://localhost:3000/api/ip-pool/1/plan-next-day
```

This runs the real pipeline (health metrics -> decision engine -> ramp
schedule -> `warmup_state` write) for IP id `1`. With no bounce/complaint
data yet, it should advance from day 1 (500/day) to day 2 (1,000/day).
