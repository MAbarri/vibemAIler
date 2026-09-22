// Unpaginated — returns every active (non-banned) credential's minimal
// fields for a sender list. Used where the *full* set matters regardless
// of list size (e.g. the campaign editor's Test-send credential picker,
// and computing MTA VMTA sync status) — server/api/senders/[id].get.ts is
// paginated (for the Senders UI table) and capped at 200/page, which isn't
// suitable here since a sender list can have thousands of credentials.
export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  const credentials = await prisma.senderCredential.findMany({
    where: { senderListId: id, banned: false },
    orderBy: { id: 'asc' },
    select: { id: true, email: true, displayName: true }
  })
  return { credentials }
})
