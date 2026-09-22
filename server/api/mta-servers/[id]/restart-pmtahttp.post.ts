import { NodeSSH } from 'node-ssh'

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  const server = await prisma.mtaServer.findUnique({ where: { id } })
  if (!server) throw createError({ statusCode: 404, statusMessage: 'Server not found' })
  if (server.status !== 'installed') {
    throw createError({ statusCode: 400, statusMessage: 'Server must be installed before pmtahttp can be restarted' })
  }

  const ssh = new NodeSSH()
  try {
    const password = decryptSecret(server.sshPassword)
    await ssh.connect({ host: server.host, port: server.sshPort, username: server.sshUser, password, readyTimeout: 20000 })

    const result = await ssh.execCommand('systemctl restart pmtahttp')
    if (result.code !== 0) {
      throw createError({ statusCode: 400, statusMessage: `pmtahttp restart failed (exit ${result.code}): ${result.stderr.trim() || result.stdout.trim()}` })
    }
    return { ok: true }
  } finally {
    ssh.dispose()
  }
})
