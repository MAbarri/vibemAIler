import { prisma } from '../../lib/prisma'

export default defineEventHandler(async () => {
  return prisma.dnsCheckRun.findMany({
    orderBy: { checkedAt: 'desc' },
    take: 100,
  })
})
