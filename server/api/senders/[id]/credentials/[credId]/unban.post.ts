export default defineEventHandler(async (event) => {
  const senderListId = Number(getRouterParam(event, 'id'))
  const credId = Number(getRouterParam(event, 'credId'))

  // Also clears any in-progress cooldown backoff (see
  // server/utils/credentialHealth.ts) — a separate, self-healing axis from
  // `banned`, but an explicit manual "Unban" click should reset a
  // credential to a fully clean slate either way.
  const updated = await prisma.senderCredential.updateMany({
    where: { id: credId, senderListId },
    data: {
      banned: false,
      bannedReason: null,
      bannedError: null,
      bannedAt: null,
      cooldownUntil: null,
      cooldownReason: null,
      cooldownSeconds: null
    }
  })
  if (updated.count === 0) throw createError({ statusCode: 404, statusMessage: 'Credential not found' })

  return { ok: true }
})
