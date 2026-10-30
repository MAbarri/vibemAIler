import { z } from 'zod'
import { prisma } from '../../lib/prisma'

const schema = z.object({ ids: z.array(z.number().int()).min(1) })

/** Bulk delete, for cleaning up large CSV-imported batches without
 *  clicking through thousands of individual delete buttons. */
export default defineEventHandler(async (event) => {
  const body = await readBody(event)
  const parsed = schema.safeParse(body)
  if (!parsed.success) {
    throw createError({ statusCode: 422, statusMessage: 'Validation failed', data: parsed.error.flatten() })
  }

  const result = await prisma.seedAccount.deleteMany({ where: { id: { in: parsed.data.ids } } })
  return { deleted: result.count }
})
