export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  const senderList = await prisma.senderList.findUnique({ where: { id } })
  if (!senderList) throw createError({ statusCode: 404, statusMessage: 'Sender list not found' })

  const safeName = senderList.name.replace(/[^a-z0-9-_]+/gi, '_') || `senders-${id}`
  setResponseHeader(event, 'Content-Type', 'text/csv; charset=utf-8')
  setResponseHeader(event, 'Content-Disposition', `attachment; filename="${safeName}.csv"`)

  const res = event.node.res
  res.write('email,username,display_name,password\n')

  const pageSize = 2000
  let skip = 0
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const rows = await prisma.senderCredential.findMany({
      where: { senderListId: id },
      orderBy: { id: 'asc' },
      skip,
      take: pageSize,
      select: { email: true, username: true, displayName: true, password: true }
    })
    if (rows.length === 0) break
    for (const r of rows) {
      res.write(`${r.email},${r.username},${r.displayName},${r.password}\n`)
    }
    skip += pageSize
    if (rows.length < pageSize) break
  }

  res.end()
})
