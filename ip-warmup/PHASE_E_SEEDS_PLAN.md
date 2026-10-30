# Phase E — Seed accounts & inbox-placement monitoring

Expands on `IP_WARMUP_PLAN.md` section 9 ("Seed & Reputation Monitoring
Setup") into a concrete implementation plan, now that seed accounts are
actually being provisioned at real scale.

## Context

`ip-warmup`'s ramp decision engine (`server/lib/decision-engine.ts`) already has
`HealthMetrics.seedSpamPlacement` / `seedSpamPlacementRepeated` fully wired into
`evaluateHealth()` (pause on repeated spam-folder placement across seeds, freeze on
a single hit in the current window). Today both are hardcoded to `false` in
`server/jobs/ramp-scheduler.ts` (`computeHealthMetrics`, lines ~90-91) — this phase
replaces that stub with a real pipeline.

The schema already has the two core models for this, unused until now:

```prisma
model SeedAccount {
  id              Int          @id @default(autoincrement())
  provider        SeedProvider // gmail_workspace | outlook
  address         String       @unique
  credentialsRef  String
  encryptedSecret String?      // AES-256-GCM via server/lib/secrets.ts
  placementChecks PlacementCheck[]
}

model PlacementCheck {
  id            BigInt           @id @default(autoincrement())
  seedAccountId Int
  sendEventId   BigInt?
  folder        PlacementFolder? // inbox | spam | missing
  checkedAt     DateTime
}
```

`SendEvent.campaignId` is already nullable, so seed-probe sends can reuse the
existing `SendEvent` / `WarmupState` quota-accounting machinery with **no schema
change** needed for that part.

## Locked decisions (already made with the user)

- **Seed send trigger**: independent scheduled probe, decoupled from real
  campaigns (not piggybacked on campaign dispatch).
- **Seed mailbox source**: user will bulk-import **~4,000 Google Workspace
  mailboxes** via CSV, in the **same 4-column format vibemAIler already uses**
  for its sender lists: `email,username,display_name,password` (no header
  required; a literal header row is detected by value and skipped).
- **Quota accounting**: seed probe sends **count against the IP's daily ramp
  volume cap** — they consume real `WarmupState.sentVolume`, same as campaign
  sends. (Flagged risk: on very low-volume early ramp days, a probe could eat
  most/all of that day's quota — mitigated via a tunable sample size, not a
  hardcoded reservation.)
- **Probe sample size per cycle**: rotating sample (not the full 4,000 every
  cycle) — cycles through the whole pool over time, smaller bursts per run.

## Build plan

### E1. Bulk seed import
- `server/lib/seed-account-import.ts` — `parseSeedAccountCsv(csv)`:
  - 4 columns: `email,username,display_name,password`.
  - Mirrors ip-warmup's existing in-house parser convention (see
    `recipient-import.ts`, `audience-import.ts`) — plain split, basic
    double-quote handling, header-row detection by value, trim, dedupe by
    email (case-insensitive).
  - Validates email shape; requires non-empty password.
- `server/lib/seed-account-import.test.ts` — unit tests, same style as
  `recipient-import.test.ts`.
- `server/api/seed-accounts/import.post.ts`:
  - zod-validates `{ csv: string, provider: 'gmail_workspace' | 'outlook' }`
    (one provider value applies to the whole batch — matches "4,000 Google
    Workspace mailboxes" being one homogeneous upload).
  - Parses, encrypts each password via `encryptSecret()` (this model already
    encrypts, unlike vibemAIler's plaintext `SenderCredential` — keep that
    convention), bulk-inserts via `prisma.seedAccount.createMany({ data,
    skipDuplicates: true })` chunked at ~2000 rows/batch (matches vibemAIler's
    `chunk()` precedent).
  - Returns `{ imported, skipped }`.
- Settings UI (`app/pages/settings/index.vue`):
  - Add a bulk CSV import option (textarea, same pattern as Recipient Lists'
    `csvText` + `UTextarea`) alongside/replacing the current one-by-one
    "Add seed account" form.
  - At 4,000 rows, the existing flat seed-account list needs to become a
    paginated/searchable table; add bulk delete.

### E2. ISP classification for seed accounts
- Use `SeedAccount.provider` directly instead of sniffing the email's domain
  (`classifyIspGroup` in `campaign-dispatch.ts` only matches literal
  `gmail.com`/`outlook.com`/etc. — wrong here since these are custom-domain
  Workspace/Exchange mailboxes):
  - `gmail_workspace` → `IspGroup.gmail`
  - `outlook` → `IspGroup.outlook`
- Also drives which IMAP host/folder names to use per account (see E4).

### E3. Seed probe send job — `server/jobs/seed-probe.ts`
- New BullMQ job, own schedule (tunable; start around every few hours).
- Per active + sendable IP (`isIpSendable`, same as `campaign-dispatch.ts`):
  - Compute remaining quota per ISP group from today's `WarmupState` rows
    (reuse/extract the quota-map logic already in `campaign-dispatch.ts` into
    a shared helper if clean to do so).
  - Pick a **rotating sample** of seed accounts (configurable sample size via
    Settings, e.g. default ~50-100/cycle) using a persisted cursor/offset so
    the full pool gets covered over time rather than repeatedly hitting the
    same accounts.
  - Build a **fixed internal probe template** (not real campaign content —
    keeps this decoupled per the locked "independent probe" decision).
  - Send via the existing `mailer.ts` SMTP path (either reuse
    `sendCampaignMail` with a minimal synthetic campaign-shaped object, or add
    a small dedicated `sendSeedProbeMail` helper — decide at implementation
    time, whichever is cleaner).
  - On success: write a `SendEvent` with `campaignId: null`, `recipient` =
    seed address, `ispGroup` from E2, `jobId`/`messageId` as usual; increment
    `WarmupState.sentVolume` in the same transaction — this is what makes it
    "count against ramp quota."
  - On failure: skip, don't consume quota (same pattern as
    `campaign-dispatch.ts`).
  - Stop once today's remaining quota for that ISP group is exhausted.

