import { prisma } from '../lib/prisma'
import { computeDailyTarget } from '../lib/ramp-schedule'
import { loadRampConfig, type ResolvedRampConfig } from '../lib/ramp-settings'
import { evaluateHealth, type HealthMetrics, type Action, type DecisionSettings } from '../lib/decision-engine'
import { loadDecisionSettings } from '../lib/decision-settings'
import { utcDayStart, utcDayAfter } from '../lib/date'
import type { IspGroup, IpStatus } from '@prisma/client'

/**
 * Seeds TODAY's warmup_state row (not tomorrow's - see applyDecision,
 * which always writes the *next* day) so a freshly-added IP can actually
 * send starting immediately, instead of having zero quota until the next
 * UTC day boundary. Call once, right after creating an IpPool row
 * (server/api/ip-pool/index.post.ts). Safe to call again - upserts
 * without clobbering any sentVolume already recorded.
 */
export async function seedInitialWarmupState(ipId: number, day = 1) {
  const rampConfig = await loadRampConfig()
  const target = computeDailyTarget(day, rampConfig)
  const today = utcDayStart()

  const ispGroups: { group: IspGroup; volume: number }[] = [
    { group: 'gmail', volume: target.gmail },
    { group: 'outlook', volume: target.outlook },
    { group: 'other', volume: target.other },
  ]

  await prisma.$transaction(
    ispGroups.map(({ group, volume }) =>
      prisma.warmupState.upsert({
        where: { ipId_date_ispGroup: { ipId, date: today, ispGroup: group } },
        create: { ipId, date: today, ispGroup: group, targetVolume: volume, status: 'planned' },
        update: {},
      }),
    ),
  )
}

/**
 * Computes a rolling-window health snapshot for one IP from the events
 * tables. Window defaults to 24h, matching IP_WARMUP_PLAN.md section 6
 * ("rolling 24h and rolling 7-day windows" - this covers the 24h check;
 * a parallel 7-day call with a wider window covers the other).
 */
export async function computeHealthMetrics(
  ipId: number,
  windowHours = 24,
  settings?: DecisionSettings,
): Promise<HealthMetrics> {
  const since = new Date(Date.now() - windowHours * 60 * 60 * 1000)

  const resolvedSettings = settings ?? (await loadDecisionSettings())
  const graceCutoff = new Date(Date.now() - resolvedSettings.seedSpamCorrectionGraceMinutes * 60 * 1000)

  const ip = await prisma.ipPool.findUniqueOrThrow({ where: { id: ipId } })

  const [sent, hardBounces, softBounces, spamtrapHits, complaints, blacklistCheck, sndsCheck, postmasterMetric, spamPlacements] =
    await Promise.all([
      prisma.sendEvent.count({ where: { ipId, sentAt: { gte: since } } }),
      prisma.bounceEvent.count({
        where: { ipId, bounceType: 'hard', occurredAt: { gte: since } },
      }),
      prisma.bounceEvent.count({
        where: { ipId, bounceType: { in: ['soft', 'deferral'] }, occurredAt: { gte: since } },
      }),
      prisma.bounceEvent.count({
        where: { ipId, bounceType: 'spamtrap_suspected', occurredAt: { gte: since } },
      }),
      prisma.complaintEvent.count({ where: { ipId, occurredAt: { gte: since } } }),
      prisma.dnsCheckRun.findFirst({
        where: { target: ip.ipAddress, checkType: 'blacklist' },
        orderBy: { checkedAt: 'desc' },
      }),
      prisma.sndsStatusCheck.findFirst({ where: { ipId }, orderBy: { checkedAt: 'desc' } }),
      // Postmaster Tools data is per-domain, not per-IP - Phase 1 has a
      // single sending domain, so the most recent reading across all
      // configured domains is used as a stand-in for "this IP's" rate.
      // Revisit with a real domain<->IP mapping once there's more than one.
      prisma.postmasterMetric.findFirst({ orderBy: { checkedAt: 'desc' } }),
      // Seed inbox-placement checks (server/jobs/seed-placement-poll.ts)
      // that landed in spam, for sends made through this IP in the window.
      // Only counts placements still *uncorrected* after a grace period
      // (default 60min, tunable via Settings - DecisionEngineSettings) -
      // server/jobs/seed-placement-poll.ts's reportNotSpam() corrects
      // nearly all of these within one 20min poll cycle, so a healthy
      // correction pipeline shouldn't itself trip this signal; it still
      // catches the case where correction is failing/falling behind.
      prisma.placementCheck.findMany({
        where: {
          folder: 'spam',
          checkedAt: { gte: since, lte: graceCutoff },
          correctedAt: null,
          sendEvent: { ipId },
        },
        select: { seedAccountId: true },
      }),
    ])

  const denominator = Math.max(sent, 1)
  const distinctSeedsInSpam = new Set(spamPlacements.map((p) => p.seedAccountId)).size

  return {
    complaintRate: complaints / denominator,
    hardBounceRate: hardBounces / denominator,
    softBounceRate: softBounces / denominator,
    spamtrapHits,
    blacklistHit: blacklistCheck?.status === 'fail',
    snds: sndsCheck ? { status: sndsCheck.blocked ? 'red' : 'green' } : undefined,
    gmailSpamRate: postmasterMetric?.spamRate ?? undefined,
    // "Repeated" = spam-folder placement across >= seedSpamRepeatedThreshold
    // distinct seed accounts in the window (default 2), not just one (a
    // single seed landing in spam once is a warning - freeze; the same
    // pattern recurring across multiple independent seeds is a much
    // stronger signal - pause).
    seedSpamPlacement: distinctSeedsInSpam > 0,
    seedSpamPlacementRepeated: distinctSeedsInSpam >= resolvedSettings.seedSpamRepeatedThreshold,
  }
}

