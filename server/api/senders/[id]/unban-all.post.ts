export default defineEventHandler(async (event) => {
  const senderListId = Number(getRouterParam(event, 'id'))

  const updated = await prisma.senderCredential.updateMany({
    where: { senderListId, banned: true },
    data: { banned: false, bannedReason: null, bannedError: null, bannedAt: null }
  })

  return { ok: true, count: updated.count }
})
