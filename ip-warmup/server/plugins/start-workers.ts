import { startWorkers } from '../lib/worker'

/**
 * Starts the BullMQ workers + registers repeatable jobs once per server
 * process (ramp-scheduler daily, campaign-dispatch every 10 min,
 * reputation-poll hourly, seed-probe every 4h, seed-poll every 20 min -
 * see server/lib/worker.ts).
 */
export default defineNitroPlugin(async () => {
  try {
    await startWorkers()
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('[start-workers] failed to start BullMQ workers:', err)
  }
})
