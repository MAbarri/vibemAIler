export default defineEventHandler(async (event) => {
  const mtaServerId = Number(getRouterParam(event, 'id'))
  const server = await prisma.mtaServer.findUnique({ where: { id: mtaServerId } })
  if (!server) throw createError({ statusCode: 404, statusMessage: 'Server not found' })

  const body = await readBody<{ senderListId?: number }>(event)
  const senderListId = Number(body.senderListId)
  if (!senderListId) throw createError({ statusCode: 400, statusMessage: 'senderListId is required' })

  const senderList = await prisma.senderList.findUnique({ where: { id: senderListId } })
  if (!senderList) throw createError({ statusCode: 400, statusMessage: 'Sender list not found' })

  // Everything currently on this server that's linked back to *this*
  // sender list (regardless of which credential), so we can reconcile
  // rather than just append.
  const existingVmtas = await prisma.mtaVmta.findMany({
    where: { mtaServerId, senderCredential: { senderListId } }
  })
  const existingByCredentialId = new Map(existingVmtas.map(v => [v.senderCredentialId!, v]))

  const activeCredentials = await prisma.senderCredential.findMany({
    where: { senderListId, banned: false },
    orderBy: { id: 'asc' }
  })
  const activeIds = new Set(activeCredentials.map(c => c.id))

  // Remove VMTAs whose credential is no longer active (banned or deleted
  // since last sync) — "clean the old ones, only append the active ones".
  const toRemove = existingVmtas.filter(v => !activeIds.has(v.senderCredentialId!))
  let removed = 0
  for (const v of toRemove) {
    await prisma.mtaVmta.delete({ where: { id: v.id } })
    removed++
  }

  // Add one relay VMTA per active credential that doesn't have one yet.
  let created = 0
  for (const cred of activeCredentials) {
    if (existingByCredentialId.has(cred.id)) continue
    const name = await generateUniqueVmtaName(mtaServerId, cred.email)
    await prisma.mtaVmta.create({
      data: {
        mtaServerId,
        name,
        label: cred.email,
        type: 'relay',
        senderCredentialId: cred.id
      }
    })
    created++
  }

  let applyError: string | undefined
  if ((created > 0 || removed > 0) && server.status === 'installed') {
    try {
      await applyVmtaConfigs(mtaServerId)
    } catch (err: any) {
      applyError = err?.message || 'Failed to apply the synced VMTAs to the server'
    }
  }

  return { created, removed, applyError }
})
