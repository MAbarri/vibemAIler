# IP Warmup System — Design & Rollout Plan

## 1. Context & Goal

- **Client goal:** Replace Amazon SES with a self-hosted sending stack and reach **1,000,000 marketing emails/day**.
- **Email type:** Marketing/bulk (not transactional).
- **Domain:** Existing domain with good sending history. IPs are brand new and must be warmed independently — domain reputation helps but does not substitute for IP reputation.
- **ISP mix:** Primarily **Gmail** and **Outlook/Microsoft**, so these two define the throttling and monitoring strategy.
- **Infrastructure:** Self-hosted **PowerMTA**, running on a client-provided VPS with dedicated IPs and port 25 open.
- **Orchestration system:** Custom-built, JS ecosystem (**Nuxt + PostgreSQL**, reusing the client's existing app stack), with a queue/scheduler layer (proposed: **Redis + BullMQ**, final choice pending client's research).
- **List quality:** Existing, good list, but **no historical email engagement data** (no opens/clicks from SES). In-app activity (logins, purchases) will be used as an engagement proxy, with real engagement tracked from day one going forward.
- **Seed/inbox placement monitoring:** In-house, using Google Workspace accounts (Gmail) the client controls, supplemented with Outlook.com/Hotmail seed accounts (Microsoft side).
- **Compliance:** Kept light for now (sending to seeds only at first), but **one-click unsubscribe / `List-Unsubscribe` header is treated as a hard deliverability requirement**, not optional legal housekeeping — Gmail and Yahoo enforce this for bulk senders.

## 2. Phased Rollout

### Phase 1 — Single IP Proof of Concept (Weeks 1–8)

Goal: warm **one IP** to a **100,000 emails/day** steady-state ceiling, and validate the entire system end to end at low-risk scale.

This phase proves:
- The ramp schedule is safe for Gmail + Outlook.
- The orchestration system (scheduler, feedback ingestion, decision engine, routing) works correctly.
- Seed monitoring and reputation feeds are wired up and produce trustworthy signal.
- List tiering via in-app activity proxy is viable, and real engagement data starts accumulating.

**Exit criteria for Phase 1** (all must hold for ~1–2 weeks at the 100k/day ceiling before scaling out):
- Complaint rate consistently < 0.1% (hard ceiling 0.3%, see §6).
- Hard bounce rate < 2%.
- No blacklist hits (Spamhaus, SNDS "red" status, etc.).
- Gmail Postmaster Tools spam rate below Google's threshold (< 0.10%, ideally near 0%).
- Seed tests show consistent inbox placement (not spam/missing) across Gmail and Outlook seeds.

### Phase 2 — Horizontal Scale-Out (Weeks ~6–16, overlapping)

Goal: replicate the proven process across the remaining IPs to reach **10 IPs × ~100k/day ≈ 1,000,000/day**.

- Request additional IPs from the client in **cohorts of 2–3**, not all 9 at once.
- Each new IP runs its own independent copy of the Phase 1 ramp schedule (§4) — new IPs are never fast-tracked just because the deadline is close.
- Stagger cohort start dates roughly 1–2 weeks apart so that at most one cohort is in early, fragile ramp stages at a time while others are mid/late ramp or already steady-state.
- The orchestration system already models multiple IPs from day one (§7–8), so Phase 2 is additive (new `ip_pool` rows), not a rebuild.

Example cohort timeline (adjust once Phase 1 real-world ceiling is confirmed):

| Cohort | IPs | Start | Reaches ~100k/day steady state |
|---|---|---|---|
| 0 (PoC) | 1 | Week 1 | Week 8 |
| 1 | 2–3 | Week 6 | Week 14 |
| 2 | 2–3 | Week 8 | Week 16 |
| 3 | 2–3 | Week 10 | Week 18 |

Total pool: 10 IPs, full 1M/day capacity realistically around **week 16–18**, not week 6–8 — this is called out explicitly so the client's expectations match reality. Phase 1's 100k/day target is a per-IP proof point, not the full-volume deadline.

## 3. Infrastructure Layer

- **MTA:** PowerMTA on the client-provided VPS.
  - VirtualMTA per IP, one VirtualMTA pool per "warmup cohort" so routing/throttling can be managed per cohort as well as per IP.
  - Per-destination-domain throttling configured conservatively for `gmail.com`/`googlemail.com` and `outlook.com`/`hotmail.com`/`live.com`/`msn.com`, looser for everything else.
  - PowerMTA accounting log (CSV) is the primary raw data source for the decision engine (bounce categories, delivery delays, FBL events if routed through PowerMTA).
