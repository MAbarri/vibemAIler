export default defineEventHandler(async (event) => {
  const senderListId = Number(getRouterParam(event, 'id'))

  // Also sweeps up any credential that's only in a cooldown (not
  // technically "banned") — see server/utils/credentialHealth.ts — so this
  // one bulk action resets everything back to a clean slate.
  const updated = await prisma.senderCredential.updateMany({
    where: { senderListId, OR: [{ banned: true }, { cooldownUntil: { not: null } }, { cooldownSeconds: { not: null } }] },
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

  return { ok: true, count: updated.count }
})
