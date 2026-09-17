import { getTrackingLink } from '../../../utils/maxbounty'
import { getMaxBountyCredentials } from '../../../utils/appSettings'

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  const offer = await prisma.affiliateOffer.findUnique({ where: { id } })
  if (!offer) throw createError({ statusCode: 404, statusMessage: 'Offer not found' })

  const body = await readBody<{ creativeId?: number, sub1?: string, sub2?: string, sub3?: string, sub4?: string, sub5?: string }>(event) || {}

  const creds = await getMaxBountyCredentials()
  try {
    const link = await getTrackingLink(creds, offer.campaignId, body)
    return { link }
  } catch (err: any) {
    throw createError({ statusCode: 400, statusMessage: err.message })
  }
})
