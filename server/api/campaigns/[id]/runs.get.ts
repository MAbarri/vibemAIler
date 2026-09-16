export default defineEventHandler(async (event) => {
  const campaignId = Number(getRouterParam(event, 'id'))

  const runs = await prisma.campaignRun.findMany({
    where: { campaignId },
    orderBy: { startedAt: 'desc' }
  })

  return { runs }
})
