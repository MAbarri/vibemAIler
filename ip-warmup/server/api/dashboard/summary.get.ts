import { prisma } from '../../lib/prisma'
import { utcDayStart } from '../../lib/date'

const GOAL_PER_DAY = 1_000_000

export default defineEventHandler(async () => {
  const todayStart = utcDayStart()

  const [ips, todaysStates, recentAlerts] = await Promise.all([
    prisma.ipPool.findMany(),
    prisma.warmupState.findMany({ where: { date: { gte: todayStart } } }),
    prisma.engineDecision.findMany({
      where: { action: { not: 'advance' } },
      orderBy: { createdAt: 'desc' },
      take: 20,
      include: { ip: { select: { ipAddress: true, hostname: true } } },
    }),
  ])

  const activeIps = ips.filter((ip) => ip.status !== 'retired')
  const targetToday = todaysStates.reduce((sum, s) => sum + s.targetVolume, 0)
  const sentToday = todaysStates.reduce((sum, s) => sum + s.sentVolume, 0)

  const statusCounts = activeIps.reduce<Record<string, number>>((acc, ip) => {
    acc[ip.status] = (acc[ip.status] ?? 0) + 1
    return acc
  }, {})

  return {
    totalIps: activeIps.length,
    statusCounts,
    targetToday,
    sentToday,
    goalPerDay: GOAL_PER_DAY,
    progressToGoal: targetToday / GOAL_PER_DAY,
    recentAlerts,
  }
})
