export default defineEventHandler(async (event) => {
  const senderListId = Number(getRouterParam(event, 'id'))
  const credId = Number(getRouterParam(event, 'credId'))

  const updated = await prisma.senderCredential.updateMany({
    where: { id: credId, senderListId },
    data: { banned: false, bannedReason: null, bannedError: null, bannedAt: null }
  })
  if (updated.count === 0) throw createError({ statusCode: 404, statusMessage: 'Credential not found' })

  return { ok: true }
})
