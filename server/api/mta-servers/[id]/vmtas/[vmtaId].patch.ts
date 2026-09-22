import net from 'node:net'

export default defineEventHandler(async (event) => {
  const mtaServerId = Number(getRouterParam(event, 'id'))
  const vmtaId = Number(getRouterParam(event, 'vmtaId'))
  const existing = await prisma.mtaVmta.findFirst({ where: { id: vmtaId, mtaServerId } })
  if (!existing) throw createError({ statusCode: 404, statusMessage: 'VMTA not found' })

  const server = await prisma.mtaServer.findUnique({ where: { id: mtaServerId } })
  if (!server) throw createError({ statusCode: 404, statusMessage: 'Server not found' })

  const body = await readBody<{
    label?: string
    presetKey?: string | null
    sourceIp?: string
    heloDomain?: string
    relayHost?: string
    relayPort?: number
    relayUsername?: string
    relayPassword?: string
  }>(event)

  const data: Record<string, unknown> = {}
  if (body.label !== undefined) data.label = body.label.trim() || null
  if (body.presetKey !== undefined) data.presetKey = body.presetKey || null

  if (existing.type === 'direct') {
    if (body.sourceIp !== undefined) {
      const sourceIp = body.sourceIp.trim()
      if (!sourceIp || net.isIP(sourceIp) === 0) {
        throw createError({ statusCode: 400, statusMessage: 'A valid source IP is required for a direct VMTA' })
      }
      data.sourceIp = sourceIp
    }
    if (body.heloDomain !== undefined) {
      const heloDomain = body.heloDomain.trim()
      if (!heloDomain) throw createError({ statusCode: 400, statusMessage: 'A HELO domain is required for a direct VMTA' })
      data.heloDomain = heloDomain
    }
    // Once the admin has explicitly confirmed/fixed a migrated row's
    // values, clear the "needs review" flag.
    if (data.sourceIp !== undefined || data.heloDomain !== undefined) data.needsReview = false
  } else {
    if (body.relayHost !== undefined) {
      const relayHost = body.relayHost.trim()
      if (!relayHost) throw createError({ statusCode: 400, statusMessage: 'relayHost is required' })
      data.relayHost = relayHost
    }
    if (body.relayPort !== undefined) data.relayPort = Number(body.relayPort) || null
    if (body.relayUsername !== undefined) {
      const relayUsername = body.relayUsername.trim()
      if (!relayUsername) throw createError({ statusCode: 400, statusMessage: 'relayUsername is required' })
      data.relayUsername = relayUsername
    }
    // Only overwrite the stored password if a new one was actually typed in.
    if (body.relayPassword) data.relayPassword = encryptSecret(body.relayPassword)
    if (body.sourceIp !== undefined) data.sourceIp = body.sourceIp.trim() || null

    // Clear "needs review" once this row actually has everything it needs
    // to go live — mainly relevant for the empty Gmail/Seznam placeholders
    // auto-created at install time (host/port prefilled, but no
    // credentials yet until the admin edits them in here).
    const finalHost = (data.relayHost as string | undefined) ?? existing.relayHost
    const finalPort = (data.relayPort as number | undefined) ?? existing.relayPort
    const finalUsername = (data.relayUsername as string | undefined) ?? existing.relayUsername
    const finalHasPassword = !!data.relayPassword || !!existing.relayPassword
    if (finalHost && finalPort && finalUsername && finalHasPassword) data.needsReview = false
  }

  if (Object.keys(data).length === 0) {
    throw createError({ statusCode: 400, statusMessage: 'Nothing to update' })
  }

  const vmta = await prisma.mtaVmta.update({ where: { id: vmtaId }, data })

  let applyError: string | undefined
  if (server.status === 'installed') {
    try {
      await applyVmtaConfigs(mtaServerId)
    } catch (err: any) {
      applyError = err?.message || 'Failed to apply the updated VMTA to the server'
    }
  }

  return { ...presentMtaVmta(vmta), applyError }
})
