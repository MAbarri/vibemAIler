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

- **`server/lib/mailer.ts`** - real SMTP sending against each IP's PowerMTA
  VirtualMTA (nodemailer), RFC 8058 one-click `List-Unsubscribe`/
  `List-Unsubscribe-Post` headers with a stateless signed per-recipient
  token, subject/HTML/text variant rotation, `{{first_name}}`/`{{email}}`
  personalization.
- **`server/jobs/campaign-dispatch.ts`** - real dispatch, not a simulation:
  for each eligible recipient, picks whichever active+sendable IP has the
  most remaining per-ISP quota for today and sends through PowerMTA; only
  records `send_events`/consumes quota on a successful SMTP accept.
- **`server/lib/ramp-settings.ts`** - the ramp curve (anchors + ISP split +
  ceiling) is DB-backed and user-editable (Settings page), falling back to
  `ramp-schedule.ts`'s plan defaults when unconfigured.
- **`server/lib/pmta-log-ingest.ts`** + **`server/api/ingest/pmta-log.post.ts`**
  + **`scripts/pmta-log-shipper.sh`** - real bounce/delivery ingestion: a
  small script run via cron **on the PMTA box itself** tails the
  accounting directories and pushes new lines to this app's ingestion
  endpoint (push, not pull - the two are different machines), which
  attributes rows by `vmta` and correlates by a `jobId` set at send time.
- **`server/lib/dns-checks.ts`**'s `checkDnsbl` - real-time DNSBL
  (blacklist) lookups (Spamhaus ZEN/SpamCop/Barracuda), feeding the
  decision engine's `blacklistHit` signal.
- **`server/lib/oauth-tokens.ts`** + **`google-postmaster.ts`** +
  **`microsoft-snds.ts`** + **`server/api/oauth/[provider]/*`** - real OAuth
  2.0 connect flow for Google Postmaster Tools and Microsoft SNDS
  (confirmed against their own docs: neither supports a service-account/
  API-key mode), encrypted token storage with auto-refresh.
- **`server/lib/jmrp-poll.ts`** - IMAP poller for Microsoft JMRP complaint
  reports (ARF format), correlated via the `X-Job` header where the
  complaining provider preserves it.
- **`server/lib/seed-account-import.ts`** + **`server/api/seed-accounts/import.post.ts`**
  - bulk CSV seed-account import at real scale (~4,000 mailboxes), same
  4-column format (`email,username,display_name,password`) as vibemAIler's
  sender lists.
- **`server/jobs/seed-probe.ts`** - independent scheduled probe: sends a
  fixed internal test message to a rotating sample of seed accounts every
  cycle, through whichever active+sendable IP has remaining quota for that
  seed's ISP group - counts against the real daily ramp quota, exactly like
  a campaign send.
- **`server/jobs/seed-placement-poll.ts`** - concurrency-limited IMAP poll
  (`server/lib/concurrency.ts`) of seed mailboxes for inbox vs. spam/missing
  placement of the probe sends above, correlated via the same `X-Job`
  header convention used everywhere else.
- **`server/lib/worker.ts`** + **`server/plugins/start-workers.ts`** - BullMQ
  workers + repeatable jobs (ramp-scheduler daily, campaign-dispatch every
  10 min, reputation-poll hourly, seed-probe every 4h, seed-poll every
  20 min), started in the same process as the HTTP server - no separate
  worker process to deploy.
- **`server/api/recipient-lists/*`** - real, directly-configurable
  recipient lists (email + optional first name), as an alternative to the
  engagement-proxy tiering.
- **`prisma/schema.prisma`** - the full data model from plan section 8, plus
  an `engine_decisions` audit table (every automatic or manual ramp decision,
  with reasons, so the dashboard's alerts feed has real history), and
  everything added for the above (`RecipientList`/`Recipient`,
  `RampAnchor`/`RampSettings`, `OAuthToken`/`PostmasterMetric`/
  `SndsStatusCheck`, SMTP credential fields on `IpPool`, variant/reply-to
  fields on `Campaign`).
- **`server/lib/ramp-schedule.ts`** - the per-IP ramp curve from plan section 4,
  anchored exactly at the plan's named checkpoints (day 1/7/14/21/28, then a
  flat 100k/day ceiling), interpolated geometrically in between.
