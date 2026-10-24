import { prisma } from '../../../lib/prisma'

/** Soft-delete: marks the IP retired but keeps all historical events/decisions. */
export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  if (!Number.isInteger(id)) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid IP id' })
  }

  return prisma.ipPool.update({ where: { id }, data: { status: 'retired' } })
})
