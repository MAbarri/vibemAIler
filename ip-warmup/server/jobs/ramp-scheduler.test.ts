import { describe, expect, it } from 'vitest'
import { resolveNextWarmupDay } from './ramp-scheduler'
import { computeDailyTarget, DEFAULT_RAMP_ANCHORS, STEADY_STATE_CEILING, DEFAULT_ISP_SPLIT } from '../lib/ramp-schedule'
import type { ResolvedRampConfig } from '../lib/ramp-settings'

const defaultConfig: ResolvedRampConfig = {
  anchors: DEFAULT_RAMP_ANCHORS,
  ceiling: STEADY_STATE_CEILING,
  ispSplit: DEFAULT_ISP_SPLIT,
}

describe('resolveNextWarmupDay', () => {
  it('advances by one day on advance', () => {
    expect(resolveNextWarmupDay(10, 'advance', defaultConfig)).toBe(11)
  })

  it('holds the same day on freeze', () => {
    expect(resolveNextWarmupDay(10, 'freeze', defaultConfig)).toBe(10)
  })

  it('holds the same day on pause', () => {
    expect(resolveNextWarmupDay(10, 'pause', defaultConfig)).toBe(10)
  })

  it('rolls back to a day whose volume is close to half of the current day', () => {
    const currentDay = 21 // 80,000/day per the plan
    const currentTotal = computeDailyTarget(currentDay, defaultConfig).total
    const nextDay = resolveNextWarmupDay(currentDay, 'rollback_50', defaultConfig)
    const nextTotal = computeDailyTarget(nextDay, defaultConfig).total

    expect(nextDay).toBeLessThan(currentDay)
    // Should land close to half the volume, not half the day index (10 or 11)
    // which on this curve would be a much smaller cut.
    expect(nextTotal).toBeGreaterThan(currentTotal * 0.3)
    expect(nextTotal).toBeLessThan(currentTotal * 0.7)
  })

  it('never rolls back below day 1', () => {
    const nextDay = resolveNextWarmupDay(1, 'rollback_50', defaultConfig)
    expect(nextDay).toBeGreaterThanOrEqual(1)
  })

  it('respects a custom ramp config (different anchors/ceiling)', () => {
    const customConfig: ResolvedRampConfig = {
      anchors: [
        { day: 1, totalVolume: 100 },
        { day: 5, totalVolume: 1_000 },
      ],
      ceiling: 1_000,
      ispSplit: DEFAULT_ISP_SPLIT,
    }
    expect(resolveNextWarmupDay(1, 'advance', customConfig)).toBe(2)
    const nextDay = resolveNextWarmupDay(5, 'rollback_50', customConfig)
    expect(nextDay).toBeLessThan(5)
  })
})
