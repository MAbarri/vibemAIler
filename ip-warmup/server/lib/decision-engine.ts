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

/**
 * Every tunable knob for the triggers below - previously hardcoded
 * constants with no way to disable or retune a single trigger without a
 * code change. Persisted via server/lib/decision-settings.ts,
 * user-editable from Settings.
 */
export interface DecisionSettings {
  spamtrapEnabled: boolean
  blacklistEnabled: boolean
  sndsEnabled: boolean
  /** Single seed landing in spam this window - warning-level (freeze) only. */
  seedSpamWarningEnabled: boolean
  /** Spam placement repeated across distinct seeds - pause-level. */
  seedSpamPauseEnabled: boolean
  complaintRateEnabled: boolean
  hardBounceRateEnabled: boolean
  softBounceRateEnabled: boolean
  gmailSpamRateEnabled: boolean

  complaintRateWarning: number
  complaintRateCritical: number
  hardBounceRateWarning: number
  hardBounceRateCritical: number
  softBounceRateWarning: number
  gmailSpamRateWarning: number
  gmailSpamRateCritical: number

  /** Distinct seeds landing in spam (uncorrected past the grace period
   *  below) required before it counts as "repeated" - was hardcoded >= 2.
   *  Consumed by server/jobs/ramp-scheduler.ts's computeHealthMetrics when
   *  building seedSpamPlacementRepeated, not by evaluateHealth itself. */
  seedSpamRepeatedThreshold: number
  /** Minutes an uncorrected spam-folder placement is given before it
   *  counts toward the above. Also consumed by computeHealthMetrics. */
  seedSpamCorrectionGraceMinutes: number
}

/** Only the numeric thresholds, for server/lib/decision-settings.ts to
 *  spread alongside its own enabled-flag defaults without repeating them. */
export type DecisionThresholds = Omit<
  DecisionSettings,
  | 'spamtrapEnabled'
  | 'blacklistEnabled'
  | 'sndsEnabled'
  | 'seedSpamWarningEnabled'
  | 'seedSpamPauseEnabled'
  | 'complaintRateEnabled'
  | 'hardBounceRateEnabled'
  | 'softBounceRateEnabled'
  | 'gmailSpamRateEnabled'
>

export const DEFAULT_DECISION_THRESHOLDS: DecisionThresholds = {
  complaintRateWarning: 0.0010,
  complaintRateCritical: 0.0030,
  hardBounceRateWarning: 0.02,
  hardBounceRateCritical: 0.05,
  softBounceRateWarning: 0.10,
  gmailSpamRateWarning: 0.0008,
  gmailSpamRateCritical: 0.0010,
  seedSpamRepeatedThreshold: 2,
  seedSpamCorrectionGraceMinutes: 60,
}

export const DEFAULT_DECISION_SETTINGS: DecisionSettings = {
  spamtrapEnabled: true,
  blacklistEnabled: true,
  sndsEnabled: true,
  seedSpamWarningEnabled: true,
  seedSpamPauseEnabled: true,
  complaintRateEnabled: true,
  hardBounceRateEnabled: true,
  softBounceRateEnabled: true,
  gmailSpamRateEnabled: true,
  ...DEFAULT_DECISION_THRESHOLDS,
}

/**
 * Evaluate a metrics snapshot and return the single most severe action,
 * with the reasons that triggered it. Order of checks matters: pause >
 * rollback_50 > freeze > advance. Disabled triggers (settings.*Enabled)
 * are skipped entirely - they never contribute a reason at any severity.
 */
export function evaluateHealth(metrics: HealthMetrics, settings: DecisionSettings = DEFAULT_DECISION_SETTINGS): Decision {
  const reasons: string[] = []

  // --- Immediate pause conditions (no graduated warning) ---
  if (settings.spamtrapEnabled && metrics.spamtrapHits > 0) {
    reasons.push('Spamtrap-pattern bounce code detected')
  }
  if (settings.blacklistEnabled && metrics.blacklistHit) {
    reasons.push('Blacklist (DNSBL) hit detected')
  }
  if (settings.sndsEnabled && metrics.snds?.status === 'red') {
    reasons.push('Microsoft SNDS status is red')
  }
  if (settings.seedSpamPauseEnabled && metrics.seedSpamPlacementRepeated) {
    reasons.push('Seed test: repeated spam-folder placement across multiple seeds/days')
  }
  if (reasons.length > 0) {
    return { action: 'pause', reasons }
  }

  // --- Critical thresholds -> rollback_50 ---
  const criticalReasons: string[] = []
  if (settings.complaintRateEnabled && metrics.complaintRate > settings.complaintRateCritical) {
    criticalReasons.push(
      `Complaint rate ${(metrics.complaintRate * 100).toFixed(3)}% > critical ${(settings.complaintRateCritical * 100).toFixed(2)}%`,
    )
  }
  if (settings.hardBounceRateEnabled && metrics.hardBounceRate > settings.hardBounceRateCritical) {
    criticalReasons.push(
      `Hard bounce rate ${(metrics.hardBounceRate * 100).toFixed(2)}% > critical ${(settings.hardBounceRateCritical * 100).toFixed(0)}%`,
    )
  }
  if (
    settings.gmailSpamRateEnabled &&
    metrics.gmailSpamRate !== undefined &&
    metrics.gmailSpamRate > settings.gmailSpamRateCritical
  ) {
    criticalReasons.push(
      `Gmail Postmaster spam rate ${(metrics.gmailSpamRate * 100).toFixed(3)}% > critical ${(settings.gmailSpamRateCritical * 100).toFixed(2)}%`,
    )
  }
  if (criticalReasons.length > 0) {
    return { action: 'rollback_50', reasons: criticalReasons }
  }

  // --- Warning thresholds -> freeze ---
  const warningReasons: string[] = []
  if (settings.complaintRateEnabled && metrics.complaintRate > settings.complaintRateWarning) {
    warningReasons.push(
      `Complaint rate ${(metrics.complaintRate * 100).toFixed(3)}% > warning ${(settings.complaintRateWarning * 100).toFixed(2)}%`,
    )
  }
  if (settings.hardBounceRateEnabled && metrics.hardBounceRate > settings.hardBounceRateWarning) {
    warningReasons.push(
      `Hard bounce rate ${(metrics.hardBounceRate * 100).toFixed(2)}% > warning ${(settings.hardBounceRateWarning * 100).toFixed(0)}%`,
    )
  }
  if (settings.softBounceRateEnabled && metrics.softBounceRate > settings.softBounceRateWarning) {
    warningReasons.push(
      `Soft bounce/deferral rate ${(metrics.softBounceRate * 100).toFixed(1)}% > warning ${(settings.softBounceRateWarning * 100).toFixed(0)}%`,
    )
  }
  if (settings.sndsEnabled && metrics.snds?.status === 'yellow') {
    warningReasons.push('Microsoft SNDS status is yellow')
  }
  if (
    settings.gmailSpamRateEnabled &&
    metrics.gmailSpamRate !== undefined &&
    metrics.gmailSpamRate > settings.gmailSpamRateWarning
  ) {
    warningReasons.push(
      `Gmail Postmaster spam rate ${(metrics.gmailSpamRate * 100).toFixed(3)}% > warning ${(settings.gmailSpamRateWarning * 100).toFixed(2)}%`,
    )
  }
  if (settings.seedSpamWarningEnabled && metrics.seedSpamPlacement) {
    warningReasons.push('Seed test: a seed landed in spam this window')
  }
  if (warningReasons.length > 0) {
    return { action: 'freeze', reasons: warningReasons }
  }

  return { action: 'advance', reasons: ['All signals within thresholds'] }
}
