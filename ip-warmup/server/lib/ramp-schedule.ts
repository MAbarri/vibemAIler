/**
 * Ramp schedule logic for a single IP's warmup.
 *
 * Mirrors IP_WARMUP_PLAN.md section 4. Instead of hardcoding every day, we
 * interpolate geometrically between the named anchor points from the plan
 * (day 1, 7, 14, 21, 28, and the day-29+ ceiling). This reproduces the plan's
 * concrete numbers exactly at the anchors, and gives a smooth, tunable curve
 * in between - the anchors are the part worth treating as "the plan", the
 * interpolation is an implementation detail.
 *
 * These are *starting* targets. The decision engine (decision-engine.ts) can
 * freeze, roll back, or pause relative to whatever this function proposes.
 */

export interface RampAnchor {
  day: number
  totalVolume: number
}

/** Anchor points from IP_WARMUP_PLAN.md section 4. */
export const DEFAULT_RAMP_ANCHORS: RampAnchor[] = [
  { day: 1, totalVolume: 500 },
  { day: 2, totalVolume: 1_000 },
  { day: 3, totalVolume: 2_000 },
  { day: 4, totalVolume: 3_500 },
  { day: 5, totalVolume: 5_000 },
  { day: 6, totalVolume: 7_500 },
  { day: 7, totalVolume: 10_000 },
  { day: 14, totalVolume: 40_000 },
  { day: 21, totalVolume: 80_000 },
  { day: 28, totalVolume: 100_000 },
]

/** Ceiling held indefinitely once reached (day 29+). */
export const STEADY_STATE_CEILING = 100_000

/** Default split of total daily volume across ISP groups (plan section 4). */
export const DEFAULT_ISP_SPLIT = {
  gmail: 0.4,
  outlook: 0.4,
  other: 0.2,
} as const

export type IspGroup = keyof typeof DEFAULT_ISP_SPLIT

export interface DailyTarget {
  day: number
  total: number
  gmail: number
  outlook: number
  other: number
}

/**
 * Geometric interpolation between two anchor points. Volume grows by a
 * constant *percentage* per day between anchors, matching how reputation
 * building actually behaves (and how the plan's ranges were derived).
 */
function interpolate(day: number, from: RampAnchor, to: RampAnchor): number {
  if (to.day === from.day) return from.totalVolume
  const progress = (day - from.day) / (to.day - from.day)
  const ratio = to.totalVolume / from.totalVolume
  return from.totalVolume * Math.pow(ratio, progress)
}

export function totalVolumeForDay(
  day: number,
  anchors: RampAnchor[] = DEFAULT_RAMP_ANCHORS,
  ceiling: number = STEADY_STATE_CEILING,
): number {
  if (day < anchors[0].day) {
    throw new RangeError(`day must be >= ${anchors[0].day}`)
  }

  const lastAnchor = anchors[anchors.length - 1]
  if (day >= lastAnchor.day) {
    return ceiling
  }

  for (let i = 0; i < anchors.length - 1; i++) {
    const from = anchors[i]
    const to = anchors[i + 1]
    if (day >= from.day && day <= to.day) {
      return interpolate(day, from, to)
    }
  }

  // Should be unreachable given the guard above, but keep it safe.
  return ceiling
}

/**
 * Compute the full per-ISP daily target for a given warmup day.
 * Values are rounded to whole emails.
 */
export function computeDailyTarget(
  day: number,
  opts: {
    anchors?: RampAnchor[]
    ceiling?: number
    ispSplit?: Record<IspGroup, number>
  } = {},
): DailyTarget {
  const anchors = opts.anchors ?? DEFAULT_RAMP_ANCHORS
  const ceiling = opts.ceiling ?? STEADY_STATE_CEILING
  const split = opts.ispSplit ?? DEFAULT_ISP_SPLIT

  const total = Math.round(totalVolumeForDay(day, anchors, ceiling))

  return {
    day,
    total,
    gmail: Math.round(total * split.gmail),
    outlook: Math.round(total * split.outlook),
    other: Math.round(total * split.other),
  }
}
