import { describe, expect, it } from 'vitest'
import { mapWithConcurrency } from './concurrency'

describe('mapWithConcurrency', () => {
  it('maps every item and preserves order', async () => {
    const results = await mapWithConcurrency([1, 2, 3, 4, 5], 2, async (n) => n * 2)
    expect(results).toEqual([2, 4, 6, 8, 10])
  })

  it('never runs more than `limit` calls concurrently', async () => {
    let inFlight = 0
    let maxInFlight = 0
    await mapWithConcurrency(Array.from({ length: 20 }, (_, i) => i), 3, async () => {
      inFlight += 1
      maxInFlight = Math.max(maxInFlight, inFlight)
      await new Promise((resolve) => setTimeout(resolve, 5))
      inFlight -= 1
    })
    expect(maxInFlight).toBeLessThanOrEqual(3)
  })

  it('handles an empty list', async () => {
    const results = await mapWithConcurrency([], 5, async (n: number) => n)
    expect(results).toEqual([])
  })

  it('clamps the limit to the item count', async () => {
    const results = await mapWithConcurrency([1, 2], 10, async (n) => n)
    expect(results).toEqual([1, 2])
  })
})
