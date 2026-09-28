export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  const query = getQuery(event)
  const page = Math.max(1, Number(query.page) || 1)
  const pageSize = Math.min(200, Math.max(1, Number(query.pageSize) || 50))

  const senderList = await prisma.senderList.findUnique({ where: { id } })
  if (!senderList) throw createError({ statusCode: 404, statusMessage: 'Sender list not found' })

  const [credentials, total] = await Promise.all([
    prisma.senderCredential.findMany({
      where: { senderListId: id },
      orderBy: { id: 'asc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true,
        email: true,
        username: true,
        displayName: true,
        banned: true,
        bannedReason: true,
        bannedError: true,
        bannedAt: true,
        cooldownUntil: true,
        cooldownReason: true
      }
    }),
    prisma.senderCredential.count({ where: { senderListId: id } })
  ])

  return {
    id: senderList.id,
    name: senderList.name,
    smtpHost: senderList.smtpHost,
    smtpPort: senderList.smtpPort,
    smtpSecure: senderList.smtpSecure,
    createdAt: senderList.createdAt,
    updatedAt: senderList.updatedAt,
    total,
    page,
    pageSize,
    credentials
  }
})
