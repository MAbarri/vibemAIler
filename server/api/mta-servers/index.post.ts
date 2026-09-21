export default defineEventHandler(async (event) => {
  const body = await readBody<{
    name?: string
    host?: string
    sshPort?: number
    sshUser?: string
    sshPassword?: string
    pmtaHttpPort?: number
  }>(event)

  const name = (body.name || '').trim()
  const host = (body.host || '').trim()
  const sshUser = (body.sshUser || 'root').trim()
  const sshPassword = body.sshPassword || ''
  const sshPort = Number(body.sshPort) || 22
  const pmtaHttpPort = Number(body.pmtaHttpPort) || 8080

  if (!name) throw createError({ statusCode: 400, statusMessage: 'name is required' })
  if (!host) throw createError({ statusCode: 400, statusMessage: 'host is required' })
  if (!sshPassword) throw createError({ statusCode: 400, statusMessage: 'sshPassword is required' })

  const server = await prisma.mtaServer.create({
    data: {
      name,
      host,
      sshPort,
      sshUser,
      sshPassword: encryptSecret(sshPassword),
      pmtaHttpPort
    }
  })

  return presentMtaServer(server)
})
