import { scanMtaServerBounces } from '../../../utils/pmtaBounceScanner'

// On-demand trigger for the same incremental scan the background job
// (server/plugins/pmtaBounceScanner.ts) runs every 15 minutes — reuses the
// exact same function/bookmark, just lets an operator force it right now
// (e.g. right after noticing a quota bounce) instead of waiting for the
// next scheduled interval.
export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))

  const server = await prisma.mtaServer.findUnique({ where: { id } })
  if (!server) throw createError({ statusCode: 404, statusMessage: 'Server not found' })
  if (server.status !== 'installed') {
    throw createError({ statusCode: 400, statusMessage: 'Server must be installed before its bounce logs can be scanned' })
  }

  const result = await scanMtaServerBounces(id)
  if (!result.scanned) {
    throw createError({ statusCode: 400, statusMessage: 'Scan failed — check server logs for the SSH/command error' })
  }

  return result
})
