export default defineEventHandler(async () => {
  const campaigns = await prisma.campaign.findMany({
    orderBy: { updatedAt: 'desc' },
    include: {
      list: { select: { id: true, name: true } },
      senderList: { select: { id: true, name: true } }
    }
  })

  return campaigns.map(c => ({
    id: c.id,
    name: c.name,
    status: c.status,
    total: c.total,
    sentCount: c.sentCount,
    failedCount: c.failedCount,
    skippedCount: c.skippedCount,
    openedCount: c.openedCount,
    clickedCount: c.clickedCount,
    list: c.list,
    senderList: c.senderList,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt
  }))
})
