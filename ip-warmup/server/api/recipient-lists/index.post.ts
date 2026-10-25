import { z } from 'zod'
import { prisma } from '../../lib/prisma'
import { parseRecipientCsv } from '../../lib/recipient-import'

const schema = z.object({
  name: z.string().min(1),
  csv: z.string().optional(),
})

export default defineEventHandler(async (event) => {
  const body = await readBody(event)
  const parsed = schema.safeParse(body)
  if (!parsed.success) {
    throw createError({ statusCode: 422, statusMessage: 'Validation failed', data: parsed.error.flatten() })
  }

  const list = await prisma.recipientList.create({ data: { name: parsed.data.name } })

  let imported = 0
  if (parsed.data.csv?.trim()) {
    const rows = parseRecipientCsv(parsed.data.csv)
    if (rows.length > 0) {
      const result = await prisma.recipient.createMany({
        data: rows.map((r) => ({ recipientListId: list.id, email: r.email, firstName: r.firstName })),
        skipDuplicates: true,
      })
      imported = result.count
    }
  }

  return { ...list, imported }
})
