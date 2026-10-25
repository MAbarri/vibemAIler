import { prisma } from '../../../lib/prisma'

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  if (!Number.isInteger(id)) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid recipient list id' })
  }

  const query = getQuery(event)
  const page = Math.max(1, Number(query.page) || 1)
  const pageSize = Math.min(200, Math.max(1, Number(query.pageSize) || 50))

  const list = await prisma.recipientList.findUnique({ where: { id } })
  if (!list) throw createError({ statusCode: 404, statusMessage: 'Recipient list not found' })

  const [total, recipients] = await Promise.all([
    prisma.recipient.count({ where: { recipientListId: id } }),
    prisma.recipient.findMany({
      where: { recipientListId: id },
      orderBy: { id: 'asc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
  ])

  return { ...list, total, page, pageSize, recipients }
})
