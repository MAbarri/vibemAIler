import { z } from 'zod'
import { prisma } from '../../../lib/prisma'

const updateIpSchema = z.object({
  hostname: z.string().min(1).optional(),
  cohort: z.coerce.number().int().min(0).optional(),
})

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  if (!Number.isInteger(id)) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid IP id' })
  }

  const body = await readBody(event)
  const parsed = updateIpSchema.safeParse(body)
  if (!parsed.success) {
    throw createError({
      statusCode: 422,
      statusMessage: 'Validation failed',
      data: parsed.error.flatten(),
    })
  }

  return prisma.ipPool.update({ where: { id }, data: parsed.data })
})
