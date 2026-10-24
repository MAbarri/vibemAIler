import { describe, expect, it } from 'vitest'
import { resolveNextWarmupDay } from './ramp-scheduler'
import { computeDailyTarget } from '../lib/ramp-schedule'

describe('resolveNextWarmupDay', () => {
  it('advances by one day on advance', () => {
    expect(resolveNextWarmupDay(10, 'advance')).toBe(11)
  })

  it('holds the same day on freeze', () => {
    expect(resolveNextWarmupDay(10, 'freeze')).toBe(10)
  })

  it('holds the same day on pause', () => {
    expect(resolveNextWarmupDay(10, 'pause')).toBe(10)
  })

  it('rolls back to a day whose volume is close to half of the current day', () => {
    const currentDay = 21 // 80,000/day per the plan
    const currentTotal = computeDailyTarget(currentDay).total
    const nextDay = resolveNextWarmupDay(currentDay, 'rollback_50')
    const nextTotal = computeDailyTarget(nextDay).total

    expect(nextDay).toBeLessThan(currentDay)
    // Should land close to half the volume, not half the day index (10 or 11)
    // which on this curve would be a much smaller cut.
    expect(nextTotal).toBeGreaterThan(currentTotal * 0.3)
    expect(nextTotal).toBeLessThan(currentTotal * 0.7)
  })

  it('never rolls back below day 1', () => {
    const nextDay = resolveNextWarmupDay(1, 'rollback_50')
    expect(nextDay).toBeGreaterThanOrEqual(1)
  })
})
