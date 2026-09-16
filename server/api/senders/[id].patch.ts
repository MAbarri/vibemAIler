export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  const body = await readBody<{
    name?: string
    smtpHost?: string
    smtpPort?: number
    smtpSecure?: boolean
  }>(event)

  const data: Record<string, unknown> = {}

  if (body.name !== undefined) {
    const name = body.name.trim()
    if (!name) throw createError({ statusCode: 400, statusMessage: 'name is required' })
    data.name = name
  }
  if (body.smtpHost !== undefined) {
    const smtpHost = body.smtpHost.trim()
    if (!smtpHost) throw createError({ statusCode: 400, statusMessage: 'smtpHost is required' })
    data.smtpHost = smtpHost
  }
  if (body.smtpPort !== undefined) {
    const smtpPort = Number(body.smtpPort)
    if (!Number.isInteger(smtpPort) || smtpPort <= 0 || smtpPort > 65535) {
      throw createError({ statusCode: 400, statusMessage: 'smtpPort must be a valid port number' })
    }
    data.smtpPort = smtpPort
  }
  if (body.smtpSecure !== undefined) data.smtpSecure = !!body.smtpSecure

  if (Object.keys(data).length === 0) {
    throw createError({ statusCode: 400, statusMessage: 'Nothing to update' })
  }

  const senderList = await prisma.senderList.update({ where: { id }, data }).catch(() => null)
  if (!senderList) throw createError({ statusCode: 404, statusMessage: 'Sender list not found' })

  return {
    id: senderList.id,
    name: senderList.name,
    smtpHost: senderList.smtpHost,
    smtpPort: senderList.smtpPort,
    smtpSecure: senderList.smtpSecure
  }
})
