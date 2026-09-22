import { NodeSSH } from 'node-ssh'

// `pmta delete` with no filters (--queue/--orig/--rcpt/--jobId/--envId are
// all optional per `pmta --help`) deletes every queued message across
// every domain/vmta on this server — used for the "Clear Queue" button.
export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  const server = await prisma.mtaServer.findUnique({ where: { id } })
  if (!server) throw createError({ statusCode: 404, statusMessage: 'Server not found' })
  if (server.status !== 'installed') {
    throw createError({ statusCode: 400, statusMessage: 'Server must be installed before the queue can be cleared' })
  }

  const ssh = new NodeSSH()
  try {
    const password = decryptSecret(server.sshPassword)
    await ssh.connect({ host: server.host, port: server.sshPort, username: server.sshUser, password, readyTimeout: 20000 })

    const result = await ssh.execCommand('pmta delete')
    if (result.code !== 0) {
      throw createError({ statusCode: 400, statusMessage: `pmta delete failed (exit ${result.code}): ${result.stderr.trim() || result.stdout.trim()}` })
    }
    return { ok: true, message: result.stdout.trim() }
  } finally {
    ssh.dispose()
  }
})
