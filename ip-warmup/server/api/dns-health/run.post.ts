import { runDnsHealthChecks } from '../../jobs/dns-health'

/**
 * Manual-trigger endpoint - see server/jobs/dns-health.ts for the
 * recurring job that now also runs this on a schedule.
 */
export default defineEventHandler(async () => {
  return await runDnsHealthChecks()
})
