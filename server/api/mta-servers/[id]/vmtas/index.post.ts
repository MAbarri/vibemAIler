import net from 'node:net'

export default defineEventHandler(async (event) => {
  const mtaServerId = Number(getRouterParam(event, 'id'))
  const server = await prisma.mtaServer.findUnique({ where: { id: mtaServerId } })
  if (!server) throw createError({ statusCode: 404, statusMessage: 'Server not found' })

  const body = await readBody<{
    label?: string
    type?: string
    presetKey?: string
    sourceIp?: string
    heloDomain?: string
    relayHost?: string
    relayPort?: number
    relayUsername?: string
    relayPassword?: string
  }>(event)

  const type = body.type
  if (type !== 'direct' && type !== 'relay') {
    throw createError({ statusCode: 400, statusMessage: 'type must be "direct" or "relay"' })
  }

  const data: Record<string, unknown> = { mtaServerId, type, label: body.label?.trim() || null }
  if (type === 'relay' && body.presetKey) data.presetKey = body.presetKey

  if (type === 'direct') {
    const sourceIp = body.sourceIp?.trim()
    const heloDomain = body.heloDomain?.trim()
    if (!sourceIp || net.isIP(sourceIp) === 0) {
      throw createError({ statusCode: 400, statusMessage: 'A valid source IP is required for a direct VMTA' })
    }
    if (!heloDomain) throw createError({ statusCode: 400, statusMessage: 'A HELO domain is required for a direct VMTA' })
    data.sourceIp = sourceIp
    data.heloDomain = heloDomain
  } else {
    const relayHost = body.relayHost?.trim()
    const relayUsername = body.relayUsername?.trim()
    if (!relayHost) throw createError({ statusCode: 400, statusMessage: 'relayHost is required for a relay VMTA' })
    if (!body.relayPort) throw createError({ statusCode: 400, statusMessage: 'relayPort is required for a relay VMTA' })
    if (!relayUsername) throw createError({ statusCode: 400, statusMessage: 'relayUsername is required for a relay VMTA' })
    if (!body.relayPassword) throw createError({ statusCode: 400, statusMessage: 'relayPassword is required for a relay VMTA' })
    data.relayHost = relayHost
    data.relayPort = Number(body.relayPort)
    data.relayUsername = relayUsername
    data.relayPassword = encryptSecret(body.relayPassword)
    if (body.sourceIp?.trim()) data.sourceIp = body.sourceIp.trim()
  }

  const seed = body.label?.trim() || type
  data.name = await generateUniqueVmtaName(mtaServerId, seed)

  const vmta = await prisma.mtaVmta.create({ data: data as any })

  let applyError: string | undefined
  if (server.status === 'installed') {
    try {
      await applyVmtaConfigs(mtaServerId)
    } catch (err: any) {
      applyError = err?.message || 'Failed to apply the new VMTA to the server'
    }
  }

  return { ...presentMtaVmta(vmta), applyError }
})
