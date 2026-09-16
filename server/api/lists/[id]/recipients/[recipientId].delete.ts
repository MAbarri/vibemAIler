export default defineEventHandler(async (event) => {
  const listId = Number(getRouterParam(event, 'id'))
  const recipientId = Number(getRouterParam(event, 'recipientId'))

  await prisma.listRecipient.deleteMany({ where: { id: recipientId, listId } })
  return { ok: true }
})
