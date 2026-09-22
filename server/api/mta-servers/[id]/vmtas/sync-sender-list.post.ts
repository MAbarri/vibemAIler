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
    where: { mtaServerId, senderCredential: { senderListId } },
    select: { id: true, name: true, senderCredentialId: true }
  })
  const existingByCredentialId = new Map(existingVmtas.map(v => [v.senderCredentialId!, v]))

  const activeCredentials = await prisma.senderCredential.findMany({
    where: { senderListId, banned: false },
    orderBy: { id: 'asc' },
    select: { id: true, email: true }
  })
  const activeIds = new Set(activeCredentials.map(c => c.id))

  // Remove VMTAs whose credential is no longer active (banned or deleted
  // since last sync) — "clean the old ones, only append the active ones".
  // Batched into a single query rather than one delete per row — this
  // server can have thousands.
  const toRemoveIds = existingVmtas.filter(v => !activeIds.has(v.senderCredentialId!)).map(v => v.id)
  if (toRemoveIds.length > 0) {
    await prisma.mtaVmta.deleteMany({ where: { id: { in: toRemoveIds } } })
  }
  const removed = toRemoveIds.length

  // Add one relay VMTA per active credential that doesn't have one yet.
  // Name uniqueness is resolved in-memory against every existing vmta name
  // on this server (fetched once) rather than a DB round-trip per
  // credential, and all new rows are inserted in a single batch — with
  // thousands of credentials, doing either per-row is far too slow (and
  // was likely why previous large syncs never actually finished applying
  // correctly).
  const allExistingNames = new Set((await prisma.mtaVmta.findMany({ where: { mtaServerId }, select: { name: true } })).map(v => v.name))
  const toCreate: { mtaServerId: number, name: string, label: string, type: 'relay', senderCredentialId: number }[] = []
  for (const cred of activeCredentials) {
    if (existingByCredentialId.has(cred.id)) continue
    const base = sanitizeVmtaName(cred.email)
    let name = base
    let n = 2
    while (allExistingNames.has(name)) name = `${base}-${n++}`
    allExistingNames.add(name)
    toCreate.push({ mtaServerId, name, label: cred.email, type: 'relay', senderCredentialId: cred.id })
  }
  if (toCreate.length > 0) {
    await prisma.mtaVmta.createMany({ data: toCreate, skipDuplicates: true })
  }
  const created = toCreate.length

  let applyError: string | undefined
  let applyResult: { uploaded: number, skipped: number, failedCount: number } | undefined
  if ((created > 0 || removed > 0) && server.status === 'installed') {
    try {
      const res = await applyVmtaConfigs(mtaServerId)
      applyResult = { uploaded: res.uploaded, skipped: res.skipped, failedCount: res.failed.length }
      if (res.failed.length > 0) {
        applyError = `${res.failed.length} vmta(s) failed to upload: ${res.failed.slice(0, 5).map(f => f.name).join(', ')}${res.failed.length > 5 ? ', ...' : ''}`
      }
    } catch (err: any) {
      applyError = err?.message || 'Failed to apply the synced VMTAs to the server'
    }
  }

  return { created, removed, applyResult, applyError }
})