### E4. Placement-check job — `server/jobs/seed-placement-poll.ts`
- New BullMQ job, own schedule (tunable; offset after probe sends to give
  mail time to land, e.g. every 15-30 min).
- **Cannot** be one sequential loop like the single-mailbox JMRP poller — at
  4,000 accounts this needs a concurrency-limited worker pool (BullMQ
  `concurrency` setting, default low — e.g. 10-20 parallel IMAP connections,
  tunable) spread across the polling window, specifically to avoid
  Google/Microsoft flagging simultaneous mass IMAP logins as suspicious.
- Per seed account (one job per account per cycle):
  - Connect via IMAP (`imapflow`, same library as `jmrp-poll.ts`).
  - Host/folder names per E2's provider:
    - Gmail Workspace: `imap.gmail.com:993`, Spam = `[Gmail]/Spam`.
    - Outlook: confirm current correct IMAP host at implementation time
      (e.g. `outlook.office365.com:993`), Spam = `Junk Email`.
  - Check recent unseen messages in both Inbox and the Spam/Junk folder.
  - Match by the same `X-Job` header correlation used everywhere else in the
    app, to find the corresponding `SendEvent.jobId`.
  - Write a `PlacementCheck` row (`seedAccountId`, `sendEventId`,
    `folder: inbox | spam`), mark `\Seen`.
  - For seed-probe `SendEvent`s older than a timeout (e.g. ~2h) with no
    matching `PlacementCheck` anywhere yet → record `folder: missing`
    (message never visibly arrived — a meaningful signal on its own).

### E5. Wire the real signal into `computeHealthMetrics`
- `server/jobs/ramp-scheduler.ts`: replace the hardcoded
  `seedSpamPlacement: false, seedSpamPlacementRepeated: false` with real
  queries over `PlacementCheck` joined through `SendEvent.ipId`:
  - `seedSpamPlacement`: any `folder = 'spam'` in the rolling window (24h,
    matching the existing window param).
  - `seedSpamPlacementRepeated`: spam placements across ≥2 distinct seed
    accounts, or recurring across ≥2 consecutive windows/days (exact
    threshold to finalize during implementation).
- No changes needed in `decision-engine.ts` itself — already correct.

### E6. UI
- Settings: bulk CSV import + paginated/searchable seed account table (per
  E1).
- IP detail page: a placement-rate view (inbox/spam/missing split over time)
  for that IP, consistent with existing health displays.

## Resolved implementation details (as actually built)
- Probe cadence: every 4h. Default sample size: 50/cycle (tunable via the
  `seed_probe_sample_size` integration setting). Rotation uses
  `SeedAccount.lastProbedAt` ordered ascending (nulls first) rather than a
  separate cursor table - simpler, and self-healing if accounts are
  added/removed.
- Poll cadence: every 20 min, concurrency defaults to 15 (tunable via
  `seed_poll_concurrency`). Only polls seed accounts probed within the last
  48h, rather than the full pool every cycle, to bound IMAP connection
  volume to roughly the set of accounts that could plausibly have new mail.
- `sendCampaignMail` is reused via a synthetic campaign-shaped object (fixed
  subject/body, `campaignId: null`) rather than adding a separate
  `sendSeedProbeMail` helper - no meaningful difference in behavior needed.
- `seedSpamPlacementRepeated` = spam-folder placement across >= 2 distinct
  seed accounts in the rolling 24h window (not a multi-day streak).
- Outlook IMAP: `outlook.office365.com:993`, Junk folder `Junk Email`. Gmail
  Workspace: `imap.gmail.com:993`, Spam = `[Gmail]/Spam`.
- Added a nullable `SeedAccount.username` column (bulk CSV import always has
  a distinct username column, even though it equals the address for almost
  all real Gmail/Outlook mailboxes) and a `@@unique([seedAccountId, sendEventId])`
  constraint on `PlacementCheck` for idempotent re-polling.

## Status
Implemented (E1-E6) - see `server/lib/seed-account-import.ts`,
`server/api/seed-accounts/{import,bulk-delete}.post.ts`, `server/lib/seed-isp.ts`,
`server/jobs/seed-probe.ts`, `server/lib/concurrency.ts`,
`server/jobs/seed-placement-poll.ts`, `server/jobs/ramp-scheduler.ts`'s
`computeHealthMetrics`, and the Settings/IP-detail UI updates. All new pure
logic has unit tests (100/100 passing); the full probe send path was also
verified end-to-end against a local fake SMTP server (quota consumption,
`SendEvent`/`WarmupState` writes, rotation cursor) before being considered
done.
