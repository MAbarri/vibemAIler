export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  const body = await readBody<{
    name?: string
    host?: string
    sshPort?: number
    sshUser?: string
    sshPassword?: string
    pmtaHttpPort?: number
    appAuthUsername?: string
    appAuthPassword?: string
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

  // appAuthUsername: empty string explicitly clears it (and the account
  // config gets removed on next apply) — distinct from undefined, which
  // leaves it untouched. appAuthPassword only overwrites when a new value
  // is actually typed in, same as sshPassword above.
  if (body.appAuthUsername !== undefined) data.appAuthUsername = body.appAuthUsername.trim() || null
  if (body.appAuthPassword) data.appAuthPasswordEncrypted = encryptSecret(body.appAuthPassword)

  if (Object.keys(data).length === 0) {
    throw createError({ statusCode: 400, statusMessage: 'Nothing to update' })
  }

  const server = await prisma.mtaServer.update({ where: { id }, data }).catch(() => null)
  if (!server) throw createError({ statusCode: 404, statusMessage: 'Server not found' })

  let applyError: string | undefined
  if (server.status === 'installed' && (body.appAuthUsername !== undefined || body.appAuthPassword)) {
    try {
      await applyVmtaConfigs(id)
    } catch (err: any) {
      applyError = err?.message || 'Failed to apply the updated SMTP-AUTH account to the server'
    }
  }

  return { ...presentMtaServer(server), applyError }
})
