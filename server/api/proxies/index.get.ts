export default defineEventHandler(async () => {
  const proxies = await prisma.proxy.findMany({ orderBy: { updatedAt: 'desc' } })
  return proxies
})
