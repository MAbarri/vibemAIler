import { pollSeedPlacements } from '../../jobs/seed-placement-poll'

/**
 * Manual-trigger endpoint - the recurring job (every 20min, see
 * server/lib/worker.ts) runs the same server/jobs/seed-placement-poll.ts
 * function. Useful for on-demand verification without waiting for the
 * next scheduled cycle.
 */
export default defineEventHandler(async () => {
  return await pollSeedPlacements()
})
