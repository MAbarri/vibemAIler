export default defineEventHandler(async () => {
  const domains = await prisma.domain.findMany({
    orderBy: { updatedAt: 'desc' },
    include: { _count: { select: { dnsRecords: true } } }
  })

  return domains.map(d => ({
    id: d.id,
    name: d.name,
    provider: d.provider,
    description: d.description,
    moveStatus: d.moveStatus,
    dnsRecordCount: d._count.dnsRecords,
    createdAt: d.createdAt,
    updatedAt: d.updatedAt
  }))
})
