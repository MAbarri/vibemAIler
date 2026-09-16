export default defineEventHandler(async (event) => {
  const senderListId = Number(getRouterParam(event, 'id'))
  const credId = Number(getRouterParam(event, 'credId'))

  await prisma.senderCredential.deleteMany({ where: { id: credId, senderListId } })
  return { ok: true }
})
