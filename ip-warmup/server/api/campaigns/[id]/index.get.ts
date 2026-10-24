import { prisma } from '../../../lib/prisma'

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  if (!Number.isInteger(id)) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid campaign id' })
  }

  const [campaign, sendEventsByIsp] = await Promise.all([
    prisma.campaign.findUnique({ where: { id } }),
    prisma.sendEvent.groupBy({ by: ['ispGroup'], where: { campaignId: id }, _count: true }),
  ])

  if (!campaign) {
    throw createError({ statusCode: 404, statusMessage: 'Campaign not found' })
  }

  return { campaign, sendEventsByIsp }
})
