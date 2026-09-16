export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  const list = await prisma.list.findUnique({ where: { id } })
  if (!list) throw createError({ statusCode: 404, statusMessage: 'List not found' })

  const safeName = list.name.replace(/[^a-z0-9-_]+/gi, '_') || `list-${id}`
  setResponseHeader(event, 'Content-Type', 'text/csv; charset=utf-8')
  setResponseHeader(event, 'Content-Disposition', `attachment; filename="${safeName}.csv"`)

  const res = event.node.res
  const pageSize = 5000
  let skip = 0

  // eslint-disable-next-line no-constant-condition
  while (true) {
    const rows = await prisma.listRecipient.findMany({
      where: { listId: id },
      orderBy: { id: 'asc' },
      skip,
      take: pageSize,
      select: { email: true }
    })
    if (rows.length === 0) break
    res.write(rows.map(r => r.email).join('\n') + '\n')
    skip += pageSize
    if (rows.length < pageSize) break
  }

  res.end()
})