- **`server/lib/decision-engine.ts`** - the threshold table from plan section 6
  (complaint rate, bounce rates, blacklist/SNDS/spamtrap/seed-placement
  signals), returning `advance | freeze | rollback_50 | pause`.
- **`server/lib/powermta-log.ts`** - parser for PowerMTA's accounting log,
  matched against the REAL field layout confirmed on the production box
  (`type,bounceCat,vmta,jobId,envId,dsnDiag`), not PowerMTA's generic
  documented default.
- **`server/jobs/ramp-scheduler.ts`** - the automatic scheduler (reads health
  metrics -> decision engine -> writes `warmup_state`) *and* the manual
  override path (`applyManualAction`: pause/resume/freeze/force-advance/
  rollback) - both go through the same audit-logged write path.
  `computeHealthMetrics` reads real blacklist/SNDS/Postmaster/seed-placement
  signals now, not hardcoded "always healthy" stubs.
- **`server/api/ip-pool/*`** - list, create, detail (with 30-day history for
  charts), edit (including SMTP credentials + VirtualMTA name), retire,
  manual actions, and "run scheduler now".
- **`server/api/dashboard/summary.get.ts`** - aggregate totals, status
  breakdown, progress toward 1M/day, and a cross-IP alerts feed.
- **A real Nuxt UI application**, not a placeholder page:
  - Dashboard-style layout (`app/layouts/default.vue`) with a proper sidebar
    nav across Dashboard / IP Pool / DNS Health / Campaigns / Recipient
    Lists / Settings.
  - **Dashboard** (`app/pages/index.vue`): aggregate stat cards, progress bar
    toward the 1M/day goal, and a live alerts/decisions feed.
  - **IP Pool** (`app/pages/ip-pool/index.vue`): real data table, "Add IP"
    form (validated client- and server-side with Zod), status badges,
    "Sending" status badge.
  - **IP detail** (`app/pages/ip-pool/[id].vue`): PowerMTA SMTP credentials
    form (host/port/username/password/VirtualMTA name, password encrypted
    at rest), manual control buttons (Pause/Resume/Freeze/Force advance/
    Rollback 50%/run scheduler now), a target-vs-sent volume chart
    (Chart.js), current health metrics, a seed inbox-placement breakdown
    (inbox/spam/missing, 30d), full decision history, and recent bounce
    events.
  - **DNS Health** (`app/pages/dns-health/index.vue`): real, live SPF/DKIM/
    DMARC/blacklist checks (via Node's built-in `dns/promises`, no external
    API) for configured domains, plus a PTR/rDNS check for every active IP,
    a pass/warn/fail summary, and full check history. Verified against real
    DNS (google.com's actual SPF/DMARC records, and correctly caught that a
    real DKIM selector had been revoked).
  - **Campaigns** (`app/pages/campaigns/index.vue`): create campaigns
    (subject + rotating variants, from name/email, reply-to, HTML + plain
    text body, `List-Unsubscribe` config, a configurable recipient list or
    the legacy engagement-tier targeting), import audience data from pasted
    CSV (`email,YYYY-MM-DD` of last in-app activity), and a **"Send now"**
    action that dispatches real email through PowerMTA, respecting each
    IP's remaining per-ISP quota for the day.
  - **Recipient Lists** (`app/pages/recipient-lists/index.vue`): create/
    upload/delete real recipient lists (`email,first_name` CSV).
  - **Settings** (`app/pages/settings/index.vue`): a ramp-curve editor
    (anchors + ISP split + ceiling), Google Postmaster Tools/Microsoft SNDS
    OAuth "Connect" flow, JMRP IMAP mailbox settings, bulk CSV seed-account
    import + a paginated/searchable seed account table (bulk delete too),
    and the PowerMTA accounting log path - secrets are AES-256-GCM
    encrypted at rest (`server/lib/secrets.ts`), write-only from the
    browser's perspective, never echoed back decrypted.
