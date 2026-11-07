/**
 * Placement-check poller: for each seed account that's had *any* recent
 * send (a seed-probe test message OR a real campaign sent to the "Seed
 * Accounts" recipient list - server/api/seed-accounts/sync-to-recipient-
 * list.post.ts) still awaiting a result, connects via IMAP and checks
 * whether the matching message landed in Inbox or Spam/Junk (or never
 * visibly arrived at all).
 *
 * Unlike server/lib/jmrp-poll.ts (one mailbox, sequential), this can't be
 * a single sequential loop at seed-account scale - thousands of mailboxes
 * polled one after another would make each polling cycle take far too
 * long, and hammering Gmail/Outlook with that many *sequential* logins
 * from one process is still suspicious-looking traffic. Instead this caps
 * how many IMAP connections run *concurrently* (server/lib/concurrency.ts),
 * tunable via the `seed_poll_concurrency` integration setting.
 *
 * Which accounts to even bother polling is driven by SendEvent rows, not
 * SeedAccount.lastProbedAt - that field is only touched by
 * server/jobs/seed-probe.ts's own rotation, so selecting on it originally
 * meant campaign sends to the seed pool were invisible to this poller
 * entirely (no IMAP check ever attempted, not even "missing" - just
 * silently never looked at). Selecting on "has an unresolved SendEvent in
 * the recent window" instead covers both sources, since both create a
 * SendEvent row the same way (server/lib/mailer.ts's sendCampaignMail).
 */
import { ImapFlow } from 'imapflow'
import { simpleParser } from 'mailparser'
import type { SeedAccount, PlacementCheck } from '@prisma/client'
import { prisma } from '../lib/prisma'
import { decryptSecret } from '../lib/secrets'
import { getIntegrationSetting } from '../lib/integration-settings'
import { mapWithConcurrency } from '../lib/concurrency'

const DEFAULT_CONCURRENCY = 15
const RECENT_SEND_WINDOW_MS = 48 * 60 * 60 * 1000 // 48h
const MISSING_TIMEOUT_MS = 2 * 60 * 60 * 1000 // 2h

interface ProviderImapConfig {
  host: string
  port: number
  spamMailbox: string
}

export const PROVIDER_IMAP: Record<SeedAccount['provider'], ProviderImapConfig> = {
  gmail_workspace: { host: 'imap.gmail.com', port: 993, spamMailbox: '[Gmail]/Spam' },
  // Modern Microsoft 365 / Exchange Online IMAP endpoint - confirm this is
  // still current if seed polling starts failing en masse for Outlook
  // accounts (Microsoft has changed IMAP endpoints/auth requirements
  // before, same caution already noted for SNDS's own API).
  outlook: { host: 'outlook.office365.com', port: 993, spamMailbox: 'Junk Email' },
}

export interface SeedPlacementPollSummary {
  accountsPolled: number
  checked: number
  recorded: number
  missingRecorded: number
  failedAccounts: number
}

/**
 * The actual corrective action behind "report not spam": IMAP-moving a
 * message out of the Spam/Junk folder into Inbox. Both Gmail and
 * Microsoft 365 treat this the same as a user clicking "Not Spam"/"Not
 * Junk" in their web UI - a real input to their reputation/filtering
 * models, not just a locally-recorded observation. Exported so
 * server/jobs/spam-backfill.ts can reuse the exact same action for
 * already-\Seen historical hits the regular unseen-only poll can't reach.
 */
export async function reportNotSpam(client: ImapFlow, uid: number, placementCheckId: bigint): Promise<boolean> {
  try {
    await client.messageMove(uid, 'INBOX')
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(`[seed-placement-poll] failed to move spam-folder message (uid ${uid}) to Inbox:`, err)
    return false
  }
  await prisma.placementCheck.update({ where: { id: placementCheckId }, data: { correctedAt: new Date() } })
  return true
}

