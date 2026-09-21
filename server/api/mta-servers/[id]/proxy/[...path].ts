// Reverse-proxies every request under /api/mta-servers/:id/proxy/<path> (1+
// segments) through to that server's PMTA web monitor (pmtahttp) — see
// mtaServerProxy.ts for why (avoids the mixed-content block a direct
// http:// iframe hits on an HTTPS-served app, and keeps the VPS's IP/port
// out of the browser). The exact zero-segment "/proxy" root is handled by
// the sibling ./index.ts instead — Nitro's [...path] catch-all here (unlike
// Nuxt's page router) requires at least one segment to match; a
// [[...path]] "optional" catch-all was tried first but turned out to be
// broken in this Nitro version (wrong router-param key, and silently
// failed to match anything beyond a single segment).
export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  const server = await prisma.mtaServer.findUnique({ where: { id } })
  if (!server) throw createError({ statusCode: 404, statusMessage: 'Server not found' })

  const path = getRouterParam(event, 'path') || ''
  const proxyBase = `/api/mta-servers/${id}/proxy`
  return proxyToMtaServer(event, server.host, server.pmtaHttpPort, proxyBase, path)
})