/**
 * Automatic path: evaluates real health metrics, runs them through the
 * decision engine, and applies whatever it decides. Call once per IP per
 * day (see server/jobs/scheduler.ts for the BullMQ wiring).
 */
export async function planNextDay(ipId: number) {
  const ip = await prisma.ipPool.findUniqueOrThrow({ where: { id: ipId } })
  const settings = await loadDecisionSettings()
  const metrics = await computeHealthMetrics(ipId, 24, settings)
  const decision = evaluateHealth(metrics, settings)
  const rampConfig = await loadRampConfig()

  const nextDay = resolveNextWarmupDay(ip.warmupDay, decision.action, rampConfig)

  return applyDecision(ip.id, ip.warmupDay, ip.status, {
    action: decision.action,
    reasons: decision.reasons,
    nextDay,
    manual: false,
    metricsSnapshot: metrics,
    rampConfig,
  })
}

export type ManualAction = 'pause' | 'resume' | 'freeze' | 'force_advance' | 'rollback_50'

/**
 * Manual override path, backing the dashboard's per-IP control buttons
 * (IP_WARMUP_PLAN.md section 7 / dashboard plan). Bypasses the decision
 * engine entirely - an operator is making an explicit call, not the
 * automation - but still goes through the same audit log and warmup_state
 * write path as the automatic one.
 */
export async function applyManualAction(ipId: number, action: ManualAction) {
  const ip = await prisma.ipPool.findUniqueOrThrow({ where: { id: ipId } })
  const rampConfig = await loadRampConfig()

  switch (action) {
    case 'pause':
      return applyDecision(ip.id, ip.warmupDay, ip.status, {
        action: 'pause',
        reasons: ['Manual override: paused by operator'],
        nextDay: ip.warmupDay,
        manual: true,
        forceStatus: 'paused',
        rampConfig,
      })
    case 'resume':
      return applyDecision(ip.id, ip.warmupDay, ip.status, {
        action: 'freeze',
        reasons: ['Manual override: resumed from pause (automatic scheduling resumes next cycle)'],
        nextDay: ip.warmupDay,
        manual: true,
        forceStatus: ip.warmupDay >= 28 ? 'steady_state' : 'warming',
        rampConfig,
      })
    case 'freeze':
      return applyDecision(ip.id, ip.warmupDay, ip.status, {
        action: 'freeze',
        reasons: ['Manual override: frozen by operator'],
        nextDay: ip.warmupDay,
        manual: true,
        rampConfig,
      })
    case 'force_advance':
      return applyDecision(ip.id, ip.warmupDay, ip.status, {
        action: 'advance',
        reasons: ['Manual override: forced advance by operator, bypassing health checks'],
        nextDay: ip.warmupDay + 1,
        manual: true,
        rampConfig,
      })
    case 'rollback_50': {
      const currentTotal = computeDailyTarget(ip.warmupDay, rampConfig).total
      const nextDay = findDayForTargetVolume(currentTotal * 0.5, rampConfig)
      return applyDecision(ip.id, ip.warmupDay, ip.status, {
        action: 'rollback_50',
        reasons: ['Manual override: rolled back 50% by operator'],
        nextDay,
        manual: true,
        rampConfig,
      })
    }
  }
}

