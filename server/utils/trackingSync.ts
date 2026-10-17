import { listSinkEvents } from './sink'
import { getSinkApiToken } from './appSettings'
import { registerTrackingSync, unregisterTrackingSync, isTrackingSyncRunning } from './activeTrackingSyncs'

/** Extracts the per-recipient `t` token from a Sink hit's raw querystring —
 * same logic the live webhook uses (server/routes/webhooks/sink-click.post.ts)
 * to map a hit back to an EmailSend, shared here so both paths agree. */
export function extractTrackingToken(query: string | undefined | null): string | null {
  if (!query) return null
  return new URLSearchParams(query).get('t')
}

const PAGE_LIMIT = 500
// Safety cap per slug — 100 pages * 500 rows = 50,000 events before a sync
// gives up paginating further and just logs a warning (see below). Plenty
// for realistic per-run engagement volumes; exists so a pathological case
// (e.g. a bot hammering a link) can't turn one "Sync" click into an
// unbounded loop of Sink API calls.
const MAX_PAGES_PER_SLUG = 100
// Keeps the EmailSend/ListRecipient recompute passes from firing hundreds
// of sequential round-trips one at a time on a run with heavy engagement.
const CONCURRENCY = 20

async function runInBatches<T>(items: T[], size: number, fn: (item: T) => Promise<void>) {
  for (let i = 0; i < items.length; i += size) {
    await Promise.all(items.slice(i, i + size).map(fn))
  }
}

/**
 * Pulls every Sink access-log event for one slug within [startAt, endAt]
 * (inclusive, unix seconds), paging backwards through time whenever a page
 * comes back full — Sink's `/api/logs/events` has no cursor, just
 * startAt/endAt/limit (see the Sink fork's server/api/logs/events.get.ts),
 * so narrowing endAt to just before the oldest event seen so far is how you
 * get the next page.
 */
async function fetchAllSinkEvents(
  domain: string,
  token: string,
  slug: string,
  startAt: number,
  endAt: number,
  appendLog: (line: string) => Promise<void>
): Promise<{ query: string, timestamp: number }[]> {
  const events: { query: string, timestamp: number }[] = []
  let windowEnd = endAt
  for (let page = 0; page < MAX_PAGES_PER_SLUG && windowEnd >= startAt; page++) {
    const batch = await listSinkEvents(domain, token, { slug, startAt, endAt: windowEnd, limit: PAGE_LIMIT })
    events.push(...batch)
    if (batch.length < PAGE_LIMIT) break

    const oldest = Math.min(...batch.map(e => e.timestamp))
    if (!Number.isFinite(oldest) || oldest > windowEnd) break // defensive — shouldn't happen
    windowEnd = oldest - 1

    if (page === MAX_PAGES_PER_SLUG - 1) {
      await appendLog(`Warning: hit the ${MAX_PAGES_PER_SLUG}-page safety cap for slug "${slug}" — some older events in this run's window may not have been scanned.`)
    }
  }
  return events
}

interface TrackedLinkRow {
  kind: string
  sinkDomain: string
  sinkSlug: string
  originalUrl: string
}

interface HitAgg {
  count: number
  firstAt: Date
  lastAt: Date
  lastUrl?: string
}

/**
 * Kicks off (without awaiting the whole thing) a tracking-sync job for one
 * CampaignRun — mirrors mtaServerInstall.ts's startMtaServerInstall shape:
 * validates + flips status synchronously (so the API route can await just
 * that much and return quickly), then lets the actual Sink pull + merge
 * continue in the background, checkpointing progress into
 * CampaignRun.trackingSyncLog as it goes.
 */
export async function startCampaignRunTrackingSync(campaignId: number, runId: number): Promise<void> {
  if (isTrackingSyncRunning(runId)) throw new Error('A sync is already in progress for this run')

  const run = await prisma.campaignRun.findFirst({ where: { id: runId, campaignId } })
  if (!run) throw new Error('Run not found')

  const trackedLinkCount = await prisma.campaignTrackedLink.count({ where: { campaignId } })
  if (trackedLinkCount === 0) {
    throw new Error('This campaign has no tracked links — open/click tracking must be on and the campaign started at least once before syncing')
  }

  await prisma.campaignRun.update({
    where: { id: runId },
    data: { trackingSyncStatus: 'running', trackingSyncLog: '', trackingSyncStartedAt: new Date(), trackingSyncEndedAt: null }
  })

  registerTrackingSync(runId)
  void runTrackingSync(campaignId, runId).finally(() => unregisterTrackingSync(runId))
}

