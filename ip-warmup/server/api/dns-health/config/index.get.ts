import { prisma } from '../../../lib/prisma'

export default defineEventHandler(async () => {
  return prisma.dnsConfigTarget.findMany({ orderBy: { id: 'asc' } })
})
