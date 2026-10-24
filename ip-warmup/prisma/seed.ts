/**
 * Seeds the Phase 1 proof-of-concept IP (IP_WARMUP_PLAN.md section 2).
 * Safe to re-run: upserts by ip_address.
 *
 * Usage: pnpm exec tsx prisma/seed.ts
 */
import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()

async function main() {
  const ip = await prisma.ipPool.upsert({
    where: { ipAddress: '203.0.113.10' }, // placeholder, replace with the real VPS IP
    update: {},
    create: {
      ipAddress: '203.0.113.10',
      hostname: 'mta1.bulk.clientdomain.com',
      cohort: 0, // Phase 1 proof-of-concept cohort
      status: 'warming',
      warmupDay: 1,
    },
  })

  await prisma.seedAccount.upsert({
    where: { address: 'seed1@clientworkspace.example' },
    update: {},
    create: {
      provider: 'gmail_workspace',
      address: 'seed1@clientworkspace.example',
      credentialsRef: 'vault://seed-accounts/seed1',
    },
  })

  await prisma.seedAccount.upsert({
    where: { address: 'seed1@outlook.com' },
    update: {},
    create: {
      provider: 'outlook',
      address: 'seed1@outlook.com',
      credentialsRef: 'vault://seed-accounts/seed1-outlook',
    },
  })

  console.log('Seeded IP pool entry:', ip)
}

main()
  .catch((err) => {
    console.error(err)
    process.exitCode = 1
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
