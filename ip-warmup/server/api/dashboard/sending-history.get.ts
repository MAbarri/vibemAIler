import { prisma } from '../../lib/prisma'

export type SendingHistoryRange = '1d' | '3d' | '7d' | '30d' | 'all'

const RANGE_HOURS: Record<SendingHistoryRange, number | null> = {
  '1d': 24,
  '3d': 24 * 3,
  '7d': 24 * 7,
  '30d': 24 * 30,
  all: null,
}

interface BucketRow {
  bucket: Date
  count: bigint
}

interface PlacementBucketRow extends BucketRow {
  folder: 'inbox' | 'spam'
}

/**
 * Dashboard "Sending history" chart data: per-bucket Sent/Inbox/Spam
 * counts, optionally scoped to one IP. Aggregated in Postgres (date_trunc)
 * rather than pulled row-by-row into JS - matters once volume scales
 * toward the 1M/day target, not just at today's scale.
 *
 * Bucketed hourly for the 1-day range (a single day bucketed by day would
 * just be one bar), daily for everything wider.
 *
 * Important: Inbox/Spam can only ever reflect sends to seed accounts -
 * the only mailboxes this system has IMAP visibility into (see
 * server/jobs/seed-placement-poll.ts). Once real-audience campaigns are
 * the majority of volume, Sent will run well ahead of Inbox+Spam for the
 * same period - expected, not a bug (the UI surfaces this as a caption).
 */
export default defineEventHandler(async (event) => {
  const query = getQuery(event)
  const rangeParam = typeof query.range === 'string' ? query.range : '7d'
  const range: SendingHistoryRange = rangeParam in RANGE_HOURS ? (rangeParam as SendingHistoryRange) : '7d'
  const ipId = query.ipId ? Number(query.ipId) : null

  const hours = RANGE_HOURS[range]
  // Epoch, not "since forever is NULL", so the query stays a single shape either way.
  const since = hours === null ? new Date(0) : new Date(Date.now() - hours * 60 * 60 * 1000)
  const bucketUnit = range === '1d' ? 'hour' : 'day'

  const [sentRows, placementRows] = await Promise.all([
    prisma.$queryRaw<BucketRow[]>`
      SELECT date_trunc(${bucketUnit}, sent_at) AS bucket, COUNT(*) AS count
      FROM ip_warmup.send_events
      WHERE sent_at >= ${since}
        AND (${ipId}::int IS NULL OR ip_id = ${ipId})
      GROUP BY bucket
      ORDER BY bucket
    `,
    prisma.$queryRaw<PlacementBucketRow[]>`
      SELECT date_trunc(${bucketUnit}, se.sent_at) AS bucket, pc.folder::text AS folder, COUNT(*) AS count
      FROM ip_warmup.placement_checks pc
      JOIN ip_warmup.send_events se ON se.id = pc.send_event_id
      WHERE pc.folder IN ('inbox', 'spam')
        AND se.sent_at >= ${since}
        AND (${ipId}::int IS NULL OR se.ip_id = ${ipId})
      GROUP BY bucket, pc.folder
      ORDER BY bucket
    `,
  ])

  const bucketKey = (d: Date) => d.toISOString()

  const allBucketKeys = new Set<string>()
  for (const r of sentRows) allBucketKeys.add(bucketKey(r.bucket))
  for (const r of placementRows) allBucketKeys.add(bucketKey(r.bucket))

  const labels = [...allBucketKeys].sort()

  const sentByBucket = new Map(sentRows.map((r) => [bucketKey(r.bucket), Number(r.count)]))
  const inboxByBucket = new Map<string, number>()
  const spamByBucket = new Map<string, number>()
  for (const r of placementRows) {
    const key = bucketKey(r.bucket)
    const target = r.folder === 'inbox' ? inboxByBucket : spamByBucket
    target.set(key, Number(r.count))
  }

  return {
    range,
    bucketUnit,
    labels,
    sent: labels.map((l) => sentByBucket.get(l) ?? 0),
    inbox: labels.map((l) => inboxByBucket.get(l) ?? 0),
    spam: labels.map((l) => spamByBucket.get(l) ?? 0),
  }
})
