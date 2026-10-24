import { prisma } from '../../lib/prisma'

export default defineEventHandler(async () => {
  const accounts = await prisma.seedAccount.findMany({ orderBy: { id: 'asc' } })
  // Never return the encrypted secret itself - just whether one is set.
  return accounts.map(({ encryptedSecret, ...rest }) => ({
    ...rest,
    hasSecret: Boolean(encryptedSecret),
  }))
})
