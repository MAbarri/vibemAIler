import { z } from 'zod'
import { prisma } from '../../lib/prisma'
import { encryptSecret } from '../../lib/secrets'
import { parseSeedAccountCsv } from '../../lib/seed-account-import'
import { chunk } from '../../lib/chunk'

const schema = z.object({
  provider: z.enum(['gmail_workspace', 'outlook']),
  csv: z.string().min(1),
})

/**
 * Bulk seed-account import, for the ~4,000-mailbox scale this is meant to
 * work at (one-by-one via POST /api/seed-accounts doesn't scale to that).
 * One `provider` value applies to the whole batch, matching "4,000 Google
 * Workspace mailboxes" being one homogeneous upload - mix providers by
 * running this twice.
 */
export default defineEventHandler(async (event) => {
  const body = await readBody(event)
  const parsed = schema.safeParse(body)
  if (!parsed.success) {
    throw createError({ statusCode: 422, statusMessage: 'Validation failed', data: parsed.error.flatten() })
  }

  const rows = parseSeedAccountCsv(parsed.data.csv)
  if (rows.length === 0) {
    throw createError({
      statusCode: 400,
      statusMessage: 'No valid rows found (expected email,username,display_name,password per line)',
    })
  }

  let imported = 0
  for (const batch of chunk(rows, 2000)) {
    const result = await prisma.seedAccount.createMany({
      data: batch.map((r) => ({
        provider: parsed.data.provider,
        address: r.email,
        username: r.username !== r.email ? r.username : null,
        credentialsRef: 'bulk CSV import',
        encryptedSecret: encryptSecret(r.password),
      })),
      skipDuplicates: true,
    })
    imported += result.count
  }

  return { imported, skipped: rows.length - imported }
})
