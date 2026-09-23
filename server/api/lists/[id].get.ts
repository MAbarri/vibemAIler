export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  const query = getQuery(event)
  const page = Math.max(1, Number(query.page) || 1)
  const pageSize = Math.min(200, Math.max(1, Number(query.pageSize) || 50))

  const list = await prisma.list.findUnique({ where: { id } })
  if (!list) throw createError({ statusCode: 404, statusMessage: 'List not found' })

  const [recipients, total] = await Promise.all([
    prisma.listRecipient.findMany({
      where: { listId: id },
      orderBy: { id: 'asc' },
      skip: (page - 1) * pageSize,
      take: pageSize
    }),
    prisma.listRecipient.count({ where: { listId: id } })
  ])

  return {
    id: list.id,
    name: list.name,
    createdAt: list.createdAt,
    updatedAt: list.updatedAt,
    total,
    page,
    pageSize,
    recipients: recipients.map(r => ({
      id: r.id,
      email: r.email,
      name: r.name,
      opened: r.opened,
      openedAt: r.openedAt,
      openCount: r.openCount,
      clicked: r.clicked,
      clickedAt: r.clickedAt,
      clickCount: r.clickCount,
      unsubscribed: r.unsubscribed,
      unsubscribedAt: r.unsubscribedAt
    }))
  }
})
