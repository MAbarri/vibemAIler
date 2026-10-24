import { describe, expect, it } from 'vitest'
import { computeTier, parseAudienceCsv } from './audience-import'

const now = new Date('2026-06-15T00:00:00Z')

describe('computeTier', () => {
  it('tiers recent activity (<=30d) as 1', () => {
    expect(computeTier(new Date('2026-06-01T00:00:00Z'), now)).toBe(1)
  })
  it('tiers 31-90d activity as 2', () => {
    expect(computeTier(new Date('2026-04-15T00:00:00Z'), now)).toBe(2)
  })
  it('tiers older activity as 3', () => {
    expect(computeTier(new Date('2025-01-01T00:00:00Z'), now)).toBe(3)
  })
  it('tiers missing activity as 3', () => {
    expect(computeTier(null, now)).toBe(3)
  })
})

describe('parseAudienceCsv', () => {
  it('parses email+date rows', () => {
    const rows = parseAudienceCsv('a@example.com,2026-06-10\nb@example.com,2026-01-01', now)
    expect(rows).toHaveLength(2)
    expect(rows[0].recipient).toBe('a@example.com')
    expect(rows[0].tier).toBe(1)
    expect(rows[1].tier).toBe(3)
  })

  it('skips a header row', () => {
    const rows = parseAudienceCsv('email,last_activity\na@example.com,2026-06-10', now)
    expect(rows).toHaveLength(1)
    expect(rows[0].recipient).toBe('a@example.com')
  })

  it('skips blank lines', () => {
    const rows = parseAudienceCsv('a@example.com,2026-06-10\n\n\nb@example.com,2026-06-10', now)
    expect(rows).toHaveLength(2)
  })

  it('defaults to tier 3 when the date is missing or unparseable', () => {
    const rows = parseAudienceCsv('a@example.com\nb@example.com,not-a-date', now)
    expect(rows[0].tier).toBe(3)
    expect(rows[1].tier).toBe(3)
  })

  it('lowercases email addresses', () => {
    const rows = parseAudienceCsv('A@EXAMPLE.COM,2026-06-10', now)
    expect(rows[0].recipient).toBe('a@example.com')
  })
})
