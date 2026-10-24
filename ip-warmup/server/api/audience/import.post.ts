import { z } from 'zod'
import { prisma } from '../../lib/prisma'
import { parseAudienceCsv } from '../../lib/audience-import'

const schema = z.object({ csv: z.string().min(1) })

/**
 * Bulk upsert into engagement_proxy from pasted CSV (`email,YYYY-MM-DD`),
 * used as the in-app-activity engagement proxy in the absence of real email
 * engagement history (IP_WARMUP_PLAN.md section 5).
 */
export default defineEventHandler(async (event) => {
  const body = await readBody(event)
  const parsed = schema.safeParse(body)
  if (!parsed.success) {
    throw createError({ statusCode: 422, statusMessage: 'Validation failed', data: parsed.error.flatten() })
  }

  const rows = parseAudienceCsv(parsed.data.csv)
  if (rows.length === 0) {
    throw createError({ statusCode: 422, statusMessage: 'No valid rows found (expected "email,YYYY-MM-DD" per line)' })
  }

  await prisma.$transaction(
    rows.map((row) =>
      prisma.engagementProxy.upsert({
        where: { recipient: row.recipient },
        update: { lastAppActivityAt: row.lastAppActivityAt, tier: row.tier },
        create: { recipient: row.recipient, lastAppActivityAt: row.lastAppActivityAt, tier: row.tier },
      }),
    ),
  )

  return { imported: rows.length }
})
