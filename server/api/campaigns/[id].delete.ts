export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  const existing = await prisma.campaign.findUnique({ where: { id } })
  if (!existing) throw createError({ statusCode: 404, statusMessage: 'Campaign not found' })

  if (['running', 'paused'].includes(existing.status)) {
    throw createError({ statusCode: 400, statusMessage: `Cannot delete a campaign that is ${existing.status}. Cancel it first.` })
  }

  await prisma.campaign.delete({ where: { id } })
  return { ok: true }
})
