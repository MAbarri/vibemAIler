export default defineEventHandler(async (event) => {
  const mtaServerId = Number(getRouterParam(event, 'id'))
  const server = await prisma.mtaServer.findUnique({ where: { id: mtaServerId } })
  if (!server) throw createError({ statusCode: 404, statusMessage: 'Server not found' })
  if (server.status !== 'installed') {
    throw createError({ statusCode: 400, statusMessage: 'Server must be installed before VMTA configs can be applied' })
  }

  try {
    const result = await applyVmtaConfigs(mtaServerId)
    return { ok: true, ...result }
  } catch (err: any) {
    throw createError({ statusCode: 400, statusMessage: err.message })
  }
})
