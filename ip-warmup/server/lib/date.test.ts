import { describe, expect, it } from 'vitest'
import { utcDayStart, utcDayAfter } from './date'

describe('utcDayStart', () => {
  it('returns UTC midnight for the given date, regardless of its time-of-day', () => {
    const result = utcDayStart(new Date('2026-10-24T23:59:59.999Z'))
    expect(result.toISOString()).toBe('2026-10-24T00:00:00.000Z')
  })

  it('does not shift the date backward/forward due to local timezone', () => {
    const result = utcDayStart(new Date('2026-10-24T00:00:00.001Z'))
    expect(result.toISOString()).toBe('2026-10-24T00:00:00.000Z')
  })
})

describe('utcDayAfter', () => {
  it('adds exactly one UTC day', () => {
    const start = utcDayStart(new Date('2026-10-24T12:00:00Z'))
    expect(utcDayAfter(start).toISOString()).toBe('2026-10-25T00:00:00.000Z')
  })

  it('rolls over month/year boundaries correctly', () => {
    const start = utcDayStart(new Date('2026-12-31T12:00:00Z'))
    expect(utcDayAfter(start).toISOString()).toBe('2027-01-01T00:00:00.000Z')
  })
})
