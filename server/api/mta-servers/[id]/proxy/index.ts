// Handles the exact "/api/mta-servers/:id/proxy" (and "/proxy/") root case
// — Nitro's [[...path]] optional catch-all (in ./[[...path]].ts) only
// matches when there's at least one path segment beyond this, unlike
// Nuxt's page router where it's truly optional. This file covers the
// zero-segment case explicitly.
export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  const server = await prisma.mtaServer.findUnique({ where: { id } })
  if (!server) throw createError({ statusCode: 404, statusMessage: 'Server not found' })

  const proxyBase = `/api/mta-servers/${id}/proxy`
  return proxyToMtaServer(event, server.host, server.pmtaHttpPort, proxyBase, '')
})
