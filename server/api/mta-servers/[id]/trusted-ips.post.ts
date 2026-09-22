export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  const body = await readBody<{ ip?: string }>(event)
  const ip = body.ip?.trim()
  if (!ip) throw createError({ statusCode: 400, statusMessage: 'ip is required' })

  try {
    await addTrustedRelayIp(id, ip)
    const server = await prisma.mtaServer.findUnique({ where: { id } })
    return { ok: true, trustedRelayIps: server?.trustedRelayIps || '' }
  } catch (err: any) {
    throw createError({ statusCode: 400, statusMessage: err.message })
  }
})
