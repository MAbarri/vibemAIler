import { campaignDispatchQueue } from '../../lib/queue'

/**
 * When the next automatic campaign-dispatch cycle will run (the periodic
 * BullMQ job registered in startWorkers - see server/lib/worker.ts, every
 * 10 minutes). Surfaced on the Campaigns page so "is it actually going to
 * send soon" isn't a mystery - there's no other way to tell from the UI
 * otherwise, since campaigns have no per-run status of their own.
 */
export default defineEventHandler(async () => {
  const schedulers = await campaignDispatchQueue.getJobSchedulers()
  const next = schedulers.find((s) => typeof s.next === 'number')?.next

  return { nextRunAt: next ? new Date(next).toISOString() : null }
})
