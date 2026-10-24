/**
 * Decision engine: evaluates rolling health metrics for one IP (optionally
 * scoped to one ISP group) against the thresholds in IP_WARMUP_PLAN.md
 * section 6, and returns the most severe applicable action.
 *
 * This is a pure function over a metrics snapshot - the caller is
 * responsible for computing that snapshot from send_events/bounce_events/
 * complaint_events/placement_checks/etc. (see server/jobs/scheduler.ts).
 */

export type Action = 'advance' | 'freeze' | 'rollback_50' | 'pause'

export interface SndsStatus {
  status: 'green' | 'yellow' | 'red'
}

export interface HealthMetrics {
  /** Rolling complaint rate, e.g. 0.001 = 0.1% */
  complaintRate: number
  /** Rolling hard bounce rate */
  hardBounceRate: number
  /** Rolling soft bounce / deferral rate */
  softBounceRate: number
  /** Any bounce codes matching known spamtrap patterns in the window */
  spamtrapHits: number
  /** Any DNSBL (Spamhaus, etc.) hit in the window */
  blacklistHit: boolean
  /** Microsoft SNDS status, if available for this IP */
  snds?: SndsStatus
  /** Google Postmaster Tools spam rate, e.g. 0.0008 = 0.08% */
  gmailSpamRate?: number
  /** True if any seed landed in spam during the window */
  seedSpamPlacement: boolean
  /** True if seed spam placement repeated across multiple seeds/days */
  seedSpamPlacementRepeated: boolean
}

export interface Decision {
  action: Action
  reasons: string[]
}

const THRESHOLDS = {
  complaintRate: { warning: 0.0010, critical: 0.0030 },
  hardBounceRate: { warning: 0.02, critical: 0.05 },
  softBounceRate: { warning: 0.10, critical: 0.20 },
  gmailSpamRate: { warning: 0.0008, critical: 0.0010 },
} as const

/**
 * Evaluate a metrics snapshot and return the single most severe action,
 * with the reasons that triggered it. Order of checks matters: pause >
 * rollback_50 > freeze > advance.
 */
export function evaluateHealth(metrics: HealthMetrics): Decision {
  const reasons: string[] = []

  // --- Immediate pause conditions (no graduated warning) ---
  if (metrics.spamtrapHits > 0) {
    reasons.push('Spamtrap-pattern bounce code detected')
  }
  if (metrics.blacklistHit) {
    reasons.push('Blacklist (DNSBL) hit detected')
  }
  if (metrics.snds?.status === 'red') {
    reasons.push('Microsoft SNDS status is red')
  }
  if (metrics.seedSpamPlacementRepeated) {
    reasons.push('Seed test: repeated spam-folder placement across multiple seeds/days')
  }
  if (reasons.length > 0) {
    return { action: 'pause', reasons }
  }

  // --- Critical thresholds -> rollback_50 ---
  const criticalReasons: string[] = []
  if (metrics.complaintRate > THRESHOLDS.complaintRate.critical) {
    criticalReasons.push(
      `Complaint rate ${(metrics.complaintRate * 100).toFixed(3)}% > critical ${(THRESHOLDS.complaintRate.critical * 100).toFixed(2)}%`,
    )
  }
  if (metrics.hardBounceRate > THRESHOLDS.hardBounceRate.critical) {
    criticalReasons.push(
      `Hard bounce rate ${(metrics.hardBounceRate * 100).toFixed(2)}% > critical ${(THRESHOLDS.hardBounceRate.critical * 100).toFixed(0)}%`,
    )
  }
  if (
    metrics.gmailSpamRate !== undefined &&
    metrics.gmailSpamRate > THRESHOLDS.gmailSpamRate.critical
  ) {
    criticalReasons.push(
      `Gmail Postmaster spam rate ${(metrics.gmailSpamRate * 100).toFixed(3)}% > critical ${(THRESHOLDS.gmailSpamRate.critical * 100).toFixed(2)}%`,
    )
  }
  if (criticalReasons.length > 0) {
    return { action: 'rollback_50', reasons: criticalReasons }
  }

  // --- Warning thresholds -> freeze ---
  const warningReasons: string[] = []
  if (metrics.complaintRate > THRESHOLDS.complaintRate.warning) {
    warningReasons.push(
      `Complaint rate ${(metrics.complaintRate * 100).toFixed(3)}% > warning ${(THRESHOLDS.complaintRate.warning * 100).toFixed(2)}%`,
    )
  }
  if (metrics.hardBounceRate > THRESHOLDS.hardBounceRate.warning) {
    warningReasons.push(
      `Hard bounce rate ${(metrics.hardBounceRate * 100).toFixed(2)}% > warning ${(THRESHOLDS.hardBounceRate.warning * 100).toFixed(0)}%`,
    )
  }
  if (metrics.softBounceRate > THRESHOLDS.softBounceRate.warning) {
    warningReasons.push(
      `Soft bounce/deferral rate ${(metrics.softBounceRate * 100).toFixed(1)}% > warning ${(THRESHOLDS.softBounceRate.warning * 100).toFixed(0)}%`,
    )
  }
  if (metrics.snds?.status === 'yellow') {
    warningReasons.push('Microsoft SNDS status is yellow')
  }
  if (
    metrics.gmailSpamRate !== undefined &&
    metrics.gmailSpamRate > THRESHOLDS.gmailSpamRate.warning
  ) {
    warningReasons.push(
      `Gmail Postmaster spam rate ${(metrics.gmailSpamRate * 100).toFixed(3)}% > warning ${(THRESHOLDS.gmailSpamRate.warning * 100).toFixed(2)}%`,
    )
  }
  if (metrics.seedSpamPlacement) {
    warningReasons.push('Seed test: a seed landed in spam this window')
  }
  if (warningReasons.length > 0) {
    return { action: 'freeze', reasons: warningReasons }
  }

  return { action: 'advance', reasons: ['All signals within thresholds'] }
}
