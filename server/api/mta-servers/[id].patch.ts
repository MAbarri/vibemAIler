export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  const body = await readBody<{
    name?: string
    host?: string
    sshPort?: number
    sshUser?: string
    sshPassword?: string
    pmtaHttpPort?: number
  }>(event)

  const data: Record<string, unknown> = {}

  if (body.name !== undefined) {
    const name = body.name.trim()
    if (!name) throw createError({ statusCode: 400, statusMessage: 'name is required' })
    data.name = name
  }
  if (body.host !== undefined) {
    const host = body.host.trim()
    if (!host) throw createError({ statusCode: 400, statusMessage: 'host is required' })
    data.host = host
  }
  if (body.sshPort !== undefined) data.sshPort = Number(body.sshPort) || 22
  if (body.sshUser !== undefined) data.sshUser = body.sshUser.trim() || 'root'
  if (body.pmtaHttpPort !== undefined) data.pmtaHttpPort = Number(body.pmtaHttpPort) || 8080
  // Only overwrite the stored password if a new one was actually typed in —
  // an empty string here means "leave it as-is", not "clear it".
  if (body.sshPassword) data.sshPassword = encryptSecret(body.sshPassword)

  if (Object.keys(data).length === 0) {
    throw createError({ statusCode: 400, statusMessage: 'Nothing to update' })
  }

  const server = await prisma.mtaServer.update({ where: { id }, data }).catch(() => null)
  if (!server) throw createError({ statusCode: 404, statusMessage: 'Server not found' })
  return presentMtaServer(server)
})
