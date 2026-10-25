import { z } from 'zod'
import { ingestPmtaLogLines, type PmtaLogSource } from '../../lib/pmta-log-ingest'

const schema = z.object({
  source: z.enum(['bounces', 'delivered', 'deffered']),
  lines: z.array(z.string()).max(50_000),
})

/**
 * Pushed to by scripts/pmta-log-shipper.sh (cron, runs on the PMTA box
 * itself) - see server/lib/pmta-log-ingest.ts for why this is push-based
 * rather than this app tailing a remote filesystem.
 */
export default defineEventHandler(async (event) => {
  const providedKey = getHeader(event, 'x-ingest-key')
  const expectedKey = process.env.PMTA_LOG_INGEST_KEY
  if (!expectedKey) {
    throw createError({ statusCode: 503, statusMessage: 'PMTA_LOG_INGEST_KEY is not configured on this server' })
  }
  if (!providedKey || providedKey !== expectedKey) {
    throw createError({ statusCode: 401, statusMessage: 'Invalid or missing x-ingest-key header' })
  }

  const body = await readBody(event)
  const parsed = schema.safeParse(body)
  if (!parsed.success) {
    throw createError({ statusCode: 422, statusMessage: 'Validation failed', data: parsed.error.flatten() })
  }

  return ingestPmtaLogLines(parsed.data.source as PmtaLogSource, parsed.data.lines)
})
