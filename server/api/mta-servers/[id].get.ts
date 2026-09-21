export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  const server = await prisma.mtaServer.findUnique({ where: { id } })
  if (!server) throw createError({ statusCode: 404, statusMessage: 'Server not found' })
  return presentMtaServer(server)
})
