export default defineEventHandler(async (event) => {
  const mtaServerId = Number(getRouterParam(event, 'id'))
  const vmtaId = Number(getRouterParam(event, 'vmtaId'))

  const existing = await prisma.mtaVmta.findFirst({ where: { id: vmtaId, mtaServerId } })
  if (!existing) throw createError({ statusCode: 404, statusMessage: 'VMTA not found' })

  const server = await prisma.mtaServer.findUnique({ where: { id: mtaServerId } })
  await prisma.mtaVmta.delete({ where: { id: vmtaId } })

  let applyError: string | undefined
  if (server?.status === 'installed') {
    try {
      await applyVmtaConfigs(mtaServerId)
    } catch (err: any) {
      applyError = err?.message || 'Failed to remove the VMTA from the server'
    }
  }

  return { ok: true, applyError }
})