async function runTrackingSync(campaignId: number, runId: number): Promise<void> {
  let logBuffer = ''
  const appendLog = async (line: string) => {
    logBuffer += (logBuffer ? '\n' : '') + line
    await prisma.campaignRun.update({ where: { id: runId }, data: { trackingSyncLog: logBuffer } }).catch(() => {})
  }

  try {
    const run = await prisma.campaignRun.findUniqueOrThrow({ where: { id: runId } })
    const trackedLinks: TrackedLinkRow[] = await prisma.campaignTrackedLink.findMany({
      where: { campaignId },
      select: { kind: true, sinkDomain: true, sinkSlug: true, originalUrl: true }
    })

    const sinkToken = await getSinkApiToken()

    const startAt = Math.floor(run.startedAt.getTime() / 1000)
    const endAt = Math.floor((run.endedAt ?? new Date()).getTime() / 1000)
    await appendLog(`Starting sync for run #${runId} (${run.startedAt.toISOString()} → ${(run.endedAt ?? new Date()).toISOString()})...`)

    const sends = await prisma.emailSend.findMany({
      where: { runId },
      select: { id: true, token: true, recipientId: true, openCount: true, clickCount: true, openedAt: true, clickedAt: true }
    })
    const sendByToken = new Map(sends.map(s => [s.token, s]))
    const sendById = new Map(sends.map(s => [s.id, s]))
    await appendLog(`Loaded ${sends.length} tracked send(s) for this run.`)

    const openAgg = new Map<number, HitAgg>() // keyed by EmailSend.id
    const clickAgg = new Map<number, HitAgg>()

    for (const link of trackedLinks) {
      if (link.kind !== 'OPEN' && link.kind !== 'CLICK') continue

      const events = await fetchAllSinkEvents(link.sinkDomain, sinkToken, link.sinkSlug, startAt, endAt, appendLog)
      const map = link.kind === 'OPEN' ? openAgg : clickAgg
      let matched = 0

      for (const ev of events) {
        const token = extractTrackingToken(ev.query)
        if (!token) continue
        const send = sendByToken.get(token)
        if (!send) continue // not a send from this run (or a stale/foreign token) — ignore
        matched++

        const at = new Date(ev.timestamp * 1000)
        const existing = map.get(send.id)
        if (existing) {
          existing.count++
          if (at < existing.firstAt) existing.firstAt = at
          if (at > existing.lastAt) {
            existing.lastAt = at
            existing.lastUrl = link.originalUrl
          }
        } else {
          map.set(send.id, { count: 1, firstAt: at, lastAt: at, lastUrl: link.originalUrl })
        }
      }

      await appendLog(`Scanned slug "${link.sinkSlug}" (${link.kind}): ${events.length} event(s) found, ${matched} matched a recipient in this run.`)
    }

    // Merge-forward into EmailSend: counts/timestamps only ever move up
    // towards what Sink reports, never down — so re-running this sync any
    // number of times (including over a still-running run, or one the live
    // webhook already partially recorded) can only fill in gaps, never
    // double-count or regress anything.
    const touchedSendIds = new Set<number>([...openAgg.keys(), ...clickAgg.keys()])
    let newOpens = 0
    let newClicks = 0

    await runInBatches([...touchedSendIds], CONCURRENCY, async (sendId) => {
      const send = sendById.get(sendId)!
      const open = openAgg.get(sendId)
      const click = clickAgg.get(sendId)
      const data: { openCount?: number, openedAt?: Date, clickCount?: number, clickedAt?: Date, lastClickedUrl?: string } = {}

      if (open) {
        if (!send.openedAt) newOpens++
        data.openCount = Math.max(send.openCount, open.count)
        data.openedAt = send.openedAt && send.openedAt < open.firstAt ? send.openedAt : open.firstAt
      }
      if (click) {
        if (!send.clickedAt) newClicks++
        data.clickCount = Math.max(send.clickCount, click.count)
        data.clickedAt = send.clickedAt && send.clickedAt < click.firstAt ? send.clickedAt : click.firstAt
        data.lastClickedUrl = click.lastUrl
      }
      await prisma.emailSend.update({ where: { id: sendId }, data })
    })

    // Recompute this run's unique-opener/clicker counts directly from
    // EmailSend (a full recount, not incremental math), so totals stay
    // internally consistent no matter how many times sync runs. If this is
    // the campaign's current/latest run, also mirror it onto Campaign
    // itself — Campaign.openedCount/clickedCount are documented as tracking
    // only the latest run (see schema.prisma), older runs keep their own
    // frozen CampaignRun counts.
    const [openedCount, clickedCount] = await Promise.all([
      prisma.emailSend.count({ where: { runId, openedAt: { not: null } } }),
      prisma.emailSend.count({ where: { runId, clickedAt: { not: null } } })
    ])
    await prisma.campaignRun.update({ where: { id: runId }, data: { openedCount, clickedCount } })

    const latestRun = await prisma.campaignRun.findFirst({ where: { campaignId }, orderBy: { startedAt: 'desc' }, select: { id: true } })
    if (latestRun?.id === runId) {
      await prisma.campaign.update({ where: { id: campaignId }, data: { openedCount, clickedCount } })
    }

    // Recompute lifetime per-recipient flags (ListRecipient) for every
    // recipient this run actually touched — these mean "ever opened/clicked
    // anything", across every campaign that's reused this List, so they're
    // recomputed from ALL of that recipient's EmailSend rows, not just this
    // run's.
    const recipientIds = [...new Set(sends.map(s => s.recipientId).filter((v): v is number => v != null))]
    await runInBatches(recipientIds, CONCURRENCY, async (recipientId) => {
      const agg = await prisma.emailSend.aggregate({
        where: { recipientId },
        _min: { openedAt: true, clickedAt: true },
        _sum: { openCount: true, clickCount: true }
      })
      await prisma.listRecipient.update({
        where: { id: recipientId },
        data: {
          opened: agg._min.openedAt !== null,
          openedAt: agg._min.openedAt,
          openCount: agg._sum.openCount ?? 0,
          clicked: agg._min.clickedAt !== null,
          clickedAt: agg._min.clickedAt,
          clickCount: agg._sum.clickCount ?? 0
        }
      })
    })

    await appendLog(`Done — ${newOpens} new opener(s), ${newClicks} new clicker(s) found. Run totals: ${openedCount} opened, ${clickedCount} clicked.`)
    await prisma.campaignRun.update({ where: { id: runId }, data: { trackingSyncStatus: 'done', trackingSyncEndedAt: new Date() } })
  } catch (err: any) {
    await appendLog(`ERROR: ${err?.message || String(err)}`)
    await prisma.campaignRun.update({ where: { id: runId }, data: { trackingSyncStatus: 'error', trackingSyncEndedAt: new Date() } }).catch(() => {})
  }
}
