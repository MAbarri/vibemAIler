import { PrismaClient } from '@prisma/client'

/**
 * Singleton Prisma client, reused across Nuxt's Nitro dev reloads so we
 * don't exhaust Postgres connections.
 */
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient }

export const prisma = globalForPrisma.prisma ?? new PrismaClient()

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.prisma = prisma
}
