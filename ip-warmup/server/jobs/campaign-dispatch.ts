/**
 * Real campaign dispatch: for each eligible recipient, picks whichever
 * active+sendable IP has the most remaining per-ISP quota for today,
 * sends through PowerMTA via server/lib/mailer.ts, and only records a
 * send_events row / consumes quota if PowerMTA actually accepted the
 * message. A thrown send error just skips that recipient for this run -
 * they're retried on the next dispatch since they're never marked "sent".
 */
import { prisma } from '../lib/prisma'
import type { IspGroup } from '@prisma/client'
import { utcDayStart, utcDayAfter } from '../lib/date'
import { sendCampaignMail, isIpSendable, type SendableIp } from '../lib/mailer'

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
  failed: number
  byIspGroup: Record<IspGroup, number>
  skippedNoQuota: number
  skippedNoAudience: boolean
  skippedNoSendableIp: boolean
}

function getPublicBaseUrl(): string {
  const config = useRuntimeConfig()
  return (config.public?.baseUrl as string | undefined) || 'http://localhost:3000'
}

interface Candidate {
  recipient: string
  firstName?: string | null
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
  let variantCounter = alreadySent.length

  const sendableIps = activeIps.filter((ip) => isIpSendable(ip as SendableIp))

  // Remaining quota per IP per ISP group, from today's warmup_state rows.
  const quota = new Map<number, Record<IspGroup, number>>()
  for (const ip of sendableIps) {
    const remaining: Record<IspGroup, number> = { gmail: 0, outlook: 0, other: 0 }
    for (const state of ip.warmupStates) {
      remaining[state.ispGroup] = Math.max(0, state.targetVolume - state.sentVolume)
    }
    quota.set(ip.id, remaining)
  }
  const ipById = new Map(sendableIps.map((ip) => [ip.id, ip]))

  const candidates: Candidate[] = campaign.recipientListId
    ? (
        await prisma.recipient.findMany({
          where: { recipientListId: campaign.recipientListId },
          orderBy: { id: 'asc' },
        })
      ).map((r) => ({ recipient: r.email, firstName: r.firstName }))
    : (
        await prisma.engagementProxy.findMany({
          where: { tier: { lte: campaign.audienceTier } },
          orderBy: [{ tier: 'asc' }, { lastAppActivityAt: 'desc' }],
        })
      ).map((r) => ({ recipient: r.recipient }))

  const summary: DispatchSummary = {
    sent: 0,
    failed: 0,
    byIspGroup: { gmail: 0, outlook: 0, other: 0 },
    skippedNoQuota: 0,
    skippedNoAudience: candidates.length === 0,
    skippedNoSendableIp: sendableIps.length === 0,
  }

  if (sendableIps.length === 0) return summary

  const publicBaseUrl = getPublicBaseUrl()

  for (const candidate of candidates) {
    const email = candidate.recipient
    if (suppressedSet.has(email) || alreadySentSet.has(email)) continue

    const ispGroup = classifyIspGroup(email)

    // Greedy: pick whichever active+sendable IP has the most remaining quota for this ISP group.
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

    const ip = ipById.get(bestIpId)!

    try {
      const result = await sendCampaignMail({
        ip,
        campaign,
        to: email,
        firstName: candidate.firstName,
        variantIndex: variantCounter,
        publicBaseUrl,
      })

      await prisma.$transaction([
        prisma.sendEvent.create({
          data: {
            ipId: bestIpId,
            campaignId: campaign.id,
            recipient: email,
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
      variantCounter += 1
      summary.sent += 1
      summary.byIspGroup[ispGroup] += 1
      alreadySentSet.add(email)
    } catch (err) {
      // PowerMTA rejected the message at SMTP time (auth, relay denial, network
      // issue, ...) - don't consume quota, don't mark as sent, just move on.
      // eslint-disable-next-line no-console
      console.error(`[campaign-dispatch] send to ${email} via ip ${bestIpId} failed:`, err)
      summary.failed += 1
    }
  }

  if (summary.sent > 0 && campaign.status === 'draft') {
    await prisma.campaign.update({ where: { id: campaign.id }, data: { status: 'active' } })
  }

  return summary
}
