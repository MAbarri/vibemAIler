import { NodeSSH } from 'node-ssh'

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  const server = await prisma.mtaServer.findUnique({ where: { id } })
  if (!server) throw createError({ statusCode: 404, statusMessage: 'Server not found' })
  if (server.status !== 'installed') {
    throw createError({ statusCode: 400, statusMessage: 'Server must be installed before pmta can be restarted' })
  }

  const ssh = new NodeSSH()
  try {
    const password = decryptSecret(server.sshPassword)
    await ssh.connect({ host: server.host, port: server.sshPort, username: server.sshUser, password, readyTimeout: 20000 })

    const result = await ssh.execCommand('systemctl restart pmta')
    if (result.code !== 0) {
      // PMTA logs config parse errors only to stdout on startup, not to its
      // log file or journalctl — running it directly (briefly, in
      // foreground) is safe here since the failed restart means nothing is
      // bound to its ports right now, and surfaces the actual reason
      // instead of a generic "exit code 1, see journalctl" message.
      const debug = await ssh.execCommand('timeout 3 /usr/sbin/pmtad --debug 2>&1')
      const reason = debug.stdout.trim() || debug.stderr.trim()
      throw createError({ statusCode: 400, statusMessage: `pmta restart failed (exit ${result.code}): ${result.stderr.trim() || result.stdout.trim()}${reason ? `\n${reason}` : ''}` })
    }
    return { ok: true }
  } finally {
    ssh.dispose()
  }
})
