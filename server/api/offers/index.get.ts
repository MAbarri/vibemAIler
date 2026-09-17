export default defineEventHandler(async (event) => {
  const query = getQuery(event)
  const status = typeof query.status === 'string' ? query.status : undefined
  const bookmarked = query.bookmarked === 'true' ? true : query.bookmarked === 'false' ? false : undefined
  const search = typeof query.search === 'string' ? query.search.trim() : undefined

  const offers = await prisma.affiliateOffer.findMany({
    where: {
      ...(status ? { status } : {}),
      ...(bookmarked !== undefined ? { bookmarked } : {}),
      ...(search ? { name: { contains: search, mode: 'insensitive' } } : {})
    },
    orderBy: { updatedAt: 'desc' }
  })

  return offers
})
