import { z } from 'zod'
import { prisma } from '../../lib/prisma'
import { seedInitialWarmupState } from '../../jobs/ramp-scheduler'

const createIpSchema = z.object({
  ipAddress: z.union([z.ipv4(), z.ipv6()], { message: 'Must be a valid IPv4/IPv6 address' }),
  hostname: z.string().min(1, 'Hostname is required'),
  cohort: z.coerce.number().int().min(0),
})

export default defineEventHandler(async (event) => {
  const body = await readBody(event)
  const parsed = createIpSchema.safeParse(body)

  if (!parsed.success) {
    throw createError({
      statusCode: 422,
      statusMessage: 'Validation failed',
      data: parsed.error.flatten(),
    })
  }

  const existing = await prisma.ipPool.findUnique({
    where: { ipAddress: parsed.data.ipAddress },
  })
  if (existing) {
    throw createError({ statusCode: 409, statusMessage: 'This IP address is already in the pool' })
  }

  const ip = await prisma.ipPool.create({
    data: {
      ipAddress: parsed.data.ipAddress,
      hostname: parsed.data.hostname,
      cohort: parsed.data.cohort,
      status: 'warming',
      warmupDay: 1,
    },
  })

  // So this IP can send starting today, not only once the scheduler's
  // next daily run writes tomorrow's target (see seedInitialWarmupState).
  await seedInitialWarmupState(ip.id, 1)

  return ip
})