- **IPs:** Starting with 1 of the 2–4 IPs the client's VPS provides (port 25 confirmed open). If deliverability issues are traced to a specific IP, request a replacement from the client rather than continuing to push a burned IP.
- **DNS/Auth (must be correct before any sending starts):**
  - Dedicated sending subdomain for bulk mail (e.g. `bulk.clientdomain.com` or `mail.clientdomain.com`), isolated from root domain / any transactional subdomain.
  - rDNS (PTR) for each IP, matching a hostname on the sending subdomain (e.g. `mta1.bulk.clientdomain.com`).
  - SPF record including the VPS IP(s).
  - DKIM selector + key per sending subdomain, signed by PowerMTA.
  - DMARC record at `p=none` initially (monitoring only), with a plan to move to `p=quarantine` then `p=reject` once volume and metrics are stable (tracked as a later follow-up, kept light per client's current priorities).
- **Hosting note:** Using the client's VPS as-is for now. If port 25 throughput, IP reputation, or network-level issues appear, the fallback is requesting a different IP/network from the client, or revisiting a mail-friendly dedicated host — not yet a blocker, just a flagged risk (see §10).

## 4. Ramp Schedule (per IP)

Applies to each IP independently, starting on its own "day 1." Numbers are starting targets to implement in the scheduler — the decision engine (§6) can slow, freeze, or (rarely, with care) accelerate these based on live signals. They assume the IP sends to a mixed Gmail/Outlook/other list, with per-ISP sub-caps (Outlook treated at least as conservatively as Gmail, since Outlook is historically stricter with new IPs).

| Day | Total/day | Gmail cap | Outlook cap | Other |
|---|---|---|---|---|
| 1 | 500 | 200 | 200 | 100 |
| 2 | 1,000 | 400 | 400 | 200 |
| 3 | 2,000 | 800 | 800 | 400 |
| 4 | 3,500 | 1,400 | 1,400 | 700 |
| 5 | 5,000 | 2,000 | 2,000 | 1,000 |
| 6 | 7,500 | 3,000 | 3,000 | 1,500 |
| 7 | 10,000 | 4,000 | 4,000 | 2,000 |
| 8–14 | 13k → 40k (≈ +25–30%/day) | scaled proportionally | scaled proportionally | scaled proportionally |
| 15–21 | 46k → 80k (≈ +15–18%/day) | scaled proportionally | scaled proportionally | scaled proportionally |
| 22–28 | 85k → 100k (≈ +5–8%/day, approaching ceiling) | scaled proportionally | scaled proportionally | scaled proportionally |
| 29–42 | Hold at 100k, confirm stability for exit criteria (§2) | — | — | — |

Notes:
- Growth rate deliberately slows as volume increases (S-curve), which is both safer and matches how real reputation-building works — the risk of a bad signal is more damaging at higher volume.
- "Gmail cap" / "Outlook cap" are not necessarily equal in practice — they start equal here, but the decision engine should be allowed to desync them per-ISP based on each ISP's own feedback (e.g. Postmaster Tools vs SNDS).
- This schedule is a starting hypothesis to implement, not a guarantee — Phase 1's real purpose is to find out where it needs adjusting.

## 5. List & Engagement Strategy

Since there's no historical open/click data from SES:

1. **Pre-warmup hygiene pass** on the full list:
   - Syntax + MX validation.
   - Disposable/role-address filtering (`info@`, `admin@`, known disposable domains).
   - Cross-reference against any exportable historical SES bounce/complaint data, if it exists — treat prior hard bounces/complaints as suppressed from the start.
2. **Warmup send order (proxy tiering), in absence of email engagement data:**
   - Tier 1: users with recent in-app activity (e.g. login or purchase within last 30 days).
   - Tier 2: users with activity within 90 days.
   - Tier 3: everyone else.
   - Early ramp days draw exclusively from Tier 1; lower tiers blend in as volume needs grow and as real email engagement data starts to accumulate.
3. **From day one**, every send is instrumented with open tracking pixel + click tracking, feeding the `engagement_events` table (§8). By roughly week 2–3 of Phase 1, real engagement data should be mature enough to start superseding the in-app proxy for tiering decisions.
4. **Suppression is permanent** for hard bounces, spam complaints, and unsubscribes — never re-mailed, regardless of IP/cohort.

## 6. Decision Engine — Thresholds & Actions

The orchestration system should evaluate these per IP, per ISP, on a rolling basis (recommend rolling 24h and rolling 7-day windows), and apply the **most severe applicable action**.

| Signal | Warning threshold | Critical threshold | Action on warning | Action on critical |
|---|---|---|---|---|
| Complaint rate | > 0.10% | > 0.30% | Freeze ramp (hold current volume, no increase next cycle) | Roll back volume by 50%, alert ops |
| Hard bounce rate | > 2% | > 5% | Freeze ramp | Roll back volume by 50%, alert ops |
| Soft bounce / deferral rate | > 10% | > 20% | Freeze ramp | Reduce sending rate (slow down, don't necessarily cut volume), alert ops |
| Spamtrap-pattern bounce codes | any | — | Pause IP entirely, alert ops immediately | — |
| Blacklist hit (Spamhaus, etc.) | any | — | Pause IP, alert ops immediately | — |
| SNDS status | "yellow" | "red" | Freeze ramp | Pause IP, alert ops |
| Gmail Postmaster spam rate | > 0.08% | > 0.10% (Google's own bad-reputation line) | Freeze ramp | Roll back volume by 50%, alert ops |
| Seed test: spam-folder placement | any seed lands in spam | repeated across multiple seeds/days | Freeze ramp, investigate content/list segment | Roll back + alert ops |

"Freeze" = next day's scheduled target is held flat instead of increasing. "Roll back" = next day's target is reduced from the current day's actual volume. A paused IP requires manual review before re-entering the ramp (not an automatic resume).

## 7. System Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                         Nuxt App (dashboard + API)               │
│   - Ops dashboard: per-IP ramp status, health scores, overrides  │
│   - Campaign intake API                                          │
└───────────────────────────────┬───────────────────────────────────┘
                                 │
                 ┌───────────────┴────────────────┐
                 │        PostgreSQL (state)       │
                 │  ip_pool, warmup_state,          │
                 │  send_events, bounce_events,      │
                 │  complaint_events, engagement_events,
                 │  seed_accounts, placement_checks, │
                 │  campaigns, suppression_list      │
                 └───────────────┬────────────────┘
                                 │
                 ┌───────────────┴────────────────┐
                 │     Redis + BullMQ (jobs/queues) │
                 │  - daily ramp scheduler job       │
                 │  - log ingestion workers           │
                 │  - seed poller workers             │
                 │  - decision engine job             │
                 │  - campaign dispatch workers        │
                 └───────────────┬────────────────┘
                                 │
         ┌───────────────────────┼───────────────────────┐
         │                       │                        │
┌────────┴────────┐   ┌──────────┴─────────┐   ┌──────────┴──────────┐
│   PowerMTA        │   │  External feeds     │   │  Seed accounts       │
│  (VirtualMTAs,     │   │  - Google Postmaster │   │  - Gmail (Workspace) │
│   per-domain       │◄──┤    Tools API         │   │  - Outlook.com        │
│   throttling,       │   │  - Microsoft SNDS     │   │  polled via           │
│   accounting log)   │   │  - Microsoft JMRP     │   │  IMAP/API for         │
│                     │   │  - DNSBL lookups       │   │  inbox placement       │
└─────────────────────┘   └──────────────────────┘   └───────────────────────┘
```

**Flow:**
1. Campaign intake → dispatch worker pulls recipients per current tiering (§5), respects each IP's remaining daily quota (§4), and hands off to PowerMTA via the appropriate VirtualMTA.
2. PowerMTA accounting log + external feeds are continuously ingested into Postgres by dedicated workers.
3. The decision engine job runs on a schedule (e.g. hourly for critical checks, daily for ramp-advance decisions) and writes the next day's per-IP/per-ISP targets into `warmup_state`.
4. The dashboard reads directly from Postgres for visibility and manual override capability (pause/resume/adjust an IP).

## 8. Data Model (Postgres schema sketch)

```sql
-- One row per physical sending IP
CREATE TABLE ip_pool (
    id              SERIAL PRIMARY KEY,
    ip_address      INET NOT NULL UNIQUE,
    hostname        TEXT NOT NULL,          -- rDNS hostname
    cohort          INT NOT NULL,           -- 0 = PoC, 1, 2, 3... for Phase 2 cohorts
    status          TEXT NOT NULL DEFAULT 'warming', -- warming | steady_state | frozen | paused | retired
    warmup_day      INT NOT NULL DEFAULT 1, -- days since this IP started its own ramp
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Daily computed targets per IP, per ISP group
CREATE TABLE warmup_state (
    id              SERIAL PRIMARY KEY,
    ip_id           INT NOT NULL REFERENCES ip_pool(id),
    date            DATE NOT NULL,
    isp_group       TEXT NOT NULL,          -- 'gmail' | 'outlook' | 'other'
    target_volume   INT NOT NULL,
    sent_volume     INT NOT NULL DEFAULT 0,
    status          TEXT NOT NULL DEFAULT 'planned', -- planned | in_progress | frozen | rolled_back
    UNIQUE (ip_id, date, isp_group)
);

-- Every send attempt, for volume accounting and joins to bounce/engagement
CREATE TABLE send_events (
    id              BIGSERIAL PRIMARY KEY,
    ip_id           INT NOT NULL REFERENCES ip_pool(id),
    campaign_id     INT REFERENCES campaigns(id),
    recipient       TEXT NOT NULL,
    isp_group       TEXT NOT NULL,
    sent_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    message_id      TEXT UNIQUE
);

CREATE TABLE bounce_events (
    id              BIGSERIAL PRIMARY KEY,
    send_event_id   BIGINT REFERENCES send_events(id),
    ip_id           INT NOT NULL REFERENCES ip_pool(id),
    bounce_type     TEXT NOT NULL,          -- hard | soft | block | deferral | spamtrap_suspected
    smtp_code       TEXT,
    reason          TEXT,
    occurred_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE complaint_events (
    id              BIGSERIAL PRIMARY KEY,
    send_event_id   BIGINT REFERENCES send_events(id),
    ip_id           INT NOT NULL REFERENCES ip_pool(id),
    source           TEXT NOT NULL,         -- 'yahoo_fbl' | 'microsoft_jmrp' | ...
    occurred_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE engagement_events (
    id              BIGSERIAL PRIMARY KEY,
    send_event_id   BIGINT REFERENCES send_events(id),
    event_type      TEXT NOT NULL,          -- 'open' | 'click'
    occurred_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE seed_accounts (
    id              SERIAL PRIMARY KEY,
    provider        TEXT NOT NULL,          -- 'gmail_workspace' | 'outlook'
    address         TEXT NOT NULL UNIQUE,
    credentials_ref TEXT NOT NULL           -- pointer to secrets store, not raw creds
);

CREATE TABLE placement_checks (
    id              BIGSERIAL PRIMARY KEY,
    seed_account_id INT NOT NULL REFERENCES seed_accounts(id),
    send_event_id   BIGINT REFERENCES send_events(id),
    folder          TEXT,                   -- 'inbox' | 'spam' | 'missing'
    checked_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE campaigns (
    id              SERIAL PRIMARY KEY,
    name            TEXT NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE suppression_list (
    id              SERIAL PRIMARY KEY,
    recipient       TEXT NOT NULL UNIQUE,
    reason          TEXT NOT NULL,          -- 'hard_bounce' | 'complaint' | 'unsubscribe'
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Recency-based tiering input, sourced from the client's existing app DB
CREATE TABLE engagement_proxy (
    recipient       TEXT PRIMARY KEY,
    last_app_activity_at TIMESTAMPTZ,
    tier            INT NOT NULL            -- 1 | 2 | 3, derived from recency
);
```

## 9. Seed & Reputation Monitoring Setup (do before Phase 1 sending starts)

- [ ] Register domain + subdomain with **Google Postmaster Tools** (requires DKIM-verified domain).
- [ ] Register sending IP(s) with **Microsoft SNDS**.
- [ ] Sign up for **Microsoft JMRP** complaint feedback loop.
- [ ] Sign up for Yahoo complaint feedback loop (low priority given ISP mix, but cheap to set up).
- [ ] Provision Google Workspace seed accounts (client-controlled) and wire up polling (Gmail API or IMAP) into `placement_checks`.
- [ ] Provision a handful of free Outlook.com/Hotmail seed accounts, same polling pattern.
- [ ] Confirm SPF/DKIM/DMARC (`p=none` to start) are live and passing before the first warmup send.

## 10. Risks & Open Items

- **Per-IP ceiling is a planning assumption (100k/day), not yet proven** — Phase 1's primary output is confirming or correcting this number before Phase 2 scale-out math is finalized.
- **VPS/network reputation unknown** — this is a new IP block from the client's VPS provider; if deliverability problems trace back to the network itself (not sending practice), the plan is to request a different IP from the client rather than keep pushing through it.
- **Queue technology not finalized** — Redis + BullMQ proposed as a natural fit for the Nuxt/Node stack; confirm once the client finishes evaluating options.
- **DMARC enforcement progression** (`none` → `quarantine` → `reject`) and fuller CAN-SPAM/GDPR handling are intentionally deferred — flagged here so they aren't forgotten once sending moves beyond seed accounts to the full list.
- **Engagement-proxy tiering is a temporary bridge** — should be formally reviewed around week 3–4 of Phase 1 to confirm real engagement data is reliable enough to take over primary tiering duty.
