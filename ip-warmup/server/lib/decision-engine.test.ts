import { describe, expect, it } from 'vitest'
import { evaluateHealth, type HealthMetrics } from './decision-engine'

const healthyBaseline: HealthMetrics = {
  complaintRate: 0.0002,
  hardBounceRate: 0.005,
  softBounceRate: 0.02,
  spamtrapHits: 0,
  blacklistHit: false,
  snds: { status: 'green' },
  gmailSpamRate: 0.0001,
  seedSpamPlacement: false,
  seedSpamPlacementRepeated: false,
}

describe('decision-engine', () => {
  it('advances when all signals are healthy', () => {
    expect(evaluateHealth(healthyBaseline).action).toBe('advance')
  })

  it('freezes on complaint rate warning threshold', () => {
    const decision = evaluateHealth({ ...healthyBaseline, complaintRate: 0.0015 })
    expect(decision.action).toBe('freeze')
  })

  it('rolls back 50% on complaint rate critical threshold', () => {
    const decision = evaluateHealth({ ...healthyBaseline, complaintRate: 0.004 })
    expect(decision.action).toBe('rollback_50')
  })

  it('freezes on hard bounce warning threshold', () => {
    const decision = evaluateHealth({ ...healthyBaseline, hardBounceRate: 0.03 })
    expect(decision.action).toBe('freeze')
  })

  it('rolls back 50% on hard bounce critical threshold', () => {
    const decision = evaluateHealth({ ...healthyBaseline, hardBounceRate: 0.06 })
    expect(decision.action).toBe('rollback_50')
  })

  it('freezes on soft bounce/deferral warning threshold', () => {
    const decision = evaluateHealth({ ...healthyBaseline, softBounceRate: 0.15 })
    expect(decision.action).toBe('freeze')
  })

  it('freezes on SNDS yellow', () => {
    const decision = evaluateHealth({ ...healthyBaseline, snds: { status: 'yellow' } })
    expect(decision.action).toBe('freeze')
  })

  it('pauses immediately on SNDS red, regardless of other signals', () => {
    const decision = evaluateHealth({ ...healthyBaseline, snds: { status: 'red' } })
    expect(decision.action).toBe('pause')
  })

  it('pauses immediately on any spamtrap hit', () => {
    const decision = evaluateHealth({ ...healthyBaseline, spamtrapHits: 1 })
    expect(decision.action).toBe('pause')
  })

  it('pauses immediately on a blacklist hit', () => {
    const decision = evaluateHealth({ ...healthyBaseline, blacklistHit: true })
    expect(decision.action).toBe('pause')
  })

  it('pauses on repeated seed spam placement but only freezes on a single occurrence', () => {
    const single = evaluateHealth({ ...healthyBaseline, seedSpamPlacement: true })
    expect(single.action).toBe('freeze')

    const repeated = evaluateHealth({
      ...healthyBaseline,
      seedSpamPlacement: true,
      seedSpamPlacementRepeated: true,
    })
    expect(repeated.action).toBe('pause')
  })

  it('treats gmail spam rate thresholds the same shape as complaint rate', () => {
    expect(evaluateHealth({ ...healthyBaseline, gmailSpamRate: 0.0009 }).action).toBe('freeze')
    expect(evaluateHealth({ ...healthyBaseline, gmailSpamRate: 0.0011 }).action).toBe('rollback_50')
  })

  it('pause always wins even if critical/warning signals are also present', () => {
    const decision = evaluateHealth({
      ...healthyBaseline,
      complaintRate: 0.01,
      hardBounceRate: 0.2,
      blacklistHit: true,
    })
    expect(decision.action).toBe('pause')
  })
})
