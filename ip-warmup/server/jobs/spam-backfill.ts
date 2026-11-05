/**
 * One-time sweep for the historical spam-placement backlog that server/jobs/
 * seed-placement-poll.ts's regular cycle can't reach: that poller only
 * searches *unseen* messages, but every spam-folder hit it ever found was
 * already flagged \Seen as part of recording it - so once reportNotSpam()
 * was added, it only applies to *new* probe sends going forward, never to
 * the backlog that already landed in spam before that.
 *
 * This finds every PlacementCheck still sitting uncorrected
 * (folder = 'spam', correctedAt = null), re-opens each affected seed's
 * Spam/Junk folder, searches ALL messages (not just unseen) for the
 * matching X-Job header, and applies the same reportNotSpam() correction.
 * Safe to re-run - already-corrected rows are excluded by the query.
 */
import { ImapFlow } from 'imapflow'
import { simpleParser } from 'mailparser'
import type { SeedAccount } from '@prisma/client'
import { prisma } from '../lib/prisma'
import { decryptSecret } from '../lib/secrets'
import { getIntegrationSetting } from '../lib/integration-settings'
import { mapWithConcurrency } from '../lib/concurrency'
import { PROVIDER_IMAP, reportNotSpam } from './seed-placement-poll'

const DEFAULT_CONCURRENCY = 15

export interface SpamBackfillSummary {
  accountsProcessed: number
  corrected: number
  stillPending: number
  failedAccounts: number
}

interface PendingItem {
  placementCheckId: bigint
  jobId: string
}

async function backfillOneAccount(seed: SeedAccount, items: PendingItem[]): Promise<number> {
  if (!seed.encryptedSecret) return 0

  const { host, port, spamMailbox } = PROVIDER_IMAP[seed.provider]
  const username = seed.username ?? seed.address
  const password = decryptSecret(seed.encryptedSecret)

  const client = new ImapFlow({
    host,
    port,
    secure: true,
    auth: { user: username, pass: password },
    logger: false,
  })

  const pendingByJobId = new Map(items.map((i) => [i.jobId, i.placementCheckId]))
  let corrected = 0

  await client.connect()
  try {
    let lock
    try {
      lock = await client.getMailboxLock(spamMailbox)
    } catch {
      return 0 // no spam folder under this name for this account - nothing to do
    }

    try {
      // Unlike the live poller's `seen: false` search, these messages are
      // already \Seen (the original poll flagged them after recording the
      // placement) - search everything so the backlog is actually found.
      const uids = await client.search({ all: true })
      if (!uids) return 0

      for (const uid of uids) {
        if (pendingByJobId.size === 0) break // every targeted message for this account is handled

        const message = await client.fetchOne(uid, { source: true })
        if (!message || !message.source) continue

        const parsed = await simpleParser(message.source)
        const header = parsed.headers.get('x-job')
        const jobId = typeof header === 'string' ? header : null
        if (!jobId || !pendingByJobId.has(jobId)) continue

        const placementCheckId = pendingByJobId.get(jobId)!
        const ok = await reportNotSpam(client, uid, placementCheckId)
        if (ok) {
          corrected += 1
          pendingByJobId.delete(jobId)
        }
      }
    } finally {
      lock.release()
    }
  } finally {
    await client.logout()
  }

  return corrected
}

export async function backfillSpamCorrections(): Promise<SpamBackfillSummary> {
  const summary: SpamBackfillSummary = { accountsProcessed: 0, corrected: 0, stillPending: 0, failedAccounts: 0 }

  const pending = await prisma.placementCheck.findMany({
    where: { folder: 'spam', correctedAt: null, sendEvent: { jobId: { not: null } } },
    include: { seedAccount: true, sendEvent: { select: { jobId: true } } },
  })

  if (pending.length === 0) return summary

  const bySeed = new Map<number, { seed: SeedAccount; items: PendingItem[] }>()
  for (const p of pending) {
    if (!p.sendEvent?.jobId) continue
    const entry = bySeed.get(p.seedAccountId) ?? { seed: p.seedAccount, items: [] }
    entry.items.push({ placementCheckId: p.id, jobId: p.sendEvent.jobId })
    bySeed.set(p.seedAccountId, entry)
  }

  const concurrencyRaw = await getIntegrationSetting('seed_poll_concurrency')
  const concurrency = Math.max(1, Number(concurrencyRaw) || DEFAULT_CONCURRENCY)

  await mapWithConcurrency([...bySeed.values()], concurrency, async ({ seed, items }) => {
    try {
      const corrected = await backfillOneAccount(seed, items)
      summary.accountsProcessed += 1
      summary.corrected += corrected
      summary.stillPending += items.length - corrected
    } catch (err) {
      summary.failedAccounts += 1
      // eslint-disable-next-line no-console
      console.error(`[spam-backfill] failed for ${seed.address}:`, err)
    }
  })

  return summary
}