async function pollOneAccount(seed: SeedAccount): Promise<{ checked: number; recorded: number }> {
  if (!seed.encryptedSecret) return { checked: 0, recorded: 0 }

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

  let checked = 0
  let recorded = 0

  await client.connect()
  try {
    const mailboxes: { name: string; folder: 'inbox' | 'spam' }[] = [
      { name: 'INBOX', folder: 'inbox' },
      { name: spamMailbox, folder: 'spam' },
    ]

    for (const mailbox of mailboxes) {
      let lock
      try {
        lock = await client.getMailboxLock(mailbox.name)
      } catch (err) {
        // Most commonly "folder doesn't exist under this name for this
        // account" (benign, expected for some accounts) - but this swallowed
        // real errors (e.g. transient throttling under concurrent IMAP
        // sessions) just as silently, with zero visibility. Logging makes
        // that distinguishable after the fact instead of a mailbox quietly
        // never getting checked with no trace of why.
        // eslint-disable-next-line no-console
        console.error(`[seed-placement-poll] could not open mailbox "${mailbox.name}" for ${seed.address}:`, err)
        continue
      }

      try {
        const uids = await client.search({ seen: false })
        if (!uids) continue // server rejected the search / no mailbox open - skip this folder

        for (const uid of uids) {
          checked += 1
          const message = await client.fetchOne(uid, { source: true })
          if (!message || !message.source) continue

          const parsed = await simpleParser(message.source)
          const header = parsed.headers.get('x-job')
          const jobId = typeof header === 'string' ? header : null

          if (!jobId) {
            await client.messageFlagsAdd(uid, ['\\Seen'])
            continue
          }

          const sendEvent = await prisma.sendEvent.findUnique({
            where: { jobId },
            select: { id: true, recipient: true },
          })

          if (!sendEvent || sendEvent.recipient !== seed.address) {
            await client.messageFlagsAdd(uid, ['\\Seen'])
            continue
          }

          let placementCheck: PlacementCheck
          try {
            placementCheck = await prisma.placementCheck.create({
              data: { seedAccountId: seed.id, sendEventId: sendEvent.id, folder: mailbox.folder },
            })
            recorded += 1
          } catch {
            // unique (seedAccountId, sendEventId) violation - already recorded, fetch
            // the existing row so the correction logic below still has something to check.
            placementCheck = await prisma.placementCheck.findUniqueOrThrow({
              where: { seedAccountId_sendEventId: { seedAccountId: seed.id, sendEventId: sendEvent.id } },
            })
          }

          // "Report not spam": a recorded placement is just an observation -
          // this is the actual corrective signal. IMAP-moving a message out
          // of Spam/Junk into Inbox is treated by both Gmail and Microsoft
          // 365 the same as a user clicking "Not Spam"/"Not Junk" - a real
          // input to their reputation models, not a cosmetic change.
          if (mailbox.folder === 'spam' && !placementCheck.correctedAt) {
            const corrected = await reportNotSpam(client, uid, placementCheck.id)
            if (corrected) continue // uid no longer valid in this mailbox - already moved away
          }

          await client.messageFlagsAdd(uid, ['\\Seen'])
        }
      } finally {
        lock.release()
      }
    }
  } finally {
    await client.logout()
  }

  return { checked, recorded }
}

/**
 * For this seed's sends (probe or real campaign) old enough that a
 * placement result should have shown up by now but didn't - record
 * `missing` (message never visibly arrived in Inbox or Spam), a
 * meaningful signal on its own.
 */
async function recordMissingForAccount(seed: SeedAccount): Promise<number> {
  const cutoff = new Date(Date.now() - MISSING_TIMEOUT_MS)

  const unresolved = await prisma.sendEvent.findMany({
    where: {
      recipient: seed.address,
      sentAt: { lt: cutoff },
      placementChecks: { none: {} },
    },
    select: { id: true },
  })

  let missingRecorded = 0
  for (const sendEvent of unresolved) {
    try {
      await prisma.placementCheck.create({
        data: { seedAccountId: seed.id, sendEventId: sendEvent.id, folder: 'missing' },
      })
      missingRecorded += 1
    } catch {
      // race with a concurrent recorded placement - fine, it's resolved either way
    }
  }
  return missingRecorded
}

export async function pollSeedPlacements(): Promise<SeedPlacementPollSummary> {
  const summary: SeedPlacementPollSummary = {
    accountsPolled: 0,
    checked: 0,
    recorded: 0,
    missingRecorded: 0,
    failedAccounts: 0,
  }

  const concurrencyRaw = await getIntegrationSetting('seed_poll_concurrency')
  const concurrency = Math.max(1, Number(concurrencyRaw) || DEFAULT_CONCURRENCY)

  const since = new Date(Date.now() - RECENT_SEND_WINDOW_MS)
  const pendingRecipients = await prisma.sendEvent.findMany({
    where: { sentAt: { gte: since }, placementChecks: { none: {} } },
    select: { recipient: true },
    distinct: ['recipient'],
  })

  const seeds = await prisma.seedAccount.findMany({
    where: {
      encryptedSecret: { not: null },
      address: { in: pendingRecipients.map((r) => r.recipient) },
    },
  })

  if (seeds.length === 0) return summary

  await mapWithConcurrency(seeds, concurrency, async (seed) => {
    try {
      const { checked, recorded } = await pollOneAccount(seed)
      const missingRecorded = await recordMissingForAccount(seed)
      summary.accountsPolled += 1
      summary.checked += checked
      summary.recorded += recorded
      summary.missingRecorded += missingRecorded
    } catch (err) {
      summary.failedAccounts += 1
      // eslint-disable-next-line no-console
      console.error(`[seed-placement-poll] poll failed for ${seed.address}:`, err)
    }
  })

  return summary
}
