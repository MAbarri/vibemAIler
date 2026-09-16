export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  await prisma.senderList.delete({ where: { id } }).catch(() => {
    throw createError({ statusCode: 404, statusMessage: 'Sender list not found' })
  })
  return { ok: true }
})
