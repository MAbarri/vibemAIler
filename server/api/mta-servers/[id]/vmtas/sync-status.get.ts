export default defineEventHandler(async (event) => {
  const mtaServerId = Number(getRouterParam(event, 'id'))
  const query = getQuery(event)
  const senderListId = Number(query.senderListId)
  if (!senderListId) throw createError({ statusCode: 400, statusMessage: 'senderListId is required' })

  const [total, synced] = await Promise.all([
    prisma.senderCredential.count({ where: { senderListId, banned: false } }),
    prisma.mtaVmta.count({ where: { mtaServerId, senderCredential: { senderListId, banned: false } } })
  ])

  return { total, synced }
})
