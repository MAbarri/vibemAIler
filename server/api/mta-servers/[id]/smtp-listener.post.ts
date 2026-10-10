export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))

  try {
    await applySmtpListenerConfig(id)
    const server = await prisma.mtaServer.findUnique({ where: { id } })
    return { ok: true, installLog: server?.installLog || '' }
  } catch (err: any) {
    throw createError({ statusCode: 400, statusMessage: err.message })
  }
})
