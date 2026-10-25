import { z } from 'zod'
import { prisma } from '../../../lib/prisma'
import { parseRecipientCsv } from '../../../lib/recipient-import'

const schema = z.object({ csv: z.string().min(1) })

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  if (!Number.isInteger(id)) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid recipient list id' })
  }

  const list = await prisma.recipientList.findUnique({ where: { id } })
  if (!list) throw createError({ statusCode: 404, statusMessage: 'Recipient list not found' })

  const body = await readBody(event)
  const parsed = schema.safeParse(body)
  if (!parsed.success) {
    throw createError({ statusCode: 422, statusMessage: 'Validation failed', data: parsed.error.flatten() })
  }

  const rows = parseRecipientCsv(parsed.data.csv)
  if (rows.length === 0) {
    throw createError({ statusCode: 400, statusMessage: 'No valid rows found (expected email,first_name per line)' })
  }

  const result = await prisma.recipient.createMany({
    data: rows.map((r) => ({ recipientListId: id, email: r.email, firstName: r.firstName })),
    skipDuplicates: true,
  })

  return { imported: result.count }
})
