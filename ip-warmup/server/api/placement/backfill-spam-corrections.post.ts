import { backfillSpamCorrections } from '../../jobs/spam-backfill'

/**
 * Manual-trigger endpoint for the one-time historical spam-correction
 * sweep (server/jobs/spam-backfill.ts) - run this once after deploying the
 * report-not-spam feature to clear the pre-existing backlog of spam-folder
 * placements the regular unseen-only poller can never reach on its own.
 * Safe to re-run (already-corrected rows are excluded automatically).
 */
export default defineEventHandler(async () => {
  return await backfillSpamCorrections()
})
