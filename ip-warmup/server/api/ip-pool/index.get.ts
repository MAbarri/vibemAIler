import { prisma } from '../../lib/prisma'

export default defineEventHandler(async () => {
  const ips = await prisma.ipPool.findMany({
    orderBy: { id: 'asc' },
    include: {
      warmupStates: {
        orderBy: { date: 'desc' },
        take: 3,
      },
      engineDecisions: {
        orderBy: { createdAt: 'desc' },
        take: 1,
      },
    },
  })

  return ips
})
