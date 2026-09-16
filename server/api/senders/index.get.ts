export default defineEventHandler(async () => {
  const senderLists = await prisma.senderList.findMany({
    orderBy: { updatedAt: 'desc' },
    include: {
      _count: { select: { credentials: true } },
      credentials: { select: { banned: true } }
    }
  })

  return senderLists.map(s => ({
    id: s.id,
    name: s.name,
    count: s._count.credentials,
    bannedCount: s.credentials.filter(c => c.banned).length,
    smtpHost: s.smtpHost,
    smtpPort: s.smtpPort,
    smtpSecure: s.smtpSecure,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt
  }))
})