interface ApplyDecisionInput {
  action: Action
  reasons: string[]
  nextDay: number
  manual: boolean
  metricsSnapshot?: HealthMetrics
  forceStatus?: IpStatus
  rampConfig: ResolvedRampConfig
}

/**
 * Single write path shared by the automatic scheduler and manual overrides:
 * writes tomorrow's per-ISP targets, advances/holds the IP's warmup_day and
 * status, and records the decision in the audit log.
 */
async function applyDecision(
  ipId: number,
  previousWarmupDay: number,
  currentStatus: IpStatus,
  input: ApplyDecisionInput,
) {
  const target = computeDailyTarget(input.nextDay, input.rampConfig)

  const tomorrow = utcDayAfter(utcDayStart())

  const ispGroups: { group: IspGroup; volume: number }[] = [
    { group: 'gmail', volume: target.gmail },
    { group: 'outlook', volume: target.outlook },
    { group: 'other', volume: target.other },
  ]

  const nextStatus: IpStatus =
    input.forceStatus ??
    (input.action === 'pause' ? 'paused' : input.nextDay >= 28 ? 'steady_state' : currentStatus)

  const [, , decision] = await prisma.$transaction([
    ...ispGroups.map(({ group, volume }) =>
      prisma.warmupState.upsert({
        where: { ipId_date_ispGroup: { ipId, date: tomorrow, ispGroup: group } },
        update: { targetVolume: volume, status: 'planned' },
        create: { ipId, date: tomorrow, ispGroup: group, targetVolume: volume, status: 'planned' },
      }),
    ),
    prisma.ipPool.update({
      where: { id: ipId },
      data: { warmupDay: input.nextDay, status: nextStatus },
    }),
    prisma.engineDecision.create({
      data: {
        ipId,
        action: input.action,
        reasons: input.reasons,
        previousWarmupDay,
        nextWarmupDay: input.nextDay,
        manual: input.manual,
        metricsSnapshot: input.metricsSnapshot ? (input.metricsSnapshot as object) : undefined,
      },
    }),
  ])

  return { decision, nextDay: input.nextDay, target }
}

export function resolveNextWarmupDay(currentDay: number, action: Action, rampConfig: ResolvedRampConfig): number {
  switch (action) {
    case 'advance':
      return currentDay + 1
    case 'freeze':
      return currentDay // re-propose the same day's target, don't grow
    case 'rollback_50': {
      // "Roll back volume by 50%" (plan section 6) means half of *today's*
      // proposed total, not half the day index - the ramp curve isn't
      // linear, so day/2 would not land anywhere near half the volume.
      // Find the day on the curve whose total is closest to that target
      // instead, so warmupDay stays the single source of truth for volume.
      const currentTotal = computeDailyTarget(currentDay, rampConfig).total
      return findDayForTargetVolume(currentTotal * 0.5, rampConfig)
    }
    case 'pause':
      return currentDay // frozen in place until a human resumes it
  }
}

/**
 * Finds the warmup day (1..28, flat ceiling after) whose proposed total
 * volume is closest to `targetVolume`. Used to translate a percentage
 * rollback into a day index that keeps computeDailyTarget as the single
 * source of truth for "what does day N actually send".
 */
function findDayForTargetVolume(targetVolume: number, rampConfig: ResolvedRampConfig): number {
  const lastAnchorDay = rampConfig.anchors[rampConfig.anchors.length - 1]?.day ?? 28
  if (targetVolume >= rampConfig.ceiling) return lastAnchorDay

  let bestDay = 1
  let bestDiff = Infinity
  for (let day = 1; day <= lastAnchorDay; day++) {
    const diff = Math.abs(computeDailyTarget(day, rampConfig).total - targetVolume)
    if (diff < bestDiff) {
      bestDiff = diff
      bestDay = day
    }
  }
  return bestDay
}
