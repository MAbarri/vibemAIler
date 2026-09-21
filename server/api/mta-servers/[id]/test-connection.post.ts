import { NodeSSH } from 'node-ssh'

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  const server = await prisma.mtaServer.findUnique({ where: { id } })
  if (!server) throw createError({ statusCode: 404, statusMessage: 'Server not found' })

  const ssh = new NodeSSH()
  const start = Date.now()
  try {
    const password = decryptSecret(server.sshPassword)
    await ssh.connect({
      host: server.host,
      port: server.sshPort,
      username: server.sshUser,
      password,
      readyTimeout: 10000
    })
    const result = await ssh.execCommand('uname -a')
    return { ok: true, message: `Connected in ${Date.now() - start}ms — ${result.stdout.trim()}` }
  } catch (err: any) {
    return { ok: false, message: err?.message || 'SSH connection failed' }
  } finally {
    ssh.dispose()
  }
})
