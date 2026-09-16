export default defineEventHandler(async (event) => {
  const campaignId = Number(getRouterParam(event, 'id'))
  const query = getQuery(event)

  const afterId = query.afterId ? Number(query.afterId) : undefined
  const limit = Math.min(1000, Math.max(1, Number(query.limit) || 200))

  const logs = await prisma.campaignLog.findMany({
    where: {
      campaignId,
      ...(afterId ? { id: { gt: afterId } } : {})
    },
    orderBy: { id: afterId !== undefined ? 'asc' : 'desc' },
    take: limit
  })

  // Always return in chronological (ascending) order to the client.
  const ordered = afterId !== undefined ? logs : logs.slice().reverse()

  return { logs: ordered }
})
