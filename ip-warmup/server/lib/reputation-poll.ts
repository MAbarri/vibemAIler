/**
 * Orchestrates all three "external reputation signal" pollers (Google
 * Postmaster Tools, Microsoft SNDS, Microsoft JMRP complaints) on one
 * schedule (server/lib/worker.ts's `reputation-poll` repeatable job).
 * Each sub-poller is independent and best-effort - one failing (e.g. not
 * connected yet) doesn't block the others.
 */
import { prisma } from './prisma'
import { getValidAccessToken } from './oauth-tokens'
import { refreshGoogleAccessToken, fetchPostmasterTrafficStats } from './google-postmaster'
import { refreshMicrosoftAccessToken, fetchSndsIpStatus } from './microsoft-snds'
import { pollJmrpComplaints } from './jmrp-poll'

function yesterdayYyyymmdd(): string {
  const d = new Date(Date.now() - 24 * 60 * 60 * 1000)
  return `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`
}

async function pollGooglePostmaster() {
  const accessToken = await getValidAccessToken('google_postmaster', refreshGoogleAccessToken)
  if (!accessToken) return { polled: 0, connected: false }

  const domains = await prisma.dnsConfigTarget.findMany()
  const date = yesterdayYyyymmdd()
  let polled = 0

  for (const d of domains) {
    try {
      const stats = await fetchPostmasterTrafficStats(d.domain, date, accessToken)
      await prisma.postmasterMetric.upsert({
        where: { domain_date: { domain: stats.domain, date: new Date(stats.date) } },
        create: {
          domain: stats.domain,
          date: new Date(stats.date),
          spamRate: stats.spamRate,
          domainReputation: stats.domainReputation,
          ipReputation: stats.ipReputation,
          raw: stats.raw as object,
        },
        update: {
          spamRate: stats.spamRate,
          domainReputation: stats.domainReputation,
          ipReputation: stats.ipReputation,
          raw: stats.raw as object,
        },
      })
      polled += 1
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error(`[reputation-poll] Postmaster Tools fetch failed for ${d.domain}:`, err)
    }
  }
  return { polled, connected: true }
}

async function pollMicrosoftSnds() {
  const accessToken = await getValidAccessToken('microsoft_snds', refreshMicrosoftAccessToken)
  if (!accessToken) return { polled: 0, connected: false }

  const ips = await prisma.ipPool.findMany({ where: { status: { not: 'retired' } } })
  let polled = 0

  try {
    const statuses = await fetchSndsIpStatus(accessToken)
    const byIp = new Map(statuses.map((s) => [s.ipAddress, s]))
    for (const ip of ips) {
      const status = byIp.get(ip.ipAddress)
      if (!status) continue
      await prisma.sndsStatusCheck.create({ data: { ipId: ip.id, blocked: status.blocked, reason: status.reason } })
      polled += 1
    }
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('[reputation-poll] SNDS fetch failed:', err)
  }
  return { polled, connected: true }
}

export async function pollReputationSignals() {
  const [postmaster, snds, jmrp] = await Promise.all([
    pollGooglePostmaster().catch((err) => {
      // eslint-disable-next-line no-console
      console.error('[reputation-poll] postmaster failed:', err)
      return { polled: 0, connected: false }
    }),
    pollMicrosoftSnds().catch((err) => {
      // eslint-disable-next-line no-console
      console.error('[reputation-poll] snds failed:', err)
      return { polled: 0, connected: false }
    }),
    pollJmrpComplaints().catch((err) => {
      // eslint-disable-next-line no-console
      console.error('[reputation-poll] jmrp failed:', err)
      return { checked: 0, recorded: 0, skippedUnattributable: 0, skippedDuplicate: 0 }
    }),
  ])
  return { postmaster, snds, jmrp }
}