- **`docker-compose.yml`** - local Postgres + Redis for development.

Everything above has been run end-to-end against both a real (dockerized)
Postgres/Redis and the real production PowerMTA box: created an IP with its
real SMTP credentials, created a campaign + recipient list, dispatched a
real send through PowerMTA (a real `messageId` came back), and confirmed
the one-click unsubscribe endpoint correctly suppresses the recipient -
not just unit tests. Along the way this also caught and fixed a real
cold-start bug: a freshly-added IP had zero quota for "today" (the
scheduler only ever wrote *tomorrow's* target), so day 1 couldn't send
anything until a day boundary passed - `server/api/ip-pool/index.post.ts`
now seeds today's `warmup_state` immediately on IP creation. Earlier
sessions also caught and fixed an SSR hydration mismatch from
locale-dependent date formatting, and a UTC-vs-local-time day-boundary bug.

## Not built yet (intentionally deferred)

- Scheduling DNS checks automatically (currently manual-trigger only, by
  design for this pass - see IP_WARMUP_PLAN.md discussion). DNSBL checks
  were added to this same manual-trigger run rather than the automatic
  `reputation-poll` job, for consistency with that existing design choice.
- Auth/login (intentionally skipped for now per the client's call - internal
  use only at this stage).
- The exact Google Postmaster Tools v2 API request shape and Microsoft
  SNDS's current (undocumented-stable) data endpoint - both were
  implemented against the best available public information, but need
  live verification once real OAuth apps are registered and connected
  (the OAuth connect flow itself is solid/standards-based either way).
- A live-verified `process-x-job`/`jobid-header X-Job` directive on the
  PMTA box's `<source>` blocks - `server/lib/mailer.ts` sends the `X-Job`
  header assuming PowerMTA is configured to echo it into the accounting
  log's `jobId` field (needed for bounce/delivery correlation and JMRP
  attribution); this should be confirmed/added on the server if not
  already present.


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
data yet, it should advance from day 1 (500/day) to day 2 (1,000/day). In
production this runs automatically once daily (`server/lib/worker.ts`'s
`ramp-scheduler` repeatable job) - this is for testing it on demand.

## Going live: what needs doing on the PowerMTA box itself

These are real operational steps outside this codebase, per-IP:

1. **Add a `<smtp-user>` + `<source>` block** on the PMTA box for this IP
   (see the conversation history / `IP_WARMUP_PLAN.md` for the exact
   pattern used for `server1` - an additive file under
   `/etc/pmta/parameters/`, never touching the shared/pre-existing config).
   Enter that login + the IP's VirtualMTA name on this IP's detail page
   here (**IP Pool -> (the IP) -> PowerMTA SMTP credentials**).
2. **Enable job-id echoing** on that `<source>` block so bounce/delivery
   correlation and JMRP attribution work:
   ```
   process-x-job yes
   jobid-header X-Job
   ```
   (`server/lib/mailer.ts` sends this header on every send; without this,
   sends still work, bounce/delivery ingestion just can't correlate them
   back to a specific `send_events` row by job id - it'll still attribute
   by `vmta` to the right IP either way.)
3. **Deploy the accounting-log shipper** (`scripts/pmta-log-shipper.sh`) on
   the PMTA box via cron - see the comment at the top of that script for
   the exact cron line. This is what feeds real bounce/delivery data into
   `computeHealthMetrics` instead of relying only on manually-triggered
   checks.
4. **Register OAuth apps** for Google Postmaster Tools (Google Cloud
   Console) and Microsoft SNDS (Azure AD app registration) if you want
   those reputation signals live - enter the Client ID/Secret and click
   Connect on the Settings page. Both need the redirect URI
   `<PUBLIC_BASE_URL>/api/oauth/google-postmaster/callback` /
   `.../microsoft-snds/callback` registered on the provider's side.
5. **Enroll in Microsoft JMRP** (same portal as SNDS enrollment) and point
   its complaint reports at the same mailbox already used for
   `marketing.<domain>`'s real MX, then fill in that mailbox's IMAP
   details on the Settings page's JMRP fields.

