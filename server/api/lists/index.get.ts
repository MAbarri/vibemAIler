export default defineEventHandler(async () => {
  const lists = await prisma.list.findMany({
    orderBy: { updatedAt: 'desc' },
    include: { _count: { select: { recipients: true } } }
  })

  const unsubCounts = await prisma.listRecipient.groupBy({
    by: ['listId'],
    where: { unsubscribed: true },
    _count: true
  })
  const unsubByListId = new Map(unsubCounts.map(u => [u.listId, u._count]))

  const openedCounts = await prisma.listRecipient.groupBy({
    by: ['listId'],
    where: { opened: true },
    _count: true
  })
  const openedByListId = new Map(openedCounts.map(u => [u.listId, u._count]))

  const clickedCounts = await prisma.listRecipient.groupBy({
    by: ['listId'],
    where: { clicked: true },
    _count: true
  })
  const clickedByListId = new Map(clickedCounts.map(u => [u.listId, u._count]))

  return lists.map(l => ({
    id: l.id,
    name: l.name,
    count: l._count.recipients,
    unsubscribedCount: unsubByListId.get(l.id) || 0,
    openedCount: openedByListId.get(l.id) || 0,
    clickedCount: clickedByListId.get(l.id) || 0,
    createdAt: l.createdAt,
    updatedAt: l.updatedAt
  }))
})
