import { prisma } from '../../lib/prisma'

export default defineEventHandler(async () => {
  const [total, byTier, suppressed] = await Promise.all([
    prisma.engagementProxy.count(),
    prisma.engagementProxy.groupBy({ by: ['tier'], _count: true }),
    prisma.suppressionList.count(),
  ])

  return { total, byTier, suppressed }
})
