import { prisma } from '../../lib/prisma'

const SEED_RECIPIENT_LIST_NAME = 'Seed Accounts'

/**
 * Temporary bridge audience (see server/jobs/seed-placement-poll.ts's
 * report-not-spam correction, built alongside this): copies every current
 * SeedAccount address into a dedicated "Seed Accounts" RecipientList, so a
 * campaign can be pointed at the seed pool itself instead of only using it
 * for probes/placement checks. Safe to re-run anytime (e.g. after a seed
 * CSV import) - upserts the list by name and skips addresses already
 * present via the existing (recipientListId, email) unique constraint.
 */
export default defineEventHandler(async () => {
  const list =
    (await prisma.recipientList.findFirst({ where: { name: SEED_RECIPIENT_LIST_NAME } })) ??
    (await prisma.recipientList.create({ data: { name: SEED_RECIPIENT_LIST_NAME } }))

  const seeds = await prisma.seedAccount.findMany({ select: { address: true } })

  const result = await prisma.recipient.createMany({
    data: seeds.map((s) => ({ recipientListId: list.id, email: s.address })),
    skipDuplicates: true,
  })

  return {
    recipientListId: list.id,
    totalSeeds: seeds.length,
    imported: result.count,
  }
})
