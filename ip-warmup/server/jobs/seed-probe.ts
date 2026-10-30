/**
 * Independent scheduled seed-mailbox probe (not piggybacked on real
 * campaigns - locked decision, see PHASE_E_SEEDS_PLAN.md). Sends a fixed
 * internal test message to a rotating sample of seed accounts, through
 * whichever active+sendable IP has remaining quota for that seed's ISP
 * group today - the exact same quota accounting path as a real campaign
 * send (server/jobs/campaign-dispatch.ts), since seed probes are meant to
 * count against the daily ramp cap, not be exempt from it.
 */
import { prisma } from '../lib/prisma'
import type { IspGroup } from '@prisma/client'
import { utcDayStart, utcDayAfter } from '../lib/date'
import { sendCampaignMail, isIpSendable, type SendableIp } from '../lib/mailer'
import { classifySeedIspGroup } from '../lib/seed-isp'
import { getIntegrationSetting } from '../lib/integration-settings'

const DEFAULT_SAMPLE_SIZE = 50

const PROBE_SUBJECT = 'Warmup seed probe'
const PROBE_BODY_HTML =
  '<p>This is an automated inbox-placement probe message sent by the IP warmup system. No action is needed.</p>'
const PROBE_BODY_TEXT =
  'This is an automated inbox-placement probe message sent by the IP warmup system. No action is needed.'

function getPublicBaseUrl(): string {
  const config = useRuntimeConfig()
  return (config.public?.baseUrl as string | undefined) || 'http://localhost:3000'
}

export interface SeedProbeSummary {
  sent: number
  failed: number
  skippedNoQuota: number
  skippedNotConfigured: boolean
  skippedNoSendableIp: boolean
  skippedNoSeeds: boolean
}

export async function runSeedProbe(): Promise<SeedProbeSummary> {
  const summary: SeedProbeSummary = {
    sent: 0,
    failed: 0,
    skippedNoQuota: 0,
    skippedNotConfigured: false,
    skippedNoSendableIp: false,
    skippedNoSeeds: false,
  }

  const [fromName, fromEmail, sampleSizeRaw] = await Promise.all([
    getIntegrationSetting('seed_probe_from_name'),
    getIntegrationSetting('seed_probe_from_email'),
    getIntegrationSetting('seed_probe_sample_size'),
  ])

  if (!fromName || !fromEmail) {
    // Not configured yet - Settings page's seed probe fields are empty. Not an error.
    summary.skippedNotConfigured = true
    return summary
  }

  const sampleSize = Math.max(1, Number(sampleSizeRaw) || DEFAULT_SAMPLE_SIZE)

  const todayStart = utcDayStart()
  const todayEnd = utcDayAfter(todayStart)

  const activeIps = await prisma.ipPool.findMany({
    where: { status: { in: ['warming', 'steady_state'] } },
    include: { warmupStates: { where: { date: { gte: todayStart, lt: todayEnd } } } },
  })
  const sendableIps = activeIps.filter((ip) => isIpSendable(ip as SendableIp))
  if (sendableIps.length === 0) {
    summary.skippedNoSendableIp = true
    return summary
  }

  // Remaining quota per IP per ISP group, from today's warmup_state rows -
  // identical approach to campaign-dispatch.ts, since this consumes the
  // same pool.
  const quota = new Map<number, Record<IspGroup, number>>()
  for (const ip of sendableIps) {
    const remaining: Record<IspGroup, number> = { gmail: 0, outlook: 0, other: 0 }
    for (const state of ip.warmupStates) {
      remaining[state.ispGroup] = Math.max(0, state.targetVolume - state.sentVolume)
    }
    quota.set(ip.id, remaining)
  }
  const ipById = new Map(sendableIps.map((ip) => [ip.id, ip]))

  // Rotating sample: oldest-probed-first (never-probed sorts first), so
  // repeated runs sweep the whole ~4,000-account pool evenly over time
  // instead of hammering the same handful of seeds every cycle.
  const seeds = await prisma.seedAccount.findMany({
    orderBy: [{ lastProbedAt: { sort: 'asc', nulls: 'first' } }, { id: 'asc' }],
    take: sampleSize,
  })
  if (seeds.length === 0) {
    summary.skippedNoSeeds = true
    return summary
  }

  const publicBaseUrl = getPublicBaseUrl()
  const campaign = {
    subject: PROBE_SUBJECT,
    subjectVariants: [] as string[],
    bodyHtml: PROBE_BODY_HTML,
    bodyHtmlVariants: [] as string[],
    bodyText: PROBE_BODY_TEXT,
    bodyTextVariants: [] as string[],
    fromName,
    fromEmail,
    replyTo: null as string | null,
    listUnsubscribeMailto: null as string | null,
    listUnsubscribeUrl: null as string | null,
  }

  for (const seed of seeds) {
    const ispGroup = classifySeedIspGroup(seed.provider)

    let bestIpId: number | null = null
    let bestRemaining = 0
    for (const [ipId, remaining] of quota.entries()) {
      if (remaining[ispGroup] > bestRemaining) {
        bestRemaining = remaining[ispGroup]
        bestIpId = ipId
      }
    }

    // Mark as probed regardless of outcome, so a stretch of seeds in a
    // currently-quota-exhausted ISP group doesn't keep re-occupying the
    // front of the rotation forever and starve the rest of the pool.
    await prisma.seedAccount.update({ where: { id: seed.id }, data: { lastProbedAt: new Date() } })

    if (bestIpId === null) {
      summary.skippedNoQuota += 1
      continue
    }

    const ip = ipById.get(bestIpId)!

    try {
      const result = await sendCampaignMail({
        ip,
        campaign,
        to: seed.address,
        variantIndex: 0,
        publicBaseUrl,
      })

      await prisma.$transaction([
        prisma.sendEvent.create({
          data: {
            ipId: bestIpId,
            campaignId: null,
            recipient: seed.address,
            ispGroup,
            jobId: result.jobId,
            messageId: result.messageId,
          },
        }),
        prisma.warmupState.update({
          where: { ipId_date_ispGroup: { ipId: bestIpId, date: todayStart, ispGroup } },
          data: { sentVolume: { increment: 1 }, status: 'in_progress' },
        }),
      ])

      quota.get(bestIpId)![ispGroup] -= 1
      summary.sent += 1
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error(`[seed-probe] send to ${seed.address} via ip ${bestIpId} failed:`, err)
      summary.failed += 1
    }
  }

  return summary
}
