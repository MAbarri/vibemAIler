import { prisma } from '../../lib/prisma'

export default defineEventHandler(async () => {
  const campaigns = await prisma.campaign.findMany({
    orderBy: { id: 'desc' },
    include: { _count: { select: { sendEvents: true } } },
  })
  return campaigns
})
