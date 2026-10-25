import { prisma } from '../../../lib/prisma'
import { computeHealthMetrics } from '../../../jobs/ramp-scheduler'

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  if (!Number.isInteger(id)) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid IP id' })
  }

  const since30d = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)

  const [ip, warmupStates, bounceEvents, complaintEvents, engineDecisions, metrics] =
    await Promise.all([
      prisma.ipPool.findUnique({ where: { id }, omit: { smtpPasswordEncrypted: true } }),
      prisma.warmupState.findMany({
        where: { ipId: id, date: { gte: since30d } },
        orderBy: { date: 'asc' },
      }),
      prisma.bounceEvent.findMany({
        where: { ipId: id, occurredAt: { gte: since30d } },
        orderBy: { occurredAt: 'desc' },
        take: 50,
      }),
      prisma.complaintEvent.findMany({
        where: { ipId: id, occurredAt: { gte: since30d } },
        orderBy: { occurredAt: 'desc' },
        take: 50,
      }),
      prisma.engineDecision.findMany({
        where: { ipId: id },
        orderBy: { createdAt: 'desc' },
        take: 20,
      }),
      computeHealthMetrics(id),
    ])

  if (!ip) {
    throw createError({ statusCode: 404, statusMessage: 'IP not found' })
  }

  const smtpConfigured = !!(ip.smtpHost && ip.smtpPort && ip.smtpUsername)

  return { ip: { ...ip, smtpConfigured }, warmupStates, bounceEvents, complaintEvents, engineDecisions, metrics }
})
