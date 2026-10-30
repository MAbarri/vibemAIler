import { prisma } from '../../lib/prisma'

/** Paginated/searchable at the ~4,000-row scale bulk import brings (the
 *  original flat unpaged list only worked for a handful of accounts). */
export default defineEventHandler(async (event) => {
  const query = getQuery(event)
  const page = Math.max(1, Number(query.page) || 1)
  const pageSize = Math.min(200, Math.max(1, Number(query.pageSize) || 50))
  const search = typeof query.search === 'string' ? query.search.trim() : ''

  const where = search
    ? { address: { contains: search, mode: 'insensitive' as const } }
    : {}

  const [total, accounts] = await Promise.all([
    prisma.seedAccount.count({ where }),
    prisma.seedAccount.findMany({
      where,
      orderBy: { id: 'asc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
  ])

  // Never return the encrypted secret itself - just whether one is set.
  return {
    total,
    page,
    pageSize,
    accounts: accounts.map(({ encryptedSecret, ...rest }) => ({
      ...rest,
      hasSecret: Boolean(encryptedSecret),
    })),
  }
})
