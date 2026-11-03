import { prisma } from '../../lib/prisma'

export default defineEventHandler(async () => {
  const campaigns = await prisma.campaign.findMany({
    orderBy: { id: 'desc' },
    include: {
      _count: { select: { sendEvents: true } },
      recipientList: { select: { _count: { select: { recipients: true } } } },
    },
  })
  return campaigns
})
