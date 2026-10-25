import { prisma } from '../../../lib/prisma'

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  if (!Number.isInteger(id)) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid recipient list id' })
  }

  const inUse = await prisma.campaign.count({ where: { recipientListId: id } })
  if (inUse > 0) {
    throw createError({ statusCode: 409, statusMessage: `Still referenced by ${inUse} campaign(s) - remove that reference first` })
  }

  await prisma.recipientList.delete({ where: { id } })
  return { ok: true }
})
