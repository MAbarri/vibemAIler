import { prisma } from '../../lib/prisma'

export default defineEventHandler(async () => {
  return prisma.recipientList.findMany({
    orderBy: { id: 'desc' },
    include: { _count: { select: { recipients: true } } },
  })
})
