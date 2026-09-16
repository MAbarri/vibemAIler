export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  const campaign = await prisma.campaign.findUnique({
    where: { id },
    include: {
      list: { select: { id: true, name: true } },
      senderList: { select: { id: true, name: true } }
    }
  })
  if (!campaign) throw createError({ statusCode: 404, statusMessage: 'Campaign not found' })

  return campaign
})
