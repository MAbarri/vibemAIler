import { removeBookmark } from '../../../utils/maxbounty'
import { getMaxBountyCredentials } from '../../../utils/appSettings'

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  const offer = await prisma.affiliateOffer.findUnique({ where: { id } })
  if (!offer) throw createError({ statusCode: 404, statusMessage: 'Offer not found' })

  const creds = await getMaxBountyCredentials()
  try {
    await removeBookmark(creds, offer.campaignId)
  } catch (err: any) {
    throw createError({ statusCode: 400, statusMessage: err.message })
  }

  return prisma.affiliateOffer.update({ where: { id }, data: { bookmarked: false } })
})
