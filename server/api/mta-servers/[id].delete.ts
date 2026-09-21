export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  await prisma.mtaServer.delete({ where: { id } }).catch(() => {
    throw createError({ statusCode: 404, statusMessage: 'Server not found' })
  })
  return { ok: true }
})
