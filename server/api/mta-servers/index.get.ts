export default defineEventHandler(async (event) => {
  const servers = await prisma.mtaServer.findMany({ orderBy: { id: 'desc' } })
  return servers.map(presentMtaServer)
})
