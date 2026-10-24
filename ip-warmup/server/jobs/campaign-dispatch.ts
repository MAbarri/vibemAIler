/**
 * Simulated campaign dispatch: no real PowerMTA exists yet (that's Step 1
 * of IP_WARMUP_PLAN.md, still pending on the client's VPS), so this
 * doesn't send real email. Instead it exercises the real pipeline -
 * audience tiering, suppression, per-IP/per-ISP daily quotas - and writes
 * real send_events/warmup_state rows, so the rest of the app (dashboard,
 * IP detail charts, ramp scheduler) has genuine data to react to.
 */
import { prisma } from '../lib/prisma'
import type { IspGroup } from '@prisma/client'
import { utcDayStart, utcDayAfter } from '../lib/date'

const GMAIL_DOMAINS = new Set(['gmail.com', 'googlemail.com'])
const OUTLOOK_DOMAINS = new Set(['outlook.com', 'hotmail.com', 'live.com', 'msn.com'])

export function classifyIspGroup(email: string): IspGroup {
  const domain = email.split('@')[1]?.toLowerCase() ?? ''
  if (GMAIL_DOMAINS.has(domain)) return 'gmail'
  if (OUTLOOK_DOMAINS.has(domain)) return 'outlook'
  return 'other'
}

export interface DispatchSummary {
  sent: number
  byIspGroup: Record<IspGroup, number>
  skippedNoQuota: number
  skippedNoAudience: boolean
}

export async function dispatchCampaignBatch(campaignId: number): Promise<DispatchSummary> {
  const campaign = await prisma.campaign.findUniqueOrThrow({ where: { id: campaignId } })

  const todayStart = utcDayStart()
  const todayEnd = utcDayAfter(todayStart)

  const [activeIps, suppressed, alreadySent] = await Promise.all([
    prisma.ipPool.findMany({
      where: { status: { in: ['warming', 'steady_state'] } },
      include: { warmupStates: { where: { date: { gte: todayStart, lt: todayEnd } } } },
    }),
    prisma.suppressionList.findMany({ select: { recipient: true } }),
    prisma.sendEvent.findMany({ where: { campaignId }, select: { recipient: true } }),
  ])

  const suppressedSet = new Set(suppressed.map((s) => s.recipient))
  const alreadySentSet = new Set(alreadySent.map((s) => s.recipient))

  // Remaining quota per IP per ISP group, from today's warmup_state rows.
  const quota = new Map<number, Record<IspGroup, number>>()
  for (const ip of activeIps) {
    const remaining: Record<IspGroup, number> = { gmail: 0, outlook: 0, other: 0 }
    for (const state of ip.warmupStates) {
      remaining[state.ispGroup] = Math.max(0, state.targetVolume - state.sentVolume)
    }
    quota.set(ip.id, remaining)
  }

  const recipients = await prisma.engagementProxy.findMany({
    where: { tier: { lte: campaign.audienceTier } },
    orderBy: [{ tier: 'asc' }, { lastAppActivityAt: 'desc' }],
  })

  const summary: DispatchSummary = {
    sent: 0,
    byIspGroup: { gmail: 0, outlook: 0, other: 0 },
    skippedNoQuota: 0,
    skippedNoAudience: recipients.length === 0,
  }

  for (const recipient of recipients) {
    if (suppressedSet.has(recipient.recipient) || alreadySentSet.has(recipient.recipient)) continue

    const ispGroup = classifyIspGroup(recipient.recipient)

    // Greedy: pick whichever active IP has the most remaining quota for this ISP group.
    let bestIpId: number | null = null
    let bestRemaining = 0
    for (const [ipId, remaining] of quota.entries()) {
      if (remaining[ispGroup] > bestRemaining) {
        bestRemaining = remaining[ispGroup]
        bestIpId = ipId
      }
    }

    if (bestIpId === null) {
      summary.skippedNoQuota += 1
      continue
    }

    await prisma.$transaction([
      prisma.sendEvent.create({
        data: {
          ipId: bestIpId,
          campaignId: campaign.id,
          recipient: recipient.recipient,
          ispGroup,
        },
      }),
      prisma.warmupState.update({
        where: { ipId_date_ispGroup: { ipId: bestIpId, date: todayStart, ispGroup } },
        data: { sentVolume: { increment: 1 }, status: 'in_progress' },
      }),
    ])

    quota.get(bestIpId)![ispGroup] -= 1
    summary.sent += 1
    summary.byIspGroup[ispGroup] += 1
    alreadySentSet.add(recipient.recipient)
  }

  if (summary.sent > 0 && campaign.status === 'draft') {
    await prisma.campaign.update({ where: { id: campaign.id }, data: { status: 'active' } })
  }

  return summary
}
