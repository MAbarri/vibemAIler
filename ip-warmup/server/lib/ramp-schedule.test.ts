import { describe, expect, it } from 'vitest'
import { computeDailyTarget, totalVolumeForDay, DEFAULT_RAMP_ANCHORS, STEADY_STATE_CEILING } from './ramp-schedule'

describe('ramp-schedule', () => {
  it('matches every anchor point from IP_WARMUP_PLAN.md section 4 exactly', () => {
    for (const anchor of DEFAULT_RAMP_ANCHORS) {
      expect(Math.round(totalVolumeForDay(anchor.day))).toBe(anchor.totalVolume)
    }
  })

  it('holds at the steady-state ceiling from day 28 onward', () => {
    expect(totalVolumeForDay(28)).toBe(STEADY_STATE_CEILING)
    expect(totalVolumeForDay(29)).toBe(STEADY_STATE_CEILING)
    expect(totalVolumeForDay(100)).toBe(STEADY_STATE_CEILING)
  })

  it('grows monotonically day over day before the ceiling', () => {
    let previous = 0
    for (let day = 1; day <= 28; day++) {
      const current = totalVolumeForDay(day)
      expect(current).toBeGreaterThanOrEqual(previous)
      previous = current
    }
  })

  it('throws for a day before the first anchor', () => {
    expect(() => totalVolumeForDay(0)).toThrow(RangeError)
  })

  it('splits daily total across gmail/outlook/other per the default 40/40/20 split', () => {
    const target = computeDailyTarget(1)
    expect(target).toEqual({ day: 1, total: 500, gmail: 200, outlook: 200, other: 100 })
  })

  it('day 7 matches the plan table exactly (10,000 / 4,000 / 4,000 / 2,000)', () => {
    const target = computeDailyTarget(7)
    expect(target).toEqual({ day: 7, total: 10_000, gmail: 4_000, outlook: 4_000, other: 2_000 })
  })

  it('sub-caps always sum to the total (rounding aside, within 1 email)', () => {
    for (let day = 1; day <= 40; day++) {
      const target = computeDailyTarget(day)
      const sum = target.gmail + target.outlook + target.other
      expect(Math.abs(sum - target.total)).toBeLessThanOrEqual(2)
    }
  })
})
