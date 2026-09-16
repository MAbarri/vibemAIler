export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  const domain = await prisma.domain.findUnique({
    where: { id },
    include: { dnsRecords: { orderBy: { id: 'asc' } } }
  })
  if (!domain) throw createError({ statusCode: 404, statusMessage: 'Domain not found' })
  return domain
})
