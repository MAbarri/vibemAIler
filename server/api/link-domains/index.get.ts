export default defineEventHandler(async () => {
  const domains = await prisma.linkDomain.findMany({ orderBy: { updatedAt: 'desc' } })
  return domains
})
